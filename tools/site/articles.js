// Article pages, built from the database (Dec 7 2026).
//
// Articles are no longer files in git. Every published row of fc_article_drafts in Supabase becomes
// articles/<id>.html, and the build also writes the Articles page, its data file, and the article
// entries in search-index.json, sitemap.xml and llms.txt. People write and edit articles in the admin
// (admin.floridacoastal.co/articles); publishing there rebuilds the site through a Vercel deploy hook.
//
// A row moved out of git on Dec 7 keeps its live page in page_html. Until someone edits its text the
// build writes that page exactly as it was; once edited, the page is made fresh from
// src/templates/article.html like any new article.
//
// Local testing without network: FC_ARTICLES_FILE=path/to/rows.json node tools/site/build.js
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm');

const SUPABASE = 'https://npryrsprxlulqialxbap.supabase.co';
const KEY = 'sb_publishable_2E5Ec9fdnr_aoTZkeMyG4Q_GwTxtrK0'; // the site's public key (already in every page)
const BASE = 'https://www.floridacoastal.co/';
const MIN_ARTICLES = 40; // fewer than this means something went wrong: stop the build, keep the live site
const CRUMBS = { 'Moving Tips': 'Moving tips', 'Moving tips': 'Moving tips', 'Coast Guides': 'Picking a town', 'Town vs Town': 'Picking a town', 'Costs and risks': 'Costs and risks', 'Florida news': 'Florida news' };

const read = p => fs.readFileSync(p, 'utf8');
const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const md5 = s => crypto.createHash('md5').update(s).digest('hex');
// JSON written the way Python's json.dumps writes it (", " and ": "), like the pages made before.
const pyJson = v => Array.isArray(v) ? '[' + v.map(pyJson).join(', ') + ']' : v && typeof v === 'object' ? '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ': ' + pyJson(x)).join(', ') + '}' : JSON.stringify(v);
const stemOf = img => path.basename(img || '').replace(/\.[a-z]+$/i, '');

async function load() {
  if (process.env.FC_ARTICLES_FILE) return JSON.parse(read(process.env.FC_ARTICLES_FILE));
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${SUPABASE}/rest/v1/rpc/fc_published_articles`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: '{}' });
      if (!r.ok) throw new Error(`Supabase answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return await r.json();
    } catch (e) { last = e; await new Promise(res => setTimeout(res, 2000 * (i + 1))); }
  }
  throw new Error('could not load articles from Supabase: ' + last.message);
}

