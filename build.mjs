// 반듯 정적 사이트 생성기 (의존성 없음): node build.mjs → dist/
import { mkdir, rm, writeFile, copyFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPECS, GROUPS, CHECKED_ON } from './src/lib/specs.js';
import { guideTargets, outputSizePx, layoutSheet, SHEET_PRESETS, mmToPx } from './src/lib/geometry.js';
import { GUIDES, PRINT_GUIDE } from './src/content/guides.js';
import { MP_VERSION } from './src/app/detector.js';
import { icon } from './src/app/icons.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, 'dist');
const SITE = 'https://example.com';
const BRAND = '반듯';
// 글꼴: Wanted Sans 1.0.3 (jsdelivr npm, 버전 고정). 쓰는 굵기 400·600·700만, 각 CSS 에 font-display: swap 포함.
const FONT_BASE = 'https://cdn.jsdelivr.net/npm/wanted-sans@1.0.3/fonts/webfonts/static/split';
const FONT_CSS = ['Regular', 'SemiBold', 'Bold'].map((w) => `${FONT_BASE}/WantedSans-${w}.css`);
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net 'wasm-unsafe-eval'",
  "style-src 'self' https://cdn.jsdelivr.net",
  'font-src https://cdn.jsdelivr.net',
  "img-src 'self' data: blob:",
  "connect-src 'self' https://cdn.jsdelivr.net https://storage.googleapis.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

// 워드마크: Wanted Sans Bold 글리프를 윤곽선으로 바꾼 것 (자간 -2%)
const WORDMARK_D =
  'M1496 -1634H1238V-298H1496V-910H1742V-1122H1496ZM1564 -56H574V-430H316V152H1564ZM364 -1508H106V-582H988V-1508H732V-1246H364ZM364 -786V-1048H732V-786Z M3445 -794H1785V-588H3445ZM3271 -1134H2241V-1374H3253V-1580H1985V-928H3271ZM2747 -448V-482H2485V-448C2484 -258 2300 -73 1897 -24L1989 176C2290 135 2504 17 2617 -148C2728 17 2941 135 3241 176L3335 -24C2932 -73 2747 -258 2747 -448Z';
const WORDMARK_VB = '106 -1634 3339 1810';
const wordmark = (cls = 'wordmark') =>
  `<svg class="${cls}" viewBox="${WORDMARK_VB}" aria-hidden="true" focusable="false"><path d="${WORDMARK_D}"/></svg>`;

const GLOBAL_SOURCES = [
  { org: '외교부 여권안내', title: '여권 사진 규정', url: 'https://www.passport.go.kr/home/kor/contents.do?menuPos=32' },
  { org: '행정안전부', title: '주민등록증 사진 보도자료', url: 'https://www.mois.go.kr/frt/bbs/type010/commonSelectBoardArticle.do?bbsId=BBSMSTR_000000000008&nttId=66958' },
  { org: '도로교통공단', title: '운전면허 사진규격', url: 'https://www.safedriving.or.kr/etGuide/selectEtGuide04.do' },
  { org: 'U.S. Department of State', title: 'Visa Photo Requirements', url: 'https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos.html' },
  { org: 'GOV.UK', title: 'Photos for passports', url: 'https://www.gov.uk/photos-for-passports/photo-requirements' },
];

const pages = [];

// ---------- 유틸 ----------
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (Number.isInteger(n) ? String(n) : (Math.round(n * 10) / 10).toFixed(1));
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
const adSlot = (slot) => `<div class="ad-slot" data-slot="${slot}" aria-hidden="true"></div>`;

// 첫 문장(짧으면 두 문장)만 남긴 요약
function shortLead(text) {
  const parts = text.split(/(?<=다\.)\s+/);
  let out = parts[0];
  if (out.length < 50 && parts[1]) out += ' ' + parts[1];
  return out;
}

function faqLd(faq) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

function howToLd(name, steps, extra = {}) {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    step: steps.map((s, i) => ({ '@type': 'HowToStep', position: i + 1, name: s.name, text: s.text })),
    ...extra,
  };
}

function breadcrumbLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: SITE + it.path })),
  };
}

const faqHtml = (faq) =>
  `<div class="faq">${faq
    .map((f) => `<details><summary>${esc(f.q)}${icon('chevron-down', { size: 20, cls: 'faq-chev' })}</summary><p>${esc(f.a)}</p></details>`)
    .join('')}</div>`;

// 페이지 맨 아래 접히는 "출처와 기준"
function refsHtml(sources, notes = []) {
  const seen = new Set();
  const list = sources.filter((s) => (seen.has(s.url) ? false : seen.add(s.url)));
  return `<details class="refs" id="refs">
    <summary><span>출처와 기준</span><span class="refs-date">확인일 ${CHECKED_ON}</span>${icon('chevron-down', { size: 20, cls: 'refs-chev' })}</summary>
    <div class="refs-body">
      <h2 class="refs-title">출처</h2>
      <ul class="refs-list">${list
        .map((s) => `<li><span class="refs-org">${esc(s.org)}</span><a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.title)}</a></li>`)
        .join('')}</ul>
      ${
        notes.length
          ? `<h2 class="refs-title">확인 필요</h2><ul class="refs-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
          : ''
      }
      <p class="refs-foot">위 출처를 ${CHECKED_ON}에 확인했습니다. 규정은 바뀔 수 있으니 제출 전 발급 기관의 최신 안내를 확인하세요. ‘참고’로 표시한 값은 공식 수치가 없어 반듯이 정한 권장값입니다.</p>
    </div>
  </details>`;
}

function navCurrent(path, href) {
  if (href === '/guide/print-4x6/') return path === href;
  if (href === '/guide/') return path.startsWith('/guide/') && path !== '/guide/print-4x6/';
  return path === href;
}

function layout({ path, title, description, body, jsonld = [], sources = GLOBAL_SOURCES, notes = [], scripts = '', ogType = 'website', bodyClass = '', ctaBar = '' }) {
  const url = SITE + path;
  const navLinks = [
    ['/guide/', '규격 가이드'],
    ['/guide/print-4x6/', '인화 방법'],
    ['/about/', '소개'],
  ]
    .map(([href, label]) => `<a href="${href}"${navCurrent(path, href) ? ' aria-current="page"' : ''}>${label}</a>`)
    .join('');
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="${ogType}">
<meta property="og:site_name" content="${BRAND}">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/assets/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>
${FONT_CSS.map((href) => `<link rel="stylesheet" href="${href}">`).join('\n')}
<link rel="stylesheet" href="/assets/style.css">
${jsonld.map(ld).join('\n')}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#main">본문 바로가기</a>
<header class="topbar">
  <div class="topbar-inner">
    <a class="logo" href="/" aria-label="${BRAND} 홈">${wordmark()}</a>
    <nav class="nav" aria-label="주요 메뉴">${navLinks}</nav>
  </div>
</header>
<main id="main">
${body}
</main>
<footer class="footer">
  <div class="footer-inner">
    ${refsHtml(sources, notes)}
    <div class="footer-bottom">
      <a class="footer-logo" href="/" aria-label="${BRAND} 홈">${wordmark()}</a>
      <nav class="footer-nav" aria-label="사이트 정보">
        <a href="/about/">소개</a>
        <a href="/privacy/">개인정보처리방침</a>
        <a href="/terms/">이용약관</a>
        <a href="/contact/">문의</a>
      </nav>
      <p class="copy">© 2026 ${BRAND}. 사진은 서버로 전송되지 않습니다.</p>
    </div>
  </div>
</footer>
${ctaBar}
${scripts}
</body>
</html>
`;
}

