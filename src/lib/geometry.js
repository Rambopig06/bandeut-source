// 규격 계산·판정·배치 로직 (DOM 없음). 브라우저와 node --test 에서 같이 씀.
// 좌표계
//  - 이미지 좌표: 원본(작업용) 이미지의 픽셀 (x 오른쪽, y 아래)
//  - 틀 좌표: 결과 사진의 mm (0,0 = 왼쪽 위)
// 변환 t = { k, theta, cx, cy }
//  - k: 이미지 1px 이 틀에서 몇 mm 인지 (클수록 확대)
//  - theta: 이미지를 틀 안에서 돌린 각도(라디안, 시계 방향 +)
//  - (cx, cy): 틀 정중앙에 오는 이미지 좌표

export const MM_PER_INCH = 25.4;
export const PRINT_DPI = 300;
const EPS = 1e-6;

export function mmToPx(mm, dpi = PRINT_DPI) {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

export function mmToPxExact(mm, dpi = PRINT_DPI) {
  return (mm / MM_PER_INCH) * dpi;
}

export function pxToMm(px, dpi = PRINT_DPI) {
  return (px / dpi) * MM_PER_INCH;
}

export function inchToMm(inch) {
  return inch * MM_PER_INCH;
}

export function outputSizePx(spec, dpi = PRINT_DPI) {
  return { width: mmToPx(spec.widthMm, dpi), height: mmToPx(spec.heightMm, dpi) };
}

// ---------- 좌표 변환 ----------

export function imageToFrame(t, spec, p) {
  const dx = p.x - t.cx;
  const dy = p.y - t.cy;
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  return {
    x: (c * dx - s * dy) * t.k + spec.widthMm / 2,
    y: (s * dx + c * dy) * t.k + spec.heightMm / 2,
  };
}

export function frameToImage(t, spec, q) {
  const u = (q.x - spec.widthMm / 2) / t.k;
  const v = (q.y - spec.heightMm / 2) / t.k;
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  return { x: c * u + s * v + t.cx, y: -s * u + c * v + t.cy };
}

// 틀 위의 점 q(mm) 아래에 이미지 점 p 가 오도록 중심(cx,cy)을 다시 계산
function anchor(t, spec, p, q) {
  const u = (q.x - spec.widthMm / 2) / t.k;
  const v = (q.y - spec.heightMm / 2) / t.k;
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  // p - C = R(-theta)·(u,v)
  return { ...t, cx: p.x - (c * u + s * v), cy: p.y - (-s * u + c * v) };
}

// 틀 기준 dx, dy(mm) 만큼 사진을 옮김
export function panBy(t, dxMm, dyMm) {
  const c = Math.cos(t.theta);
  const s = Math.sin(t.theta);
  const u = dxMm / t.k;
  const v = dyMm / t.k;
  return { ...t, cx: t.cx - (c * u + s * v), cy: t.cy - (-s * u + c * v) };
}

// 틀 위의 점 q(mm)를 고정한 채 확대율을 newK 로 바꿈
export function zoomAt(t, spec, q, newK) {
  const p = frameToImage(t, spec, q);
  return anchor({ ...t, k: newK }, spec, p, q);
}

// 틀 위의 점 q(mm)를 고정한 채 회전각을 newTheta 로 바꿈
export function rotateAt(t, spec, q, newTheta) {
  const p = frameToImage(t, spec, q);
  return anchor({ ...t, theta: newTheta }, spec, p, q);
}

// 사진 전체가 틀을 덮는 최소 확대율(회전 없음 기준)로 가운데 맞춤
export function coverFit(spec, imgW, imgH) {
  const k = Math.max(spec.widthMm / imgW, spec.heightMm / imgH);
  return { k, theta: 0, cx: imgW / 2, cy: imgH / 2 };
}

// ---------- 얼굴 추정 ----------
// 얼굴 검출 결과(눈 2개, 입, 상자)로 정수리·턱 위치를 추정.
// 성인 평균 비율 기준: 눈→정수리 ≈ 1.80d, 눈→턱 ≈ 1.72d (d ≈ 두 눈 사이 거리 ≈ 눈~입 거리)
export const FACE_RATIOS = {
  crownAboveEye: 1.8,
  chinBelowEye: 1.72,
  hairAllowance: 0.12,
  headWidthPerIpd: 2.35,
};

export function estimateFace(det, basis = 'skull') {
  const [e1, e2] = det.eyes;
  const [l, r] = e1.x <= e2.x ? [e1, e2] : [e2, e1];
  const angle = Math.atan2(r.y - l.y, r.x - l.x);
  const eyeMid = { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
  const ipd = Math.hypot(r.x - l.x, r.y - l.y);
  const down = { x: -Math.sin(angle), y: Math.cos(angle) };
  let d = ipd;
  if (det.mouth) {
    const dem = (det.mouth.x - eyeMid.x) * down.x + (det.mouth.y - eyeMid.y) * down.y;
    if (dem > 0.5 * ipd && dem < 1.6 * ipd) d = 0.5 * dem + 0.5 * ipd;
  }
  const up = FACE_RATIOS.crownAboveEye * d + (basis === 'hair' ? FACE_RATIOS.hairAllowance * d : 0);
  const dn = FACE_RATIOS.chinBelowEye * d;
  return {
    crown: { x: eyeMid.x - down.x * up, y: eyeMid.y - down.y * up },
    chin: { x: eyeMid.x + down.x * dn, y: eyeMid.y + down.y * dn },
    eyeMid,
    angle,
    ipd,
    headWidthPx: FACE_RATIOS.headWidthPerIpd * ipd,
  };
}

export function eyeFraction(basis = 'skull') {
  const up = FACE_RATIOS.crownAboveEye + (basis === 'hair' ? FACE_RATIOS.hairAllowance : 0);
  return up / (up + FACE_RATIOS.chinBelowEye);
}

// ---------- 가이드 목표값 ----------

export function guideTargets(spec) {
  const head = spec.head;
  const headTarget = head.target ?? (head.min + head.max) / 2;
  const top = spec.topMargin;
  const crownTarget = top.target ?? (top.min + top.max) / 2;
  const chinTarget = crownTarget + headTarget;
  let eyeBand;
  let eyeOfficial = false;
  if (spec.eyeFromBottom) {
    eyeBand = [spec.heightMm - spec.eyeFromBottom.max, spec.heightMm - spec.eyeFromBottom.min];
    eyeOfficial = !!spec.eyeFromBottom.official;
  } else {
    const eyeY = crownTarget + headTarget * eyeFraction(head.basis);
    eyeBand = [eyeY - 0.05 * headTarget, eyeY + 0.05 * headTarget];
  }
  return {
    headTarget,
    crownTarget,
    chinTarget,
    crownBand: [top.min, top.max],
    chinBand: [crownTarget + head.min, crownTarget + head.max],
    eyeBand,
    eyeOfficial,
  };
}

// 얼굴(정수리·턱)이 가이드 목표에 오도록 변환 계산
export function autoFit(spec, face, opts = {}) {
  const maxTilt = opts.maxTiltRad ?? (15 * Math.PI) / 180;
  // 눈 위치 검출 오차(1° 안팎)로 사진을 돌리지 않도록, 1.5° 미만은 그대로 둠
  const minTilt = opts.minTiltRad ?? (1.5 * Math.PI) / 180;
  const g = guideTargets(spec);
  const vx = face.chin.x - face.crown.x;
  const vy = face.chin.y - face.crown.y;
  const headPx = Math.hypot(vx, vy);
  if (!(headPx > 0)) throw new Error('head length must be positive');
  let theta = Math.atan2(vx, vy);
  if (Math.abs(theta) > maxTilt) theta = Math.sign(theta) * maxTilt;
  if (Math.abs(theta) < minTilt || opts.level === false) theta = 0;
  const k = g.headTarget / headPx;
  const a = (g.crownTarget - spec.heightMm / 2) / k;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return { k, theta, cx: face.crown.x - s * a, cy: face.crown.y - c * a };
}

// ---------- 판정 ----------

function within(v, min, max, tol = 0.05) {
  return v >= min - tol && v <= max + tol;
}

function fmt(n) {
  return (Math.round(n * 10) / 10).toFixed(1);
}

export function coverage(t, spec, imgW, imgH) {
  const corners = [
    { x: 0, y: 0 },
    { x: spec.widthMm, y: 0 },
    { x: 0, y: spec.heightMm },
    { x: spec.widthMm, y: spec.heightMm },
  ];
  const tol = 0.5;
  return corners.every((q) => {
    const p = frameToImage(t, spec, q);
    return p.x >= -tol && p.y >= -tol && p.x <= imgW + tol && p.y <= imgH + tol;
  });
}

// 결과 1px 에 원본 몇 px 이 쓰이는지 (1 이상이면 충분)
export function sourcePixelRatio(t, dpi = PRINT_DPI) {
  const outPxPerMm = dpi / MM_PER_INCH;
  return 1 / t.k / outPxPerMm;
}

export function measure(t, spec, face) {
  const crownF = imageToFrame(t, spec, face.crown);
  const chinF = imageToFrame(t, spec, face.chin);
  const headMm = Math.hypot(chinF.x - crownF.x, chinF.y - crownF.y);
  const tiltDeg = (Math.atan2(chinF.x - crownF.x, chinF.y - crownF.y) * 180) / Math.PI;
  const centerX = (crownF.x + chinF.x) / 2;
  const out = {
    headMm,
    topMm: crownF.y,
    chinFromBottomMm: spec.heightMm - chinF.y,
    centerOffsetMm: centerX - spec.widthMm / 2,
    tiltDeg,
    crownF,
    chinF,
  };
  if (face.eyeMid) {
    const eyeF = imageToFrame(t, spec, face.eyeMid);
    out.eyeFromBottomMm = spec.heightMm - eyeF.y;
  }
  if (face.headWidthPx) out.headWidthMm = face.headWidthPx * t.k;
  return out;
}

// 체크리스트 항목: { id, label, status: pass|warn|fail|info, valueText, detail }
export function evaluate(spec, t, face, img) {
  const items = [];
  const g = guideTargets(spec);
  const covered = coverage(t, spec, img.width, img.height);
  items.push({
    id: 'cover',
    label: '틀 채움',
    status: covered ? 'pass' : 'fail',
    valueText: covered ? '빈틈 없음' : '빈 곳 있음',
    detail: covered
      ? '사진이 틀 전체를 채웁니다.'
      : '가장자리에 빈 곳이 있습니다. 사진을 옮기거나, 머리 위와 어깨가 더 넉넉히 나온 사진을 쓰세요.',
  });

  const ratio = sourcePixelRatio(t);
  items.push({
    id: 'resolution',
    label: '인화 해상도',
    status: ratio >= 0.95 ? 'pass' : ratio >= 0.6 ? 'warn' : 'fail',
    valueText: `${Math.min(100, Math.round(ratio * 100))}%`,
    detail:
      ratio >= 0.95
        ? '원본 화질이 충분합니다.'
        : `인화하면 흐릴 수 있습니다. 필요한 화질의 ${Math.round(ratio * 100)}%이니 더 가까이에서 다시 찍으세요.`,
  });

  if (!face) {
    items.push({
      id: 'face',
      label: '얼굴 위치',
      status: 'info',
      valueText: '대기',
      detail: '정수리와 턱 표시선을 실제 위치로 옮기면 판정합니다.',
    });
    return items;
  }

  const m = measure(t, spec, face);
  const officialHead = spec.head.official;
  const headOk = within(m.headMm, spec.head.min, spec.head.max);
  const basisLabel = spec.head.basis === 'hair' ? '머리카락 맨 위~턱' : '정수리~턱';
  items.push({
    id: 'head',
    label: '머리 길이',
    status: headOk ? 'pass' : officialHead ? 'fail' : 'warn',
    official: officialHead,
    value: m.headMm,
    valueText: `${fmt(m.headMm)}mm`,
    detail: `${basisLabel}, ${officialHead ? '규정' : '참고'} ${fmt(spec.head.min)}~${fmt(spec.head.max)}mm${
      headOk ? '' : m.headMm < spec.head.min ? '. 사진을 확대하세요.' : '. 사진을 축소하세요.'
    }`,
  });

  const topOk = within(m.topMm, g.crownBand[0], g.crownBand[1], 0.3);
  items.push({
    id: 'top',
    label: '정수리 위 여백',
    status: topOk ? 'pass' : spec.topMargin.official ? 'fail' : 'warn',
    official: !!spec.topMargin.official,
    value: m.topMm,
    valueText: `${fmt(m.topMm)}mm`,
    detail: `권장 ${fmt(g.crownBand[0])}~${fmt(g.crownBand[1])}mm${
      topOk ? '' : m.topMm < g.crownBand[0] ? '. 사진을 아래로 내리세요.' : '. 사진을 위로 올리세요.'
    }`,
  });

  if (spec.eyeFromBottom && m.eyeFromBottomMm != null) {
    const e = spec.eyeFromBottom;
    const ok = within(m.eyeFromBottomMm, e.min, e.max, 0.3);
    items.push({
      id: 'eye',
      label: '눈 높이',
      status: ok ? 'pass' : e.official ? 'fail' : 'warn',
      official: !!e.official,
      value: m.eyeFromBottomMm,
      valueText: `${fmt(m.eyeFromBottomMm)}mm`,
      detail: `사진 아래에서, ${e.official ? '규정' : '참고'} ${fmt(e.min)}~${fmt(e.max)}mm`,
    });
  }

  if (spec.headWidth && m.headWidthMm != null) {
    const w = spec.headWidth;
    const ok = within(m.headWidthMm, w.min, w.max, 0.3);
    items.push({
      id: 'headWidth',
      label: '머리 너비',
      status: ok ? 'pass' : 'warn',
      official: !!w.official,
      value: m.headWidthMm,
      valueText: `약 ${fmt(m.headWidthMm)}mm`,
      detail: `규정 ${fmt(w.min)}~${fmt(w.max)}mm. 눈 사이 거리로 추정한 값입니다.`,
    });
  }

  const centerTol = spec.widthMm * 0.05;
  const centered = Math.abs(m.centerOffsetMm) <= centerTol;
  items.push({
    id: 'center',
    label: '좌우 가운데',
    status: centered ? 'pass' : 'warn',
    value: m.centerOffsetMm,
    valueText: centered ? '가운데' : `${m.centerOffsetMm > 0 ? '오른쪽' : '왼쪽'} ${fmt(Math.abs(m.centerOffsetMm))}mm`,
    detail: centered ? '좌우 가운데에 있습니다.' : '사진을 옆으로 옮겨 가운데에 맞추세요.',
  });

  const tilt = Math.abs(m.tiltDeg);
  items.push({
    id: 'tilt',
    label: '기울기',
    status: tilt <= 2 ? 'pass' : tilt <= 5 ? 'warn' : 'fail',
    value: m.tiltDeg,
    valueText: `${fmt(tilt)}°`,
    detail: tilt <= 2 ? '똑바릅니다.' : '회전 슬라이더로 바로잡으세요.',
  });

  return items;
}

export function verdict(items) {
  if (items.some((i) => i.status === 'fail')) return 'fail';
  if (items.some((i) => i.status === 'warn' || i.status === 'info')) return 'warn';
  return 'pass';
}

// ---------- 인화 시트 배치 ----------
// 4×6인치(101.6×152.4mm) 시트에 같은 사진을 최대한 많이 배치. 세로/가로 방향 중 많이 들어가는 쪽.
export const SHEET_4X6 = { widthMm: 101.6, heightMm: 152.4, label: '4×6인치 (10×15cm)' };

export const SHEET_PRESETS = {
  standard: { marginMm: 3, gapMm: 2, label: '여백 3mm (사이 2mm)' },
  max: { marginMm: 0, gapMm: 0, label: '여백 없음' },
};

function fitOrientation(W, H, pw, ph, m, g, orientation) {
  const uw = W - 2 * m;
  const uh = H - 2 * m;
  const cols = Math.max(0, Math.floor((uw + g + EPS) / (pw + g)));
  const rows = Math.max(0, Math.floor((uh + g + EPS) / (ph + g)));
  const count = cols * rows;
  const usedW = cols > 0 ? cols * pw + (cols - 1) * g : 0;
  const usedH = rows > 0 ? rows * ph + (rows - 1) * g : 0;
  const offsetX = (W - usedW) / 2;
  const offsetY = (H - usedH) / 2;
  const positions = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      positions.push({ x: offsetX + c * (pw + g), y: offsetY + r * (ph + g) });
    }
  }
  return { orientation, sheetWidthMm: W, sheetHeightMm: H, cols, rows, count, positions, offsetX, offsetY, usedW, usedH };
}

