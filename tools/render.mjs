// Builds the static site into out/ from stored data. Nothing here talks to the network.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { load, at, now, kstDay, sha256, daysBetween, shownIds, EXIT, SURVEYED, surveyTotals } from './lib.mjs';
import { makeIcons } from './icons.mjs';

const BRAND = '줄차트';
const HOLD = 'board.invalid';
const OUT = at('out');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (n) => Number(n).toLocaleString('en-US');

// ---- site address: handed in at deploy time, never written in the source ----
const given = (process.env.SITE_ORIGIN || `https://${HOLD}/`).replace(/^http:/, 'https:').replace(/\/?$/, '/');
const origin = new URL(given);
if (process.env.DEPLOY === '1' && origin.hostname === HOLD) throw new Error('render: site address placeholder left in a deploy build');
const shared = origin.hostname.endsWith('github.io') || origin.hostname === HOLD;
const basePath = origin.pathname;
const abs = (p = '') => (shared ? p || './' : origin.href + p);

// ---- data ----
const today = kstDay();
const sites = load('roster/sites.json');
const barred = load('roster/barred.json');
const survey = load('roster/survey.json', { rows: [] });
const board = load('journal/board.json', null);
const raw = load('journal/raw.json', { sites: {} });
const trail = load('journal/trail.json', []);
const byId = new Map(sites.map((s) => [s.id, s]));
for (const s of sites) {
  if (barred.ids.includes(s.id) || barred.names.includes(s.name) || barred.domains.includes(s.domain)) {
    throw new Error('render: a barred entry is present in the roster');
  }
}
const perks = load('roster/perks.json').filter((p) => byId.has(p.site) && p.status !== 'ended' && !(p.expiresAt && p.expiresAt < today));
const perksOf = (id, kind) => perks.filter((p) => p.site === id && (!kind || p.kind === kind));
const has = (file) => existsSync(at('static/brand', file));

const kst = (iso) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const cycle = board?.cycle || today;
const [yy, mm] = cycle.split('-').map(Number);
const monthLabel = `${yy}년 ${mm}월`;
const stale = board ? daysBetween(board.cycle, today) > 1 : false;

const observed = (id, key) => {
  const e = raw.sites[id]?.[key];
  return e && (e.status === 'ok' || e.status === 'carried') && e.value != null ? e : null;
};
const view = load('roster/view.json', {});
const shown = new Set(shownIds(sites, board));
const rows = board
  ? board.rows.filter((r) => byId.has(r.id) && shown.has(r.id)).map((r) => ({ ...r, site: byId.get(r.id) }))
  : [...sites].sort((a, b) => (a.name < b.name ? -1 : 1)).map((s) => ({ id: s.id, rank: null, move: null, site: s }));
const anyLink = rows.some((r) => r.site.link);
const anyAd = rows.some((r) => r.flag === 'ad');

