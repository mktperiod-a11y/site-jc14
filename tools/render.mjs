// Builds the static site into out/ from stored data. Nothing here talks to the network.
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { load, at, now, kstDay, sha256, daysBetween } from './lib.mjs';
import { makeIcons } from './icons.mjs';

const BRAND = '웹하드보드';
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
const rows = board
  ? board.rows.filter((r) => byId.has(r.id)).map((r) => ({ ...r, site: byId.get(r.id) }))
  : [...sites].sort((a, b) => (a.name < b.name ? -1 : 1)).map((s) => ({ id: s.id, rank: null, move: null, site: s }));
const anyLink = rows.some((r) => r.site.link);
const anyAd = rows.some((r) => r.flag === 'ad');

// Per-metric standing among the listed sites, used only for the plain-language strength tags.
const standing = (key, better) => {
  const list = rows.map((r) => [r.id, observed(r.id, key)?.value]).filter(([, v]) => v != null && (key !== 'buzz' || v > 0));
  list.sort((a, b) => better(a[1], b[1]));
  return new Map(list.map(([id], i) => [id, i + 1]));
};
const webPos = standing('web', (a, b) => a - b);
const buzzPos = standing('buzz', (a, b) => b - a);
const seekPos = standing('seek', (a, b) => b - a);
const bracket = (v) => (v >= 10000 ? `${num(v / 10000)}만+` : `${num(v)}+`);
function tags(id) {
  const out = [];
  if (webPos.get(id) <= 5) out.push(`웹 이용 규모 ${webPos.get(id)}위`);
  const app = observed(id, 'app');
  if (app && app.value >= 100000) out.push(`앱 다운로드 ${bracket(app.value)}`);
  if (seekPos.get(id) <= 5) out.push(`검색 관심 ${seekPos.get(id)}위`);
  if (buzzPos.get(id) <= 5) out.push(`디시 언급 ${buzzPos.get(id)}위`);
  return out;
}

