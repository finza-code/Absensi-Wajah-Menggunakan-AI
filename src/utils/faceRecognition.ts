import * as faceapi from '@vladmandic/face-api';
import {
  FaceLandmarker,
  FilesetResolver,
  NormalizedLandmark,
  FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';

let modelsLoaded = false;
let modelsLoadingPromise: Promise<void> | null = null;

let videoLandmarker: FaceLandmarker | null = null;
let imageLandmarker: FaceLandmarker | null = null;
let imageLandmarkerPromise: Promise<FaceLandmarker> | null = null;
let lastVideoTimestamp = -1;

const MEDIAPIPE_WASM_PATH = '/mediapipe/wasm';
const MEDIAPIPE_MODEL_PATH = '/mediapipe/face_landmarker.task';

let tfliteLogFilterInstalled = false;

function installTFLiteInfoLogFilter() {
  if (tfliteLogFilterInstalled || typeof window === 'undefined') return;
  tfliteLogFilterInstalled = true;

  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const first = typeof args[0] === 'string' ? args[0] : '';
    if (
      /^INFO:\s*Created TensorFlow Lite/i.test(first) ||
      /^WARNING:\s*All log messages before absl::InitializeLog\(\)/i.test(first) ||
      /^I\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+/.test(first)
    ) {
      console.debug(...args);
      return;
    }
    originalError(...args);
  };
}

async function createMediaPipeLandmarker(runningMode: 'VIDEO' | 'IMAGE'): Promise<FaceLandmarker> {
  installTFLiteInfoLogFilter();
  const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_PATH);

  const baseConfig = {
    runningMode,
    numFaces: 1,
    minFaceDetectionConfidence: 0.45,
    minFacePresenceConfidence: 0.45,
    minTrackingConfidence: 0.45,
    outputFaceBlendshapes: runningMode === 'VIDEO',
  };

  try {
    return await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_MODEL_PATH,
        delegate: 'GPU',
      },
      ...baseConfig,
    });
  } catch (gpuErr) {
    console.debug(`MediaPipe GPU delegate unavailable for ${runningMode}, using XNNPACK CPU:`, gpuErr);
    return await FaceLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: MEDIAPIPE_MODEL_PATH,
        delegate: 'CPU',
      },
      ...baseConfig,
    });
  }
}

async function getImageLandmarker(): Promise<FaceLandmarker> {
  if (imageLandmarker) return imageLandmarker;
  if (!imageLandmarkerPromise) {
    imageLandmarkerPromise = createMediaPipeLandmarker('IMAGE').then((instance) => {
      imageLandmarker = instance;
      return instance;
    });
  }
  return imageLandmarkerPromise;
}

async function warmupModels(): Promise<void> {
  try {
    const warmupCanvas = document.createElement('canvas');
    warmupCanvas.width = 150;
    warmupCanvas.height = 150;
    const ctx = warmupCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, 150, 150);
    }
    await faceapi.computeFaceDescriptor(warmupCanvas);
  } catch (e) {
    console.warn('Descriptor shader warmup skipped:', e);
  }
}

export async function initFaceApi(modelPath = '/models'): Promise<boolean> {
  if (modelsLoaded) return true;
  if (modelsLoadingPromise) {
    await modelsLoadingPromise;
    return modelsLoaded;
  }

  modelsLoadingPromise = (async () => {
    try {
      // Ensure WebGL backend is active for TFJS descriptor network when supported
      const tfRuntime = faceapi.tf as unknown as {
        setBackend?: (name: string) => Promise<boolean>;
        ready?: () => Promise<void>;
      };
      try {
        if (tfRuntime.setBackend) await tfRuntime.setBackend('webgl');
        if (tfRuntime.ready) await tfRuntime.ready();
      } catch (tfErr) {
        console.warn('TFJS WebGL backend unavailable, using default:', tfErr);
        if (tfRuntime.ready) await tfRuntime.ready();
      }

      // Load MediaPipe FaceLandmarker (30-60 FPS) + FaceRecognitionNet (128-D embedding) in parallel
      const [mpVideo] = await Promise.all([
        createMediaPipeLandmarker('VIDEO'),
        faceapi.nets.faceRecognitionNet.loadFromUri(modelPath),
      ]);

      videoLandmarker = mpVideo;
      await warmupModels();
      modelsLoaded = true;
      console.log('MediaPipe FaceLandmarker (VIDEO) & FaceRecognitionNet ready');
    } catch (err) {
      console.error('Failed to initialize MediaPipe / FaceRecognitionNet:', err);
      modelsLoaded = false;
      modelsLoadingPromise = null;
      throw err;
    }
  })();

  await modelsLoadingPromise;
  return modelsLoaded;
}

