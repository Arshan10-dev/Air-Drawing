// ──────────────────────────────────────────────
// IMPORTS
// ──────────────────────────────────────────────
import {
  FilesetResolver,
  HandLandmarker
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";


// ══════════════════════════════════════════════════════════════
// SECTION 1 · CONSTANTS
// ══════════════════════════════════════════════════════════════

const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],          // thumb
  [0,5],[5,6],[6,7],[7,8],          // index
  [0,9],[9,10],[10,11],[11,12],     // middle
  [0,13],[13,14],[14,15],[15,16],   // ring
  [0,17],[17,18],[18,19],[19,20],   // pinky
  [5,9],[9,13],[13,17],             // palm arch
];

const TIP_IDS = [4, 8, 12, 16, 20];

const G = {
  NONE:    'NONE',
  DRAW:    'DRAW',
  SELECT:  'SELECT',
  ERASE:   'ERASE',
  FIST:    'FIST',
  THUMBUP: 'THUMBUP',
};

const FIST_HOLD_MS = 2000;
const SAVE_COOLDOWN_MS = 2500;
const MAX_HISTORY = 40;
const SMOOTH_ALPHA = 0.28;       // lower = smoother but more lag
const COLOR_HOVER_RADIUS = 32;   // px distance to trigger color select


// ══════════════════════════════════════════════════════════════
// SECTION 2 · STATE
// ══════════════════════════════════════════════════════════════

const S = {
  // Drawing
  mode: 'draw',         // 'draw' | 'erase' | 'shapes'
  color: '#ffffff',
  brushSize: 5,
  opacity: 1.0,
  glowIntensity: 5,
  isDrawing: false,
  lastX: 0, lastY: 0,
  currentStroke: [],

  // History
  history: [],
  redoStack: [],
  totalStrokes: 0,
  totalPoints: 0,

  // Gesture
  gesture: G.NONE,
  fistStart: null,
  saveCooldown: 0,
  gestureErasePrev: false,  // were we erasing last frame

  // Landmarks
  smooth: null,

  // Perf
  fps: 0, frameCount: 0, fpsTimer: 0,

  // System
  aiReady: false,
  camReady: false,
  appVisible: false,
  kbVisible: false,
};


// ══════════════════════════════════════════════════════════════
// SECTION 3 · DOM REFS
// ══════════════════════════════════════════════════════════════

const $ = id => document.getElementById(id);
const welcome   = $('welcome');
const app       = $('app');
const webcam    = $('webcam');
const drawCv    = $('draw-canvas');
const overCv    = $('overlay-canvas');
const bgCv      = $('bg-canvas');
const camPrompt = $('cam-prompt');

const aiBadge   = $('ai-badge');
const camBadge  = $('cam-badge');
const fpsEl     = $('fps-el');
const modePill  = $('mode-pill');

const fistRing  = $('fist-ring');
const fistArc   = $('fist-arc');

const statusFlash = $('status-flash');
const actionToast = $('action-toast');
const shapeToast  = $('shape-toast');
const kbPanel     = $('kb-panel');

const stStrokes = $('st-strokes');
const stPoints  = $('st-points');
const stHist    = $('st-hist');

const dCtx = drawCv.getContext('2d');
const oCtx = overCv.getContext('2d');
const bCtx = bgCv.getContext('2d');

const wBar    = $('w-bar');
const wStatus = $('w-status');
const wStart  = $('w-start');


// ══════════════════════════════════════════════════════════════
// SECTION 4 · CANVAS RESIZE
// ══════════════════════════════════════════════════════════════

function resizeAll() {
  const vp = $('viewport');
  const w = vp.clientWidth, h = vp.clientHeight;

  // Preserve drawing
  let saved = null;
  if (drawCv.width > 0 && drawCv.height > 0) {
    try { saved = dCtx.getImageData(0, 0, drawCv.width, drawCv.height); } catch {}
  }

  drawCv.width  = overCv.width  = w;
  drawCv.height = overCv.height = h;

  bgCv.width  = window.innerWidth;
  bgCv.height = window.innerHeight;

  if (saved) dCtx.putImageData(saved, 0, 0);
}

window.addEventListener('resize', resizeAll);


// ══════════════════════════════════════════════════════════════
// SECTION 5 · PARTICLE BACKGROUND
// ══════════════════════════════════════════════════════════════