// ---- figures behind the bar view: what each site shows for each key, taken from the stored observations ----
const KEYS = [['total', '종합'], ['seek', '검색 관심'], ['buzz', '디시 언급'], ['web', '웹 규모'], ['app', '앱 다운로드']];
const bracket = (v) => (v >= 10000 ? `${num(v / 10000)}만+` : `${num(v)}+`);
const reach = (key) => {
  const list = rows.map((r) => observed(r.id, key)?.value).filter((v) => v != null && v > 0);
  return list.length ? [Math.min(...list), Math.max(...list)] : [1, 1];
};
const spans = { web: reach('web'), app: reach('app'), buzz: reach('buzz'), seek: reach('seek') };
const scores = rows.map((r) => r.score).filter((v) => v != null);
const [lowScore, topScore] = scores.length ? [Math.min(...scores), Math.max(...scores)] : [0, 1];
const ln = (x) => Math.log(Math.max(x, 1));
function figure(r, key) {
  if (key === 'total') {
    if (r.score == null) return null;
    const from = board?.floor ? lowScore : 0;
    return { bar: topScore === from ? 100 : 8 + (92 * (r.score - from)) / (topScore - from), text: `${num(r.score)}점` };
  }
  const e = observed(r.id, key);
  if (!e) return null;
  const [lo, hi] = spans[key];
  if (key === 'web') {
    const bar = hi === lo ? 100 : 12 + (88 * (ln(hi) - ln(e.value))) / (ln(hi) - ln(lo));
    return { bar, text: `세계 ${num(e.value)}위` };
  }
  if (key === 'app') return { bar: (100 * ln(e.value)) / Math.max(ln(hi), 1), text: bracket(e.value) };
  if (key === 'buzz') return { bar: (100 * e.value) / hi, text: `${num(e.value)}${e.capped ? '+' : ''}건` };
  return { bar: (100 * e.value) / hi, text: num(Math.round(e.value * 10) / 10) };
}
// ---- small view helpers ----
const UNIT = /\d[\d,]*\s?(?:BP|MB|GB|[PB]|원|장|배|%|일)(?![A-Za-z])/g;
const unit = (text) => esc(text).replace(UNIT, (m) => `<span class="wb-nb">${m}</span>`);
function moveMark(r) {
  if (r.move === null) return '';
  if (r.move === 'new') return '<span class="wb-mv wb-mv--new">NEW<span class="wb-sr"> 새로 진입</span></span>';
  if (r.move === 'first') return '';
  if (r.move > 0) return `<span class="wb-mv wb-mv--up">▲${r.move}<span class="wb-sr">계단 상승</span></span>`;
  if (r.move < 0) return `<span class="wb-mv wb-mv--down">▼${-r.move}<span class="wb-sr">계단 하락</span></span>`;
  return '<span class="wb-mv wb-mv--flat">–<span class="wb-sr"> 변동 없음</span></span>';
}
// The web logo is the default mark. The app icon stands in only where no logo file exists.
function brandMark(r) {
  const s = r.site;
  if (view.logos === false) return '';
  if (has(`logo-${s.id}.webp`)) {
    const src = `{{root}}brand/logo-${s.id}.webp`;
    return `<span class="wb-logo-box"><img class="wb-logo" src="${src}" alt="${esc(s.name)} 로고" loading="lazy"></span>`;
  }
  if (has(`icon-${s.id}.webp`)) {
    return `<span class="wb-logo-box"><img class="wb-icon" src="{{root}}brand/icon-${s.id}.webp" width="36" height="36" alt=""
loading="lazy"></span>`;
  }
  return `<span class="wb-logo-box wb-logo-box--text" aria-hidden="true">${esc(s.name[0])}</span>`;
}
function goLink(r) {
  const rel = r.site.link ? ' rel="sponsored nofollow noopener"' : ' rel="nofollow noopener"';
  return `<a class="wb-go" href="{{root}}${EXIT}/${r.id}.html"${rel}><span class="wb-sr">${esc(r.site.name)} </span>바로가기</a>`;
}
const withPerks = view.perks !== false;
function perkLine(id) {
  const list = perksOf(id);
  if (!list.length) return '<p class="wb-perk wb-perk--none">확인된 가입 혜택 없음</p>';
  const items = list.map((p) => `<span class="wb-perk-it">${unit(p.text)}</span>`).join('');
  const check = list.some((p) => p.status !== 'verified') ? '<span class="wb-check">확인 전</span>' : '';
  return `<p class="wb-perk"><span class="wb-perk-k">혜택</span>${items}${check}</p>`;
}
const adBadge = (r) => (r.flag === 'ad' ? '<span class="wb-ad">광고·제휴</span>' : '');

// Plain-language strengths, each backed by a stored observation and its standing among the listed sites.
const standing = (key, better) => {
  const list = rows.map((r) => [r.id, observed(r.id, key)?.value]).filter(([, v]) => v != null && v > 0).sort((a, b) => better(a[1], b[1]));
  return new Map(list.map(([id], n) => [id, n + 1]));
};
const place = { web: standing('web', (a, b) => a - b), seek: standing('seek', (a, b) => b - a), buzz: standing('buzz', (a, b) => b - a) };
function facts(r) {
  const out = [];
  if (place.web.get(r.id) <= 5) out.push(`웹 이용 규모 ${place.web.get(r.id)}위`);
  if (place.seek.get(r.id) <= 5) out.push(`검색 관심 ${place.seek.get(r.id)}위`);
  if (place.buzz.get(r.id) <= 5) out.push(`디시 언급 ${place.buzz.get(r.id)}위`);
  const app = observed(r.id, 'app');
  if (app && app.value >= 100000) out.push(`앱 다운로드 ${bracket(app.value)}`);
  return out.length ? `<ul class="wb-facts">${out.map((t) => `<li>${t}</li>`).join('')}</ul>` : '';
}

function line(r) {
  const shown = figure(r, 'total');
  const no = r.rank
    ? `<span class="wb-no${r.rank <= 3 ? ` wb-no--${r.rank}` : ''}"><b>${r.rank}</b>위</span>`
    : '<span class="wb-no wb-no--wait">집계 전</span>';
  const bar = !shown || view.bars === false ? ''
    : '<svg class="wb-bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">'
      + `<rect width="${Math.round(shown.bar)}" height="10" rx="5"/></svg>`;
  const pts = shown
    ? `<span class="wb-val">${shown.text}</span>${bar}`
    : '<span class="wb-val wb-val--wait">첫 계산 준비 중</span>';
  return `<li class="wb-row${r.rank === 1 ? ' wb-row--lead' : ''}" id="r-${r.id}" data-rank="${r.rank ?? 0}">
<div class="wb-row-no">${no}${moveMark(r)}</div>
<div class="wb-row-id">${brandMark(r)}<h3 class="wb-name">${esc(r.site.name)}${adBadge(r)}</h3></div>
<div class="wb-row-pts">${pts}</div>
<div class="wb-row-more">${facts(r)}${withPerks ? perkLine(r.id) : ''}</div>
${goLink(r)}
</li>`;
}

