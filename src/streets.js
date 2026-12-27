import { baseMap } from './atlas.js';
import { streetLabels } from './labels.js';
import { createPainter } from './painter.js';

const size = 512;
const tileKey = (x, y, z) => z + '/' + x + '/' + y;

// On older browsers and in embedded views without OffscreenCanvas, use the
// identical painter cooperatively, without elevating the page's privileges.
function painter(receive) {
  const pending = new Map();
  const engine = createPainter((n) => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    return c;
  });
  let worker,
    sequence = 0;
  function finish(data) {
    const job = pending.get(data.id);
    if (!job) {
      data.image?.close?.();
      return;
    }
    pending.delete(data.id);
    clearTimeout(job.timer);
    receive(data);
  }
  function fallback(tile) {
    const { key, id } = tile;
    setTimeout(async () => {
      if (!pending.has(id)) return;
      try {
        const result = await engine.render(tile);
        if (result) finish({ key, id, ...result });
      } catch {
        finish({ key, id, error: true });
      }
    }, 0);
  }
  function disable() {
    if (worker === null) return;
    worker?.terminate();
    worker = null;
    for (const job of pending.values()) {
      clearTimeout(job.timer);
      fallback(job.tile);
    }
  }
  function submit(tile) {
    if (worker === undefined) {
      try {
        if (!globalThis.OffscreenCanvas?.prototype.transferToImageBitmap) throw Error();
        worker = new Worker(new URL('./tile-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => finish(data);
        worker.onmessageerror = worker.onerror = disable;
      } catch {
        disable();
      }
    }
    tile.id = ++sequence;
    const job = { tile };
    pending.set(tile.id, job);
    if (!worker) return fallback(tile);
    job.timer = setTimeout(disable, 16500);
    worker.postMessage(tile);
  }
  function cancel({ id }) {
    const job = pending.get(id);
    if (!job) return;
    clearTimeout(job.timer);
    pending.delete(id);
    if (worker) worker.postMessage({ id, cancel: true });
    else engine.release(id);
  }
  return { submit, cancel };
}

// Enumerate only the visible tiles and a narrow margin. On fast drags the
// coarser level spans several screens beyond the detailed tiles.
export function tilesAt(center, zoom, z, width, height, margin = 0) {
  const span = size * 2 ** (zoom - z);
  const world = 256 * 2 ** zoom;
  const cx = (center.x * world) / 256 / span,
    cy = (center.y * world) / 256 / span;
  const dx = (width / 2 + margin) / span,
    dy = (height / 2 + margin) / span;
  const result = [];
  for (let y = Math.floor(cy - dy); y <= Math.floor(cy + dy); y++) {
    for (let x = Math.floor(cx - dx); x <= Math.floor(cx + dx); x++) {
      const count = 2 ** (z - 1);
      if (
        x + 1 < (count * 302) / 360 ||
        x > (count * 334) / 360 ||
        y + 1 < count * 0.355 ||
        y > count * 0.445
      )
        continue;
      result.push({ x, y, z, key: tileKey(x, y, z), dist: (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 });
    }
  }
  return result.sort((a, b) => a.dist - b.dist);
}

export function streetMap(map, atlas, onFailure) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const host = map.getContainer();
  const canvas = document.createElement('canvas');
  canvas.className = 'terrain';
  canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);
  const ctx = canvas.getContext('2d', { alpha: false });
  const overview = baseMap(atlas);
  const words = streetLabels(map);
  const cache = new Map(),
    running = new Map(),
    failed = new Map();
  let language = 'ja',
    zooming = false,
    flying = false,
    lastFetch = -Infinity;
  let frame = 0,
    labelFrame = 0,
    fetchTimer = 0,
    queue = [],
    visible = [],
    desired = new Set();
  let labelKey = '',
    dirty = false;
  const point = () => map.project(map.getCenter(), 0);
  const windowEl = host.parentElement;
  function viewport(center, z) {
    // The desktop detail card is shorter than the sidebar. Keep streets
    // sharp below it, as well as along the left margin of the list.
    const width = map.getSize().x,
      height = windowEl.clientHeight;
    const dy = (-host.offsetTop + (height - map.getSize().y) / 2) / 2 ** z;
    return { center: L.point(center.x, center.y + dy), width, height };
  }
  function intersects(tile) {
    const zoom = map.getZoom();
    if (tile.z > zoom + 1 || tile.z < zoom - 4) return false;
    const { center, width, height } = viewport(point(), zoom);
    const span = size * 2 ** (zoom - tile.z);
    return (
      Math.abs(center.x * 2 ** zoom - (tile.x + 0.5) * span) < (width + span) / 2 &&
      Math.abs(center.y * 2 ** zoom - (tile.y + 0.5) * span) < (height + span) / 2
    );
  }
  const quality = () => Math.min(2, devicePixelRatio || 1);
  const { submit, cancel } = painter(({ key, image, labels, error }) => {
    const tile = running.get(key);
    running.delete(key);
    if (error) {
      failed.set(key, performance.now());
      if (failed.size > 80) failed.delete(failed.keys().next().value);
    } else {
      failed.delete(key);
      cache.set(key, { ...tile, image, labels, ready: performance.now() });
      trim();
    }
    pump();
    refreshLabels();
    repaint();
  });
  function trim() {
    const { x, y } = map.getSize();
    const limit = Math.max(x < 650 ? 18 : 30, Math.ceil(x / size + 2) * Math.ceil(y / size + 2) + 6);
    for (const [key, tile] of cache) {
      if (cache.size <= limit) break;
      if (desired.has(key) || intersects(tile)) continue;
      cache.delete(key);
      tile.image.close?.();
    }
  }
  function pump() {
    while (running.size < 5 && queue.length) {
      const tile = queue.shift();
      if (cache.has(tile.key) || running.has(tile.key)) continue;
      running.set(tile.key, tile);
      submit(tile);
    }
  }
  function plan(target, zoom, margin, via = []) {
    lastFetch = performance.now();
    clearTimeout(fetchTimer);
    const level = Math.round(zoom);
    const { center, width: w, height: h } = viewport(target, zoom);
    visible = level < 8 ? [] : tilesAt(center, zoom, level, w, h);
    // One coarser layer covers another screen of a fast flick. At this
    // scale a single tile spans 4096 CSS pixels in the detailed view.
    const parents =
      level >= 11 ? tilesAt(center, zoom, level - 3, w, h, margin + Math.min(1100, Math.max(w, h))) : [];
    // On a long flight load a small footprint at two intermediate scales.
    // No corridor downloads: use only tiles around the actual destination.
    const bridge = via.flatMap((z) => tilesAt(center, z + 0.9, z, w, h));
    const extra = level >= 8 && margin ? tilesAt(center, zoom, level, w, h, margin) : [];
    desired = new Set();
    queue = [];
    const ratio = Math.min(1.5, quality());
    for (const tile of [
      ...bridge.slice(0, 3),
      ...parents.slice(0, 1),
      ...visible.slice(0, 1),
      ...bridge,
      ...visible,
      ...parents,
      ...extra,
    ]) {
      if (desired.has(tile.key)) continue;
      desired.add(tile.key);
      if (cache.has(tile.key)) {
        const item = cache.get(tile.key);
        cache.delete(tile.key);
        cache.set(tile.key, item);
      } else if (
        !running.has(tile.key) &&
        (!failed.has(tile.key) || performance.now() - failed.get(tile.key) > 10000)
      ) {
        tile.ratio = tile.z < level ? 1 : ratio;
        queue.push(tile);
      }
    }
    for (const [key, tile] of running) {
      if (!desired.has(key) && !intersects(tile)) {
        running.delete(key);
        cancel(tile);
      }
    }
    pump();
    trim();
  }
  function refreshLabels(force = false) {
    if (force) dirty = true;
    if (zooming || labelFrame) return;
    labelFrame = requestAnimationFrame(() => {
      labelFrame = 0;
      if (zooming) return;
      const entries = visible.map((tile) => cache.get(tile.key)).filter(Boolean);
      const key = entries.map((e) => e.key).join(',') + '-' + language;
      onFailure(visible.some((t) => failed.has(t.key) && !running.has(t.key)));
      if (!dirty && key === labelKey) return;
      labelKey = key;
      dirty = false;
      words(
        entries.flatMap((e) => e.labels),
        language
      );
    });
  }
  function repaint() {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
  }
  // This canvas is a sibling of Leaflet's transformed pane. All bitmaps
  // follow the same projected origin as the pins on the very same frame.
  function paint() {
    if (!map.getZoom()) return;
    const { x: w, y: h } = map.getSize();
    if (!w || !h) return;
    const dpr = Math.min(quality(), Math.sqrt(5200000 / (w * h)));
    const width = Math.round(w * dpr),
      height = Math.round(h * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const zoom = map.getZoom(),
      origin = map.getPixelBounds().min;
    const now = performance.now();
    const blend = Math.min(1, Math.max(0, (zoom - 7.35) / 0.7));
    overview(ctx, origin, zoom, dpr);
    if (!blend) return;
    // Paint ancestor coverage first. When zooming out, retain sharper
    // children until their replacement has loaded.
    const level = Math.round(zoom);
    const nearby = [...cache.values()]
      .filter((tile) => tile.z <= level + 2 && tile.z >= level - 7)
      .sort((a, b) => a.z - b.z);
    let fading = false;
    for (const tile of nearby) {
      const span = size * 2 ** (zoom - tile.z);
      const x = tile.x * span - origin.x,
        y = tile.y * span - origin.y;
      if (x >= w || x + span <= 0 || y >= h || y + span <= 0) continue;
      const left = Math.round(x * dpr),
        top = Math.round(y * dpr);
      const tw = Math.round((x + span) * dpr) - left,
        th = Math.round((y + span) * dpr) - top;
      const alpha = reduced.matches ? 1 : Math.min(1, (now - tile.ready) / 135);
      if (alpha < 1) fading = true;
      // A zoomed-out street tile must not appear as an isolated postage
      // stamp in the middle of a much coarser overview.
      const mix = zooming ? Math.min(1, Math.max(0, zoom - tile.z + 0.8)) : Number(tile.z <= level);
      if (!mix) continue;
      ctx.globalAlpha = blend * alpha * mix;
      ctx.drawImage(tile.image, left, top, tw, th);
    }
    ctx.globalAlpha = 1;
    if (fading) repaint();
  }
  function settle() {
    flying = zooming = false;
    // Clear hidden captions before revealing the final view.
    if (host.classList.contains('in-zoom')) words([], language);
    host.classList.remove('in-zoom');
    plan(point(), map.getZoom(), 105);
    paint();
    refreshLabels(true);
  }
  map.on('zoomstart', () => {
    zooming = true;
    host.classList.add('in-zoom');
    onFailure(false);
  });
  map.on('move', () => {
    if (!map.getZoom()) return;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    paint();
    if (!flying && performance.now() - lastFetch > 110) {
      plan(point(), map.getZoom(), 125);
      refreshLabels();
    }
  });
  map.on('moveend', settle);
  return {
    warm(center, z, wheel) {
      flying = true;
      clearTimeout(fetchTimer);
      const via = [];
      if (!wheel && !reduced.matches) {
        for (let mid = Math.round(z) - 4; mid >= 8 && mid > map.getZoom() + 0.75; mid -= 3) via.unshift(mid);
      }
      const start = () => plan(map.project(center, 0), z, 0, via);
      const delay = 95 - (performance.now() - lastFetch);
      if (wheel && delay > 0) fetchTimer = setTimeout(start, delay);
      else start();
    },
    update(lang) {
      language = lang;
      if (!zooming) refreshLabels(true);
    },
    retry() {
      failed.clear();
      settle();
    },
  };
}