const PTCL = [];
(function initParticles() {
  const cols = ['rgba(0,245,255,', 'rgba(0,119,255,', 'rgba(180,76,255,'];
  for (let i = 0; i < 90; i++) {
    PTCL.push({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: Math.random() * 1.4 + 0.25,
      vx: (Math.random() - 0.5) * 0.28,
      vy: (Math.random() - 0.5) * 0.28,
      a: Math.random() * 0.35 + 0.08,
      c: cols[Math.floor(Math.random() * cols.length)],
      off: Math.random() * Math.PI * 2,
    });
  }
})();

function tickParticles(ts) {
  const W = bgCv.width, H = bgCv.height;
  bCtx.clearRect(0, 0, W, H);

  // Deep gradient bg
  const g = bCtx.createRadialGradient(W/2, H/2, 0, W/2, H/2, W * 0.72);
  g.addColorStop(0, 'rgba(6,10,30,1)');
  g.addColorStop(1, 'rgba(3,4,12,1)');
  bCtx.fillStyle = g;
  bCtx.fillRect(0, 0, W, H);

  for (const p of PTCL) {
    p.x = (p.x + p.vx + W) % W;
    p.y = (p.y + p.vy + H) % H;
    const flicker = 0.82 + 0.18 * Math.sin(ts * 0.0009 + p.off);
    bCtx.beginPath();
    bCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    bCtx.fillStyle = `${p.c}${(p.a * flicker).toFixed(2)})`;
    bCtx.fill();
  }

  requestAnimationFrame(tickParticles);
}


// ══════════════════════════════════════════════════════════════
// SECTION 6 · MEDIAPIPE HAND LANDMARKER
// ══════════════════════════════════════════════════════════════

let landmarker = null;

async function initAI() {
  setLoad(5, 'Loading MediaPipe WASM runtime…');
  const resolver = await FilesetResolver.forVisionTasks(
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
  );

  setLoad(38, 'Downloading hand landmark model…');
  landmarker = await HandLandmarker.createFromOptions(resolver, {
    baseOptions: {
      modelAssetPath:
        'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
      delegate: 'GPU',
    },
    runningMode: 'VIDEO',
    numHands: 1,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence:  0.55,
    minTrackingConfidence:      0.45,
  });

  setLoad(80, 'Model ready — starting camera…');
  S.aiReady = true;
  aiBadge.textContent = '● AI READY';
  aiBadge.classList.add('live');
}


// ══════════════════════════════════════════════════════════════
// SECTION 7 · WEBCAM
// ══════════════════════════════════════════════════════════════

async function startCam() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
    });
    webcam.srcObject = stream;
    await new Promise(res => webcam.addEventListener('loadeddata', res, { once: true }));
    S.camReady = true;
    camBadge.textContent = '● CAM LIVE';
    camBadge.classList.add('live');
    camPrompt.classList.remove('show');
    return true;
  } catch (err) {
    console.error('Webcam:', err);
    camPrompt.classList.add('show');
    return false;
  }
}


// ══════════════════════════════════════════════════════════════
// SECTION 8 · GESTURE CLASSIFICATION
// ══════════════════════════════════════════════════════════════

/**
 * Returns a GESTURE constant from 21 normalised landmarks.
 * Coordinate system: x left→right (pre-mirror), y top→bottom.
 * After mirroring, lm[i].x is already flipped.
 */
function classifyGesture(lm) {
  // Finger tip / pip / mcp indices (index,middle,ring,pinky)
  const TIPS = [8, 12, 16, 20];
  const PIPS = [6, 10, 14, 18];

  // Is finger extended? Tip must be clearly above (lower y) than PIP
  const ext = (fi) => lm[TIPS[fi]].y < lm[PIPS[fi]].y - 0.025;

  const iUp = ext(0), mUp = ext(1), rUp = ext(2), pUp = ext(3);
  const extCount = [iUp, mUp, rUp, pUp].filter(Boolean).length;

  const thumbTip = lm[4], thumbMcp = lm[2];
  const wrist    = lm[0];

  // Thumb up — tip significantly above wrist, all fingers closed
  const thumbWristDy = wrist.y - thumbTip.y; // positive = tip above wrist
  if (thumbWristDy > 0.12 && extCount === 0) return G.THUMBUP;

  // Fist — all closed
  if (extCount === 0) return G.FIST;

  // Draw — only index
  if (iUp && !mUp && !rUp && !pUp) return G.DRAW;

  // Select — index + middle
  if (iUp && mUp && !rUp && !pUp) return G.SELECT;

  // Erase — three fingers (index, middle, ring)
  if (iUp && mUp && rUp && !pUp) return G.ERASE;

  return G.NONE;
}


