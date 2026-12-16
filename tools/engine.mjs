// Pure ranking engine. No clock, no randomness: same inputs give the same board.
import { round } from './lib.mjs';

export const METRICS = ['web', 'rise', 'app', 'buzz', 'seek', 'poll'];
export const TRANSFORMS = ['log', 'pct', 'z'];

export function checkRecipe(r) {
  const fail = (m) => { throw new Error(`recipe: ${m}`); };
  if (!r || !Array.isArray(r.metrics)) fail('metrics missing');
  if (r.metrics.length < 3 || r.metrics.length > 5) fail('needs 3-5 metrics');
  const keys = r.metrics.map((m) => m.key);
  if (new Set(keys).size !== keys.length) fail('duplicate metric');
  let sum = 0;
  for (const m of r.metrics) {
    if (!METRICS.includes(m.key)) fail(`unknown metric ${m.key}`);
    if (!TRANSFORMS.includes(m.via)) fail(`unknown transform ${m.via}`);
    if (m.weight % 5 || m.weight < 15 || m.weight > 50) fail(`weight ${m.weight}`);
    sum += m.weight;
  }
  if (sum !== 100) fail(`weights sum ${sum}`);
  if (!(r.keep === 1 || (r.keep >= 0.5 && r.keep <= 0.8))) fail('keep');
  if (![2, 3, 4].includes(r.weeks)) fail('weeks');
  if (!['prev', 'first', 'name'].includes(r.tie)) fail('tie');
  if (![100, 10, 1000].includes(r.scale)) fail('scale');
  if (r.base != null && !(r.base >= 0 && r.base <= 0.8)) fail('base');
  if (r.stars && !(r.stars.floor >= 3.4 && r.stars.floor <= 3.8)) fail('stars floor');
  if (!(r.margin >= 0.1 && r.margin <= 0.6)) fail('margin');
  const spans = r.lift || [];
  for (const s of spans) if (!(s.from >= 1 && s.to >= s.from)) fail(`lift span ${s.id}`);
  // Spans that cannot all be honoured are rejected before anything is stored.
  const taken = new Set();
  for (const s of [...spans].sort((a, b) => a.to - b.to || a.from - b.from)) {
    let slot = s.from;
    while (taken.has(slot)) slot += 1;
    if (slot > s.to) fail(`lift spans collide: ${spans.filter((o) => o.from <= s.to && o.to >= s.from).map((o) => o.id).join(', ')}`);
    taken.add(slot);
  }
  return r;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
};

// Turns raw values into 0..1 per metric. Missing kinds: 'absent' scores 0, 'gap' takes the median.
function normalise(values, via) {
  const known = values.filter((v) => typeof v === 'number');
  if (!known.length) return values.map(() => 0);
  let out;
  if (via === 'pct') {
    out = (v) => (known.length === 1 ? 1 : known.filter((k) => k < v).length / (known.length - 1));
  } else if (via === 'z') {
    const mean = known.reduce((a, b) => a + b, 0) / known.length;
    const sd = Math.sqrt(known.reduce((a, b) => a + (b - mean) ** 2, 0) / known.length);
    out = (v) => (sd === 0 ? 0.5 : (Math.max(-2, Math.min(2, (v - mean) / sd)) + 2) / 4);
  } else {
    const lo = Math.min(...known);
    const hi = Math.max(...known);
    out = (v) => (hi === lo ? 0.5 : (v - lo) / (hi - lo));
  }
  const scored = values.map((v) => (typeof v === 'number' ? out(v) : null));
  const mid = median(scored.filter((v) => v !== null));
  return values.map((v, i) => (v === 'absent' ? 0 : v === 'gap' ? mid : scored[i]));
}