// ---- small view helpers ----
const UNIT = /\d[\d,]*\s?(?:BP|MB|GB|[PB]|원|장|배|%|일)(?![A-Za-z])/g;
const unit = (text) => esc(text).replace(UNIT, (m) => `<span class="wb-nb">${m}</span>`);
function moveMark(r) {
  if (r.move === null) return '';
  if (r.move === 'new') return '<span class="wb-mv wb-mv--new">NEW<span class="wb-sr"> 새로 진입</span></span>';
  if (r.move === 'first') return '<span class="wb-mv wb-mv--flat">첫 집계</span>';
  if (r.move > 0) return `<span class="wb-mv wb-mv--up">▲${r.move}<span class="wb-sr">계단 상승</span></span>`;
  if (r.move < 0) return `<span class="wb-mv wb-mv--down">▼${-r.move}<span class="wb-sr">계단 하락</span></span>`;
  return '<span class="wb-mv wb-mv--flat">–<span class="wb-sr"> 변동 없음</span></span>';
}
function spark(id, wide) {
  const pts = trail.slice(-30).map((t) => t.rows[id]?.[0]).filter((v) => v != null);
  if (pts.length < 2) return '<span class="wb-trend-none">추이 수집 중</span>';
  const w = wide ? 132 : 84;
  const h = 30;
  const max = Math.max(...pts, 3);
  const xy = pts.map((v, i) => [3 + (i * (w - 6)) / (pts.length - 1), 4 + ((v - 1) * (h - 8)) / Math.max(max - 1, 1)]);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lx, ly] = xy[xy.length - 1];
  const label = `최근 ${pts.length}회 순위 추이: ${pts[0]}위에서 ${pts[pts.length - 1]}위`;
  return `<svg class="wb-trend" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${label}">`
    + `<polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>`
    + `<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.6" fill="currentColor"/></svg>`;
}
const scoreText = (r) => (r.score == null ? '' : `${num(r.score)}점`);
function stars(r) {
  if (r.stars == null) return '';
  const label = `종합점수 환산 별점 ${r.stars.toFixed(1)}점, 앱 평점과 다름`;
  return `<span class="wb-star" role="img" aria-label="${label}">★ ${r.stars.toFixed(1)}</span>`;
}
// The web logo is the default mark. The app icon stands in only where no logo file exists.
function brandMark(r, big) {
  const s = r.site;
  if (has(`logo-${s.id}.webp`)) {
    const src = `{{root}}brand/logo-${s.id}.webp`;
    return `<span class="wb-logo-box"><img class="wb-logo" src="${src}" alt="${esc(s.name)} 로고" loading="lazy"></span>`;
  }
  if (has(`icon-${s.id}.webp`)) {
    const px = big ? 48 : 40;
    return `<img class="wb-icon" src="{{root}}brand/icon-${s.id}.webp" width="${px}" height="${px}" alt="" loading="lazy">`;
  }
  return `<span class="wb-icon wb-icon--text" aria-hidden="true">${esc(s.name[0])}</span>`;
}
function goLink(r, primary) {
  const rel = r.site.link ? ' rel="sponsored nofollow noopener"' : ' rel="nofollow noopener"';
  const cls = primary ? 'wb-btn wb-btn--fill' : 'wb-btn';
  return `<a class="${cls}" href="{{root}}go/${r.id}/"${rel}>${esc(r.site.name)} 바로가기</a>`;
}
function perkList(id) {
  const list = perksOf(id);
  if (!list.length) return '<p class="wb-perk wb-perk--none">확인된 가입 혜택 정보 없음</p>';
  return `<ul class="wb-perks">${list.map((p) => {
    const kind = p.kind === 'join' ? '가입' : '이벤트';
    const check = p.status === 'verified' ? '' : '<span class="wb-check">확인 전</span>';
    return `<li class="wb-perk"><span class="wb-kind wb-kind--${p.kind}">${kind}</span><span>${unit(p.text)}</span>${check}</li>`;
  }).join('')}</ul>`;
}
const adBadge = (r) => (r.flag === 'ad' ? '<span class="wb-ad">광고·제휴</span>' : '');
function facts(r) {
  const bits = tags(r.id).map((t) => `<li>${esc(t)}</li>`);
  const buzz = observed(r.id, 'buzz');
  if (buzz && !buzzPos.has(r.id)) bits.push('<li class="wb-tag-off">디시 언급 0건</li>');
  return bits.length ? `<ul class="wb-tags">${bits.join('')}</ul>` : '';
}
const dataAttrs = (r) => {
  const buzz = observed(r.id, 'buzz')?.value ?? -1;
  const app = observed(r.id, 'app') ? 1 : 0;
  return `data-rank="${r.rank ?? 0}" data-buzz="${buzz}" data-app="${app}" data-join="${perksOf(r.id, 'join').length ? 1 : 0}"`;
};

function podium(r, i) {
  return `<li class="wb-top wb-top--${i + 1}" id="top-${r.rank}" ${dataAttrs(r)}>
<div class="wb-top-head"><span class="wb-no"><b>${r.rank}</b>위</span>${moveMark(r)}${adBadge(r)}</div>
<div class="wb-top-id">${brandMark(r, true)}<h3 class="wb-name">${esc(r.site.name)}</h3></div>
<div class="wb-top-score"><span class="wb-score">${scoreText(r)}</span>${stars(r)}${spark(r.id, true)}</div>
${facts(r)}
${perkList(r.id)}
${goLink(r, i === 0)}
</li>`;
}
function line(r) {
  const no = r.rank ? `<span class="wb-no"><b>${r.rank}</b>위</span>` : '<span class="wb-no wb-no--wait">집계 전</span>';
  return `<li class="wb-row" ${dataAttrs(r)}>
<div class="wb-row-rank">${no}${moveMark(r)}</div>
<div class="wb-row-id">${brandMark(r, false)}<div><h3 class="wb-name">${esc(r.site.name)}${adBadge(r)}</h3>
<p class="wb-row-score"><span class="wb-score">${scoreText(r)}</span>${stars(r)}</p></div></div>
<div class="wb-row-trend">${r.rank ? spark(r.id, false) : ''}</div>
<div class="wb-row-info">${facts(r)}${perkList(r.id)}</div>
<div class="wb-row-go">${goLink(r, false)}</div>
</li>`;
}

