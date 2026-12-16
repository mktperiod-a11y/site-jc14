// Browser checks on the built site: layout breakage, console and CSP errors, redirects, no-script reading.
// Usage: node tools/screens.mjs [--shots=dir]
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { at, load, shownIds } from './lib.mjs';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  // Falls back to a globally installed copy when the project has none.
  ({ chromium } = require(join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright')));
}
const OUT = at('out');
const shots = process.argv.find((a) => a.startsWith('--shots='))?.slice(8);
if (shots) mkdirSync(shots, { recursive: true });
const WIDTHS = [320, 360, 390, 600, 768, 1024, 1440];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain',
};

const server = createServer((req, res) => {
  let p = join(OUT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) { res.writeHead(404, { 'content-type': TYPES['.html'] }); res.end(readFileSync(join(OUT, '404.html'))); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const problems = [];
const flag = (where, what) => problems.push(`${where}: ${what}`);
const browser = await chromium.launch();

async function open(width, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 760 }, reducedMotion: 'reduce', ...opts });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') flag(`w${width}`, `console ${m.text().slice(0, 120)}`); });
  page.on('pageerror', (e) => flag(`w${width}`, `script error ${e.message.slice(0, 120)}`));
  page.on('requestfailed', (r) => flag(`w${width}`, `request failed ${r.url().slice(0, 100)}`));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/nope/')) flag(`w${width}`, `http ${r.status()} ${r.url().slice(0, 100)}`);
  });
  return { ctx, page };
}