// Links written as #town-ID / #article-ID in the admin become page links.
// Drafts written for the admin use full site addresses that open in a new tab; on the site they are
// plain page links like every other article.
const pageBody = b => String(b || '')
  .replace(/href="#town-([a-z0-9-]+)"/g, 'href="towns/$1.html"').replace(/href="#article-([a-z0-9-]+)"/g, 'href="articles/$1.html"')
  .replace(/href="https:\/\/(?:www\.)?floridacoastal\.co\/(towns|articles)\/([a-z0-9-]+?)(?:\.html)?"(\s+target="_blank")?(\s+rel="[^"]*")?/g, 'href="$1/$2.html"')
  .replace(/(src|srcset)="https:\/\/(?:www\.)?floridacoastal\.co\/(img\/)/g, '$1="$2');

function townName(ROOT, t) {
  const f = path.join(ROOT, 'src', 'towns', t + '.html');
  if (!fs.existsSync(f)) return t.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const s = read(f);
  const m = s.match(/<h1[^>]*>([^<]+)<\/h1>/) || s.match(/<title>([^<|·]+)/);
  return m ? m[1].trim().replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'") : t;
}

function card(ROOT, x, readMin) {
  const st = stemOf(x.img);
  if (!fs.existsSync(path.join(ROOT, `img/w/m/${st}.webp`))) return '';
  const label = CRUMBS[x.cat] || x.cat || 'Guide';
  const rt = readMin ? `${readMin} min` : '';
  return `<a class="card" data-aid="${x.id}" href="articles/${x.id}.html"><div class="ph"><picture>` +
    `<source type="image/webp" srcset="img/w/m/${st}.webp 800w, img/w/${st}.webp 1600w" sizes="(max-width:700px) 92vw, 400px">` +
    `<img src="${x.img}" alt="" loading="lazy" decoding="async"></picture></div><div class="bd">` +
    `<span class="cat">${esc(label)}${rt ? ' · ' + rt + ' read' : ''}</span><h3>${esc(x.title)}</h3>` +
    `<div class="foot"><span class="more">Read</span><span class="rt">${rt}</span></div></div></a>`;
}

const fmtDate = iso => { const d = new Date(iso + 'T12:00:00Z'); return `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };

// The same steps as tools/publish_article.py's make_page, from the current article layout.
function render(ROOT, tpl, a, all) {
  const problems = [];
  if (!a.title || !a.body || !a.img || !a.date) problems.push('missing title, body, photo or date');
  const st = stemOf(a.img);
  for (const p of [a.img, `img/w/${st}.webp`, `img/w/m/${st}.webp`]) if (!fs.existsSync(path.join(ROOT, p))) problems.push('photo file missing: ' + p);
  const body = pageBody(a.body);
  // The first quiz box goes before the first section heading (or after the opening paragraph if there is none).
  let i = body.indexOf('<h2');
  if (i < 0) { const p = body.indexOf('</p>'); i = p < 0 ? body.length : p + 4; }
  if (problems.length) throw new Error(problems.join('; '));

  const oldId = 'florida-beach-erosion-who-pays-for-sand';
  const url = `${BASE}articles/${a.id}`;
  const ogImg = BASE + (fs.existsSync(path.join(ROOT, `img/c/${st}.jpg`)) ? `img/c/${st}.jpg` : a.img);
  const title = esc(a.title), dek = esc(a.dek || '');
  const towns = a.towns && a.towns.length ? a.towns : [...new Set([...body.matchAll(/href="towns\/([a-z0-9-]+)\.html"/g)].map(m => m[1]))].filter(t => fs.existsSync(path.join(ROOT, 'src', 'towns', t + '.html')));
  let s = tpl;
  const sub = (re, fn) => { const before = s; s = s.replace(re, fn); if (s === before && !re.test(before)) throw new Error('template is missing ' + re); };
  sub(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`);
  sub(/(<meta name="description" content=")[^"]*/, (m, p) => p + dek);
  sub(/(<meta property="og:title" content=")[^"]*/, (m, p) => p + title);
  sub(/(<meta property="og:description" content=")[^"]*/, (m, p) => p + dek);
  sub(/(<meta property="og:url" content=")[^"]*/, (m, p) => p + url);
  sub(/(<meta property="og:image" content=")[^"]*/, (m, p) => p + ogImg);
  sub(/(<link rel="canonical" href=")[^"]*/, (m, p) => p + url);
  sub(/(<link rel="preload" as="image" type="image\/webp" imagesrcset=")[^"]*/, (m, p) => p + `img/w/m/${st}.webp 800w, img/w/${st}.webp 1600w`);
  const graph = [
    { '@type': 'Article', headline: a.title, description: a.dek || '', image: ogImg, datePublished: a.date, dateModified: a.date,
      author: a.by && a.by !== 'Mark and Betsy Scott' ? { '@type': 'Person', name: a.by } : { '@id': BASE + '#org' },
      publisher: { '@id': BASE + '#org' }, mainEntityOfPage: url,
      about: towns.map(t => ({ '@type': 'Place', name: townName(ROOT, t) + ', Florida', url: `${BASE}towns/${t}` })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: BASE },
      { '@type': 'ListItem', position: 2, name: 'Coastal Guides', item: BASE + 'articles/index.html' },
      { '@type': 'ListItem', position: 3, name: a.title, item: url }] },
  ];
  if (a.faq && a.faq.length) graph.push({ '@type': 'FAQPage', mainEntity: a.faq.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) });
  const ld = pyJson({ '@context': 'https://schema.org', '@graph': graph }).replace(/<\//g, '<\\/');
  sub(/(<script type="application\/ld\+json">)[\s\S]*?(<\/script>)/, (m, p, q) => `${p} ${ld} ${q}`);
  sub(/window\.FC_PAGE=\{[^}]*\}/, () => `window.FC_PAGE={"page": "articles/${a.id}.html", "route": "article-${a.id}"}`);

  const a0 = s.indexOf('<main id="app">') + '<main id="app">'.length, a1 = s.indexOf('</main>', a0);
  let m = s.slice(a0, a1);
  const crumb = a.crumb || CRUMBS[a.cat] || a.cat || 'Picking a town';
  const readMin = a.read || Math.max(1, Math.round(body.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length / 230));
  const head = `<header class="nyt-head"><div class="crumbs"><a href="index.html">Home</a> / <a href="articles/index.html">Articles</a> / ${esc(crumb)}</div>` +
    `<p class="nyt-kick">${esc(a.kicker || a.cat || '')}</p><h1>${title}</h1><p class="nyt-dek">${dek}</p>` +
    `<div class="nyt-by"><span>By <b>${esc(a.by || 'Mark and Betsy Scott')}</b></span>` +
    `<time datetime="${a.date}">${fmtDate(a.date)}</time><span>${readMin} min read</span></div></header>`;
  m = m.replace(/<header class="nyt-head">[\s\S]*?<\/header>/, () => head);
  const cap = a.cap ? `<figcaption>${esc(a.cap)}</figcaption>` : '';
  const fig = `<figure class="nyt-lead"><picture><source type="image/webp" srcset="img/w/m/${st}.webp 800w, img/w/${st}.webp 1600w" ` +
    `sizes="(max-width:760px) 260px, 100vw"><img src="${a.img}" alt="${esc(a.alt || a.title)}" fetchpriority="high" decoding="async"></picture>${cap}</figure>`;
  m = m.replace(/<figure class="nyt-lead">[\s\S]*?<\/figure>/, () => fig);
  const asides = m.match(/<aside class="fq-box[\s\S]*?<\/aside>/g) || [];
  if (asides.length !== 2) throw new Error('template should have two quiz boxes');
  const q = esc(a.quiz || 'Answer 8 quick questions and get the 5 towns that fit how you want to live.');
  const [top, end] = asides.map(x => x.replace(/(<p class="fq3-h">)[^<]*/, (mm, p) => p + q));
  let prose = body.slice(0, i).trimEnd() + '\n\n' + top + '\n' + body.slice(i);
  if (a.faq && a.faq.length) prose += '<h2>Common questions</h2>' + a.faq.map(([qq, aa]) => `<h3>${esc(qq)}</h3><p>${esc(aa)}</p>`).join('');
  prose += end;
  m = m.replace(/(<article class="prose">)[\s\S]*?(<\/article>)/, (mm, p, e) => p + prose + e);
  const byId = Object.fromEntries(all.map(x => [x.id, x]));
  const rel = (a.related || []).map(r => byId[r]).filter(Boolean);
  for (const x of all) { if (rel.length >= 3) break; if (x.id !== a.id && x.listed !== false && !rel.includes(x) && !x.id.startsWith('best-florida-beach-towns-for-')) rel.push(x); }
  const cards = rel.map(x => card(ROOT, x, x.read)).join('');
  const before = m;
  m = m.replace(/(<div class="label">More guides<\/div><div class="grid3">)[\s\S]*?(<\/div><\/div><\/section>)/, (mm, p, e) => p + cards + e);
  if (m === before && !/More guides/.test(before)) throw new Error('could not find the More guides band');
  s = s.slice(0, a0) + m + s.slice(a1);
  const unbanded = s.replace(/<div class="label">More guides<\/div>[\s\S]*?<\/div><\/div><\/section>/g, '');
  const left = a.id === oldId ? [] : [oldId, 'Washing Away'].filter(w => unbanded.includes(w));
  if (left.length) throw new Error('template text left in the page: ' + left.join(', '));
  return s;
}