// ══════════════════════════════════════════════════════════════
// SECTION 9 · LANDMARK SMOOTHING (exponential moving average)
// ══════════════════════════════════════════════════════════════

function smoothLM(raw) {
  if (!S.smooth || S.smooth.length !== raw.length) {
    S.smooth = raw.map(p => ({ x: p.x, y: p.y, z: p.z }));
    return S.smooth;
  }
  const a = SMOOTH_ALPHA;
  for (let i = 0; i < raw.length; i++) {
    S.smooth[i].x += a * (raw[i].x - S.smooth[i].x);
    S.smooth[i].y += a * (raw[i].y - S.smooth[i].y);
    S.smooth[i].z += a * (raw[i].z - S.smooth[i].z);
  }
  return S.smooth;
}


// ══════════════════════════════════════════════════════════════
// SECTION 10 · DRAWING ENGINE
// ══════════════════════════════════════════════════════════════

// ── History ──────────────────────────────────────

function snapshot() {
  const img = dCtx.getImageData(0, 0, drawCv.width, drawCv.height);
  S.history.push(img);
  if (S.history.length > MAX_HISTORY) S.history.shift();
  S.redoStack = [];
}

function undo() {
  if (!S.history.length) return;
  S.redoStack.push(dCtx.getImageData(0, 0, drawCv.width, drawCv.height));
  dCtx.putImageData(S.history.pop(), 0, 0);
  toast(actionToast, 'UNDO ↩');
}

function redo() {
  if (!S.redoStack.length) return;
  S.history.push(dCtx.getImageData(0, 0, drawCv.width, drawCv.height));
  dCtx.putImageData(S.redoStack.pop(), 0, 0);
  toast(actionToast, 'REDO ↪');
}

// ── Clear / Save ──────────────────────────────────

function clearCanvas(silent) {
  snapshot();
  dCtx.clearRect(0, 0, drawCv.width, drawCv.height);
  S.totalStrokes = 0;
  S.totalPoints  = 0;
  if (!silent) flash('CANVAS CLEARED');
}

function saveImage() {
  const tmp = document.createElement('canvas');
  tmp.width = drawCv.width; tmp.height = drawCv.height;
  const tc = tmp.getContext('2d');
  tc.fillStyle = '#04050f';
  tc.fillRect(0, 0, tmp.width, tmp.height);
  tc.drawImage(drawCv, 0, 0);
  const a = document.createElement('a');
  a.download = `airdraw_${Date.now()}.png`;
  a.href = tmp.toDataURL('image/png');
  a.click();
  flash('IMAGE SAVED 💾');
}

// ── Stroke primitives ─────────────────────────────

function beginStroke(x, y) {
  if (S.isDrawing) return;
  snapshot();
  S.isDrawing = true;
  S.lastX = x; S.lastY = y;
  S.currentStroke = [{ x, y }];

  // Move-only point to mark start (needed for single-tap dots)
  dCtx.beginPath();
  dCtx.arc(x, y, getEffectiveSize() / 2, 0, Math.PI * 2);
  dCtx.fillStyle = getEffectiveColor();
  applyGlow(dCtx);
  dCtx.fill();
  resetGlow(dCtx);
}

