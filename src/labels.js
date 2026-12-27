export function streetLabels(map) {
  const words = new Map();
  // A single label pass across tile seams keeps repeated station names and
  // district names away from each other, and gives store markers first choice.
  return function drawLabels(pins, language) {
    const used = new Set();
    const zoom = map.getZoom();
    if (zoom < 7.5) {
      for (const marker of words.values()) marker.remove();
      words.clear();
      return;
    }
    const container = map.getContainer();
    const rect = container.getBoundingClientRect();
    const clip = container.parentElement.getBoundingClientRect();
    const clipTop = clip.top - rect.top,
      clipBottom = clip.bottom - rect.top;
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
    for (const el of document.querySelectorAll(
      '#fit,#actions,.language,#mobile-switch,.leaflet-control-scale,#credits'
    )) {
      const box = area(el);
      if (box) taken.push(box);
    }
    const names = new Set();
    const candidates = pins.sort((a, b) => Number(b.station) - Number(a.station) || a.rank - b.rank);
    for (const { x: wx, y: wy, ja, en, station } of candidates) {
      const ll = map.unproject([wx, wy], 0);
      const { x, y } = map.latLngToContainerPoint(ll);
      const key = station ? ja.replace(/^JR(東日本|西日本)?/, '').replace(/駅$/, '') : ja;
      if (y < clipTop + 15 || y > clipBottom - 20 || names.has(key)) continue;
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
          l >= clip.left - rect.left + 6 &&
          r <= rect.width - 6 &&
          !taken.some(
            ([left, top, right, bottom]) => r + 5 > left && l - 5 < right && y + 13 > top && y - 13 < bottom
          )
      );
      if (!box) continue;
      const [l, r] = box;
      const pad = zoom < 15 ? 102 : 52;
      const id = [text, station, local, wx, wy, box === choices[1]].join('|');
      used.add(id);
      if (!words.has(id)) {
        const node = document.createElement('span');
        if (box === choices[1]) node.className = 'west';
        node.textContent = text;
        node.lang = local ? 'ja' : 'en';
        const marker = L.marker(ll, {
          interactive: false,
          keyboard: false,
          zIndexOffset: -2300,
          icon: L.divIcon({
            html: node,
            className: 'street-name' + (station ? ' station' : ''),
            iconSize: [0, 0],
          }),
        }).addTo(map);
        words.set(id, marker);
      }
      names.add(key);
      taken.push([l - pad, y - pad, r + pad, y + pad]);
    }
    for (const [id, marker] of words) {
      if (used.has(id)) continue;
      marker.remove();
      words.delete(id);
    }
  };
}
