import { loadOverview } from './atlas.js';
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
const langCode = read('language', 'ja');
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
  inView = false,
  autoScope = true;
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
    ' · <a href="https://maps.gsi.go.jp/" target="_blank" rel="noopener">国土地理院</a> / Natural Earth / Leaflet / OpenFreeMap / OpenMapTiles / OpenStreetMap</small>';
}

function controls() {
  $('pref').value = filters.pref;
  $('pref-text').textContent = filters.pref ? prefecture(filters.pref, lang) : t('allPref');
  $('pref-control').classList.toggle('selected', !!filters.pref);
  $('types').style.setProperty('--segment', ['', 'indie', 'chain'].indexOf(filters.type));
  $('clear-query').hidden = !filters.q;
  if ($('search').value !== filters.q) $('search').value = filters.q;
  $('s1').setAttribute('aria-pressed', filters.s1);
  $('favorites').setAttribute('aria-pressed', filters.saved);
  $('scope').setAttribute('aria-pressed', inView);
  const hasFilters = Object.values(filters).some(Boolean);
  $('filter-toggle').classList.toggle('filtered', hasFilters);
  $('reset').setAttribute('aria-label', t('reset'));
  $('reset').hidden = !hasFilters && !near && !stack && activeRegion === null;
  $('fit-text').textContent =
    activeRegion !== null
      ? t('nation') + '  /  ' + regions[activeRegion][lang === 'ja' ? 1 : 2] + '  ×'
      : results.length === stores.length || !results.length
        ? t('nation')
        : t('fit');
  all('[data-type]').forEach((b) => b.setAttribute('aria-pressed', filters.type === b.dataset.type));
}

