import { translate } from './lang.js';
import { prepare, matches, prefecture, address, s1, note, distance, regions, regionId } from './stores.js';
import { createMap } from './map.js';
import { icon } from './icons.js';

const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
const phone = matchMedia('(max-width: 740px)');
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const read = (key, def) => {
  try {
    return JSON.parse(localStorage.getItem('b4.' + key)) ?? def;
  } catch {
    return def;
  }
};
function save(key, value) {
  try {
    localStorage.setItem('b4.' + key, JSON.stringify(value));
  } catch {
    message(t('unsaved'));
  }
}
const languages = ['ja', 'en', 'pt'];
const langCode = read('language', navigator.language.slice(0, 2));
let lang = languages.includes(langCode) ? langCode : 'ja',
  t = translate(lang);
const favorites = read('favorites', []);
const saved = new Set(Array.isArray(favorites) ? favorites : []);
const defaults = () => ({ q: '', pref: 0, type: '', s1: false, saved: false });
let filters = defaults(),
  stores,
  results,
  map,
  chosen = null,
  near = null,
  inView = false;
let sheet = false,
  stack = null,
  batch = 0,
  shown = [],
  previousScroll = 0,
  clickedFrom = null;
let activeRegion = null,
  previousView = null,
  initialSize = '';
let messageTimer;
function message(text) {
  clearTimeout(messageTimer);
  $('toast').textContent = text;
  $('toast').hidden = false;
  messageTimer = setTimeout(() => ($('toast').hidden = true), 3300);
}

function localize() {
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : lang;
  $('language').value = lang;
  $('locale').textContent = lang === 'ja' ? '日本語' : lang === 'pt' ? 'PT' : 'EN';
  all('[data-t]').forEach((el) => (el.textContent = t(el.dataset.t)));
  all('[data-label]').forEach((el) => {
    const txt = t(el.dataset.label);
    el.setAttribute('aria-label', txt);
    if (el.tagName === 'BUTTON') el.title = txt;
  });
  $('search').placeholder = t('search');
  $('pref').replaceChildren(new Option(t('allPref'), '0'));
  for (const [index, region] of regions.entries()) {
    const group = document.createElement('optgroup');
    group.label = region[lang === 'ja' ? 1 : 2];
    for (let i = 1; i <= 47; i++) if (regionId(i) === index) group.append(new Option(prefecture(i, lang), i));
    $('pref').append(group);
  }
  $('notes').innerHTML =
    '<p>' +
    t('about') +
    '</p><p>' +
    t('hint') +
    ' ' +
    t('typeNote') +
    '</p><p>' +
    t('data') +
    '</p><p><a href="https://beyblade.takaratomy.co.jp/beyblade-x/event/shop.html" rel="noopener" target="_blank">' +
    t('source') +
    ' ↗</a></p><p>' +
    t('privacy') +
    '</p><small>' +
    t('credit') +
    ' · <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a> / Natural Earth / Leaflet</small>';
}

function controls() {
  $('pref').value = filters.pref;
  $('pref-text').textContent = filters.pref ? prefecture(filters.pref, lang) : t('allPref');
  $('pref-control').classList.toggle('selected', !!filters.pref);
  $('clear-query').hidden = !filters.q;
  if ($('search').value !== filters.q) $('search').value = filters.q;
  $('s1').setAttribute('aria-pressed', filters.s1);
  $('favorites').setAttribute('aria-pressed', filters.saved);
  $('scope').setAttribute('aria-pressed', inView);
  const hasFilters = Object.values(filters).some(Boolean);
  $('filter-toggle').classList.toggle('filtered', hasFilters);
  $('reset').hidden = !hasFilters && !near && !stack && activeRegion === null;
  $('fit-text').textContent =
    activeRegion !== null
      ? t('nation') + '  /  ' + regions[activeRegion][lang === 'ja' ? 1 : 2] + '  ×'
      : results.length === stores.length || !results.length
        ? t('nation')
        : t('fit');
  all('[data-type]').forEach((b) => b.setAttribute('aria-pressed', filters.type === b.dataset.type));
}

function mobile(open) {
  if (!phone.matches) open = false;
  if (open === 'peek' && innerHeight < 590) open = true;
  sheet = open;
  document.body.classList.toggle('sheet', open === true);
  document.body.classList.toggle('peek', open === 'peek');
  $('mobile-switch').hidden = !phone.matches || !!chosen || !!open;
  $('mobile-switch').setAttribute('aria-expanded', !!open);
  $('mobile-switch').innerHTML = icon('list') + t('list') + ' <b>' + shown.length + '</b>';
  $('atlas').inert = open === true;
  const holder = phone.matches ? document.querySelector('header') : document.querySelector('.top-tools');
  const langSelect = document.querySelector('.language');
  if (langSelect.parentElement !== holder) holder.append(langSelect);
  $('results').inert = phone.matches && !open;
}

