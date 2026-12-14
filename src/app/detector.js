// MediaPipe Tasks Vision 로더 (얼굴 검출 + 인물 분리)
// - 라이브러리: jsdelivr, 버전 고정
// - 모델: Google 공식 모델 저장소, 버전 경로(/1/) 고정
// - 사진은 이 기기 안에서만 처리됨. 네트워크로는 라이브러리·모델 파일만 내려받음.

export const MP_VERSION = '1.2.3';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
export const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
export const SEGMENT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';

let visionPromise = null;
let facePromise = null;
let segPromise = null;

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 시간 초과`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

// MediaPipe(wasm)는 정보성 로그("INFO: ...", "W1204 13:20:29 ... file.cc:123] ...")를
// console.error/warn 으로 내보냄. 오류가 아니므로 이 두 형식만 걸러 내고 나머지 로그는 그대로 둠.
export const MP_INFO_LOG = /^(?:INFO: |[IW]\d{4} \d{2}:\d{2}:\d{2}\.\d+ +\d+ [\w.\-/]+:\d+\])/;
let logFilterInstalled = false;
function installLogFilter() {
  if (logFilterInstalled) return;
  logFilterInstalled = true;
  for (const level of ['error', 'warn', 'info', 'log']) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      if (typeof args[0] === 'string' && MP_INFO_LOG.test(args[0])) return;
      original(...args);
    };
  }
}

function loadVision() {
  if (!visionPromise) {
    installLogFilter();
    visionPromise = (async () => {
      const mod = await import(`${MP_BASE}/vision_bundle.mjs`);
      const fileset = await mod.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
      return { mod, fileset };
    })();
    visionPromise.catch(() => {
      visionPromise = null;
    });
  }
  return visionPromise;
}

function getFaceDetector() {
  if (!facePromise) {
    facePromise = withTimeout(
      (async () => {
        const { mod, fileset } = await loadVision();
        return mod.FaceDetector.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'CPU' },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.5,
        });
      })(),
      45000,
      '얼굴 인식 모델 불러오기',
    );
    facePromise.catch(() => {
      facePromise = null;
    });
  }
  return facePromise;
}

function getSegmenter() {
  if (!segPromise) {
    segPromise = withTimeout(
      (async () => {
        const { mod, fileset } = await loadVision();
        return mod.ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: SEGMENT_MODEL_URL, delegate: 'CPU' },
          runningMode: 'IMAGE',
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        });
      })(),
      45000,
      '배경 분리 모델 불러오기',
    );
    segPromise.catch(() => {
      segPromise = null;
    });
  }
  return segPromise;
}

function scaledCanvas(source, srcW, srcH, maxSide, crop) {
  const cx = crop ? crop.x : 0;
  const cy = crop ? crop.y : 0;
  const cw = crop ? crop.w : srcW;
  const ch = crop ? crop.h : srcH;
  const scale = Math.min(1, maxSide / Math.max(cw, ch));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(cw * scale));
  c.height = Math.max(1, Math.round(ch * scale));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, cx, cy, cw, ch, 0, 0, c.width, c.height);
  return { canvas: c, scale, offsetX: cx, offsetY: cy };
}

function pickLargest(detections) {
  let best = null;
  let bestArea = 0;
  for (const d of detections || []) {
    if (!d.keypoints || d.keypoints.length < 2) continue;
    const b = d.boundingBox;
    const area = b ? b.width * b.height : 0;
    if (!best || area > bestArea) {
      best = d;
      bestArea = area;
    }
  }
  return best;
}

// 반환: { eyes:[{x,y},{x,y}], mouth:{x,y}|null, box:{x,y,w,h}, score } (원본 좌표) 또는 null
export async function detectFace(source, width, height) {
  const detector = await getFaceDetector();
  const attempts = [
    null,
    // 얼굴이 작게 나온 사진: 위쪽 가운데를 잘라 한 번 더
    (() => {
      const side = Math.min(width, height) * 0.7;
      return { x: (width - side) / 2, y: Math.max(0, height * 0.05), w: side, h: Math.min(side, height) };
    })(),
  ];
  for (const crop of attempts) {
    const s = scaledCanvas(source, width, height, 1024, crop);
    const result = detector.detect(s.canvas);
    const det = pickLargest(result && result.detections);
    if (!det) continue;
    const toSrc = (kp) => ({
      x: s.offsetX + (kp.x * s.canvas.width) / s.scale,
      y: s.offsetY + (kp.y * s.canvas.height) / s.scale,
    });
    const kps = det.keypoints;
    const b = det.boundingBox;
    return {
      eyes: [toSrc(kps[0]), toSrc(kps[1])],
      mouth: kps[3] ? toSrc(kps[3]) : null,
      box: b
        ? { x: s.offsetX + b.originX / s.scale, y: s.offsetY + b.originY / s.scale, w: b.width / s.scale, h: b.height / s.scale }
        : null,
      score: det.categories && det.categories[0] ? det.categories[0].score : null,
    };
  }
  return null;
}

// 반환: { data: Float32Array(사람일 확률), width, height } (축소 해상도)
export async function segmentPerson(source, width, height) {
  const segmenter = await getSegmenter();
  const s = scaledCanvas(source, width, height, 768, null);
  const result = segmenter.segment(s.canvas);
  try {
    const masks = result.confidenceMasks || [];
    if (!masks.length) throw new Error('마스크 없음');
    const labels = typeof segmenter.getLabels === 'function' ? segmenter.getLabels() : [];
    // selfie_segmenter 는 마스크 1장(label "selfie" = 사람일 확률)을 냄
    let idx = masks.length > 1 ? masks.length - 1 : 0;
    const personIdx = labels.findIndex((l) => /selfie|person|human|foreground/i.test(l));
    if (personIdx >= 0 && personIdx < masks.length) idx = personIdx;
    const kind = personIdx >= 0 ? 'person' : 'unknown';
    const mask = masks[idx];
    const data = new Float32Array(mask.getAsFloat32Array());
    return { data, width: mask.width, height: mask.height, scale: s.scale, kind };
  } finally {
    if (result && typeof result.close === 'function') result.close();
  }
}

export function preloadFaceDetector() {
  return getFaceDetector().then(
    () => true,
    () => false,
  );
}