export function isFaceApiReady(): boolean {
  return modelsLoaded;
}

// Compute Euclidean Distance between two 128-d embeddings
export function euclideanDistance(desc1: number[] | Float32Array, desc2: number[] | Float32Array): number {
  if (desc1.length !== desc2.length) return 1.0;
  let sum = 0;
  for (let i = 0; i < desc1.length; i++) {
    const diff = desc1[i] - desc2[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

// =========================================================================
// Neural Blink Liveness Detection (MediaPipe Blendshapes: eyeBlinkLeft/Right)
// =========================================================================
export interface LivenessState {
  hasBlinked: boolean;
  eyesClosedDetected: boolean;
  blinkCount: number;
  restBlinkBaseline: number | null;
  blinkHistory: number[];
  isLive: boolean;
}

export function createInitialLivenessState(): LivenessState {
  return {
    hasBlinked: false,
    eyesClosedDetected: false,
    blinkCount: 0,
    restBlinkBaseline: null,
    blinkHistory: [],
    isLive: false,
  };
}

function getBlinkScoreFromResult(result: FaceLandmarkerResult): number | null {
  const categories = result.faceBlendshapes?.[0]?.categories;
  if (!categories || categories.length === 0) return null;

  let leftScore = 0;
  let rightScore = 0;
  let found = 0;

  for (const cat of categories) {
    if (cat.categoryName === 'eyeBlinkLeft') {
      leftScore = cat.score;
      found += 1;
    } else if (cat.categoryName === 'eyeBlinkRight') {
      rightScore = cat.score;
      found += 1;
    }
    if (found === 2) break;
  }

  if (found === 0) return null;
  return found === 2 ? (leftScore + rightScore) / 2.0 : Math.max(leftScore, rightScore);
}

export function updateLivenessFromResult(
  state: LivenessState,
  result: FaceLandmarkerResult
): { updatedState: LivenessState; message: string; progress: number } {
  const blinkScore = getBlinkScoreFromResult(result);
  if (blinkScore === null) {
    return {
      updatedState: state,
      message: 'Silakan kedipkan mata 1x untuk verifikasi (bukan foto)',
      progress: state.hasBlinked ? 100 : state.eyesClosedDetected ? 65 : 25,
    };
  }

  const newHistory = [...state.blinkHistory.slice(-19), blinkScore];
  let blinkCount = state.blinkCount;
  let hasBlinked = state.hasBlinked;
  let eyesClosedDetected = state.eyesClosedDetected;

  // Estimate resting open-eye blink score from lowest 40% observations
  const sortedAsc = [...newHistory].sort((a, b) => a - b);
  const lowCount = Math.max(1, Math.ceil(sortedAsc.length * 0.4));
  const restMean = sortedAsc.slice(0, lowCount).reduce((acc, v) => acc + v, 0) / lowCount;

  const restBlinkBaseline =
    !eyesClosedDetected || state.restBlinkBaseline === null
      ? Math.min(restMean, 0.30)
      : Math.min(state.restBlinkBaseline, restMean);

  // Neural blendshape blink thresholds (0.0 open -> ~0.6+ closed)
  const closeThreshold = Math.max(0.36, restBlinkBaseline + 0.18);
  const openThreshold = Math.min(0.26, restBlinkBaseline + 0.12);

  if (!hasBlinked && newHistory.length >= 2) {
    if (!eyesClosedDetected) {
      if (blinkScore >= closeThreshold) {
        eyesClosedDetected = true;
      }
    } else if (blinkScore <= openThreshold) {
      hasBlinked = true;
      blinkCount += 1;
    }
  }

  const isLive = hasBlinked;
  const progress = hasBlinked ? 100 : eyesClosedDetected ? 70 : 25;

  let message = 'Silakan kedipkan mata 1x untuk verifikasi (bukan foto)';
  if (hasBlinked) {
    message = 'Kedipan terverifikasi! Mencocokkan wajah...';
  } else if (eyesClosedDetected) {
    message = 'Kedipan terdeteksi, buka mata Anda...';
  }

  return {
    updatedState: {
      hasBlinked,
      eyesClosedDetected,
      blinkCount,
      restBlinkBaseline,
      blinkHistory: newHistory,
      isLive,
    },
    message,
    progress,
  };
}

// =========================================================================
// Anti-Video-Replay Random Challenge-Response Liveness Engine
// (2 random distinct actions from: turn_left, turn_right, blink, blink_twice
//  + always includes >= 1 head turn + 7s per-step timeout + frontal pose gate)
// =========================================================================
export type LivenessChallengeAction = 'turn_left' | 'turn_right' | 'blink' | 'blink_twice';

export const CHALLENGE_STEP_TIMEOUT_MS = 7000;
const FRONTAL_TIMEOUT_MS = 5000;
const YAW_NEUTRAL_MAX = 0.10;
const YAW_TURN_MIN = 0.14;
const YAW_FRONTAL_MAX = 0.09;

export interface ChallengeLivenessState {
  challenges: [LivenessChallengeAction, LivenessChallengeAction];
  currentStepIndex: number; // 0 = step 1, 1 = step 2, 2 = completed both actions
  stepStartedAt: number | null;
  frontalStartedAt: number | null;
  timeoutCount: number;
  lastResetReason: 'timeout' | null;
  neutralPoseSeen: boolean;
  eyesClosedDetected: boolean;
  blinkCount: number;
  restBlinkBaseline: number | null;
  blinkHistory: number[];
  awaitingFrontal: boolean;
  isLive: boolean;
}

export interface ChallengeLivenessUpdate {
  updatedState: ChallengeLivenessState;
  activeAction: LivenessChallengeAction | null;
  message: string;
  progress: number;
  remainingSeconds: number;
  stepLabel: string;
}

export function getChallengeMeta(action: LivenessChallengeAction): {
  title: string;
  instruction: string;
  shortLabel: string;
} {
  switch (action) {
    case 'turn_left':
      return {
        title: 'Tengok Kiri',
        instruction: 'Tengokkan wajah sedikit ke kiri',
        shortLabel: 'Tengok Kiri',
      };
    case 'turn_right':
      return {
        title: 'Tengok Kanan',
        instruction: 'Tengokkan wajah sedikit ke kanan',
        shortLabel: 'Tengok Kanan',
      };
    case 'blink':
      return {
        title: 'Kedip 1x',
        instruction: 'Kedipkan kedua mata 1x',
        shortLabel: 'Kedip 1x',
      };
    case 'blink_twice':
      return {
        title: 'Kedip 2x',
        instruction: 'Kedipkan kedua mata 2x',
        shortLabel: 'Kedip 2x',
      };
  }
}

export function pickRandomChallenges(
  avoidFirst?: LivenessChallengeAction
): [LivenessChallengeAction, LivenessChallengeAction] {
  const actions: LivenessChallengeAction[] = ['turn_left', 'turn_right', 'blink', 'blink_twice'];
  const isTurn = (a: LivenessChallengeAction) => a === 'turn_left' || a === 'turn_right';

  const validPairs: Array<[LivenessChallengeAction, LivenessChallengeAction]> = [];
  for (const first of actions) {
    for (const second of actions) {
      if (first === second) continue;
      // Ensure at least one directional head-turn is always required so blink-only videos fail
      if (!isTurn(first) && !isTurn(second)) continue;
      validPairs.push([first, second]);
    }
  }

  const filtered = avoidFirst
    ? validPairs.filter(([first]) => first !== avoidFirst)
    : validPairs;
  const candidates = filtered.length > 0 ? filtered : validPairs;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function createInitialChallengeLivenessState(
  previousFirst?: LivenessChallengeAction,
  timeoutCount = 0,
  lastResetReason: 'timeout' | null = null
): ChallengeLivenessState {
  return {
    challenges: pickRandomChallenges(previousFirst),
    currentStepIndex: 0,
    stepStartedAt: null,
    frontalStartedAt: null,
    timeoutCount,
    lastResetReason,
    neutralPoseSeen: false,
    eyesClosedDetected: false,
    blinkCount: 0,
    restBlinkBaseline: null,
    blinkHistory: [],
    awaitingFrontal: false,
    isLive: false,
  };
}

// Mirrored-preview-calibrated head yaw: negative = user turns to their left (screen left),
// positive = user turns to their right (screen right).
export function estimateScreenYaw(landmarks: NormalizedLandmark[]): number {
  const nose = landmarks[1];
  const cheekLeft = landmarks[234];
  const cheekRight = landmarks[454];
  if (!nose || !cheekLeft || !cheekRight) return 0;

  const span = cheekRight.x - cheekLeft.x;
  if (Math.abs(span) < 0.04) return 0;

  const midX = (cheekLeft.x + cheekRight.x) / 2;
  const rawOffset = (nose.x - midX) / Math.abs(span);
  // Preview video uses CSS `transform: scaleX(-1)`, so screen yaw is negated raw offset
  return -rawOffset;
}

export function updateChallengeLivenessFromResult(
  state: ChallengeLivenessState,
  result: FaceLandmarkerResult,
  landmarks: NormalizedLandmark[],
  now = Date.now()
): ChallengeLivenessUpdate {
  if (state.isLive) {
    return {
      updatedState: state,
      activeAction: null,
      message: 'Keaktifan terverifikasi! Mencocokkan wajah...',
      progress: 100,
      remainingSeconds: 0,
      stepLabel: 'Selesai',
    };
  }

  const yaw = estimateScreenYaw(landmarks);

  // Phase 2: Both challenges done, enforce frontal head alignment before descriptor extraction
  if (state.currentStepIndex >= 2) {
    const frontalStartedAt = state.frontalStartedAt ?? now;
    const frontalElapsed = now - frontalStartedAt;

    if (frontalElapsed > FRONTAL_TIMEOUT_MS) {
      const resetState = createInitialChallengeLivenessState(
        state.challenges[0],
        state.timeoutCount + 1,
        'timeout'
      );
      resetState.stepStartedAt = now;
      const nextMeta = getChallengeMeta(resetState.challenges[0]);
      return {
        updatedState: resetState,
        activeAction: resetState.challenges[0],
        message: `Waktu hadap lurus habis — tantangan diacak ulang: ${nextMeta.instruction}`,
        progress: 10,
        remainingSeconds: Math.ceil(CHALLENGE_STEP_TIMEOUT_MS / 1000),
        stepLabel: '1/2',
      };
    }

    if (Math.abs(yaw) <= YAW_FRONTAL_MAX) {
      return {
        updatedState: {
          ...state,
          frontalStartedAt,
          awaitingFrontal: false,
          isLive: true,
        },
        activeAction: null,
        message: 'Keaktifan terverifikasi! Mencocokkan wajah...',
        progress: 100,
        remainingSeconds: 0,
        stepLabel: 'Selesai',
      };
    }

    const frontalRemain = Math.max(1, Math.ceil((FRONTAL_TIMEOUT_MS - frontalElapsed) / 1000));
    return {
      updatedState: {
        ...state,
        frontalStartedAt,
        awaitingFrontal: true,
      },
      activeAction: null,
      message: 'Gerakan terverifikasi! Hadapkan wajah lurus ke kamera...',
      progress: 90,
      remainingSeconds: frontalRemain,
      stepLabel: 'Hadap Lurus',
    };
  }

  // Phase 1: Active Challenge Step (0 or 1)
  const stepStartedAt = state.stepStartedAt ?? now;
  const elapsed = now - stepStartedAt;

  if (elapsed > CHALLENGE_STEP_TIMEOUT_MS) {
    const resetState = createInitialChallengeLivenessState(
      state.challenges[0],
      state.timeoutCount + 1,
      'timeout'
    );
    resetState.stepStartedAt = now;
    const nextMeta = getChallengeMeta(resetState.challenges[0]);
    return {
      updatedState: resetState,
      activeAction: resetState.challenges[0],
      message: `Waktu tantangan habis — acak ulang: ${nextMeta.instruction}`,
      progress: 10,
      remainingSeconds: Math.ceil(CHALLENGE_STEP_TIMEOUT_MS / 1000),
      stepLabel: '1/2',
    };
  }

  const remainingSeconds = Math.max(1, Math.ceil((CHALLENGE_STEP_TIMEOUT_MS - elapsed) / 1000));
  const activeAction = state.challenges[state.currentStepIndex];
  const meta = getChallengeMeta(activeAction);
  const stepBaseProgress = state.currentStepIndex === 0 ? 15 : 55;
  const stepMidProgress = state.currentStepIndex === 0 ? 38 : 75;
  const stepLabel = state.currentStepIndex === 0 ? '1/2' : '2/2';

  let stepCompleted = false;
  let neutralPoseSeen = state.neutralPoseSeen;
  let eyesClosedDetected = state.eyesClosedDetected;
  let blinkCount = state.blinkCount;
  let restBlinkBaseline = state.restBlinkBaseline;
  let blinkHistory = state.blinkHistory;
  let message = `Langkah ${stepLabel}: ${meta.instruction}`;
  let progress = stepBaseProgress;

  if (activeAction === 'turn_left' || activeAction === 'turn_right') {
    if (!neutralPoseSeen && Math.abs(yaw) <= YAW_NEUTRAL_MAX) {
      neutralPoseSeen = true;
    }

    if (!neutralPoseSeen) {
      message = `Hadapkan wajah lurus dulu, lalu ${meta.instruction.toLowerCase()}`;
      progress = stepBaseProgress;
    } else if (activeAction === 'turn_left') {
      if (yaw <= -YAW_TURN_MIN) {
        stepCompleted = true;
      } else if (yaw <= -0.08) {
        message = 'Sedikit lagi tengok ke kiri...';
        progress = stepMidProgress;
      } else {
        message = `Langkah ${stepLabel}: ${meta.instruction}`;
        progress = stepBaseProgress + 8;
      }
    } else {
      if (yaw >= YAW_TURN_MIN) {
        stepCompleted = true;
      } else if (yaw >= 0.08) {
        message = 'Sedikit lagi tengok ke kanan...';
        progress = stepMidProgress;
      } else {
        message = `Langkah ${stepLabel}: ${meta.instruction}`;
        progress = stepBaseProgress + 8;
      }
    }
  } else {
    const targetBlinks = activeAction === 'blink_twice' ? 2 : 1;
    const blinkScore = getBlinkScoreFromResult(result);
    if (blinkScore !== null) {
      blinkHistory = [...state.blinkHistory.slice(-19), blinkScore];
      const sortedAsc = [...blinkHistory].sort((a, b) => a - b);
      const lowCount = Math.max(1, Math.ceil(sortedAsc.length * 0.4));
      const restMean = sortedAsc.slice(0, lowCount).reduce((acc, v) => acc + v, 0) / lowCount;

      restBlinkBaseline =
        !eyesClosedDetected || restBlinkBaseline === null
          ? Math.min(restMean, 0.30)
          : Math.min(restBlinkBaseline, restMean);

      const closeThreshold = Math.max(0.36, restBlinkBaseline + 0.18);
      const openThreshold = Math.min(0.26, restBlinkBaseline + 0.12);

      if (blinkHistory.length >= 2) {
        if (!eyesClosedDetected) {
          if (blinkScore >= closeThreshold) {
            eyesClosedDetected = true;
          }
        } else if (blinkScore <= openThreshold) {
          eyesClosedDetected = false;
          blinkCount += 1;
          if (blinkCount >= targetBlinks) {
            stepCompleted = true;
          }
        }
      }

      if (!stepCompleted) {
        if (eyesClosedDetected) {
          message =
            targetBlinks === 2
              ? `Kedipan ${blinkCount + 1}/2 terdeteksi, buka mata Anda...`
              : 'Kedipan terdeteksi, buka mata Anda...';
          progress = stepMidProgress;
        } else if (targetBlinks === 2 && blinkCount === 1) {
          message = 'Kedipan 1/2 selesai — kedipkan mata 1x lagi...';
          progress = stepMidProgress;
        }
      }
    }
  }

  if (stepCompleted) {
    const nextStepIndex = state.currentStepIndex + 1;
    if (nextStepIndex < 2) {
      const nextAction = state.challenges[nextStepIndex];
      const nextMeta = getChallengeMeta(nextAction);
      return {
        updatedState: {
          ...state,
          currentStepIndex: nextStepIndex,
          stepStartedAt: now,
          lastResetReason: null,
          neutralPoseSeen: false,
          eyesClosedDetected: false,
          blinkCount: 0,
          restBlinkBaseline: null,
          blinkHistory: [],
        },
        activeAction: nextAction,
        message: `Langkah 1 selesai! Langkah 2/2: ${nextMeta.instruction}`,
        progress: 55,
        remainingSeconds: Math.ceil(CHALLENGE_STEP_TIMEOUT_MS / 1000),
        stepLabel: '2/2',
      };
    }

    // Both challenges completed — check immediately if already frontal
    if (Math.abs(yaw) <= YAW_FRONTAL_MAX) {
      return {
        updatedState: {
          ...state,
          currentStepIndex: 2,
          frontalStartedAt: now,
          lastResetReason: null,
          awaitingFrontal: false,
          isLive: true,
        },
        activeAction: null,
        message: 'Keaktifan terverifikasi! Mencocokkan wajah...',
        progress: 100,
        remainingSeconds: 0,
        stepLabel: 'Selesai',
      };
    }

    return {
      updatedState: {
        ...state,
        currentStepIndex: 2,
        frontalStartedAt: now,
        lastResetReason: null,
        awaitingFrontal: true,
        isLive: false,
      },
      activeAction: null,
      message: 'Kedua gerakan terverifikasi! Hadapkan wajah lurus ke kamera...',
      progress: 90,
      remainingSeconds: Math.ceil(FRONTAL_TIMEOUT_MS / 1000),
      stepLabel: 'Hadap Lurus',
    };
  }

  return {
    updatedState: {
      ...state,
      stepStartedAt,
      neutralPoseSeen,
      eyesClosedDetected,
      blinkCount,
      restBlinkBaseline,
      blinkHistory,
    },
    activeAction,
    message,
    progress,
    remainingSeconds,
    stepLabel,
  };
}

// =========================================================================
// MediaPipe Video Tracking + Bounding Box + Eye-Aligned 150x150 Descriptor
// =========================================================================
export interface FastFaceFrameResult {
  landmarks: NormalizedLandmark[];
  rawResult: FaceLandmarkerResult;
  box: { x: number; y: number; width: number; height: number };
}

export function getBoundingBoxFromLandmarks(
  landmarks: NormalizedLandmark[],
  width: number,
  height: number
): { x: number; y: number; width: number; height: number } {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;

  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y > maxY) maxY = lm.y;
  }

  const rawW = (maxX - minX) * width;
  const rawH = (maxY - minY) * height;
  const padX = rawW * 0.08;
  const padTop = rawH * 0.12;
  const padBottom = rawH * 0.05;

  const x = Math.max(0, minX * width - padX);
  const y = Math.max(0, minY * height - padTop);
  const w = Math.min(width - x, rawW + padX * 2);
  const h = Math.min(height - y, rawH + padTop + padBottom);

  return { x, y, width: w, height: h };
}

// Ultra-fast 30-60 FPS face & blendshape detection via MediaPipe VIDEO mode
export async function detectFaceMediaPipeVideo(
  video: HTMLVideoElement
): Promise<FastFaceFrameResult | null> {
  if (!modelsLoaded || !videoLandmarker) {
    try {
      await initFaceApi('/models');
    } catch (e) {
      console.error('Auto init MediaPipe failed:', e);
      return null;
    }
  }

  if (!videoLandmarker || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }

  try {
    const timestamp = Math.max(performance.now(), lastVideoTimestamp + 1);
    lastVideoTimestamp = timestamp;

    const rawResult = videoLandmarker.detectForVideo(video, timestamp);
    const landmarks = rawResult.faceLandmarks?.[0];
    if (!landmarks || landmarks.length === 0) return null;

    const box = getBoundingBoxFromLandmarks(landmarks, video.videoWidth, video.videoHeight);
    return { landmarks, rawResult, box };
  } catch (err) {
    console.error('MediaPipe video detection error:', err);
    return null;
  }
}

// Align & crop a 150x150 portrait directly from MediaPipe eye landmarks (no old detector needed)
export function extractAlignedFaceCanvas(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  landmarks: NormalizedLandmark[]
): HTMLCanvasElement {
  const srcWidth =
    source instanceof HTMLVideoElement
      ? source.videoWidth
      : source instanceof HTMLImageElement
      ? source.naturalWidth || source.width
      : source.width;
  const srcHeight =
    source instanceof HTMLVideoElement
      ? source.videoHeight
      : source instanceof HTMLImageElement
      ? source.naturalHeight || source.height
      : source.height;

  // MediaPipe eye corners: 33 & 133 (left eye), 362 & 263 (right eye)
  const l1 = landmarks[33] || landmarks[0];
  const l2 = landmarks[133] || landmarks[0];
  const r1 = landmarks[362] || landmarks[0];
  const r2 = landmarks[263] || landmarks[0];

  const eyeA = {
    x: ((l1.x + l2.x) / 2) * srcWidth,
    y: ((l1.y + l2.y) / 2) * srcHeight,
  };
  const eyeB = {
    x: ((r1.x + r2.x) / 2) * srcWidth,
    y: ((r1.y + r2.y) / 2) * srcHeight,
  };

  // Ensure pLeft is leftmost in pixel space so rotation stays upright
  const pLeft = eyeA.x <= eyeB.x ? eyeA : eyeB;
  const pRight = eyeA.x <= eyeB.x ? eyeB : eyeA;

  const dx = pRight.x - pLeft.x;
  const dy = pRight.y - pLeft.y;
  const eyeDist = Math.max(Math.hypot(dx, dy), 1);
  const angle = Math.atan2(dy, dx);

  const targetSize = 150;
  const desiredEyeDist = 52; // Standard FaceNet/Dlib 150x150 eye spacing
  const scale = desiredEyeDist / eyeDist;
  const midX = (pLeft.x + pRight.x) / 2;
  const midY = (pLeft.y + pRight.y) / 2;

  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, targetSize, targetSize);
    ctx.save();
    ctx.translate(targetSize * 0.5, targetSize * 0.36);
    ctx.rotate(-angle);
    ctx.scale(scale, scale);
    ctx.translate(-midX, -midY);
    ctx.drawImage(source, 0, 0, srcWidth, srcHeight);
    ctx.restore();
  }

  return canvas;
}

