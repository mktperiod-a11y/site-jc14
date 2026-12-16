// Engine rules, checked with made-up sites and seeded pseudo-random recipes. No live data is read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRecipe, rank } from '../tools/engine.mjs';

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const KEYS = ['web', 'rise', 'app', 'buzz', 'seek'];
function recipeFrom(rnd, n) {
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const others = KEYS.filter((k) => k !== 'rise').sort(() => rnd() - 0.5);
  const keys = ['rise', ...others.slice(0, 2 + Math.floor(rnd() * 3))];
  let w;
  do { w = keys.map(() => 15 + 5 * Math.floor(rnd() * 8)); } while (w.reduce((a, b) => a + b, 0) !== 100);
  const lift = [];
  const count = Math.floor(rnd() * 3);
  const taken = new Set();
  for (let i = 0; i < count; i += 1) {
    const id = `s${Math.floor(rnd() * n)}`;
    if (taken.has(id)) continue;
    taken.add(id);
    const from = 1 + i * 3 + Math.floor(rnd() * 2);
    lift.push({ id, from, to: from + 1 + Math.floor(rnd() * 2) });
  }
  return {
    metrics: keys.map((key, i) => ({ key, weight: w[i], via: pick(['log', 'pct', 'z']) })),
    keep: pick([1, 0.5, 0.6, 0.7, 0.8]), weeks: pick([2, 3, 4]), tie: pick(['prev', 'first', 'name']), scale: pick([100, 10, 1000]),
    stars: rnd() < 0.5 ? { floor: pick([3.4, 3.6, 3.8]) } : undefined, margin: pick([0.1, 0.3, 0.6]), lift,
  };
}
function inputsFrom(rnd, n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    name: `사이트${String(i).padStart(2, '0')}`,
    values: Object.fromEntries(KEYS.map((k) => {
      const roll = rnd();
      return [k, roll < 0.08 ? 'absent' : roll < 0.14 ? 'gap' : Math.round(rnd() * 600) / 100];
    })),
  }));
}
function invariants(recipe, out, n) {
  assert.deepEqual(out.rows.map((r) => r.rank), out.rows.map((_, i) => i + 1));
  assert.equal(out.rows.length + out.pending.length, n);
  for (let i = 1; i < out.rows.length; i += 1) assert.ok(out.rows[i].score <= out.rows[i - 1].score, 'scores descend');
  for (const span of recipe.lift || []) {
    const row = out.rows.find((r) => r.id === span.id);
    if (!row) continue;
    const low = Math.min(span.from, out.rows.length);
    assert.ok(row.rank >= low && row.rank <= Math.max(span.to, span.from), `span kept for ${span.id}`);
  }
  const allowed = new Set(['id', 'rank', 'prev', 'move', 'score', 'stars', 'flag']);
  for (const row of out.rows) {
    for (const key of Object.keys(row)) assert.ok(allowed.has(key), `no extra field (${key})`);
    if (row.flag) assert.ok((recipe.lift || []).some((s) => s.id === row.id), 'only span sites carry the label');
    if (row.stars != null) assert.ok(row.stars >= 3.4 && row.stars <= 5);
  }
}

test('100 seeded recipes keep every invariant across three chained cycles and a rerun', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const rnd = seeded(seed);
    const n = 6 + Math.floor(rnd() * 14);
    const recipe = checkRecipe(recipeFrom(rnd, n));
    let prior = null;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const inputs = inputsFrom(rnd, n);
      const out = rank(recipe, inputs, prior);
      invariants(recipe, out, n);
      assert.deepEqual(rank(recipe, inputs, prior), out, 'same input, same board');
      prior = out;
    }
  }
});

const base = (over = {}) => ({
  metrics: [{ key: 'web', weight: 40, via: 'log' }, { key: 'rise', weight: 20, via: 'log' }, { key: 'app', weight: 20, via: 'log' },
    { key: 'buzz', weight: 20, via: 'log' }],
  keep: 1, weeks: 2, tie: 'name', scale: 100, margin: 0.3, lift: [], ...over,
});
const site = (id, v) => ({ id, name: id, values: { web: v, rise: v, app: v, buzz: v } });
const five = () => [site('a', 5), site('b', 4), site('c', 3), site('d', 2), site('e', 1)];