function addPage(path, html) {
  pages.push(path);
  const file = path.endsWith('/') ? join(DIST, path, 'index.html') : join(DIST, path);
  return { file, html };
}

// ---------- 규격 도해 SVG (모노톤, 가는 선) ----------
function diagramSvg(spec) {
  const W = spec.widthMm;
  const H = spec.heightMm;
  const g = guideTargets(spec);
  const head = g.headTarget;
  const cx = W / 2;
  const crown = g.crownTarget;
  const chin = g.chinTarget;
  const rx = head * 0.37;
  const ry = head / 2;
  const sh = Math.min(H, chin + head * 0.3);
  const neck = head * 0.17;
  const shoulders = `M0 ${H} L0 ${fmt(sh)} Q${fmt(W * 0.08)} ${fmt(chin + head * 0.12)} ${fmt(cx - neck * 1.6)} ${fmt(chin + head * 0.08)} L${fmt(cx - neck)} ${fmt(chin - head * 0.06)} L${fmt(cx + neck)} ${fmt(chin - head * 0.06)} L${fmt(cx + neck * 1.6)} ${fmt(chin + head * 0.08)} Q${fmt(W * 0.92)} ${fmt(chin + head * 0.12)} ${W} ${fmt(sh)} L${W} ${H} Z`;
  const pad = { l: 14, r: 26, t: 11, b: 4 };
  const vb = `${-pad.l} ${-pad.t} ${fmt(W + pad.l + pad.r)} ${fmt(H + pad.t + pad.b)}`;
  const bx = W + 5;
  const ink = '#141414';
  const mute = '#6b6b6b';
  return `<svg class="diagram" viewBox="${vb}" role="img" aria-label="${esc(spec.fullName)} 도해: 가로 ${fmt(W)}mm, 세로 ${fmt(H)}mm, 머리 길이 ${fmt(spec.head.min)}~${fmt(spec.head.max)}mm" xmlns="http://www.w3.org/2000/svg" font-family="Wanted Sans, system-ui, sans-serif">
  <rect x="0" y="0" width="${W}" height="${H}" fill="${spec.background.color}"/>
  <path d="${shoulders}" fill="#e3e3e3"/>
  <ellipse cx="${fmt(cx)}" cy="${fmt(crown + ry)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="#d2d2d2"/>
  <rect x="0" y="${fmt(g.crownBand[0])}" width="${W}" height="${fmt(g.crownBand[1] - g.crownBand[0])}" fill="${ink}" fill-opacity="0.07"/>
  <rect x="0" y="${fmt(g.chinBand[0])}" width="${W}" height="${fmt(g.chinBand[1] - g.chinBand[0])}" fill="${ink}" fill-opacity="0.07"/>
  <line x1="0" y1="${fmt(crown)}" x2="${W}" y2="${fmt(crown)}" stroke="${ink}" stroke-width="0.18" stroke-dasharray="0.8 0.6"/>
  <line x1="0" y1="${fmt(chin)}" x2="${W}" y2="${fmt(chin)}" stroke="${ink}" stroke-width="0.18" stroke-dasharray="0.8 0.6"/>
  <rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="${ink}" stroke-width="0.22"/>
  <g stroke="${mute}" stroke-width="0.18">
    <line x1="0" y1="-4.5" x2="${W}" y2="-4.5"/><line x1="0" y1="-6" x2="0" y2="-3"/><line x1="${W}" y1="-6" x2="${W}" y2="-3"/>
    <line x1="-4.5" y1="0" x2="-4.5" y2="${H}"/><line x1="-6" y1="0" x2="-3" y2="0"/><line x1="-6" y1="${H}" x2="-3" y2="${H}"/>
  </g>
  <text x="${fmt(cx)}" y="-6.4" font-size="2.6" text-anchor="middle" fill="${mute}">${fmt(W)}</text>
  <text x="-6.4" y="${fmt(H / 2)}" font-size="2.6" text-anchor="middle" fill="${mute}" transform="rotate(-90 -6.4 ${fmt(H / 2)})">${fmt(H)}</text>
  <g stroke="${ink}" stroke-width="0.22">
    <line x1="${fmt(bx)}" y1="${fmt(crown)}" x2="${fmt(bx)}" y2="${fmt(chin)}"/>
    <line x1="${fmt(bx - 1.2)}" y1="${fmt(crown)}" x2="${fmt(bx + 1.2)}" y2="${fmt(crown)}"/>
    <line x1="${fmt(bx - 1.2)}" y1="${fmt(chin)}" x2="${fmt(bx + 1.2)}" y2="${fmt(chin)}"/>
  </g>
  <text x="${fmt(bx + 2.2)}" y="${fmt((crown + chin) / 2 - 1)}" font-size="2.4" fill="${mute}">머리 길이</text>
  <text x="${fmt(bx + 2.2)}" y="${fmt((crown + chin) / 2 + 2.6)}" font-size="3" font-weight="700" fill="${ink}">${fmt(spec.head.min)}~${fmt(spec.head.max)}</text>
</svg>`;
}