// The Articles page draws itself from ARTICLES with assets/articles-v3.js; run that same code here so
// the page ships already laid out (what tools/publish_article.py did with a headless browser).
function indexMarkup(ROOT, data) {
  const code = read(path.join(ROOT, 'assets', 'articles-v3.js'));
  const hook = code.replace(/function build\(\)\{/, 'function build(){') + '';
  const ctx = { ARTICLES: data, console, Date, String, Math, JSON, RegExp,
    document: { getElementById: () => null, addEventListener() {}, documentElement: {}, querySelector: () => null },
    MutationObserver: class { observe() {} }, addEventListener() {}, window: {} };
  vm.createContext(ctx);
  // Expose the page's own build() without changing the shipped file.
  vm.runInContext(hook.replace(/\}\)\(\);\s*$/, ';this.__axBuild=build;})();'), ctx);
  if (typeof ctx.__axBuild !== 'function') throw new Error('could not find build() in assets/articles-v3.js');
  const h = ctx.__axBuild();
  if (!h.startsWith('<section class="ax">')) throw new Error('Articles page markup looks wrong');
  // Written the way the browser saved it before (svg shapes with closing tags), so the page doesn't change.
  return h.replace('<section class="ax">', `<section class="ax" data-n="${data.length}">`).replace(/<(circle|path)([^>]*?)\/>/g, '<$1$2></$1>');
}

