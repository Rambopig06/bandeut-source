import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mmToPx,
  pxToMm,
  inchToMm,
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
  measure,
  evaluate,
  verdict,
  coverage,
  sourcePixelRatio,
  layoutSheet,
  SHEET_4X6,
  setJpegDpi,
  readJpegDpi,
  confidenceToAlpha,
  maskNeedsInvert,
  maskMeanAt,
  fileName,
} from '../src/lib/geometry.js';
import { SPECS, getSpec } from '../src/lib/specs.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('mm → px (300dpi)', () => {
  assert.equal(mmToPx(35), 413);
  assert.equal(mmToPx(45), 531);
  assert.equal(mmToPx(30), 354);
  assert.equal(mmToPx(40), 472);
  assert.equal(mmToPx(inchToMm(2)), 600);
  assert.equal(mmToPx(SHEET_4X6.widthMm), 1200);
  assert.equal(mmToPx(SHEET_4X6.heightMm), 1800);
  close(pxToMm(600), 50.8);
});

test('여권 출력 크기는 외교부 온라인 권장 픽셀(413×531)과 같음', () => {
  const spec = getSpec('passport');
  assert.deepEqual(outputSizePx(spec), { width: 413, height: 531 });
  assert.deepEqual(outputSizePx(spec), { width: spec.digital.widthPx, height: spec.digital.heightPx });
  const dl = getSpec('driver-license');
  assert.deepEqual(outputSizePx(dl), { width: dl.digital.widthPx, height: dl.digital.heightPx });
});

test('미국 비자 2×2인치는 600×600px', () => {
  assert.deepEqual(outputSizePx(getSpec('us-visa')), { width: 600, height: 600 });
});

test('이미지↔틀 좌표 변환은 서로 역함수', () => {
  const spec = getSpec('passport');
  const t = { k: 0.03, theta: 0.12, cx: 812, cy: 640 };
  for (const p of [{ x: 0, y: 0 }, { x: 812, y: 640 }, { x: 1500, y: 90 }]) {
    const q = imageToFrame(t, spec, p);
    const back = frameToImage(t, spec, q);
    close(back.x, p.x, 1e-9);
    close(back.y, p.y, 1e-9);
  }
  const c = imageToFrame(t, spec, { x: 812, y: 640 });
  close(c.x, 17.5);
  close(c.y, 22.5);
});

test('panBy: 틀 기준으로 mm 만큼 이동', () => {
  const spec = getSpec('passport');
  const t = { k: 0.05, theta: 0.3, cx: 500, cy: 500 };
  const p = { x: 420, y: 610 };
  const before = imageToFrame(t, spec, p);
  const after = imageToFrame(panBy(t, 2, -3), spec, p);
  close(after.x - before.x, 2, 1e-9);
  close(after.y - before.y, -3, 1e-9);
});

test('zoomAt / rotateAt: 기준점은 제자리', () => {
  const spec = getSpec('us-visa');
  const t = { k: 0.04, theta: 0, cx: 600, cy: 400 };
  const q = { x: 10, y: 30 };
  const pBefore = frameToImage(t, spec, q);
  const z = zoomAt(t, spec, q, 0.08);
  const pAfter = frameToImage(z, spec, q);
  close(pAfter.x, pBefore.x, 1e-9);
  close(pAfter.y, pBefore.y, 1e-9);
  assert.equal(z.k, 0.08);
  const r = rotateAt(t, spec, q, 0.2);
  const pRot = frameToImage(r, spec, q);
  close(pRot.x, pBefore.x, 1e-9);
  close(pRot.y, pBefore.y, 1e-9);
});

test('coverFit 는 틀을 빈틈없이 덮음', () => {
  const spec = getSpec('passport');
  const t = coverFit(spec, 3000, 2000);
  assert.ok(coverage(t, spec, 3000, 2000));
  const zoomedOut = { ...t, k: t.k * 0.8 };
  assert.equal(coverage(zoomedOut, spec, 3000, 2000), false);
});

test('estimateFace: 똑바른 얼굴의 정수리·턱 추정', () => {
  const det = { eyes: [{ x: 460, y: 500 }, { x: 540, y: 500 }], mouth: { x: 500, y: 580 } };
  const f = estimateFace(det);
  close(f.angle, 0);
  close(f.ipd, 80);
  close(f.crown.x, 500);
  close(f.chin.x, 500);
  close(f.crown.y, 500 - 1.8 * 80);
  close(f.chin.y, 500 + 1.72 * 80);
  const hair = estimateFace(det, 'hair');
  assert.ok(hair.crown.y < f.crown.y, '머리카락 기준은 정수리가 더 위');
});

test('estimateFace: 눈 순서가 바뀌어도 같은 결과, 기울기 반영', () => {
  const a = estimateFace({ eyes: [{ x: 540, y: 520 }, { x: 460, y: 500 }] });
  const b = estimateFace({ eyes: [{ x: 460, y: 500 }, { x: 540, y: 520 }] });
  close(a.crown.x, b.crown.x);
  close(a.chin.y, b.chin.y);
  assert.ok(a.angle > 0);
  assert.ok(a.chin.x < a.eyeMid.x, '오른쪽으로 기운 얼굴은 턱이 왼쪽으로');
});