// ---- panels ----
function movers() {
  if (!board) return '<p class="wb-muted">첫 순위 계산을 준비하고 있습니다.</p>';
  const moved = rows.filter((r) => typeof r.move === 'number' && r.move !== 0).sort((a, b) => b.move - a.move);
  const fresh = rows.filter((r) => r.move === 'new');
  if (rows.every((r) => r.move === 'first')) {
    return '<p class="wb-muted">첫 집계라 비교할 직전 순위가 없습니다. 다음 갱신부터 오르내림을 표시합니다.</p>';
  }
  if (!moved.length && !fresh.length) return '<p class="wb-muted">확인함 · 오늘은 순위 변동이 없습니다.</p>';
  const item = (r) => `<li><span class="wb-mini-name">${esc(r.site.name)}</span>`
    + `<span class="wb-mini-to">${r.prev ? `${r.prev}위 → ` : ''}${r.rank}위</span>${moveMark(r)}</li>`;
  return `<ul class="wb-mini">${[...fresh, ...moved].slice(0, 6).map(item).join('')}</ul>`;
}
function buzzPanel() {
  const list = rows.map((r) => ({ r, e: observed(r.id, 'buzz') })).filter((x) => x.e).sort((a, b) => b.e.value - a.e.value);
  if (!list.length) return '<p class="wb-muted">커뮤니티 언급 수집을 준비하고 있습니다.</p>';
  const top = Math.max(list[0].e.value, 1);
  const bars = list.slice(0, 8).map(({ r, e }) => {
    const w = Math.max(2, Math.round((e.value / top) * 100));
    const more = e.capped ? '+' : '';
    return `<li><span class="wb-bar-name">${esc(r.site.name)}</span>`
      + `<svg class="wb-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect width="${w}" height="8" rx="2"/></svg>`
      + `<span class="wb-bar-val">${num(e.value)}${more}건</span></li>`;
  }).join('');
  const zero = list.filter((x) => x.e.value === 0).length;
  const rest = zero ? `<p class="wb-muted">언급 0건: ${zero}곳</p>` : '';
  return `<ul class="wb-bars">${bars}</ul>${rest}`;
}
const surveyed = (survey.rows || []).length > 0 && survey.surveyedOn;
const surveyNote = surveyed
  ? `펨코·클리앙 언급은 운영자가 직접 조사한 값입니다(조사일 ${esc(survey.surveyedOn)}).`
  : '펨코·클리앙은 아직 순위에 넣지 않았습니다. 직접 조사가 끝나면 조사일과 함께 반영합니다.';

function perkTable() {
  const body = rows.filter((r) => perksOf(r.id).length).map((r) => {
    const join = perksOf(r.id, 'join').map((p) => unit(p.text)).join('<br>') || '–';
    const event = perksOf(r.id, 'event').map((p) => unit(p.text)).join('<br>') || '–';
    const rank = r.rank ? `${r.rank}위` : '–';
    return `<tr><th scope="row">${esc(r.site.name)}</th><td>${rank}</td><td>${join}</td><td>${event}</td></tr>`;
  }).join('');
  return `<div class="wb-scroll" tabindex="0" role="region" aria-label="웹하드 가입 혜택 표"><table class="wb-table">
<thead><tr><th scope="col">웹하드</th><th scope="col">순위</th><th scope="col">가입 혜택</th><th scope="col">이벤트</th></tr></thead>
<tbody>${body}</tbody></table></div>`;
}