// 업로드 영역의 작은 도해: 규격 틀 안에 머리가 들어가는 모습
function uploadFigure() {
  return `<svg class="drop-figure" viewBox="0 0 70 90" aria-hidden="true" focusable="false">
    <rect x="0.5" y="0.5" width="69" height="89" fill="none" stroke="currentColor" stroke-width="1"/>
    <ellipse cx="35" cy="38" rx="12.5" ry="17" fill="none" stroke="currentColor" stroke-width="1"/>
    <path d="M6 89.5 Q8 66 26 63 L29 55 M41 55 L44 63 Q62 66 64 89.5" fill="none" stroke="currentColor" stroke-width="1"/>
    <path d="M-4 21H74M-4 55H74" stroke="currentColor" stroke-width="0.6" stroke-dasharray="2 2"/>
  </svg>`;
}

// ---------- 공통 조각 ----------
function sheetCount(spec, mode = 'standard') {
  const p = SHEET_PRESETS[mode];
  return layoutSheet({ photoWidthMm: spec.widthMm, photoHeightMm: spec.heightMm, marginMm: p.marginMm, gapMm: p.gapMm }).count;
}

function specTable() {
  const rows = GROUPS.map(
    (grp) =>
      `<tr class="group-row"><th colspan="5" scope="colgroup">${grp.label}</th></tr>` +
      SPECS.filter((s) => s.group === grp.id)
        .map(
          (s) => `<tr>
        <th scope="row"><a href="/guide/${s.id}/">${esc(s.name)}</a></th>
        <td class="num">${fmt(s.widthMm)}×${fmt(s.heightMm)}mm</td>
        <td class="num">${fmt(s.head.min)}~${fmt(s.head.max)}mm${s.head.official ? '' : ' <span class="ref-mark">참고</span>'}</td>
        <td class="col-bg">${esc(s.background.label)}</td>
        <td class="num">${sheetCount(s)}장</td>
      </tr>`,
        )
        .join(''),
  ).join('');
  return `<div class="table-wrap"><table class="data-table">
    <caption class="visually-hidden">규격별 크기와 머리 길이 (확인일 ${CHECKED_ON})</caption>
    <thead><tr><th scope="col">규격</th><th scope="col">크기</th><th scope="col">머리 길이</th><th scope="col" class="col-bg">배경</th><th scope="col">4×6 인화</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

const MAKER = `<section class="maker" id="maker" data-stage="upload" aria-labelledby="maker-title">
  <div class="intro" id="intro">
    <h1 id="maker-title">증명사진을 규격에 맞게</h1>
    <p class="intro-sub">사진을 올리면 얼굴을 찾아 머리 길이와 여백을 맞춥니다.</p>
    <div class="spec-field" id="spec-field">
      <label for="spec-select">규격</label>
      <select class="select" id="spec-select" aria-describedby="spec-info"></select>
    </div>
  </div>

  <div class="upload" id="step-upload">
    <div class="drop" id="drop-zone">
      ${uploadFigure()}
      <p class="drop-title">사진을 여기로 끌어다 놓으세요</p>
      <div class="drop-actions">
        <button type="button" class="btn btn-primary btn-lg" id="btn-pick">${icon('image-up')}사진 선택</button>
        <button type="button" class="btn btn-lg" id="btn-camera">${icon('camera')}카메라로 찍기</button>
      </div>
      <p class="drop-hint">JPG, PNG, HEIC 파일. 머리 위와 어깨까지 나온 정면 사진이 좋습니다.</p>
      <p class="upload-error" id="upload-error" role="alert" hidden></p>
    </div>
    <input type="file" id="file-input" accept="image/*" hidden>
    <input type="file" id="camera-input" accept="image/*" capture="user" hidden>
  </div>

  <div class="editor" id="step-adjust" hidden>
    <div class="stage">
      <div class="stage-canvas" id="editor-wrap">
        <canvas id="editor" tabindex="0" aria-label="증명사진 편집 화면. 끌어서 이동, 두 손가락이나 휠로 확대, 화살표 키로 이동, 더하기와 빼기 키로 확대와 축소, 대괄호 키로 회전"></canvas>
      </div>
      <div class="stage-bar">
        <p class="stage-status" id="detect-status" role="status" aria-live="polite"></p>
        <div class="stage-tools">
          <button type="button" class="btn btn-ghost" id="btn-autofit">${icon('scan-face')}자동 맞춤</button>
          <button type="button" class="btn btn-ghost" id="btn-change-photo">${icon('image')}사진 바꾸기</button>
        </div>
      </div>
    </div>

    <aside class="panel" id="panel" aria-label="규격, 조정, 저장">
      <div class="panel-head" id="panel-head">
        <div class="verdict-row">
          <p class="verdict" id="verdict" data-kind="busy" aria-live="polite"></p>
          <p class="readout" id="readout" aria-live="off"></p>
        </div>
        <button type="button" class="btn btn-ghost btn-icon sheet-toggle" id="sheet-toggle" aria-expanded="false" aria-controls="panel-body" aria-label="설정 펼치기">${icon('chevron-up', { cls: 'sheet-chev' })}</button>
      </div>

      <div class="panel-body" id="panel-body">
        <section class="panel-sec" aria-labelledby="sec-spec">
          <h2 class="sec-title" id="sec-spec">규격</h2>
          <div class="spec-slot" id="spec-slot"></div>
          <div class="spec-info" id="spec-info" aria-live="polite"></div>
        </section>

        <section class="panel-sec" aria-labelledby="sec-adjust">
          <h2 class="sec-title" id="sec-adjust">위치 조정</h2>
          <label class="range"><span class="range-label">확대</span><input type="range" id="zoom-range" min="-100" max="250" step="1" value="0"></label>
          <label class="range"><span class="range-label">회전</span><input type="range" id="rotate-range" min="-15" max="15" step="0.1" value="0"><output class="range-out" id="rotate-value">0.0°</output></label>
          <p class="sec-note">사진을 끌어 옮기고, 정수리와 턱 표시선은 오른쪽 손잡이로 고칩니다.</p>
        </section>

        <section class="panel-sec" aria-labelledby="sec-check">
          <h2 class="sec-title" id="sec-check">판정</h2>
          <ul class="checks" id="checklist"></ul>
          <p class="sec-note">자동 판정은 참고용입니다. 접수 여부는 발급 기관이 정합니다.</p>
        </section>

        <section class="panel-sec" aria-labelledby="sec-bg">
          <h2 class="visually-hidden" id="sec-bg">배경</h2>
          <label class="switch"><input type="checkbox" role="switch" id="bg-toggle" disabled><span>배경 흰색 처리</span><span class="switch-beta">베타</span></label>
          <p class="bg-note" id="bg-note"></p>
        </section>

        <details class="panel-sec manual">
          <summary><span>직접 확인할 항목</span>${icon('chevron-down', { cls: 'manual-chev' })}</summary>
          <ul class="manual-checks" id="manual-checks"></ul>
        </details>

        <section class="panel-sec output" id="step-save" aria-labelledby="sec-out">
          <h2 class="sec-title" id="sec-out">인화 미리보기</h2>
          <div class="desk">
            <figure class="print-fig">
              <canvas id="preview-photo" class="print" aria-label="사진 1장 미리보기"></canvas>
              <figcaption>사진 1장</figcaption>
            </figure>
            <figure class="print-fig">
              <canvas id="preview-sheet" class="print" aria-label="4×6 인화용 시트 미리보기"></canvas>
              <figcaption>4×6 인화지</figcaption>
            </figure>
          </div>
          <p class="sheet-info num" id="sheet-info"></p>
          <fieldset class="segmented">
            <legend class="visually-hidden">시트 배치</legend>
            <label><input type="radio" name="sheet-mode" value="standard" checked><span>여백 3mm</span></label>
            <label><input type="radio" name="sheet-mode" value="max"><span>여백 없음</span></label>
          </fieldset>
          <p class="sec-note">인화는 4×6(10×15) 크기, 원본 크기로 주문합니다. <a href="/guide/print-4x6/">인화 방법</a></p>
        </section>
      </div>

      <div class="panel-foot">
        <button type="button" class="btn btn-primary btn-grow" id="btn-save-photo">${icon('download')}사진 저장</button>
        <button type="button" class="btn btn-grow" id="btn-save-sheet">인화용 시트</button>
        <button type="button" class="btn btn-icon" id="btn-share" hidden aria-label="공유 또는 사진 앱에 저장">${icon('share')}</button>
      </div>
    </aside>
  </div>

  <div class="privacy-line">
    ${icon('lock', { size: 16 })}
    <p>사진은 서버로 전송되지 않고 이 브라우저 안에서만 처리됩니다.</p>
    <details id="net-details"><summary>연결한 주소</summary><ul id="net-list"><li>사진을 올리면 목록이 채워집니다.</li></ul></details>
  </div>
</section>
<div class="toast-region" id="toast-region" aria-live="polite" aria-atomic="false"></div>`;

// ---------- 홈 (도구) ----------
function homePage() {
  const faq = [
    {
      q: '사진이 정말 서버로 안 올라가나요?',
      a: '네. 반듯에는 사진을 받을 서버가 없습니다. 인식 모델 파일을 내려받은 뒤에는 모든 처리가 브라우저 안에서 이뤄지고, 페이지 보안 정책(CSP)도 사진을 외부로 보내는 연결을 막습니다. 사진을 올린 뒤 비행기 모드로 바꿔도 자르기와 저장이 됩니다.',
    },
    {
      q: '얼굴 자동 인식이 안 되면 어떻게 하나요?',
      a: '수동 모드로 바뀝니다. 사진을 끌어 옮기고 확대해 정수리와 턱 가이드에 맞춘 뒤, 오른쪽 손잡이를 실제 위치로 옮기면 머리 길이를 계산해 판정합니다.',
    },
    {
      q: '여권 사진 배경을 흰색으로 바꿀 수 있나요?',
      a: '여권, 신분증, 비자 규격에서는 배경 처리 기능을 끕니다. 외교부 등은 배경을 지우거나 합성한 사진을 받지 않기 때문입니다. 반명함, 명함판, 이력서 규격에서만 베타로 쓸 수 있습니다.',
    },
    {
      q: '인화는 어디서 하나요?',
      a: '저장한 4×6인치 시트 JPG를 사진관, 편의점 인화기, 온라인 인화 서비스에서 4×6(10×15) 크기, 원본 크기로 인화합니다. 여권 규격은 한 장에 8장이 들어갑니다.',
    },
    {
      q: '자동 판정에서 통과하면 반드시 접수되나요?',
      a: '아닙니다. 판정은 얼굴 위치를 추정해 계산한 참고 결과입니다. 표정, 조명, 안경 반사처럼 자동으로 판단하지 못하는 항목은 직접 확인 목록으로 점검하세요. 최종 판단은 발급 기관이 합니다.',
    },
  ];
  const howSteps = [
    { name: '사진 올리기', text: '흰 벽 앞에서 머리 위와 어깨까지 나오게 찍은 정면 사진을 고르거나 휴대폰 카메라로 바로 찍습니다.' },
    { name: '규격 고르고 위치 맞추기', text: '규격을 고르면 얼굴을 찾아 머리 길이와 정수리 위 여백을 자동으로 맞춥니다. 필요하면 끌어서 옮기고 확대와 회전으로 다듬습니다.' },
    { name: '판정 확인 후 저장', text: '머리 길이, 여백, 기울기, 해상도 판정을 확인하고 사진 1장 JPG 또는 4×6인치 인화용 시트 JPG로 저장합니다.' },
  ];
  const p = SPECS[0];
  const pg = guideTargets(p);
  const out = outputSizePx(p);
  const body = `
${MAKER}
<div class="home-more">
  <section class="sec" aria-labelledby="h-specs">
    <h2 id="h-specs">지원 규격</h2>
    ${specTable()}
  </section>
  ${adSlot('home-below-tool')}
  <section class="sec sec-split">
    <div>
      <h2>계산 방식</h2>
      <p class="prose-p">여권 사진 35×45mm를 300dpi로 저장하면 <span class="num">${out.width}×${out.height}px</span>입니다. 머리 길이 규정 32~36mm의 가운데 값 ${fmt(pg.headTarget)}mm를 목표로, 정수리가 위에서 ${fmt(pg.crownTarget)}mm 아래에 오도록 사진을 확대하고 옮깁니다. 4×6인치 인화지에는 가장자리 3mm, 간격 2mm로 ${sheetCount(p)}장이 들어갑니다.</p>
      <p class="prose-p">반듯은 자르고 배치만 합니다. 피부 보정이나 합성은 공식 서류에서 반려 사유라 하지 않습니다.</p>
    </div>
    <div>
      <h2>자주 묻는 질문</h2>
      ${faqHtml(faq)}
    </div>
  </section>
  ${adSlot('home-bottom')}
</div>`;

  const sources = SPECS.flatMap((s) => s.sources.slice(0, 1));
  return addPage(
    '/',
    layout({
      path: '/',
      title: '반듯: 여권, 주민등록증, 비자 증명사진 규격 맞춤',
      description:
        '집에서 찍은 사진을 여권(3.5×4.5cm), 주민등록증, 운전면허증, 반명함, 미국, 중국, 일본, 쉥겐 비자 규격에 맞게 자르고 4×6 인화용 시트로 저장합니다. 사진은 서버로 전송되지 않고 브라우저 안에서만 처리됩니다.',
      body,
      sources,
      jsonld: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebApplication',
          name: '반듯 증명사진 규격 맞춤',
          url: SITE + '/',
          applicationCategory: 'MultimediaApplication',
          operatingSystem: 'Web',
          inLanguage: 'ko',
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'KRW' },
          description: '사진을 서버로 보내지 않고 브라우저 안에서 증명사진 규격(여권, 신분증, 비자)에 맞게 자르고 인화용 시트를 만드는 도구',
        },
        howToLd('반듯으로 증명사진 만들기', howSteps, { totalTime: 'PT3M' }),
        faqLd(faq),
      ],
      scripts: '<script type="module" src="/assets/js/app.js"></script>',
      bodyClass: 'page-home',
    }),
  );
}

// ---------- 규격 가이드 ----------
function factsHtml(spec) {
  const out = outputSizePx(spec);
  const count = sheetCount(spec);
  const countMax = sheetCount(spec, 'max');
  const rows = [
    ['크기', `${fmt(spec.widthMm)} × ${fmt(spec.heightMm)} mm`],
    ['머리 길이', `${fmt(spec.head.min)}~${fmt(spec.head.max)} mm${spec.head.official ? '' : ' <span class="ref-mark">참고</span>'}`],
    ['배경', esc(spec.background.label)],
    ['저장 파일', `${out.width} × ${out.height} px, 300dpi`],
    ['4×6 인화', `${count}장${countMax > count ? ` <span class="fact-sub">(여백 없이 ${countMax}장)</span>` : ''}`],
    ['배경 편집', spec.bgEdit === 'forbidden' ? '사용 안 함' : '베타로 사용 가능'],
  ];
  if (spec.eyeFromBottom) rows.splice(2, 0, ['눈 높이', `아래에서 ${fmt(spec.eyeFromBottom.min)}~${fmt(spec.eyeFromBottom.max)} mm`]);
  if (spec.headWidth) rows.splice(2, 0, ['머리 너비', `${fmt(spec.headWidth.min)}~${fmt(spec.headWidth.max)} mm`]);
  return `<dl class="facts">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd class="num">${v}</dd></div>`).join('')}</dl>`;
}