test('autoFit: 모든 규격에서 머리 길이·정수리 여백이 목표값에 맞음', () => {
  const face = estimateFace({ eyes: [{ x: 1180, y: 1400 }, { x: 1320, y: 1400 }], mouth: { x: 1250, y: 1540 } });
  for (const spec of SPECS) {
    const t = autoFit(spec, face);
    const g = guideTargets(spec);
    const m = measure(t, spec, face);
    close(m.headMm, g.headTarget, 1e-6);
    close(m.topMm, g.crownTarget, 1e-6);
    close(m.centerOffsetMm, 0, 1e-6);
    close(m.tiltDeg, 0, 1e-6);
    const items = evaluate(spec, t, face, { width: 2500, height: 3300 });
    const head = items.find((i) => i.id === 'head');
    assert.equal(head.status, 'pass', `${spec.id} head`);
    if (spec.eyeFromBottom) assert.equal(items.find((i) => i.id === 'eye').status, 'pass', `${spec.id} eye`);
  }
});

test('autoFit: 기운 얼굴을 바로 세움 (최대 15°)', () => {
  const spec = getSpec('passport');
  const tilted = estimateFace({ eyes: [{ x: 400, y: 400 }, { x: 478.8, y: 413.9 }] }); // 약 10°
  const t = autoFit(spec, tilted);
  const m = measure(t, spec, tilted);
  close(m.tiltDeg, 0, 1e-6);
  const slight = estimateFace({ eyes: [{ x: 400, y: 400 }, { x: 480, y: 401.4 }] }); // 약 1°: 검출 오차로 보고 돌리지 않음
  assert.equal(autoFit(spec, slight).theta, 0);
  assert.ok(Math.abs(measure(autoFit(spec, slight), spec, slight).tiltDeg) < 2);
  const heavy = estimateFace({ eyes: [{ x: 400, y: 400 }, { x: 440, y: 469.3 }] }); // 약 60°
  const t2 = autoFit(spec, heavy);
  close(Math.abs(t2.theta), (15 * Math.PI) / 180, 1e-9);
});

test('evaluate: 머리가 작으면 공식 규격은 fail, 참고 규격은 warn', () => {
  const face = estimateFace({ eyes: [{ x: 960, y: 900 }, { x: 1040, y: 900 }], mouth: { x: 1000, y: 980 } });
  const passport = getSpec('passport');
  const t = autoFit(passport, face);
  const small = zoomAt(t, passport, { x: 17.5, y: 22.5 }, t.k * 0.85);
  const items = evaluate(passport, small, face, { width: 2000, height: 2400 });
  const head = items.find((i) => i.id === 'head');
  assert.equal(head.status, 'fail');
  assert.match(head.detail, /확대/);
  assert.equal(verdict(items), 'fail');

  const resume = getSpec('resume');
  const t2 = autoFit(resume, face);
  const small2 = zoomAt(t2, resume, { x: 15, y: 20 }, t2.k * 0.8);
  const head2 = evaluate(resume, small2, face, { width: 2000, height: 2400 }).find((i) => i.id === 'head');
  assert.equal(head2.status, 'warn');
});

test('evaluate: 얼굴 없음 → 수동 안내, 빈 공간 → fail, 낮은 해상도 → warn/fail', () => {
  const spec = getSpec('passport');
  const t = coverFit(spec, 600, 800);
  const items = evaluate(spec, t, null, { width: 600, height: 800 });
  assert.equal(items.find((i) => i.id === 'face').status, 'info');
  assert.equal(items.find((i) => i.id === 'cover').status, 'pass');
  assert.equal(items.find((i) => i.id === 'resolution').status, 'pass');
  const moved = panBy(t, 30, 0);
  assert.equal(evaluate(spec, moved, null, { width: 600, height: 800 }).find((i) => i.id === 'cover').status, 'fail');
  const lowRes = coverFit(spec, 200, 260);
  assert.ok(sourcePixelRatio(lowRes) < 0.6);
  assert.equal(evaluate(spec, lowRes, null, { width: 200, height: 260 }).find((i) => i.id === 'resolution').status, 'fail');
});

test('evaluate: 중국 비자는 머리 너비 항목 포함', () => {
  const spec = getSpec('china-visa');
  const face = estimateFace({ eyes: [{ x: 960, y: 900 }, { x: 1040, y: 900 }], mouth: { x: 1000, y: 980 } });
  const items = evaluate(spec, autoFit(spec, face), face, { width: 2000, height: 2400 });
  const hw = items.find((i) => i.id === 'headWidth');
  assert.ok(hw);
  assert.ok(hw.value > 15 && hw.value < 22, `head width ${hw.value}`);
});