// Home page "Read up before you move" cards (Dec 14 2026): always the newest published articles, the
// newest as the big card and the next four beside it. Fills <!--home-articles-->...<!--/home-articles-->
// in the built index.html; a build without articles keeps the cards written in src/pages/index.html.
function homeArticles(ROOT, list) {
  const day = iso => { const d = new Date(iso + 'T12:00:00Z'); return `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}, ${d.getUTCFullYear()}`; };
  const photo = img => { const st = stemOf(img); for (const p of [`img/c/m/${st}.webp`, `img/w/m/${st}.webp`]) if (fs.existsSync(path.join(ROOT, p))) return p; return null; };
  const picks = list.filter(a => a.listed !== false && photo(a.img)).sort((x, y) => y.date.localeCompare(x.date) || String(y.published_on || '').localeCompare(String(x.published_on || ''))).slice(0, 5);
  if (picks.length < 5) return null;
  const [lead, ...rest] = picks;
  const t = a => `<time class="cg-dt" datetime="${a.date}">${day(a.date)}</time>`;
  return `<a class="cg-lead" href="articles/${lead.id}.html"><div class="cg-ph"><img src="${photo(lead.img)}" alt="" loading="lazy" decoding="async"></div><div class="cg-lb"><b>${esc(lead.title)}</b>${t(lead)}<span class="cg-go">Read it →</span></div></a>` +
    `<div class="cg-row">` + rest.map(a => `<a class="cg-c" href="articles/${a.id}.html"><div class="cg-ph"><img src="${photo(a.img)}" alt="" loading="lazy" decoding="async"></div><b>${esc(a.title)}</b>${t(a)}</a>`).join('') + `</div>`;
}

