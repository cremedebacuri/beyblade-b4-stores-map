import { test } from 'node:test';
import assert from 'node:assert/strict';
import { category } from '../src/painter.js';

test('the street map never draws buildings, house numbers, road labels or general POI', () => {
  for (const z of [7, 10, 12, 13, 14]) {
    for (const layer of ['building', 'housenumber', 'transportation_name', 'water_name']) {
      assert.equal(category(layer, { class: 'primary' }, z), false);
    }
    for (const type of ['place_of_worship', 'shop', 'sign', 'bus', 'school', 'hospital', 'cafe']) {
      assert.equal(category('poi', { class: type }, z), false);
    }
    assert.equal(category('poi', { class: 'railway', subclass: 'subway_entrance' }, z), false);
  }
});

test('stations, local roads and neighbourhoods only appear at closer scales', () => {
  // z here is the source tile zoom, one lower than the displayed Leaflet zoom.
  const slot = (layer, kind, z) => category(layer, { class: kind, subclass: 'station' }, z);
  assert.equal(slot('poi', 'railway', 11), false);
  assert.equal(slot('poi', 'railway', 12), 'station');
  assert.equal(slot('transportation', 'primary', 9), 'artery');
  assert.equal(slot('transportation', 'minor', 12), false);
  assert.equal(slot('transportation', 'minor', 13), 'street');
  assert.equal(slot('place', 'neighbourhood', 13), false);
  assert.equal(slot('place', 'neighbourhood', 14), 'district');
  assert.equal(category('transportation', { class: 'rail', subclass: 'rail', service: 'siding' }, 14), false);
  assert.equal(category('transportation', { class: 'rail', subclass: 'rail' }, 14), 'rail');
  assert.equal(slot('water', 'river', 10), 'water');
  assert.equal(slot('landuse', 'park', 12), 'green');
});
