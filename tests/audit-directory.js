// Optional, read-only comparison. Never replace coordinates based solely on an ID.
import { readFileSync } from 'node:fs';
import { prefs } from '../src/stores.js';

const local = JSON.parse(readFileSync(new URL('../data/stores.json', import.meta.url)));
const url = 'https://beyblade.takaratomy.co.jp/beyblade-x/shop_event/event_manage/public/api/shop_list';
const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
if (!response.ok) throw Error('Directory request failed (' + response.status + ')');
const body = await response.json();
if (body.state !== 'success' || !body.events?.length) throw Error('Unexpected directory response');
const unmatched = new Map(local.map((s) => [s.id, s]));
const seen = new Set();
let added = 0,
  changed = 0;
for (const s of body.events) {
  if (seen.has(s.id)) throw Error('Duplicate ID ' + s.id);
  seen.add(s.id);
  const current = unmatched.get(s.id);
  if (!current) {
    console.log('New', s.id, s.shop_name);
    added++;
    continue;
  }
  const incoming = {
    name: s.shop_name.trim(),
    address: s.address2.trim().replace(new RegExp('^' + s.address1), ''),
    pref: prefs[0].indexOf(s.address1),
    company: s.corp_name,
    phone: s.tel.trim().replaceAll('ｰ', '-'),
    note: (s.memo || '').replaceAll('\r', ''),
  };
  const diff = Object.keys(incoming).filter((key) => current[key] !== incoming[key]);
  if (diff.length) {
    console.log('Changed', s.id, diff);
    changed++;
  }
  unmatched.delete(s.id);
}
for (const s of unmatched.values()) console.log('Unlisted', s.id, s.name);
console.log({ total: seen.size, added, changed, unlisted: unmatched.size });
if (added || changed || unmatched.size) process.exitCode = 1;