function addPoint(x, y) {
  if (!S.isDrawing) return;
  S.currentStroke.push({ x, y });
  S.totalPoints++;

  const ctx   = dCtx;
  const size  = getEffectiveSize();
  const color = getEffectiveColor();
  const isErase = isErasing();

  ctx.globalCompositeOperation = isErase ? 'destination-out' : 'source-over';
  ctx.globalAlpha = S.opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth   = size;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';

  if (!isErase && S.glowIntensity > 0) {
    ctx.shadowColor = color;
    ctx.shadowBlur  = S.glowIntensity * 2.8;
  }

  ctx.beginPath();
  ctx.moveTo(S.lastX, S.lastY);
  ctx.lineTo(x, y);
  ctx.stroke();

  // Inner white-hot core for neon feel
  if (!isErase && S.glowIntensity > 3) {
    ctx.shadowBlur  = S.glowIntensity * 0.8;
    ctx.lineWidth   = size * 0.35;
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = S.opacity * 0.28;
    ctx.beginPath();
    ctx.moveTo(S.lastX, S.lastY);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.shadowBlur = 0;

  S.lastX = x; S.lastY = y;
}

function finishStroke() {
  if (!S.isDrawing) return;
  S.isDrawing = false;
  S.totalStrokes++;

  if (S.mode === 'shapes' && S.currentStroke.length > 12) {
    detectAndReplaceShape(S.currentStroke);
  }
}

function getEffectiveSize() {
  return isErasing() ? S.brushSize * 3.5 : S.brushSize;
}
function getEffectiveColor() {
  return isErasing() ? 'rgba(0,0,0,1)' : S.color;
}
function isErasing() {
  return S.mode === 'erase' || S.gesture === G.ERASE;
}

function applyGlow(ctx) {
  if (S.glowIntensity > 0 && !isErasing()) {
    ctx.shadowColor = S.color;
    ctx.shadowBlur  = S.glowIntensity * 3;
  }
}
function resetGlow(ctx) { ctx.shadowBlur = 0; }


// ══════════════════════════════════════════════════════════════
// SECTION 11 · SHAPE RECOGNITION
// ══════════════════════════════════════════════════════════════

function detectAndReplaceShape(pts) {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const W  = x1 - x0, H = y1 - y0;
  if (W < 10 || H < 10) return; // too small

  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const start = pts[0], end = pts[pts.length - 1];
  const closeDist = Math.hypot(start.x - end.x, start.y - end.y);
  const diagLen   = Math.hypot(W, H);
  const closed    = closeDist < diagLen * 0.28;
  const perim     = pathLength(pts);
  const aspect    = W / (H || 1);

  let shape = null;

  if (closed) {
    // Circularity: 1.0 = perfect circle
    const area = W * H;
    const circ  = (4 * Math.PI * area) / (perim * perim);

    if (circ > 0.55 && aspect > 0.55 && aspect < 1.8) {
      shape = 'CIRCLE';
      renderShape('circle', cx, cy, Math.max(W, H) / 2, W, H);

    } else if (aspect > 0.82 && aspect < 1.22) {
      shape = 'SQUARE';
      renderShape('square', cx, cy, 0, Math.max(W,H), Math.max(W,H));

    } else {
      const corners = countCorners(pts);
      if (corners <= 4) {
        shape = 'TRIANGLE';
        renderShape('triangle', cx, cy, 0, W, H);
      } else {
        shape = 'RECTANGLE';
        renderShape('rectangle', cx, cy, 0, W, H);
      }
    }
  } else {
    // Openpath — check if it's a straight line
    const straightness = diagLen / (perim || 1);
    if (straightness > 0.86) {
      shape = 'LINE';
      renderShape('line', start.x, start.y, 0, end.x - start.x, end.y - start.y);
    }
  }

  if (shape) toast(shapeToast, `⬡ SHAPE: ${shape}`);
}

function pathLength(pts) {
  let l = 0;
  for (let i = 1; i < pts.length; i++)
    l += Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y);
  return l;
}

function countCorners(pts) {
  const step = Math.max(1, Math.floor(pts.length / 24));
  let corners = 0;
  for (let i = step; i < pts.length - step; i += step) {
    const ax = pts[i].x   - pts[i-step].x, ay = pts[i].y   - pts[i-step].y;
    const bx = pts[i+step].x - pts[i].x,   by = pts[i+step].y - pts[i].y;
    const dot   = ax*bx + ay*by;
    const cross = Math.abs(ax*by - ay*bx);
    const angle = Math.atan2(cross, dot) * 180 / Math.PI;
    if (angle > 32) corners++;
  }
  return corners;
}

