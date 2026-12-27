import { streetMap } from './streets.js';
import { icon } from './icons.js';
import { camera } from './camera.js';
import { groupStores, regions, prefecture, distance, s1 } from './stores.js';

const country = [
  [26, 127.1],
  [45.5, 146],
];
const japan = L.latLngBounds(country);
const $ = (id) => document.getElementById(id);

export function createMap(atlas, hooks) {
  const map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0,
    doubleClickZoom: false,
    scrollWheelZoom: false,
    bounceAtZoomLimits: false,
    trackResize: false,
    zoomDelta: 1,
    maxBounds: [
      [13, 107],
      [56, 167],
    ],
    maxBoundsViscosity: 0.89,
    minZoom: 3.2,
    maxZoom: 18,
    zoomAnimation: false,
    fadeAnimation: false,
  });
  const detail = streetMap(map, atlas, (missing) => {
    $('notice').hidden = !missing;
  });
  $('retry').onclick = () => {
    $('notice').hidden = true;
    detail.retry();
  };
  const markers = L.layerGroup().addTo(map);
  const leaders = L.layerGroup().addTo(map);
  const records = new Map();
  const deco = L.layerGroup().addTo(map);
  L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 90 }).addTo(map);
  const pinById = new Map();
  let data = [],
    selected = null,
    language,
    t,
    here,
    drawing = 0,
    renderedBounds;
  const latlng = (s) => [s.lat, s.lng];
  // The live map keeps its full height behind a mobile sheet. Only the
  // visible rectangle changes, so opening a card never clears the canvas.
  let viewport = L.point(0, 0),
    inset = 0,
    leftInset = 0;
  const size = () => viewport;
  const offset = () => L.point(leftInset, inset);
  const focus = () => viewport.divideBy(2).add(offset());
  const shift = () => focus().subtract(map.getSize().divideBy(2));
  const motion = camera(map, focus, detail.warm);
  function navigate(center, z, options) {
    motion.go(map.unproject(map.project(center, z).subtract(shift()), z), z, options);
  }
  function view() {
    const target = motion.target();
    const z = target?.zoom ?? map.getZoom();
    const center = target?.center ?? map.getCenter();
    return {
      center: map.unproject(map.project(center, z).add(shift()), z),
      zoom: z,
      country: z - map.getMinZoom() < 0.2,
    };
  }
  const fitOpts = () => ({
    paddingTopLeft: [size().x < 590 ? 26 : 48, size().y < 480 ? 50 : 65],
    paddingBottomRight: [size().x < 590 ? 27 : 62, size().y < 560 ? 54 : 67],
  });
  function fitBounds(bounds, cap, options) {
    const opts = fitOpts();
    const a = L.point(opts.paddingTopLeft),
      b = L.point(opts.paddingBottomRight);
    const z = Math.min(cap, map.getBoundsZoom(bounds, false, a.add(b).add(map.getSize().subtract(size()))));
    const c = map
      .project(bounds.getSouthWest(), z)
      .add(map.project(bounds.getNorthEast(), z))
      .add(b.subtract(a))
      .divideBy(2);
    navigate(map.unproject(c, z), z, options);
  }
  function fitAll(options) {
    fitBounds(japan, 6.2, options);
  }
  function fit(rows, cap = 15, options) {
    if (!rows.length || rows.length === hooks.total) return fitAll(options);
    fitBounds(L.latLngBounds(rows.map(latlng)), cap, options);
  }
  function label(ll, text, style) {
    L.marker(ll, {
      icon: L.divIcon({ className: 'geo-label ' + style, html: text, iconSize: [0, 0] }),
      keyboard: false,
      interactive: false,
      zIndexOffset: -2000,
    }).addTo(deco);
  }
  function labels(zoom) {
    deco.clearLayers();
    if (zoom >= 7.5) return;
    const jp = language === 'ja';
    if (zoom > 4.3 && size().y > 480) {
      label([39.9, 134.1], t('seaJapan'), 'sea');
      label([31.35, 143.5], t('pacific'), 'sea');
    }
    if (zoom >= 6.35 && size().x > 560) {
      for (const [, ja, en, lat, lng] of regions) label([lat + 0.57, lng], jp ? ja : en, 'land');
    }
  }

  // Move dense region medallions apart, keeping their true positions with leaders.
  // Projected pixels are independent of panning and device pixel ratio.
  function spread(groups, diameter) {
    for (const g of groups) {
      g.ox = g.x;
      g.oy = g.y;
    }
    for (let pass = 0; pass < 28; pass++) {
      for (let i = 0; i < groups.length; i++)
        for (let j = 0; j < i; j++) {
          const a = groups[i],
            b = groups[j],
            dx = a.x - b.x,
            dy = a.y - b.y;
          const d = Math.hypot(dx, dy);
          if (d >= diameter) continue;
          const f = (diameter - d) / 2 / (d || 1);
          a.x += (dx || 0.01) * f;
          b.x -= (dx || 0.01) * f;
          a.y += dy * f;
          b.y -= dy * f;
        }
    }
  }
  function drill(group, zoom) {
    const rows = group.items;
    if (rows.length === 1) return hooks.select(rows[0]);
    const bounds = L.latLngBounds(rows.map(latlng));
    if (zoom >= 17.9 || distance(bounds.getNorthEast(), bounds.getSouthWest()) < 0.035) {
      hooks.stack(rows);
      return;
    }
    hooks.explore(group.region);
    layout();
    const opts = fitOpts();
    const padding = L.point(opts.paddingTopLeft)
      .add(opts.paddingBottomRight)
      .add(map.getSize().subtract(size()));
    const target = Math.min(
      18,
      Math.max(zoom + 1.1, zoom < 6.35 ? 6.5 : 0, map.getBoundsZoom(bounds, false, padding))
    );
    navigate(bounds.getCenter(), target);
  }
  function render() {
    const z = map.getZoom(),
      overview = z < 6.35;
    renderedZoom = z;
    const small = size().x < 590 || size().y < 500;
    const focused = document.activeElement?.dataset?.point;
    // Compute clusters before culling so no shop changes groups at a viewport edge.
    renderedBounds = map.getBounds().pad(0.65);
    const groups = groupStores(data, z, (s) => map.project(latlng(s), z)).filter(
      (g) => overview || renderedBounds.contains(map.unproject(L.point(g.x, g.y), z))
    );
    const from = (g) => map.unproject(L.point(g.x, g.y), z);
    const compact = overview && size().y < 500;
    const diameter = compact ? 36 : small ? 42 : 50;
    if (overview) spread(groups, diameter + (compact ? 10 : small ? 13 : 12));
    const retained = new Set();
    leaders.clearLayers();
    pinById.clear();
    labels(z);
    const origin = map.getPixelBounds().min.add(offset());
    const boxes = groups.map((g) => [
      g.x - diameter / 2,
      g.y - diameter / 2,
      g.x + diameter / 2,
      g.y + diameter / 2,
    ]);
    for (const group of groups) {
      const { items, region, x, y } = group;
      const picked = items.find((s) => s.id === selected);
      const first = picked || items[0],
        count = items.length;
      const active = !!picked;
      const one = count === 1 || (active && z >= 14);
      const area = region !== null ? regions[region] : null;
      const name = one
        ? first.name
        : area
          ? area[language === 'ja' ? 1 : 2]
          : items.every((s) => s.pref === first.pref)
            ? prefecture(first.pref, language)
            : '';
      const title = one ? name : [name, count + ' ' + t('total')].filter(Boolean).join(' · ');
      const px = one ? 38 : overview ? diameter : count > 20 ? 46 : count > 5 ? 42 : 38;
      const indie = items.filter((s) => s.type === 'indie').length;
      const ratio = ((indie * 100) / count).toFixed(2);
      const pin = document.createElement('span');
      pin.className = one
        ? 'pin ' + first.type + (s1(first) ? ' supports' : '')
        : 'group' + (overview ? ' regional' : '') + (compact ? ' compact' : '');
      pin.style.setProperty('--ratio', ratio + '%');
      if (one) {
        pin.innerHTML = '<i></i>';
        if (s1(first)) pin.insertAdjacentHTML('beforeend', '<span class="cup">' + icon('trophy') + '</span>');
        if (active) {
          const tag = document.createElement('strong');
          tag.textContent = first.name + (count > 1 ? '  +' + (count - 1) : '');
          tag.lang = 'ja';
          pin.append(tag);
        }
      } else pin.textContent = count;
      if (name && !one && (area || z < 7.6)) {
        const w = name.length * (language === 'ja' ? (small ? 12 : 14) : small ? 7 : 8) + 7,
          h = 19;
        const pos = area?.[5] || 'right',
          gap = px / 2 + 4;
        const options = {
          left: [-gap - w, -h / 2],
          right: [gap, -h / 2],
          top: [-w / 2, -gap - h],
          bottom: [-w / 2, gap],
        };
        const positions = [pos, 'right', 'left', 'top', 'bottom'];
        for (const place of ['tr', 'br', 'tl', 'bl']) {
          options[place] = [
            place[1] === 'r' ? gap * 0.72 : -gap * 0.72 - w,
            place[0] === 't' ? -gap * 0.68 - h : gap * 0.68,
          ];
          positions.push(place);
        }
        for (const side of new Set(positions)) {
          const [dx, dy] = options[side],
            l = x + dx,
            u = y + dy;
          if (
            area &&
            (l - origin.x < 5 ||
              l + w - origin.x > size().x - 5 ||
              u - origin.y < 4 ||
              u + h - origin.y > size().y - 8)
          )
            continue;
          if (boxes.some(([a, b, c, d]) => l < c && l + w > a && u < d && u + h > b)) continue;
          const el = document.createElement('b');
          el.textContent = name;
          Object.assign(el.style, { left: dx + px / 2 + 'px', top: dy + px / 2 + 'px', width: w + 'px' });
          pin.append(el);
          boxes.push([l, u, l + w, u + h]);
          break;
        }
      }
      if (overview && Math.hypot(x - group.ox, y - group.oy) > px / 2 + 10) {
        const anchor = from({ x: group.ox, y: group.oy });
        L.polyline([anchor, from(group)], { weight: 1.6, color: '#30435c', interactive: false }).addTo(
          leaders
        );
        L.circleMarker(anchor, { radius: 1.5, weight: 1, color: '#30435c', interactive: false }).addTo(
          leaders
        );
      }
      // Replacing an element between pointerdown and click drops the tap.
      const key = one ? 'store:' + first.id : 'group:' + items.map((s) => s.id).join(',');
      retained.add(key);
      const at = active && one ? latlng(first) : from(group);
      const activate = () => (active && one && count > 1 ? hooks.stack(items) : drill(group, map.getZoom()));
      const signature = [
        title,
        px,
        pin.className,
        active,
        ratio,
        count,
        language,
        pin.querySelector('b')?.style.cssText,
      ].join('|');
      let record = records.get(key);
      if (!record) {
        const marker = L.marker(at, {
          icon: L.divIcon({ className: 'spot' + (active ? ' active' : ''), html: pin, iconSize: [px, px] }),
          title,
          alt: title,
          riseOnHover: true,
          zIndexOffset: active ? 950 : 0,
          autoPanOnFocus: false,
        }).addTo(markers);
        const el = marker.getElement();
        record = { marker, el, signature, activate };
        records.set(key, record);
        marker.on('click', () => record.activate());
        el.addEventListener('keydown', (e) => {
          if (e.key !== ' ' && e.key !== 'Enter') return;
          e.preventDefault();
          e.stopPropagation();
          record.activate();
        });
      } else {
        record.activate = activate;
        if (record.signature !== signature) {
          const el = record.el;
          el.classList.toggle('active', active);
          el.replaceChildren(pin);
          el.title = title;
          el.style.width = el.style.height = px + 'px';
          el.style.marginLeft = el.style.marginTop = -px / 2 + 'px';
          record.marker.setZIndexOffset(active ? 950 : 0);
          record.signature = signature;
        }
        if (!record.marker.getLatLng().equals(at)) record.marker.setLatLng(at);
      }
      const { marker, el } = record;
      el.dataset.point = first.id;
      el.setAttribute('aria-label', title);
      el.tabIndex = visible(marker.getLatLng()) ? 0 : -1;
      for (const s of items) pinById.set(s.id, el);
      if (el.tabIndex !== -1 && focused && items.some((s) => String(s.id) === focused))
        el.focus({ preventScroll: true });
    }
    for (const [key, record] of records) {
      if (retained.has(key)) continue;
      markers.removeLayer(record.marker);
      records.delete(key);
    }
    $('minus').disabled = z <= map.getMinZoom() + 0.0001;
    $('plus').disabled = z >= 18;
    if (z < 7.5) $('notice').hidden = true;
    $('atlas').classList.toggle('streets', z >= 7.5);
    detail.update(language);
  }
  function draw() {
    if (!drawing)
      drawing = requestAnimationFrame(() => {
        drawing = 0;
        render();
      });
  }
  function layout() {
    const atlas = $('atlas'),
      container = $('map');
    map.invalidateSize({ pan: false, animate: false });
    viewport = L.point(atlas.clientWidth, atlas.clientHeight);
    inset = -container.offsetTop;
    leftInset = -container.offsetLeft;
    const { paddingTopLeft: a, paddingBottomRight: b } = fitOpts();
    const pad = L.point(a).add(b).add(map.getSize().subtract(size()));
    const scale = Math.min(
      (map.getSize().x - pad.x) /
        Math.abs(map.project(japan.getNorthEast(), 0).x - map.project(japan.getSouthWest(), 0).x),
      (map.getSize().y - pad.y) /
        Math.abs(map.project(japan.getNorthEast(), 0).y - map.project(japan.getSouthWest(), 0).y)
    );
    const min = Math.min(6.1, Math.max(3, Math.log2(Math.max(1, scale)) - 0.1));
    map.options.minZoom = min;
    // Constrain the visible region rather than the part behind the sheet.
    const hiddenBottom = map.getSize().y - inset - viewport.y;
    map.options.maxBounds = L.latLngBounds(
      map.unproject(map.project([13, 107], min).add([-leftInset, hiddenBottom]), min),
      map.unproject(map.project([56, 167], min).subtract([0, inset]), min)
    );
    draw();
  }
  function visible(s) {
    const p = map.latLngToContainerPoint(latlng(s)).subtract(offset());
    return p.x >= 0 && p.x <= viewport.x && p.y >= 0 && p.y <= viewport.y;
  }
  let renderedZoom = -1;
  map.on('move', () => {
    const z = map.getZoom();
    if (!data.length) return;
    if (Math.abs(z - renderedZoom) > 0.98 || !renderedBounds?.contains(map.getBounds())) draw();
  });
  // A pinch held still before release ends with moveend only on
  // Leaflet 1.9.4. Reconcile final zoom and scope even without zoomend.
  map.on('moveend', () => {
    const z = map.getZoom(),
      bounds = map.getBounds();
    if (data.length && z < 6.35) hooks.overview();
    if (z !== renderedZoom || z < 6.35 || !renderedBounds?.contains(bounds)) draw();
    markers.eachLayer((m) => {
      if (m instanceof L.Marker) m.getElement().tabIndex = visible(m.getLatLng()) ? 0 : -1;
    });
    hooks.move();
  });
  $('plus').onclick = () => motion.zoom(1);
  $('minus').onclick = () => motion.zoom(-1);
  layout();
  fitAll({ instant: true });
  return {
    update(rows, lang, tr, chosen) {
      data = rows;
      language = lang;
      t = tr;
      selected = chosen;
      draw();
    },
    fit,
    layout,
    needsLayout: () =>
      viewport.x !== $('atlas').clientWidth ||
      viewport.y !== $('atlas').clientHeight ||
      inset !== -$('map').offsetTop ||
      leftInset !== -$('map').offsetLeft,
    view,
    restore(previous, options) {
      navigate(previous.center, Math.max(map.getMinZoom(), previous.zoom), options);
      draw();
    },
    clearPosition() {
      if (here) here.remove();
      here = null;
    },
    visible,
    zoom: () => map.getZoom(),
    wholeCountry: () => visible(japan.getSouthWest()) && visible(japan.getNorthEast()),
    show(s, options) {
      layout();
      const crowded = data.some((other) => s.id !== other.id && distance(s, other) < 0.09);
      navigate(latlng(s), Math.max(crowded ? 17 : 16, Math.round(map.getZoom())), options);
      draw();
    },
    highlight(id, on) {
      pinById.get(id)?.classList.toggle('highlight', on);
    },
    position(pos, rows) {
      layout();
      if (!here)
        here = L.marker(pos, {
          icon: L.divIcon({ className: 'here', iconSize: [16, 16] }),
          title: t('me'),
          interactive: false,
          keyboard: false,
          zIndexOffset: 1500,
        }).addTo(map);
      here.setLatLng(pos);
      fit([pos, ...rows.slice(0, 3)], 15);
    },
  };
}