export function layoutSheet({
  sheetWidthMm = SHEET_4X6.widthMm,
  sheetHeightMm = SHEET_4X6.heightMm,
  photoWidthMm,
  photoHeightMm,
  marginMm = 3,
  gapMm = 2,
}) {
  if (!(photoWidthMm > 0 && photoHeightMm > 0)) throw new Error('photo size must be positive');
  const portrait = fitOrientation(sheetWidthMm, sheetHeightMm, photoWidthMm, photoHeightMm, marginMm, gapMm, 'portrait');
  const landscape = fitOrientation(sheetHeightMm, sheetWidthMm, photoWidthMm, photoHeightMm, marginMm, gapMm, 'landscape');
  const best = landscape.count > portrait.count ? landscape : portrait;
  return { ...best, photoWidthMm, photoHeightMm, marginMm, gapMm };
}

// ---------- JPEG 해상도 표시 ----------
// 캔버스가 만든 JPEG 의 JFIF 헤더에 dpi 를 기록 (인화기가 실제 크기로 인식하도록)
export function setJpegDpi(bytes, dpi = PRINT_DPI) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG');
  const hi = (dpi >> 8) & 0xff;
  const lo = dpi & 0xff;
  const isJfif =
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    bytes[6] === 0x4a &&
    bytes[7] === 0x46 &&
    bytes[8] === 0x49 &&
    bytes[9] === 0x46 &&
    bytes[10] === 0x00;
  if (isJfif) {
    const out = bytes.slice();
    out[13] = 1; // 단위: dots per inch
    out[14] = hi;
    out[15] = lo;
    out[16] = hi;
    out[17] = lo;
    return out;
  }
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, hi, lo, hi, lo, 0x00, 0x00];
  const out = new Uint8Array(bytes.length + app0.length);
  out.set(bytes.subarray(0, 2), 0);
  out.set(app0, 2);
  out.set(bytes.subarray(2), 2 + app0.length);
  return out;
}

