import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MP_INFO_LOG, MP_VERSION, FACE_MODEL_URL, SEGMENT_MODEL_URL } from '../src/app/detector.js';

test('MediaPipe 정보성 로그만 걸러 냄', () => {
  assert.ok(MP_INFO_LOG.test('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'));
  assert.ok(MP_INFO_LOG.test('W1204 13:20:29.923000 2210688 gl_context.cc:1136] OpenGL error checking is disabled'));
  assert.ok(MP_INFO_LOG.test('W1204 13:20:29.953999 2210688 inference_feedback_manager.cc:121] Feedback manager requires a model'));
  assert.equal(MP_INFO_LOG.test('E1204 13:20:29.953999 2210688 graph.cc:12] real failure'), false);
  assert.equal(MP_INFO_LOG.test('TypeError: x is undefined'), false);
});

test('라이브러리·모델 버전 고정', () => {
  assert.match(MP_VERSION, /^\d+\.\d+\.\d+$/);
  assert.match(FACE_MODEL_URL, /\/float16\/1\/blaze_face_short_range\.tflite$/);
  assert.match(SEGMENT_MODEL_URL, /\/float16\/1\/selfie_segmenter\.tflite$/);
  assert.doesNotMatch(FACE_MODEL_URL + SEGMENT_MODEL_URL, /latest/);
});
