// End-to-end flow in a throwaway home: score twice, render, audit. All sites here are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stable, sha256 } from '../tools/lib.mjs';

const repo = resolve(import.meta.dirname, '..');
const recipe = {
  metrics: [{ key: 'web', weight: 40, via: 'log' }, { key: 'rise', weight: 20, via: 'pct' }, { key: 'app', weight: 20, via: 'log' },
    { key: 'buzz', weight: 20, via: 'z' }],
  keep: 0.6, weeks: 2, tie: 'name', scale: 100, stars: { floor: 3.6 }, margin: 0.3, lift: [{ id: 'echo', from: 1, to: 2 }],
};
const names = { alpha: '알파디스크', bravo: '브라보파일', charlie: '찰리박스', delta: '델타하드', echo: '에코드라이브', foxtrot: '폭스파일' };
const day0 = '2026-03-10';

function makeHome({ extraSite } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'board-'));
  for (const d of ['roster', 'journal', 'static/brand']) mkdirSync(join(home, d), { recursive: true });
  for (const d of ['ui', 'LICENSE']) symlinkSync(join(repo, d), join(home, d));
  symlinkSync(join(repo, 'static/og.png'), join(home, 'static/og.png'));
  const put = (rel, v) => writeFileSync(join(home, rel), JSON.stringify(v));
  const sites = Object.entries(names).map(([id, name], i) => ({
    id, name, url: `https://www.${id}.example/`, domain: `${id}.example`, pastDomains: [], play: i === 5 ? null : `app.${id}`,
    link: id === 'bravo' ? 'https://www.bravo.example/join?ref=PARTNERCODE77' : null,
  }));
  if (extraSite) sites.push(extraSite);
  put('roster/sites.json', sites);
  put('roster/barred.json', { names: ['금지업체'], ids: ['blockedone'], domains: ['blockedone.example'] });
  put('roster/survey.json', { rows: [] });
  put('roster/recipe.lock.json', { allowed: [sha256(stable(recipe))] });
  put('roster/perks.json', [
    { site: 'alpha', kind: 'join', text: '가입 100,000 BP', status: 'needs-check', expiresAt: null },
    { site: 'alpha', kind: 'event', text: '끝난 행사 문구', status: 'ended', expiresAt: null },
    { site: 'bravo', kind: 'event', text: '어제 끝난 문구', status: 'needs-check', expiresAt: '2026-03-09' },
    { site: 'bravo', kind: 'event', text: '오늘까지인 문구', status: 'needs-check', expiresAt: day0 },
  ]);
  const days = {};
  const raw = { changedAt: `${day0}T00:00:00.000Z`, sites: {} };
  for (let back = 20; back >= -3; back -= 1) {
    const day = new Date(Date.parse(`${day0}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10);
    days[day] = {};
    Object.keys(names).forEach((id, i) => {
      days[day][id] = { web: 1000 * (i + 1) + (i % 2 ? back * 40 : -back * 15), buzz: (i * 7 + (20 - back)) % 13, seek: 100 / (i + 1) };
      if (i !== 5) days[day][id].app = 10 ** (5 - (i % 3));
    });
  }
  Object.keys(names).forEach((id, i) => {
    raw.sites[id] = { web: { status: 'ok', value: 1 }, app: { status: i === 5 ? 'absent' : 'ok', value: i === 5 ? null : 1 },
      buzz: { status: 'ok', value: days[day0][id].buzz }, seek: { status: 'ok', value: days[day0][id].seek } };
  });
  put('journal/raw.json', raw);
  put('journal/series.json', { days });
  return home;
}
function run(home, script, args = [], env = {}) {
  return spawnSync(process.execPath, [join(repo, 'tools', script), ...args], {
    env: {
      ...process.env, BOARD_HOME: home, BOARD_NOW: `${day0}T01:00:00Z`, LINEUP_RECIPE: JSON.stringify(recipe),
      SITE_ORIGIN: '', DEPLOY: '', GITHUB_REPOSITORY: '', ...env,
    },
    encoding: 'utf8',
  });
}
const read = (home, rel) => readFileSync(join(home, rel), 'utf8');

test('scoring the same cycle twice changes nothing; the next cycle compares against the previous one', () => {
  const home = makeHome();
  assert.equal(run(home, 'score.mjs').status, 0);
  const first = read(home, 'journal/board.json');
  const again = run(home, 'score.mjs');
  assert.equal(again.status, 0);
  assert.equal(read(home, 'journal/board.json'), first);
  assert.equal(JSON.parse(read(home, 'journal/runs.json')).at(-1).result, 'unchanged');
  // A forced rerun later the same day starts from the pre-cycle state and lands on the same rows.
  const later = run(home, 'score.mjs', [], { BOARD_NOW: `${day0}T09:00:00Z` });
  assert.equal(later.status, 0);
  assert.deepEqual(JSON.parse(read(home, 'journal/board.json')).rows, JSON.parse(first).rows);
  assert.equal(run(home, 'score.mjs', [], { BOARD_NOW: '2026-03-11T01:00:00Z' }).status, 0);
  const next = JSON.parse(read(home, 'journal/board.json'));
  assert.equal(next.cycle, '2026-03-11');
  assert.ok(next.rows.every((r) => typeof r.move === 'number'));
  assert.equal(JSON.parse(read(home, 'journal/trail.json')).length, 2);
  assert.equal(JSON.parse(read(home, 'journal/baseline.json')).cycle, day0);
  assert.equal(run(home, 'audit.mjs', ['--data']).status, 0);
});

test('a missing or altered recipe blocks scoring and is recorded as blocked', () => {
  const home = makeHome();
  assert.equal(run(home, 'score.mjs', [], { LINEUP_RECIPE: '' }).status, 3);
  assert.equal(run(home, 'score.mjs', [], { LINEUP_RECIPE: JSON.stringify({ ...recipe, weeks: 3 }) }).status, 3);
  assert.equal(existsSync(join(home, 'journal/board.json')), false);
  assert.equal(JSON.parse(read(home, 'journal/runs.json')).at(-1).result, 'blocked');
});

test('a barred entry in the roster stops scoring, rendering and the audit', () => {
  const extra = { id: 'blockedone', name: '금지업체', url: 'https://blockedone.example/', domain: 'blockedone.example', link: null };
  const home = makeHome({ extraSite: extra });
  assert.notEqual(run(home, 'score.mjs').status, 0);
  assert.notEqual(run(home, 'render.mjs').status, 0);
  assert.notEqual(run(home, 'audit.mjs', ['--data']).status, 0);
});

test('the built site passes the audit and shows labels, notices and perks truthfully', () => {
  const home = makeHome();
  assert.equal(run(home, 'score.mjs').status, 0);
  const built = run(home, 'render.mjs');
  assert.equal(built.status, 0, built.stderr);
  const audit = run(home, 'audit.mjs', ['--data', '--out']);
  assert.equal(audit.status, 0, audit.stderr);
  const html = read(home, 'out/index.html');
  const board = JSON.parse(read(home, 'journal/board.json'));
  const flagged = board.rows.filter((r) => r.flag === 'ad');
  assert.equal(flagged.length, 1);
  assert.equal(html.split('class="wb-ad"').length - 1, 2);
  assert.ok(html.includes('참고 순위입니다') && html.includes('제휴 링크이며'));
  assert.ok(html.includes('<span class="wb-nb">100,000 BP</span>'));
  assert.ok(!html.includes('끝난 행사 문구') && !html.includes('어제 끝난 문구'));
  assert.ok(html.includes('오늘까지인 문구'));
  assert.ok(!html.includes('PARTNERCODE77') && !html.includes('bravo.example/join'));
  assert.match(html, /href="\.\/visit\/bravo\.html" rel="sponsored nofollow noopener"/);
  assert.equal((html.match(/rel="sponsored/g) || []).length, 2);
  assert.deepEqual(readdirSync(join(home, 'out/visit')).sort(), Object.keys(names).map((n) => `${n}.html`).sort());
  const hop = read(home, 'out/visit/bravo.html');
  assert.ok(!hop.includes('PARTNERCODE77'));
  assert.ok(hop.includes('url=https://www.bravo.example/"'));
  for (const f of ['favicon.ico', 'favicon.svg', 'favicon-192.png', 'apple-touch-icon.png']) assert.ok(existsSync(join(home, 'out', f)));
  const ico = readFileSync(join(home, 'out/favicon.ico'));
  assert.equal(ico.readUInt16LE(4), 3);
  assert.ok(!existsSync(join(home, 'out/sitemap.xml')), 'no sitemap on a shared host');
  const robots = read(home, 'out/robots.txt');
  const [train, find] = robots.split('\n\n');
  assert.ok(train.includes('User-agent: GPTBot') && train.endsWith('Disallow: /'));
  assert.ok(!train.includes('OAI-SearchBot') && find.includes('User-agent: OAI-SearchBot') && find.includes('Allow: /'));
  assert.match(robots, /User-agent: \*\nAllow: \//);
  assert.ok(read(home, 'out/terms/index.html').includes('무단 복제 금지'));
  assert.ok(html.includes('href="./terms/"') && html.includes('무단 복제 금지'));
});

test('a deploy build refuses the placeholder and writes https addresses for an own domain', () => {
  const home = makeHome();
  assert.equal(run(home, 'score.mjs').status, 0);
  assert.notEqual(run(home, 'render.mjs', [], { DEPLOY: '1' }).status, 0);
  const built = run(home, 'render.mjs', [], { DEPLOY: '1', SITE_ORIGIN: 'http://rank.example' });
  assert.equal(built.status, 0, built.stderr);
  const html = read(home, 'out/index.html');
  assert.match(html, /<link rel="canonical" href="https:\/\/rank\.example\/">/);
  assert.ok(read(home, 'out/sitemap.xml').includes('<loc>https://rank.example/</loc>'));
  assert.ok(read(home, 'out/robots.txt').includes('Sitemap: https://rank.example/sitemap.xml'));
  assert.ok(existsSync(join(home, 'out/rss.xml')));
  assert.equal(run(home, 'audit.mjs', ['--out'], { DEPLOY: '1' }).status, 0);
  const lastmod = read(home, 'out/sitemap.xml').match(/<lastmod>([^<]+)/)[1];
  assert.equal(lastmod, JSON.parse(read(home, 'journal/board.json')).changedAt.slice(0, 10));
});

test('before the first scoring the page says so and lists candidates without ranks', () => {
  const home = makeHome();
  assert.equal(run(home, 'render.mjs').status, 0);
  const html = read(home, 'out/index.html');
  assert.ok(html.includes('첫 순위 계산 준비 중'));
  assert.ok(!/<b>1<\/b>위/.test(html));
  assert.equal(run(home, 'audit.mjs', ['--out']).status, 0);
});