const stepsHtml = (steps) =>
  `<ol class="steps">${steps
    .map((s) => `<li><strong>${esc(s.name)}</strong><span>${esc(s.tip || s.text)}</span></li>`)
    .join('')}</ol>`;

const ctaBar = (href, label) => `<div class="cta-bar"><a class="btn btn-primary btn-lg btn-grow" href="${href}">${esc(label)}</a></div>`;

function guidePage(spec) {
  const c = GUIDES[spec.id];
  const path = `/guide/${spec.id}/`;
  const others = SPECS.filter((s) => s.id !== spec.id);
  const g = guideTargets(spec);
  const make = `/?spec=${spec.id}#maker`;
  const notes = [...(spec.head.note ? [spec.head.note] : []), ...spec.needsCheck];
  const body = `
<article class="doc">
  <nav class="crumbs" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">/</span><a href="/guide/">규격 가이드</a><span aria-hidden="true">/</span><span aria-current="page">${esc(spec.name)}</span></nav>
  <div class="doc-grid">
    <div class="doc-main">
      <header class="doc-head">
        <h1>${esc(c.h1)}</h1>
        <p class="lead">${esc(shortLead(c.lead))}</p>
      </header>
      <figure class="figure">${diagramSvg(spec)}<figcaption class="num">정수리 위 ${fmt(g.crownTarget)}mm, 머리 길이 ${fmt(g.headTarget)}mm 기준 배치</figcaption></figure>

      <section class="doc-sec" aria-labelledby="h-rules">
        <h2 id="h-rules">규정</h2>
        <dl class="rules">${c.rules.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      </section>

      <section class="doc-sec" aria-labelledby="h-reject">
        <h2 id="h-reject">반려되는 사진</h2>
        <ol class="numbered">${c.rejections.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>
      </section>

      ${adSlot(`guide-${spec.id}-mid`)}

      <section class="doc-sec" aria-labelledby="h-steps">
        <h2 id="h-steps">집에서 찍는 법</h2>
        ${stepsHtml(c.stepsExtra)}
      </section>

      <section class="doc-sec" aria-labelledby="h-faq">
        <h2 id="h-faq">자주 묻는 질문</h2>
        ${faqHtml(c.faq)}
      </section>

      <nav class="doc-sec others" aria-labelledby="h-others">
        <h2 id="h-others">다른 규격</h2>
        <ul>${others.map((s) => `<li><a href="/guide/${s.id}/">${esc(s.name)}</a><span class="num">${fmt(s.widthMm)}×${fmt(s.heightMm)}</span></li>`).join('')}</ul>
      </nav>
    </div>
    <aside class="doc-aside" aria-label="${esc(spec.name)} 요약">
      <div class="aside-inner">
        ${factsHtml(spec)}
        <a class="btn btn-primary btn-lg btn-block aside-cta" href="${make}">이 규격으로 만들기</a>
      </div>
    </aside>
  </div>
</article>`;
  return addPage(
    path,
    layout({
      path,
      title: `${c.title} | 반듯`,
      description: c.description,
      body,
      sources: spec.sources,
      notes,
      ogType: 'article',
      bodyClass: 'has-cta-bar',
      ctaBar: ctaBar(make, `${spec.name} 사진 만들기`),
      jsonld: [
        breadcrumbLd([
          { name: '홈', path: '/' },
          { name: '규격 가이드', path: '/guide/' },
          { name: spec.name, path },
        ]),
        howToLd(`${spec.name} 사진 집에서 찍고 규격 맞추기`, c.stepsExtra),
        faqLd(c.faq),
      ],
    }),
  );
}

