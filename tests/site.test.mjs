// Tests for the InvoiceGrab site (plain static, no build step).
// Run: node tests/site.test.mjs   — exit 0 = green, 1 = red.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(root, f), 'utf8');

const STORE_ID = 'gkjglloohfeojkcflpafcahfkabdflom';
// Own domain since 2026-11-24 (#230): as a subpath of jenslaufer.com, search engines and
// LLMs barely saw InvoiceGrab as a product of its own; robots.txt and llms.txt only count
// at a host root. GitHub Pages redirects the old /invoicegrab-site/ paths here (301).
const CANONICAL = 'https://invoicegrab.de/';
const OLD_BASE = 'jenslaufer.com/invoicegrab-site';
// The Chrome Web Store points its mandatory privacy link at this FILE, not at
// the directory (measured 2026-08-20 in the served listing HTML). Rebuilding
// index.html must not touch it, so the file is pinned by hash.
// Pin moved once, on 2026-08-22 (#5): privacy.html gained two links back to the
// product page. The store URL is unchanged — the pin went red on purpose, which
// is what it is for.
// Moved again on 2026-11-24 (ai-visibility): privacy.html gained a meta
// description and a canonical in <head>. Path and body text are unchanged.
// And on 2026-11-24 (own domain): the canonical moved to invoicegrab.de. The store's
// …/invoicegrab-site/privacy.html link reaches the same file via the Pages 301.
// And on 2026-11-24 (Impressum): controller is Solytics GmbH, hosting section, Impressum link.
const PRIVACY_SHA256 =
  '5e33ea76edc009d8ab5e2e1cd21d40badf326d7d759e5d1559984a14ed9efb33';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

const index = read('index.html');

check('privacy.html is untouched (hash pinned)', () => {
  const sha = createHash('sha256').update(readFileSync(join(root, 'privacy.html'))).digest('hex');
  assert(sha === PRIVACY_SHA256, `privacy.html changed: ${sha}`);
});

