// Coordinates here are projected world pixels at zoom zero. Interpolate the
// centre by inverse scale so the chosen point travels towards the centre of
// the screen, rather than flying out of view halfway through a deep zoom.
export function segment(a, b, t) {
  const dz = b.z - a.z;
  const u = Math.abs(dz) < 1e-6 ? t : Math.expm1(-Math.LN2 * dz * t) / Math.expm1(-Math.LN2 * dz);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + dz * t };
}

export function route(a, b, width, min) {
  const low = Math.min(a.z, b.z);
  const screens = (Math.hypot(b.x - a.x, b.y - a.y) * 2 ** low) / Math.max(260, width);
  const depth = Math.max(0, Math.min(low - min, Math.log2(screens / 0.95)));
  const travel = Math.abs(b.z - a.z) + 2 * depth;
  const duration = Math.min(990, 240 + 42 * travel + 65 * Math.min(screens, 2));
  // For distant shops, follow a circular arc in (distance, view radius)
  // space. Easing once along the arc keeps moving through its highest point.
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const radius = Math.max(260, width) / 2;
  const start = radius / 2 ** a.z,
    finish = radius / 2 ** b.z;
  const c = depth >= 0.55 ? (d * d + finish * finish - start * start) / (2 * d) : 0;
  const r = Math.hypot(c, start);
  const left = Math.asinh(-c / start),
    right = Math.asinh((d - c) / finish);
  function at(t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    const u = t * t * (3 - 2 * t);
    if (depth < 0.55) return segment(a, b, u);
    const angle = left + (right - left) * u;
    const f = (c + r * Math.tanh(angle)) / d;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      z: Math.max(min, Math.log2((radius * Math.cosh(angle)) / r)),
    };
  }
  return { duration, at };
}

export function camera(map, focus, warm) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const container = map.getContainer();
  let flight,
    frame = 0;
  const current = () => {
    const p = map.project(map.getCenter(), 0);
    return { x: p.x, y: p.y, z: map.getZoom() };
  };
  const limit = (z) => Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), z));
  const ll = (p) => map.unproject(L.point(p.x, p.y), 0);
  // Leaflet 1.9.4's own flyTo uses this event sequence. Keep these calls
  // together so gestures, scale control and marker projection use one clock.
  function move(p) {
    map._move(ll(p), p.z, { flyTo: true, pinch: true });
  }
  function stop(finish = false) {
    if (!flight) return;
    cancelAnimationFrame(frame);
    const last = flight;
    flight = null;
    if (finish) move(last.end);
    map._moveEnd(last.zooming);
  }
  function tick(now) {
    if (!flight) return;
    const { path, wheel, end } = flight;
    flight.elapsed += Math.min(42, Math.max(0, now - flight.time));
    flight.time = now;
    const t = flight.elapsed / path.duration;
    if (t >= 1 || reduced.matches) return stop(true);
    move(wheel ? segment(path.from, end, 1 - (1 - t) ** 3) : path.at(t));
    if (flight) frame = requestAnimationFrame(tick);
  }
  function go(center, z, options = {}) {
    z = limit(z);
    center = map._limitCenter(L.latLng(center), z, map.options.maxBounds);
    if (!map.getZoom() || options.instant || reduced.matches) {
      stop();
      map.setView(center, z, { animate: false });
      return;
    }
    const a = current(),
      end = map.project(center, 0);
    end.z = z;
    if (Math.abs(end.z - a.z) < 0.001 && Math.hypot(end.x - a.x, end.y - a.y) * 2 ** z < 0.75) {
      stop();
      return;
    }
    const same = (p, q) => Math.abs(p.z - q.z) < 0.0001 && Math.hypot(p.x - q.x, p.y - q.y) * 2 ** q.z < 0.5;
    if (flight && same(flight.end, end)) return;
    const path = route(a, end, Math.min(map.getSize().x, map.getSize().y), map.getMinZoom());
    path.from = a;
    if (options.wheel) path.duration = 165;
    if (options.duration) path.duration = Math.min(options.duration, path.duration);
    const zooming = Boolean(
      flight?.zooming || Math.abs(a.z - z) > 0.0001 || Math.abs(path.at(0.5).z - z) > 0.0001
    );
    if (!flight) {
      // Public stop() resets the view when zoomSnap is zero, emitting a
      // false moveend before every trip and fetching the abandoned view.
      map._stop();
      map._moveStart(zooming);
    } else if (zooming && !flight.zooming) map.fire('zoomstart');
    cancelAnimationFrame(frame);
    flight = { time: performance.now(), elapsed: 0, path, end, wheel: options.wheel, zooming };
    warm(center, z, options.wheel);
    frame = requestAnimationFrame(tick);
  }
  function zoom(delta, point = focus(), wheel = false) {
    const z = limit((flight?.end.z ?? map.getZoom()) + delta);
    if (z === flight?.end.z || (!flight && z === map.getZoom())) return;
    const anchor = map.containerPointToLatLng(point);
    const offset = point.subtract(map.getSize().divideBy(2));
    const next = map.unproject(map.project(anchor, z).subtract(offset), z);
    go(next, z, { wheel });
  }
  container.addEventListener(
    'wheel',
    (e) => {
      if (!e.deltaY) return;
      e.preventDefault();
      const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? container.clientHeight : 1);
      const step = Math.max(-1.45, Math.min(1.45, -pixels / (e.ctrlKey ? 42 : 120)));
      zoom(step, map.mouseEventToContainerPoint(e), true);
    },
    { passive: false }
  );
  map.on('dblclick', (e) => zoom(e.originalEvent.shiftKey ? -1 : 1, e.containerPoint));
  container.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (['+', '=', '-', '_'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      zoom(e.key === '-' || e.key === '_' ? -1 : 1);
    } else if (e.key.startsWith('Arrow')) stop();
  });
  for (const type of ['pointerdown', 'touchstart', 'mousedown']) {
    container.addEventListener(type, () => stop(), { capture: true, passive: true });
  }
  reduced.addEventListener('change', () => {
    if (reduced.matches) stop(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop(true);
  });
  return { go, zoom, stop, target: () => flight && { center: ll(flight.end), zoom: flight.end.z } };
}