function savedButton(s) {
  const on = saved.has(s.id),
    title = t(on ? 'unsave' : 'save');
  return (
    '<button class="bookmark" data-save="' +
    s.id +
    '" aria-pressed="' +
    on +
    '" title="' +
    title +
    '" aria-label="' +
    title +
    ' · ' +
    escape(s.name) +
    '">' +
    icon('save') +
    '</button>'
  );
}
function typeLine(s, detail = false) {
  const status = s1(s)
    ? '<span class="event">' + icon('trophy') + t('s1') + '</span>'
    : detail
      ? '<span>' + t(s.note.startsWith('S1不可') ? 'none' : 'unknown') + '</span>'
      : '';
  return (
    '<span class="tags"><span class="kind ' +
    s.type +
    '">' +
    t(s.type + 'Tag') +
    '</span>' +
    status +
    '</span>'
  );
}
function art(s) {
  const building =
    s.type === 'indie'
      ? 'local'
      : /トイザらス/.test(s.name)
        ? 'toys'
        : /イオン|モール|アピタ/.test(s.name)
          ? 'mall'
          : 'chain';
  return '<img class="building" alt="" width="63" height="62" src="assets/' + building + '.svg">';
}
function km(s) {
  if (!near) return '';
  const d = distance(near, s);
  const label =
    d < 1 ? Math.round(d * 1000) + ' m' : d.toLocaleString(lang, { maximumFractionDigits: 1 }) + ' km';
  return '<span class="distance" title="' + t('near') + '">' + label + '</span>';
}
function row(s) {
  return (
    '<article data-id="' +
    s.id +
    '"><button class="shop" data-shop="' +
    s.id +
    '">' +
    art(s) +
    '<span class="summary"><strong lang="ja">' +
    escape(s.name) +
    '</strong><span class="address" lang="ja">' +
    escape(address(s)) +
    '</span>' +
    typeLine(s) +
    '</span></button>' +
    savedButton(s) +
    km(s) +
    '</article>'
  );
}

function more() {
  const next = shown.slice(batch, batch + 35);
  $('list').insertAdjacentHTML('beforeend', next.map(row).join(''));
  batch += next.length;
}
function resultList(keepScroll = false) {
  const list = $('list'),
    y = keepScroll ? list.scrollTop : 0;
  shown = stack || (inView ? results.filter((s) => map.visible(s)) : results);
  const n = shown.length;
  $('count').innerHTML =
    '<b>' + n + '</b> ' + t(n === 1 ? 'one' : 'total') + (stack ? ' · ' + t('stack') : '');
  list.replaceChildren();
  batch = 0;
  if (!n) {
    const empty = filters.saved && !saved.size;
    list.innerHTML =
      '<div class="empty">' +
      icon(empty ? 'save' : 'search') +
      '<h3>' +
      t(empty ? 'noSaved' : 'empty') +
      '</h3><p>' +
      t(empty ? 'bookmarkTip' : 'emptyHint') +
      '</p><button id="empty-reset">' +
      t('reset') +
      '</button></div>';
    $('empty-reset').onclick = reset;
  } else {
    if (near) list.innerHTML = '<p class="order">' + t('near') + '</p>';
    more();
    while (batch < n && list.scrollHeight < y + list.clientHeight + 200) more();
  }
  list.scrollTop = y;
  mobile(sheet);
}
function storeLink(s) {
  const url = new URL(location.href);
  url.hash = 'store=' + s.id;
  return url.href;
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    message(t('copied'));
  } catch {
    window.prompt(t('blocked'), text);
  }
}

function details(s) {
  const full = address(s);
  const q = encodeURIComponent(full + ' ' + s.name);
  const page = $('detail');
  page.innerHTML =
    '<div class="detail-top"><button id="back">' +
    icon('back') +
    t('back') +
    '</button>' +
    '<button id="share" data-action="link" title="' +
    t('share') +
    '" aria-label="' +
    t('share') +
    '">' +
    icon('link') +
    '</button>' +
    savedButton(s) +
    '</div>' +
    '<div class="detail-heading">' +
    art(s) +
    '<div>' +
    typeLine(s, true) +
    '<h2 lang="ja">' +
    escape(s.name) +
    '</h2></div></div>' +
    '<div class="detail-body"><button class="info-line" id="copy" title="' +
    t('copy') +
    '">' +
    icon('pin') +
    '<span lang="ja">' +
    escape(full) +
    '</span>' +
    icon('copy') +
    '</button>' +
    '<a class="info-line" href="tel:' +
    s.phone.replace(/[^0-9+]/g, '') +
    '">' +
    icon('phone') +
    escape(s.phone) +
    km(s) +
    '</a>' +
    (s.approx ? '<p>' + t('rough') + '</p>' : '') +
    (note(s) ? '<p lang="ja">' + escape(note(s)) + '</p>' : '') +
    '<a class="primary" href="https://www.google.com/maps/dir/?api=1&destination=' +
    q +
    '" target="_blank" rel="noopener">' +
    icon('route') +
    t('route') +
    '</a>' +
    '<a class="open-map" href="https://www.google.com/maps/search/?api=1&query=' +
    q +
    '" target="_blank" rel="noopener">' +
    t('open') +
    ' ↗</a></div>';
  $('copy').onclick = () => copy(full);
  $('share').onclick = () => copy(storeLink(s));
  $('back').onclick = back;
  page.scrollTop = 0;
}