for (const width of WIDTHS) {
  const { ctx, page } = await open(width);
  await page.goto(base, { waitUntil: 'load' });
  // Lazy images below the fold are loaded first so a missing file is told apart from one not yet requested.
  await page.evaluate(() => Promise.all([...document.images].map((img) => {
    img.loading = 'eager';
    return img.complete ? null : new Promise((done) => { img.onload = done; img.onerror = done; });
  })));
  const found = await page.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`horizontal scroll ${document.documentElement.scrollWidth}>${vw}`);
    for (const img of document.images) if (!img.complete || img.naturalWidth === 0) out.push(`broken image ${img.getAttribute('src')}`);
    const box = (el) => el.getBoundingClientRect();
    const inScroller = (el) => el.closest('.wb-nav, .wb-keys-set');
    for (const el of document.querySelectorAll('main *, header *')) {
      const r = box(el);
      if (!r.width || inScroller(el)) continue;
      if (r.right > vw + 1 || r.left < -1) out.push(`outside viewport <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
    // Siblings inside a card or row must not overlap each other.
    for (const host of document.querySelectorAll('.wb-row, .wb-lead, .wb-rail-in, .wb-sum, .wb-sec-head, .wb-src, .wb-basis')) {
      const kids = [...host.children].filter((k) => box(k).width && getComputedStyle(k).position !== 'absolute');
      for (let i = 0; i < kids.length; i += 1) for (let j = i + 1; j < kids.length; j += 1) {
        const a = box(kids[i]);
        const b = box(kids[j]);
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 2 && h > 2) out.push(`overlap in .${host.className.split(' ')[0]}: ${kids[i].className} / ${kids[j].className}`);
      }
    }
    // Text must not be clipped by its own box.
    for (const el of document.querySelectorAll('.wb-name, .wb-go, .wb-key, .wb-no, .wb-mv, .wb-nb, .wb-val, h1, h2')) {
      const clipped = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline';
      if (clipped) out.push(`clipped text "${el.textContent.trim().slice(0, 20)}"`);
    }
    for (const el of document.querySelectorAll('a.wb-go, button, summary, .wb-nav a, .wb-brand, .wb-sum-top a')) {
      const r = box(el);
      const small = r.width && (r.height < 43.5 || r.width < 43.5);
      if (small) out.push(`touch target ${Math.round(r.width)}x${Math.round(r.height)} "${el.textContent.trim().slice(0, 16)}"`);
    }
    for (const el of document.querySelectorAll('.wb-nb')) {
      if (el.getClientRects().length > 1) out.push(`number split from unit "${el.textContent}"`);
    }
    const fold = window.innerHeight;
    const seen = (sel) => [...document.querySelectorAll(sel)].some((e) => { const r = box(e); return r.height && r.top < fold; });
    if (!seen('.wb-state time') && !seen('.wb-state')) out.push('update time not in first screen');
    if (document.querySelector('.wb-sum-top') && !seen('.wb-sum-top li:nth-child(3) a')) out.push('top three not in first screen');
    if (document.querySelector('.wb-no--1') && !seen('.wb-no--1')) out.push('first rank row not in first screen');
    return out;
  });
  found.forEach((f) => flag(`w${width}`, f));
  if (shots) {
    await page.screenshot({ path: join(shots, `home-${width}.png`) });
    if (width === 390 || width === 1440) await page.screenshot({ path: join(shots, `home-${width}-full.png`), fullPage: true });
  }
  // Bar key switch: every key by keyboard, rows re-ordered and relabelled, the first key restores rank order.
  if ((width === 390 || width === 1440) && await page.locator('[data-keys]').count()) {
    const total = await page.locator('.wb-row').count();
    const firstVal = () => page.locator('.wb-row [data-val]').first().innerText();
    const before = await firstVal();
    for (const key of ['seek', 'buzz', 'web', 'app', 'total']) {
      await page.locator(`.wb-key[data-key="${key}"]`).focus();
      await page.keyboard.press('Enter');
      const pressed = await page.locator(`.wb-key[data-key="${key}"]`).getAttribute('aria-pressed');
      if (pressed !== 'true') flag(`w${width}`, `key ${key} not pressed by keyboard`);
      if (key === 'buzz' && !(await firstVal()).includes('건')) flag(`w${width}`, 'bar label did not follow the key');
      if (key === 'buzz' && shots) await page.screenshot({ path: join(shots, `home-${width}-buzz.png`) });
      const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
      if (wide) flag(`w${width}`, `horizontal scroll with key ${key}`);
    }
    if (await firstVal() !== before) flag(`w${width}`, 'first key does not restore the score label');
    if (await page.locator('.wb-row:visible').count() !== total) flag(`w${width}`, 'a row went missing after switching keys');
    const order = await page.locator('.wb-row').evaluateAll((els) => els.map((e) => Number(e.dataset.rank)));
    if (order.some((v, i) => i && v < order[i - 1])) flag(`w${width}`, 'first key does not restore rank order');
  }
  await ctx.close();
}

// The terms page: no sideways scroll, footer link reachable.
for (const width of [320, 1440]) {
  const { ctx, page } = await open(width);
  await page.goto(`${base}terms/`, { waitUntil: 'load' });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  if (wide) flag(`terms w${width}`, 'horizontal scroll');
  if (!(await page.locator('h1').innerText()).includes('이용약관')) flag(`terms w${width}`, 'heading missing');
  if (shots) await page.screenshot({ path: join(shots, `terms-${width}.png`), fullPage: true });
  await ctx.close();
}
{
  const { ctx, page } = await open(390);
  await page.goto(base, { waitUntil: 'load' });
  await page.locator('.wb-foot-links a').click();
  if (!page.url().endsWith('/terms/')) flag('footer', 'terms link does not open the terms page');
  await ctx.close();
}

// Without scripts the ranking, perks, links and basis still read as plain HTML.
{
  const { ctx, page } = await open(390, { javaScriptEnabled: false });
  await page.goto(base, { waitUntil: 'load' });
  const text = await page.locator('body').innerText();
  const board = load('journal/board.json', null);
  const sites = load('roster/sites.json').filter((s) => shownIds(load('roster/sites.json'), board).includes(s.id));
  for (const s of sites) if (!text.includes(s.name)) flag('no-script', 'a listed name is missing');
  if (board && !/1위/.test(text)) flag('no-script', 'ranks missing');
  if (!text.includes('순위 기준') || !text.includes('가입')) flag('no-script', 'basis or perks missing');
  if (await page.locator('.wb-row a.wb-go').count() < sites.length) flag('no-script', 'go links missing');
  if (await page.locator('[data-keys]').isVisible()) flag('no-script', 'script-only controls are visible');
  await ctx.close();
}

// Redirect pages: record where each one lands; outside requests are stopped at the door.
const landed = {};
{
  const all = load('roster/sites.json');
  const sites = all.filter((s) => shownIds(all, load('journal/board.json', null)).includes(s.id));
  for (const s of sites) {
    const { ctx, page } = await open(390);
    let dest = null;
    await page.route((u) => !u.href.startsWith(base), (route) => { dest ??= route.request().url(); route.abort(); });
    page.removeAllListeners('requestfailed');
    await page.goto(`${base}go/${s.id}/`, { waitUntil: 'commit' }).catch(() => {});
    await page.waitForTimeout(400);
    landed[s.id] = dest;
    const want = s.link || s.url;
    if (dest !== want) flag(`go/${s.id}`, 'lands somewhere other than the stored address');
    await ctx.close();
  }
  const { ctx, page } = await open(390);
  page.removeAllListeners('console');
  const res = await page.goto(`${base}nope/deeper/`, { waitUntil: 'load' });
  if (res.status() !== 404) flag('404', 'missing page does not answer 404');
  if (!(await page.locator('a.wb-btn').count())) flag('404', 'home link missing');
  if (shots) await page.screenshot({ path: join(shots, 'lost-390.png') });
  await ctx.close();
}

await browser.close();
server.close();
console.log(JSON.stringify({ widths: WIDTHS, landed: Object.keys(landed).length, problems }, null, 1));
process.exit(problems.length ? 1 : 0);