const panel = $('panel');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let lastTop, slide, resizeCard;
function animateCard(from) {
  if (!from || phone.matches || still.matches || !panel.animate) return;
  resizeCard?.cancel();
  const to = panel.offsetHeight;
  if (Math.abs(to - from) < 2) return;
  resizeCard = panel.animate([{ height: from + 'px' }, { height: to + 'px' }], {
    duration: 235,
    easing: 'cubic-bezier(.2,.78,.24,1)',
  });
}
function movePanel() {
  const top = panel.offsetTop;
  if (phone.matches && lastTop != null && lastTop !== top && !still.matches && panel.animate) {
    const y = slide?.playState === 'running' ? panel.getBoundingClientRect().top : lastTop;
    slide?.cancel();
    slide = panel.animate([{ transform: 'translateY(' + (y - top) + 'px)' }, { transform: 'none' }], {
      duration: 310,
      easing: 'cubic-bezier(.2,.78,.22,1)',
    });
  }
  lastTop = top;
}
function fitControl() {
  const atHome =
    !chosen &&
    !near &&
    !stack &&
    activeRegion === null &&
    results.length === stores.length &&
    map.wholeCountry();
  $('fit').classList.toggle('home', atHome);
}
function mobile(open) {
  if (!phone.matches) open = false;
  if (open === 'peek' && innerHeight < 590) open = true;
  if (open !== true && document.activeElement === $('search') && phone.matches) $('search').blur();
  sheet = open;
  document.body.classList.toggle('sheet', open === true);
  document.body.classList.toggle('peek', open === 'peek');
  $('mobile-switch').hidden = !phone.matches || !!chosen || !!open;
  $('mobile-switch').setAttribute('aria-expanded', !!open);
  $('mobile-switch').innerHTML = icon('list') + t('list') + ' <b>' + shown.length + '</b>';
  $('atlas').inert = open === true;
  $('grip').setAttribute('aria-label', chosen ? t('back') : t('expand'));
  if (chosen && phone.matches) {
    const height = $('detail').scrollHeight + $('grip').offsetHeight + 2;
    panel.parentElement.style.setProperty('--card', height + 'px');
  }
  movePanel();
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
function shopSymbol(s) {
  return '<span class="store-symbol sample ' + s.type + '" aria-hidden="true"></span>';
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
    shopSymbol(s) +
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
  fitControl();
  $('count').innerHTML =
    '<b>' +
    n +
    '</b>' +
    (inView && n !== results.length ? ' / ' + results.length : '') +
    ' ' +
    t(n === 1 ? 'one' : 'total') +
    (stack ? ' · ' + t('stack') : '');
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
    shopSymbol(s) +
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
    icon('external') +
    '</a></div>';
  $('copy').onclick = () => copy(full);
  $('share').onclick = () => copy(storeLink(s));
  $('back').onclick = back;
  page.scrollTop = 0;
}

function select(s, write = true, instant = false) {
  const from = instant ? 0 : panel.offsetHeight;
  if (!chosen) {
    previousView = map.view();
    previousScroll = $('list').scrollTop;
    clickedFrom = sheet;
  }
  chosen = s;
  fitControl();
  document.body.classList.add('selected-shop');
  $('detail').hidden = false;
  details(s);
  mobile(false);
  map.update(results, lang, t, s.id);
  map.show(s, { instant });
  animateCard(from);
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
  const from = panel.offsetHeight;
  const id = chosen.id;
  if (stack && filters.saved) stack = stack.filter((s) => saved.has(s.id));
  closeDetail();
  mobile(clickedFrom || !!stack);
  map.layout();
  if (previousView) map.restore(previousView);
  refresh(false, true);
  while (batch < shown.length && $('list').scrollHeight < previousScroll + $('list').clientHeight) more();
  $('list').scrollTop = previousScroll;
  animateCard(from);
  const target = document.querySelector('[data-shop="' + id + '"]');
  if (target && (!phone.matches || sheet)) target.focus({ preventScroll: true });
  else ($('fit').classList.contains('home') ? $('mobile-switch') : $('fit')).focus({ preventScroll: true });
}
function fromUrl(instant = false) {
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
    select(shop, false, instant === true);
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
  autoScope = true;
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
  if (region !== null) {
    activeRegion = region;
    autoScope = true;
  } else autoScope = false;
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

// Only the grabber and heading own a drag. Native list scrolling and
// map gestures can then run independently without touch event arbitration.
function installSheetGestures() {
  const grip = $('grip');
  const step = (up) => {
    if (chosen) {
      if (!up) back();
      return;
    }
    if (!up) $('search').blur();
    mobile(up ? (sheet ? true : 'peek') : sheet === true ? 'peek' : false);
  };
  let drag = null,
    dragged = false;
  grip.onclick = (e) => {
    if (!dragged || !e.detail) step(!chosen && sheet !== true);
  };
  for (const target of [grip, document.querySelector('.results-bar'), document.querySelector('header')]) {
    target.onpointerdown = (e) => {
      dragged = false;
      if (!phone.matches || e.button || !e.isPrimary || (target !== grip && e.target.closest('button')))
        return;
      slide?.cancel();
      drag = { start: e.clientY, delta: 0 };
      target.setPointerCapture(e.pointerId);
    };
    target.onpointermove = (e) => {
      if (!drag || !target.hasPointerCapture(e.pointerId)) return;
      const delta = e.clientY - drag.start;
      if (Math.abs(delta) < 5 && !dragged) return;
      dragged = true;
      drag.delta = delta;
      const dy =
        (delta < 0 && (sheet === true || chosen)) || (delta > 0 && !sheet && !chosen) ? delta * 0.16 : delta;
      if (!still.matches) panel.style.transform = 'translateY(' + dy + 'px)';
    };
    target.onpointercancel = target.onpointerup = (e) => {
      if (!drag || !target.hasPointerCapture(e.pointerId)) return;
      lastTop = panel.getBoundingClientRect().top;
      panel.style.transform = '';
      if (e.type === 'pointerup' && Math.abs(drag.delta) > 32) step(drag.delta < 0);
      movePanel();
      drag = null;
    };
  }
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
    autoScope = true;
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
    if (chosen) {
      details(chosen);
      mobile(false);
      map.show(chosen, { duration: 240 });
    }
  };
  $('mobile-switch').onclick = () => mobile('peek');
  $('close-list').onclick = () => mobile(false);
  $('filter-toggle').onclick = () => mobile(sheet !== true);
  installSheetGestures();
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
    autoScope = false;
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
  // Mobile keyboards can cover the lower half of an otherwise unchanged
  // layout viewport. Keep the search field and the first results reachable.
  const screen = window.visualViewport;
  function keyboard() {
    const covered = screen && screen.scale === 1 ? innerHeight - screen.height - screen.offsetTop : 0;
    panel.style.setProperty('--keyboard', Math.max(0, Math.round(covered)) + 'px');
  }
  screen?.addEventListener('resize', keyboard);
  screen?.addEventListener('scroll', keyboard);
  keyboard();
  new ResizeObserver(() => {
    const dimensions = innerWidth + 'x' + innerHeight;
    const resize = initialSize !== dimensions;
    if (!resize && !map.needsLayout()) return;
    const view = map.view();
    initialSize = dimensions;
    if (resize) {
      lastTop = undefined;
      slide?.cancel();
      resizeCard?.cancel();
      mobile(sheet);
    }
    map.layout();
    const options = { duration: 260, instant: resize };
    if (chosen) map.show(chosen, options);
    else if (view.country && !inView && !near && activeRegion === null) map.fit(results, 15, options);
    else map.restore(view, options);
  }).observe($('atlas'));
}

async function load(file) {
  const res = await fetch('data/' + file + '.json');
  if (!res.ok) throw Error(file + ' ' + res.status);
  return res.json();
}
async function main() {
  const [db, atlas] = await Promise.all([load('stores'), loadOverview(load)]);
  stores = db.map(prepare);
  all('[data-icon]').forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
  localize();
  map = createMap(atlas, {
    total: stores.length,
    select,
    explore,
    stack: pickStack,
    move: () => {
      if (!map || !results || chosen) return;
      fitControl();
      // A manual scope choice takes precedence. Nationwide searches,
      // applied filters and the distance-sorted list retain their scope.
      if (autoScope && !near && !stack && !Object.values(filters).some(Boolean)) {
        const local = map.zoom() >= 10;
        if (local !== inView) {
          inView = local;
          controls();
          if (!local) return resultList();
        }
      }
      if (inView) resultList();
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
  fromUrl(true);
}
main().catch((e) => {
  console.error(e);
  $('error').hidden = false;
});