function select(s, write = true) {
  if (!chosen) {
    previousView = map.view();
    previousScroll = $('list').scrollTop;
    clickedFrom = sheet;
  }
  chosen = s;
  document.body.classList.add('selected-shop');
  $('detail').hidden = false;
  details(s);
  mobile(false);
  map.update(results, lang, t, s.id);
  map.show(s);
  if (write)
    history[location.hash.startsWith('#store=') ? 'replaceState' : 'pushState'](
      { fromSearch: true },
      '',
      storeLink(s)
    );
  $('back').focus({ preventScroll: true });
}
function closeDetail() {
  chosen = null;
  $('detail').hidden = true;
  document.body.classList.remove('selected-shop');
  if (location.hash.startsWith('#store='))
    history.replaceState(null, '', location.pathname + location.search);
}
function back() {
  const id = chosen.id;
  if (stack && filters.saved) stack = stack.filter((s) => saved.has(s.id));
  closeDetail();
  mobile(clickedFrom || !!stack);
  map.layout();
  if (previousView) map.restore(previousView);
  refresh(false, true);
  while (batch < shown.length && $('list').scrollHeight < previousScroll + $('list').clientHeight) more();
  $('list').scrollTop = previousScroll;
  const target = document.querySelector('[data-shop="' + id + '"]');
  if (target && (!phone.matches || sheet)) target.focus({ preventScroll: true });
  else $('fit').focus({ preventScroll: true });
}
function fromUrl() {
  const id = Number(new URLSearchParams(location.hash.slice(1)).get('store'));
  const shop = stores.find((s) => s.id === id);
  if (shop) {
    if (!results.includes(shop)) {
      filters = defaults();
      activeRegion = null;
      stack = null;
      inView = false;
      refresh();
    }
    select(shop, false);
  } else if (chosen) back();
}

function refresh(fit = true, keep = false) {
  results = matches(stores, filters, saved);
  if (activeRegion !== null) results = results.filter((s) => s.region === activeRegion);
  if (near) results.sort((a, b) => distance(near, a) - distance(near, b));
  controls();
  map.update(results, lang, t, chosen?.id);
  if (fit) map.fit(results);
  resultList(keep);
}
function filter() {
  stack = null;
  inView = false;
  activeRegion = null;
  refresh();
}
function reset() {
  closeDetail();
  filters = defaults();
  near = null;
  map.clearPosition();
  map.layout();
  filter();
}
function explore(region) {
  if (chosen) closeDetail();
  stack = null;
  if (region !== null) activeRegion = region;
  inView = region === null;
  refresh(false);
  mobile(false);
}
function pickStack(rows) {
  if (chosen) closeDetail();
  stack = rows;
  inView = false;
  refresh(false);
  mobile(true);
}
function locate() {
  if (!navigator.geolocation) return message(t('fail'));
  $('locate').disabled = true;
  message(t('waiting'));
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      $('locate').disabled = false;
      const { latitude: lat, longitude: lng } = coords;
      if (lat < 20 || lat > 47 || lng < 122 || lng > 154) return message(t('far'));
      closeDetail();
      near = { lat, lng };
      stack = null;
      inView = false;
      activeRegion = null;
      mobile('peek');
      refresh(false);
      map.position(near, results);
      if (!phone.matches) message(t('near'));
      else $('toast').hidden = true;
    },
    (err) => {
      $('locate').disabled = false;
      message(t(err.code === 1 ? 'denied' : 'fail'));
    },
    { timeout: 9000, maximumAge: 90000 }
  );
}