export function readJpegDpi(bytes) {
  if (bytes[2] === 0xff && bytes[3] === 0xe0 && bytes[13] === 1) {
    return { x: (bytes[14] << 8) | bytes[15], y: (bytes[16] << 8) | bytes[17] };
  }
  return null;
}

// ---------- 배경 마스크 ----------
// 사람일 확률(0~1)을 부드러운 알파(0~255)로 변환
export function confidenceToAlpha(conf, lo = 0.35, hi = 0.65) {
  const out = new Uint8ClampedArray(conf.length);
  const span = hi - lo;
  for (let i = 0; i < conf.length; i++) {
    let x = (conf[i] - lo) / span;
    if (x < 0) x = 0;
    else if (x > 1) x = 1;
    out[i] = Math.round(x * x * (3 - 2 * x) * 255);
  }
  return out;
}

// 점 주변 5×5 평균 (마스크 값 확인용)
export function maskMeanAt(conf, w, h, point) {
  const px = Math.min(w - 1, Math.max(0, Math.round(point.x)));
  const py = Math.min(h - 1, Math.max(0, Math.round(point.y)));
  let sum = 0;
  let n = 0;
  for (let y = py - 2; y <= py + 2; y++) {
    for (let x = px - 2; x <= px + 2; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      sum += conf[y * w + x];
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

// 라벨이 없는 마스크가 '사람' 기준인지 '배경' 기준인지: 얼굴 중심 평균이 0.5 미만이면 뒤집어야 함
export function maskNeedsInvert(conf, w, h, point) {
  return maskMeanAt(conf, w, h, point) < 0.5;
}

export function fileName(spec, kind = 'photo') {
  const size = `${fmtDim(spec.widthMm)}x${fmtDim(spec.heightMm)}mm`;
  return kind === 'sheet' ? `bandeut-${spec.id}-${size}-4x6sheet.jpg` : `bandeut-${spec.id}-${size}-300dpi.jpg`;
}

function fmtDim(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
