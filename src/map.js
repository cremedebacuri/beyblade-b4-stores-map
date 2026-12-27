import { icon } from './icons.js';
import { baseMap } from './atlas.js';
import { groupStores, regions, prefecture, distance, s1 } from './stores.js';

const country = [
  [26, 127.1],
  [45.5, 146],
];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const japan = L.latLngBounds(country);
const $ = (id) => document.getElementById(id);

export function createMap(atlas, hooks) {
  const map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.1,
    zoomDelta: 1,
    maxBounds: [
      [13, 107],
      [56, 167],
    ],
    maxBoundsViscosity: 0.89,
    minZoom: 3.2,
    maxZoom: 18,
    zoomAnimation: !reduced.matches,
    fadeAnimation: false,
  });
  baseMap(atlas).addTo(map);
  const detail = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
    minZoom: 8,
    maxZoom: 18,
    bounds: [
      [20, 122],
      [46, 154],
    ],
    noWrap: true,
    updateWhenIdle: true,
    keepBuffer: 1,
  });
  let failed = false;
  detail
    .on('tileerror', () => {
      // Offshore tiles can be missing even while the map is healthy.
      failed = true;
    })
    .on('loading', () => {
      failed = false;
    })
    .on('load', () => {
      const unavailable = failed && !detail.getContainer()?.querySelector('.leaflet-tile-loaded');
      $('notice').hidden = !unavailable || map.getZoom() < 7.5;
    });
  detail.addTo(map);
  $('retry').onclick = () => {
    $('notice').hidden = true;
    detail.redraw();
  };
  const markers = L.layerGroup().addTo(map);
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
  const size = () => map.getSize();
  const fitOpts = () => ({
    paddingTopLeft: [size().x < 590 ? 26 : 48, size().y < 480 ? 50 : 65],
    paddingBottomRight: [size().x < 590 ? 27 : 62, size().y < 480 && size().x >= 590 ? 60 : 91],
    animate: false,
  });
  function fitAll() {
    map.fitBounds(japan, { ...fitOpts(), maxZoom: 6.2 });
  }
  function fit(rows, cap = 15) {
    if (!rows.length || rows.length === hooks.total) return fitAll();
    map.fitBounds(L.latLngBounds(rows.map(latlng)), { ...fitOpts(), maxZoom: cap });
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
      if (size().x > 660) {
        label([37.35, 127.8], t('korea'), 'land');
        label([42.3, 126], t('china'), 'land');
      }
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
    const opts = fitOpts();
    const padding = L.point(opts.paddingTopLeft).add(opts.paddingBottomRight);
    const target = Math.min(
      18,
      Math.max(zoom + 1.1, zoom < 6.35 ? 6.5 : 0, map.getBoundsZoom(bounds, false, padding))
    );
    map.setView(bounds.getCenter(), target, { animate: !reduced.matches && target - zoom < 3 });
    hooks.explore(group.region);
  }
  function render() {
    const z = map.getZoom(),
      overview = z < 6.35;
    const small = size().x < 590 || size().y < 500;
    const focused = document.activeElement?.dataset?.point;
    // Compute clusters before culling so no shop changes groups at a viewport edge.
    renderedBounds = map.getBounds().pad(0.45);
    const groups = groupStores(data, z, (s) => map.project(latlng(s), z)).filter(
      (g) => overview || renderedBounds.contains(map.unproject(L.point(g.x, g.y), z))
    );
    const from = (g) => map.unproject(L.point(g.x, g.y), z);
    const diameter = small ? 42 : 54;
    if (overview) spread(groups, diameter + (small ? 13 : 12));
    markers.clearLayers();
    pinById.clear();
    labels(z);
    const origin = map.getPixelBounds().min;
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
        : 'group' + (overview ? ' regional' : '');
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
      if (overview && Math.hypot(x - group.ox, y - group.oy) > px / 2) {
        const anchor = from({ x: group.ox, y: group.oy });
        L.polyline([anchor, from(group)], { weight: 1.6, color: '#30435c', interactive: false }).addTo(
          markers
        );
        L.circleMarker(anchor, { radius: 2.5, color: '#30435c', interactive: false }).addTo(markers);
      }
      const marker = L.marker(active && one ? latlng(first) : from(group), {
        icon: L.divIcon({ className: 'spot' + (active ? ' active' : ''), html: pin, iconSize: [px, px] }),
        title,
        alt: title,
        riseOnHover: true,
        zIndexOffset: active ? 950 : 0,
        autoPanOnFocus: false,
      })
        .on('click', () => (active && one && count > 1 ? hooks.stack(items) : drill(group, z)))
        .addTo(markers);
      const el = marker.getElement();
      el.dataset.point = first.id;
      el.setAttribute('aria-label', title);
      if (!map.getBounds().contains(marker.getLatLng())) el.tabIndex = -1;
      el.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          marker.fire('click');
        }
      });
      for (const s of items) pinById.set(s.id, el);
      if (el.tabIndex !== -1 && focused && items.some((s) => String(s.id) === focused))
        el.focus({ preventScroll: true });
    }
    $('minus').disabled = z <= map.getMinZoom();
    $('plus').disabled = z >= 18;
    if (z < 7.5) $('notice').hidden = true;
  }
  function draw() {
    cancelAnimationFrame(drawing);
    drawing = requestAnimationFrame(render);
  }
  function layout() {
    map.invalidateSize({ pan: false });
    map.setMinZoom(3);
    const { paddingTopLeft: a, paddingBottomRight: b } = fitOpts();
    map.setMinZoom(Math.min(6.1, Math.max(3, map.getBoundsZoom(japan, false, L.point(a).add(b)) - 0.1)));
  }
  map.on('zoomend', () => {
    if (map.getZoom() < 6.35) hooks.overview();
    draw();
  });
  map.on('moveend', () => {
    const bounds = map.getBounds();
    if (map.getZoom() < 6.35 || !renderedBounds?.contains(bounds)) draw();
    markers.eachLayer((m) => {
      if (m instanceof L.Marker) m.getElement().tabIndex = bounds.contains(m.getLatLng()) ? 0 : -1;
    });
    hooks.move();
  });
  $('plus').onclick = () => map.zoomIn(1);
  $('minus').onclick = () => map.zoomOut(1);
  layout();
  fitAll();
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
    view: () => ({
      center: map.getCenter(),
      zoom: map.getZoom(),
      country: map.getZoom() - map.getMinZoom() < 0.2,
    }),
    restore(view) {
      map.setView(view.center, view.zoom, { animate: false });
      draw();
    },
    clearPosition() {
      if (here) here.remove();
      here = null;
    },
    visible: (s) => map.getBounds().contains(latlng(s)),
    show(s) {
      layout();
      const crowded = data.some((other) => s.id !== other.id && distance(s, other) < 0.09);
      map.setView(latlng(s), Math.max(crowded ? 17 : 16, Math.round(map.getZoom())), { animate: false });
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