function guideIndexPage() {
  const body = `
<article class="doc">
  <nav class="crumbs" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">/</span><span aria-current="page">규격 가이드</span></nav>
  <header class="doc-head">
    <h1>증명사진 규격 가이드</h1>
    <p class="lead">규격마다 크기, 머리 길이, 배경, 반려 사유를 공식 출처 기준으로 정리했습니다.</p>
  </header>
  ${GROUPS.map(
    (grp) => `<section class="doc-sec index-group">
    <h2>${grp.label}</h2>
    <ul class="index-list">${SPECS.filter((s) => s.group === grp.id)
      .map(
        (s) => `<li><a href="/guide/${s.id}/"><span class="index-name">${esc(s.name)}</span><span class="index-meta num"><span>${fmt(s.widthMm)}×${fmt(s.heightMm)}mm</span><span>머리 ${fmt(s.head.min)}~${fmt(s.head.max)}mm</span></span></a></li>`,
      )
      .join('')}</ul>
  </section>`,
  ).join('')}
  <section class="doc-sec index-group">
    <h2>인화</h2>
    <ul class="index-list"><li><a href="/guide/print-4x6/"><span class="index-name">4×6 인화 방법</span><span class="index-meta"><span>원본 크기로 뽑고 자르기</span></span></a></li></ul>
  </section>
  <section class="doc-sec">
    <h2>고를 때 알아 둘 것</h2>
    <p class="prose-p">한국 신분증(여권, 주민등록증, 운전면허증)은 모두 3.5×4.5cm이고, 운전면허증은 2026년 3월부터 여권 규격을 엄격히 적용합니다. 비자는 나라마다 크기가 달라 여권 사진을 그대로 쓰면 반려될 수 있습니다. 반명함판, 명함판, 이력서 사진은 국가 규격이 없어 제출처 안내가 우선입니다.</p>
  </section>
  ${adSlot('guide-index')}
</article>`;
  return addPage(
    '/guide/',
    layout({
      path: '/guide/',
      title: '증명사진 규격 가이드: 여권, 신분증, 비자 사진 크기 총정리 | 반듯',
      description: '여권, 주민등록증, 운전면허증, 반명함, 명함판, 이력서, 미국, 중국, 일본, 쉥겐 비자, 영국 여권 사진 규격을 공식 출처 기준으로 정리했습니다. 크기, 머리 길이, 배경, 반려 사유.',
      body,
      sources: SPECS.flatMap((s) => s.sources.slice(0, 1)),
      jsonld: [breadcrumbLd([{ name: '홈', path: '/' }, { name: '규격 가이드', path: '/guide/' }])],
    }),
  );
}