// ---- notice box and the figures table ----
function moveSummary() {
  if (!board) return '';
  if (rows.every((r) => r.move === 'first')) return '';
  const fresh = rows.filter((r) => r.move === 'new');
  const moved = rows.filter((r) => typeof r.move === 'number' && r.move !== 0).sort((a, b) => Math.abs(b.move) - Math.abs(a.move));
  const all = [...fresh, ...moved];
  if (!all.length) return '오늘은 순위 변동이 없습니다.';
  const more = all.length > 1 ? ` 외 ${all.length - 1}곳` : '';
  return `오늘 순위가 바뀐 곳: ${esc(all[0].site.name)}${more}.`;
}
function topLine() {
  const top = rows.filter((r) => r.rank && r.rank <= 3);
  if (!top.length) return '';
  const names = top.map((r) => `<a href="#r-${r.id}">${r.rank}위 ${esc(r.site.name)}</a>`).join(', ');
  return `<p class="wb-top3">오늘의 상위 3곳은 ${names}입니다. ${moveSummary()}</p>`;
}
function figures() {
  if (!board) return '<p class="wb-muted">첫 순위 계산이 끝나면 지표 표가 이 자리에 표시됩니다.</p>';
  const cols = KEYS.filter(([k]) => k !== 'total');
  const body = rows.map((r) => `<tr><td>${r.rank}위</td><th scope="row">${esc(r.site.name)}</th><td>${figure(r, 'total').text}</td>${
    cols.map(([k]) => `<td>${figure(r, k)?.text ?? '–'}</td>`).join('')}</tr>`).join('\n');
  return `<div class="wb-scroll" tabindex="0" role="region" aria-label="웹하드 지표 비교 표"><table class="wb-table">
<thead><tr><th scope="col">순위</th><th scope="col">웹하드</th><th scope="col">종합</th>${
    cols.map(([, label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
<tbody>${body}</tbody></table></div>`;
}
const polled = surveyTotals(survey);
const surveyed = Object.keys(polled).length > 0;
const pollNames = Object.keys(SURVEYED).filter((k) => (survey.rows || []).some((r) => typeof r[k] === 'number')).map((k) => SURVEYED[k]);
// A calculated index is named as an index; only hand counts may be called counts.
const modelled = survey.kind === 'estimate';
const pollLabel = modelled ? '커뮤니티 연관 검색 지수' : '커뮤니티 조사';
const pollScope = modelled
  ? `디시인사이드·클리앙·에펨코리아 언급은 매일 직접 확인하고, ${pollNames.join('·')}은 연관 검색 지수로 반영합니다.`
  : `위의 지표에 더해, 운영자가 직접 조사한 ${pollNames.join('·')} 언급을 반영합니다(조사일 ${esc(survey.surveyedOn || '')}).`;
function sources() {
  const seen = rows.map((r) => [r, observed(r.id, 'buzz')]).filter(([, e]) => e).sort((a, b) => b[1].value - a[1].value);
  const sum = seen.reduce((n, [, e]) => n + e.value, 0);
  const names = seen.filter(([, e]) => e.value > 0).slice(0, 3).map(([r]) => esc(r.site.name)).join(' · ');
  const count = seen.length ? `<b class="wb-src-n">${num(sum)}건</b>` : '<b class="wb-src-n">수집 준비 중</b>';
  const scope = surveyed ? pollScope : '지금은 디시인사이드 언급을 반영하며, 다른 커뮤니티는 직접 조사가 끝나면 조사일과 함께 더합니다.';
  return `<div class="wb-src">${count}<div><p>최근 90일 동안 커뮤니티에서 확인된 웹하드 언급입니다.${names ? ` 많이 언급된 곳: ${names}` : ''}</p>
<p class="wb-muted">${scope}</p></div></div>`;
}

