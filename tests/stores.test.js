import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matches, prepare, s1, groupStores, address, regionId, distance, fold, note } from '../src/stores.js';
const raw = JSON.parse(readFileSync(new URL('../data/stores.json', import.meta.url)));
const stores = raw.map(prepare);
const search = (q, filters = {}, saved = new Set()) => matches(stores, { q, ...filters }, saved);

test('the directory has stable keys, valid map positions and no repeated prefecture prefix', () => {
  assert.equal(new Set(stores.map((s) => s.id)).size, stores.length);
  assert.equal(new Set(stores.map((s) => s.pref)).size, 47);
  for (const s of stores) {
    assert.ok(Number.isInteger(s.id) && s.id > 0);
    assert.ok(s.lat > 24 && s.lat < 46 && s.lng > 122 && s.lng < 147, String(s.id));
    assert.ok(['indie', 'chain'].includes(s.type));
    assert.match(s.phone, /^[0-9-]+$/);
    assert.ok(s.address && s.name && s.company);
    assert.doesNotMatch(address(s), /^(.{2,3}[都道府県])\1/);
  }
});

test('search handles kana, case, full-width numbers, phone punctuation and multiple terms', () => {
  assert.equal(fold('ﾄｲｻﾞらｽ'), fold('トイザラス'));
  assert.equal(fold('Ｔōｋｙｏ'), fold('tokyo'));
  assert.equal(search('03-5209-3330')[0].id, 1087);
  assert.equal(search('０３５２０９３３３０')[0].id, 1087);
  for (const q of ['東京 アニメイト 秋葉原', 'ＡＫＩＨＡＢＡＲＡ', 'あきはばら', 'Chiyoda animate']) {
    assert.ok(
      search(q).some((s) => s.id === 1087),
      q
    );
  }
  assert.equal(search('ZZZZZZ').length, 0);
});

test('bookmarks, filters and S1 status compose without treating missing notes as yes', () => {
  const row = stores.find((s) => s1(s) && s.type === 'indie');
  const saved = new Set([row.id, 1087]);
  const filters = { pref: row.pref, s1: true, type: 'indie', saved: true };
  assert.deepEqual(search('', filters, saved), [row]);
  assert.equal(search('', filters).length, 0);
  assert.equal(s1({ note: 'S1不可' }), false);
  assert.equal(s1({ note: '' }), false);
  assert.equal(note({ note: 'S1不可\n詳細' }), '詳細');
  assert.equal(s1({ note: 'S1\n詳細' }), true);
  assert.equal(search('').length, stores.length);
});

const project =
  (zoom) =>
  ({ lat, lng }) => {
    const scale = 256 * 2 ** zoom;
    return {
      x: (lng * scale) / 360,
      y: (-Math.asinh(Math.tan((lat * Math.PI) / 180)) * scale) / (2 * Math.PI),
    };
  };

test('national badges cover all regions and are scoped to the same stores as the list', () => {
  for (const list of [stores, search('', { type: 'indie' }), search('', { s1: true })]) {
    const groups = groupStores(list, 5, project(5));
    assert.equal(groups.length, new Set(list.map((s) => s.region)).size);
    assert.equal(
      groups.reduce((n, g) => n + g.items.length, 0),
      list.length
    );
    for (const g of groups) {
      const region = regionId(g.items[0].pref);
      assert.deepEqual(
        g.items,
        list.filter((s) => s.region === region)
      );
    }
  }
});

test('screen-space clustering never loses a store or stacks hit areas, including at fractional zoom', () => {
  const ids = stores.map((s) => s.id).sort();
  for (const z of [6.4, 7, 7.5, 7.6, 8, 9.9, 10, 11, 12, 13, 14.5, 16, 17, 18]) {
    const groups = groupStores(stores, z, project(z));
    assert.deepEqual(groups.flatMap((g) => g.items.map((s) => s.id)).sort(), ids);
    for (let i = 0; i < groups.length; i++)
      for (let j = 0; j < i; j++) {
        const a = groups[i],
          b = groups[j];
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 39);
      }
  }
});

test('identical positions stay together and nearby shops separate when space allows', () => {
  const a = { id: 1, lat: 35, lng: 139 },
    b = { ...a, id: 2 },
    c = { ...a, id: 3, lng: 139.002 };
  assert.equal(distance(a, b), 0);
  assert.ok(distance(a, c) > 0.17 && distance(a, c) < 0.19);
  assert.equal(groupStores([a, b, c], 10, project(10)).length, 1);
  assert.equal(groupStores([a, b, c], 18, project(18)).length, 2);
});