function renderShape(type, cx, cy, r, pw, ph) {
  // Roll back to snapshot, then draw perfect shape
  if (S.history.length) dCtx.putImageData(S.history[S.history.length - 1], 0, 0);
  else dCtx.clearRect(0, 0, drawCv.width, drawCv.height);

  const ctx = dCtx;
  ctx.globalAlpha = S.opacity;
  ctx.strokeStyle = S.color;
  ctx.lineWidth   = S.brushSize;
  ctx.lineCap     = 'round';
  ctx.lineJoin    = 'round';
  ctx.shadowColor = S.color;
  ctx.shadowBlur  = S.glowIntensity * 3;

  ctx.beginPath();
  switch (type) {
    case 'circle':
      ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
      break;
    case 'square': {
      const s = Math.max(pw, ph) * 0.88;
      ctx.rect(cx - s/2, cy - s/2, s, s);
      break;
    }
    case 'rectangle':
      ctx.rect(cx - pw*0.44, cy - ph*0.44, pw*0.88, ph*0.88);
      break;
    case 'triangle': {
      const hw = pw * 0.44, hh = ph * 0.44;
      ctx.moveTo(cx, cy - hh);
      ctx.lineTo(cx + hw, cy + hh);
      ctx.lineTo(cx - hw, cy + hh);
      ctx.closePath();
      break;
    }
    case 'line':
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + pw, cy + ph);
      break;
  }
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}


// ══════════════════════════════════════════════════════════════
// SECTION 12 · OVERLAY RENDERER
// ══════════════════════════════════════════════════════════════