function printGuidePage() {
  const c = PRINT_GUIDE;
  const path = '/guide/print-4x6/';
  const rows = SPECS.map((s) => `<tr><th scope="row"><a href="/guide/${s.id}/">${esc(s.name)}</a></th><td class="num">${fmt(s.widthMm)}×${fmt(s.heightMm)}mm</td><td class="num">${sheetCount(s)}장</td><td class="num">${sheetCount(s, 'max')}장</td></tr>`).join('');
  const body = `
<article class="doc">
  <nav class="crumbs" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">/</span><a href="/guide/">규격 가이드</a><span aria-hidden="true">/</span><span aria-current="page">인화 방법</span></nav>
  <header class="doc-head">
    <h1>${esc(c.h1)}</h1>
    <p class="lead">${esc(shortLead(c.lead))} 중요한 건 확대나 축소 없이 원본 크기로 인화하는 것입니다.</p>
  </header>
  <section class="doc-sec" aria-labelledby="h-order">
    <h2 id="h-order">인화 순서</h2>
    <ol class="steps">${c.steps.map((s) => `<li><strong>${esc(s.name)}</strong><span>${esc(s.text)}</span></li>`).join('')}</ol>
  </section>
  <section class="doc-sec doc-wide" aria-labelledby="h-count">
    <h2 id="h-count">4×6 한 장에 들어가는 장수</h2>
    <div class="table-wrap"><table class="data-table">
      <caption class="visually-hidden">4×6인치(101.6×152.4mm), 300dpi 기준</caption>
      <thead><tr><th scope="col">규격</th><th scope="col">크기</th><th scope="col">여백 3mm</th><th scope="col">여백 없음</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <p class="sec-note">여백 없음은 10×15cm 용지에서 가장자리가 1~2mm 잘릴 수 있습니다.</p>
  </section>
  ${adSlot('print-mid')}
  <section class="doc-sec" aria-labelledby="h-faq">
    <h2 id="h-faq">자주 묻는 질문</h2>
    ${faqHtml(c.faq)}
  </section>
</article>`;
  return addPage(
    path,
    layout({
      path,
      title: `${c.title} | 반듯`,
      description: c.description,
      body,
      ogType: 'article',
      bodyClass: 'has-cta-bar',
      ctaBar: ctaBar('/#maker', '인화용 시트 만들기'),
      sources: [
        { org: 'GOV.UK', title: 'Passport photos: guidance for photographers (인화 품질)', url: 'https://www.gov.uk/government/publications/passport-photos-guide-for-photographers/guidance-for-photographers' },
        { org: '외교부 여권안내', title: '온라인용 사진파일 안내 (413×531px, 300dpi)', url: 'https://www.passport.go.kr/home/kor/contents.do?menuPos=12' },
      ],
      jsonld: [
        breadcrumbLd([
          { name: '홈', path: '/' },
          { name: '규격 가이드', path: '/guide/' },
          { name: '인화 방법', path },
        ]),
        howToLd('증명사진 4×6 시트 인화하기', c.steps),
        faqLd(c.faq),
      ],
    }),
  );
}

