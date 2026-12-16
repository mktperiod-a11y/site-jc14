// Shared helpers: file IO, KST dates, stable JSON.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

// BOARD_HOME points the tools at a scratch copy (simulations, tests).
export const ROOT = process.env.BOARD_HOME || resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const at = (...p) => resolve(ROOT, ...p);

export function load(rel, fallback) {
  const p = at(rel);
  if (!existsSync(p)) {
    if (fallback === undefined) throw new Error(`missing file: ${rel}`);
    return fallback;
  }
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function save(rel, value) {
  const p = at(rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(value, null, 1) + '\n');
}

// Keys sorted at every depth so the same object always hashes the same.
export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Owner survey: counts the owner looked up by hand, summed per site across the surveyed communities.
export const SURVEYED = { ruliweb: '루리웹', inven: '인벤', fmkorea: '펨코', clien: '클리앙' };
export function surveyTotals(survey) {
  const out = {};
  if (!survey?.surveyedOn) return out;
  for (const row of survey.rows || []) {
    const nums = Object.keys(SURVEYED).map((k) => row[k]).filter((v) => typeof v === 'number');
    if (nums.length) out[row.site] = nums.reduce((a, b) => a + b, 0);
  }
  return out;
}

// Folder that holds the one-file-per-site exit pages.
export const EXIT = 'visit';

// How many ranked sites the page shows. Sites past the cut stay scored as candidates and can move in on a later day.
export function shownIds(sites, board) {
  const cap = load('roster/view.json', {}).listed;
  if (!board) return sites.map((s) => s.id);
  return board.rows.filter((r) => !cap || r.rank <= cap).map((r) => r.id);
}

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

const DAY = 86400000;
// The clock can be pinned for simulations and tests.
export const now = () => (process.env.BOARD_NOW ? new Date(process.env.BOARD_NOW) : new Date());
export const kstDay = (d = now()) => new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const round = (x, n = 4) => Math.round(x * 10 ** n) / 10 ** n;