function renderOverlay(lm, gesture, ts) {
  const ctx = oCtx;
  const W = overCv.width, H = overCv.height;
  ctx.clearRect(0, 0, W, H);

  // Convert normalised → pixel (mirror X)
  const px = l => (1 - l.x) * W;
  const py = l => l.y * H;

  // ── Skeleton ──────────────────────────────────────────────
  for (const [a, b] of CONNECTIONS) {
    const ax = px(lm[a]), ay = py(lm[a]);
    const bx = px(lm[b]), by = py(lm[b]);

    // Depth tint: z < 0 = closer to camera → brighter
    const depth = Math.max(0, Math.min(1, 0.5 - lm[a].z * 2));
    const alpha = 0.45 + depth * 0.4;

    const gr = ctx.createLinearGradient(ax, ay, bx, by);
    gr.addColorStop(0, `rgba(0,245,255,${alpha})`);
    gr.addColorStop(1, `rgba(0,119,255,${alpha * 0.7})`);

    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = gr;
    ctx.lineWidth   = 1.8;
    ctx.shadowColor = '#00f5ff';
    ctx.shadowBlur  = 5;
    ctx.stroke();
  }
  ctx.shadowBlur = 0;

  // ── Landmark dots ─────────────────────────────────────────
  for (let i = 0; i < lm.length; i++) {
    const x = px(lm[i]), y = py(lm[i]);
    const isTip = TIP_IDS.includes(i);
    const r = isTip ? 5 : 2.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle   = isTip ? '#ffffff' : 'rgba(0,245,255,0.75)';
    ctx.shadowColor = '#00f5ff';
    ctx.shadowBlur  = isTip ? 12 : 4;
    ctx.fill();
  }
  ctx.shadowBlur = 0;

  // ── Index fingertip cursor ────────────────────────────────
  const tip  = lm[8];
  const tx = px(tip), ty = py(tip);
  const pulse = 1 + 0.14 * Math.sin(ts * 0.007);
  const cursorColor = isErasing() ? '#ff2d55' : S.color;

  // Outer ring
  ctx.beginPath();
  ctx.arc(tx, ty, 16 * pulse, 0, Math.PI * 2);
  ctx.strokeStyle = cursorColor;
  ctx.lineWidth   = 1.5;
  ctx.globalAlpha = 0.55;
  ctx.shadowColor = cursorColor;
  ctx.shadowBlur  = 14;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Inner fill dot
  ctx.beginPath();
  ctx.arc(tx, ty, 4.5, 0, Math.PI * 2);
  ctx.fillStyle   = cursorColor;
  ctx.shadowColor = cursorColor;
  ctx.shadowBlur  = 18;
  ctx.fill();
  ctx.shadowBlur = 0;

  // Brush size ring (faint)
  ctx.beginPath();
  ctx.arc(tx, ty, getEffectiveSize() / 2, 0, Math.PI * 2);
  ctx.strokeStyle = cursorColor;
  ctx.lineWidth   = 0.8;
  ctx.globalAlpha = 0.22;
  ctx.stroke();
  ctx.globalAlpha = 1;

  // ── Drawing light trail ───────────────────────────────────
  if (S.isDrawing && S.currentStroke.length > 2) {
    const trail = S.currentStroke.slice(-14);
    ctx.beginPath();
    ctx.moveTo(trail[0].x, trail[0].y);
    for (let i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
    ctx.strokeStyle = S.color;
    ctx.lineWidth   = S.brushSize * 0.6;
    ctx.globalAlpha = 0.28;
    ctx.shadowColor = S.color;
    ctx.shadowBlur  = 10;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowBlur  = 0;
  }

  // ── Gesture label near wrist ──────────────────────────────
  const wx = px(lm[0]), wy = py(lm[0]);
  if (gesture !== G.NONE) {
    ctx.font        = '700 9.5px "Share Tech Mono", monospace';
    ctx.fillStyle   = 'rgba(0,245,255,0.65)';
    ctx.shadowColor = '#00f5ff';
    ctx.shadowBlur  = 5;
    ctx.fillText(gesture, wx + 16, wy + 6);
    ctx.shadowBlur  = 0;
  }
}


// ══════════════════════════════════════════════════════════════
// SECTION 13 · COLOR HOVER DETECTION
// ══════════════════════════════════════════════════════════════

function checkColorHover(fx, fy) {
  // Only trigger on DRAW gesture (avoid accidental color changes)
  if (S.gesture !== G.DRAW && S.gesture !== G.SELECT) return;

  const vp = $('viewport').getBoundingClientRect();
  for (const sw of document.querySelectorAll('.swatch')) {
    const r = sw.getBoundingClientRect();
    const sx = r.left - vp.left + r.width  / 2;
    const sy = r.top  - vp.top  + r.height / 2;
    if (Math.hypot(fx - sx, fy - sy) < COLOR_HOVER_RADIUS) {
      const c = sw.dataset.color;
      if (c && c !== S.color) pickColor(sw);
    }
  }
}


// ══════════════════════════════════════════════════════════════
// SECTION 14 · MAIN TRACKING LOOP
// ══════════════════════════════════════════════════════════════

function loop(ts) {
  requestAnimationFrame(loop);

  // FPS
  S.frameCount++;
  if (ts - S.fpsTimer > 600) {
    S.fps = Math.round(S.frameCount * 1000 / (ts - S.fpsTimer));
    S.frameCount = 0; S.fpsTimer = ts;
    fpsEl.textContent = `${S.fps} FPS`;
  }

  // Stats
  stStrokes.textContent = S.totalStrokes;
  stPoints.textContent  = S.totalPoints;
  stHist.textContent    = S.history.length;

  if (!S.aiReady || !S.camReady || webcam.readyState < 2) return;

  // Detect
  let res;
  try { res = landmarker.detectForVideo(webcam, ts); }
  catch (e) { return; }

  if (!res?.landmarks?.length) {
    if (S.isDrawing) finishStroke();
    S.smooth = null;
    oCtx.clearRect(0, 0, overCv.width, overCv.height);
    setGestureUI(G.NONE);
    fistRing.classList.remove('show');
    return;
  }

  const lm = smoothLM(res.landmarks[0]);
  const W  = drawCv.width, H = drawCv.height;

  // Mirror fingertip to canvas coords
  const tip = lm[8];
  const fx = (1 - tip.x) * W;
  const fy = tip.y * H;

  const g = classifyGesture(lm);
  S.gesture = g;

  handleGesture(g, fx, fy, ts);
  renderOverlay(lm, g, ts);
  setGestureUI(g);
  checkColorHover(fx, fy);
}


// ══════════════════════════════════════════════════════════════
// SECTION 15 · GESTURE HANDLER
// ══════════════════════════════════════════════════════════════

function handleGesture(g, fx, fy, ts) {

  // Reset fist unless we're holding it
  if (g !== G.FIST) {
    S.fistStart = null;
    fistRing.classList.remove('show');
  }

  switch (g) {

    case G.DRAW: {
      // If we were erasing via gesture, end that stroke
      if (S.gestureErasePrev) { finishStroke(); }
      S.gestureErasePrev = false;

      if (!S.isDrawing) beginStroke(fx, fy);
      else              addPoint(fx, fy);
      break;
    }

    case G.ERASE: {
      // Gesture erase overrides tool mode temporarily
      if (!S.gestureErasePrev && S.isDrawing) finishStroke();
      S.gestureErasePrev = true;

      // Force erase mode for drawing calls
      const prev = S.mode; S.mode = 'erase';
      if (!S.isDrawing) beginStroke(fx, fy);
      else              addPoint(fx, fy);
      S.mode = prev;
      break;
    }

    case G.SELECT: {
      if (S.isDrawing) finishStroke();
      S.gestureErasePrev = false;
      break;
    }

    case G.FIST: {
      if (S.isDrawing) finishStroke();
      S.gestureErasePrev = false;
      if (!S.fistStart) S.fistStart = ts;

      const elapsed  = ts - S.fistStart;
      const progress = Math.min(elapsed / FIST_HOLD_MS, 1);
      const circ = 2 * Math.PI * 46; // circumference for r=46
      fistArc.style.strokeDashoffset = (circ * (1 - progress)).toFixed(2);
      fistRing.classList.add('show');

      if (elapsed >= FIST_HOLD_MS) {
        clearCanvas(false);
        S.fistStart = null;
        fistRing.classList.remove('show');
      }
      break;
    }

    case G.THUMBUP: {
      if (S.isDrawing) finishStroke();
      S.gestureErasePrev = false;
      if (ts - S.saveCooldown > SAVE_COOLDOWN_MS) {
        S.saveCooldown = ts;
        saveImage();
      }
      break;
    }

    default: {
      if (S.isDrawing) finishStroke();
      S.gestureErasePrev = false;
      break;
    }
  }
}


// ══════════════════════════════════════════════════════════════
// SECTION 16 · UI HELPERS
// ══════════════════════════════════════════════════════════════

// Toast timers
const _timers = {};
function toast(el, text, ms = 1600) {
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(_timers[el.id]);
  _timers[el.id] = setTimeout(() => el.classList.remove('show'), ms);
}

let _flashTimer;
function flash(text, ms = 1900) {
  statusFlash.textContent = text;
  statusFlash.classList.add('show');
  clearTimeout(_flashTimer);
  _flashTimer = setTimeout(() => statusFlash.classList.remove('show'), ms);
}

function setGestureUI(g) {
  document.querySelectorAll('.g-item').forEach(el => el.classList.remove('lit'));
  const map = {
    [G.DRAW]:    'g-draw',
    [G.SELECT]:  'g-select',
    [G.ERASE]:   'g-erase',
    [G.FIST]:    'g-fist',
    [G.THUMBUP]: 'g-save',
  };
  if (map[g]) document.getElementById(map[g])?.classList.add('lit');
  updateModePill(g);
}

function updateModePill(g) {
  modePill.className = '';
  const erase = isErasing();

  if (erase || g === G.ERASE) {
    modePill.textContent = '✕ ERASING';
    modePill.className   = 'erase';
  } else if (g === G.SELECT) {
    modePill.textContent = '◎ SELECT MODE';
    modePill.className   = 'select';
  } else if (g === G.DRAW) {
    modePill.textContent = S.mode === 'shapes' ? '⬡ SHAPE DRAW' : '✏ DRAWING';
    modePill.className   = S.mode === 'shapes' ? 'shapes' : 'draw';
  } else if (g === G.THUMBUP) {
    modePill.textContent = '💾 SAVING…';
    modePill.className   = 'select';
  } else if (g === G.FIST) {
    modePill.textContent = '✊ HOLD TO CLEAR';
    modePill.className   = 'erase';
  } else {
    modePill.textContent = S.mode === 'erase'  ? '✕ ERASE READY'
                         : S.mode === 'shapes' ? '⬡ SHAPES READY'
                         : '✦ STANDBY';
    modePill.className   = S.mode === 'erase' ? 'erase'
                         : S.mode === 'shapes' ? 'shapes' : '';
  }
}

function pickColor(swEl) {
  document.querySelectorAll('.swatch').forEach(s => s.classList.remove('sel'));
  swEl.classList.add('sel');
  S.color = swEl.dataset.color;
}

function setMode(m) {
  S.mode = m;
  ['btn-draw','btn-erase','btn-shapes'].forEach(id => $(`${id}`)?.classList.remove('on'));
  const map = { draw: 'btn-draw', erase: 'btn-erase', shapes: 'btn-shapes' };
  $(map[m])?.classList.add('on');

  // btn colour for erase / shapes
  $('btn-erase')?.classList.toggle('red-on', m === 'erase');
  $('btn-shapes')?.classList.toggle('yel-on', m === 'shapes');
}

function toggleKb() {
  S.kbVisible = !S.kbVisible;
  kbPanel.classList.toggle('show', S.kbVisible);
}


// ══════════════════════════════════════════════════════════════
// SECTION 17 · KEYBOARD SHORTCUTS
// ══════════════════════════════════════════════════════════════

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
  switch (k) {
    case 'd': setMode('draw'); break;
    case 'e': setMode(S.mode === 'erase' ? 'draw' : 'erase'); break;
    case 's': setMode(S.mode === 'shapes' ? 'draw' : 'shapes'); break;
    case 'z': undo(); break;
    case 'y': redo(); break;
    case 'x': clearCanvas(false); break;
    case 'p': saveImage(); break;
    case 'f': toggleFS(); break;
    case '?': toggleKb(); break;
    case '+': case '=':
      S.brushSize = Math.min(40, S.brushSize + 1);
      syncSlider('sl-size', 'lbl-size', S.brushSize, v => v + 'px');
      break;
    case '-':
      S.brushSize = Math.max(1, S.brushSize - 1);
      syncSlider('sl-size', 'lbl-size', S.brushSize, v => v + 'px');
      break;
  }
});