// Which signals the current board was built from; before the first board, all of them are named.
const LABELS = { web: '웹 이용 규모', seek: '검색 관심도', app: '앱 다운로드', buzz: '디시인사이드/클리앙/에펨코리아 언급량', poll: pollLabel, rise: '최근 상승세' };
// The survey signal is named only once the owner has actually filled it in.
const inUse = (k) => (k === 'poll' ? surveyed : true) && (!board?.parts || Object.values(board.parts).some((p) => k in p));
const used = Object.keys(LABELS).filter(inUse);
// Picks 로 or 으로 from the last syllable's final consonant.
const byWay = (word) => {
  const tail = (word.charCodeAt(word.length - 1) - 0xac00) % 28;
  return tail === 0 || tail === 8 ? '로' : '으로';
};

const faq = [
  ['웹하드 어디가 좋냐고 물으면 무엇을 봐야 하나요?',
    '이용 규모와 커뮤니티 반응을 함께 보면 됩니다. 이 페이지는 그 결과를 매일 순위로 보여 줍니다.'],
  ['웹하드 추천, 디시 순위와 같은 건가요?',
    '디시인사이드가 발표하는 공식 웹하드 순위는 없습니다. 이 순위는 디시 언급을 여러 지표 중 하나로 반영합니다.'],
  ['펨코 웹하드 추천, 클리앙 웹하드 추천 글과 무엇이 다른가요?',
    '추천 글은 작성자 개인의 경험이고, 이 순위는 여러 지표로 매일 따로 계산합니다. 펨코나 클리앙이 발표하는 공식 웹하드 순위는 없습니다.'],
  ['점수는 어떻게 읽나요?',
    '여러 지표를 합친 종합점수이며 높을수록 순위가 높습니다. 앱 마켓 평점이나 이용자 별점이 아닙니다.'],
  ['안전한 웹하드는 어떻게 고르나요?',
    '특정 업체를 보증하지 않습니다. 가입 전에 사업자 정보와 고객센터, 자동 결제 조건, 공식 앱 등록 여부를 직접 확인하세요.'],
  ['순위는 얼마나 자주 바뀌나요?', '매일 한 번 다시 계산합니다.'],
];
if (withPerks) {
  faq.splice(-1, 0, ['가입 혜택은 지금도 그대로인가요?',
    '"확인 전" 표시가 붙은 혜택은 다시 확인하지 않은 정보입니다. 포인트 단위는 업체마다 달라 서로 비교하지 않았습니다. 가입 전에 공식 페이지를 확인하세요.']);
}

// ---- page shell ----
const assets = {};
function putAsset(name, ext, text) {
  const file = `${name}.${sha256(text).slice(0, 10)}.${ext}`;
  mkdirSync(join(OUT, 'assets'), { recursive: true });
  writeFileSync(join(OUT, 'assets', file), text);
  assets[name] = `assets/${file}`;
}
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n/g, '\n');
const stripJs = (s) => s.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const csp = ["default-src 'self'", "img-src 'self' data:", "style-src 'self'", "script-src 'self'", "object-src 'none'",
  "form-action 'none'", "base-uri 'self'"].join('; ');
const verify = [
  process.env.NAVER_VERIFY ? `<meta name="naver-site-verification" content="${esc(process.env.NAVER_VERIFY)}">` : '',
  process.env.GOOGLE_VERIFY ? `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_VERIFY)}">` : '',
].join('');

function shell({ root, title, description, robots, body, head = '', script = true, path = '' }) {
  const social = robots ? '' : `<meta property="og:type" content="website"><meta property="og:site_name" content="${BRAND}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:locale" content="ko_KR">${shared ? '' : `<meta property="og:url" content="${abs(path)}">
<meta property="og:image" content="${abs('og.png')}"><meta property="og:image:width" content="1200"><meta
property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">`}
<link rel="canonical" href="${abs(path)}">`;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="${robots ? 'origin' : 'strict-origin-when-cross-origin'}">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${robots ? `<meta name="robots" content="${robots}">` : verify}
${social}
<link rel="icon" href="${root}favicon.ico" sizes="48x48">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="icon" href="${root}favicon-192.png" type="image/png" sizes="192x192">
<link rel="apple-touch-icon" href="${root}apple-touch-icon.png">
<link rel="stylesheet" href="${root}${assets.board}">
${head}
</head>
<body>
${body.replaceAll('{{root}}', root)}
${script ? `<script src="${root}${assets.live}" defer></script>` : ''}
</body>
</html>
`;
}

const mark = readFileSync(at('ui/mark.svg'), 'utf8').replace(/<\?xml[^>]*>/, '')
  .replace('<svg ', '<svg class="wb-mark" aria-hidden="true" ');