test('verdict 우선순위', () => {
  assert.equal(verdict([{ status: 'pass' }, { status: 'pass' }]), 'pass');
  assert.equal(verdict([{ status: 'pass' }, { status: 'warn' }]), 'warn');
  assert.equal(verdict([{ status: 'warn' }, { status: 'fail' }]), 'fail');
});

test('4×6 시트 배치: 여권 8장(가로), 반명함 9장(세로), 명함판 2장', () => {
  const p = layoutSheet({ photoWidthMm: 35, photoHeightMm: 45 });
  assert.equal(p.count, 8);
  assert.equal(p.orientation, 'landscape');
  assert.equal(p.cols, 4);
  assert.equal(p.rows, 2);
  const h = layoutSheet({ photoWidthMm: 30, photoHeightMm: 40 });
  assert.equal(h.count, 9);
  assert.equal(h.orientation, 'portrait');
  assert.equal(layoutSheet({ photoWidthMm: 50, photoHeightMm: 70 }).count, 2);
});

test('4×6 시트 배치: 모든 사진이 시트·여백 안에 있고 서로 겹치지 않음', () => {
  for (const spec of SPECS) {
    const L = layoutSheet({ photoWidthMm: spec.widthMm, photoHeightMm: spec.heightMm, marginMm: 3, gapMm: 2 });
    assert.ok(L.count >= 2, `${spec.id} count ${L.count}`);
    for (const pos of L.positions) {
      assert.ok(pos.x >= 3 - 1e-9 && pos.y >= 3 - 1e-9);
      assert.ok(pos.x + spec.widthMm <= L.sheetWidthMm - 3 + 1e-9);
      assert.ok(pos.y + spec.heightMm <= L.sheetHeightMm - 3 + 1e-9);
    }
    for (let i = 0; i < L.positions.length; i++) {
      for (let j = i + 1; j < L.positions.length; j++) {
        const a = L.positions[i];
        const b = L.positions[j];
        const overlap = a.x < b.x + spec.widthMm && b.x < a.x + spec.widthMm && a.y < b.y + spec.heightMm && b.y < a.y + spec.heightMm;
        assert.equal(overlap, false);
      }
    }
  }
});

test('4×6 시트 배치: 미국 2×2인치는 여백 없이 6장 (경계 정확히 맞음)', () => {
  const us = layoutSheet({ photoWidthMm: 50.8, photoHeightMm: 50.8, marginMm: 0, gapMm: 0 });
  assert.equal(us.count, 6);
  const usStd = layoutSheet({ photoWidthMm: 50.8, photoHeightMm: 50.8 });
  assert.equal(usStd.count, 2);
});

test('layoutSheet: 잘못된 크기는 오류', () => {
  assert.throws(() => layoutSheet({ photoWidthMm: 0, photoHeightMm: 10 }));
});

test('setJpegDpi: JFIF 헤더의 dpi 기록', () => {
  const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
  const out = setJpegDpi(jfif, 300);
  assert.deepEqual(readJpegDpi(out), { x: 300, y: 300 });
  assert.equal(out.length, jfif.length);
  assert.equal(jfif[13], 0, '원본은 바꾸지 않음');
});

test('setJpegDpi: JFIF 가 없으면 APP0 삽입', () => {
  const exifFirst = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]);
  const out = setJpegDpi(exifFirst, 300);
  assert.equal(out.length, exifFirst.length + 18);
  assert.deepEqual(readJpegDpi(out), { x: 300, y: 300 });
  assert.equal(out[20], 0xff);
  assert.equal(out[21], 0xe1);
  assert.throws(() => setJpegDpi(new Uint8Array([0, 1, 2])));
});

test('confidenceToAlpha: 부드러운 경계', () => {
  const a = confidenceToAlpha(new Float32Array([0, 0.35, 0.5, 0.65, 1]));
  assert.deepEqual(Array.from(a), [0, 0, 128, 255, 255]);
});

test('maskNeedsInvert: 얼굴 위치가 배경으로 나오면 뒤집기', () => {
  const w = 10;
  const h = 10;
  const person = new Float32Array(w * h).fill(0);
  for (let y = 3; y < 8; y++) for (let x = 3; x < 8; x++) person[y * w + x] = 0.95;
  assert.equal(maskNeedsInvert(person, w, h, { x: 5, y: 5 }), false);
  const bg = person.map((v) => 1 - v);
  assert.equal(maskNeedsInvert(bg, w, h, { x: 5, y: 5 }), true);
  assert.ok(maskMeanAt(person, w, h, { x: 5, y: 5 }) > 0.9);
  assert.equal(maskMeanAt(new Float32Array(w * h), w, h, { x: 5, y: 5 }), 0, '사람을 못 찾은 마스크');
  assert.ok(maskMeanAt(person, w, h, { x: 99, y: -5 }) >= 0, '범위 밖 좌표는 가장자리로 고정');
});

test('fileName', () => {
  assert.equal(fileName(getSpec('passport')), 'bandeut-passport-35x45mm-300dpi.jpg');
  assert.equal(fileName(getSpec('us-visa'), 'sheet'), 'bandeut-us-visa-50.8x50.8mm-4x6sheet.jpg');
});
