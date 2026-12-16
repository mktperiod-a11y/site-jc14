# Working notes

Static ranking page built with plain Node scripts. No framework, one runtime dependency (sharp).

## Layout
- `roster/` hand-edited inputs: sites, perks (single source), barred list, owner survey, recipe fingerprint.
- `journal/` machine-written state: observations, daily series, board, trail, run log, baseline. Written by the scheduled job only.
- `tools/` gather → score → audit → render, plus browser checks and the multi-week rehearsal.
- `ui/` stylesheet, page scripts, the single vector symbol all icons derive from.
- `static/` brand images (metadata stripped) and the share image.
- `checks/` tests. They use invented sites and never rely on live data values.

## Commands
- `npm run audit` data validation; `node tools/audit.mjs --out` after a build.
- `npm run render` builds `out/`. The site address comes from `SITE_ORIGIN`; a deploy build fails if it is missing.
- `npm test` engine and flow tests. `npm run screens` browser checks on `out/` (needs a local Playwright).
- `node tools/rehearse.mjs --recipe=<file>` simulates the coming weeks before a scoring change goes in.

## Ground rules
- The scoring recipe is supplied through a repository secret; only its fingerprint is stored here.
- The first real board is produced by the scheduled job, not by a local run. Never commit a locally scored board.
- Nothing in `out/` may reference outside scripts, fonts, forms or trackers. Source lines stay within 140 characters.
- Barred names must not appear anywhere except `roster/barred.json`; the audit fails otherwise.
- Publishing to the default branch needs the owner's approval each time.
