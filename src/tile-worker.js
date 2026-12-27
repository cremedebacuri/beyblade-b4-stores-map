import { createPainter } from './painter.js';

const engine = createPainter((size) => new OffscreenCanvas(size, size));
self.onmessage = async ({ data }) => {
  const { id, key } = data;
  if (data.cancel) {
    engine.release(id);
    return;
  }
  try {
    const result = await engine.render(data);
    if (!result) return;
    const image = result.image.transferToImageBitmap();
    self.postMessage({ key, id, image, labels: result.labels }, [image]);
  } catch {
    self.postMessage({ key, id, error: true });
  }
};