// Compute 128-D face descriptor directly from MediaPipe landmarks (skips old detector & landmarks!)
export async function extractDescriptorFromLandmarks(
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  landmarks: NormalizedLandmark[]
): Promise<Float32Array | null> {
  if (!modelsLoaded) {
    await initFaceApi('/models');
  }

  try {
    const alignedCanvas = extractAlignedFaceCanvas(source, landmarks);
    const descriptor = await faceapi.computeFaceDescriptor(alignedCanvas);
    if (descriptor instanceof Float32Array) {
      return descriptor;
    }
    if (Array.isArray(descriptor) && descriptor[0] instanceof Float32Array) {
      return descriptor[0];
    }
    return null;
  } catch (err) {
    console.error('Descriptor extraction from landmarks failed:', err);
    return null;
  }
}

// Helper for webcam capture or uploaded photo registration
export async function detectFaceAndDescriptor(
  input: HTMLVideoElement | HTMLImageElement
): Promise<{ descriptor: Float32Array; landmarks: NormalizedLandmark[] } | null> {
  if (!modelsLoaded) {
    await initFaceApi('/models');
  }

  if (input instanceof HTMLVideoElement) {
    const frame = await detectFaceMediaPipeVideo(input);
    if (!frame) return null;
    const descriptor = await extractDescriptorFromLandmarks(input, frame.landmarks);
    if (!descriptor) return null;
    return { descriptor, landmarks: frame.landmarks };
  }

  // Static HTMLImageElement (uploaded photo): downscale if huge for instant processing
  const imgLandmarker = await getImageLandmarker();
  const natW = input.naturalWidth || input.width;
  const natH = input.naturalHeight || input.height;
  if (natW === 0 || natH === 0) return null;

  let processSource: HTMLImageElement | HTMLCanvasElement = input;
  const maxDim = 960;
  if (natW > maxDim || natH > maxDim) {
    const scale = maxDim / Math.max(natW, natH);
    const scaled = document.createElement('canvas');
    scaled.width = Math.round(natW * scale);
    scaled.height = Math.round(natH * scale);
    const ctx = scaled.getContext('2d');
    if (ctx) {
      ctx.drawImage(input, 0, 0, scaled.width, scaled.height);
      processSource = scaled;
    }
  }

  const result = imgLandmarker.detect(processSource);
  const landmarks = result.faceLandmarks?.[0];
  if (!landmarks || landmarks.length === 0) return null;

  const descriptor = await extractDescriptorFromLandmarks(processSource, landmarks);
  if (!descriptor) return null;
  return { descriptor, landmarks };
}