// Two menu entries. The basis entry holds two tabs, each with its own address so that links, back and no-script all work.
const PAGES = [['', '웹하드 순위'], ['basis/', '순위 산정 기준']];
const TABS = [['basis/', '반영 항목'], ['community/', '커뮤니티 언급']];
const MORE = [['faq/', '자주 묻는 질문'], ['terms/', '이용약관']];
const links = (list, here) => list
  .map(([path, text]) => `<a href="{{root}}${path}"${path === here ? ' aria-current="page"' : ''}>${text}</a>`).join('\n');
const word = `<a class="wb-brand" href="{{root}}">${BRAND}</a>`;
// On wide screens the menu and the two reference links sit in a left panel; narrow screens use the top bar and the footer instead.
const sidePanel = (here) => `<aside class="wb-side">${word}<nav aria-label="메뉴 바로가기">${links(PAGES, here)}
<div class="wb-side-more">${links(MORE, here)}</div></nav></aside>`;
const header = (here) => `<a class="wb-skip" href="#wb-main">본문으로 건너뛰기</a>
<header class="wb-top"><div class="wb-top-in">
${word}
<nav class="wb-nav" aria-label="메뉴">${links(PAGES, here)}</nav>
</div></header>`;
const footer = `<footer class="wb-foot"><div class="wb-cols"><div class="wb-foot-in">
<p>순위는 참고 자료입니다. 가입·결제 전에 업체 공식 페이지를 확인하세요. 무단 복제 금지.</p>
<p class="wb-foot-links">${links(MORE, '')}<span>© ${yy} ${BRAND}</span></p>
</div></div></footer>`;
const frame = (main, here) => `${header(here)}
${main}
${footer}`;
const columns = (inner, here) => frame(`<div class="wb-cols">
${sidePanel(here)}
<main class="wb-main" id="wb-main">
<article class="wb-post">
${inner}
</article>
</main>
</div>`, here).replace('class="wb-top"', 'class="wb-top wb-top--side"');