async function build(ROOT, DEST) {
  const rows = await load();
  if (!Array.isArray(rows) || rows.length < MIN_ARTICLES) throw new Error(`only ${Array.isArray(rows) ? rows.length : 0} published articles came back from Supabase; refusing to build`);
  const tpl = read(path.join(ROOT, 'src', 'templates', 'article.html'));
  const out = p => path.join(DEST, p);
  const write = (p, s) => { fs.mkdirSync(path.dirname(out(p)), { recursive: true }); fs.writeFileSync(out(p), s); };
  const all = rows.map(a => ({ ...a, date: String(a.date).slice(0, 10) }));
  const done = [], fresh = [], kept = [], skipped = [];
  for (const a of all) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.id)) { skipped.push(a.id + ' (bad id)'); continue; }
    let html = null;
    if (a.unchanged && a.page_html) { html = a.page_html; kept.push(a.id); }
    else {
      try { html = render(ROOT, tpl, a, all); fresh.push(a.id); }
      catch (e) {
        if (a.page_html) { html = a.page_html; kept.push(a.id); console.warn(`articles: ${a.id} could not be remade (${e.message}); kept its last live page`); }
        else { skipped.push(`${a.id} (${e.message})`); continue; }
      }
    }
    write(`articles/${a.id}.html`, html); done.push(a);
  }
  if (skipped.length) console.warn('articles: not published, fix in the admin: ' + skipped.join('; '));

  // Data file for the Articles page (newest first: new articles, then the Dec 7 order).
  const listed = done.filter(a => a.listed !== false);
  const ord = a => (a.snapshot && a.snapshot.order != null ? a.snapshot.order : -1);
  listed.sort((x, y) => (ord(x) < 0 || ord(y) < 0) ? (ord(x) < 0 && ord(y) < 0 ? y.date.localeCompare(x.date) : ord(x) < 0 ? -1 : 1) : ord(x) - ord(y));
  const data = listed.map(a => {
    const keep = a.unchanged && a.snapshot && a.snapshot.data ? a.snapshot.data : {};
    // The entry exactly as it was on Dec 7 (the database sorts object keys, so put them back in order).
    if (keep.id === a.id) return { id: keep.id, date: keep.date, cat: keep.cat, img: keep.img, title: keep.title, dek: keep.dek, kicker: keep.kicker, body: keep.body };
    return { id: a.id, date: keep.date || a.date, cat: keep.cat || a.cat, img: keep.img || a.img, title: a.title, dek: a.dek || '',
      kicker: keep.kicker || a.kicker || a.cat, body: pageBody(a.body).replace(/\n{3,}/g, '\n\n') };
  });
  const js = 'var ARTICLES=' + JSON.stringify(data) + ';';
  const dataPath = `assets/articles-data.${md5(js).slice(0, 10)}.js`;
  if (fs.existsSync(out('assets'))) for (const f of fs.readdirSync(out('assets')).filter(f => /^articles-data\.[0-9a-f]{10}\.js$/.test(f))) fs.rmSync(out('assets/' + f));
  write(dataPath, js);
  write('articles/index.html', read(path.join(ROOT, 'src', 'templates', 'articles-index.html'))
    .replace('{{articles:data}}', '/' + dataPath).replace('{{articles:index}}', () => indexMarkup(ROOT, data)));

  // search-index.json, sitemap.xml and llms.txt: the committed files hold towns and other pages; the
  // article entries are made here from the database.
  const live = new Set(done.map(a => a.id));
  const si = JSON.parse(read(path.join(ROOT, 'assets', 'search-index.json')));
  const inSearch = new Map(si.a.filter(x => /^articles\//.test(x.u)).map(x => [x.u.slice(9, -5), x]));
  const others = si.a.filter(x => !/^articles\/[^/]+\.html$/.test(x.u) || x.u === 'articles/index.html');
  const entry = a => { const st = stemOf(a.img); return { u: `articles/${a.id}.html`, n: a.title, img: fs.existsSync(path.join(ROOT, `img/c/${st}.jpg`)) ? `img/c/${st}.jpg` : a.img }; };
  const known = [...inSearch.keys()].filter(id => live.has(id)).map(id => (done.find(a => a.id === id).unchanged ? inSearch.get(id) : entry(done.find(a => a.id === id))));
  const added = done.filter(a => !inSearch.has(a.id) && a.listed !== false).sort((x, y) => y.date.localeCompare(x.date)).map(entry);
  si.a = [...added, ...known, ...others];
  write('assets/search-index.json', JSON.stringify(si));

  let sm = read(path.join(ROOT, 'sitemap.xml'));
  sm = sm.replace(/<url><loc>https:\/\/www\.floridacoastal\.co\/articles\/([a-z0-9-]+)<\/loc>(?:<lastmod>[^<]*<\/lastmod>)?<\/url>\n?/g, (m, id) => (live.has(id) || id === 'index' ? m : ''));
  for (const a of done) if (!sm.includes(`/articles/${a.id}<`)) sm = sm.replace('</urlset>', `<url><loc>${BASE}articles/${a.id}</loc><lastmod>${a.date}</lastmod></url>\n</urlset>`);
  write('sitemap.xml', sm);

  let ll = read(path.join(ROOT, 'llms.txt')).split('\n');
  const line = a => `- [${a.title}](${BASE}articles/${a.id}.html): ${a.dek || ''}`;
  ll = ll.filter(l => { const m = l.match(/\]\(https:\/\/www\.floridacoastal\.co\/articles\/([a-z0-9-]+)\.html\)/); return !m || m[1] === 'index' || live.has(m[1]); })
    .map(l => { const m = l.match(/\]\(https:\/\/www\.floridacoastal\.co\/articles\/([a-z0-9-]+)\.html\)/); const a = m && done.find(x => x.id === m[1]); return a && !a.unchanged ? line(a) : l; });
  const firstArt = ll.findIndex(l => l.includes(`](${BASE}articles/`));
  const newLines = done.filter(a => a.listed !== false && !ll.some(l => l.includes(`/articles/${a.id}.html)`))).sort((x, y) => y.date.localeCompare(x.date)).map(line);
  if (newLines.length) ll.splice(firstArt < 0 ? ll.length : firstArt, 0, ...newLines);
  write('llms.txt', ll.join('\n'));

  // Home page cards: newest articles first.
  const home = out('index.html'), cards = homeArticles(ROOT, done);
  if (cards && fs.existsSync(home)) {
    const h = read(home), re = /<!--home-articles-->[\s\S]*?<!--\/home-articles-->/;
    if (!re.test(h)) throw new Error('index.html has no <!--home-articles--> block for the newest articles');
    fs.writeFileSync(home, h.replace(re, () => cards));
  }

  console.log(`articles: ${done.length} pages (${kept.length} as moved, ${fresh.length} made fresh)${skipped.length ? `, ${skipped.length} skipped` : ''}, data ${dataPath}`);
  return done.length;
}

module.exports = { build, homeArticles, render, indexMarkup, pageBody };
