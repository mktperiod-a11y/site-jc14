// Collects public signals per site: web rank list, app store page, community search.
// A failed read keeps the previous value and is recorded as carried, never as fresh.
import { load, save, now, kstDay, addDays, sleep } from './lib.mjs';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const GAP = 1200;
const BUZZ_DAYS = 90;
const STALE_DAYS = 5;
const BUZZ_PAGES = Number(process.env.BUZZ_PAGES || 6);
const KEEP_DAYS = 150;
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');

async function grab(url, kind = 'text') {
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9' }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`http ${res.status}`);
  return kind === 'json' ? res.json() : res.text();
}

async function retry(fn, tries = 2) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try { return await fn(); } catch (e) { last = e; await sleep(GAP * 2); }
  }
  throw last;
}

// Web rank list: returns the dated ranks the list itself publishes (about 30 days).
async function readWeb(site) {
  const best = new Map();
  for (const domain of [site.domain, ...(site.pastDomains || [])]) {
    const body = await retry(() => grab(`https://tranco-list.eu/api/ranks/domain/${domain}`, 'json'));
    for (const r of body.ranks || []) {
      if (!best.has(r.date) || r.rank < best.get(r.date)) best.set(r.date, r.rank);
    }
    await sleep(GAP);
  }
  const dated = [...best].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  // Not on the list at all, or dropped off it more than a week ago: treated as not listed.
  if (!dated.length || dated[0][0] < addDays(kstDay(), -STALE_DAYS)) return { status: 'absent', value: null, dated };
  return { status: 'ok', value: dated[0][1], listDay: dated[0][0], dated };
}

// App store page (KR): install bracket lower bound; rating is kept for reference only.
async function readApp(site) {
  if (!site.play) return { status: 'absent', value: null };
  const html = await retry(() => grab(`https://play.google.com/store/apps/details?id=${site.play}&hl=ko&gl=KR`));
  const m = html.match(/"([\d,]+)\+",(\d+),(\d+),"/);
  if (!m) throw new Error('install bracket not found');
  const rating = html.match(/별표 5개 만점에 ([\d.]+)개/);
  return { status: 'ok', value: Number(m[2]), bracket: `${m[1]}+`, rating: rating ? Number(rating[1]) : null };
}

// Community search. The engine splits some names into words, so only posts whose title or
// excerpt holds the exact name are counted. Two passes (newest, relevance) are merged by post link.
function exactPosts(html, name) {
  const found = [];
  const head = '<li>\\s*<a href="([^"]+)"[^>]*class="tit_txt">([\\s\\S]*?)<\\/a>\\s*<p class="link_dsc_txt">([\\s\\S]*?)<\\/p>';
  const block = new RegExp(`${head}[\\s\\S]*?class="date_time">(\\d{4})\\.(\\d{2})\\.(\\d{2})`, 'g');
  let last = null;
  let count = 0;
  for (const m of html.matchAll(block)) {
    const text = `${m[2]} ${m[3]}`.replace(/<[^>]+>/g, '');
    last = `${m[4]}-${m[5]}-${m[6]}`;
    count += 1;
    if (text.includes(name)) found.push({ link: m[1], day: last });
  }
  return { found, last, count };
}

async function readBuzz(site, today) {
  const cutoff = addDays(today, -(BUZZ_DAYS - 1));
  const seen = new Map();
  let capped = false;
  for (const sort of ['', 'sort/accuracy/']) {
    for (let page = 1; page <= BUZZ_PAGES; page += 1) {
      const html = await retry(() => grab(`https://search.dcinside.com/post/p/${page}/${sort}q/${encodeURIComponent(site.name)}`));
      if (!html.includes('integrate_cont')) throw new Error('unexpected search page');
      const { found, last, count } = exactPosts(html, site.name);
      for (const post of found) if (post.day >= cutoff && post.day <= today) seen.set(post.link, post.day);
      await sleep(GAP);
      if (count < 25) break;
      if (!sort && last < cutoff) break;
      if (page === BUZZ_PAGES && found.some((post) => post.day >= cutoff)) capped = true;
    }
  }
  const perDay = {};
  for (const day of seen.values()) perDay[day] = (perDay[day] || 0) + 1;
  return { status: 'ok', value: seen.size, capped, perDay };
}

// Search interest: names are compared in groups of five, each group carrying the same anchor name so that
// every site is expressed relative to it. Reads use the public trends pages; a refusal is recorded as a failure.
const SEEK_DAYS = 30;
async function readSeek(list) {
  const jar = new Map();
  const keep = (res) => {
    for (const c of res.headers.getSetCookie?.() || []) {
      const pair = c.split(';')[0];
      jar.set(pair.slice(0, pair.indexOf('=')).trim(), pair.slice(pair.indexOf('=') + 1));
    }
  };
  const ask = async (url) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const headers = { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9', cookie };
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(25000) });
    keep(res);
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = await res.text();
    return JSON.parse(text.slice(text.indexOf('{')));
  };
  const host = 'https://trends.google.com/trends';
  await fetch(`${host}/?geo=KR`, { headers: { 'user-agent': UA } }).then(keep).catch(() => {});
  const [anchor, ...rest] = list;
  const out = {};
  for (let i = 0; i < rest.length; i += 4) {
    const group = [anchor, ...rest.slice(i, i + 4)];
    try {
      const items = group.map((s) => ({ keyword: s.name, geo: 'KR', time: 'today 3-m' }));
      const wanted = encodeURIComponent(JSON.stringify({ comparisonItem: items, category: 0, property: '' }));
      const first = await ask(`${host}/api/explore?hl=ko&tz=-540&req=${wanted}`);
      const widget = first.widgets.find((w) => w.id === 'TIMESERIES');
      await sleep(GAP);
      const query = `req=${encodeURIComponent(JSON.stringify(widget.request))}&token=${widget.token}`;
      const points = (await ask(`${host}/api/widgetdata/multiline?hl=ko&tz=-540&${query}`)).default.timelineData.slice(-SEEK_DAYS);
      const mean = group.map((_, k) => points.reduce((sum, p) => sum + p.value[k], 0) / points.length);
      if (!(mean[0] > 0)) throw new Error('anchor reads zero');
      group.forEach((s, k) => { out[s.id] = { status: 'ok', value: Math.round((mean[k] / mean[0]) * 1000) / 10 }; });
    } catch (err) {
      for (const s of group) out[s.id] ??= { status: 'failed', error: String(err.message).slice(0, 80) };
    }
    await sleep(GAP * 2);
  }
  return out;
}