function home() {
  const title = `${BRAND} | 웹하드 추천 순위 TOP ${rows.length}, ${monthLabel} 디시 언급 반영`;
  const description = `${monthLabel} 웹하드 추천 순위 TOP ${rows.length}. 이용 규모, 검색 관심도, 디시 언급량을 매일 다시 계산합니다. `
    + `디시·펨코·클리앙에서 웹하드 추천 글을 찾고 있다면 순위${withPerks ? '와 가입 혜택' : ''}부터 한 화면에서 비교해 보세요.`;
  const state = !board
    ? '<span class="wb-dot wb-dot--wait"></span><span>첫 순위 계산 준비 중</span>'
    : `<span class="wb-dot${stale ? ' wb-dot--wait' : ''}"></span>
<span>최종 갱신 <time datetime="${board.checkedAt}" data-live="checked">${kst(board.checkedAt)}</time> KST</span>
<span class="wb-state-sub">순위 변동 <time datetime="${board.changedAt}" data-live="changed">${kst(board.changedAt)}</time></span>
<span class="wb-state-late"${stale ? '' : ' hidden'} data-live="late">갱신 준비 중</span>`;
  // The intro names the main signals only; the full list, community mentions included, is on the criteria page it links to.
  const named = used.filter((k) => k !== 'buzz');
  const signal = (k) => (k === 'poll' ? `<a class="wb-word" href="{{root}}basis/">${LABELS[k]}</a>` : LABELS[k]);
  const lead = board
    ? `${named.map(signal).join('·')}${byWay(LABELS[named.at(-1)])} 웹하드 ${rows.length}곳을 매일 다시 줄 세웁니다.`
    : `후보 ${rows.length}곳의 첫 순위를 계산하고 있습니다. 계산이 끝나면 이 자리에 순위가 표시됩니다.`;
  const notes = [
    anyAd ? '<p class="wb-note">"광고·제휴" 표시가 있는 업체는 운영 기준을 일부 더한 참고 순위입니다.</p>' : '',
    anyLink ? '<p class="wb-note">일부 바로가기는 제휴 링크이며, 가입이 이뤄지면 운영자가 수수료를 받을 수 있습니다.</p>' : '',
  ].join('');
  const ld = [
    { '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND, url: abs(), inLanguage: 'ko' },
    board ? {
      '@context': 'https://schema.org', '@type': 'ItemList', name: `${monthLabel} 웹하드 순위`, numberOfItems: rows.length,
      itemListElement: rows.map((r) => ({ '@type': 'ListItem', position: r.rank, name: r.site.name, url: r.site.url })),
    } : null,
    board ? { '@context': 'https://schema.org', '@type': 'WebPage', name: title, dateModified: board.changedAt, inLanguage: 'ko' } : null,
  ].filter(Boolean).map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  const feed = shared ? '' : `<link rel="alternate" type="application/rss+xml" title="${BRAND} 순위 갱신" href="${abs('rss.xml')}">`;
  const day = board ? `${yy}년 ${mm}월 ${Number(cycle.slice(8))}일` : '';
  const perkNote = withPerks
    ? '<p class="wb-muted">혜택의 포인트 단위는 업체마다 달라 서로 비교하지 않았습니다. "확인 전" 혜택은 가입 전에 공식 페이지에서 확인하세요.</p>' : '';
  const figureSec = view.figures === false ? '' : `<section class="wb-sec" id="figures" aria-labelledby="wb-fig-h">
<h2 id="wb-fig-h">웹하드 지표 한눈에 비교</h2>
<p>순위에 쓰인 숫자를 그대로 옮긴 표입니다. 웹 규모는 전 세계 사이트 가운데 순번이라 숫자가 작을수록 이용이 많다는 뜻이고,
검색 관심은 가장 많이 찾는 곳을 100으로 둔 상대값입니다.</p>
${figures()}
</section>
`;
  const main = columns(`<header class="wb-lead">
<h1 id="wb-h1">${monthLabel} 웹하드 순위</h1>
<p class="wb-intro">${lead}</p>
<div class="wb-info">
<p class="wb-state" role="status">${state}</p>
${topLine()}
</div>
</header>
<section class="wb-sec" id="rank" aria-labelledby="wb-rank-h">
<h2 id="wb-rank-h">웹하드 순위 TOP ${rows.length}${day ? ` <small>${day} 기준</small>` : ''}</h2>
<ol class="wb-rows" data-rows>${rows.map(line).join('\n')}</ol>
${notes}
${perkNote}
</section>
${figureSec}`, '');
  return shell({ root: './', title, description, body: main, head: `${feed}\n${ld}` });
}

// ---- the basis entry: one heading, two tabs ----
function tabPage(path, inner, title, description) {
  const tabs = TABS.map(([to, text]) => `<a href="{{root}}${to}"${to === path ? ' aria-current="page"' : ''}>${text}</a>`).join('');
  const body = columns(`<header class="wb-lead"><h1>순위 산정 기준</h1></header>
<nav class="wb-tabs" aria-label="순위 산정 기준 항목">${tabs}</nav>
<div class="wb-part">${inner}</div>`, 'basis/');
  return shell({ root: '../', path, title, description, body, script: false });
}
function community() {
  return tabPage('community/', sources(), `웹하드 추천 디시 반응 | 커뮤니티 언급 현황 - ${BRAND}`,
    '최근 90일 동안 디시인사이드에서 확인된 웹하드 언급 현황입니다. 웹하드 추천을 찾고 있다면 많이 언급된 이름부터 확인해 보세요.');
}
function basisPage() {
  const inner = `<p>광고 문구나 혜택 크기가 아니라 밖에서 확인되는 이용 지표로 순위를 정합니다.</p>
<p class="wb-basis"><b>이용 지표</b> ${used.map((k) => LABELS[k]).join(' · ')}</p>
<p>세부 산식과 비중은 공개하지 않으며, 순위는 매일 한 번 다시 계산합니다.</p>`;
  return tabPage('basis/', inner, `웹하드 순위 산정 기준 | 반영 항목 안내 - ${BRAND}`,
    `${BRAND} 웹하드 순위가 어떤 항목을 반영하는지 안내합니다.`);
}

function faqPage() {
  const ld = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  const body = columns(`<header class="wb-lead"><h1>자주 묻는 질문</h1></header>
<div class="wb-part">
<dl class="wb-faq">${faq.map(([q, a]) => `<div><dt>Q. ${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join('')}</dl>
</div>`, 'faq/');
  return shell({
    root: '../', path: 'faq/', body, script: false,
    title: `웹하드 추천 디시·펨코·클리앙 자주 묻는 질문 - ${BRAND}`,
    description: '웹하드 추천을 디시·펨코·클리앙에서 찾을 때 자주 나오는 질문을 모았습니다. 어디가 좋은지, 점수는 어떻게 읽는지, 안전한 곳은 어떻게 고르는지 안내합니다.',
    head: `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>`,
  });
}

function hop(site) {
  const target = site.link || site.url;
  const packed = Buffer.from(target, 'utf8').toString('base64').split('').reverse().join('');
  const body = `<main class="wb-wrap wb-hop" data-next="${packed}">
<p class="wb-hop-brand">${mark}<span>${BRAND}</span></p>
<h1>${esc(site.name)} 공식 사이트로 이동합니다</h1>
<p>잠시 뒤 자동으로 넘어갑니다. 넘어가지 않으면 아래 주소를 누르세요.</p>
<p><a class="wb-btn" href="${esc(site.url)}" rel="nofollow noopener">${esc(site.name)} 공식 사이트 열기</a></p>
<p><a class="wb-link" href="../">순위로 돌아가기</a></p>
</main>
<script src="../${assets.hop}" defer></script>`;
  return shell({
    root: '../',
    title: `${site.name} 이동 - ${BRAND}`,
    description: `${site.name} 공식 사이트로 이동하는 안내 페이지입니다.`,
    robots: 'noindex, nofollow', body, script: false,
    head: `<noscript><meta http-equiv="refresh" content="2;url=${esc(site.url)}"></noscript>`,
  });
}

function terms() {
  const sec = (title, lines) => `<section><h2>${title}</h2>${lines.map((l) => `<p>${l}</p>`).join('')}</section>`;
  const body = columns(`<header class="wb-lead"><h1>이용약관</h1></header>
<div class="wb-doc">
${sec('1. 서비스의 성격', [
    `${BRAND}(이하 "사이트")는 공개된 자료를 바탕으로 웹하드 순위와 가입 혜택 정보를 정리해 보여 주는 정보 제공 페이지입니다.`,
    '사이트는 회원 가입, 결제, 파일 제공·중개를 하지 않습니다. 각 웹하드의 이용 계약은 이용자와 해당 업체 사이에 맺어집니다.',
  ])}
${sec('2. 정보의 기준과 한계', [
    '순위와 혜택은 확인 시점의 공개 자료를 기준으로 하며, 이후 업체 사정으로 달라질 수 있습니다.',
    '사이트는 정보의 정확성과 최신성을 위해 노력하지만 이를 보증하지 않습니다. 가입·결제 전에 반드시 업체 공식 페이지를 확인하세요.',
    '자료 출처: Tranco 목록(tranco-list.eu), 구글 플레이 한국 스토어, 구글 트렌드, 디시인사이드 공개 검색 결과.',
  ])}
${sec('3. 순위와 광고·제휴 표시', [
    '순위는 사이트가 정한 기준으로 계산한 참고 자료이며 특정 업체의 품질이나 안전을 보증하지 않습니다.',
    '운영 기준이 더해진 업체에는 "광고·제휴" 표시를 붙이고, 제휴 링크가 있는 경우 순위표 근처에 따로 알립니다.',
    '이런 표시가 없는 업체를 순위에 싣는 것은 그 업체와의 제휴나 보증 관계를 뜻하지 않습니다.',
  ])}
${sec('4. 외부 사이트', [
    '바로가기를 누르면 사이트 밖의 업체 페이지로 이동합니다. 이동한 뒤의 서비스, 결제, 개인정보 처리는 해당 업체의 약관과 정책을 따릅니다.',
  ])}
${sec('5. 저작권과 무단 복제 금지', [
    `사이트의 순위, 표, 글, 디자인의 저작권은 ${BRAND}에 있습니다. 업체 로고와 상표는 각 권리자의 것입니다.`,
    '허락 없이 사이트의 내용을 복제, 전재, 수집, 배포하거나 상업적으로 이용할 수 없습니다.',
    '자동화된 수단으로 내용을 대량 수집하거나 인공지능 학습·생성 서비스의 자료로 이용하는 것을 금지합니다.',
  ])}
${sec('6. 책임의 한계', [
    '사이트의 정보를 이용해 내린 결정과 그 결과에 대한 책임은 이용자에게 있습니다.',
    '사이트는 업체가 제공하는 서비스의 내용, 품질, 적법성에 대해 책임지지 않습니다.',
  ])}
${sec('7. 약관의 변경', ['이 약관은 운영 방향에 따라 바뀔 수 있으며, 바뀐 내용은 이 페이지에 싣습니다.'])}
<p><a class="wb-link" href="../">순위로 돌아가기</a></p>
</div>`, 'terms/');
  return shell({
    root: '../', path: 'terms/', body, script: false,
    title: `이용약관 | 저작권·무단 복제 금지·면책 안내 - ${BRAND}`,
    description: `${BRAND} 이용약관입니다. 서비스의 성격, 순위 정보의 기준과 한계, 광고·제휴 표시, 저작권과 무단 복제·수집 금지, 책임의 한계를 안내합니다.`,
  });
}

function lost() {
  const body = `<main class="wb-wrap wb-hop"><p class="wb-hop-brand">${mark}<span>${BRAND}</span></p>
<h1>페이지를 찾을 수 없습니다</h1><p>주소가 바뀌었거나 없는 페이지입니다.</p>
<p><a class="wb-btn wb-btn--fill" href="${basePath}">웹하드 순위 보러 가기</a></p></main>`;
  const title = `페이지를 찾을 수 없습니다 - ${BRAND}`;
  return shell({ root: basePath, title, description: '요청한 페이지가 없습니다.', robots: 'noindex', body, script: false });
}

// ---- write ----
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'brand'), { recursive: true });
putAsset('board', 'css', stripCss(readFileSync(at('ui/board.css'), 'utf8')));
putAsset('live', 'js', stripJs(readFileSync(at('ui/live.js'), 'utf8')));
putAsset('hop', 'js', stripJs(readFileSync(at('ui/hop.js'), 'utf8')));
const listed = new Set(rows.map((r) => r.id));
for (const f of readdirSync(at('static/brand'))) {
  const mine = listed.has(f.replace(/^(logo|icon)-/, '').replace(/\.webp$/, ''));
  if (view.logos !== false && mine) copyFileSync(at('static/brand', f), join(OUT, 'brand', f));
}
await makeIcons(at('ui/mark.svg'), OUT);
if (existsSync(at('static/og.png'))) copyFileSync(at('static/og.png'), join(OUT, 'og.png'));
copyFileSync(at('LICENSE'), join(OUT, 'LICENSE.txt'));
writeFileSync(join(OUT, '.nojekyll'), '');
writeFileSync(join(OUT, 'index.html'), home());
writeFileSync(join(OUT, '404.html'), lost());
mkdirSync(join(OUT, 'terms'), { recursive: true });
writeFileSync(join(OUT, 'terms', 'index.html'), terms());
for (const [dir, make] of [['community', community], ['basis', basisPage], ['faq', faqPage]]) {
  mkdirSync(join(OUT, dir), { recursive: true });
  writeFileSync(join(OUT, dir, 'index.html'), make());
}
for (const r of rows) {
  mkdirSync(join(OUT, EXIT), { recursive: true });
  writeFileSync(join(OUT, EXIT, `${r.id}.html`), hop(r.site));
}
const lastmod = (board?.changedAt || now().toISOString()).slice(0, 10);
// Crawlers that gather text for model training are asked to stay out.
// Search crawlers, including the ones AI answer services use to find and cite pages, stay allowed.
const trainBots = ['GPTBot', 'ClaudeBot', 'anthropic-ai', 'Google-Extended', 'CCBot', 'Bytespider', 'Amazonbot', 'Applebot-Extended',
  'Meta-ExternalAgent', 'FacebookBot', 'cohere-ai', 'cohere-training-data-crawler', 'Diffbot', 'DeepSeekBot', 'AI2Bot', 'ImagesiftBot',
  'Omgilibot', 'Timpibot'];
const findBots = ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Perplexity-User', 'Claude-SearchBot', 'Claude-User'];
const agents = (list) => list.map((b) => `User-agent: ${b}`).join('\n');
const open = `Allow: /\nDisallow: ${basePath}${EXIT}/\n`;
let robots = `${agents(trainBots)}\nDisallow: /\n\n${agents(findBots)}\n${open}\nUser-agent: *\n${open}`;
if (!shared) {
  robots += `\nSitemap: ${origin.href}sitemap.xml\n`;
  writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin.href}</loc><lastmod>${lastmod}</lastmod></url>
${['basis/', 'community/', 'faq/', 'terms/'].map((u) => `<url><loc>${origin.href}${u}</loc></url>`).join('\n')}</urlset>
`);
  const items = trail.slice(-10).reverse().map((t) => {
    const lead3 = Object.entries(t.rows).sort((a, b) => a[1][0] - b[1][0]).slice(0, 3).map(([id]) => byId.get(id)?.name).filter(Boolean);
    return `<item><title>${t.day} 웹하드 순위 갱신</title><link>${origin.href}</link><guid isPermaLink="false">cycle-${t.day}</guid>
<pubDate>${new Date(`${t.day}T00:00:00+09:00`).toUTCString()}</pubDate>
<description>상위 3곳: ${esc(lead3.join(', '))}</description></item>`;
  }).join('\n');
  writeFileSync(join(OUT, 'rss.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${BRAND} 순위 갱신</title><link>${origin.href}</link>
<description>매일 다시 계산하는 웹하드 순위</description><language>ko</language>
${items}
</channel></rss>
`);
}
writeFileSync(join(OUT, 'robots.txt'), robots);
const kinds = (r) => [['logo', `logo-${r.id}.webp`], ['icon', `icon-${r.id}.webp`]];
const missing = rows.flatMap((r) => kinds(r).filter(([, f]) => !has(f)).map(([k]) => `${r.id}:${k}`));
console.log(`render: ${rows.length} listed, board ${board ? board.cycle : 'pending'}, mode ${shared ? 'shared-host' : 'own-domain'}`);
if (missing.length && view.logos !== false) console.log(`render: brand files missing -> ${missing.join(' ')}`);
