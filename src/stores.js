export const prefs = [
  '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県',
  'Hokkaido Aomori Iwate Miyagi Akita Yamagata Fukushima Ibaraki Tochigi Gunma Saitama Chiba Tokyo Kanagawa Niigata Toyama Ishikawa Fukui Yamanashi Nagano Gifu Shizuoka Aichi Mie Shiga Kyoto Osaka Hyogo Nara Wakayama Tottori Shimane Okayama Hiroshima Yamaguchi Tokushima Kagawa Ehime Kochi Fukuoka Saga Nagasaki Kumamoto Oita Miyazaki Kagoshima Okinawa',
  'ほっかいどう あおもり いわて みやぎ あきた やまがた ふくしま いばらき とちぎ ぐんま さいたま ちば とうきょう かながわ にいがた とやま いしかわ ふくい やまなし ながの ぎふ しずおか あいち みえ しが きょうと おおさか ひょうご なら わかやま とっとり しまね おかやま ひろしま やまぐち とくしま かがわ えひめ こうち ふくおか さが ながさき くまもと おおいた みやざき かごしま おきなわ',
].map((line) => ['', ...line.split(' ')]);

// The first number is the last prefecture code in each region.
export const regions = [
  [1, '北海道', 'Hokkaido', 43.19, 142.45, 'left'],
  [7, '東北', 'Tohoku', 39.46, 140.95, 'right'],
  [14, '関東', 'Kanto', 35.83, 139.9, 'right'],
  [23, '中部', 'Chubu', 36.47, 137.1, 'top'],
  [30, '近畿', 'Kansai', 34.55, 135.6, 'bottom'],
  [35, '中国', 'Chugoku', 34.92, 132.9, 'top'],
  [39, '四国', 'Shikoku', 33.66, 133.5, 'bottom'],
  [46, '九州', 'Kyushu', 32.74, 130.75, 'left'],
  [47, '沖縄', 'Okinawa', 26.34, 127.78, 'right'],
];
export const regionId = (p) => regions.findIndex(([max]) => p <= max);
export const prefecture = (n, lang) => prefs[lang === 'ja' ? 0 : 1][n];
export const address = (s) => prefs[0][s.pref] + s.address;
export const s1 = (s) => /^S1(?!不可)/.test(s.note);
export const note = (s) => s.note.replace(/^S1(?:不可)?/, '').trim();

export function fold(str) {
  return str
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96))
    .replace(/[\s.・‐‑–—ー－ｰ-]/g, '');
}

const aliases = {
  トイザらス: 'toysrus toys r us',
  ヤマダ: 'yamada',
  アニメイト: 'animate',
  ドンキホーテ: 'donki don quijote',
  ビックカメラ: 'bic camera',
  ヨドバシ: 'yodobashi',
  イオン: 'aeon',
  ジョーシン: 'joshin',
  エディオン: 'edion',
  コジマ: 'kojima',
  秋葉原: 'akihabara あきはばら',
  札幌: 'sapporo さっぽろ',
  新宿: 'shinjuku しんじゅく',
  渋谷: 'shibuya しぶや',
  池袋: 'ikebukuro いけぶくろ',
  横浜: 'yokohama よこはま',
  千代田: 'chiyoda ちよだ',
  名古屋: 'nagoya なごや',
  仙台: 'sendai',
  川崎: 'kawasaki',
  神戸: 'kobe',
  那覇: 'naha',
  梅田: 'umeda',
  天神: 'tenjin',
  町田: 'machida',
  浅草: 'asakusa',
  お台場: 'odaiba',
  なんば: 'namba',
};

export function prepare(s) {
  const text = fold([s.name, address(s), s.company, s.phone].join(' '));
  const extra = Object.entries(aliases)
    .filter(([src]) => text.includes(fold(src)))
    .map(([, latin]) => latin);
  const region = regionId(s.pref);
  const index = [text, prefs[1][s.pref], prefs[2][s.pref], ...regions[region].slice(1, 3), ...extra]
    .map(fold)
    .join(' ');
  return { ...s, region, index };
}

export function matches(stores, f, saved) {
  const terms = f.q
    .trim()
    .split(/[\s　]+/)
    .map(fold)
    .filter(Boolean);
  return stores.filter(
    (s) =>
      (!f.pref || f.pref === s.pref) &&
      (!f.type || s.type === f.type) &&
      (!f.s1 || s1(s)) &&
      (!f.saved || saved.has(s.id)) &&
      terms.every((term) => s.index.includes(term))
  );
}

export function distance(a, b) {
  const k = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * k) / 2) ** 2 +
    Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lng - a.lng) * k) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

// Form meaningful groups first, then resolve collisions in screen space.
// Work on the full filtered dataset so panning never changes membership.
export function groupStores(stores, zoom, project) {
  const overview = zoom < 6.35;
  const groups = new Map();
  for (const s of stores) {
    const key = overview ? s.region : zoom < 7.6 ? s.pref : s.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const output = [];
  const threshold = zoom < 9 ? 51 : zoom < 13 ? 45 : 39;
  for (const [key, items] of groups) {
    const region = regions[key];
    const p =
      overview && items.length > 1
        ? project({ lat: region[3], lng: region[4] })
        : average(items.map(project));
    let group = { ...p, items, region: overview && items.length > 1 ? key : null };
    // Recheck after every merge. The centroid can move into a new neighbour.
    for (let i = 0; !overview && i < output.length; i++) {
      const other = output[i];
      if ((other.x - group.x) ** 2 + (other.y - group.y) ** 2 >= threshold ** 2) continue;
      const ratio = other.items.length / (other.items.length + group.items.length);
      group.x += (other.x - group.x) * ratio;
      group.y += (other.y - group.y) * ratio;
      group.items.push(...other.items);
      output.splice(i, 1);
      i = -1;
    }
    output.push(group);
  }
  return output;
}
function average(points) {
  const x = points.reduce((a, p) => a + p.x, 0) / points.length;
  const y = points.reduce((a, p) => a + p.y, 0) / points.length;
  return { x, y };
}