// ---------- 필수 페이지 ----------
function simplePage(path, title, description, h1, inner, sources) {
  const body = `<article class="doc doc-text"><header class="doc-head"><h1>${esc(h1)}</h1></header><div class="text">${inner}</div></article>`;
  return addPage(path, layout({ path, title: `${title} | 반듯`, description, body, sources }));
}

function aboutPage() {
  return simplePage(
    '/about/',
    '반듯 소개',
    '반듯은 집에서 찍은 사진을 여권, 신분증, 비자 증명사진 규격에 맞게 자르고 인화용 시트로 만드는 무료 웹 도구입니다. 사진은 서버로 전송되지 않습니다.',
    '반듯 소개',
    `<p>반듯은 증명사진을 규격에 맞게 자르는 일을 브라우저 하나로 끝내기 위해 만들었습니다. 규격별 공식 수치를 모으고, 그 수치로 머리 길이와 여백을 판정합니다.</p>
    <h2>원칙</h2>
    <ul>
      <li><strong>사진은 기기 밖으로 나가지 않습니다.</strong> 서버, 회원가입, 결제가 없습니다.</li>
      <li><strong>자르기만 합니다.</strong> 피부 보정, 얼굴형 수정, 옷 합성은 하지 않습니다.</li>
      <li><strong>출처를 밝힙니다.</strong> 모든 규격에 공식 출처와 확인일을 적고, 확정하지 못한 값은 ‘확인 필요’로 표시합니다.</li>
    </ul>
    <h2>한계</h2>
    <p>정수리와 턱 위치는 눈과 입 위치로 추정한 값이라 몇 mm 차이 날 수 있습니다. 표시선을 실제 위치로 옮기면 그 값으로 다시 계산합니다. 조명, 그림자, 표정은 자동으로 판단하지 않습니다.</p>
    <h2>사용한 기술</h2>
    <p>얼굴 검출과 인물 분리는 Google MediaPipe Tasks Vision ${MP_VERSION}과 공식 모델(BlazeFace short range, Selfie Segmenter)을 씁니다. 글꼴은 Wanted Sans, 아이콘은 Lucide입니다.</p>`,
    [
      { org: 'Google AI Edge', title: 'MediaPipe Face Detector', url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector' },
      { org: 'Google AI Edge', title: 'MediaPipe Image Segmenter', url: 'https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter' },
      ...GLOBAL_SOURCES.slice(0, 2),
    ],
  );
}

function privacyPage() {
  return simplePage(
    '/privacy/',
    '개인정보처리방침',
    '반듯은 개인정보와 사진을 수집하지 않습니다. 사진은 브라우저 안에서만 처리되며 광고 쿠키를 사용할 예정입니다.',
    '개인정보처리방침',
    `<p class="meta">시행일 ${CHECKED_ON}</p>
    <h2>1. 수집하는 개인정보</h2>
    <p>반듯은 <strong>어떤 개인정보도 수집하지 않습니다.</strong> 회원가입, 로그인, 결제 기능이 없고, 이용자가 올린 사진과 얼굴 인식 결과를 서버로 보내거나 저장하지 않습니다.</p>
    <h2>2. 사진 처리 방식</h2>
    <p>사진은 이용자 기기의 브라우저 메모리 안에서만 처리되고, 페이지를 닫으면 사라집니다. 저장 버튼을 누르면 결과 파일이 이용자 기기에 내려받아질 뿐 다른 곳으로 전송되지 않습니다.</p>
    <h2>3. 브라우저에 저장하는 정보</h2>
    <p>마지막으로 고른 <strong>규격 이름</strong>(예: passport) 하나만 브라우저 localStorage에 저장합니다. 브라우저 설정에서 언제든 지울 수 있습니다.</p>
    <h2>4. 외부에서 내려받는 파일</h2>
    <ul>
      <li><code>cdn.jsdelivr.net</code>: 글꼴(Wanted Sans)과 얼굴 인식 라이브러리(MediaPipe)</li>
      <li><code>storage.googleapis.com</code>: 얼굴 인식과 배경 분리 모델 파일</li>
    </ul>
    <p>이 주소들에는 파일 요청에 따른 일반 접속 정보(IP 주소, 브라우저 종류 등)가 전달될 수 있으며 각 서비스의 정책을 따릅니다. 사진은 전달되지 않습니다.</p>
    <h2>5. 광고와 쿠키</h2>
    <p>반듯은 운영비 마련을 위해 <strong>광고(예: Google 애드센스)를 사용할 예정</strong>입니다. 광고가 도입되면 광고 제공자가 쿠키로 맞춤 광고를 보여 주거나 성과를 측정할 수 있습니다. 도입 시 이 방침을 고치고 동의 절차를 안내합니다. 쿠키는 브라우저 설정에서 거부하거나 지울 수 있습니다.</p>
    <h2>6. 문의</h2>
    <p>개인정보 관련 문의: <a href="mailto:contact@example.com">contact@example.com</a></p>`,
    GLOBAL_SOURCES.slice(0, 1),
  );
}

function termsPage() {
  return simplePage(
    '/terms/',
    '이용약관과 면책',
    '반듯 이용약관과 면책 조항입니다. 자동 판정은 참고용이며 사진 접수 여부는 발급 기관이 결정합니다.',
    '이용약관과 면책',
    `<p class="meta">시행일 ${CHECKED_ON}</p>
    <h2>1. 서비스</h2>
    <p>반듯은 이용자가 올린 사진을 증명사진 규격에 맞게 자르고 인화용 파일을 만드는 무료 웹 도구입니다. 가입 없이 이용할 수 있습니다.</p>
    <h2>2. 판정 결과는 참고용입니다</h2>
    <p>규격 판정은 얼굴 위치를 추정해 계산한 결과이며 실제와 몇 mm 차이 날 수 있습니다. 사진의 접수와 반려는 발급 기관이 판단합니다. 반듯은 판정 결과나 사진 사용으로 생긴 반려, 재촬영, 일정 지연, 비용에 책임을 지지 않습니다.</p>
    <h2>3. 규격 정보</h2>
    <p>규격 수치는 각 페이지의 공식 출처를 ${CHECKED_ON}에 확인한 것입니다. 기관이 규정을 바꾸면 달라질 수 있으니 제출 전 기관 안내를 확인하세요. ‘확인 필요’로 표시한 값은 공식 원문으로 확정하지 못한 값입니다.</p>
    <h2>4. 이용자의 책임</h2>
    <ul>
      <li>본인 또는 사용 권한이 있는 사람의 사진만 사용하세요.</li>
      <li>신분을 속이거나 다른 사람을 사칭하는 데 쓰면 안 됩니다.</li>
      <li>공식 서류용 사진에 보정하거나 합성한 사진을 제출하지 마세요.</li>
    </ul>
    <h2>5. 서비스 변경</h2>
    <p>반듯은 기능을 바꾸거나 중단할 수 있으며, 광고를 게재할 수 있습니다.</p>
    <h2>6. 외부 링크</h2>
    <p>출처로 연결한 외부 사이트의 내용과 정책은 해당 기관이 책임집니다.</p>`,
    GLOBAL_SOURCES,
  );
}

function contactPage() {
  return simplePage(
    '/contact/',
    '문의',
    '반듯에 규격 오류 제보, 기능 제안, 광고와 제휴 문의를 보내 주세요.',
    '문의',
    `<p>규격이 바뀌었거나 수치가 틀린 곳을 발견하면 알려 주세요. 공식 출처 주소를 함께 보내 주시면 빠르게 확인합니다.</p>
    <p class="contact-mail"><a href="mailto:contact@example.com">contact@example.com</a></p>
    <ul>
      <li>규격 오류 제보: 규격 이름, 틀린 내용, 공식 출처 주소</li>
      <li>기능 제안과 불편 사항: 사용한 기기와 브라우저</li>
      <li>광고와 제휴 문의</li>
    </ul>
    <p class="meta">사진 파일은 보내지 마세요. 반듯은 사진을 받지 않습니다.</p>`,
    GLOBAL_SOURCES,
  );
}

function notFoundPage() {
  const body = `<article class="doc doc-text"><header class="doc-head"><h1>페이지를 찾을 수 없습니다</h1><p class="lead">주소가 바뀌었거나 없는 페이지입니다.</p></header><div class="btn-row"><a class="btn btn-primary btn-lg" href="/">증명사진 만들기</a><a class="btn btn-lg" href="/guide/">규격 가이드</a></div></article>`;
  return { file: join(DIST, '404.html'), html: layout({ path: '/404.html', title: '페이지를 찾을 수 없음 | 반듯', description: '요청한 페이지가 없습니다.', body }) };
}

// ---------- 실행 ----------
async function copyDir(from, to, filter = () => true) {
  await mkdir(to, { recursive: true });
  for (const name of await readdir(from)) {
    const src = join(from, name);
    const dst = join(to, name);
    if ((await stat(src)).isDirectory()) await copyDir(src, dst, filter);
    else if (filter(name)) await copyFile(src, dst);
  }
}

async function main() {
  await rm(DIST, { recursive: true, force: true });
  const outputs = [
    homePage(),
    guideIndexPage(),
    ...SPECS.map(guidePage),
    printGuidePage(),
    aboutPage(),
    privacyPage(),
    termsPage(),
    contactPage(),
  ];
  for (const o of outputs) {
    await mkdir(dirname(o.file), { recursive: true });
    await writeFile(o.file, o.html);
  }
  const nf = notFoundPage();
  await writeFile(nf.file, nf.html);

  await copyDir(join(ROOT, 'src/assets'), join(DIST, 'assets'));
  await copyDir(join(ROOT, 'src/app'), join(DIST, 'assets/js'), (n) => n.endsWith('.js'));
  await copyDir(join(ROOT, 'src/lib'), join(DIST, 'assets/js/lib'), (n) => n.endsWith('.js'));

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${CHECKED_ON}</lastmod></url>`).join('\n')}
</urlset>
`;
  await writeFile(join(DIST, 'sitemap.xml'), sitemap);
  await writeFile(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
  console.log(`built ${pages.length} pages (+404) → dist/`);
  for (const p of pages) console.log('  ' + p);
  console.log(`sheet 4x6 @300dpi: ${mmToPx(101.6)}×${mmToPx(152.4)}px`);
}

await main();
