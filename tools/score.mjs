// Daily scoring step: reads stored observations, ranks every candidate, records the cycle.
// The recipe comes from the environment; only its fingerprint lives in the repository.
import { readFileSync } from 'node:fs';
import { load, save, now, kstDay, stable, sha256, surveyTotals } from './lib.mjs';
import { checkRecipe, rank, prepare } from './engine.mjs';

const stamp = now().toISOString();
const cycle = kstDay();
const runs = load('journal/runs.json', []);
const note = (result, extra = {}) => {
  runs.push({ step: 'score', at: stamp, day: cycle, result, ...extra });
  save('journal/runs.json', runs.slice(-240));
};
const stop = (code, result, message) => {
  note(result, { reason: message });
  console.error(`score: ${message}`);
  process.exit(code);
};

const fromFile = process.argv.find((a) => a.startsWith('--recipe='))?.slice(9);
const text = fromFile ? readFileSync(fromFile, 'utf8') : process.env.LINEUP_RECIPE;
if (!text || !text.trim()) stop(3, 'blocked', 'recipe not provided');
let recipe;
try { recipe = checkRecipe(JSON.parse(text)); } catch (err) { stop(3, 'blocked', `recipe rejected (${err.message})`); }
const mark = sha256(stable(recipe));
const lock = load('roster/recipe.lock.json', { allowed: [] });
if (!lock.allowed.includes(mark)) stop(3, 'blocked', 'recipe fingerprint does not match the lock file');

const sites = load('roster/sites.json');
const barred = load('roster/barred.json');
const hit = sites.filter((s) => barred.ids.includes(s.id) || barred.names.includes(s.name) || barred.domains.includes(s.domain));
if (hit.length) stop(4, 'failed', `barred entries present in roster: ${hit.length}`);
const ids = new Set(sites.map((s) => s.id));
const unknown = (recipe.lift || []).filter((s) => !ids.has(s.id) || s.to > sites.length);
if (unknown.length) stop(4, 'failed', `lift spans do not fit the roster: ${unknown.length}`);

const raw = load('journal/raw.json');
const series = load('journal/series.json').days;
const board = load('journal/board.json', null);
// A rerun inside the same cycle starts from the state before that cycle, so it lands on the same board.
let before = board && board.cycle === cycle ? load('journal/before.json', null) : board;
if (before) {
  // Sites that left the roster must not leave stale ranks behind.
  before = {
    rows: before.rows.filter((r) => ids.has(r.id)),
    parts: Object.fromEntries(Object.entries(before.parts).filter(([id]) => ids.has(id))),
  };
}
const statuses = Object.fromEntries(Object.entries(raw.sites).map(([id, e]) => [id, {
  web: e.web?.status, app: e.app?.status, buzz: e.buzz?.status, seek: e.seek?.status,
}]));
const result = rank(recipe, prepare(sites, series, cycle, recipe.weeks, statuses, surveyTotals(load('roster/survey.json', null))), before);
if (result.rows.length < sites.length) console.warn(`score: ${sites.length - result.rows.length} candidate(s) pending`);

const same = board && stable(board.rows.map((r) => [r.id, r.rank, r.score])) === stable(result.rows.map((r) => [r.id, r.rank, r.score]));
const next = {
  cycle,
  checkedAt: stamp,
  changedAt: same ? board.changedAt : stamp,
  observedAt: raw.changedAt || null,
  rows: result.rows,
  parts: result.parts,
  pending: result.pending,
  ...(recipe.base ? { floor: recipe.scale * recipe.base, top: recipe.scale } : {}),
  filled: result.filled,
};
const settled = (b) => stable({ ...b, checkedAt: 0 });
if (board && board.cycle === cycle && settled(board) === settled({ ...next, changedAt: board.changedAt })) {
  note('unchanged', { rows: result.rows.length });
  console.log('score: cycle already computed, nothing to change');
  process.exit(0);
}
if (!board || board.cycle !== cycle) save('journal/before.json', before);
save('journal/board.json', next);
const trail = load('journal/trail.json', []).filter((t) => t.day !== cycle);
trail.push({ day: cycle, rows: Object.fromEntries(result.rows.map((r) => [r.id, [r.rank, r.score]])) });
save('journal/trail.json', trail.slice(-120));
if (!load('journal/baseline.json', null)) save('journal/baseline.json', { ...next, parts: undefined, madeAt: stamp });
note(same ? 'checked' : 'ok', { rows: result.rows.length, pending: result.pending.length, filled: result.filled.length });
console.log(`score: ${result.rows.length} ranked, ${same ? 'no change' : 'changed'}`);
