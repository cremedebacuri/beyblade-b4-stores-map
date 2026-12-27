import { decode } from '../vendor/vector/decoder.js';

const size = 512;
const source = 'https://tiles.openfreemap.org/planet';
const surface = new Set(['motorway', 'trunk', 'primary', 'secondary']);
const greens = new Set(['park', 'wood', 'forest', 'grass', 'garden', 'recreation_ground']);
const cities = new Set(['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood']);

// Deliberately allow only a few layers through. Never draw POI icons, route numbers,
// house numbers, commercial labels or street names from a general-purpose style.
export function category(layer, p, z) {
  const kind = p.class;
  if (layer === 'water') return kind !== 'swimming_pool' && 'water';
  if (layer === 'waterway') return kind === 'river' && 'river';
  if (layer === 'landcover' || layer === 'landuse') return greens.has(kind) && 'green';
  if (layer === 'place') return cities.has(kind) && (kind !== 'neighbourhood' || z >= 14) && 'district';
  if (layer === 'poi') return z >= 12 && kind === 'railway' && p.subclass === 'station' && 'station';
  if (layer !== 'transportation' || p.brunnel === 'tunnel') return false;
  if (kind === 'rail' && p.subclass === 'rail' && !p.service && z >= 10) return 'rail';
  if (surface.has(kind)) return 'artery';
  if (kind === 'tertiary' && z >= 11) return 'road';
  if ((kind === 'minor' || kind === 'service') && z >= (kind === 'service' ? 14 : 13)) return 'street';
  return false;
}

// Reduce each source tile once. Overzoomed siblings share these paths rather
// than retaining the protobuf, its dictionary or thousands of individual POIs.
function prepare(bytes, x, y, z) {
  const layers = decode(bytes);
  const paths = new Map();
  const labels = [];
  for (const name of ['landcover', 'landuse', 'water', 'waterway', 'transportation', 'place', 'poi']) {
    const layer = layers[name];
    if (!layer) continue;
    const k = size / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const feature = layer.feature(i),
        p = feature.properties;
      const key = category(name, p, z);
      if (!key) continue;
      if (key === 'station' || key === 'district') {
        const ja = p['name:ja'] || p.name;
        if (typeof ja !== 'string' || !ja || ja.length > 70 || feature.type !== 1 || /丁目$/.test(ja))
          continue;
        const point = feature.loadGeometry()[0]?.[0];
        if (!point || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent)
          continue;
        const span = 2 ** (z + 1);
        labels.push({
          x: (x * size + point.x * k) / span,
          y: (y * size + point.y * k) / span,
          ja,
          en: typeof p['name:en'] === 'string' ? p['name:en'].slice(0, 70) : undefined,
          station: key === 'station',
          rank: p.rank || 99,
        });
        continue;
      }
      if (feature.type === 1) continue;
      if (!paths.has(key)) paths.set(key, new Path2D());
      const path = paths.get(key);
      for (const line of feature.loadGeometry()) {
        if (!line.length) continue;
        path.moveTo(line[0].x * k, line[0].y * k);
        for (let j = 1; j < line.length; j++) path.lineTo(line[j].x * k, line[j].y * k);
        if (feature.type === 3) path.closePath();
      }
    }
  }
  return { paths, labels };
}

function paint(canvas, paths, zoom, factor, dx, dy) {
  const c = canvas.getContext('2d');
  const ratio = canvas.width / size;
  c.scale(ratio, ratio);
  c.fillStyle = '#f1f2ee';
  c.fillRect(0, 0, size, size);
  c.translate(-dx * size, -dy * size);
  c.scale(factor, factor);
  c.lineJoin = c.lineCap = 'round';
  function fill(key, color) {
    if (!paths.has(key)) return;
    c.fillStyle = color;
    c.fill(paths.get(key));
  }
  function stroke(key, color, w) {
    if (!paths.has(key)) return;
    c.strokeStyle = color;
    c.lineWidth = w / factor;
    c.stroke(paths.get(key));
  }
  const water = '#bddfea';
  fill('green', '#dcebdc');
  fill('water', water);
  stroke('river', water, 1.4);
  const road = Math.max(1, Math.min(12, 2 ** ((zoom - 11) / 2)));
  stroke('street', zoom < 15 ? '#fafbf9' : '#ffffff', Math.max(1, road * 0.55));
  stroke('road', '#ffffff', road);
  stroke('artery', '#d6dada', road * 1.38 + 1.55);
  stroke('artery', '#fffcf3', road * 1.38);
  stroke('rail', '#c0cbd2', zoom >= 15 ? Math.min(4, road * 0.47) : 1.35);
}

async function request(url, controller, json = false) {
  const timeout = setTimeout(() => controller.abort(), 12500);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw Error('Map HTTP ' + response.status);
    if (json) return await response.json();
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 12 * 1024 * 1024) throw Error('Oversized tile');
    return new Uint8Array(bytes);
  } finally {
    clearTimeout(timeout);
  }
}

export function createPainter(makeCanvas) {
  const cache = new Map(),
    tasks = new Map();
  let template;
  async function metadata() {
    const data = await request(source, new AbortController(), true);
    const url = data.tiles[0];
    if (typeof url !== 'string' || !url.startsWith(source + '/')) throw Error('Unexpected tile host');
    return url;
  }
  function get(x, y, z) {
    const key = [z, x, y].join('/');
    const item = cache.get(key);
    if (item) {
      cache.delete(key);
      cache.set(key, item);
      return item;
    }
    template ??= metadata().catch((err) => {
      template = null;
      throw err;
    });
    const entry = { key, controller: new AbortController(), users: 0, ready: false };
    entry.data = template
      .then(async (pattern) => {
        const url = pattern.replace('{z}', z).replace('{x}', x).replace('{y}', y);
        const bytes = await request(url, entry.controller);
        const result = prepare(bytes, x, y, z);
        entry.ready = true;
        return result;
      })
      .catch((err) => {
        if (cache.get(key) === entry) cache.delete(key);
        throw err;
      });
    cache.set(key, entry);
    if (cache.size > 18) cache.delete(cache.keys().next().value);
    return entry;
  }
  // Sibling views overzooming one vector file share its fetch. Cancel that
  // file only if the last consumer has also left the viewport.
  function release(id) {
    const entry = tasks.get(id);
    if (!entry) return;
    tasks.delete(id);
    if (--entry.users === 0 && !entry.ready) {
      if (cache.get(entry.key) === entry) cache.delete(entry.key);
      entry.controller.abort();
    }
  }
  async function render({ id, x, y, z, ratio }) {
    const level = Math.min(14, z - 1),
      factor = 2 ** (z - 1 - level);
    const entry = get(Math.floor(x / factor), Math.floor(y / factor), level);
    entry.users++;
    tasks.set(id, entry);
    try {
      const data = await entry.data;
      if (!tasks.has(id)) return null;
      const image = makeCanvas(Math.round(size * ratio));
      paint(image, data.paths, z, factor, x % factor, y % factor);
      const scale = 2 ** z / size;
      const labels = data.labels.filter(
        (p) => Math.floor(p.x * scale) === x && Math.floor(p.y * scale) === y
      );
      return { image, labels };
    } finally {
      release(id);
    }
  }
  return { render, release };
}
