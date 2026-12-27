// Natural Earth geometry is stored as local Web Mercator paths. Use the same
// projection as Leaflet, drawing only the tiles in view. No call to a tile
// provider is needed to explore the country or its prefectures.
export function baseMap(shapes) {
  const paths = Object.fromEntries(Object.entries(shapes).map(([key, d]) => [key, new Path2D(d)]));
  const atlas = L.gridLayer({ tileSize: 256, maxNativeZoom: 9, noWrap: true, updateWhenIdle: true });
  atlas.createTile = ({ x, y, z }) => {
    const tile = document.createElement('canvas');
    const ratio = 2;
    tile.width = tile.height = 256 * ratio;
    const c = tile.getContext('2d');
    const k = (256 * 2 ** z) / 360000;
    c.scale(ratio, ratio);
    c.fillStyle = '#b8dee9';
    c.fillRect(0, 0, 256, 256);
    c.translate(k * 315000 - x * 256, k * 142000 - y * 256);
    c.scale(k, k);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    function draw(path, fill, stroke, width = 1) {
      if (fill) {
        c.fillStyle = fill;
        c.fill(path, 'evenodd');
      }
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = width / k;
        c.stroke(path);
      }
    }
    // A faint coastal shelf and a graticule, in the style of a printed atlas.
    for (const path of [paths.context, paths.japan]) {
      draw(path, null, '#c1e3ed', 32);
      draw(path, null, '#cbe9f0', 17);
      draw(path, null, '#ddf1f5', 7);
    }
    const step = z < 6 ? 5 : z < 8 ? 2 : 1;
    const grid = new Path2D();
    for (let i = -50; i <= 50; i += step) {
      grid.moveTo(1000 * i, -50000);
      grid.lineTo(1000 * i, 50000);
    }
    for (let i = 15; i <= 60; i += step) {
      const v = 38000 - (Math.asinh(Math.tan((i * Math.PI) / 180)) * 180000) / Math.PI;
      grid.moveTo(-50000, v);
      grid.lineTo(50000, v);
    }
    draw(grid, null, '#87b7c464', 0.75);
    draw(paths.context, '#dfe9de', '#a7c4bf', 0.8);
    draw(paths.japan, '#f8f7e8', '#89afa9', 1.1);
    draw(paths.prefectures, null, '#a2b4ab', 0.7);
    if (z >= 6) {
      draw(paths.roads, null, z >= 7 ? '#ebc195' : '#ecd7b3', z >= 7 ? 1.05 : 0.75);
      draw(paths.rivers, null, '#a5d3df', 0.85);
      draw(paths.lakes, '#a5d3df');
    }
    return tile;
  };
  return atlas;
}
