// 從 mope.io Fandom wiki 下載動物 / 食物 / AI 生物的遊戲圖檔到 public/img
// 用法：node tools/fetch-wiki-images.js
const fs = require('fs');
const path = require('path');
const D = require('../public/shared/data.js');

const API = 'https://mopeio.fandom.com/api.php';
const OUT = path.join(__dirname, '..', 'public', 'img');
const UA = { 'User-Agent': 'animal-evolution-io/2.0 (fan project image fetcher)' };
const SIZE = 256;

async function api(params) {
  const q = new URLSearchParams(Object.assign({ format: 'json', formatversion: '2' }, params));
  const r = await fetch(`${API}?${q}`, { headers: UA });
  if (!r.ok) throw new Error(`API ${r.status}`);
  return r.json();
}

async function pageImage(title) {
  const j = await api({ action: 'query', titles: title, redirects: '1', prop: 'pageimages', pithumbsize: String(SIZE) });
  const pg = j.query && j.query.pages && j.query.pages[0];
  if (pg && !pg.missing && pg.thumbnail) return { title: pg.title, src: pg.thumbnail.source };
  return null;
}

async function find(title) {
  let hit = await pageImage(title);
  if (hit) return hit;
  const s = await api({ action: 'query', list: 'search', srsearch: title, srlimit: '3' });
  for (const r of (s.query && s.query.search) || []) {
    hit = await pageImage(r.title);
    if (hit) return hit;
  }
  return null;
}

async function download(src, file) {
  const r = await fetch(src, { headers: UA });
  if (!r.ok) throw new Error(`img ${r.status}`);
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

(async () => {
  const jobs = [];
  for (const a of D.ANIMALS) jobs.push(['a', a.id, a.en]);
  const seenFood = new Set();
  for (const f of D.FOODS) if (!seenFood.has(f.en)) { seenFood.add(f.en); jobs.push(['f', f.id, f.en]); }
  for (const [k, n] of Object.entries(D.NPCS)) jobs.push(['n', k, n.en]);

  const manifestPath = path.join(OUT, 'manifest.js');
  const manifest = { a: {}, f: {}, n: {}, src: {} };
  for (const k of ['a', 'f', 'n']) fs.mkdirSync(path.join(OUT, k), { recursive: true });

  const SKIP = new Set(['f/honey']); // wiki 沒有對應圖，畫面改用程式繪製
  for (const [kind, id, en] of jobs) {
    if (SKIP.has(`${kind}/${id}`)) continue;
    try {
      const hit = await find(en);
      if (!hit) { console.log(`✗ ${kind}/${id}（${en}）找不到`); continue; }
      // 稀有變種若找到的是基礎動物的頁面，就不存圖（畫面會用基礎圖加色調）
      const def = kind === 'a' && D.BY_ID[id];
      if (def && def.rare && manifest.src[`a/${def.rare.base}`] === hit.title) { console.log(`- a/${id} 使用基礎圖 ${hit.title}`); continue; }
      const rel = `img/${kind}/${id}.png`;
      await download(hit.src, path.join(OUT, kind, `${id}.png`));
      manifest[kind][id] = rel;
      manifest.src[`${kind}/${id}`] = hit.title;
      console.log(`✓ ${kind}/${id} ← ${hit.title}`);
    } catch (e) {
      console.log(`✗ ${kind}/${id}（${en}）${e.message}`);
    }
  }
  // 肉塊共用
  if (manifest.f.meatBig) manifest.f.meatSmall = manifest.f.meatBig;
  fs.writeFileSync(manifestPath, `// 自動產生：wiki 圖檔清單（node tools/fetch-wiki-images.js）\nwindow.IOImages = ${JSON.stringify(manifest, null, 1)};\n`);
  console.log('完成，清單寫入 public/img/manifest.js');
})();
