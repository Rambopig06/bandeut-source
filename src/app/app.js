// 반듯 증명사진 편집기 (화면 처리 담당). 계산과 판정은 lib/geometry.js 에 있음.
import { SPECS, GROUPS, getSpec, DEFAULT_SPEC_ID } from './lib/specs.js';
import {
  outputSizePx,
  imageToFrame,
  frameToImage,
  panBy,
  zoomAt,
  rotateAt,
  coverFit,
  estimateFace,
  guideTargets,
  autoFit,
  evaluate,
  verdict,
  sourcePixelRatio,
  layoutSheet,
  SHEET_4X6,
  SHEET_PRESETS,
  mmToPx,
  mmToPxExact,
  setJpegDpi,
  confidenceToAlpha,
  maskNeedsInvert,
  maskMeanAt,
  fileName,
} from './lib/geometry.js';
import { detectFace, segmentPerson } from './detector.js';
import { icon } from './icons.js';

const $ = (sel) => document.querySelector(sel);
const MAX_WORK_SIDE = 3000;
const STORE_KEY = 'bandeut:lastSpec';
const DEG = Math.PI / 180;

const root = $('#maker');
if (root) init();

function init() {
  const el = {
    specSelect: $('#spec-select'),
    specField: $('#spec-field'),
    specSlot: $('#spec-slot'),
    specInfo: $('#spec-info'),
    stepUpload: $('#step-upload'),
    stepAdjust: $('#step-adjust'),
    stepSave: $('#step-save'),
    drop: $('#drop-zone'),
    fileInput: $('#file-input'),
    cameraInput: $('#camera-input'),
    btnPick: $('#btn-pick'),
    btnCamera: $('#btn-camera'),
    uploadError: $('#upload-error'),
    canvas: $('#editor'),
    editorWrap: $('#editor-wrap'),
    zoom: $('#zoom-range'),
    rotate: $('#rotate-range'),
    rotateOut: $('#rotate-value'),
    btnAuto: $('#btn-autofit'),
    btnChange: $('#btn-change-photo'),
    status: $('#detect-status'),
    bgToggle: $('#bg-toggle'),
    bgNote: $('#bg-note'),
    checklist: $('#checklist'),
    verdict: $('#verdict'),
    readout: $('#readout'),
    manual: $('#manual-checks'),
    panel: $('#panel'),
    panelHead: $('#panel-head'),
    sheetToggle: $('#sheet-toggle'),
    previewPhoto: $('#preview-photo'),
    previewSheet: $('#preview-sheet'),
    sheetInfo: $('#sheet-info'),
    btnSavePhoto: $('#btn-save-photo'),
    btnSaveSheet: $('#btn-save-sheet'),
    btnShare: $('#btn-share'),
    toastRegion: $('#toast-region'),
    netList: $('#net-list'),
  };

  const state = {
    spec: getSpec(initialSpecId()) || getSpec(DEFAULT_SPEC_ID),
    work: null,
    src: null,
    t: null,
    baseK: 1,
    det: null,
    face: null,
    faceSource: null,
    markersTouched: false,
    bgOn: false,
    processed: null,
    view: null,
    sheetMode: 'standard',
    loading: false,
    imageToken: 0,
    lastVerdict: null,
    lastHeadStatus: null,
  };

  const mobile = window.matchMedia('(max-width: 899px)');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // 디자인 토큰을 캔버스에서도 그대로 씀
  const css = getComputedStyle(document.documentElement);
  const tok = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const C = {
    stage: tok('--surface-2', '#f0f0f0'),
    ink: tok('--text', '#141414'),
    text2: tok('--text-2', '#4a4a4a'),
    text3: tok('--text-3', '#6b6b6b'),
    ok: tok('--ok', '#17784a'),
    warn: tok('--warn', '#9a5b00'),
    danger: tok('--danger', '#c42b1c'),
    white: tok('--gray-0', '#ffffff'),
    font: tok('--font', 'system-ui, sans-serif'),
  };

  // ---------- 규격 선택 ----------
  buildSpecSelect(el.specSelect, state.spec.id);
  el.specSelect.addEventListener('change', () => setSpec(el.specSelect.value));
  renderSpecInfo();
  renderManualChecks();
  updateBgControl();

  function initialSpecId() {
    const q = new URLSearchParams(location.search).get('spec');
    if (q && getSpec(q)) return q;
    try {
      const saved = localStorage.getItem(STORE_KEY);
      if (saved && getSpec(saved)) return saved;
    } catch {
      /* localStorage 를 못 쓰는 환경 */
    }
    return DEFAULT_SPEC_ID;
  }

  function setSpec(id) {
    const spec = getSpec(id);
    if (!spec) return;
    const prevBasis = state.spec.head.basis;
    state.spec = spec;
    try {
      localStorage.setItem(STORE_KEY, id);
    } catch {
      /* 무시 */
    }
    const url = new URL(location.href);
    url.searchParams.set('spec', id);
    history.replaceState(null, '', url);
    renderSpecInfo();
    renderManualChecks();
    if (spec.bgEdit === 'forbidden' && state.bgOn) setBackground(false);
    updateBgControl();
    if (!state.work) return;
    if (state.faceSource === 'auto' && state.det && !state.markersTouched && prevBasis !== spec.head.basis) {
      state.face = estimateFace(state.det, spec.head.basis);
    }
    fitToFace();
    requestDraw();
  }

  function renderSpecInfo() {
    const s = state.spec;
    const head = s.head;
    const out = outputSizePx(s);
    const ref = ' <span class="ref-mark">참고</span>';
    const rows = [
      ['크기', `${fmtMm(s.widthMm)} × ${fmtMm(s.heightMm)} mm`],
      ['머리 길이', `${fmtMm(head.min)}~${fmtMm(head.max)} mm${head.official ? '' : ref}`],
    ];
    if (s.eyeFromBottom) rows.push(['눈 높이', `아래에서 ${fmtMm(s.eyeFromBottom.min)}~${fmtMm(s.eyeFromBottom.max)} mm`]);
    if (s.headWidth) rows.push(['머리 너비', `${fmtMm(s.headWidth.min)}~${fmtMm(s.headWidth.max)} mm`]);
    rows.push(['배경', `${s.background.label}${s.background.official ? '' : ref}`]);
    rows.push(['저장 파일', `${out.width} × ${out.height} px`]);
    if (s.digital) rows.push(['온라인 제출', `JPG ${s.digital.maxKB}KB 이하`]);
    rows.push(['촬영 시점', s.recency]);
    el.specInfo.innerHTML = `<dl class="spec-facts">${rows
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join('')}</dl><a class="spec-link" href="/guide/${s.id}/">${s.name} 규격 자세히 보기</a>`;
  }

  function renderManualChecks() {
    const s = state.spec;
    const items = [
      `배경: ${s.background.label}, 그림자와 무늬 없음`,
      `촬영 시점: ${s.recency}`,
      '정면을 보고 입을 다문 무표정, 얼굴이 기울지 않음',
      s.id === 'us-visa' ? '안경을 벗고 찍음' : '색안경과 컬러렌즈 없음, 안경 렌즈에 빛 반사 없음',
      '머리카락이 눈과 눈썹을 가리지 않음, 모자와 머플러 없음',
      '보정 앱, 필터, AI 편집을 쓰지 않은 원본 사진',
    ];
    el.manual.innerHTML = items
      .map((t, i) => `<li><label><input type="checkbox" class="check-input" id="mc-${i}"><span>${t}</span></label></li>`)
      .join('');
  }

  // ---------- 사진 불러오기 ----------
  el.btnPick.addEventListener('click', () => el.fileInput.click());
  el.btnCamera.addEventListener('click', () => el.cameraInput.click());
  el.btnChange.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', () => handleFiles(el.fileInput.files));
  el.cameraInput.addEventListener('change', () => handleFiles(el.cameraInput.files));
  ['dragenter', 'dragover'].forEach((ev) =>
    el.drop.addEventListener(ev, (e) => {
      e.preventDefault();
      el.drop.classList.add('is-over');
    }),
  );
  ['dragleave', 'drop'].forEach((ev) =>
    el.drop.addEventListener(ev, (e) => {
      e.preventDefault();
      el.drop.classList.remove('is-over');
    }),
  );
  el.drop.addEventListener('drop', (e) => handleFiles(e.dataTransfer && e.dataTransfer.files));
  el.drop.addEventListener('click', (e) => {
    if (!e.target.closest('button')) el.fileInput.click();
  });

  async function handleFiles(files) {
    const file = files && files[0];
    el.fileInput.value = '';
    el.cameraInput.value = '';
    if (!file) return;
    showUploadError('');
    if (file.type && !file.type.startsWith('image/')) {
      failUpload('이미지 파일만 열 수 있습니다. JPG나 PNG 사진을 고르세요.');
      return;
    }
    let work;
    try {
      work = await decodeToCanvas(file);
    } catch {
      const heic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name || '');
      failUpload(
        heic
          ? '이 브라우저는 HEIC 사진을 열지 못합니다. 휴대폰에서 바로 올리거나 JPG로 바꿔 올리세요.'
          : '사진을 열지 못했습니다. 다른 사진으로 다시 시도하세요.',
      );
      return;
    }
    const token = ++state.imageToken;
    state.work = work;
    state.src = work;
    state.processed = null;
    state.bgOn = false;
    el.bgToggle.checked = false;
    state.det = null;
    state.face = null;
    state.faceSource = null;
    state.markersTouched = false;
    state.lastVerdict = null;
    state.lastHeadStatus = null;
    state.t = coverFit(state.spec, work.width, work.height);
    state.baseK = state.t.k;
    await enterEdit();
    updateBgControl();
    layoutView();
    syncControls();
    setLoading(true);
    requestDraw();

    setStatus('얼굴을 찾는 중입니다. 처음에는 인식 모델(약 15MB)을 내려받습니다.', 'busy');
    try {
      const det = await detectFace(work, work.width, work.height);
      if (token !== state.imageToken) return;
      if (det) {
        state.det = det;
        state.face = estimateFace(det, state.spec.head.basis);
        state.faceSource = 'auto';
        fitToFace();
        setStatus('얼굴을 찾아 자동으로 맞췄습니다. 표시선이 실제와 다르면 오른쪽 손잡이로 고치세요.', 'ok');
      } else {
        startManual('얼굴을 찾지 못했습니다. 사진을 옮겨 가이드에 맞추고, 정수리와 턱 손잡이를 실제 위치로 옮기세요.');
      }
    } catch {
      if (token !== state.imageToken) return;
      startManual('인식 기능을 불러오지 못했습니다. 사진을 옮겨 가이드에 맞추고, 정수리와 턱 손잡이를 옮기세요.');
    }
    setLoading(false);
    requestDraw();
    updateNetList();
  }

  function failUpload(msg) {
    if (state.work) toast(msg, 'error');
    else showUploadError(msg);
  }

  // 업로드 화면 → 편집 화면 (가능하면 View Transition)
  async function enterEdit() {
    if (root.dataset.stage === 'edit') return;
    const apply = () => {
      if (root.dataset.stage === 'edit') return;
      el.specSlot.appendChild(el.specField);
      root.dataset.stage = 'edit';
      document.body.classList.add('is-editing');
      el.stepUpload.hidden = true;
      el.stepAdjust.hidden = false;
      el.stepSave.hidden = false;
      window.scrollTo(0, 0);
    };
    if (document.startViewTransition && !reduceMotion.matches && document.visibilityState === 'visible') {
      try {
        const vt = document.startViewTransition(apply);
        vt.ready.catch(() => {});
        vt.finished.catch(() => {});
        await vt.updateCallbackDone;
      } catch {
        apply();
      }
    } else {
      apply();
    }
  }

  function startManual(message) {
    const g = guideTargets(state.spec);
    const W = state.spec.widthMm;
    state.face = {
      crown: frameToImage(state.t, state.spec, { x: W / 2, y: g.crownTarget }),
      chin: frameToImage(state.t, state.spec, { x: W / 2, y: g.chinTarget }),
      eyeMid: null,
      headWidthPx: null,
    };
    state.faceSource = 'manual';
    state.markersTouched = false;
    setStatus(message, 'warn');
  }

  async function decodeToCanvas(file) {
    let bitmap = null;
    if ('createImageBitmap' in window) {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch {
        bitmap = null;
      }
    }
    let srcW;
    let srcH;
    let source;
    if (bitmap) {
      source = bitmap;
      srcW = bitmap.width;
      srcH = bitmap.height;
    } else {
      const url = URL.createObjectURL(file);
      try {
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = url;
        });
        srcW = source.naturalWidth;
        srcH = source.naturalHeight;
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    }
    if (!srcW || !srcH) throw new Error('empty image');
    const scale = Math.min(1, MAX_WORK_SIDE / Math.max(srcW, srcH));
    const c = document.createElement('canvas');
    c.width = Math.round(srcW * scale);
    c.height = Math.round(srcH * scale);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, c.width, c.height);
    if (bitmap && bitmap.close) bitmap.close();
    return c;
  }

  function showUploadError(msg) {
    el.uploadError.innerHTML = msg ? `${icon('circle-alert', { size: 18 })}<span></span>` : '';
    if (msg) el.uploadError.querySelector('span').textContent = msg;
    el.uploadError.hidden = !msg;
  }

  // ---------- 맞춤 ----------
  function fitToFace() {
    if (!state.work) return;
    if (state.face && (state.faceSource === 'auto' || state.markersTouched)) {
      state.t = autoFit(state.spec, state.face);
      state.baseK = state.t.k;
    } else if (state.face && state.faceSource === 'manual') {
      // 수동 모드: 현재 위치 유지, 새 규격 틀에 맞게 최소 확대만 보장
      const cover = coverFit(state.spec, state.work.width, state.work.height);
      if (state.t.k < cover.k) state.t = { ...state.t, k: cover.k };
      const g = guideTargets(state.spec);
      const W = state.spec.widthMm;
      if (!state.markersTouched) {
        state.face.crown = frameToImage(state.t, state.spec, { x: W / 2, y: g.crownTarget });
        state.face.chin = frameToImage(state.t, state.spec, { x: W / 2, y: g.chinTarget });
      }
      state.baseK = cover.k;
    } else {
      state.t = coverFit(state.spec, state.work.width, state.work.height);
      state.baseK = state.t.k;
    }
    layoutView();
    syncControls();
  }

  el.btnAuto.addEventListener('click', () => {
    if (!state.work) return;
    if (state.face && (state.faceSource === 'auto' || state.markersTouched)) {
      state.t = autoFit(state.spec, state.face);
      state.baseK = state.t.k;
    } else {
      state.t = coverFit(state.spec, state.work.width, state.work.height);
      state.baseK = state.t.k;
      if (state.faceSource === 'manual') startManual(el.status.textContent);
    }
    syncControls();
    requestDraw();
  });

  // ---------- 편집 화면 ----------
  const ctx = el.canvas.getContext('2d');

  function layoutView() {
    const s = state.spec;
    const padMm = Math.max(s.widthMm, s.heightMm) * 0.26;
    const viewW = s.widthMm + padMm * 2;
    const viewH = s.heightMm + padMm * 2;
    const cs = getComputedStyle(el.editorWrap);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const wrapW = Math.max(220, el.editorWrap.clientWidth - padX);
    const wrapH = Math.max(240, el.editorWrap.clientHeight - padY);
    let cssW = Math.min(wrapW, 820);
    let cssH = (cssW * viewH) / viewW;
    if (cssH > wrapH) {
      cssH = wrapH;
      cssW = (cssH * viewW) / viewH;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    el.canvas.style.width = `${Math.round(cssW)}px`;
    el.canvas.style.height = `${Math.round(cssH)}px`;
    el.canvas.width = Math.round(cssW * dpr);
    el.canvas.height = Math.round(cssH * dpr);
    state.view = { padMm, ppm: cssW / viewW, cssW, cssH, dpr };
  }

  let drawQueued = false;
  function requestDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => {
      drawQueued = false;
      draw();
      scheduleOutputs();
    });
  }

  function applyTransform(c, t, spec) {
    c.translate(spec.widthMm / 2, spec.heightMm / 2);
    c.rotate(t.theta);
    c.scale(t.k, t.k);
    c.translate(-t.cx, -t.cy);
  }

  function frameToCss(q) {
    const v = state.view;
    return { x: (q.x + v.padMm) * v.ppm, y: (q.y + v.padMm) * v.ppm };
  }

  function cssToFrame(p) {
    const v = state.view;
    return { x: p.x / v.ppm - v.padMm, y: p.y / v.ppm - v.padMm };
  }

  const crisp = (n) => Math.round(n) + 0.5;

  function draw() {
    if (!state.work || !state.view) return;
    const s = state.spec;
    const v = state.view;
    const W = s.widthMm;
    const H = s.heightMm;
    ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    ctx.fillStyle = C.stage;
    ctx.fillRect(0, 0, v.cssW, v.cssH);

    // 사진 (틀 밖도 흐리게 보이도록 전체를 그림)
    ctx.save();
    ctx.translate(v.padMm * v.ppm, v.padMm * v.ppm);
    ctx.scale(v.ppm, v.ppm);
    ctx.fillStyle = s.background.color;
    ctx.fillRect(0, 0, W, H);
    applyTransform(ctx, state.t, s);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.src, 0, 0);
    ctx.restore();

    const f0 = frameToCss({ x: 0, y: 0 });
    const f1 = frameToCss({ x: W, y: H });
    const fw = f1.x - f0.x;
    const fh = f1.y - f0.y;

    // 틀 밖은 작업대 색으로 덮음
    ctx.save();
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = C.stage;
    ctx.beginPath();
    ctx.rect(0, 0, v.cssW, v.cssH);
    ctx.rect(f0.x, f0.y, fw, fh);
    ctx.fill('evenodd');
    ctx.restore();

    const g = guideTargets(s);
    const yOf = (mm) => frameToCss({ x: 0, y: mm }).y;

    // 허용 범위 띠 (아주 옅게)
    ctx.save();
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = C.ink;
    for (const band of [g.crownBand, g.chinBand]) {
      ctx.fillRect(f0.x, yOf(band[0]), fw, Math.max(1, yOf(band[1]) - yOf(band[0])));
    }
    ctx.restore();

    // 가이드선: 흰 선 위에 짙은 점선 (어떤 사진 위에서도 보이게)
    const guideLine = (y, dash) => {
      const yy = crisp(yOf(y));
      ctx.save();
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = C.white;
      ctx.beginPath();
      ctx.moveTo(f0.x, yy);
      ctx.lineTo(f1.x, yy);
      ctx.stroke();
      ctx.globalAlpha = 0.75;
      ctx.strokeStyle = C.ink;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(f0.x, yy);
      ctx.lineTo(f1.x, yy);
      ctx.stroke();
      ctx.restore();
    };
    for (const y of [...g.crownBand, ...g.chinBand]) guideLine(y, [4, 3]);
    for (const y of g.eyeBand) guideLine(y, [1, 3]);

    // 세로 가운데선
    ctx.save();
    const cxLine = crisp(f0.x + fw / 2);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = C.white;
    ctx.beginPath();
    ctx.moveTo(cxLine, f0.y);
    ctx.lineTo(cxLine, f1.y);
    ctx.stroke();
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = C.ink;
    ctx.setLineDash([1, 4]);
    ctx.beginPath();
    ctx.moveTo(cxLine, f0.y);
    ctx.lineTo(cxLine, f1.y);
    ctx.stroke();
    ctx.restore();

    // 틀 테두리
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1;
    ctx.strokeRect(crisp(f0.x) - 1, crisp(f0.y) - 1, Math.round(fw) + 1, Math.round(fh) + 1);

    // 왼쪽 눈금자 (1mm, 5mm, 10mm)
    ctx.save();
    ctx.strokeStyle = C.text3;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const fine = v.ppm >= 3;
    for (let mm = 0; mm <= Math.floor(H + 1e-6); mm++) {
      const isTen = mm % 10 === 0;
      const isFive = mm % 5 === 0;
      if (!fine && !isFive) continue;
      const len = isTen ? 8 : isFive ? 5 : 3;
      const y = crisp(yOf(mm));
      ctx.moveTo(f0.x - 2, y);
      ctx.lineTo(f0.x - 2 - len, y);
    }
    ctx.stroke();
    ctx.restore();

    // 눈금자 옆 범위 표시와 이름
    const rulerX = f0.x - 14;
    const bandMark = (band, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(rulerX - 1, yOf(band[0]), 2, Math.max(2, yOf(band[1]) - yOf(band[0])));
    };
    bandMark(g.crownBand, C.ink);
    bandMark(g.chinBand, C.ink);
    bandMark(g.eyeBand, C.text3);
    ctx.font = `600 12px ${C.font}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const label = (text, band, color) => {
      ctx.fillStyle = color;
      ctx.fillText(text, rulerX - 6, (yOf(band[0]) + yOf(band[1])) / 2);
    };
    label('정수리', g.crownBand, C.text2);
    label('눈', g.eyeBand, C.text3);
    label('턱', g.chinBand, C.text2);

    // 아래: 틀 크기
    ctx.font = `500 12px ${C.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.text3;
    ctx.fillText(`${fmtMm(W)} × ${fmtMm(H)} mm`, f0.x + fw / 2, f1.y + 8);

    // 정수리·턱 표시선과 손잡이, 머리 길이 치수
    if (state.face) {
      const items = currentItems();
      const head = items.find((i) => i.id === 'head');
      const color = !head ? C.ink : head.status === 'pass' ? C.ok : head.status === 'fail' ? C.danger : C.warn;
      const ys = {};
      for (const which of ['crown', 'chin']) {
        const y = crisp(frameToCss(imageToFrame(state.t, s, state.face[which])).y);
        ys[which] = y;
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = C.white;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(f0.x, y);
        ctx.lineTo(f1.x + 6, y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(f0.x, y);
        ctx.lineTo(f1.x + 6, y);
        ctx.stroke();
        const tab = markerTabRect(y);
        ctx.fillStyle = color;
        roundRect(ctx, tab.x, tab.y, tab.w, tab.h, 4);
        ctx.fill();
        ctx.fillStyle = C.white;
        ctx.font = `600 12px ${C.font}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(which === 'crown' ? '정수리' : '턱', tab.x + tab.w / 2, tab.y + tab.h / 2 + 0.5);
        ctx.restore();
      }
      // 치수선
      const dx = crisp(f1.x + 7);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(dx, ys.crown);
      ctx.lineTo(dx, ys.chin);
      ctx.stroke();
      if (head && typeof head.value === 'number' && Math.abs(ys.chin - ys.crown) > 40) {
        ctx.fillStyle = color;
        ctx.font = `700 13px ${C.font}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const midY = (ys.crown + ys.chin) / 2;
        ctx.fillText(fmtMm(Math.round(head.value * 10) / 10), dx + 6, midY - 8);
        ctx.font = `500 12px ${C.font}`;
        ctx.fillText('mm', dx + 6, midY + 8);
      }
      ctx.restore();
    }
  }

  function markerTabRect(y) {
    const v = state.view;
    const right = (state.spec.widthMm + v.padMm) * v.ppm;
    const room = v.padMm * v.ppm - 18;
    const w = Math.max(36, Math.min(52, room));
    return { x: right + 14, y: y - 12, w, h: 24 };
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // ---------- 조작 (마우스, 터치) ----------
  const pointers = new Map();
  let drag = null;

  function localPos(e) {
    const r = el.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function hitMarker(p) {
    if (!state.face) return null;
    let best = null;
    for (const which of ['crown', 'chin']) {
      const y = frameToCss(imageToFrame(state.t, state.spec, state.face[which])).y;
      const tab = markerTabRect(y);
      if (p.x >= tab.x - 14 && p.x <= tab.x + tab.w + 10 && Math.abs(p.y - y) <= 18) {
        const d = Math.abs(p.y - y);
        if (!best || d < best.d) best = { which, d };
      }
    }
    return best ? best.which : null;
  }

  el.canvas.addEventListener('pointerdown', (e) => {
    if (!state.work) return;
    el.canvas.setPointerCapture(e.pointerId);
    const p = localPos(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      const m = hitMarker(p);
      drag = m ? { type: 'marker', which: m } : { type: 'pan', last: p };
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      drag = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
    e.preventDefault();
  });

  el.canvas.addEventListener('pointermove', (e) => {
    if (!state.work) return;
    const p = localPos(e);
    if (!pointers.has(e.pointerId)) {
      el.canvas.style.cursor = hitMarker(p) ? 'ns-resize' : '';
      return;
    }
    pointers.set(e.pointerId, p);
    if (!drag) return;
    const v = state.view;
    if (drag.type === 'pan') {
      const dx = (p.x - drag.last.x) / v.ppm;
      const dy = (p.y - drag.last.y) / v.ppm;
      state.t = panBy(state.t, dx, dy);
      drag.last = p;
    } else if (drag.type === 'marker') {
      const which = drag.which;
      const fp = imageToFrame(state.t, state.spec, state.face[which]);
      const fy = Math.max(-v.padMm, Math.min(state.spec.heightMm + v.padMm, cssToFrame(p).y));
      state.face[which] = frameToImage(state.t, state.spec, { x: fp.x, y: fy });
      state.markersTouched = true;
    } else if (drag.type === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (drag.dist > 0) {
        const f = dist / drag.dist;
        state.t = zoomAt(state.t, state.spec, cssToFrame(mid), clampK(state.t.k * f));
      }
      state.t = panBy(state.t, (mid.x - drag.mid.x) / v.ppm, (mid.y - drag.mid.y) / v.ppm);
      drag.dist = dist;
      drag.mid = mid;
    }
    syncControls();
    requestDraw();
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [p] = [...pointers.values()];
      drag = { type: 'pan', last: p };
    } else if (pointers.size === 0) {
      drag = null;
    }
  };
  el.canvas.addEventListener('pointerup', endPointer);
  el.canvas.addEventListener('pointercancel', endPointer);

  el.canvas.addEventListener(
    'wheel',
    (e) => {
      if (!state.work) return;
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0015);
      state.t = zoomAt(state.t, state.spec, cssToFrame(localPos(e)), clampK(state.t.k * f));
      syncControls();
      requestDraw();
    },
    { passive: false },
  );

  el.canvas.addEventListener('keydown', (e) => {
    if (!state.work) return;
    const step = e.shiftKey ? 2 : 0.5;
    const center = { x: state.spec.widthMm / 2, y: state.spec.heightMm / 2 };
    let handled = true;
    switch (e.key) {
      case 'ArrowLeft':
        state.t = panBy(state.t, -step, 0);
        break;
      case 'ArrowRight':
        state.t = panBy(state.t, step, 0);
        break;
      case 'ArrowUp':
        state.t = panBy(state.t, 0, -step);
        break;
      case 'ArrowDown':
        state.t = panBy(state.t, 0, step);
        break;
      case '+':
      case '=':
        state.t = zoomAt(state.t, state.spec, center, clampK(state.t.k * 1.03));
        break;
      case '-':
      case '_':
        state.t = zoomAt(state.t, state.spec, center, clampK(state.t.k / 1.03));
        break;
      case '[':
        state.t = rotateAt(state.t, state.spec, center, clampTheta(state.t.theta - 0.5 * DEG));
        break;
      case ']':
        state.t = rotateAt(state.t, state.spec, center, clampTheta(state.t.theta + 0.5 * DEG));
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      syncControls();
      requestDraw();
    }
  });

  function clampK(k) {
    return Math.max(state.baseK * 0.35, Math.min(state.baseK * 6, k));
  }

  function clampTheta(th) {
    return Math.max(-15 * DEG, Math.min(15 * DEG, th));
  }

  el.zoom.addEventListener('input', () => {
    const k = state.baseK * Math.pow(2, Number(el.zoom.value) / 100);
    const center = faceCenterFrame();
    state.t = zoomAt(state.t, state.spec, center, clampK(k));
    requestDraw();
  });

  el.rotate.addEventListener('input', () => {
    const th = clampTheta(Number(el.rotate.value) * DEG);
    state.t = rotateAt(state.t, state.spec, faceCenterFrame(), th);
    el.rotateOut.textContent = `${Number(el.rotate.value).toFixed(1)}°`;
    requestDraw();
  });

  function faceCenterFrame() {
    if (state.face) {
      const a = imageToFrame(state.t, state.spec, state.face.crown);
      const b = imageToFrame(state.t, state.spec, state.face.chin);
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
    return { x: state.spec.widthMm / 2, y: state.spec.heightMm / 2 };
  }

  function syncControls() {
    if (!state.t) return;
    const z = Math.round(100 * Math.log2(state.t.k / state.baseK));
    el.zoom.value = String(Math.max(Number(el.zoom.min), Math.min(Number(el.zoom.max), z)));
    const deg = state.t.theta / DEG;
    el.rotate.value = String(Math.round(deg * 10) / 10);
    el.rotateOut.textContent = `${(Math.round(deg * 10) / 10).toFixed(1)}°`;
  }

  window.addEventListener('resize', () => {
    if (!state.work) return;
    layoutView();
    requestDraw();
  });

  // 웹 글꼴이 늦게 오면 캔버스 글자를 다시 그림
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => state.work && requestDraw());

  function setStatus(msg, kind) {
    el.status.textContent = msg;
    el.status.dataset.kind = kind || '';
  }

  // ---------- 판정 ----------
  function currentItems() {
    const useFace = state.face && (state.faceSource === 'auto' || state.markersTouched) ? state.face : null;
    return evaluate(state.spec, state.t, useFace, state.work);
  }

  const VERDICT = {
    pass: { text: '규격 범위 안입니다', icon: 'check' },
    warn: { text: '확인할 항목이 있습니다', icon: 'triangle-alert' },
    fail: { text: '고칠 항목이 있습니다', icon: 'circle-alert' },
  };
  const STATUS_ICON = { pass: 'check', warn: 'triangle-alert', fail: 'x', info: 'info' };
  const STATUS_SR = { pass: '통과', warn: '확인 필요', fail: '수정 필요', info: '안내' };

  function setLoading(on) {
    state.loading = on;
    if (!on) return;
    el.verdict.dataset.kind = 'busy';
    el.verdict.innerHTML = '<span class="skeleton" aria-hidden="true"></span><span class="visually-hidden">얼굴을 찾는 중입니다</span>';
    el.readout.innerHTML = '<span class="skeleton" aria-hidden="true"></span>';
    el.checklist.classList.remove('is-entering');
    el.checklist.innerHTML = Array.from(
      { length: 5 },
      () => '<li class="skeleton-row" aria-hidden="true"><span class="check-ic"></span><span class="skeleton"></span><span class="skeleton short"></span><span class="skeleton wide"></span></li>',
    ).join('');
  }

  function renderChecklist() {
    if (state.loading) return;
    const items = currentItems();
    if (state.faceSource === 'manual' && state.markersTouched && state.spec.eyeFromBottom) {
      items.push({ id: 'eye-manual', label: '눈 높이', status: 'info', valueText: '직접 확인', detail: '수동 모드에서는 눈이 점선 범위 안에 있는지 직접 확인하세요.' });
    }
    const v = verdict(items);
    const firstRender = state.lastVerdict === null;
    if (v !== state.lastVerdict) {
      el.verdict.dataset.kind = v;
      el.verdict.innerHTML = `${icon(VERDICT[v].icon, { size: 22 })}<span>${VERDICT[v].text}</span>`;
      if (!firstRender && !reduceMotion.matches) replayClass(el.verdict, 'is-changed');
      state.lastVerdict = v;
    }
    const head = items.find((i) => i.id === 'head');
    if (head) {
      el.readout.dataset.status = head.status;
      el.readout.innerHTML = `머리 길이 <strong>${head.valueText}</strong> <span class="num">(${fmtMm(state.spec.head.min)}~${fmtMm(state.spec.head.max)})</span>`;
      if (state.lastHeadStatus !== null && head.status !== state.lastHeadStatus) replayClass(el.readout, 'is-changed');
      state.lastHeadStatus = head.status;
    } else {
      el.readout.dataset.status = '';
      el.readout.textContent = '머리 길이는 표시선을 옮기면 계산합니다';
    }
    el.checklist.innerHTML = items
      .map(
        (i) =>
          `<li data-status="${i.status}"><span class="check-ic">${icon(STATUS_ICON[i.status])}</span><span class="check-label">${i.label}<span class="visually-hidden">, ${STATUS_SR[i.status]}</span></span><span class="check-val">${i.valueText || ''}</span><span class="check-note">${i.detail}${
            i.official === false ? ' 공식 수치가 아닌 참고 기준입니다.' : ''
          }</span></li>`,
      )
      .join('');
    if (firstRender) {
      replayClass(el.checklist, 'is-entering');
      setTimeout(() => el.checklist.classList.remove('is-entering'), 600);
    }
  }

  function replayClass(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }

  // ---------- 배경 흰색 (베타) ----------
  function updateBgControl() {
    const s = state.spec;
    const forbidden = s.bgEdit === 'forbidden';
    el.bgToggle.disabled = forbidden || !state.work;
    el.bgNote.textContent = forbidden ? `${s.name} 규격에서는 쓸 수 없습니다. ${s.bgEditNote}` : s.bgEditNote;
    el.bgNote.dataset.kind = forbidden ? 'forbidden' : '';
  }

  el.bgToggle.addEventListener('change', () => setBackground(el.bgToggle.checked));

  async function setBackground(on) {
    if (!state.work) return;
    if (!on) {
      state.bgOn = false;
      el.bgToggle.checked = false;
      state.src = state.work;
      requestDraw();
      return;
    }
    if (state.spec.bgEdit === 'forbidden') {
      el.bgToggle.checked = false;
      return;
    }
    if (!state.processed) {
      el.bgToggle.disabled = true;
      setStatus('배경을 분리하는 중입니다. 처음에는 모델을 내려받습니다.', 'busy');
      const token = state.imageToken;
      try {
        const seg = await segmentPerson(state.work, state.work.width, state.work.height);
        if (token !== state.imageToken) return;
        state.processed = composeWhite(state.work, seg);
        setStatus('배경을 흰색으로 바꿨습니다(베타). 머리카락 가장자리가 어색하면 끄고 흰 벽 앞에서 다시 찍으세요.', 'ok');
      } catch (err) {
        el.bgToggle.checked = false;
        el.bgToggle.disabled = false;
        setStatus(
          err && err.message === 'no-person'
            ? '사진에서 사람을 또렷하게 찾지 못해 배경을 바꾸지 않았습니다. 흰 벽 앞에서 다시 찍은 사진을 쓰세요.'
            : '배경 분리 기능을 불러오지 못했습니다. 흰 벽 앞에서 찍은 사진을 쓰세요.',
          'warn',
        );
        return;
      }
      el.bgToggle.disabled = false;
    }
    if (!el.bgToggle.checked) return;
    state.bgOn = true;
    state.src = state.processed;
    requestDraw();
  }

  function composeWhite(work, seg) {
    let data = seg.data;
    const point = state.face
      ? { x: ((state.face.crown.x + state.face.chin.x) / 2) * seg.scale, y: ((state.face.crown.y + state.face.chin.y) / 2) * seg.scale }
      : { x: seg.width / 2, y: seg.height * 0.4 };
    if (seg.kind !== 'person' && maskNeedsInvert(data, seg.width, seg.height, point)) data = data.map((v) => 1 - v);
    // 얼굴 자리가 사람으로 잡히지 않으면 분리 실패로 보고 원본을 유지
    if (maskMeanAt(data, seg.width, seg.height, point) < 0.5) throw new Error('no-person');
    const alpha = confidenceToAlpha(data);
    const small = document.createElement('canvas');
    small.width = seg.width;
    small.height = seg.height;
    const sctx = small.getContext('2d');
    const imgData = sctx.createImageData(seg.width, seg.height);
    for (let i = 0; i < alpha.length; i++) {
      imgData.data[i * 4 + 3] = alpha[i];
    }
    sctx.putImageData(imgData, 0, 0);

    const person = document.createElement('canvas');
    person.width = work.width;
    person.height = work.height;
    const pctx = person.getContext('2d');
    pctx.drawImage(work, 0, 0);
    pctx.globalCompositeOperation = 'destination-in';
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';
    if ('filter' in pctx) pctx.filter = `blur(${Math.max(1, Math.round(work.width / 1200))}px)`;
    pctx.drawImage(small, 0, 0, work.width, work.height);
    if ('filter' in pctx) pctx.filter = 'none';

    const out = document.createElement('canvas');
    out.width = work.width;
    out.height = work.height;
    const octx = out.getContext('2d');
    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);
    octx.drawImage(person, 0, 0);
    return out;
  }

  // ---------- 결과물 ----------
  let outputTimer = null;
  function scheduleOutputs() {
    renderChecklist();
    clearTimeout(outputTimer);
    outputTimer = setTimeout(renderPreviews, 220);
  }

  function renderPhotoCanvas() {
    const s = state.spec;
    const { width: w, height: h } = outputSizePx(s);
    let m = 1;
    const r = sourcePixelRatio(state.t);
    while (m * 2 <= r && m < 4 && w * h * m * m * 4 <= 16e6) m *= 2;
    let c = document.createElement('canvas');
    c.width = w * m;
    c.height = h * m;
    const cx = c.getContext('2d');
    cx.fillStyle = s.background.color;
    cx.fillRect(0, 0, c.width, c.height);
    cx.save();
    cx.scale(c.width / s.widthMm, c.height / s.heightMm);
    applyTransform(cx, state.t, s);
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(state.src, 0, 0);
    cx.restore();
    while (m > 1) {
      const n = document.createElement('canvas');
      n.width = c.width / 2;
      n.height = c.height / 2;
      const nx = n.getContext('2d');
      nx.imageSmoothingEnabled = true;
      nx.imageSmoothingQuality = 'high';
      nx.drawImage(c, 0, 0, n.width, n.height);
      c = n;
      m /= 2;
    }
    return c;
  }

  function currentLayout() {
    const preset = SHEET_PRESETS[state.sheetMode] || SHEET_PRESETS.standard;
    return layoutSheet({
      sheetWidthMm: SHEET_4X6.widthMm,
      sheetHeightMm: SHEET_4X6.heightMm,
      photoWidthMm: state.spec.widthMm,
      photoHeightMm: state.spec.heightMm,
      marginMm: preset.marginMm,
      gapMm: preset.gapMm,
    });
  }

  function renderSheetCanvas(photo) {
    const s = state.spec;
    const L = currentLayout();
    const c = document.createElement('canvas');
    c.width = mmToPx(L.sheetWidthMm);
    c.height = mmToPx(L.sheetHeightMm);
    const cx = c.getContext('2d');
    cx.fillStyle = '#ffffff';
    cx.fillRect(0, 0, c.width, c.height);
    for (const pos of L.positions) {
      cx.drawImage(photo, Math.round(mmToPxExact(pos.x)), Math.round(mmToPxExact(pos.y)), photo.width, photo.height);
    }
    if (L.marginMm > 0 && L.count > 0) {
      // 재단선 (가장자리 여백에만)
      cx.strokeStyle = '#9a9a9a';
      cx.lineWidth = 2;
      const xs = new Set();
      const ys = new Set();
      for (const pos of L.positions) {
        xs.add(pos.x);
        xs.add(pos.x + s.widthMm);
        ys.add(pos.y);
        ys.add(pos.y + s.heightMm);
      }
      const top = L.offsetY;
      const bottom = L.offsetY + L.usedH;
      const left = L.offsetX;
      const right = L.offsetX + L.usedW;
      cx.beginPath();
      for (const x of xs) {
        const X = Math.round(mmToPxExact(x));
        cx.moveTo(X, mmToPxExact(Math.max(0.5, top - 2.5)));
        cx.lineTo(X, mmToPxExact(top - 0.8));
        cx.moveTo(X, mmToPxExact(bottom + 0.8));
        cx.lineTo(X, mmToPxExact(Math.min(L.sheetHeightMm - 0.5, bottom + 2.5)));
      }
      for (const y of ys) {
        const Y = Math.round(mmToPxExact(y));
        cx.moveTo(mmToPxExact(Math.max(0.5, left - 2.5)), Y);
        cx.lineTo(mmToPxExact(left - 0.8), Y);
        cx.moveTo(mmToPxExact(right + 0.8), Y);
        cx.lineTo(mmToPxExact(Math.min(L.sheetWidthMm - 0.5, right + 2.5)), Y);
      }
      cx.stroke();
      const free = L.sheetHeightMm - bottom;
      if (free >= 3.5) {
        cx.fillStyle = '#6b6b6b';
        cx.font = `${Math.round(mmToPxExact(1.7))}px ${C.font}`;
        cx.textBaseline = 'middle';
        cx.textAlign = 'left';
        cx.fillText(
          `${s.name} ${fmtMm(s.widthMm)}×${fmtMm(s.heightMm)}mm, 4×6인치(10×15cm) 원본 크기로 인화`,
          mmToPxExact(left),
          mmToPxExact(bottom + free / 2 + 0.6),
        );
      }
    }
    return { canvas: c, layout: L };
  }

  function renderPreviews() {
    if (!state.work) return;
    const photo = renderPhotoCanvas();
    drawPreview(el.previewPhoto, photo, 112);
    const { canvas: sheet, layout } = renderSheetCanvas(photo);
    drawPreview(el.previewSheet, sheet, 196);
    el.sheetInfo.textContent =
      layout.count > 0
        ? `4×6인치 한 장에 ${layout.count}장 (${layout.cols}×${layout.rows}, ${layout.orientation === 'landscape' ? '가로' : '세로'} 배치)`
        : '이 규격은 4×6인치 시트에 들어가지 않습니다.';
    el.btnSaveSheet.disabled = layout.count === 0;
  }

  function drawPreview(target, source, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(source.width * scale);
    const h = Math.round(source.height * scale);
    target.width = Math.round(w * dpr);
    target.height = Math.round(h * dpr);
    target.style.width = `${w}px`;
    target.style.height = `${h}px`;
    const c = target.getContext('2d');
    c.imageSmoothingQuality = 'high';
    c.drawImage(source, 0, 0, target.width, target.height);
  }

  document.querySelectorAll('input[name="sheet-mode"]').forEach((r) =>
    r.addEventListener('change', () => {
      if (r.checked) {
        state.sheetMode = r.value;
        renderPreviews();
      }
    }),
  );

  async function toJpeg(canvas, maxKB) {
    const qualities = [0.95, 0.92, 0.88, 0.84, 0.8, 0.75, 0.7, 0.65, 0.6];
    let blob = null;
    for (const q of qualities) {
      blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));
      if (!blob) throw new Error('JPEG 변환 실패');
      if (!maxKB || blob.size + 64 <= maxKB * 1024) break;
    }
    const bytes = setJpegDpi(new Uint8Array(await blob.arrayBuffer()), 300);
    return new Blob([bytes], { type: 'image/jpeg' });
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const SAVE_FAIL = '저장하지 못했습니다. 다른 브라우저에서 다시 시도하세요.';

  el.btnSavePhoto.addEventListener('click', async () => {
    if (!state.work) return;
    try {
      const s = state.spec;
      const blob = await toJpeg(renderPhotoCanvas(), s.digital ? s.digital.maxKB : null);
      download(blob, fileName(s));
      const kb = Math.round(blob.size / 1024);
      const { width, height } = outputSizePx(s);
      if (s.digital && kb > s.digital.maxKB) toast(`저장했지만 ${kb}KB로 온라인 제출 한도(${s.digital.maxKB}KB)를 넘습니다.`, 'error');
      else toast(`사진을 저장했습니다. ${width}×${height}px, 300dpi, ${kb}KB`);
    } catch {
      toast(SAVE_FAIL, 'error');
    }
  });

  el.btnSaveSheet.addEventListener('click', async () => {
    if (!state.work) return;
    try {
      const { canvas, layout } = renderSheetCanvas(renderPhotoCanvas());
      const blob = await toJpeg(canvas, null);
      download(blob, fileName(state.spec, 'sheet'));
      toast(`인화용 시트를 저장했습니다. 사진 ${layout.count}장, 원본 크기로 인화하세요.`);
    } catch {
      toast(SAVE_FAIL, 'error');
    }
  });

  if (navigator.canShare && typeof File === 'function') {
    try {
      const probe = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'probe.jpg', { type: 'image/jpeg' });
      if (navigator.canShare({ files: [probe] })) el.btnShare.hidden = false;
    } catch {
      /* 공유 미지원 */
    }
  }
  el.btnShare.addEventListener('click', async () => {
    if (!state.work) return;
    try {
      const { canvas } = renderSheetCanvas(renderPhotoCanvas());
      const blob = await toJpeg(canvas, null);
      const file = new File([blob], fileName(state.spec, 'sheet'), { type: 'image/jpeg' });
      await navigator.share({ files: [file], title: `${state.spec.name} 증명사진 인화용 시트` });
      toast('인화용 시트를 보냈습니다.');
    } catch {
      /* 사용자가 취소 */
    }
  });

  // ---------- 토스트 ----------
  function toast(message, kind = 'ok') {
    if (!el.toastRegion) return;
    const t = document.createElement('div');
    t.className = 'toast';
    t.dataset.kind = kind;
    t.innerHTML = `${icon(kind === 'error' ? 'circle-alert' : 'check')}<span></span>`;
    t.querySelector('span').textContent = message;
    el.toastRegion.appendChild(t);
    while (el.toastRegion.children.length > 2) el.toastRegion.firstElementChild.remove();
    setTimeout(() => {
      t.classList.add('is-leaving');
      setTimeout(() => t.remove(), 260);
    }, 3600);
  }

  // ---------- 모바일 하단 시트 ----------
  function setSheet(open) {
    el.panel.classList.toggle('is-open', open);
    el.sheetToggle.setAttribute('aria-expanded', String(open));
    el.sheetToggle.setAttribute('aria-label', open ? '설정 접기' : '설정 펼치기');
  }
  el.sheetToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setSheet(!el.panel.classList.contains('is-open'));
  });
  el.panelHead.addEventListener('click', (e) => {
    if (!mobile.matches || e.target.closest('button, a')) return;
    setSheet(!el.panel.classList.contains('is-open'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.panel.classList.contains('is-open')) {
      setSheet(false);
      el.sheetToggle.focus();
    }
  });
  mobile.addEventListener('change', () => {
    setSheet(false);
    if (state.work) {
      layoutView();
      requestDraw();
    }
  });

  // ---------- 연결한 주소 보기 (사진이 나가지 않는다는 근거) ----------
  function updateNetList() {
    if (!el.netList || !performance.getEntriesByType) return;
    const hosts = new Map();
    for (const e of performance.getEntriesByType('resource')) {
      try {
        const u = new URL(e.name);
        if (u.origin === location.origin) continue;
        hosts.set(u.host, (hosts.get(u.host) || 0) + 1);
      } catch {
        /* 무시 */
      }
    }
    const purpose = {
      'cdn.jsdelivr.net': '글꼴과 얼굴 인식 라이브러리',
      'storage.googleapis.com': '얼굴 인식과 배경 분리 모델 파일',
    };
    el.netList.innerHTML = hosts.size
      ? [...hosts.entries()]
          .map(([h, n]) => `<li><code>${h}</code> ${purpose[h] || '외부 파일'}, ${n}건 모두 내려받기만 함</li>`)
          .join('')
      : '<li>아직 외부 연결이 없습니다.</li>';
  }
  const netDetails = $('#net-details');
  if (netDetails) netDetails.addEventListener('toggle', updateNetList);
}

function buildSpecSelect(select, currentId) {
  select.innerHTML = GROUPS.map(
    (g) =>
      `<optgroup label="${g.label}">${SPECS.filter((s) => s.group === g.id)
        .map((s) => `<option value="${s.id}"${s.id === currentId ? ' selected' : ''}>${s.name}, ${fmtMm(s.widthMm)}×${fmtMm(s.heightMm)}mm</option>`)
        .join('')}</optgroup>`,
  ).join('');
}

function fmtMm(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
