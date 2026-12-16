// Tells the scheduled job whether this cycle still needs work. Backup runs exit early when it does not.
import { appendFileSync } from 'node:fs';
import { load, kstDay } from './lib.mjs';

const board = load('journal/board.json', null);
const due = process.argv.includes('--force') || !board || board.cycle !== kstDay();
console.log(`due: ${due}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `due=${due}\n`);