const faq = [
  ['웹하드 어디가 좋냐고 물으면 무엇을 봐야 하나요?',
    '이용자가 많은지, 앱이 꾸준히 쓰이는지, 요즘 커뮤니티에서 실제로 언급되는지를 함께 보면 됩니다. 이 페이지는 그 결과를 매일 순위로 보여 줍니다.'],
  ['디시 웹하드 순위와 같은 건가요?',
    '디시인사이드가 발표하는 공식 순위는 없습니다. 이 순위는 디시에서 각 웹하드가 얼마나 언급되는지를 여러 지표 중 하나로 반영한 것입니다.'],
  ['펨코·클리앙 웹하드 순위도 반영되나요?', surveyNote],
  ['별점은 앱 평점인가요?', '아닙니다. 이 페이지의 종합점수를 5점 만점으로 바꾼 값이며, 앱 마켓의 이용자 평점과 다릅니다.'],
  ['안전한 웹하드는 어떻게 고르나요?',
    '특정 업체를 보증하지 않습니다. 가입 전에 사업자 정보와 고객센터, 자동 결제 조건, 공식 앱 등록 여부를 직접 확인하세요.'],
  ['가입 혜택은 지금도 그대로인가요?',
    '"확인 전" 표시가 붙은 혜택은 다시 확인하지 않은 정보입니다. 포인트 단위는 업체마다 달라 서로 비교하지 않았습니다. 가입 전에 공식 페이지를 확인하세요.'],
  ['순위는 얼마나 자주 바뀌나요?', '매일 한 번 다시 계산합니다. 바뀌지 않은 날은 "변동 없음"으로 표시합니다.'],
];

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
const header = `<a class="wb-skip" href="#rank">순위로 건너뛰기</a>
<header class="wb-head"><div class="wb-wrap wb-head-in">
<a class="wb-brand" href="{{root}}">${mark}<span>${BRAND}</span></a>
<nav class="wb-nav" aria-label="섹션"><a href="{{root}}#rank">순위</a><a href="{{root}}#buzz">커뮤니티</a><a href="{{root}}#perks">가입 혜택</a>
<a href="{{root}}#basis">기준</a><a href="{{root}}#faq">FAQ</a></nav>
</div></header>`;
const footer = `<footer class="wb-foot"><div class="wb-wrap">
<p><b>서비스 안내</b> ${BRAND}는 공개된 자료로 웹하드 순위를 정리해 보여 주는 정보 페이지입니다.
회원 가입·결제·파일 제공을 하지 않으며, 각 업체와 제휴·보증 관계를 뜻하지 않습니다.</p>
<p><b>면책</b> 순위와 혜택은 참고 자료이며 실제 내용은 업체 사정에 따라 달라질 수 있습니다. 가입·결제 전에 공식 페이지를 확인하세요.</p>
<p><b>무단 복제 금지</b> 이 사이트의 순위·표·글·디자인을 허락 없이 복제, 전재, 수집하거나 AI 학습에 이용하는 것을 금지합니다.
업체 로고와 상표는 각 권리자의 것입니다.</p>
<p class="wb-foot-src">자료 출처: Tranco 목록(tranco-list.eu), 구글 플레이 한국 스토어, 구글 트렌드, 디시인사이드 공개 검색 결과.</p>
<p class="wb-foot-links"><a href="{{root}}terms/">이용약관</a><span>© ${yy} ${BRAND}</span></p>
</div></footer>`;