function syncSlider(slId, lblId, val, fmt) {
  $(slId).value = val;
  $(lblId).textContent = fmt(val);
}

function toggleFS() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
}


// ══════════════════════════════════════════════════════════════
// SECTION 18 · UI EVENT LISTENERS
// ══════════════════════════════════════════════════════════════

function wireUI() {
  $('btn-draw').addEventListener('click',   () => setMode('draw'));
  $('btn-erase').addEventListener('click',  () => setMode('erase'));
  $('btn-shapes').addEventListener('click', () => setMode('shapes'));
  $('btn-undo').addEventListener('click',   undo);
  $('btn-redo').addEventListener('click',   redo);
  $('btn-clear').addEventListener('click',  () => clearCanvas(false));
  $('btn-save').addEventListener('click',   saveImage);
  $('btn-fs').addEventListener('click',     toggleFS);
  $('btn-kb').addEventListener('click',     toggleKb);

  document.querySelectorAll('.swatch').forEach(sw =>
    sw.addEventListener('click', () => pickColor(sw))
  );

  $('sl-size').addEventListener('input', e => {
    S.brushSize = +e.target.value;
    $('lbl-size').textContent = S.brushSize + 'px';
  });
  $('sl-opacity').addEventListener('input', e => {
    S.opacity = +e.target.value / 100;
    $('lbl-opacity').textContent = e.target.value + '%';
  });
  $('sl-glow').addEventListener('input', e => {
    S.glowIntensity = +e.target.value;
    $('lbl-glow').textContent = e.target.value;
  });

  $('w-start').addEventListener('click', () => {
    welcome.classList.add('out');
    setTimeout(() => {
      welcome.style.display = 'none';
      app.style.display = 'block';
      S.appVisible = true;
      resizeAll();
    }, 900);
  });

  $('retry-cam').addEventListener('click', async () => {
    camPrompt.classList.remove('show');
    await startCam();
  });
}


// ══════════════════════════════════════════════════════════════
// SECTION 19 · LOADING PROGRESS
// ══════════════════════════════════════════════════════════════

function setLoad(pct, msg) {
  wBar.style.width = pct + '%';
  wStatus.textContent = msg;
}
const delay = ms => new Promise(r => setTimeout(r, ms));


// ══════════════════════════════════════════════════════════════
// SECTION 20 · BOOT
// ══════════════════════════════════════════════════════════════

async function boot() {
  // Start particle BG immediately
  requestAnimationFrame(tickParticles);

  wireUI();
  setLoad(4, 'Starting up…');
  await delay(280);

  try {
    await initAI();
  } catch (err) {
    console.error('AI init failed:', err);
    setLoad(80, 'AI model error — continuing in demo mode');
    await delay(700);
  }

  setLoad(84, 'Requesting camera permission…');
  await startCam();

  setLoad(96, 'Preparing canvas…');
  await delay(180);

  setLoad(100, '✓ System ready');
  await delay(350);

  // Show launch button
  wStart.style.display = 'block';
  $('w-hint').textContent = 'All systems nominal · Press LAUNCH';

  // Start tracking loop (runs before app visible, that's fine)
  requestAnimationFrame(loop);
}

boot();