function bind() {
  $('about').onclick = () => $('info').showModal();
  $('info').querySelector('button').onclick = () => $('info').close();
  $('info').onclick = (e) => {
    if (e.target === $('info')) $('info').close();
  };
  $('brand').onclick = () => {
    reset();
    mobile(false);
  };
  $('fit').onclick = () => {
    closeDetail();
    stack = null;
    inView = false;
    activeRegion = null;
    mobile(false);
    map.layout();
    refresh();
  };
  $('reset').onclick = reset;
  $('language').onchange = (e) => {
    lang = e.target.value;
    save('language', lang);
    t = translate(lang);
    localize();
    refresh(false, true);
    if (chosen) details(chosen);
  };
  $('mobile-switch').onclick = () => mobile('peek');
  $('expand').onclick = () => mobile(sheet === 'peek' ? true : 'peek');
  $('close-list').onclick = () => mobile(false);
  $('filter-toggle').onclick = () => mobile(sheet !== true);
  let touch;
  const bar = document.querySelector('.results-bar');
  bar.addEventListener(
    'touchstart',
    (e) => {
      touch = e.touches[0].clientY;
    },
    { passive: true }
  );
  bar.addEventListener(
    'touchend',
    (e) => {
      const delta = e.changedTouches[0].clientY - touch;
      if (Math.abs(delta) > 30) mobile(delta < 0 ? true : sheet === true ? 'peek' : false);
    },
    { passive: true }
  );
  $('locate').onclick = locate;
  $('pref').onchange = (e) => {
    filters.pref = Number(e.target.value);
    filter();
  };
  $('search').onfocus = () => {
    if (phone.matches) mobile(true);
  };
  $('search').oninput = (e) => {
    if (e.isComposing) return;
    filters.q = e.target.value;
    filter();
  };
  $('search').oncompositionend = (e) => {
    filters.q = e.target.value;
    filter();
  };
  $('search').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      // Focus moves to Back. Prevent this same Enter from activating it.
      e.preventDefault();
      $('search').blur();
      if (results.length === 1) select(results[0]);
      else if (results.length) mobile(false);
    }
  };
  $('clear-query').onclick = () => {
    filters.q = '';
    filter();
    $('search').focus();
  };
  for (const node of all('[data-type]'))
    node.onclick = () => {
      filters.type = node.dataset.type;
      filter();
    };
  $('s1').onclick = () => {
    filters.s1 = !filters.s1;
    filter();
  };
  $('favorites').onclick = () => {
    filters.saved = !filters.saved;
    filter();
  };
  $('scope').onclick = () => {
    stack = null;
    inView = !inView;
    refresh(false);
  };
  $('directory').onclick = (e) => {
    const mark = e.target.closest('[data-save]');
    if (mark) {
      const id = Number(mark.dataset.save);
      if (saved.has(id)) saved.delete(id);
      else saved.add(id);
      save('favorites', [...saved]);
      if (filters.saved && !chosen) {
        if (stack) stack = stack.filter((s) => saved.has(s.id));
        refresh(false, true);
      }
      const s = stores.find((s) => s.id === id);
      for (const node of all('[data-save="' + id + '"]')) node.outerHTML = savedButton(s);
      $(chosen ? 'detail' : 'list')
        .querySelector('[data-save="' + id + '"]')
        ?.focus({ preventScroll: true });
      return;
    }
    const el = e.target.closest('[data-shop]');
    if (el) select(stores.find((s) => s.id === Number(el.dataset.shop)));
  };
  const list = $('list');
  list.onscroll = () => {
    if (list.scrollTop + list.clientHeight + 340 >= list.scrollHeight && batch < shown.length) more();
  };
  for (const type of ['mouseover', 'mouseout', 'focusin', 'focusout'])
    list.addEventListener(type, (e) => {
      const card = e.target.closest('[data-id]');
      if (card && !card.contains(e.relatedTarget))
        map.highlight(Number(card.dataset.id), type === 'mouseover' || type === 'focusin');
    });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('info').open || e.isComposing) return;
    if (chosen) back();
    else if (sheet) {
      $('search').blur();
      mobile(false);
      $('mobile-switch').focus();
    }
  });
  window.addEventListener('hashchange', fromUrl);
  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const dimensions = innerWidth + 'x' + innerHeight;
      const resize = initialSize !== dimensions;
      initialSize = dimensions;
      const view = map.view();
      mobile(sheet);
      map.layout();
      if (chosen) map.show(chosen);
      else if ((resize || view.country) && !inView && !near && activeRegion === null) map.fit(results);
      else map.restore(view);
    }, 90);
  }).observe($('atlas'));
}

async function load(file) {
  const res = await fetch('data/' + file + '.json');
  if (!res.ok) throw Error(file + ' ' + res.status);
  return res.json();
}
async function main() {
  const [db, atlas] = await Promise.all([load('stores'), load('atlas')]);
  stores = db.map(prepare);
  all('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
  localize();
  map = createMap(atlas, {
    total: stores.length,
    select,
    explore,
    stack: pickStack,
    move: () => {
      if (inView && !chosen) resultList();
    },
    overview: () => {
      if (activeRegion !== null && !chosen) {
        activeRegion = null;
        stack = null;
        inView = false;
        refresh(false);
      }
    },
  });
  initialSize = innerWidth + 'x' + innerHeight;
  bind();
  refresh();
  fromUrl();
}
main().catch((e) => {
  console.error(e);
  $('error').hidden = false;
});