// Find closest matching student given a 128-D face descriptor
export function matchFaceToStudents(
  candidateDescriptor: Float32Array,
  registeredStudents: Array<{
    student_id: number;
    student_name: string;
    nis: string;
    class_name: string;
    photo_url?: string;
    descriptors: number[][];
  }>,
  threshold = 0.56
): {
  match: {
    student_id: number;
    student_name: string;
    nis: string;
    class_name: string;
    photo_url?: string;
  } | null;
  distance: number;
  confidence: number;
} {
  let minDistance = 10.0;
  let bestStudent: {
    student_id: number;
    student_name: string;
    nis: string;
    class_name: string;
    photo_url?: string;
  } | null = null;

  for (const s of registeredStudents) {
    for (const desc of s.descriptors) {
      const dist = euclideanDistance(candidateDescriptor, desc);
      if (dist < minDistance) {
        minDistance = dist;
        bestStudent = {
          student_id: s.student_id,
          student_name: s.student_name,
          nis: s.nis,
          class_name: s.class_name,
          photo_url: s.photo_url,
        };
      }
    }
  }

  if (bestStudent && minDistance <= threshold) {
    const confidence = Math.max(0, Math.min(100, Math.round((1 - minDistance / 0.68) * 100)));
    return {
      match: bestStudent,
      distance: minDistance,
      confidence,
    };
  }

  return {
    match: null,
    distance: minDistance,
    confidence: 0,
  };
}

// Sound chime synthesizer using browser Web Audio API
export function playAttendanceSound(isLate = false) {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (!isLate) {
      // Pleasant double success chime (C5 -> E5 -> G5)
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.12);
      osc.frequency.setValueAtTime(783.99, now + 0.24);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.start(now);
      osc.stop(now + 0.6);
    } else {
      // Gentle warning chime (A4 -> F4)
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(349.23, now + 0.2);
      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.start(now);
      osc.stop(now + 0.55);
    }
  } catch (e) {
    console.warn('Web Audio playback failed:', e);
  }
}
