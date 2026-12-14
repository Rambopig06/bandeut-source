import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPECS, GROUPS, getSpec, CHECKED_ON, DEFAULT_SPEC_ID } from '../src/lib/specs.js';
import { guideTargets } from '../src/lib/geometry.js';

test('프리셋 id 는 고유하고 그룹이 유효함', () => {
  const ids = SPECS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const groups = new Set(GROUPS.map((g) => g.id));
  for (const s of SPECS) assert.ok(groups.has(s.group), s.id);
  assert.ok(getSpec(DEFAULT_SPEC_ID));
  assert.equal(getSpec('nope'), null);
  assert.equal(CHECKED_ON, '2026-12-04');
});

test('모든 프리셋은 출처가 있고 https 링크임', () => {
  for (const s of SPECS) {
    assert.ok(s.sources.length >= 1, s.id);
    for (const src of s.sources) assert.match(src.url, /^https:\/\//, `${s.id} ${src.url}`);
  }
});

test('공식 규격 수치 (확인일 2026-12-04)', () => {
  const p = getSpec('passport');
  assert.deepEqual([p.widthMm, p.heightMm, p.head.min, p.head.max], [35, 45, 32, 36]);
  const dl = getSpec('driver-license');
  assert.deepEqual([dl.widthMm, dl.heightMm, dl.head.min, dl.head.max], [35, 45, 32, 36]);
  const us = getSpec('us-visa');
  assert.equal(us.widthMm, 50.8);
  assert.ok(Math.abs(us.head.min - 25.4) < 0.1 && Math.abs(us.head.max - 34.9) < 0.1);
  const cn = getSpec('china-visa');
  assert.deepEqual([cn.widthMm, cn.heightMm, cn.head.min, cn.head.max, cn.headWidth.min, cn.headWidth.max], [33, 48, 28, 33, 15, 22]);
  const uk = getSpec('uk-passport');
  assert.deepEqual([uk.head.min, uk.head.max], [29, 34]);
  const sc = getSpec('schengen-visa');
  assert.deepEqual([sc.head.min, sc.head.max], [32, 36]);
});

test('공식 수치가 없는 항목은 official:false 와 설명/확인 필요가 있음', () => {
  for (const s of SPECS) {
    if (!s.head.official) {
      assert.ok(s.head.note, `${s.id} head.note`);
      assert.ok(s.needsCheck.length > 0, `${s.id} needsCheck`);
    }
  }
});

test('가이드 목표가 사진 안에 들어가고 순서가 맞음', () => {
  for (const s of SPECS) {
    const g = guideTargets(s);
    assert.ok(g.crownTarget > 0, s.id);
    assert.ok(g.chinBand[1] < s.heightMm, `${s.id} 턱 범위가 사진 밖`);
    assert.ok(g.eyeBand[0] > g.crownTarget && g.eyeBand[1] < g.chinTarget, `${s.id} 눈 범위`);
    assert.ok(s.head.min < s.head.max);
  }
});

test('미국 비자: 목표 배치에서 눈 높이가 규정 범위 안', () => {
  const us = getSpec('us-visa');
  const g = guideTargets(us);
  const eyeFromBottom = us.heightMm - (g.eyeBand[0] + g.eyeBand[1]) / 2;
  assert.ok(eyeFromBottom >= us.eyeFromBottom.min && eyeFromBottom <= us.eyeFromBottom.max);
});

test('배경 합성 허용 여부: 공식 신분증·비자는 금지', () => {
  for (const id of ['passport', 'resident-id', 'driver-license', 'us-visa', 'china-visa', 'japan-visa', 'schengen-visa', 'uk-passport']) {
    assert.equal(getSpec(id).bgEdit, 'forbidden', id);
  }
  for (const id of ['half-card', 'card', 'resume']) assert.equal(getSpec(id).bgEdit, 'allowed', id);
});
