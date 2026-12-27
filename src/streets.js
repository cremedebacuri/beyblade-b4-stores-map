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
        if (!ja || feature.type !== 1 || /丁目$/.test(ja)) continue;
        const point = feature.loadGeometry()[0]?.[0];
        if (!point || point.x < 0 || point.y < 0 || point.x >= layer.extent || point.y >= layer.extent)
          continue;
        const ll = L.CRS.EPSG3857.pointToLatLng(
          L.point(x * size + point.x * k, y * size + point.y * k),
          z + 1
        );
        labels.push({
          ll,
          ja,
          en: p['name:en'] || p.name_en,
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

async function request(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(14000), credentials: 'omit' });
  if (!res.ok) throw Error('Map HTTP ' + res.status);
  return res;
}

export function streetMap(map, onFailure) {
  const grid = L.gridLayer({
    tileSize: size,
    minZoom: 8,
    maxZoom: 18,
    noWrap: true,
    keepBuffer: 1,
    bounds: [
      [20, 122],
      [46, 154],
    ],
    updateWhenIdle: true,
    updateWhenZooming: false,
  });
  const cache = new Map(),
    visible = new Map();
  const words = L.layerGroup().addTo(map);
  let template,
    frame,
    language = 'ja';
  async function metadata() {
    const data = await (await request(source)).json();
    const url = data.tiles[0];
    if (!url.startsWith(source + '/')) throw Error('Unexpected tile host');
    return url;
  }
  function get(x, y, z) {
    const key = [z, x, y].join('/');
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    template ??= metadata().catch((err) => {
      template = null;
      throw err;
    });
    const data = template
      .then(async (pattern) => {
        const url = pattern.replace('{z}', z).replace('{x}', x).replace('{y}', y);
        const response = await request(url);
        return prepare(new Uint8Array(await response.arrayBuffer()), x, y, z);
      })
      .catch((err) => {
        cache.delete(key);
        throw err;
      });
    cache.set(key, data);
    if (cache.size > 24) cache.delete(cache.keys().next().value);
    return data;
  }
  // A single label pass across tile seams keeps repeated station names and
  // district names away from each other, and gives store markers first choice.
  function drawLabels() {
    words.clearLayers();
    const zoom = map.getZoom();
    if (zoom < 7.5) return;
    const container = map.getContainer();
    const rect = container.getBoundingClientRect();
    const taken = [];
    const area = (el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return [r.left - rect.left - 8, r.top - rect.top - 6, r.right - rect.left + 8, r.bottom - rect.top + 6];
    };
    for (const el of container.querySelectorAll('.spot, .spot strong')) {
      const box = area(el);
      if (box) taken.push(box);
    }
    const legend = document.getElementById('legend');
    const legendBox = area(legend);
    if (legendBox) {
      const [l, t, r, b] = legendBox;
      const hits = taken.some(([left, top, right, bottom]) => left < r && right > l && top < b && bottom > t);
      legend.classList.toggle('covered', hits);
      if (!hits) taken.push(legendBox);
    }
    for (const el of document.querySelectorAll(
      '#fit,#actions,.language,#mobile-switch,.leaflet-control-scale,#credits'
    )) {
      const box = area(el);
      if (box) taken.push(box);
    }
    const names = new Set(),
      sets = new Set();
    let missing = false;
    const bounds = map.getPixelBounds(),
      scale = 2 ** (zoom - Math.round(zoom));
    for (const { coords, data } of visible.values()) {
      if (coords.z !== Math.round(zoom)) continue;
      const x = coords.x * size * scale,
        y = coords.y * size * scale;
      if (
        x > bounds.max.x ||
        x + size * scale < bounds.min.x ||
        y > bounds.max.y ||
        y + size * scale < bounds.min.y
      )
        continue;
      if (data) sets.add(data.labels);
      else if (data === null) missing = true;
    }
    onFailure(missing);
    const candidates = [...sets]
      .flat()
      .sort((a, b) => Number(b.station) - Number(a.station) || a.rank - b.rank);
    for (const { ll, ja, en, station } of candidates) {
      const { x, y } = map.latLngToContainerPoint(ll);
      const key = station ? ja.replace(/^JR(東日本|西日本)?/, '').replace(/駅$/, '') : ja;
      if (y < 15 || y > rect.height - 20 || names.has(key)) continue;
      const local = language === 'ja' || !en;
      const text = local ? (station ? key + '駅' : ja) : en;
      const width = Math.max(30, text.length * (local ? 13 : 7.8) + 8);
      const choices = station
        ? [
            [x - 5, x + 10 + width],
            [x - 10 - width, x + 5],
          ]
        : [[x - width / 2, x + width / 2]];
      const box = choices.find(
        ([l, r]) =>
          l >= 6 &&
          r <= rect.width - 6 &&
          !taken.some(
            ([left, top, right, bottom]) => r + 5 > left && l - 5 < right && y + 13 > top && y - 13 < bottom
          )
      );
      if (!box) continue;
      const [l, r] = box;
      const pad = zoom < 15 ? 102 : 52;
      const node = document.createElement('span');
      if (box === choices[1]) node.className = 'west';
      node.textContent = text;
      node.lang = local ? 'ja' : 'en';
      L.marker(ll, {
        interactive: false,
        keyboard: false,
        zIndexOffset: -2300,
        icon: L.divIcon({
          html: node,
          className: 'street-name' + (station ? ' station' : ''),
          iconSize: [0, 0],
        }),
      }).addTo(words);
      names.add(key);
      taken.push([l - pad, y - pad, r + pad, y + pad]);
    }
  }
  function redraw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(drawLabels);
  }
  grid.createTile = (coords, done) => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = size * Math.min(2, Math.ceil(devicePixelRatio || 1));
    const z = Math.min(14, coords.z - 1),
      factor = 2 ** (coords.z - 1 - z);
    const x = Math.floor(coords.x / factor),
      y = Math.floor(coords.y / factor);
    const entry = { coords };
    visible.set(tile, entry);
    get(x, y, z)
      .then((data) => {
        if (!visible.has(tile)) return;
        paint(tile, data.paths, coords.z, factor, coords.x % factor, coords.y % factor);
        entry.data = data;
        done(null, tile);
        redraw();
      })
      .catch((error) => {
        if (!visible.has(tile)) return;
        entry.data = null;
        done(error, tile);
        redraw();
      });
    return tile;
  };
  grid.on('tileunload', ({ tile }) => visible.delete(tile));
  map.on('moveend', redraw);
  grid.addTo(map);
  return {
    update(lang) {
      language = lang;
      redraw();
    },
    retry() {
      grid.redraw();
    },
  };
}
