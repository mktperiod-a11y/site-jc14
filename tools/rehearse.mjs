// Dry run of the coming weeks in a throwaway copy: one scoring per day (plus same-day reruns),
// data audit, build and build audit every day. Observations are perturbed by a fixed hash, not by chance.
// Usage: node tools/rehearse.mjs --recipe=file [--days=84]
import { mkdtempSync, cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { at, sha256, kstDay, addDays } from './lib.mjs';

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const days = Number(arg('days', 84));
const recipe = readFileSync(arg('recipe'), 'utf8');
const home = mkdtempSync(join(tmpdir(), 'rehearse-'));
for (const d of ['roster', 'journal', 'static', 'ui', 'LICENSE']) if (existsSync(at(d))) cpSync(at(d), join(home, d), { recursive: true });
const tool = (name, args, now) => spawnSync(process.execPath, [join(import.meta.dirname, name), ...args], {
  env: { ...process.env, BOARD_HOME: home, BOARD_NOW: now, LINEUP_RECIPE: recipe, SITE_ORIGIN: 'https://rehearsal.example/', DEPLOY: '1' },
  encoding: 'utf8',
});
const wobble = (key, span) => (parseInt(sha256(key).slice(0, 8), 16) / 0xffffffff - 0.5) * 2 * span;
const jsonAt = (rel) => JSON.parse(readFileSync(join(home, rel), 'utf8'));
const start = kstDay();
const fails = [];
const stats = { changedDays: 0, stillDays: 0, reruns: 0, maxMove: 0 };
let lastRows = null;

for (let i = 1; i <= days; i += 1) {
  const day = addDays(start, i);
  const series = jsonAt('journal/series.json');
  const before = series.days[addDays(day, -1)] || {};
  series.days[day] = {};
  for (const [id, v] of Object.entries(before)) {
    const next = {};
    if (v.web != null) next.web = Math.max(1, Math.round(v.web * (1 + wobble(`${id}|web|${day}`, 0.03))));
    if (v.app != null) next.app = v.app;
    if (v.buzz != null) next.buzz = Math.max(0, Math.round(v.buzz + wobble(`${id}|buzz|${day}`, 2)));
    if (v.seek != null) next.seek = Math.max(0, Math.round(v.seek * (1 + wobble(`${id}|seek|${day}`, 0.05)) * 10) / 10);
    series.days[day][id] = next;
  }
  writeFileSync(join(home, 'journal/series.json'), JSON.stringify(series));
  const now = `${day}T00:30:00+09:00`;
  const step = (name, args = []) => {
    const r = tool(name, args, new Date(now).toISOString());
    const said = (r.stderr || r.stdout).trim().split('\n').slice(0, 3).join(' | ');
    if (r.status !== 0) fails.push(`${day} ${name} ${args.join(' ')}: ${said}`);
    return r;
  };
  step('score.mjs');
  const board = readFileSync(join(home, 'journal/board.json'), 'utf8');
  if (i % 3 === 0) {
    step('score.mjs');
    stats.reruns += 1;
    if (readFileSync(join(home, 'journal/board.json'), 'utf8') !== board) fails.push(`${day} rerun changed the board`);
  }
  step('audit.mjs', ['--data']);
  step('render.mjs');
  step('audit.mjs', ['--out']);
  const rows = JSON.parse(board).rows;
  if (JSON.parse(board).cycle !== day) fails.push(`${day} board cycle not advanced`);
  const order = rows.map((r) => r.id).join(',');
  if (lastRows === order) stats.stillDays += 1; else stats.changedDays += 1;
  for (const r of rows) if (typeof r.move === 'number') stats.maxMove = Math.max(stats.maxMove, Math.abs(r.move));
  lastRows = order;
}
const runs = jsonAt('journal/runs.json');
const trail = jsonAt('journal/trail.json');
const kept = { runsKept: runs.length, trailKept: trail.length };
const summary = { days, ...stats, ...kept, fails: fails.slice(0, 10), failCount: fails.length, home };
console.log(JSON.stringify(summary, null, 1));
process.exit(fails.length ? 1 : 0);