function home() {
  const top = rows.filter((r) => r.rank && r.rank <= 3);
  const rest = rows.filter((r) => !r.rank || r.rank > 3);
  const first = rows[0];
  const title = `웹하드 순위 ${monthLabel} | 디시 언급 반영 TOP ${rows.length} 비교 추천 - ${BRAND}`;
  const description = `${monthLabel} 웹하드 순위 TOP ${rows.length}. 웹 이용 규모, 검색 관심도, 디시 언급량을 매일 다시 계산해 `
    + '웹하드 추천 순서와 가입 혜택·이벤트를 한 화면에서 비교합니다. 펨코·클리앙 반영 여부도 사실대로 안내합니다.';
  const state = !board
    ? '<span class="wb-dot wb-dot--wait"></span><span>첫 순위 계산 준비 중</span>'
    : `<span class="wb-dot${stale ? ' wb-dot--wait' : ''}"></span>
<span>마지막 갱신 <time datetime="${board.changedAt}" data-live="changed">${kst(board.changedAt)}</time> KST</span>
<span class="wb-state-sub">확인 <time datetime="${board.checkedAt}">${kst(board.checkedAt)}</time> · 매일 오전 갱신</span>
<span class="wb-state-late"${stale ? '' : ' hidden'} data-live="late">갱신 준비 중</span>`;
  const lead = board && first
    ? `웹 이용 규모·검색 관심도·앱 다운로드·디시 언급량·최근 상승세로 웹하드 ${rows.length}곳을 매일 다시 줄 세웁니다.`
    : `후보 ${rows.length}곳의 첫 순위를 계산하고 있습니다. 계산이 끝나면 이 자리에 순위가 표시됩니다.`;
  const notes = [
    anyAd ? '<p class="wb-note">"광고·제휴" 표시가 있는 업체는 운영 기준을 일부 더한 참고 순위입니다.</p>' : '',
    anyLink ? '<p class="wb-note">일부 바로가기는 제휴 링크이며, 가입이 이뤄지면 운영자가 수수료를 받을 수 있습니다.</p>' : '',
  ].join('');
  const quickItem = (r) => `<li><a href="#top-${r.rank}"><b>${r.rank}위</b><span>${esc(r.site.name)}</span></a></li>`;
  const quick = top.length ? `<ol class="wb-quick" aria-label="상위 3곳">${top.map(quickItem).join('')}</ol>` : '';
  const ld = [
    { '@context': 'https://schema.org', '@type': 'WebSite', name: BRAND, url: abs(), inLanguage: 'ko' },
    board ? {
      '@context': 'https://schema.org', '@type': 'ItemList', name: `${monthLabel} 웹하드 순위`, numberOfItems: rows.length,
      itemListElement: rows.map((r) => ({ '@type': 'ListItem', position: r.rank, name: r.site.name, url: r.site.url })),
    } : null,
    {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
    board ? { '@context': 'https://schema.org', '@type': 'WebPage', name: title, dateModified: board.changedAt, inLanguage: 'ko' } : null,
  ].filter(Boolean).map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n');
  const feed = shared ? '' : `<link rel="alternate" type="application/rss+xml" title="${BRAND} 순위 갱신" href="${abs('rss.xml')}">`;
  const body = `${header}
<main class="wb-wrap">
<section class="wb-hero" aria-labelledby="wb-h1">
<h1 id="wb-h1">${monthLabel} 웹하드 순위</h1>
<p class="wb-state" role="status">${state}</p>
<p class="wb-lead">${lead}</p>
${quick}
</section>
<div class="wb-grid">
<section class="wb-main" id="rank" aria-label="웹하드 순위표">
${top.length ? `<ol class="wb-tops">${top.map(podium).join('\n')}</ol>` : ''}
<div class="wb-tools" data-tools hidden>
<span class="wb-tools-label" id="wb-tools-label">보기</span>
<div class="wb-chips" role="group" aria-labelledby="wb-tools-label">
<button type="button" class="wb-chip" data-view="all" aria-pressed="true">전체</button>
<button type="button" class="wb-chip" data-view="join" aria-pressed="false">가입 혜택 있음</button>
<button type="button" class="wb-chip" data-view="app" aria-pressed="false">앱 있음</button>
<button type="button" class="wb-chip" data-view="buzz" aria-pressed="false">디시 언급순</button>
</div></div>
<ol class="wb-rows" data-rows>${rest.map(line).join('\n')}</ol>
<p class="wb-empty" data-empty hidden>조건에 맞는 웹하드가 없습니다. <button type="button" class="wb-link" data-view="all">전체 보기</button></p>
${notes}
</section>
<aside class="wb-side" aria-label="오늘의 변동과 커뮤니티">
<section class="wb-card" id="moves"><h2>오늘 움직임</h2>${movers()}</section>
<section class="wb-card" id="buzz"><h2>디시 언급량 <small>최근 90일</small></h2>${buzzPanel()}
<p class="wb-muted">${surveyNote}</p></section>
</aside>
</div>
<section class="wb-sec" id="perks" aria-labelledby="wb-perks-h">
<h2 id="wb-perks-h">웹하드 가입 혜택·이벤트 한눈에</h2>
<p class="wb-muted">포인트 단위는 업체마다 달라 서로 비교하거나 합산하지 않았습니다. "확인 전" 혜택은 가입 전에 공식 페이지에서 확인하세요.</p>
${perkTable()}
</section>
<section class="wb-sec" id="community" aria-labelledby="wb-comm-h">
<h2 id="wb-comm-h">디시·펨코·클리앙에서 웹하드 순위를 찾는다면</h2>
<div class="wb-cols">
<div><h3>디시 웹하드 순위</h3><p>디시인사이드에서 각 웹하드가 언급된 양을 매일 확인해 순위에 반영합니다.</p></div>
<div><h3>펨코 웹하드 순위</h3><p>${surveyed ? '운영자가 직접 조사한 언급량을 반영합니다.' : '아직 반영 전입니다. 직접 조사가 끝나면 조사일과 함께 반영합니다.'}</p></div>
<div><h3>클리앙 웹하드 순위</h3><p>${surveyed ? '운영자가 직접 조사한 언급량을 반영합니다.' : '아직 반영 전입니다. 직접 조사가 끝나면 조사일과 함께 반영합니다.'}</p></div>
</div>
</section>
<section class="wb-sec" id="basis" aria-labelledby="wb-basis-h">
<h2 id="wb-basis-h">순위 기준</h2>
<ul class="wb-basis">
<li><b>웹 이용 규모</b><span>사이트를 찾는 사람이 얼마나 많은지</span></li>
<li><b>최근 상승세</b><span>최근 몇 주 사이 얼마나 올랐는지</span></li>
<li><b>앱 다운로드</b><span>구글 플레이 다운로드 규모</span></li>
<li><b>검색 관심도</b><span>구글에서 업체 이름을 찾는 양</span></li>
<li><b>커뮤니티 언급</b><span>디시인사이드에서 언급된 양</span></li>
</ul>
<p class="wb-muted">다섯 가지를 합친 종합점수 순서이며, 후보 ${rows.length}곳을 매일 다시 줄 세웁니다.</p>
</section>
<section class="wb-sec" id="faq" aria-labelledby="wb-faq-h">
<h2 id="wb-faq-h">자주 묻는 질문</h2>
<dl class="wb-faq">${faq.map(([q, a]) => `<div><dt>${esc(q)}</dt><dd>${esc(a)}</dd></div>`).join('')}</dl>
</section>
</main>
${footer}`;
  return shell({ root: './', title, description, body, head: `${feed}\n${ld}` });
}

function hop(site) {
  const target = site.link || site.url;
  const packed = Buffer.from(target, 'utf8').toString('base64').split('').reverse().join('');
  const body = `<main class="wb-wrap wb-hop" data-hop="${packed}">
<p class="wb-hop-brand">${mark}<span>${BRAND}</span></p>
<h1>${esc(site.name)} 공식 사이트로 이동합니다</h1>
<p>잠시 뒤 자동으로 넘어갑니다. 넘어가지 않으면 아래 주소를 누르세요.</p>
<p><a class="wb-btn" href="${esc(site.url)}" rel="nofollow noopener">${esc(site.name)} 공식 사이트 열기</a></p>
<p><a class="wb-link" href="../../">순위로 돌아가기</a></p>
</main>
<script src="../../${assets.hop}" defer></script>`;
  return shell({
    root: '../../',
    title: `${site.name} 이동 - ${BRAND}`,
    description: `${site.name} 공식 사이트로 이동하는 안내 페이지입니다.`,
    robots: 'noindex, nofollow', body, script: false,
    head: `<noscript><meta http-equiv="refresh" content="2;url=${esc(site.url)}"></noscript>`,
  });
}

function terms() {
  const sec = (title, lines) => `<section><h2>${title}</h2>${lines.map((l) => `<p>${l}</p>`).join('')}</section>`;
  const body = `${header}
<main class="wb-wrap wb-doc">
<h1>이용약관</h1>
${sec('1. 서비스의 성격', [
    `${BRAND}(이하 "사이트")는 공개된 자료를 바탕으로 웹하드 순위와 가입 혜택 정보를 정리해 보여 주는 정보 제공 페이지입니다.`,
    '사이트는 회원 가입, 결제, 파일 제공·중개를 하지 않습니다. 각 웹하드의 이용 계약은 이용자와 해당 업체 사이에 맺어집니다.',
  ])}
${sec('2. 정보의 기준과 한계', [
    '순위와 혜택은 확인 시점의 공개 자료를 기준으로 하며, 이후 업체 사정으로 달라질 수 있습니다.',
    '사이트는 정보의 정확성과 최신성을 위해 노력하지만 이를 보증하지 않습니다. 가입·결제 전에 반드시 업체 공식 페이지를 확인하세요.',
  ])}
${sec('3. 순위와 광고·제휴 표시', [
    '순위는 사이트가 정한 기준으로 계산한 참고 자료이며 특정 업체의 품질이나 안전을 보증하지 않습니다.',
    '운영 기준이 더해진 업체에는 "광고·제휴" 표시를 붙이고, 제휴 링크가 있는 경우 순위표 근처에 따로 알립니다.',
  ])}
${sec('4. 외부 사이트', [
    '바로가기를 누르면 사이트 밖의 업체 페이지로 이동합니다. 이동한 뒤의 서비스, 결제, 개인정보 처리는 해당 업체의 약관과 정책을 따릅니다.',
  ])}
${sec('5. 저작권과 무단 복제 금지', [
    `사이트의 순위, 표, 글, 디자인의 저작권은 ${BRAND}에 있습니다. 업체 로고와 상표는 각 권리자의 것입니다.`,
    '허락 없이 사이트의 내용을 복제, 전재, 배포하거나 상업적으로 이용할 수 없습니다.',
    '자동화된 수단으로 내용을 대량 수집하거나 인공지능 학습·생성 서비스의 자료로 이용하는 것을 금지합니다.',
  ])}
${sec('6. 책임의 한계', [
    '사이트의 정보를 이용해 내린 결정과 그 결과에 대한 책임은 이용자에게 있습니다.',
    '사이트는 업체가 제공하는 서비스의 내용, 품질, 적법성에 대해 책임지지 않습니다.',
  ])}
${sec('7. 약관의 변경', ['이 약관은 운영 방향에 따라 바뀔 수 있으며, 바뀐 내용은 이 페이지에 싣습니다.'])}
<p><a class="wb-link" href="../">순위로 돌아가기</a></p>
</main>
${footer}`;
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
  if (listed.has(f.replace(/^(logo|icon)-/, '').replace(/\.webp$/, ''))) copyFileSync(at('static/brand', f), join(OUT, 'brand', f));
}
await makeIcons(at('ui/mark.svg'), OUT);
if (existsSync(at('static/og.png'))) copyFileSync(at('static/og.png'), join(OUT, 'og.png'));
copyFileSync(at('LICENSE'), join(OUT, 'LICENSE.txt'));
writeFileSync(join(OUT, '.nojekyll'), '');
writeFileSync(join(OUT, 'index.html'), home());
writeFileSync(join(OUT, '404.html'), lost());
mkdirSync(join(OUT, 'terms'), { recursive: true });
writeFileSync(join(OUT, 'terms', 'index.html'), terms());
for (const r of rows) {
  mkdirSync(join(OUT, 'go', r.id), { recursive: true });
  writeFileSync(join(OUT, 'go', r.id, 'index.html'), hop(r.site));
}
const lastmod = (board?.changedAt || now().toISOString()).slice(0, 10);
// Crawlers that gather text for model training are asked to stay out.
// Search crawlers, including the ones AI answer services use to find and cite pages, stay allowed.
const trainBots = ['GPTBot', 'ClaudeBot', 'anthropic-ai', 'Google-Extended', 'CCBot', 'Bytespider', 'Amazonbot', 'Applebot-Extended',
  'Meta-ExternalAgent', 'FacebookBot', 'cohere-ai', 'cohere-training-data-crawler', 'Diffbot', 'DeepSeekBot', 'AI2Bot', 'ImagesiftBot',
  'Omgilibot', 'Timpibot'];
const findBots = ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Perplexity-User', 'Claude-SearchBot', 'Claude-User'];
const agents = (list) => list.map((b) => `User-agent: ${b}`).join('\n');
const open = `Allow: /\nDisallow: ${basePath}go/\n`;
let robots = `${agents(trainBots)}\nDisallow: /\n\n${agents(findBots)}\n${open}\nUser-agent: *\n${open}`;
if (!shared) {
  robots += `\nSitemap: ${origin.href}sitemap.xml\n`;
  writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin.href}</loc><lastmod>${lastmod}</lastmod></url>
<url><loc>${origin.href}terms/</loc></url></urlset>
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
if (missing.length) console.log(`render: brand files missing -> ${missing.join(' ')}`);