// inputs: [{ id, name, values: { web, rise, app, buzz, seek } }] where a value is a number, 'absent' or 'gap'.
// web is already "higher is better" (see prepare()). prior: previous board state or null.
export function rank(recipe, inputs, prior) {
  const ready = inputs.filter((s) => recipe.metrics.some((m) => typeof s.values[m.key] === 'number' || s.values[m.key] === 'absent'));
  const pending = inputs.filter((s) => !ready.includes(s)).map((s) => s.id);
  const parts = new Map(ready.map((s) => [s.id, {}]));
  const filled = [];
  for (const m of recipe.metrics) {
    const raw = ready.map((s) => s.values[m.key] ?? 'gap');
    const norm = normalise(raw, m.via);
    ready.forEach((s, i) => {
      if (raw[i] === 'gap') filled.push({ id: s.id, metric: m.key });
      const fresh = norm[i] * m.weight;
      const before = prior?.parts?.[s.id]?.[m.key];
      const base = typeof before === 'number' ? Math.min(before, m.weight) : fresh;
      parts.get(s.id)[m.key] = round(recipe.keep * fresh + (1 - recipe.keep) * base, 6);
    });
  }
  const prevRank = new Map((prior?.rows || []).map((r) => [r.id, r.rank]));
  const first = recipe.metrics[0].key;
  const rows = ready.map((s) => ({
    id: s.id,
    name: s.name,
    total: round(Object.values(parts.get(s.id)).reduce((a, b) => a + b, 0), 6),
  }));
  const tieBreak = (a, b) => {
    if (recipe.tie === 'prev') {
      const d = (prevRank.get(a.id) ?? 1e9) - (prevRank.get(b.id) ?? 1e9);
      if (d) return d;
    } else if (recipe.tie === 'first') {
      const d = parts.get(b.id)[first] - parts.get(a.id)[first];
      if (d) return d;
    }
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  };
  rows.sort((a, b) => b.total - a.total || tieBreak(a, b));

  // Operating spans: only a site outside its span is moved, and only as far as the span edge.
  const natural = new Map(rows.map((r, i) => [r.id, i + 1]));
  const shown = new Map(rows.map((r) => [r.id, r.total]));
  const spans = (recipe.lift || []).filter((s) => natural.has(s.id));
  const edge = (s, pos) => Math.min(Math.max(pos, s.from), Math.min(s.to, rows.length));
  for (let guard = 0; guard < rows.length * rows.length + 1; guard += 1) {
    const off = spans.map((s) => ({ s, at: rows.findIndex((r) => r.id === s.id) })).find((x) => edge(x.s, x.at + 1) !== x.at + 1);
    if (!off) break;
    const [row] = rows.splice(off.at, 1);
    rows.splice(edge(off.s, off.at + 1) - 1, 0, row);
  }
  for (const s of spans) {
    const pos = rows.findIndex((r) => r.id === s.id) + 1;
    if (pos !== edge(s, pos)) throw new Error(`lift span cannot be met: ${s.id}`);
  }
  const lifted = new Set(spans.filter((s) => rows.findIndex((r) => r.id === s.id) + 1 !== natural.get(s.id)).map((s) => s.id));
  // Displayed totals follow the final order: a moved row sits a fixed margin from its neighbour.
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!lifted.has(rows[i].id)) continue;
    const lo = i + 1 < rows.length ? shown.get(rows[i + 1].id) : 0;
    const hi = i > 0 ? shown.get(rows[i - 1].id) : Infinity;
    const own = shown.get(rows[i].id);
    if (own > lo && own < hi) continue;
    const roomy = hi - lo > 2 * recipe.margin;
    const next = own <= lo ? (roomy ? lo + recipe.margin : (lo + Math.min(hi, lo + 2 * recipe.margin)) / 2)
      : (roomy ? hi - recipe.margin : (lo + hi) / 2);
    shown.set(rows[i].id, round(next, 6));
  }
  // Where the gap was too small for a margin, the order itself is the constraint: totals are levelled.
  for (let i = 1; i < rows.length; i += 1) {
    const above = shown.get(rows[i - 1].id);
    if (shown.get(rows[i].id) > above) shown.set(rows[i].id, above);
  }

  const top = Math.max(...rows.map((r) => shown.get(r.id)), 1e-9);
  const out = rows.map((r, i) => {
    const before = prevRank.get(r.id);
    const total = shown.get(r.id);
    // An optional base lifts the shown number into the upper part of the scale; order and gaps keep their proportions.
    const seen = 100 * (recipe.base || 0) + (1 - (recipe.base || 0)) * total;
    const row = {
      id: r.id,
      rank: i + 1,
      prev: before ?? null,
      move: before == null ? (prior ? 'new' : 'first') : before - (i + 1),
      score: recipe.scale === 10 ? round(seen / 10, 2) : recipe.scale === 1000 ? Math.round(seen * 10) : round(seen, 1),
    };
    if (recipe.stars) row.stars = round(recipe.stars.floor + (5 - recipe.stars.floor) * (total / top), 1);
    if (lifted.has(r.id)) row.flag = 'ad';
    return row;
  });
  return { rows: out, parts: Object.fromEntries(parts), pending, filled };
}

// Builds engine inputs for one day from the stored observations.
// series: { day: { id: { web, app, buzz } } }, statuses: latest per-site status per metric.
export function prepare(sites, series, day, weeks, statuses = {}, polled = {}) {
  const pick = (id, key, from, back = 6) => {
    for (let i = 0; i <= back; i += 1) {
      const d = new Date(Date.parse(`${from}T00:00:00Z`) - i * 86400000).toISOString().slice(0, 10);
      const v = series[d]?.[id]?.[key];
      if (typeof v === 'number') return v;
    }
    return null;
  };
  const then = new Date(Date.parse(`${day}T00:00:00Z`) - weeks * 7 * 86400000).toISOString().slice(0, 10);
  return sites.map((s) => {
    const st = statuses[s.id] || {};
    const web = st.web === 'absent' ? null : pick(s.id, 'web', day);
    const old = pick(s.id, 'web', then);
    const app = pick(s.id, 'app', day, 30);
    const buzz = pick(s.id, 'buzz', day, 30);
    const seek = pick(s.id, 'seek', day, 30);
    const state = (key, v) => (v !== null ? v : st[key] === 'absent' ? 'absent' : 'gap');
    return {
      id: s.id,
      name: s.name,
      values: {
        // Rank lists count down, so the sign is flipped: larger is better everywhere.
        web: web !== null ? -Math.log10(web) : state('web', null),
        rise: web !== null && old !== null ? Math.log10(old / web) : web === null && st.web === 'absent' ? 'absent' : 'gap',
        app: app !== null ? Math.log10(app + 1) : state('app', null),
        buzz: buzz !== null ? Math.log10(buzz + 1) : state('buzz', null),
        seek: seek !== null ? Math.log10(seek + 1) : state('seek', null),
        // Hand-surveyed counts; until the owner fills them in, every site is a gap and the signal adds nothing.
        poll: typeof polled[s.id] === 'number' ? Math.log10(polled[s.id] + 1) : 'gap',
      },
    };
  });
}
