// Gatekeeper. `--data` validates stored data, `--out` validates the built site. Any finding exits non-zero.
// Findings name the place and the count, never the offending value.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { load, at, shownIds, EXIT, SURVEYED } from './lib.mjs';

const finds = [];
const bad = (where, what) => finds.push(`${where}: ${what}`);
const barred = load('roster/barred.json');
const sites = load('roster/sites.json');
const needles = [...barred.names, ...barred.ids, ...barred.domains].map((n) => n.toLowerCase());
const hits = (text) => needles.reduce((n, needle) => n + (text.toLowerCase().split(needle).length - 1), 0);
const walk = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
}) : []);
const isText = (p) => /\.(html|css|js|mjs|json|xml|txt|svg|md|yml)$/.test(p);

function checkSurvey() {
  const survey = load('roster/survey.json', null);
  if (!survey) return;
  const known = new Set(sites.map((x) => x.id));
  const filled = (survey.rows || []).some((r) => Object.keys(SURVEYED).some((k) => typeof r[k] === 'number'));
  if (filled && !/^\d{4}-\d{2}-\d{2}$/.test(survey.surveyedOn || '')) bad('roster/survey', 'counts without a survey date');
  if (filled && !survey.method) bad('roster/survey', 'counts without a stated method');
  for (const r of survey.rows || []) {
    if (!known.has(r.site)) bad('roster/survey', 'row for a site that is not listed');
    for (const k of Object.keys(SURVEYED)) {
      if (r[k] != null && !(Number.isInteger(r[k]) && r[k] >= 0)) bad('roster/survey', `count is not a whole number (${r.site}.${k})`);
    }
  }
}