const today = kstDay();
const stamp = now().toISOString();
const roster = load('roster/sites.json');
const sites = roster.filter((s) => !only || only.includes(s.id));
const raw = load('journal/raw.json', { sites: {} });
const series = load('journal/series.json', { days: {} });
const runs = load('journal/runs.json', []);
const tally = { ok: 0, absent: 0, carried: 0, missing: 0 };
const perSite = {};
let changed = false;

const seek = await readSeek(roster).catch(() => ({}));
const readers = {
  web: readWeb,
  app: readApp,
  buzz: (s) => readBuzz(s, today),
  seek: async (s) => seek[s.id] || { status: 'failed', error: 'no reading' },
};
for (const site of sites) {
  const before = raw.sites[site.id] || {};
  const entry = {};
  for (const [key, reader] of Object.entries(readers)) {
    let got;
    try { got = await reader(site); } catch (err) { got = { status: 'failed', error: String(err.message).slice(0, 80) }; }
    const prev = before[key];
    if (got.status === 'failed') {
      const kept = prev && prev.value != null;
      entry[key] = kept ? { ...prev, status: 'carried', failedOn: today } : { status: 'failed', value: null, failedOn: today };
      tally[kept ? 'carried' : 'missing'] += 1;
    } else {
      const { dated, perDay, ...rest } = got;
      entry[key] = { ...rest, observedOn: today };
      tally[got.status] += 1;
      if (!prev || prev.value !== got.value || prev.status !== got.status) changed = true;
      // The rank list publishes its own dated history; store those days as published.
      for (const [day, rank] of dated || []) {
        series.days[day] ??= {};
        (series.days[day][site.id] ??= {}).web = rank;
      }
      if (process.env.BUZZ_TRACE && perDay) entry[key].perDay = perDay;
    }
  }
  raw.sites[site.id] = entry;
  series.days[today] ??= {};
  const slot = (series.days[today][site.id] ??= {});
  if (entry.app.status === 'ok') slot.app = entry.app.value;
  if (entry.buzz.status === 'ok') slot.buzz = entry.buzz.value;
  if (entry.seek.status === 'ok') slot.seek = entry.seek.value;
  perSite[site.id] = Object.fromEntries(Object.entries(entry).map(([k, v]) => [k, v.status]));
  console.log(site.id, JSON.stringify(perSite[site.id]));
}

const floor = addDays(today, -KEEP_DAYS);
for (const day of Object.keys(series.days)) if (day < floor) delete series.days[day];
series.days = Object.fromEntries(Object.entries(series.days).sort());
raw.checkedAt = stamp;
if (changed || !raw.changedAt) raw.changedAt = stamp;
const result = tally.missing + tally.carried ? 'partial' : 'ok';
runs.push({ step: 'gather', at: stamp, day: today, result, changed, tally, sites: perSite });
save('journal/raw.json', raw);
save('journal/series.json', series);
save('journal/runs.json', runs.slice(-240));
console.log('tally', JSON.stringify(tally), 'changed', changed);
const total = Object.values(tally).reduce((a, b) => a + b, 0);
if (tally.ok + tally.absent === 0 && total > 0) process.exit(2);