test('recipes outside the allowed ranges are rejected', () => {
  assert.throws(() => checkRecipe(base({ metrics: base().metrics.map((m, i) => ({ ...m, weight: i ? 20 : 45 })) })), /sum/);
  assert.throws(() => checkRecipe(base({ metrics: [{ key: 'web', weight: 55, via: 'log' }, { key: 'rise', weight: 30, via: 'log' },
    { key: 'app', weight: 15, via: 'log' }] })), /weight/);
  const still = base().metrics.filter((m) => m.key !== 'rise').map((m, i) => ({ ...m, weight: i ? 30 : 40 }));
  assert.doesNotThrow(() => checkRecipe(base({ metrics: still })));
  assert.throws(() => checkRecipe(base({ keep: 0.3 })), /keep/);
  assert.throws(() => checkRecipe(base({ margin: 0.9 })), /margin/);
});

test('spans that cannot both hold are refused and the clashing ids are named', () => {
  const clash = base({ lift: [{ id: 'd', from: 1, to: 1 }, { id: 'e', from: 1, to: 1 }] });
  assert.throws(() => checkRecipe(clash), /collide: .*d.*e|collide: .*e.*d/);
});

test('two spans at once are both met, and only moved sites are labelled', () => {
  const recipe = checkRecipe(base({ lift: [{ id: 'e', from: 1, to: 2 }, { id: 'a', from: 1, to: 3 }, { id: 'd', from: 2, to: 3 }] }));
  const out = rank(recipe, five(), null);
  const pos = Object.fromEntries(out.rows.map((r) => [r.id, r]));
  assert.ok(pos.e.rank <= 2 && pos.d.rank >= 2 && pos.d.rank <= 3 && pos.a.rank <= 3);
  assert.equal(pos.e.flag, 'ad');
  assert.equal(pos.b.flag, undefined);
  invariants(recipe, out, 5);
});

test('a site already inside its span is left alone', () => {
  const out = rank(checkRecipe(base({ lift: [{ id: 'b', from: 1, to: 3 }] })), five(), null);
  assert.deepEqual(out.rows.map((r) => r.id), ['a', 'b', 'c', 'd', 'e']);
  assert.ok(out.rows.every((r) => !r.flag));
});

test('stored parts never carry the operating adjustment', () => {
  const plain = rank(checkRecipe(base()), five(), null);
  const lifted = rank(checkRecipe(base({ lift: [{ id: 'e', from: 1, to: 1 }] })), five(), null);
  assert.deepEqual(lifted.parts, plain.parts);
  assert.equal(JSON.stringify(lifted).includes('adjust'), false);
});

test('ties follow the fixed rule', () => {
  const tied = [site('b', 3), site('a', 3), site('c', 3)];
  assert.deepEqual(rank(checkRecipe(base({ tie: 'name' })), tied, null).rows.map((r) => r.id), ['a', 'b', 'c']);
  const prior = { rows: [{ id: 'c', rank: 1 }, { id: 'b', rank: 2 }, { id: 'a', rank: 3 }], parts: {} };
  assert.deepEqual(rank(checkRecipe(base({ tie: 'prev' })), tied, prior).rows.map((r) => r.id), ['c', 'b', 'a']);
});

test('absent scores zero, a failed read takes the median and is recorded, nothing is re-weighted', () => {
  const list = five();
  list[0].values.app = 'absent';
  list[1].values.buzz = 'gap';
  const out = rank(checkRecipe(base()), list, null);
  assert.equal(out.parts.a.app, 0);
  assert.deepEqual(out.filled, [{ id: 'b', metric: 'buzz' }]);
  assert.ok(out.parts.b.buzz > 0 && out.parts.b.buzz < 20);
  assert.equal(out.parts.a.web, 40);
});

