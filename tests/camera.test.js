import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segment, route } from '../src/camera.js';
import { tilesAt } from '../src/streets.js';
import { createPainter } from '../src/painter.js';

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + ' != ' + y);

test('a wheel zoom keeps the point under the pointer fixed at every scale', () => {
  const anchor = 227.5;
  for (const delta of [-1.4, 0.01, 1.4]) {
    const start = { x: anchor - 150 / 2 ** 12, y: 100, z: 12 };
    const end = { x: anchor - 150 / 2 ** (12 + delta), y: 100, z: 12 + delta };
    for (let i = 0; i <= 60; i++) {
      const p = segment(start, end, i / 60);
      near((anchor - p.x) * 2 ** p.z, 150);
    }
  }
});

test('country to street and back never overshoot, reverse or lose the destination', () => {
  const a = { x: 225, y: 100, z: 5.3 },
    b = { x: 227, y: 101, z: 17 };
  for (const [from, to] of [
    [a, b],
    [b, a],
  ]) {
    const path = route(from, to, 970, 5);
    assert.deepEqual(path.at(0), from);
    assert.deepEqual(path.at(1), to);
    let last = from;
    for (let i = 1; i <= 100; i++) {
      const p = path.at(i / 100);
      assert.ok((p.z - last.z) * (to.z - from.z) > 0);
      assert.ok(Math.hypot(b.x - p.x, b.y - p.y) * 2 ** p.z < 100);
      last = p;
    }
  }
});

test('a long street-to-street trip arcs out and back between bounded endpoints', () => {
  const a = { x: 230, y: 95, z: 17 },
    b = { x: 219, y: 107, z: 16 };
  const path = route(a, b, 860, 5);
  assert.ok(path.duration <= 1000);
  const samples = Array.from({ length: 101 }, (_, i) => path.at(i / 100));
  assert.ok(samples.every((p) => p.z >= 5 && p.z <= 17 && p.x >= b.x && p.x <= a.x));
  assert.ok(samples[50].z < 8);
  assert.ok(samples[49].x > samples[50].x && samples[50].x > samples[51].x);
  assert.deepEqual(samples.at(-1), b);
});

test('padded and parent tile sets cover both axes at fractional scales, with no duplicates', () => {
  const center = { x: 227.4, y: 100.8 };
  for (const [w, h] of [
    [320, 568],
    [1440, 900],
    [2240, 1150],
  ]) {
    for (const zoom of [11.48, 13.6, 16.99]) {
      for (const level of [Math.round(zoom), Math.round(zoom) - 3]) {
        const tiles = tilesAt(center, zoom, level, w, h, 105);
        const keys = new Set(tiles.map((t) => t.key));
        assert.equal(keys.size, tiles.length);
        const span = 512 * 2 ** (zoom - level);
        for (const dx of [-w / 2 - 104, 0, w / 2 + 104]) {
          for (const dy of [-h / 2 - 104, 0, h / 2 + 104]) {
            const x = Math.floor((center.x * 2 ** zoom + dx) / span);
            const y = Math.floor((center.y * 2 ** zoom + dy) / span);
            assert.ok(keys.has([level, x, y].join('/')));
          }
        }
      }
    }
  }
});

test('tile metadata cannot redirect downloads to another origin', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    urls.push(url);
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    assert.equal(opts.redirect, 'error');
    return {
      ok: true,
      json: async () => ({ tiles: ['https://tiles.openfreemap.org.example.com/planet/{z}/{x}/{y}'] }),
    };
  });
  const painter = createPainter(() => assert.fail('unexpected draw'));
  await assert.rejects(painter.render({ id: 1, x: 0, y: 0, z: 14, ratio: 1 }), /Unexpected tile host/);
  assert.deepEqual(urls, ['https://tiles.openfreemap.org/planet']);
});