check('index.html is a real page, not a redirect', () => {
  assert(!/http-equiv\s*=\s*["']refresh/i.test(index), 'meta refresh still present');
  assert(index.length > 4000, `index.html is only ${index.length} bytes`);
});

check('index.html links to the Chrome Web Store item', () => {
  assert(index.includes(`chromewebstore.google.com/detail/${STORE_ID}`),
    `store link for ${STORE_ID} missing`);
});

check('canonical points at the directory URL', () => {
  const m = index.match(/<link[^>]+rel=["']canonical["'][^>]*>/i);
  assert(m, 'no canonical link');
  assert(m[0].includes(CANONICAL), `canonical is not ${CANONICAL}: ${m[0]}`);
});

check('index.html keeps the privacy link reachable', () => {
  assert(/href=["']\.?\/?privacy\.html["']/.test(index), 'no link to privacy.html');
});

// Measured 2026-08-22 (GSC): privacy.html indexed, last crawled 14.08.;
// index.html "URL is unknown to Google", never crawled — same directory,
// sitemap submitted and read that morning. The difference is one inbound
// link: the store points at privacy.html, nothing points at index.html.
// The page that IS crawled must not be a dead end for the crawler.
check('privacy.html gives the product page a crawl path', () => {
  const privacy = read('privacy.html');
  const hrefs = [...privacy.matchAll(/href=["']([^"']+)["']/g)].map((m) => m[1]);
  const toProduct = hrefs.filter((h) => h === './' || h === '.' || h === 'index.html'
    || h === './index.html' || h === CANONICAL);
  assert(toProduct.length > 0,
    `privacy.html links nowhere on this site (only: ${hrefs.join(', ') || 'none'})`);
});

check('head basics: lang, viewport, description', () => {
  assert(/<html[^>]+lang=["']de["']/.test(index), 'lang="de" missing');
  assert(/name=["']viewport["']/.test(index), 'viewport meta missing');
  const d = index.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  assert(d, 'meta description missing');
  assert(d[1].length <= 160, `description is ${d[1].length} chars (max 160)`);
});

check('every local asset referenced exists on disk', () => {
  const refs = [...index.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map((m) => m[1]);
  const local = refs.filter((r) => !/^(https?:|mailto:|#|data:)/.test(r));
  const missing = local
    .map((r) => r.replace(/^\.?\//, '').split(/[?#]/)[0])
    .filter((r) => r && !existsSync(join(root, r)));
  assert(missing.length === 0, `missing: ${missing.join(', ')}`);
});

check('structured data parses and declares the right types', () => {
  const blocks = [...index.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => JSON.parse(m[1]));
  assert(blocks.length > 0, 'no JSON-LD block');
  const types = blocks.map((b) => b['@type']);
  assert(types.includes('SoftwareApplication'), 'SoftwareApplication missing');
  assert(types.includes('FAQPage'), 'FAQPage missing');
});

// The PlaylistGrab lesson (2026-08-19): its store text promised a price that
// the checkout never sold. Any money figure on this page must be one that
// ExtPay actually offers for invoicegrab. Since 2026-12-22 that is 19 EUR once, no subscription;
// the 3 EUR/month plan is archived (invoicegrab/store/listing.md, paywall-health-check
// 2026-11-24 "Plan 'month' fehlt"). The site kept selling it for three weeks.
const SOLD = ['19'];
check('no price on the page that ExtPay does not sell', () => {
  const text = index.replace(/<[^>]+>/g, ' ');
  const found = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:€|EUR|USD|\$)/gi)].map((m) => m[1]);
  const wrong = found.filter((f) => !SOLD.includes(f));
  assert(wrong.length === 0, `prices not sold by ExtPay: ${wrong.join(', ')}`);
  assert(found.includes('19'), `the one-time plan must be named, found: ${found.join(', ')}`);
});

check('no monthly plan promised anywhere', () => {
  for (const f of ['index.html', 'index.md', 'faq.md', 'llms.txt']) {
    assert(!/€\s*\/\s*Monat|monatlich|pro Monat\b/i.test(read(f).replace(/zeigt pro Monat Bestellungen/g, '')),
      `${f} still offers a monthly plan`);
  }
});

// 2026-12-21: a one-time buyer read "19 €/Jahr" and wrote to cancel a subscription.
check('PRO is a one-time purchase, no subscription promised', () => {
  const pages = readdirSync(root).filter((f) => /\.(html|md)$|^llms\.txt$/.test(f) && f !== 'README.md');
  for (const f of pages) {
    assert(!/€\s*\/\s*Jahr|jährlich|Abrechnung pro Jahr|zahlt das Abo/i.test(read(f)), `${f} still sells a subscription`);
  }
  for (const f of ['index.html', 'index.md', 'faq.md', 'llms.txt']) {
    assert(/19 € einmalig/.test(read(f)), `${f} does not name 19 € einmalig`);
  }
});

check('free tier is stated as shipped (5 per run)', () => {
  assert(/5\s*(Rechnungen|Belege)/i.test(index), 'free limit of 5 per run not stated');
});

// ---------------------------------------------------------------- discovery
// The page went live 2026-08-20 and nothing pointed at it: no sitemap entry,
// and the store links privacy.html rather than index.html. A page Google has
// no path to is the same as no page (issue #3). The sub-sitemap pattern is the
// one /otto/ and /malaysia/ already use on this host.
const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const locs = () => {
  const xml = read('sitemap.xml');
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
};

check('sitemap.xml exists and declares the sitemap namespace', () => {
  assert(existsSync(join(root, 'sitemap.xml')), 'sitemap.xml missing');
  const xml = read('sitemap.xml');
  assert(xml.startsWith('<?xml'), 'no XML declaration');
  assert(xml.includes(SITEMAP_NS), `urlset namespace ${SITEMAP_NS} missing`);
});

// A sitemap is only honoured for URLs at or below its own path. An entry
// outside /invoicegrab-site/ is silently ignored, which reads as "submitted".
check('every sitemap URL sits under the canonical directory', () => {
  const outside = locs().filter((u) => !u.startsWith(CANONICAL));
  assert(locs().length > 0, 'sitemap lists no URL at all');
  assert(outside.length === 0, `outside ${CANONICAL}: ${outside.join(', ')}`);
});

check('every sitemap URL resolves to a file in this repo', () => {
  const missing = locs()
    .map((u) => u.slice(CANONICAL.length))
    .map((rel) => (rel === '' ? 'index.html' : rel))
    .filter((rel) => !existsSync(join(root, rel)));
  assert(missing.length === 0, `listed but not on disk: ${missing.join(', ')}`);
});

// The guard that keeps working after today: a page added later and forgotten
// is invisible, and nothing else in the repo would notice.
check('every HTML page in the repo is listed exactly once', () => {
  const pages = readdirSync(root).filter((f) => f.endsWith('.html')).sort();
  const listed = locs().map((u) => (u === CANONICAL ? 'index.html' : u.slice(CANONICAL.length)));
  const missing = pages.filter((p) => !listed.includes(p));
  assert(missing.length === 0, `not in sitemap: ${missing.join(', ')}`);
  const dupes = listed.filter((u, i) => listed.indexOf(u) !== i);
  assert(dupes.length === 0, `listed twice: ${dupes.join(', ')}`);
});

// lastmod only helps while it is true. solytics#111 measured that the crawl
// rhythm follows it, so a date that says "today" for a page untouched since
// July is worse than none — it teaches the crawler to ignore the signal.
// Pinned to git rather than to a constant, so it cannot rot in place.
check('every lastmod equals the file\'s last commit date', () => {
  const xml = read('sitemap.xml');
  const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  assert(entries.length === locs().length, 'not every <loc> sits in a <url> block');
  for (const e of entries) {
    const loc = e.match(/<loc>([^<]+)<\/loc>/)[1].trim();
    const rel = loc === CANONICAL ? 'index.html' : loc.slice(CANONICAL.length);
    const d = e.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/);
    assert(d, `no ISO lastmod for ${rel}`);
    const committed = execFileSync('git', ['log', '-1', '--format=%cs', '--', rel],
      { cwd: root, encoding: 'utf8' }).trim();
    assert(committed, `git cannot date ${rel} — cannot verify lastmod`);
    assert(d[1] === committed,
      `lastmod for ${rel} is ${d[1]}, last commit was ${committed}`);
  }
});

// robots.txt is read from the host root only — on the own domain this directory IS the root.
check('robots.txt at the host root allows crawling and names the sitemap', () => {
  assert(existsSync(join(root, 'robots.txt')), 'robots.txt missing');
  const r = read('robots.txt');
  assert(/^User-agent:\s*\*\s*$/m.test(r), 'no User-agent: *');
  assert(!/^Disallow:\s*\/\s*$/m.test(r), 'robots.txt blocks the whole site');
  assert(r.includes(`Sitemap: ${CANONICAL}sitemap.xml`), 'no Sitemap line for the canonical sitemap');
});

// IndexNow (Bing, Yandex, Seznam, Naver): the key file at the host root proves ownership.
// Bing feeds ChatGPT and Copilot. Deleting or renaming the file breaks every later ping.
check('IndexNow key file sits at the root and holds its own name', () => {
  const keys = readdirSync(root).filter((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  assert(keys.length === 1, `expected one IndexNow key file, found ${keys.length}`);
  assert(read(keys[0]).trim() === keys[0].slice(0, 32), `${keys[0]} does not contain its key`);
});

check('CNAME binds GitHub Pages to the canonical host', () => {
  assert(existsSync(join(root, 'CNAME')), 'CNAME missing');
  assert(read('CNAME').trim() === new URL(CANONICAL).host, `CNAME is ${read('CNAME').trim()}`);
});

check('no served file points at the old subpath URL', () => {
  const served = readdirSync(root).filter((f) => /\.(html|md|txt|xml)$/.test(f) && f !== 'README.md');
  const stale = served.filter((f) => read(f).includes(OLD_BASE));
  assert(stale.length === 0, `old URL in: ${stale.join(', ')}`);
});

// ------------------------------------------------------------ AI visibility
// LLM search (ChatGPT via Bing/OAI-SearchBot, Claude via Brave, Perplexity)
// quotes what it can parse: JSON-LD, a description per page, plain Markdown.
// Added 2026-11-24 with the ai-visibility pass.
const privacy = read('privacy.html');
const ldBlocks = () => [...index.matchAll(
  /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
  .map((m) => JSON.parse(m[1]));
const app = () => ldBlocks().find((b) => b['@type'] === 'SoftwareApplication');
const STORE_URL = `https://chromewebstore.google.com/detail/${STORE_ID}`;
// AMO listing public since 2026-11-11 (AMO API status "public"); the site said "Chrome" only.
const AMO_URL = 'https://addons.mozilla.org/de/firefox/addon/invoicegrab-amazon-rechnungen-/';

// ------------------------------------------------------------ search intent
// SEO plan 2026-11-27: people who search "amazon rechnungen herunterladen" (1,000/month,
// Keyword Planner DE) want the manual how-to; the ranking pages are guides. A product-only
// page answers the wrong question. The page answers first, then offers the shortcut.
const text = index.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

check('title and H1 cover single and bulk download', () => {
  const t = index.match(/<title>([^<]+)<\/title>/)[1];
  assert(t.startsWith('Amazon Rechnungen herunterladen'), `title: ${t}`);
  assert(t.length <= 60, `title is ${t.length} chars (max 60, else truncated)`);
  const h1 = [...index.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)];
  assert(h1.length === 1, `expected one H1, got ${h1.length}`);
  assert(/einzeln/.test(h1[0][1]) && /alle/.test(h1[0][1]), `H1: ${h1[0][1]}`);
});

check('a short answer with the manual route sits right below the H1', () => {
  const after = index.split(/<\/h1>/)[1].slice(0, 1500);
  const m = after.match(/<p class="answer">([\s\S]*?)<\/p>/);
  assert(m, 'no <p class="answer"> right after the H1');
  const words = m[1].replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length;
  assert(words >= 30 && words <= 80, `answer block has ${words} words (30-80)`);
  assert(/Meine Bestellungen/.test(m[1]), 'answer block does not name "Meine Bestellungen"');
});

check('manual how-to sections: PC, app, Business, missing invoice, all at once', () => {
  const h2 = [...index.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => m[1]);
  for (const want of [/am PC/, /App/, /Business/, /fehlt/i, /Alle .*auf einmal/]) {
    assert(h2.some((h) => want.test(h)), `no H2 matches ${want} (have: ${h2.join(' | ')})`);
  }
  assert(/<ol[\s>]/.test(index), 'PC steps are not an ordered list');
});

// 2026-12-26: "amazon alle rechnungen eines jahres herunterladen" is a Google suggestion and the
// January job. It lives on the homepage because that is the only guide page Google indexes.
// Amazon's year filter and the extension both go by ORDER date (invoicegrab utils/batch.ts),
// the tax year by payment (§ 11 Abs. 2 EStG). A page that hides the gap misfiles December orders.
check('tax-year section: whole year, order date vs payment date, in HTML and Markdown', () => {
  const html = index.match(/<section id="jahr">([\s\S]*?)<\/section>/);
  assert(html, 'no <section id="jahr">');
  const md = read('index.md').match(/## Alle Amazon-Rechnungen eines Jahres[\s\S]*?(?=\n## )/);
  assert(md, 'index.md lacks the tax-year section');
  assert(/<h2>[^<]*eines Jahres[^<]*<\/h2>/.test(html[1]), 'H2 does not name "eines Jahres"');
  for (const [f, body] of [['index.html', html[1].replace(/\s+/g, ' ')], ['index.md', md[0]]]) {
    for (const want of [/Bestelldatum/, /bezahlt/, /Dezember/, /5 Rechnungen pro Lauf/, /19 € einmalig/]) {
      assert(want.test(body), `${f}: tax-year section lacks ${want}`);
    }
  }
});

check('page links both stores', () => {
  assert(index.includes(STORE_URL), 'Chrome Web Store link missing');
  assert(index.includes(AMO_URL), 'Firefox Add-ons link missing');
});

// Competitors show author and date; the visible date must match dateModified.
check('visible author and "Stand" date match the WebPage dateModified', () => {
  const m = text.match(/Stand: (\d{1,2})\. (\w+) (\d{4})/);
  assert(m, 'no visible "Stand: <Tag>. <Monat> <Jahr>"');
  assert(/von Jens Laufer/.test(text), 'no visible author');
  const months = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August',
    'September', 'Oktober', 'November', 'Dezember'];
  const iso = `${m[3]}-${String(months.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const page = ldBlocks().find((b) => b['@type'] === 'WebPage');
  assert(page, 'WebPage JSON-LD missing');
  assert(page.dateModified === iso, `dateModified ${page.dateModified} vs visible ${iso}`);
});

check('Organization JSON-LD links both store listings via sameAs', () => {
  const org = ldBlocks().find((b) => b['@type'] === 'Organization');
  assert(org && org.name === 'Solytics GmbH', 'Organization block for Solytics GmbH missing');
  const same = [].concat(org.sameAs || []);
  for (const u of [STORE_URL, AMO_URL]) assert(same.includes(u), `Organization sameAs lacks ${u}`);
});

// Every content page (homepage and future Ratgeber articles) must be reachable and readable
// by search engines and LLMs alike: static, canonical, described, one H1, a Markdown copy
// named in llms.txt, and a link from the homepage. Past Vue sites lost pages to redirects
// and missing sitemap entries; this makes a forgotten page a red test.
const LEGAL = ['privacy.html', 'impressum.html'];
const contentPages = () => readdirSync(root).filter((f) => f.endsWith('.html') && !LEGAL.includes(f));
const urlOf = (f) => (f === 'index.html' ? CANONICAL : CANONICAL + f);

check('every content page: static, canonical, description, one H1', () => {
  for (const f of contentPages()) {
    const h = read(f);
    assert(!/http-equiv\s*=\s*["']refresh/i.test(h), `${f} is a redirect`);
    const c = h.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
    assert(c && c[1] === urlOf(f), `${f}: canonical ${c && c[1]}, want ${urlOf(f)}`);
    const d = h.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    assert(d && d[1].length <= 160, `${f}: description missing or over 160 chars`);
    const h1 = h.match(/<h1[\s>]/g) || [];
    assert(h1.length === 1, `${f}: ${h1.length} H1`);
  }
});

check('every content page has a Markdown copy linked in llms.txt and its head', () => {
  const llms = read('llms.txt');
  for (const f of contentPages()) {
    const md = f.replace(/\.html$/, '.md');
    assert(existsSync(join(root, md)), `${f}: ${md} missing`);
    assert(llms.includes(`](${CANONICAL}${md})`), `llms.txt does not link ${md}`);
    assert(new RegExp(`rel=["']alternate["'][^>]+href=["']\\.?/?${md}["']`).test(read(f)),
      `${f}: no rel=alternate to ${md}`);
  }
});

check('the homepage links every other content page', () => {
  const hrefs = [...index.matchAll(/href=["']([^"']+)["']/g)]
    .map((m) => m[1].replace(CANONICAL, '').replace(/^\.?\//, '').split(/[?#]/)[0]);
  const orphans = contentPages().filter((f) => f !== 'index.html' && !hrefs.includes(f));
  assert(orphans.length === 0, `not linked from index.html: ${orphans.join(', ')}`);
});

// Ratgeber (2026-11-27, Jens: blog format): one static article per sub-intent, listed on
// ratgeber.html. Articles carry author and date like the guides they compete with.
const ARTICLES = () => contentPages().filter((f) => !['index.html', 'ratgeber.html'].includes(f));
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August',
  'September', 'Oktober', 'November', 'Dezember'];

check('ratgeber.html exists, links every article, and the homepage links it', () => {
  assert(existsSync(join(root, 'ratgeber.html')), 'ratgeber.html missing');
  const r = read('ratgeber.html');
  for (const f of ARTICLES()) assert(new RegExp(`href=["']\\.?/?${f}["']`).test(r), `ratgeber.html does not link ${f}`);
  assert(/href=["']\.?\/?ratgeber\.html["']/.test(index), 'index.html does not link ratgeber.html');
});

check('every article: Article JSON-LD with author, dates matching the visible "Stand"', () => {
  assert(ARTICLES().length > 0, 'no Ratgeber article yet');
  for (const f of ARTICLES()) {
    const h = read(f);
    const ld = [...h.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
      .map((m) => JSON.parse(m[1]));
    const a = ld.find((b) => b['@type'] === 'Article');
    assert(a, `${f}: no Article JSON-LD`);
    assert(a.author && a.author.name === 'Jens Laufer', `${f}: author is not Jens Laufer`);
    assert(a.datePublished && a.dateModified, `${f}: datePublished/dateModified missing`);
    const m = h.replace(/<[^>]+>/g, ' ').match(/Stand: (\d{1,2})\. (\S+) (\d{4})/);
    assert(m, `${f}: no visible "Stand" date`);
    const iso = `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    assert(a.dateModified === iso, `${f}: dateModified ${a.dateModified} vs visible ${iso}`);
    assert(/href=["'](\.\/|https:\/\/invoicegrab\.de\/)["']/.test(h), `${f}: no link back to the homepage`);
  }
});

check('no fake ratings in structured data', () => {
  assert(!/aggregateRating|reviewRating/.test(index), 'rating markup without real reviews');
});

check('Markdown copies and llms.txt mention Firefox', () => {
  for (const f of ['index.md', 'faq.md', 'llms.txt']) {
    assert(/Firefox/.test(read(f)), `${f} does not mention Firefox`);
  }
});

check('SoftwareApplication is typed as a browser extension for Chrome and Firefox', () => {
  const a = app();
  assert(a.applicationCategory === 'BrowserApplication',
    `applicationCategory is ${a.applicationCategory}`);
  assert(a.operatingSystem === 'Chrome, Firefox', `operatingSystem is ${a.operatingSystem}`);
  assert(a.url === CANONICAL, `url is ${a.url}`);
});

check('SoftwareApplication points at both store listings via sameAs', () => {
  const same = [].concat(app().sameAs || []);
  for (const u of [STORE_URL, AMO_URL]) {
    assert(same.includes(u), `sameAs lacks ${u}: ${same.join(', ')}`);
  }
});

// The seller is Solytics GmbH (Jens, 2026-11-24): publisher = the company in the Impressum.
check('publisher is Solytics GmbH, author is a Person', () => {
  const { author, publisher } = app();
  assert(author && author['@type'] === 'Person', 'author must be a Person');
  assert(publisher && publisher['@type'] === 'Organization', 'publisher must be an Organization');
  assert(publisher.name === 'Solytics GmbH', `publisher is ${publisher.name}`);
});

check('JSON-LD offers carry only the prices ExtPay sells', () => {
  const prices = app().offers.map((o) => o.price).sort();
  assert(JSON.stringify(prices) === JSON.stringify(['0', ...SOLD]),
    `offer prices: ${prices.join(', ')}`);
  assert(app().offers.every((o) => o.priceCurrency === 'EUR'), 'currency not EUR');
});

// The FAQPage block is what search engines and LLMs read; the <details> are
// what people read. They must ask the same questions.
check('FAQPage JSON-LD mirrors the visible FAQ', () => {
  const faq = ldBlocks().find((b) => b['@type'] === 'FAQPage');
  const ld = faq.mainEntity.map((q) => q.name);
  const html = [...index.matchAll(/<summary>([^<]+)<\/summary>/g)].map((m) => m[1].trim());
  assert(JSON.stringify(ld) === JSON.stringify(html),
    `JSON-LD: ${ld.join(' | ')}\n     HTML: ${html.join(' | ')}`);
});

check('privacy.html has a description and its own canonical', () => {
  const d = privacy.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
  assert(d, 'meta description missing');
  assert(d[1].length <= 160, `description is ${d[1].length} chars (max 160)`);
  const c = privacy.match(/<link[^>]+rel=["']canonical["'][^>]*>/i);
  assert(c && c[0].includes(`${CANONICAL}privacy.html`), `canonical wrong: ${c && c[0]}`);
});

// llms.txt spec (llmstxt.org): H1 name, blockquote summary, link list.
check('llms.txt: H1, one-line blockquote, links to existing .md copies', () => {
  assert(existsSync(join(root, 'llms.txt')), 'llms.txt missing');
  const lines = read('llms.txt').split('\n');
  assert(lines[0] === '# InvoiceGrab', `first line is "${lines[0]}"`);
  const quote = lines.filter((l) => l.startsWith('> '));
  assert(quote.length === 1, `expected one blockquote line, got ${quote.length}`);
  const links = [...read('llms.txt').matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
  const md = links.filter((l) => l.endsWith('.md'));
  for (const want of ['index.md', 'faq.md']) {
    assert(md.includes(CANONICAL + want), `llms.txt does not link ${CANONICAL}${want}`);
  }
  const outside = links.filter((l) => l.startsWith('https://jenslaufer.com/')
    && !l.startsWith(CANONICAL));
  assert(outside.length === 0, `links outside the site: ${outside.join(', ')}`);
  const missing = links.filter((l) => l.startsWith(CANONICAL))
    .map((l) => l.slice(CANONICAL.length) || 'index.html')
    .filter((f) => !existsSync(join(root, f)));
  assert(missing.length === 0, `linked but not on disk: ${missing.join(', ')}`);
});

// Same guard as for index.html: a Markdown copy may not promise a price the
// checkout never sells, and must not drift from the HTML on the plans.
check('Markdown copies name only prices ExtPay sells', () => {
  for (const f of ['llms.txt', 'index.md', 'faq.md']) {
    const found = [...read(f).matchAll(/(\d+(?:[.,]\d+)?)\s*(?:€|EUR|USD|\$)/gi)].map((m) => m[1]);
    const wrong = found.filter((x) => !SOLD.includes(x));
    assert(wrong.length === 0, `${f}: prices not sold by ExtPay: ${wrong.join(', ')}`);
  }
  assert(/19\s*€/.test(read('index.md')), 'index.md must name the yearly plan');
});

check('faq.md answers every FAQ question of the page', () => {
  const faq = read('faq.md');
  const html = [...index.matchAll(/<summary>([^<]+)<\/summary>/g)].map((m) => m[1].trim());
  const missing = html.filter((q) => !faq.includes(`## ${q}`));
  assert(missing.length === 0, `faq.md lacks: ${missing.join(' | ')}`);
});

// GitHub Pages runs Jekyll with jekyll-optional-front-matter by default: it
// would render index.md to index.html (clobbering the product page) and serve
// no raw Markdown at all. .nojekyll serves every file as-is.
check('.nojekyll keeps Pages from rendering the .md copies', () => {
  assert(existsSync(join(root, '.nojekyll')), '.nojekyll missing');
});

// llms.txt and the .md copies sat unlinked after the ai-visibility pass (gate
// review of #7): no page pointed at them, the sitemap lists HTML only, and
// LLMs look for llms.txt at the host root, not here. A link is the only path.
const localTarget = (href) => href.replace(/^\.?\//, '').split(/[?#]/)[0];

check('index.html head announces the Markdown copy as rel=alternate', () => {
  const head = index.split(/<\/head>/i)[0];
  const m = head.match(/<link[^>]+rel=["']alternate["'][^>]+type=["']text\/markdown["'][^>]*>/i);
  assert(m, 'no <link rel="alternate" type="text/markdown"> in <head>');
  const href = m[0].match(/href=["']([^"']+)["']/)[1];
  assert(localTarget(href) === 'index.md', `alternate points at ${href}, not index.md`);
  assert(new URL(href, CANONICAL).href === `${CANONICAL}index.md`,
    `resolves to ${new URL(href, CANONICAL).href}`);
  assert(existsSync(join(root, 'index.md')), 'index.md missing');
});

check('index.html footer links llms.txt and faq.md', () => {
  const footer = index.match(/<footer[\s\S]*?<\/footer>/i);
  assert(footer, 'no <footer>');
  const hrefs = [...footer[0].matchAll(/href=["']([^"']+)["']/g)].map((m) => localTarget(m[1]));
  for (const want of ['llms.txt', 'faq.md']) {
    assert(hrefs.includes(want), `footer does not link ${want} (only: ${hrefs.join(', ')})`);
    assert(existsSync(join(root, want)), `${want} missing on disk`);
  }
});

// ------------------------------------------------------------ Impressum
// The site sells (PRO via ExtPay), so § 5 DDG applies. Seller is Solytics GmbH
// (Jens, 2026-11-24) — same data as bieterpost-site/impressum.html.
check('impressum.html names Solytics GmbH with the § 5 DDG data', () => {
  assert(existsSync(join(root, 'impressum.html')), 'impressum.html missing');
  const imp = read('impressum.html');
  for (const want of ['§ 5 DDG', 'Solytics GmbH', 'Hörsteiner Str. 20a', '63791 Karlstein a. Main',
    'HRB 16879', 'Amtsgericht Aschaffenburg', 'jens.laufer@solytics.de', 'Geschäftsführer']) {
    assert(imp.includes(want), `impressum.html lacks "${want}"`);
  }
});

check('index.html and privacy.html link the Impressum', () => {
  for (const f of ['index.html', 'privacy.html']) {
    assert(/href=["']\.?\/?impressum\.html["']/.test(read(f)), `${f} has no Impressum link`);
  }
});

check('privacy.html names Solytics GmbH as controller, no private mail', () => {
  assert(privacy.includes('Solytics GmbH'), 'Solytics GmbH missing in privacy.html');
  assert(privacy.includes('jens.laufer@solytics.de'), 'business contact missing');
  for (const f of ['index.html', 'privacy.html', 'impressum.html', 'index.md', 'faq.md', 'llms.txt']) {
    // Any Gmail address is a private one here; the business contact is @solytics.de.
    assert(!/@gmail\.com/i.test(read(f)), `${f} shows a private Gmail address`);
  }
});

check('privacy.html covers the website hosting (GitHub Pages logs)', () => {
  assert(/GitHub Pages/.test(privacy) && /IP-Adresse/.test(privacy), 'hosting/log section missing');
});

console.log(failed === 0 ? '\nall green' : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