test('a candidate with no values at all waits as pending; all-missing input ranks nobody', () => {
  const list = [...five(), { id: 'z', name: 'z', values: { web: 'gap', rise: 'gap', app: 'gap', buzz: 'gap' } }];
  const out = rank(checkRecipe(base()), list, null);
  assert.deepEqual(out.pending, ['z']);
  assert.equal(out.rows.length, 5);
  const none = rank(checkRecipe(base()), list.map((s) => ({ ...s, values: { web: 'gap', rise: 'gap', app: 'gap', buzz: 'gap' } })), null);
  assert.equal(none.rows.length, 0);
  assert.equal(none.pending.length, 6);
});

test('all reads failing still yields an ordered board from medians', () => {
  const list = five().map((s) => ({ ...s, values: { ...s.values, web: 'gap' } }));
  const out = rank(checkRecipe(base()), list, null);
  assert.equal(out.rows.length, 5);
  assert.equal(out.filled.length, 5);
});

test('a newcomer is marked new and moves are measured against the previous board', () => {
  const first = rank(checkRecipe(base()), five(), null);
  assert.ok(first.rows.every((r) => r.move === 'first'));
  const next = [...five().map((s) => (s.id === 'e' ? site('e', 9) : s)), site('f', 0.5)];
  const out = rank(checkRecipe(base()), next, first);
  const pos = Object.fromEntries(out.rows.map((r) => [r.id, r]));
  assert.equal(pos.e.rank, 1);
  assert.equal(pos.e.move, 4);
  assert.equal(pos.a.move, -1);
  assert.equal(pos.f.move, 'new');
});

test('smoothing caps the previous part at the new weight after a weight change', () => {
  const heavy = rank(checkRecipe(base({ keep: 0.5 })), five(), null);
  assert.equal(heavy.parts.a.web, 40);
  const lighter = base({ keep: 0.5 });
  lighter.metrics = base().metrics.map((m) => ({ ...m, weight: m.key === 'web' ? 20 : m.key === 'rise' ? 40 : 20 }));
  const out = rank(checkRecipe(lighter), five(), heavy);
  assert.ok(out.parts.a.web <= 20);
});

test('a site that left the roster leaves no stale rank behind', () => {
  const first = rank(checkRecipe(base()), five(), null);
  const kept = { rows: first.rows.filter((r) => r.id !== 'b'), parts: first.parts };
  const out = rank(checkRecipe(base()), five().filter((s) => s.id !== 'b'), kept);
  assert.deepEqual(out.rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.equal(out.rows.find((r) => r.id === 'c').move, 1);
});

test('a base lifts shown scores into the upper band without changing the order', () => {
  const plain = rank(checkRecipe(base({ scale: 10 })), five(), null).rows;
  const lifted = rank(checkRecipe(base({ scale: 10, base: 0.7 })), five(), null).rows;
  assert.deepEqual(lifted.map((r) => r.id), plain.map((r) => r.id));
  for (const r of lifted) assert.ok(r.score >= 7 && r.score <= 10);
  assert.throws(() => checkRecipe(base({ base: 0.95 })), /base/);
});

test('hand-surveyed counts move the order only once they are filled in', () => {
  const metrics = [{ key: 'web', weight: 50, via: 'log' }, { key: 'buzz', weight: 25, via: 'log' },
    { key: 'poll', weight: 25, via: 'pct' }];
  const recipe = checkRecipe(base({ metrics }));
  const empty = [site('a', 5), site('b', 4), site('c', 3)].map((s) => ({ ...s, values: { ...s.values, poll: 'gap' } }));
  assert.deepEqual(rank(recipe, empty, null).rows.map((r) => r.id), ['a', 'b', 'c']);
  const tied = ['a', 'b', 'c'].map((id, n) => ({ id, name: id, values: { web: 3, buzz: 3, poll: n } }));
  assert.deepEqual(rank(recipe, tied, null).rows.map((r) => r.id), ['c', 'b', 'a']);
});