function checkData() {
  checkSurvey();
  const ids = new Set();
  for (const s of sites) {
    if (!/^[a-z0-9]+$/.test(s.id)) bad('roster/sites', 'id is not lowercase alphanumeric');
    if (ids.has(s.id)) bad('roster/sites', 'duplicate id');
    ids.add(s.id);
    if (!/^https:\/\//.test(s.url)) bad('roster/sites', `official address is not https (${s.id})`);
    if (s.link && !/^https:\/\//.test(s.link)) bad('roster/sites', `partner address is not https (${s.id})`);
    if (!s.name || !s.domain) bad('roster/sites', `name or domain missing (${s.id})`);
  }
  for (const p of load('roster/perks.json')) {
    if (!ids.has(p.site)) bad('roster/perks', 'entry for a site that is not listed');
    if (!['join', 'event'].includes(p.kind)) bad('roster/perks', `kind (${p.site})`);
    if (!['needs-check', 'verified', 'ended'].includes(p.status)) bad('roster/perks', `status (${p.site})`);
    if (p.status === 'verified' && !(p.sourceUrl && p.verifiedAt)) bad('roster/perks', `verified without source and date (${p.site})`);
    if (!p.text) bad('roster/perks', `empty text (${p.site})`);
  }
  const lock = load('roster/recipe.lock.json', { allowed: [] });
  if (!lock.allowed.length || lock.allowed.some((h) => !/^[0-9a-f]{64}$/.test(h))) bad('roster/recipe.lock', 'fingerprint list invalid');
  for (const file of [...walk(at('roster')), ...walk(at('journal')), ...walk(at('static')), ...walk(at('ui')), ...walk(at('checks'))]) {
    const rel = relative(at(), file);
    if (rel === join('roster', 'barred.json')) continue;
    if (hits(rel)) bad(rel, 'barred string in file name');
    if (isText(file)) {
      const n = hits(readFileSync(file, 'utf8'));
      if (n) bad(rel, `barred string x${n}`);
    }
  }
  const board = load('journal/board.json', null);
  if (board) {
    const ranks = board.rows.map((r) => r.rank);
    if (ranks.some((r, i) => r !== i + 1)) bad('journal/board', 'ranks are not 1..n in order');
    if (board.rows.some((r) => !ids.has(r.id))) bad('journal/board', 'row for a site that is not listed');
    if (new Set(board.rows.map((r) => r.id)).size !== board.rows.length) bad('journal/board', 'duplicate row');
    if (board.rows.some((r, i) => i && r.score > board.rows[i - 1].score)) bad('journal/board', 'scores do not descend');
    const allowed = new Set(['id', 'rank', 'prev', 'move', 'score', 'stars', 'flag']);
    if (board.rows.some((r) => Object.keys(r).some((k) => !allowed.has(k)))) bad('journal/board', 'unexpected field in a row');
    if (board.rows.length + board.pending.length !== sites.length) bad('journal/board', 'rows and pending do not cover the roster');
  }
  const raw = load('journal/raw.json', null);
  if (raw) {
    const ok = new Set(['ok', 'absent', 'carried', 'failed']);
    for (const [id, e] of Object.entries(raw.sites)) {
      for (const key of ['web', 'app', 'buzz', 'seek']) if (!ok.has(e[key]?.status)) bad('journal/raw', `status (${id}.${key})`);
    }
  }
}

function checkOut() {
  const out = at('out');
  if (!existsSync(join(out, 'index.html'))) { bad('out', 'index.html missing'); return; }
  const files = walk(out);
  const html = files.filter((f) => f.endsWith('.html'));
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-192.png', 'apple-touch-icon.png', 'robots.txt', '404.html', 'og.png']) {
    if (!existsSync(join(out, f))) bad('out', `${f} missing`);
  }
  if (files.some((f) => /\.(json|mjs|md|yml)$/.test(f))) bad('out', 'data or source file leaked into the build');
  const board = load('journal/board.json', null);
  const listed = shownIds(sites, board);
  const goDirs = existsSync(join(out, EXIT)) ? readdirSync(join(out, EXIT)).map((f) => f.replace(/\.html$/, '')) : [];
  for (const id of listed) if (!goDirs.includes(id)) bad('out/exit', `page missing (${id})`);
  for (const id of goDirs) if (!listed.includes(id)) bad('out/exit', 'page for a site that is not listed');
  const owner = (process.env.GITHUB_REPOSITORY || '').split('/')[0].toLowerCase();
  for (const file of files) {
    const rel = relative(at(), file);
    if (hits(rel)) bad(rel, 'barred string in file name');
    if (!isText(file)) continue;
    const text = readFileSync(file, 'utf8');
    const n = hits(text);
    if (n) bad(rel, `barred string x${n}`);
    if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text)) bad(rel, 'e-mail shaped string');
    if (/github\.io/i.test(text)) bad(rel, 'shared-host address');
    if (owner && text.toLowerCase().includes(owner)) bad(rel, 'account name');
    if (process.env.DEPLOY === '1' && text.includes('board.invalid')) bad(rel, 'address placeholder');
    for (const s of sites) {
      if (!s.link) continue;
      const code = [...new URL(s.link).searchParams.values()].filter((v) => v.length >= 4);
      if (text.includes(s.link) || code.some((c) => text.includes(c))) bad(rel, `partner address in plain text (${s.id})`);
    }
  }
  for (const file of html) {
    const rel = relative(at(), file);
    const text = readFileSync(file, 'utf8');
    for (const need of ['rel="icon" href="', 'favicon.svg', 'favicon-192.png', 'apple-touch-icon.png', 'sizes="48x48"']) {
      if (!text.includes(need)) bad(rel, 'favicon link missing');
    }
    if (/<!--/.test(text)) bad(rel, 'comment left in markup');
    if (/\sstyle="/.test(text)) bad(rel, 'inline style');
    if (/(?:src|href)="http:\/\//.test(text)) bad(rel, 'insecure address');
    const own = text.replace(/<link rel="(?:canonical|alternate)"[^>]*>/g, '');
    if (/<(?:script|img|link)\b[^>]*(?:src|href)="https?:\/\//.test(own)) {
      bad(rel, 'outside resource');
    }
    if (/<form\b|<iframe\b|<object\b/.test(text)) bad(rel, 'form or embed');
  }
  for (const id of goDirs) {
    const site = sites.find((s) => s.id === id);
    if (!site) continue;
    const text = readFileSync(join(out, EXIT, `${id}.html`), 'utf8');
    const packed = text.match(/data-next="([^"]+)"/)?.[1] || '';
    const target = Buffer.from(packed.split('').reverse().join(''), 'base64').toString('utf8');
    if (target !== (site.link || site.url)) bad(`out/exit/${id}`, 'packed address differs from stored address');
    if (!/name="robots" content="noindex, nofollow"/.test(text)) bad(`out/exit/${id}`, 'robots meta missing');
    if (!/name="referrer" content="origin"/.test(text)) bad(`out/exit/${id}`, 'referrer meta missing');
  }
  const home = readFileSync(join(out, 'index.html'), 'utf8');
  const title = home.match(/<title>([^<]*)<\/title>/)?.[1] || '';
  const desc = home.match(/<meta name="description" content="([^"]*)"/)?.[1] || '';
  if (title.length < 30 || title.length > 60) bad('out/index', `title length ${title.length}`);
  if (desc.length < 80 || desc.length > 150) bad('out/index', `description length ${desc.length}`);
  if (!/<h1[^>]*>[^<]*\d{4}년 \d{1,2}월 웹하드 순위/.test(home)) bad('out/index', 'h1 lacks month and keyword');
  if (!readFileSync(join(out, 'robots.txt'), 'utf8').includes(`${EXIT}/\n`)) bad('out/robots', 'exit path not blocked');
  const map = join(out, 'sitemap.xml');
  if (existsSync(map) && readFileSync(map, 'utf8').includes(`/${EXIT}/`)) bad('out/sitemap', 'go page listed');
  const anyLink = sites.some((s) => s.link && listed.includes(s.id));
  if (anyLink !== home.includes('제휴 링크이며')) bad('out/index', 'partner notice does not match partner links');
  const adRows = board ? board.rows.filter((r) => r.flag === 'ad' && listed.includes(r.id)).length : 0;
  if ((adRows > 0) !== home.includes('참고 순위입니다')) bad('out/index', 'operating notice does not match flagged rows');
  if (home.split('class="wb-ad"').length - 1 !== adRows * 2) bad('out/index', 'ad label count differs from flagged rows');
}

const mode = process.argv.slice(2);
if (!mode.length || mode.includes('--data')) checkData();
if (mode.includes('--out')) checkOut();
if (finds.length) {
  console.error(`audit: ${finds.length} finding(s)`);
  for (const f of finds) console.error(` - ${f}`);
  process.exit(1);
}
console.log(`audit: clean (${mode.join(' ') || '--data'})`);
