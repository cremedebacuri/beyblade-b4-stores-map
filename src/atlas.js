// One persistent local overview. The viewport can always sample this even
// while a new neighbourhood is downloading or the network is unavailable.

const z = 6,
  k = (256 * 2 ** z) / 360000;
const left = Math.floor(284000 * k),
  top = Math.floor(109000 * k);
// The pre-rendered copy keeps geometry processing out of the first gesture.
// Use the local vectors as a fallback if the image cannot be decoded.
export function renderOverview(shapes, relief) {
  const paths = Object.fromEntries(Object.entries(shapes).map(([key, d]) => [key, new Path2D(d)]));
  const image = document.createElement('canvas');

  image.width = Math.ceil(73000 * k);
  image.height = Math.ceil(63000 * k);
  const c = image.getContext('2d', { alpha: false });
  const water = c.createRadialGradient(
    image.width * 0.48,
    image.height * 0.44,
    80,
    image.width * 0.48,
    image.height * 0.44,
    image.width * 0.55
  );
  water.addColorStop(0, '#cee7fa');
  water.addColorStop(1, '#a8cfee');
  c.fillStyle = water;
  c.fillRect(0, 0, image.width, image.height);
  c.translate(k * 315000 - left, k * 142000 - top);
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
  for (const path of [paths.context, paths.japan]) {
    draw(path, null, '#d9eff870', 6);
    draw(path, null, '#e2f5ff9c', 2.5);
  }
  draw(paths.context, '#e4eddf');
  draw(paths.japan, '#f7f7ed');
  if (relief) {
    // Build time only. Natural Earth 1:50m, 30 samples per degree.
    // North-up crop from 104 E, 58 N. Reproject into the atlas.
    const hill = document.createElement('canvas');
    hill.width = image.width;
    hill.height = image.height;
    const ctx = hill.getContext('2d');
    const pixels = ctx.createImageData(hill.width, hill.height);
    const buf = pixels.data;
    for (let y = 0; y < hill.height; y++) {
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (top + y)) / (256 * 2 ** z)))) * 180) / Math.PI;
      const row = Math.floor((58 - lat) * 30) * 2160;
      for (let x = 0; x < hill.width; x++) {
        const i = row + Math.floor(((x + left) / k / 1000 - 284) * 30);
        const shade = relief[i] - 206;
        const slope = Math.min(
          1,
          (Math.abs(shade) + Math.abs(relief[i + 1] - 206) + Math.abs(relief[i + 2160] - 206)) / 45
        );
        const p = (y * hill.width + x) * 4;
        buf[p] = 247 - 49 * slope + shade * 0.66;
        buf[p + 1] = 247 - 17 * slope + shade * 0.48;
        buf[p + 2] = 237 - 38 * slope + shade * 0.55;
        buf[p + 3] = 255;
      }
    }
    ctx.putImageData(pixels, 0, 0);
    for (const path of [paths.context, paths.japan]) {
      c.save();
      c.clip(path, 'evenodd');
      c.resetTransform();
      c.globalAlpha = path === paths.japan ? 1 : 0.52;
      c.drawImage(hill, 0, 0);
      c.restore();
    }
  }
  draw(paths.prefectures, null, '#9aaeacaa', 0.85);
  draw(paths.rivers, null, '#b8daf4', 1);
  draw(paths.lakes, '#b2d7f4');
  return image;
}
export async function loadOverview(load) {
  const image = new Image();
  image.src = 'data/overview.webp';
  try {
    await image.decode();
    return image;
  } catch {
    return renderOverview(await load('atlas'));
  }
}
export function baseMap(image) {
  return (ctx, origin, zoom, ratio) => {
    const scale = ratio * 2 ** (zoom - z);
    ctx.fillStyle = '#a8cfee';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    // Crop in source space instead of sending enormous destination rects
    // to graphics drivers when viewing a single street.
    const x = (origin.x * ratio) / scale - left,
      y = (origin.y * ratio) / scale - top;
    ctx.drawImage(
      image,
      x,
      y,
      ctx.canvas.width / scale,
      ctx.canvas.height / scale,
      0,
      0,
      ctx.canvas.width,
      ctx.canvas.height
    );
  };
}
