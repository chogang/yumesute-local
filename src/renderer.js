/**
 * Layer 3: Mobile Stage & Projection Renderer
 * - 이전 데모 검증: 12레인 사다리꼴, 3대 소실점(① -12.4% / ② -19.5% / ③ +157%),
 *   m=3.8 원근 궤적, 두께(1~10) Tilt/P, 2겹 부양(0.095 레인), ③ 소실점 빛기둥
 * - Sirius 기술 명세서: 1115/640 LockAspectRatio, ExtraWidth, StageOpacity,
 *   Sirius Easing(1.06^45), Hidden 가림막, SplitLine(1~6분할, 0.75s/0.20s 애니메이션),
 *   SyncLine 동시치기선, Hold 리본, Flick 방향 화살표, Sound/HoldEighth 틱,
 *   Lightweight 경량 이펙트, FAST/SLOW 판정 배너
 */

import {
  CONFIG,
  getResolutionMaxDpr,
  LANE_KEY_LABELS,
  LIFE_CONFIG,
  NOTE_PALETTES,
  SIRIUS_CONSTANTS,
  SPLIT_COLORS,
  SPLIT_LINE_COLOR_MAP,
} from './config.js';
import {
  computeHiddenPercent,
  computeLightPillarQuad,
  computeNoteGeometry,
  computeNoteGeometryInto,
  computePerspectiveProgress,
  computeScreenProgressFromU,
  computeTrajectoryDeltaRatio,
  createNoteGeometryBuffer,
  getFloorLaneX,
  getStageMetrics,
  getVisibleDuration,
} from './math.js';

const BASE_H = 720;
const BASE_W_LOCKED = Math.round(BASE_H * SIRIUS_CONSTANTS.targetAspectRatio); // ~1254 (1115:640)
const GRAD_CACHE_MAX = 128;

function createOffscreenCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return null;
}

// 별빛 배경 시드
const STARS = Array.from({ length: 56 }, (_, i) => {
  const s1 = Math.sin(i * 12.9898) * 43758.5453;
  const s2 = Math.sin(i * 78.233) * 24634.6345;
  const s3 = Math.sin(i * 39.425) * 19191.2123;
  return {
    x: s1 - Math.floor(s1),
    y: (s2 - Math.floor(s2)) * 0.76,
    r: 0.7 + (s3 - Math.floor(s3)) * 1.6,
    phase: (s1 - Math.floor(s1)) * Math.PI * 2,
  };
});

function traceQuad(ctx, quad) {
  ctx.beginPath();
  ctx.moveTo(quad[0].x, quad[0].y);
  ctx.lineTo(quad[1].x, quad[1].y);
  ctx.lineTo(quad[2].x, quad[2].y);
  ctx.lineTo(quad[3].x, quad[3].y);
  ctx.closePath();
}

function lerpPt(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function bilinearPt(q, u, v) {
  const topX = q[0].x + (q[1].x - q[0].x) * u;
  const topY = q[0].y + (q[1].y - q[0].y) * u;
  const botX = q[3].x + (q[2].x - q[3].x) * u;
  const botY = q[3].y + (q[2].y - q[3].y) * u;
  return {
    x: topX + (botX - topX) * v,
    y: topY + (botY - topY) * v,
  };
}

function makeSubQuad(q, u0, u1, v0, v1) {
  return [
    bilinearPt(q, u0, v0),
    bilinearPt(q, u1, v0),
    bilinearPt(q, u1, v1),
    bilinearPt(q, u0, v1),
  ];
}

function edgeLen(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function traceRoundedQuad(ctx, q, radiusPx = 4) {
  const r = Math.max(0, radiusPx);
  if (r < 0.8) {
    traceQuad(ctx, q);
    return;
  }
  const n = 4;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = q[(i + 3) % n];
    const curr = q[i];
    const next = q[(i + 1) % n];
    const lPrev = Math.max(1e-3, edgeLen(curr, prev));
    const lNext = Math.max(1e-3, edgeLen(curr, next));
    const dPrev = Math.min(r, lPrev * 0.42);
    const dNext = Math.min(r, lNext * 0.42);
    const pIn = lerpPt(curr, prev, dPrev / lPrev);
    const pOut = lerpPt(curr, next, dNext / lNext);
    if (i === 0) ctx.moveTo(pIn.x, pIn.y);
    else ctx.lineTo(pIn.x, pIn.y);
    ctx.quadraticCurveTo(curr.x, curr.y, pOut.x, pOut.y);
  }
  ctx.closePath();
}

function traceFivePointStar(ctx, cx, cy, rOuter, rInner = rOuter * 0.44) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const ang = (i * Math.PI) / 5 - Math.PI / 2;
    const rad = i % 2 === 0 ? rOuter : rInner;
    const px = cx + Math.cos(ang) * rad;
    const py = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceConcaveFourStar(ctx, cx, cy, rx, ry) {
  const kx = rx * 0.28;
  const ky = ry * 0.28;
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.quadraticCurveTo(cx + kx, cy - ky, cx + rx, cy);
  ctx.quadraticCurveTo(cx + kx, cy + ky, cx, cy + ry);
  ctx.quadraticCurveTo(cx - kx, cy + ky, cx - rx, cy);
  ctx.quadraticCurveTo(cx - kx, cy - ky, cx, cy - ry);
  ctx.closePath();
}

function drawSiriusChevron(ctx, cx, cy, w, h, dir, alpha, rScale) {
  if (alpha <= 0.02) return;
  const d = dir > 0 ? 1 : -1;
  // Sirius Scratch Arrow.png: dir=-1(왼쪽 '<'), dir=+1(오른쪽 '>')
  const tipX = cx + d * w * 0.42;
  const wingOuterX = cx - d * w * 0.16;
  const wingInnerX = cx - d * w * 0.46;
  const notchX = cx + d * w * 0.04;
  const hh = h * 0.48;

  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.beginPath();
  ctx.moveTo(tipX, cy);
  ctx.lineTo(wingOuterX, cy - hh);
  ctx.lineTo(wingInnerX, cy - hh);
  ctx.lineTo(notchX, cy);
  ctx.lineTo(wingInnerX, cy + hh);
  ctx.lineTo(wingOuterX, cy + hh);
  ctx.closePath();

  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(130, 56, 255, 0.96)';
  ctx.lineWidth = Math.max(1.8, 3.4 * Math.min(1.15, rScale));
  ctx.stroke();
  ctx.fillStyle = '#f8f2ff';
  ctx.fill();
  ctx.restore();
}

// BomSquare / BomFlare 공식 모듈 곡선 (wds-editor playback_preview.cpp)
const BOMB_COLOR_FADE_START = 26214 / 65535;
function colorModuleAlpha(u) {
  if (u <= BOMB_COLOR_FADE_START) return 1.0;
  return Math.max(0, 1 - (u - BOMB_COLOR_FADE_START) / (1 - BOMB_COLOR_FADE_START));
}

function curveHermite(t, t0, t1, p0, p1, outSlope0, inSlope1) {
  const dt = t1 - t0;
  if (dt <= 1e-8) return p1;
  const u = (t - t0) / dt;
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * p0 +
    (u3 - 2 * u2 + u) * (outSlope0 * dt) +
    (-2 * u3 + 3 * u2) * p1 +
    (u3 - u2) * (inSlope1 * dt)
  );
}

function flareSizeMul(u) {
  const t = Math.max(0, Math.min(1, u));
  const kT1 = 0.13296969;
  const kV1 = 0.6850656;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  if (t < kT1) return curveHermite(t, 0, kT1, 0, kV1, 13.959289, 1.0710392);
  return curveHermite(t, kT1, 1, kV1, 1, 1.0710392, 0);
}

const FLARE_CRIT_KEYS = [
  [0.0, 255, 154, 81],
  [0.2, 255, 251, 198],
  [0.4, 255, 154, 81],
  [1.0, 255, 57, 0],
];
const FLARE_SCRATCH_KEYS = [
  [0.0, 175, 66, 255],
  [0.2, 253, 201, 255],
  [0.4, 175, 66, 255],
  [1.0, 111, 0, 255],
];
function flareColorRgb(u, isScratch) {
  const t = Math.max(0, Math.min(1, u));
  const keys = isScratch ? FLARE_SCRATCH_KEYS : FLARE_CRIT_KEYS;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t <= b[0]) {
      const s = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [
        Math.round(a[1] + (b[1] - a[1]) * s),
        Math.round(a[2] + (b[2] - a[2]) * s),
        Math.round(a[3] + (b[3] - a[3]) * s),
      ];
    }
  }
  const last = keys[keys.length - 1];
  return [last[1], last[2], last[3]];
}

// OpenWDS ComboCount / ComboCountPer100 Hermite 곡선 (openwds_hud_layout.hpp)
function openwdsEvalClipCurve(keys, time) {
  if (!keys || keys.length === 0) return 1;
  if (time <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (time >= last[0]) return last[1];
  for (let i = 1; i < keys.length; i++) {
    if (time <= keys[i][0]) {
      return curveHermite(
        time,
        keys[i - 1][0],
        keys[i][0],
        keys[i - 1][1],
        keys[i][1],
        keys[i - 1][3],
        keys[i][2]
      );
    }
  }
  return last[1];
}

const COMBO_COUNT_KEYS_X = [
  [0.0, 0.8, 0.0, 5.3884397],
  [0.0166667, 0.8898073, 5.3884397, 2.991936],
  [0.0333333, 0.939673, 2.991936, 2.276223],
  [0.05, 0.97761, 2.276223, 1.8559166],
  [0.0666667, 1.008542, 1.8559166, 1.5492083],
  [0.0833333, 1.0343621, 1.5492083, 1.2938548],
  [0.1, 1.0559263, 1.2938548, 1.0584213],
  [0.1166667, 1.0735667, 1.0584215, 0.8198401],
  [0.1333333, 1.0872307, 0.8198401, 0.5526066],
  [0.15, 1.0964408, 0.5526066, 0.2135539],
  [0.1666667, 1.1, 0.2135539, 0.0],
];
const COMBO_COUNT_KEYS_Y = [
  [0.0, 0.8, 0.0, 5.3237376],
  [0.0166667, 0.888729, 5.3237376, 2.9964242],
  [0.0333333, 0.9386694, 2.9964242, 2.2858074],
  [0.05, 0.9767662, 2.2858074, 1.8665203],
  [0.0666667, 1.0078748, 1.8665203, 1.5595866],
  [0.0833333, 1.033868, 1.5595866, 1.303382],
  [0.1, 1.055591, 1.303382, 1.0665895],
  [0.1166667, 1.0733675, 1.0665895, 0.8262417],
  [0.1333333, 1.0871382, 0.8262417, 0.5567551],
  [0.15, 1.0964174, 0.5567551, 0.2149558],
  [0.1666667, 1.1, 0.2149558, 0.0],
];
const COMBO_FIRE_SCALE_KEYS = [
  [0.0, 1.0, 0.0, 4.0],
  [0.25, 2.0, 0.0, 0.0],
];
const COMBO_FIRE_ALPHA_KEYS = [
  [0.0, 0.0, 0.0, 56.0703],
  [0.05, 1.0, -4.2e-6, -11.88784],
  [0.25, 0.0, -1.1e-6, 0.0],
];

function getBombTint(fx) {
  if (fx.isCritical) return [255, 209, 64];
  if (fx.isScratch || fx.isFlick) return [217, 89, 255];
  if (fx.isHoldEnd) return [64, 217, 255];
  if (Array.isArray(fx.color) && fx.color.length === 3) return fx.color;
  return [255, 92, 118];
}

export class StageRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.logicalW = BASE_W_LOCKED;
    this.logicalH = BASE_H;
    this.metrics = getStageMetrics(this.logicalW, this.logicalH, 1.0);
    this.transform = { scale: 1, offsetX: 0, offsetY: 0, cssW: 1, cssH: 1 };
    this._gradCache = Object.create(null);
    this._gradCacheCount = 0;
    this._gradCtx = null;
    this._bgCacheCanvas = null;
    this._bgCacheKey = '';
    this._staticStageCanvas = null;
    this._staticStageKey = '';
    this._noteSprites = null;
    this._tickStarSprites = null;
    this._splitGlowSprites = Object.create(null);
    this._flareSprites = null;
    this._bannerSprites = null;
    this._fsLabelSprites = null;
    this._hudGlyphSprites = null;
    this._autoMaxDpr = null;
    this._autoLastResKey = '';
    this._autoFpsFrames = 0;
    this._autoFpsAccMs = 0;
    this._autoLastFrameTs = 0;
    this._autoLastDropTs = 0;
    this._lastRect = null;
    this._rectDirty = true;
    if (typeof ResizeObserver !== 'undefined' && this.canvas) {
      this._resizeObserver = new ResizeObserver(() => {
        this._rectDirty = true;
      });
      this._resizeObserver.observe(this.canvas);
    }
    this._partitionedChart = null;
    this._holdNotes = [];
    this._visibleNotes = [];
    this._syncLinesSorted = [];
    this._flatRenderList = [];
    this._geomPool = [];
    this._ghostGeomPool = [];
    this._isScaledMonotonic = true;
    this._maxHoldScaledSpan = 0;
  }

  _lowerBound(arr, target, getKey) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (getKey(arr[mid]) < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  _ensureChartPartitions(chart) {
    if (!chart || this._partitionedChart === chart) return;
    this._partitionedChart = chart;
    this._holdNotes = [];
    this._visibleNotes = [];
    this._syncLinesSorted = chart.syncLines ? [...chart.syncLines] : [];
    this._isScaledMonotonic = (chart.timeScales || []).every((seg) => seg.scale >= 0);

    let maxSpan = 0;
    for (const note of chart.notes) {
      if (note.category === 'hold') {
        if (!note.isNontail && !note._tailNoteProxy) {
          let capLane = note.lane;
          let capWidth = note.width;
          if (note.isScratch && note.scratchLaneRange && note.scratchLength !== 0) {
            capLane = note.scratchLaneRange[0];
            capWidth = Math.max(1, note.scratchLaneRange[1] - note.scratchLaneRange[0]);
          }
          const basePal = NOTE_PALETTES[note.palette] || NOTE_PALETTES.hold;
          const capPalette = basePal.endPalette || (note.isScratch ? 'flick' : 'hold');
          note._tailNoteProxy = {
            ...note,
            lane: capLane,
            width: capWidth,
            palette: capPalette,
            isHoldTailCap: true,
          };
        }
        const span = Math.max(0, (note.endScaled ?? 0) - (note.stScaled ?? 0));
        if (span > maxSpan) maxSpan = span;
        this._holdNotes.push(note);
      } else if (note.category !== 'holdEighth') {
        this._visibleNotes.push(note);
      }
    }
    this._maxHoldScaledSpan = maxSpan;

    if (this._isScaledMonotonic) {
      this._holdNotes.sort((a, b) => a.stScaled - b.stScaled);
      this._visibleNotes.sort((a, b) => a.scaledTime - b.scaledTime);
      this._syncLinesSorted.sort((a, b) => a.scaledTime - b.scaledTime);
    }
  }

  _getCachedGradient(ctx, key, buildFn) {
    if (this._gradCtx !== ctx) {
      this._gradCache = Object.create(null);
      this._gradCacheCount = 0;
      this._gradCtx = ctx;
    }
    let grad = this._gradCache[key];
    if (!grad) {
      if (this._gradCacheCount >= GRAD_CACHE_MAX) {
        this._gradCache = Object.create(null);
        this._gradCacheCount = 0;
      }
      grad = buildFn();
      this._gradCache[key] = grad;
      this._gradCacheCount += 1;
    }
    return grad;
  }

  invalidateRect() {
    this._rectDirty = true;
  }

  prepareFrame(options) {
    const resKey = options?.RenderResolution || options?.RenderScale || 'auto';
    const lightKey = options?.Lightweight ? 1 : 0;
    const autoCfgKey = `${resKey}|${lightKey}`;
    if (this._autoLastResKey !== autoCfgKey) {
      this._autoLastResKey = autoCfgKey;
      this._autoMaxDpr = null;
      this._autoFpsFrames = 0;
      this._autoFpsAccMs = 0;
      this._autoLastFrameTs = 0;
    }

    if (resKey === 'auto' && typeof performance !== 'undefined') {
      const nowMs = performance.now();
      if (this._autoLastFrameTs > 0) {
        const dtMs = nowMs - this._autoLastFrameTs;
        if (dtMs > 0 && dtMs < 200) {
          this._autoFpsAccMs += dtMs;
          this._autoFpsFrames += 1;
          if (this._autoFpsFrames >= 30) {
            const avgFps = (this._autoFpsFrames * 1000) / Math.max(1, this._autoFpsAccMs);
            this._autoFpsFrames = 0;
            this._autoFpsAccMs = 0;
            if (avgFps < 48 && nowMs - this._autoLastDropTs > 2000) {
              const cur = this._autoMaxDpr ?? (lightKey ? 1.25 : 1.75);
              if (cur > 1.0) {
                this._autoMaxDpr = Math.max(1.0, Math.round((cur - 0.25) * 100) / 100);
                this._autoLastDropTs = nowMs;
              }
            }
          }
        }
      }
      this._autoLastFrameTs = nowMs;
    }

    const maxDpr = getResolutionMaxDpr(resKey, {
      lightweight: Boolean(options?.Lightweight),
      autoDpr: this._autoMaxDpr,
    });
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (this._rectDirty || !this._lastRect || this._lastRect.width <= 0 || this._lastRect.height <= 0) {
      this._lastRect = this.canvas.getBoundingClientRect();
      this._rectDirty = false;
    }
    const rect = this._lastRect;
    const cssW = Math.max(240, rect.width);
    const cssH = Math.max(240, rect.height);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    // LockAspectRatio (1115/640) vs 세로/전체화면 적응형
    const isDeviceLandscape =
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('is-device-landscape');
    const isPortrait = !isDeviceLandscape && cssH > cssW * 1.05;
    if (options.LockAspectRatio && !isPortrait) {
      this.logicalW = BASE_W_LOCKED;
      this.logicalH = BASE_H;
    } else {
      // 모바일 세로 화면에서도 12레인이 잘리지 않도록 논리 폭/높이 조정
      const ratio = cssW / cssH;
      this.logicalH = BASE_H;
      this.logicalW = Math.max(540, Math.min(1440, Math.round(BASE_H * ratio)));
    }

    // 세로 모드에서는 기본 폭을 꽉 차게 보정해 손가락 터치 영역 극대화
    const portraitWidthBoost = isPortrait ? 1.2 : 1.0;
    this.metrics = getStageMetrics(
      this.logicalW,
      this.logicalH,
      (options.ExtraWidth ?? 1.0) * portraitWidthBoost
    );

    let worldMinX = 0;
    let worldMaxX = this.logicalW;
    let worldMinY = 0;
    let worldMaxY = this.logicalH;

    if (options.ZoomOut) {
      worldMinY = -0.34 * this.logicalH;
      worldMaxY = this.metrics.yVpUp + 0.16 * this.logicalH;
      worldMinX = -0.22 * this.logicalW;
      worldMaxX = 1.22 * this.logicalW;
    }

    const worldW = worldMaxX - worldMinX;
    const worldH = worldMaxY - worldMinY;
    const scale = Math.min(cssW / worldW, cssH / worldH);
    const offsetX = (cssW - worldW * scale) * 0.5 - worldMinX * scale;
    const offsetY = (cssH - worldH * scale) * 0.5 - worldMinY * scale;

    this.transform = { scale, offsetX, offsetY, cssW, cssH, dpr };

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const coversCanvas =
      !options.ZoomOut &&
      Math.abs(offsetX) <= 0.5 &&
      Math.abs(offsetY) <= 0.5 &&
      Math.abs(worldW * scale - cssW) <= 1.0 &&
      Math.abs(worldH * scale - cssH) <= 1.0;
    if (!coversCanvas) {
      ctx.fillStyle = '#050814';
      ctx.fillRect(0, 0, cssW, cssH);
    }

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    return ctx;
  }

  clientToStage(clientX, clientY) {
    if (this._rectDirty || !this._lastRect || this._lastRect.width <= 0 || this._lastRect.height <= 0) {
      this._lastRect = this.canvas.getBoundingClientRect();
      this._rectDirty = false;
    }
    const rect = this._lastRect;
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    return {
      x: (cx - this.transform.offsetX) / this.transform.scale,
      y: (cy - this.transform.offsetY) / this.transform.scale,
    };
  }

  /**
   * 메인 프레임 렌더링
   */
  render(frameState) {
    const {
      options,
      nowSec,
      scaledNow,
      chart,
      judgeEngine,
      pressedLanes,
      pillars,
      hitEffects,
      judgmentBanner,
      snapshotNotes,
      showKeyHints,
    } = frameState;

    const ctx = this.prepareFrame(options);
    const m = this.metrics;
    const appearTime = getVisibleDuration(options.NoteSpeed);
    const hiddenPercent = computeHiddenPercent(options.Hidden);

    ctx.save();
    if (!options.ZoomOut) {
      ctx.beginPath();
      ctx.rect(0, 0, m.W, m.H);
      ctx.clip();
    }

    // 1. 정적 스테이지(배경 + 사다리꼴 바닥 + 레인선 + 판정선 프레임) 단일 캐시 복사 + 동적 라이프/터치 오버레이
    const lifeRatio = judgeEngine
      ? Math.max(0, Math.min(1, judgeEngine.life / LIFE_CONFIG.max))
      : 1.0;
    this._drawStaticStageLayer(
      ctx,
      options,
      frameState.backgroundImage,
      showKeyHints,
      frameState.laneKeyLabels
    );
    this._drawDynamicFloorOverlays(
      ctx,
      lifeRatio,
      pressedLanes,
      showKeyHints,
      frameState.laneKeyLabels
    );

    // 2. 분할선(SplitLine) 구간 틴트 및 구분선 (명세서 Section 7.2)
    if (chart && chart.splitLines && options.SplitLine > 0.01) {
      this._drawSplitLines(ctx, chart.splitLines, nowSec, options.SplitLine, Boolean(options.Lightweight));
    }

    // 3. 활성 키 빔 판정 박스 프레임 및 ③ 소실점 키 빔(빛기둥)
    this._drawDynamicJudgeOverlays(ctx, options, pressedLanes, pillars);
    this._drawLightPillars(ctx, pillars, options);

    // 4. 궤적 비교 / 소실점 가이드 오버레이 (이전 데모 검증 기능)
    if (options.CompareTrajectory) {
      this._drawTrajectoryReferenceMarkers(ctx);
    }
    if (options.ShowGuides) {
      this._drawVanishingGuides(ctx);
    }

    // 5. 동시치기선(SyncLine) (명세서 Section 7.1 — 판정선 도달 또는 연결 노트 판정 완료 시 즉시 소멸)
    if (chart && chart.syncLines && options.SyncLine && !options.SplitRandom) {
      this._drawSyncLines(
        ctx,
        chart.syncLines,
        judgeEngine,
        nowSec,
        scaledNow,
        appearTime,
        options,
        hiddenPercent
      );
    }

    // 6. 노트 렌더링 (스냅샷 모드 vs 실전 플레이 모드)
    if (snapshotNotes) {
      this._drawSnapshotNotes(ctx, snapshotNotes, options, hiddenPercent);
    } else if (chart) {
      this._drawPlayNotes(ctx, chart, judgeEngine, nowSec, scaledNow, appearTime, options, hiddenPercent);
    }

    // 7. Hidden 가림막 커튼 (명세서 Section 4.2)
    if (hiddenPercent > 0.005) {
      this._drawHiddenCurtain(ctx, hiddenPercent);
    }

    // 8. 히트 이펙트 & 판정 배너 + 우측 12레인 위 정확도/콤보 인디케이터
    this._drawHitEffects(ctx, hitEffects, judgmentBanner, options);
    if (judgeEngine) {
      this._drawLiveSideMetrics(
        ctx,
        judgeEngine,
        options,
        frameState.comboPopAge ?? 1,
        frameState.comboFireAge ?? 1,
        frameState.comboFireValue ?? 0
      );
    }

    // 9. 줌아웃 3대 소실점 마커
    if (options.ZoomOut) {
      this._drawScreenFrameOverlay(ctx);
      this._drawVanishingPointNodes(ctx);
    }

    ctx.restore();
    ctx.restore();
  }

  _drawStaticStageLayer(ctx, options, backgroundImage = null, showKeyHints = false, laneKeyLabels = null) {
    const m = this.metrics;
    const { W, H, cx } = m;
    const dpr = this.transform?.dpr || 1;
    const opacity = Math.max(0.05, Math.min(1, Number(options.StageOpacity ?? 0.85)));
    const opacityKey = Math.round(opacity * 1000);
    const bgReady = Boolean(
      backgroundImage && backgroundImage.complete && backgroundImage.naturalWidth > 0
    );
    const bgId = bgReady ? (backgroundImage.currentSrc || backgroundImage.src || 'img') : '';
    const labels = Array.isArray(laneKeyLabels) && laneKeyLabels.length === CONFIG.lanes ? laneKeyLabels : LANE_KEY_LABELS;
    const labelsKey = showKeyHints ? labels.join(',') : '';
    const cacheKey = `${W}x${H}|${dpr.toFixed(2)}|${Number(options.ExtraWidth ?? 1).toFixed(3)}|${opacityKey}|${options.LockAspectRatio ? 1 : 0}|${options.ZoomOut ? 1 : 0}|${options.Lightweight ? 1 : 0}|${bgId}|${showKeyHints ? 1 : 0}|${labelsKey}`;

    if (typeof document !== 'undefined' && (!this._staticStageCanvas || this._staticStageKey !== cacheKey)) {
      const targetW = Math.max(1, Math.round(W * dpr));
      const targetH = Math.max(1, Math.round(H * dpr));
      if (!this._staticStageCanvas) {
        this._staticStageCanvas = createOffscreenCanvas(targetW, targetH);
      }
      if (this._staticStageCanvas) {
        if (this._staticStageCanvas.width !== targetW || this._staticStageCanvas.height !== targetH) {
          this._staticStageCanvas.width = targetW;
          this._staticStageCanvas.height = targetH;
        }
        const sCtx = this._staticStageCanvas.getContext('2d');
        if (sCtx) {
          sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          sCtx.clearRect(0, 0, W, H);

          // 1) 배경 그라데이션 + 커버 배경 + 스포트라이트 + 별빛
          const grad = sCtx.createLinearGradient(0, 0, 0, H);
          grad.addColorStop(0, '#090e24');
          grad.addColorStop(0.35, '#13173a');
          grad.addColorStop(0.76, '#1a1338');
          grad.addColorStop(1, '#0b0a1c');
          sCtx.fillStyle = grad;
          sCtx.fillRect(0, 0, W, H);

          if (bgReady) {
            const iw = backgroundImage.naturalWidth;
            const ih = backgroundImage.naturalHeight;
            const scale = Math.max(W / iw, H / ih);
            const dw = iw * scale;
            const dh = ih * scale;
            const dx = (W - dw) * 0.5;
            const dy = (H - dh) * 0.5;
            sCtx.save();
            sCtx.globalAlpha = 0.7;
            sCtx.drawImage(backgroundImage, dx, dy, dw, dh);
            sCtx.fillStyle = 'rgba(6, 9, 22, 0.32)';
            sCtx.fillRect(0, 0, W, H);
            sCtx.restore();
          }

          const brightSpot = sCtx.createRadialGradient(cx, H * 0.12, 16, cx, H * 0.12, W * 0.66);
          brightSpot.addColorStop(0, 'rgba(176, 214, 255, 0.36)');
          brightSpot.addColorStop(0.48, 'rgba(232, 112, 198, 0.14)');
          brightSpot.addColorStop(1, 'rgba(0, 0, 0, 0)');
          sCtx.fillStyle = brightSpot;
          sCtx.fillRect(0, 0, W, H);

          if (!options.Lightweight) {
            for (const star of STARS) {
              const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(star.phase));
              const starAlpha = twinkle * 0.6;
              sCtx.fillStyle = `rgba(226, 236, 255, ${starAlpha.toFixed(3)})`;
              sCtx.beginPath();
              sCtx.arc(star.x * W, star.y * H, star.r, 0, Math.PI * 2);
              sCtx.fill();
            }
          }

          // 2) 12레인 사다리꼴 바닥 + 짝수 레인
          const topL = getFloorLaneX(0, 0, m);
          const topR = getFloorLaneX(CONFIG.lanes, 0, m);
          const botL = getFloorLaneX(0, H, m);
          const botR = getFloorLaneX(CONFIG.lanes, H, m);
          const floorGrad = sCtx.createLinearGradient(0, 0, 0, H);
          floorGrad.addColorStop(0, `rgba(6, 7, 16, ${(0.84 * opacity).toFixed(3)})`);
          floorGrad.addColorStop(0.55, `rgba(10, 11, 24, ${(0.90 * opacity).toFixed(3)})`);
          floorGrad.addColorStop(0.76, `rgba(14, 15, 30, ${(0.93 * opacity).toFixed(3)})`);
          floorGrad.addColorStop(1, `rgba(7, 8, 18, ${(0.95 * opacity).toFixed(3)})`);
          sCtx.fillStyle = floorGrad;
          sCtx.beginPath();
          sCtx.moveTo(topL, 0);
          sCtx.lineTo(topR, 0);
          sCtx.lineTo(botR, H);
          sCtx.lineTo(botL, H);
          sCtx.closePath();
          sCtx.fill();

          sCtx.fillStyle = `rgba(255, 255, 255, ${(0.016 * opacity).toFixed(3)})`;
          sCtx.beginPath();
          for (let i = 0; i < CONFIG.lanes; i += 2) {
            const xTL = getFloorLaneX(i, 0, m);
            const xTR = getFloorLaneX(i + 1, 0, m);
            const xBL = getFloorLaneX(i, H, m);
            const xBR = getFloorLaneX(i + 1, H, m);
            sCtx.moveTo(xTL, 0);
            sCtx.lineTo(xTR, 0);
            sCtx.lineTo(xBR, H);
            sCtx.lineTo(xBL, H);
            sCtx.closePath();
          }
          sCtx.fill();

          // 3) 배치된 내부 레인 경계선 + 중앙선 + 좌우 외곽 레일
          sCtx.strokeStyle = 'rgba(203, 213, 245, 0.10)';
          sCtx.lineWidth = 1.0;
          sCtx.beginPath();
          for (let i = 1; i < CONFIG.lanes; i++) {
            if (i === CONFIG.lanes / 2) continue;
            sCtx.moveTo(getFloorLaneX(i, 0, m), 0);
            sCtx.lineTo(getFloorLaneX(i, H, m), H);
          }
          sCtx.stroke();

          const midIdx = CONFIG.lanes / 2;
          sCtx.strokeStyle = 'rgba(226, 232, 255, 0.20)';
          sCtx.lineWidth = 1.2;
          sCtx.beginPath();
          sCtx.moveTo(getFloorLaneX(midIdx, 0, m), 0);
          sCtx.lineTo(getFloorLaneX(midIdx, H, m), H);
          sCtx.stroke();

          const railGrad = sCtx.createLinearGradient(0, 0, 0, H);
          railGrad.addColorStop(0, 'rgba(139, 92, 246, 0.55)');
          railGrad.addColorStop(0.65, 'rgba(168, 85, 247, 0.92)');
          railGrad.addColorStop(1, 'rgba(59, 130, 246, 0.95)');
          sCtx.beginPath();
          sCtx.moveTo(topL, 0);
          sCtx.lineTo(botL, H);
          sCtx.moveTo(topR, 0);
          sCtx.lineTo(botR, H);
          if (!options.Lightweight) {
            sCtx.strokeStyle = 'rgba(168, 85, 247, 0.24)';
            sCtx.lineWidth = 7.0;
            sCtx.stroke();
          }
          sCtx.strokeStyle = railGrad;
          sCtx.lineWidth = 3.0;
          sCtx.stroke();

          // 4) 판정선 밴드 + 상하 네온 라인 + 배치된 칸막이선
          const jxTL = getFloorLaneX(0, m.yJudgeTop, m);
          const jxTR = getFloorLaneX(CONFIG.lanes, m.yJudgeTop, m);
          const jxBL = getFloorLaneX(0, m.yJudgeBot, m);
          const jxBR = getFloorLaneX(CONFIG.lanes, m.yJudgeBot, m);
          const bandGrad = sCtx.createLinearGradient(0, m.yJudgeTop, 0, m.yJudgeBot);
          bandGrad.addColorStop(0, 'rgba(255, 198, 228, 0.14)');
          bandGrad.addColorStop(0.5, 'rgba(22, 16, 40, 0.42)');
          bandGrad.addColorStop(1, 'rgba(255, 198, 228, 0.18)');
          sCtx.fillStyle = bandGrad;
          sCtx.beginPath();
          sCtx.moveTo(jxTL, m.yJudgeTop);
          sCtx.lineTo(jxTR, m.yJudgeTop);
          sCtx.lineTo(jxBR, m.yJudgeBot);
          sCtx.lineTo(jxBL, m.yJudgeBot);
          sCtx.closePath();
          sCtx.fill();

          sCtx.beginPath();
          sCtx.moveTo(jxTL, m.yJudgeTop);
          sCtx.lineTo(jxTR, m.yJudgeTop);
          sCtx.moveTo(jxBL, m.yJudgeBot);
          sCtx.lineTo(jxBR, m.yJudgeBot);
          if (!options.Lightweight) {
            sCtx.strokeStyle = 'rgba(255, 128, 196, 0.24)';
            sCtx.lineWidth = 6.0;
            sCtx.stroke();
          }
          sCtx.strokeStyle = 'rgba(255, 178, 218, 0.78)';
          sCtx.lineWidth = 2.6;
          sCtx.stroke();
          sCtx.strokeStyle = 'rgba(255, 245, 251, 0.65)';
          sCtx.lineWidth = 1.0;
          sCtx.stroke();

          // Major(짝수) 칸막이선 배치
          sCtx.strokeStyle = 'rgba(255, 206, 232, 0.72)';
          sCtx.lineWidth = 2.0;
          sCtx.beginPath();
          for (let i = 0; i <= CONFIG.lanes; i += 2) {
            sCtx.moveTo(getFloorLaneX(i, m.yJudgeTop, m), m.yJudgeTop);
            sCtx.lineTo(getFloorLaneX(i, m.yJudgeBot, m), m.yJudgeBot);
          }
          sCtx.stroke();

          // Minor(홀수) 칸막이선 배치
          sCtx.strokeStyle = 'rgba(255, 200, 228, 0.34)';
          sCtx.lineWidth = 1.0;
          sCtx.beginPath();
          for (let i = 1; i < CONFIG.lanes; i += 2) {
            sCtx.moveTo(getFloorLaneX(i, m.yJudgeTop, m), m.yJudgeTop);
            sCtx.lineTo(getFloorLaneX(i, m.yJudgeBot, m), m.yJudgeBot);
          }
          sCtx.stroke();

          // 5) 데스크톱 비활성 키 힌트
          if (showKeyHints) {
            const labelY = m.yJudgeBot + 34;
            sCtx.textAlign = 'center';
            sCtx.textBaseline = 'middle';
            sCtx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
            sCtx.fillStyle = 'rgba(148, 163, 184, 0.24)';
            for (let i = 0; i < CONFIG.lanes; i++) {
              const xCenter = (getFloorLaneX(i, labelY, m) + getFloorLaneX(i + 1, labelY, m)) * 0.5;
              sCtx.fillText(labels[i], xCenter, labelY);
            }
          }

          this._staticStageKey = cacheKey;
        }
      }
    }

    if (this._staticStageCanvas && this._staticStageKey === cacheKey) {
      ctx.drawImage(this._staticStageCanvas, 0, 0, W, H);
      return;
    }

    const grad = this._getCachedGradient(ctx, `bg:${H}`, () => {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#090e24');
      g.addColorStop(0.35, '#13173a');
      g.addColorStop(0.76, '#1a1338');
      g.addColorStop(1, '#0b0a1c');
      return g;
    });
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  _drawDynamicFloorOverlays(ctx, lifeRatio, pressedLanes, showKeyHints, laneKeyLabels = null) {
    const m = this.metrics;
    const { W, H } = m;
    const clampedLife = Math.max(0, Math.min(1, Number(lifeRatio) ?? 1));
    if (clampedLife < 0.99) {
      ctx.fillStyle = `rgba(2, 4, 12, ${((1 - clampedLife) * 0.56).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    if (!pressedLanes || pressedLanes.size === 0) return;

    const pressedLaneGrad = this._getCachedGradient(ctx, `pressed:${H}`, () => {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(244, 114, 182, 0.04)');
      g.addColorStop(0.74, 'rgba(244, 114, 182, 0.22)');
      g.addColorStop(1, 'rgba(244, 114, 182, 0.14)');
      return g;
    });
    ctx.fillStyle = pressedLaneGrad;
    for (const i of pressedLanes) {
      if (i < 0 || i >= CONFIG.lanes) continue;
      const xTL = getFloorLaneX(i, 0, m);
      const xTR = getFloorLaneX(i + 1, 0, m);
      const xBL = getFloorLaneX(i, H, m);
      const xBR = getFloorLaneX(i + 1, H, m);
      ctx.beginPath();
      ctx.moveTo(xTL, 0);
      ctx.lineTo(xTR, 0);
      ctx.lineTo(xBR, H);
      ctx.lineTo(xBL, H);
      ctx.closePath();
      ctx.fill();
    }

    if (showKeyHints) {
      const labelY = m.yJudgeBot + 34;
      const labels = Array.isArray(laneKeyLabels) && laneKeyLabels.length === CONFIG.lanes ? laneKeyLabels : LANE_KEY_LABELS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = '#ff85c0';
      for (const i of pressedLanes) {
        if (i < 0 || i >= CONFIG.lanes) continue;
        const xCenter = (getFloorLaneX(i, labelY, m) + getFloorLaneX(i + 1, labelY, m)) * 0.5;
        ctx.fillText(labels[i], xCenter, labelY);
      }
    }
  }

  _getSplitGlowSprite(lineColor) {
    let spr = this._splitGlowSprites[lineColor];
    if (spr) return spr;
    const c = createOffscreenCanvas(64, 64);
    if (!c) return null;
    const gctx = c.getContext('2d');
    if (gctx) {
      const grad = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, lineColor);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 64, 64);
    }
    this._splitGlowSprites[lineColor] = c;
    return c;
  }

  /**
   * 레인 분할선(SplitLine) 렌더링 (명세서 Section 7.2 & 001stl.htm 18~20마디 실측 색상)
   * - 등장 애니메이션: startTime - 0.75s ~ startTime
   * - 퇴장 애니메이션: endTime ~ endTime + 0.10s
   */
  _drawSplitLines(ctx, splitLines, nowSec, alphaOption, lightweight = false) {
    const m = this.metrics;
    const enterDur = SIRIUS_CONSTANTS.splitLineAnimationStart;
    const exitDur = SIRIUS_CONSTANTS.splitLineAnimationEnd;

    for (const sp of splitLines) {
      if (nowSec < sp.startTime - enterDur || nowSec > sp.endTime + exitDur) continue;

      let anim = 1.0;
      const isEntering = nowSec < sp.startTime;
      if (isEntering) {
        anim = Math.max(0, (nowSec - (sp.startTime - enterDur)) / enterDur);
      } else if (nowSec > sp.endTime) {
        anim = Math.max(0, 1 - (nowSec - sp.endTime) / exitDur);
      }

      const effAlpha = anim * alphaOption;
      if (effAlpha <= 0.01) continue;

      // 실제 Sirius colorId (1050 시안, 1060 골드, 10170 화이트 등) 매핑
      const lineColor =
        SPLIT_LINE_COLOR_MAP[sp.colorId] ||
        SPLIT_COLORS[sp.colorId % SPLIT_COLORS.length] ||
        '#f1f5f9';

      ctx.save();
      // 외곽 레일 네온 글로우 (001stl.htm 인트로/분할 강조)
      ctx.globalAlpha = effAlpha * 0.45;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 4.2;
      const yBottom = m.H * (0.2 + 0.8 * anim);
      for (const edgeLane of [0, CONFIG.lanes]) {
        ctx.beginPath();
        ctx.moveTo(getFloorLaneX(edgeLane, 0, m), 0);
        ctx.lineTo(getFloorLaneX(edgeLane, yBottom, m), yBottom);
        ctx.stroke();
      }

      // 내부 분할 경계선 (깔끔한 다크 레인 위에 선명한 실측 색상 발광 라인)
      ctx.globalAlpha = effAlpha;
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = Math.max(2.2, m.wLane * SIRIUS_CONSTANTS.splitLineLength * 2.1);
      const showTipGlow = !lightweight && isEntering && anim > 0.02 && anim < 0.99;
      const tipIntensity = showTipGlow ? Math.sin(anim * Math.PI) * effAlpha : 0;
      const tipRadius = Math.max(12, m.wLane * 0.24);
      const glowSpr = showTipGlow && tipIntensity > 0.01 ? this._getSplitGlowSprite(lineColor) : null;
      const drawTipGlow = (tx, ty, scale = 1) => {
        if (!showTipGlow || tipIntensity <= 0.01) return;
        const r = tipRadius * scale;
        ctx.save();
        if (glowSpr) {
          ctx.globalAlpha = tipIntensity * 0.42 * scale;
          ctx.drawImage(glowSpr, tx - r, ty - r, r * 2, r * 2);
        }
        ctx.globalAlpha = tipIntensity * 0.55 * scale;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(tx, ty, 2.8 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      if (showTipGlow) {
        for (const edgeLane of [0, CONFIG.lanes]) {
          drawTipGlow(getFloorLaneX(edgeLane, yBottom, m), yBottom, 0.55);
        }
      }

      for (let sIdx = 1; sIdx < sp.segments.length; sIdx++) {
        const boundaryLane = sp.segments[sIdx][0] - 1;
        const xT = getFloorLaneX(boundaryLane, 0, m);
        const xB = getFloorLaneX(boundaryLane, yBottom, m);
        ctx.beginPath();
        ctx.moveTo(xT, 0);
        ctx.lineTo(xB, yBottom);
        ctx.stroke();
        if (showTipGlow) drawTipGlow(xB, yBottom, 1);
      }
      ctx.restore();
    }
  }

  _drawDynamicJudgeOverlays(ctx, options, pressedLanes = null, pillars = null) {
    const hasPressed = Boolean(pressedLanes && pressedLanes.size > 0);
    const hasPillars = Boolean(pillars && pillars.length > 0);
    if (!hasPressed && !hasPillars) return;
    const m = this.metrics;

    ctx.save();
    // 현재 터치 중인 레인 박스 하이라이트 프레임
    if (hasPressed) {
      for (const laneIdx of pressedLanes) {
        if (laneIdx < 0 || laneIdx >= CONFIG.lanes) continue;
        const q = [
          { x: getFloorLaneX(laneIdx, m.yJudgeTop, m), y: m.yJudgeTop },
          { x: getFloorLaneX(laneIdx + 1, m.yJudgeTop, m), y: m.yJudgeTop },
          { x: getFloorLaneX(laneIdx + 1, m.yJudgeBot, m), y: m.yJudgeBot },
          { x: getFloorLaneX(laneIdx, m.yJudgeBot, m), y: m.yJudgeBot },
        ];
        traceQuad(ctx, q);
        ctx.fillStyle = 'rgba(255, 198, 232, 0.16)';
        ctx.fill();
        if (!options.Lightweight) {
          ctx.strokeStyle = 'rgba(255, 100, 186, 0.34)';
          ctx.lineWidth = 5.4;
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(255, 242, 250, 0.90)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
    }

    // 노트 타격/홀드 활성 레인 구간 네온 글로우 사각 프레임
    if (hasPillars) {
      for (const p of pillars) {
        const a = Math.max(0, Math.min(1, p.alpha));
        if (a <= 0.04) continue;
        const [r, g, b] = p.color || [255, 92, 176];
        const q = [
          { x: getFloorLaneX(p.laneStart, m.yJudgeTop, m), y: m.yJudgeTop },
          { x: getFloorLaneX(p.laneEnd, m.yJudgeTop, m), y: m.yJudgeTop },
          { x: getFloorLaneX(p.laneEnd, m.yJudgeBot, m), y: m.yJudgeBot },
          { x: getFloorLaneX(p.laneStart, m.yJudgeBot, m), y: m.yJudgeBot },
        ];
        traceQuad(ctx, q);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(a * (p.isTick ? 0.14 : 0.22)).toFixed(3)})`;
        ctx.fill();
        if (!options.Lightweight && !p.isTick) {
          ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(a * 0.34).toFixed(3)})`;
          ctx.lineWidth = 7.6;
          ctx.stroke();
        }
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(a * (p.isTick ? 0.56 : 0.92)).toFixed(3)})`;
        ctx.lineWidth = p.isTick ? 2.6 : 4.2;
        ctx.stroke();
        if (!p.isTick) {
          ctx.strokeStyle = `rgba(255, 252, 255, ${(a * 0.95).toFixed(3)})`;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  _drawLightPillars(ctx, pillars, options = {}) {
    if (!pillars || pillars.length === 0) return;
    const beamLen = Math.max(0, Math.min(1, Number(options.KeyBeamLength ?? 0.40)));
    const beamOpacity = Math.max(0, Math.min(1, Number(options.KeyBeamOpacity ?? 0.85)));
    if (beamLen <= 0.005 || beamOpacity <= 0.005) return;

    const m = this.metrics;
    const yTop = m.yJudge * (1 - beamLen);
    const yTopKey = Math.round(yTop);
    const yJudgeKey = Math.round(m.yJudge);

    const rayGrad = !options.Lightweight
      ? this._getCachedGradient(ctx, `pillarRay:${yJudgeKey}:${yTopKey}`, () => {
          const rg = ctx.createLinearGradient(0, m.yJudge, 0, yTop);
          rg.addColorStop(0, 'rgba(255, 250, 255, 0.42)');
          rg.addColorStop(0.45, 'rgba(255, 255, 255, 0.18)');
          rg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          return rg;
        })
      : null;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (const p of pillars) {
      const alpha = Math.max(0, Math.min(1, p.alpha)) * beamOpacity * (p.isTick ? 0.55 : 1.0);
      if (alpha <= 0.01) continue;

      const quad = computeLightPillarQuad(p.laneStart, p.laneEnd, m, yTop);
      const [r, g, b] = p.color || [255, 92, 176];

      const grad = this._getCachedGradient(ctx, `pillar:${r},${g},${b}:${yTopKey}:${yJudgeKey}`, () => {
        const pg = ctx.createLinearGradient(0, m.yJudge, 0, yTop);
        pg.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.62)`);
        pg.addColorStop(0.28, `rgba(${r}, ${g}, ${b}, 0.34)`);
        pg.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, 0.10)`);
        pg.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        return pg;
      });

      ctx.globalAlpha = alpha;
      traceQuad(ctx, quad);
      ctx.fillStyle = grad;
      ctx.fill();

      // 인게임 스타일 세로 발광 광선 줄기
      if (rayGrad && !p.isTick) {
        const span = Math.max(1, p.laneEnd - p.laneStart);
        const rays = Math.min(5, Math.max(2, Math.round(span * 1.6)));
        ctx.strokeStyle = rayGrad;
        for (let i = 0; i < rays; i++) {
          const frac = (i + 0.5) / rays;
          const bx = quad[3].x + (quad[2].x - quad[3].x) * frac;
          const tx = quad[0].x + (quad[1].x - quad[0].x) * frac;
          const rayH = 0.36 + 0.42 * Math.abs(Math.sin(i * 2.17 + p.laneStart * 1.3));
          const rxTop = bx + (tx - bx) * rayH;
          const ryTop = m.yJudge + (yTop - m.yJudge) * rayH;
          ctx.lineWidth = i % 2 === 0 ? 1.6 : 1.0;
          ctx.beginPath();
          ctx.moveTo(bx, m.yJudge);
          ctx.lineTo(rxTop, ryTop);
          ctx.stroke();
        }
      }

      ctx.globalAlpha = 1;
      ctx.strokeStyle = `rgba(255, 245, 252, ${(alpha * (p.isTick ? 0.18 : 0.42)).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(quad[3].x, quad[3].y);
      ctx.lineTo(quad[0].x, quad[0].y);
      ctx.moveTo(quad[2].x, quad[2].y);
      ctx.lineTo(quad[1].x, quad[1].y);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * 동시치기 연결선(SyncLine) (명세서 Section 7.1)
   * - 판정선(u = 0) 아래로 내려가지 않도록 u < 0 즉시 차단
   * - 연결된 노트 중 미판정 노트가 2개 미만이 되면(먼저 판정/소멸 시) 즉시 함께 제거
   */
  _drawSyncLines(ctx, syncLines, judgeEngine, nowSec, scaledNow, appearTime, options, hiddenPercent) {
    const m = this.metrics;
    const list =
      this._isScaledMonotonic && this._syncLinesSorted.length > 0 ? this._syncLinesSorted : syncLines;
    const maxScaled = scaledNow + appearTime;
    const startIdx = this._isScaledMonotonic
      ? this._lowerBound(list, scaledNow, (sl) => sl.scaledTime)
      : 0;

    ctx.save();
    for (let i = startIdx; i < list.length; i++) {
      const sl = list[i];
      if (this._isScaledMonotonic && sl.scaledTime > maxScaled) break;
      if (nowSec >= sl.time) continue;
      const u = (sl.scaledTime - scaledNow) / appearTime;
      if (u > 1.0 || u <= 0) continue;

      if (judgeEngine && sl.noteIds && sl.noteIds.length > 0) {
        let alive = 0;
        for (const nid of sl.noteIds) {
          if (!judgeEngine.states.get(nid)?.judged) alive += 1;
        }
        if (alive < 2) continue;
      }

      const p = computeScreenProgressFromU(u, options.ProjectionModel, CONFIG.m);
      if (p === null || p > 1.0 || (hiddenPercent > 0 && p < hiddenPercent)) continue;

      const y = m.yJudge * p;
      const xL = getFloorLaneX(sl.leftCenter, y, m);
      const xR = getFloorLaneX(sl.rightCenter, y, m);

      const r = (y - m.yVpFloor) / (m.yJudge - m.yVpFloor);
      const coreW = Math.max(1.4, 2.8 * Math.min(1.1, r));
      ctx.beginPath();
      ctx.moveTo(xL, y);
      ctx.lineTo(xR, y);
      if (!options.Lightweight) {
        ctx.strokeStyle = 'rgba(220, 245, 255, 0.24)';
        ctx.lineWidth = coreW + 2.4;
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.lineWidth = coreW;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 실전 플레이 노트 렌더링 (Hold 리본 -> 동시/단발/플릭/틱 2겹 부양 노트)
   */
  _drawPlayNotes(ctx, chart, judgeEngine, nowSec, scaledNow, appearTime, options, hiddenPercent) {
    const m = this.metrics;
    this._ensureChartPartitions(chart);

    const flatRenderList = this._flatRenderList;
    flatRenderList.length = 0;
    let poolIdx = 0;
    const acquireEntry = (note, geom, ghostGeom = null) => {
      if (poolIdx < flatRenderList.length) {
        const e = flatRenderList[poolIdx++];
        e.note = note;
        e.geom = geom;
        e.ghostGeom = ghostGeom;
        return e;
      }
      const e = { note, geom, ghostGeom };
      flatRenderList.push(e);
      poolIdx += 1;
      return e;
    };
    const nextGeomBuf = () => {
      let b = this._geomPool[poolIdx];
      if (!b) {
        b = createNoteGeometryBuffer();
        this._geomPool[poolIdx] = b;
      }
      return b;
    };
    const nextGhostBuf = () => {
      let b = this._ghostGeomPool[poolIdx];
      if (!b) {
        b = createNoteGeometryBuffer();
        this._ghostGeomPool[poolIdx] = b;
      }
      return b;
    };

    const minScaled = scaledNow + CONFIG.uMinRender * appearTime;
    const maxScaled = scaledNow + appearTime;

    // 1. 먼저 Hold 리본 (배경 레이어)
    const holdStartIdx = this._isScaledMonotonic
      ? this._lowerBound(
          this._holdNotes,
          minScaled - this._maxHoldScaledSpan,
          (n) => n.stScaled
        )
      : 0;
    for (let i = holdStartIdx; i < this._holdNotes.length; i++) {
      const note = this._holdNotes[i];
      if (this._isScaledMonotonic && note.stScaled > maxScaled) break;

      const st = judgeEngine?.states.get(note.id);
      if (st?.judged) continue;

      const uHead = (note.stScaled - scaledNow) / appearTime;
      const uTail = (note.endScaled - scaledNow) / appearTime;
      if (uHead > 1.0 || uTail < CONFIG.uMinRender) continue;

      this._drawHoldRibbon(ctx, note, uHead, uTail, Boolean(st?.holding), options, hiddenPercent, nowSec);

      // 종점 캡 (Nontail이 아닌 경우)
      if (!note.isNontail && note._tailNoteProxy && uTail <= 1.0 && uTail >= CONFIG.uMinRender) {
        const tailNote = note._tailNoteProxy;
        const tailGeom = computeNoteGeometryInto(
          {
            lane: tailNote.lane,
            width: tailNote.width,
            u: uTail,
            thickness: Math.max(1, options.NoteThickness * (note.isScratch ? 0.95 : 0.72)),
            metrics: m,
            projectionModel: options.ProjectionModel,
            enableLift: options.EnableLift,
            hiddenPercent,
            horizontalGapLanes: 0.1,
          },
          nextGeomBuf()
        );
        if (tailGeom) {
          acquireEntry(tailNote, tailGeom, null);
        }
      }
    }

    // 2. 일반/크리티컬/블루탭/플릭/사운드 수집
    const visStartIdx = this._isScaledMonotonic
      ? this._lowerBound(this._visibleNotes, minScaled, (n) => n.scaledTime)
      : 0;
    for (let i = visStartIdx; i < this._visibleNotes.length; i++) {
      const note = this._visibleNotes[i];
      if (this._isScaledMonotonic && note.scaledTime > maxScaled) break;

      const st = judgeEngine?.states.get(note.id);
      if (st?.judged) continue;

      const u = (note.scaledTime - scaledNow) / appearTime;
      if (u > 1.0 || u < CONFIG.uMinRender) continue;

      const isTick = note.category === 'sound' || note.category === 'holdEighth';
      const isHoldPart = Boolean(note.isHoldStart) || note.category === 'soundPurple';
      const effThickness = isTick ? Math.max(1, options.NoteThickness * 0.45) : options.NoteThickness;

      const geom = computeNoteGeometryInto(
        {
          lane: note.lane,
          width: note.width,
          u,
          thickness: effThickness,
          metrics: m,
          projectionModel: options.ProjectionModel,
          enableLift: options.EnableLift && !isTick,
          hiddenPercent,
          horizontalGapLanes: isTick ? 0 : isHoldPart ? 0.1 : 0.16,
        },
        nextGeomBuf()
      );
      if (!geom) continue;

      let ghostGeom = null;
      if (options.CompareTrajectory && !isTick) {
        ghostGeom = computeNoteGeometryInto(
          {
            lane: note.lane,
            width: note.width,
            u,
            thickness: effThickness,
            metrics: m,
            coeff: CONFIG.k,
            projectionModel: '3vp',
            enableLift: false,
            hiddenPercent,
          },
          nextGhostBuf()
        );
      }

      acquireEntry(note, geom, ghostGeom);
    }

    flatRenderList.length = poolIdx;

    // 원거리 -> 근거리 정렬 (Painter's Algorithm)
    flatRenderList.sort((a, b) => a.geom.center.y - b.geom.center.y);

    if (options.CompareTrajectory) {
      for (const { geom, ghostGeom } of flatRenderList) {
        if (ghostGeom) this._drawFloorCompareGhost(ctx, ghostGeom, geom);
      }
    }

    this._renderFlatNotesOrdered(ctx, flatRenderList, nowSec, options);
  }

  _ensureNoteSprites() {
    if (this._noteSprites) return this._noteSprites;
    if (typeof document === 'undefined') return null;
    const sprites = Object.create(null);
    const W = 256;
    const H = 64;
    const CAP = 28;

    for (const [key, palette] of Object.entries(NOTE_PALETTES)) {
      // 1) Bottom plate (256x64)
      const botC = createOffscreenCanvas(W, H);
      if (botC) {
        const bctx = botC.getContext('2d');
        if (bctx) {
          const pad = 2;
          const q = [
            { x: pad, y: pad },
            { x: W - pad, y: pad },
            { x: W - pad, y: H - pad },
            { x: pad, y: H - pad },
          ];
          traceRoundedQuad(bctx, q, 14);
          bctx.fillStyle = palette.baseTop;
          bctx.fill();
          bctx.strokeStyle = palette.baseStroke;
          bctx.lineWidth = 3.2;
          bctx.stroke();
        }
      }

      // 2) Top face (256x64)
      const topC = createOffscreenCanvas(W, H);
      if (topC) {
        const tctx = topC.getContext('2d');
        if (tctx) {
          const bodyQuad = [
            { x: 2, y: 2 },
            { x: W - 2, y: 2 },
            { x: W - 2, y: H - 2 },
            { x: 2, y: H - 2 },
          ];
          const outerR = 16;
          traceRoundedQuad(tctx, bodyQuad, outerR);
          tctx.fillStyle = palette.outerColor || palette.bodyMid;
          tctx.fill();

          const bezelQuad = makeSubQuad(bodyQuad, 0.032, 0.968, 0.085, 0.915);
          const bezelGrad = tctx.createLinearGradient(
            bezelQuad[0].x,
            bezelQuad[0].y,
            bezelQuad[2].x,
            bezelQuad[2].y
          );
          bezelGrad.addColorStop(0.0, '#ffec84');
          bezelGrad.addColorStop(0.7, palette.bodyStroke || '#ffd956');
          bezelGrad.addColorStop(0.74, '#f5b016');
          bezelGrad.addColorStop(1.0, '#f5b016');
          traceRoundedQuad(tctx, bezelQuad, outerR * 0.72);
          tctx.fillStyle = bezelGrad;
          tctx.fill();

          const innerQuad = makeSubQuad(bodyQuad, 0.064, 0.936, 0.165, 0.835);
          const innerGrad = tctx.createLinearGradient(0, innerQuad[0].y, 0, innerQuad[3].y);
          innerGrad.addColorStop(0.0, palette.bodyTop);
          innerGrad.addColorStop(0.5, palette.bodyMid);
          innerGrad.addColorStop(1.0, palette.bodyBot);
          traceRoundedQuad(tctx, innerQuad, outerR * 0.48);
          tctx.fillStyle = innerGrad;
          tctx.fill();

          const glossQuad = makeSubQuad(innerQuad, 0.02, 0.98, 0.0, 0.3);
          traceRoundedQuad(tctx, glossQuad, outerR * 0.3);
          tctx.fillStyle = palette.bodyGloss || 'rgba(255, 255, 255, 0.24)';
          tctx.fill();

          const capInsetU = 0.07;
          const barLw = 5.0;
          const starR = 6.2;
          const drawCapBar = (uFrac, vStart, vEnd, color) => {
            const p0 = bilinearPt(innerQuad, uFrac, vStart);
            const p1 = bilinearPt(innerQuad, uFrac, vEnd);
            tctx.strokeStyle = color;
            tctx.lineWidth = barLw;
            tctx.lineCap = 'round';
            tctx.beginPath();
            tctx.moveTo(p0.x, p0.y);
            tctx.lineTo(p1.x, p1.y);
            tctx.stroke();
          };
          drawCapBar(capInsetU, 0.2, 0.56, '#ffea7a');
          const lStar = bilinearPt(innerQuad, capInsetU, 0.76);
          traceFivePointStar(tctx, lStar.x, lStar.y, starR, starR * 0.44);
          tctx.fillStyle = '#ffea7a';
          tctx.fill();

          const rStar = bilinearPt(innerQuad, 1 - capInsetU, 0.24);
          traceFivePointStar(tctx, rStar.x, rStar.y, starR, starR * 0.44);
          tctx.fillStyle = '#ffcf2c';
          tctx.fill();
          drawCapBar(1 - capInsetU, 0.44, 0.8, '#ffcf2c');
        }
      }

      sprites[key] = { bottom: botC, top: topC, w: W, h: H, cap: CAP };
    }
    this._noteSprites = sprites;
    return sprites;
  }

  _drawQuadThreeSliceSprite(ctx, sprCanvas, sw, sh, cap, quad) {
    const yTop = Math.min(quad[0].y, quad[1].y);
    const yBot = Math.max(quad[2].y, quad[3].y);
    const totalH = Math.max(2, yBot - yTop);
    const strips = 3;
    const midSrcW = sw - cap * 2;
    const capRatio = cap / sh;

    for (let s = 0; s < strips; s++) {
      const v0 = s / strips;
      const v1 = (s + 1) / strips;
      const vMid = (v0 + v1) * 0.5;
      const xL = quad[0].x + (quad[3].x - quad[0].x) * vMid;
      const xR = quad[1].x + (quad[2].x - quad[1].x) * vMid;
      const dw = Math.max(4, xR - xL);
      const dy = yTop + totalH * v0;
      const seam = s < strips - 1 ? 0.35 : 0;
      const dh = Math.max(0.5, totalH * (v1 - v0) + seam);
      const sy = sh * v0;
      const srcH = sh * (v1 - v0);

      const capDst = Math.min(dw * 0.36, totalH * capRatio);
      const midDst = Math.max(0, dw - capDst * 2);

      // Left cap
      ctx.drawImage(sprCanvas, 0, sy, cap, srcH, xL, dy, capDst + 0.4, dh);
      // Center stretch
      if (midDst > 0.5) {
        ctx.drawImage(sprCanvas, cap, sy, midSrcW, srcH, xL + capDst, dy, midDst + 0.4, dh);
      }
      // Right cap
      ctx.drawImage(sprCanvas, sw - cap, sy, cap, srcH, xR - capDst, dy, capDst + 0.4, dh);
    }
  }

  _drawNoteBottomPlate(ctx, note, geom, options) {
    const paletteKey = NOTE_PALETTES[note.palette] ? note.palette : 'tap';
    const palette = NOTE_PALETTES[paletteKey];
    const { baseQuad, bodyQuad, u } = geom;
    const alpha = u < 0 ? Math.max(0, 1 + u / Math.abs(CONFIG.uMinRender)) : 1;

    ctx.save();
    ctx.globalAlpha = alpha;

    // ③ 부양 투영 가이드선 (검증 모드)
    if (options.ShowGuides && options.EnableLift) {
      ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(baseQuad[i].x, baseQuad[i].y);
        ctx.lineTo(bodyQuad[i].x, bodyQuad[i].y);
        ctx.stroke();
      }
    }

    const useVector = options.ShowGuides || options.ShowPivot || options.CompareTrajectory || Boolean(note.label);
    const sprites = !useVector ? this._ensureNoteSprites() : null;
    const spr = sprites?.[paletteKey];
    if (spr && spr.bottom) {
      this._drawQuadThreeSliceSprite(ctx, spr.bottom, spr.w, spr.h, spr.cap, baseQuad);
      ctx.restore();
      return;
    }

    // 벡터 폴백 (검증 랩 또는 오프스크린 미지원 환경)
    const noteH = Math.max(4, Math.abs(baseQuad[3].y - baseQuad[0].y));
    const radius = Math.min(7, noteH * 0.26);
    traceRoundedQuad(ctx, baseQuad, radius);
    ctx.fillStyle = palette.baseTop;
    ctx.fill();
    ctx.strokeStyle = palette.baseStroke;
    ctx.lineWidth = Math.max(1.0, 1.6 * Math.min(1.1, geom.r));
    ctx.stroke();

    ctx.restore();
  }

  _drawNoteTopFace(ctx, note, geom, options) {
    const paletteKey = NOTE_PALETTES[note.palette] ? note.palette : 'tap';
    const palette = NOTE_PALETTES[paletteKey];
    const { baseQuad, bodyQuad, pivotLine, u } = geom;
    const alpha = u < 0 ? Math.max(0, 1 + u / Math.abs(CONFIG.uMinRender)) : 1;
    const topW = Math.max(4, bodyQuad[1].x - bodyQuad[0].x);
    const bodyH = Math.max(4, Math.abs(bodyQuad[3].y - bodyQuad[0].y));
    const outerR = Math.min(7.5, bodyH * 0.28);

    ctx.save();
    ctx.globalAlpha = alpha;

    // 부양 그림자 (경량 모드가 아닐 때 — 오프셋 4각형으로 shadowBlur 비용 제거)
    if (options.EnableLift && !options.Lightweight) {
      const dy = Math.max(1.4, 3.0 * geom.r);
      ctx.beginPath();
      ctx.moveTo(bodyQuad[0].x, bodyQuad[0].y + dy);
      ctx.lineTo(bodyQuad[1].x, bodyQuad[1].y + dy);
      ctx.lineTo(bodyQuad[2].x, bodyQuad[2].y + dy);
      ctx.lineTo(bodyQuad[3].x, bodyQuad[3].y + dy);
      ctx.closePath();
      ctx.fillStyle = 'rgba(8, 5, 24, 0.34)';
      ctx.fill();
    }

    const useVector = options.ShowGuides || options.ShowPivot || options.CompareTrajectory || Boolean(note.label);
    const sprites = !useVector ? this._ensureNoteSprites() : null;
    const spr = sprites?.[paletteKey];
    if (spr && spr.top) {
      this._drawQuadThreeSliceSprite(ctx, spr.top, spr.w, spr.h, spr.cap, bodyQuad);
      ctx.restore();
      return;
    }

    // 1) 최외곽 노트 색상 테두리 레이어 (Sirius Note * Top.png)
    traceRoundedQuad(ctx, bodyQuad, outerR);
    ctx.fillStyle = palette.outerColor || palette.bodyMid;
    ctx.fill();

    // 2) 안쪽 황금빛 베젤 프레임 (3-슬라이스 비율에 맞춰 너무 두껍지 않게 유지)
    const bezelPadU = Math.min(0.11, Math.max(0.028, (3.6 * Math.min(1.15, geom.r)) / topW));
    const bezelPadV = 0.085;
    const bezelQuad = makeSubQuad(bodyQuad, bezelPadU, 1 - bezelPadU, bezelPadV, 1 - bezelPadV);
    const bezelGrad = ctx.createLinearGradient(
      bezelQuad[0].x,
      bezelQuad[0].y,
      bezelQuad[2].x,
      bezelQuad[2].y
    );
    bezelGrad.addColorStop(0.0, '#ffec84');
    bezelGrad.addColorStop(0.7, palette.bodyStroke || '#ffd956');
    bezelGrad.addColorStop(0.74, '#f5b016');
    bezelGrad.addColorStop(1.0, '#f5b016');
    traceRoundedQuad(ctx, bezelQuad, outerR * 0.72);
    ctx.fillStyle = bezelGrad;
    ctx.fill();

    // 3) 중앙 오목 본체 패널
    const innerPadU = Math.min(0.2, Math.max(0.056, (7.0 * Math.min(1.15, geom.r)) / topW));
    const innerPadV = 0.165;
    const innerQuad = makeSubQuad(bodyQuad, innerPadU, 1 - innerPadU, innerPadV, 1 - innerPadV);
    const innerGrad = ctx.createLinearGradient(0, innerQuad[0].y, 0, innerQuad[3].y);
    innerGrad.addColorStop(0.0, palette.bodyTop);
    innerGrad.addColorStop(0.5, palette.bodyMid);
    innerGrad.addColorStop(1.0, palette.bodyBot);
    traceRoundedQuad(ctx, innerQuad, outerR * 0.48);
    ctx.fillStyle = innerGrad;
    ctx.fill();

    // 내부 상단 소프트 광택 하이라이트
    const glossQuad = makeSubQuad(innerQuad, 0.02, 0.98, 0.0, 0.3);
    traceRoundedQuad(ctx, glossQuad, outerR * 0.3);
    ctx.fillStyle = palette.bodyGloss || 'rgba(255, 255, 255, 0.24)';
    ctx.fill();

    // 4) 좌우 Sirius 골드 캡 장식 (왼쪽: 위 바 + 아래 ★ / 오른쪽: 위 ★ + 아래 바)
    const innerW = Math.max(4, innerQuad[1].x - innerQuad[0].x);
    const innerH = Math.max(3, Math.abs(innerQuad[3].y - innerQuad[0].y));
    if (innerW > 14 && innerH > 5) {
      const capInsetU = Math.min(0.21, Math.max(0.055, (7.5 * Math.min(1.15, geom.r)) / innerW));
      const barLw = Math.max(1.4, Math.min(3.4, innerW * 0.045));
      const starR = Math.max(1.7, Math.min(innerH * 0.2, innerW * 0.055));

      const drawCapBar = (uFrac, vStart, vEnd, color) => {
        const p0 = bilinearPt(innerQuad, uFrac, vStart);
        const p1 = bilinearPt(innerQuad, uFrac, vEnd);
        ctx.strokeStyle = color;
        ctx.lineWidth = barLw;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      };

      const goldLight = '#ffea7a';
      const goldDeep = '#ffcf2c';
      // 왼쪽 장식: 위쪽 막대 + 아래쪽 5각 별
      drawCapBar(capInsetU, 0.2, 0.56, goldLight);
      const lStar = bilinearPt(innerQuad, capInsetU, 0.76);
      traceFivePointStar(ctx, lStar.x, lStar.y, starR, starR * 0.44);
      ctx.fillStyle = goldLight;
      ctx.fill();

      // 오른쪽 장식: 위쪽 5각 별 + 아래쪽 막대
      const rStar = bilinearPt(innerQuad, 1 - capInsetU, 0.24);
      traceFivePointStar(ctx, rStar.x, rStar.y, starR, starR * 0.44);
      ctx.fillStyle = goldDeep;
      ctx.fill();
      drawCapBar(1 - capInsetU, 0.44, 0.8, goldDeep);
    }

    // 축의 행(Pivot Line)
    if (options.ShowPivot) {
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(pivotLine[0].x, pivotLine[0].y);
      ctx.lineTo(pivotLine[1].x, pivotLine[1].y);
      ctx.stroke();
    }

    if (note.label) {
      ctx.font = '700 11px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(note.label, Math.min(baseQuad[0].x, bodyQuad[0].x) - 10, geom.center.y + 4);
    }

    ctx.restore();
  }

  _ensureTickStarSprites() {
    if (this._tickStarSprites) return this._tickStarSprites;
    if (typeof document === 'undefined') return null;
    const make = (isPurple) => {
      const sz = 48;
      const c = createOffscreenCanvas(sz, sz);
      if (!c) return null;
      const tctx = c.getContext('2d');
      if (!tctx) return null;
      const half = sz * 0.5;
      const r = 17;
      traceConcaveFourStar(tctx, half, half, r * 1.12, r);
      const tickGrad = tctx.createLinearGradient(half - r, half - r, half + r, half + r);
      if (isPurple) {
        tickGrad.addColorStop(0.0, '#f5e1ff');
        tickGrad.addColorStop(0.48, '#e9c8ff');
        tickGrad.addColorStop(0.52, '#c084fc');
        tickGrad.addColorStop(1.0, '#a855f7');
        tctx.strokeStyle = '#6d28d9';
      } else {
        tickGrad.addColorStop(0.0, '#e6fcff');
        tickGrad.addColorStop(0.48, '#b8f3ff');
        tickGrad.addColorStop(0.52, '#7ee8ff');
        tickGrad.addColorStop(1.0, '#55d8f7');
        tctx.strokeStyle = '#2590b0';
      }
      tctx.fillStyle = tickGrad;
      tctx.fill();
      tctx.lineWidth = 3.2;
      tctx.lineJoin = 'round';
      tctx.stroke();
      return c;
    };
    this._tickStarSprites = { blue: make(false), purple: make(true) };
    return this._tickStarSprites;
  }

  _drawTickStar(ctx, note, geom) {
    const { u } = geom;
    const alpha =
      (u < 0 ? Math.max(0, 1 + u / Math.abs(CONFIG.uMinRender)) : 1) * 0.82;
    const cx = geom.center.x;
    const cy = geom.center.y;
    const sz = Math.max(2.2, 12.2 * Math.min(1.15, geom.r));
    const isPurpleTick = Boolean(note.isScratch || note.palette === 'soundPurple');

    const sprites = this._ensureTickStarSprites();
    const spr = sprites ? (isPurpleTick ? sprites.purple : sprites.blue) : null;
    if (spr) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const drawSize = sz * 2.75;
      ctx.drawImage(spr, cx - drawSize * 0.5, cy - drawSize * 0.5, drawSize, drawSize);
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    traceConcaveFourStar(ctx, cx, cy, sz * 1.12, sz);
    const tickGrad = ctx.createLinearGradient(cx - sz, cy - sz, cx + sz, cy + sz);
    if (isPurpleTick) {
      tickGrad.addColorStop(0.0, '#f5e1ff');
      tickGrad.addColorStop(0.48, '#e9c8ff');
      tickGrad.addColorStop(0.52, '#c084fc');
      tickGrad.addColorStop(1.0, '#a855f7');
      ctx.strokeStyle = '#6d28d9';
    } else {
      tickGrad.addColorStop(0.0, '#e6fcff');
      tickGrad.addColorStop(0.48, '#b8f3ff');
      tickGrad.addColorStop(0.52, '#7ee8ff');
      tickGrad.addColorStop(1.0, '#55d8f7');
      ctx.strokeStyle = '#2590b0';
    }
    ctx.fillStyle = tickGrad;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2.3 * Math.min(1.15, geom.r));
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  _drawScratchArrows(ctx, note, geom, nowSec = 0) {
    const { bodyQuad, u } = geom;
    const alpha = u < 0 ? Math.max(0, 1 + u / Math.abs(CONFIG.uMinRender)) : 1;
    const xL = bodyQuad[0].x;
    const xR = bodyQuad[1].x;
    const yTopMid = (bodyQuad[0].y + bodyQuad[1].y) * 0.5;
    const noteW = Math.max(10, xR - xL);
    const dir = note.scratchLength > 0 ? 1 : note.scratchLength < 0 ? -1 : 0;

    const arrowH = Math.max(3.2, 19.5 * Math.min(1.15, geom.r));
    const arrowW = arrowH * 0.62;
    const arrowY = yTopMid - arrowH * 0.44;
    const step = Math.max(5.5, arrowW * 0.72);
    const padX = Math.min(noteW * 0.14, Math.max(2.5, arrowW * 0.45));

    ctx.save();
    ctx.globalAlpha = alpha;

    if (dir !== 0) {
      // 단방향 플릭(좌 또는 우): Sirius Scratch Arrow.png 행진 + 스크롤링 알파 펄스
      const startX = xL + padX;
      const endX = xR - padX;
      const span = Math.max(2, endX - startX);
      const count = Math.max(2, Math.floor(span / step) + 1);
      const actualStep = count > 1 ? span / (count - 1) : 0;

      for (let i = 0; i < count; i++) {
        const cx = count > 1 ? startX + i * actualStep : (xL + xR) * 0.5;
        const flowIdx = dir > 0 ? count - 1 - i : i;
        const phase = ((flowIdx + nowSec * 5.2) % count + count) % count;
        const a = 1.0 - 0.76 * (phase / count);
        drawSiriusChevron(ctx, cx, arrowY, arrowW, arrowH, dir, a, geom.r);
      }
    } else {
      // 양방향 플릭(scratchLength == 0): 좌측 '<' 열 + 우측 '>' 열
      const midX = (xL + xR) * 0.5;
      if (noteW < 30) {
        const pulse = 0.75 + 0.25 * Math.sin(nowSec * 9.0);
        drawSiriusChevron(ctx, (xL + midX) * 0.52, arrowY, arrowW * 0.85, arrowH * 0.88, -1, pulse, geom.r);
        drawSiriusChevron(ctx, (xR + midX) * 0.52, arrowY, arrowW * 0.85, arrowH * 0.88, 1, pulse, geom.r);
      } else {
        const halfLStart = xL + padX;
        const halfLEnd = midX - arrowW * 0.45;
        const halfSpan = Math.max(2, halfLEnd - halfLStart);
        const perSide = Math.max(1, Math.min(4, Math.floor(halfSpan / step) + 1));
        const actualStep = perSide > 1 ? halfSpan / (perSide - 1) : 0;

        for (let i = 0; i < perSide; i++) {
          const phase = perSide > 1 ? ((i + nowSec * 5.2) % perSide + perSide) % perSide : 0;
          const a = perSide > 1 ? 1.0 - 0.74 * (phase / perSide) : 0.95;
          const lx = perSide > 1 ? halfLEnd - i * actualStep : (halfLStart + halfLEnd) * 0.5;
          const rx = perSide > 1 ? (midX + (midX - lx)) : (midX + (midX - lx));
          drawSiriusChevron(ctx, lx, arrowY, arrowW, arrowH, -1, a, geom.r);
          drawSiriusChevron(ctx, rx, arrowY, arrowW, arrowH, 1, a, geom.r);
        }
      }
    }

    ctx.restore();
  }

  _renderFlatNotesOrdered(ctx, list, nowSec, options) {
    // Official sandwich (playback_preview.cpp L3771): bottoms -> tops -> mid-stars -> arrows
    for (const { note, geom } of list) {
      if (note.category !== 'sound' && note.category !== 'holdEighth') {
        this._drawNoteBottomPlate(ctx, note, geom, options);
      }
    }
    for (const { note, geom } of list) {
      if (note.category !== 'sound' && note.category !== 'holdEighth') {
        this._drawNoteTopFace(ctx, note, geom, options);
      }
    }
    for (const { note, geom } of list) {
      if (note.category === 'sound') {
        this._drawTickStar(ctx, note, geom);
      }
    }
    for (const { note, geom } of list) {
      const isFlickVisual =
        note.category === 'flick' ||
        note.category === 'soundPurple' ||
        (note.isHoldTailCap && note.isScratch);
      if (isFlickVisual) {
        this._drawScratchArrows(ctx, note, geom, nowSec);
      }
    }
  }

  /**
   * 3D 원근 분할 Hold 리본 그리기 (wds-editor bake_hold_long_rgba 프로파일 반영)
   */
  _drawHoldRibbon(ctx, note, uHead, uTail, isHolding, options, hiddenPercent, nowSec = 0) {
    const m = this.metrics;
    const palette = NOTE_PALETTES[note.palette] || NOTE_PALETTES.hold;
    const isScratchHold = Boolean(
      note.isScratch ||
        note.palette === 'scratchHold' ||
        note.palette === 'scratchCriticalHold'
    );

    // 유지 중이면 머리 부분을 판정선(u=0)에 클램프
    const uStart = isHolding ? Math.min(0, uHead) : Math.max(CONFIG.uMinRender, uHead);
    const uClampedHead = Math.min(1.0, Math.max(0, isHolding ? 0 : uStart));
    const uClampedTail = Math.min(1.0, Math.max(CONFIG.uMinRender, uTail));
    if (uClampedTail <= uClampedHead - 0.001 && !isHolding) return;

    const pHead = computeScreenProgressFromU(uClampedHead, options.ProjectionModel, CONFIG.m);
    const pTail = computeScreenProgressFromU(uClampedTail, options.ProjectionModel, CONFIG.m);
    if (pHead === null || pTail === null) return;

    const pTop = Math.max(hiddenPercent, Math.min(pHead, pTail));
    const pBot = Math.max(pHead, pTail);
    if (pBot <= pTop + 0.001) return;

    const yTop = m.yJudge * pTop;
    const yBot = m.yJudge * pBot;

    const pad = 0.08;
    const xTL = getFloorLaneX(note.lane + pad, yTop, m);
    const xTR = getFloorLaneX(note.lane + note.width - pad, yTop, m);
    const xBL = getFloorLaneX(note.lane + pad, yBot, m);
    const xBR = getFloorLaneX(note.lane + note.width - pad, yBot, m);

    const [br, bg, bb] = palette.ribbonBaseRgb || (isScratchHold ? [180, 68, 243] : [68, 212, 243]);
    const [hr, hg, hb] = palette.ribbonHighRgb || (isScratchHold ? [238, 158, 255] : [158, 255, 231]);
    // drawHoldEighth 공식 홀드 펄스 (0.80 / 0.85, 과한 점멸 없는 은은한 호흡)
    const holdAlphaMul = isHolding ? (Math.floor(nowSec / 0.1) % 2 === 1 ? 0.85 : 0.8) : 0.8;

    ctx.save();
    // 판정선 밴드 구간 페이드아웃 + 수평 중앙 발광 프로파일 (스테이지 높이 기준 고정 그라데이션 캐싱)
    const yJudge = Math.max(1, m.yJudge);
    const yJudgeQ = Math.round(yJudge);
    const yJudgeTopQ = Math.round(m.yJudgeTop);
    const judgeTopStop = Math.max(0.15, Math.min(0.96, m.yJudgeTop / yJudge));
    const vertGrad = this._getCachedGradient(
      ctx,
      `holdV:${br},${bg},${bb}:${isHolding ? 1 : 0}:${yJudgeQ}:${yJudgeTopQ}`,
      () => {
        const g = ctx.createLinearGradient(0, 0, 0, yJudge);
        g.addColorStop(0.0, `rgba(${br}, ${bg}, ${bb}, 0.72)`);
        g.addColorStop(judgeTopStop, `rgba(${br}, ${bg}, ${bb}, 0.82)`);
        g.addColorStop(1.0, `rgba(${br}, ${bg}, ${bb}, ${isHolding ? 0.36 : 0.65})`);
        return g;
      }
    );

    ctx.globalAlpha = holdAlphaMul;
    ctx.beginPath();
    ctx.moveTo(xTL, yTop);
    ctx.lineTo(xTR, yTop);
    ctx.lineTo(xBR, yBot);
    ctx.lineTo(xBL, yBot);
    ctx.closePath();
    ctx.fillStyle = vertGrad;
    ctx.fill();

    // 리본 가로 중앙 밝은 코어 스트립
    const cxT = (xTL + xTR) * 0.5;
    const cxB = (xBL + xBR) * 0.5;
    const coreGrad = this._getCachedGradient(
      ctx,
      `holdC:${hr},${hg},${hb}:${isHolding ? 1 : 0}:${yJudgeQ}:${yJudgeTopQ}`,
      () => {
        const g = ctx.createLinearGradient(0, 0, 0, yJudge);
        g.addColorStop(0.0, `rgba(${hr}, ${hg}, ${hb}, 0.34)`);
        g.addColorStop(judgeTopStop, `rgba(${hr}, ${hg}, ${hb}, 0.44)`);
        g.addColorStop(1.0, `rgba(${hr}, ${hg}, ${hb}, ${isHolding ? 0.2 : 0.36})`);
        return g;
      }
    );
    const innerT = (xTR - xTL) * 0.26;
    const innerB = (xBR - xBL) * 0.26;
    ctx.beginPath();
    ctx.moveTo(cxT - innerT, yTop);
    ctx.lineTo(cxT + innerT, yTop);
    ctx.lineTo(cxB + innerB, yBot);
    ctx.lineTo(cxB - innerB, yBot);
    ctx.closePath();
    ctx.fillStyle = coreGrad;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.strokeStyle = isHolding
      ? isScratchHold
        ? 'rgba(232, 185, 255, 0.72)'
        : 'rgba(196, 252, 255, 0.84)'
      : palette.ribbonStroke || 'rgba(182, 248, 255, 0.86)';
    ctx.lineWidth = isHolding ? 2.1 : 1.5;
    ctx.beginPath();
    ctx.moveTo(xTL, yTop);
    ctx.lineTo(xBL, yBot);
    ctx.moveTo(xTR, yTop);
    ctx.lineTo(xBR, yBot);
    ctx.stroke();

    // 홀드 유지 중에는 차분한 레인 프레임만 표시해 다른 노트 가독성 유지
    if (isHolding) {
      const cellQ = [
        { x: getFloorLaneX(note.lane, m.yJudgeTop, m), y: m.yJudgeTop },
        { x: getFloorLaneX(note.lane + note.width, m.yJudgeTop, m), y: m.yJudgeTop },
        { x: getFloorLaneX(note.lane + note.width, m.yJudgeBot, m), y: m.yJudgeBot },
        { x: getFloorLaneX(note.lane, m.yJudgeBot, m), y: m.yJudgeBot },
      ];
      traceQuad(ctx, cellQ);
      ctx.strokeStyle = isScratchHold
        ? 'rgba(208, 132, 255, 0.56)'
        : 'rgba(104, 232, 255, 0.76)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawSnapshotNotes(ctx, snapshotNotes, options, hiddenPercent) {
    const m = this.metrics;
    const list = [];
    for (const item of snapshotNotes) {
      const geom = computeNoteGeometry({
        lane: item.lane,
        width: item.width,
        u: item.u,
        thickness: options.NoteThickness,
        metrics: m,
        projectionModel: options.ProjectionModel,
        enableLift: options.EnableLift,
        hiddenPercent,
      });
      if (!geom) continue;
      const ghostGeom = options.CompareTrajectory
        ? computeNoteGeometry({
            lane: item.lane,
            width: item.width,
            u: item.u,
            thickness: options.NoteThickness,
            metrics: m,
            coeff: CONFIG.k,
            projectionModel: '3vp',
            enableLift: false,
            hiddenPercent,
          })
        : null;
      list.push({ note: item, geom, ghostGeom });
    }

    list.sort((a, b) => a.geom.center.y - b.geom.center.y);
    if (options.CompareTrajectory) {
      for (const { geom, ghostGeom } of list) {
        if (ghostGeom) this._drawFloorCompareGhost(ctx, ghostGeom, geom);
      }
    }
    this._renderFlatNotesOrdered(ctx, list, performance.now() / 1000, options);
  }

  _drawYumesuteNote(ctx, note, geom, options) {
    if (note.category === 'sound') {
      this._drawTickStar(ctx, note, geom);
      return;
    }
    if (note.category === 'holdEighth') return;
    this._drawNoteBottomPlate(ctx, note, geom, options);
    this._drawNoteTopFace(ctx, note, geom, options);
    const isFlickVisual =
      note.category === 'flick' ||
      note.category === 'soundPurple' ||
      (note.isHoldTailCap && note.isScratch);
    if (isFlickVisual) {
      this._drawScratchArrows(ctx, note, geom, 0);
    }
  }

  _drawHiddenCurtain(ctx, hiddenPercent) {
    const m = this.metrics;
    const yHide = m.yJudge * hiddenPercent;
    const xL = getFloorLaneX(0, yHide, m);
    const xR = getFloorLaneX(CONFIG.lanes, yHide, m);
    const topL = getFloorLaneX(0, 0, m);
    const topR = getFloorLaneX(CONFIG.lanes, 0, m);

    ctx.save();
    const grad = this._getCachedGradient(ctx, `hidden:${Math.round(yHide)}`, () => {
      const g = ctx.createLinearGradient(0, 0, 0, yHide);
      g.addColorStop(0, 'rgba(6, 9, 22, 0.98)');
      g.addColorStop(0.85, 'rgba(10, 14, 34, 0.95)');
      g.addColorStop(1, 'rgba(18, 24, 54, 0.88)');
      return g;
    });

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(topL - 20, 0);
    ctx.lineTo(topR + 20, 0);
    ctx.lineTo(xR + 8, yHide);
    ctx.lineTo(xL - 8, yHide);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(244, 114, 182, 0.72)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(xL, yHide);
    ctx.lineTo(xR, yHide);
    ctx.stroke();
    ctx.restore();
  }

  _drawFourPointStarPath(ctx, cx, cy, rOuter, rInner) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 - Math.PI / 2;
      const r = i % 2 === 0 ? rOuter : rInner;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  _ensureFlareSprites() {
    if (this._flareSprites) return this._flareSprites;
    if (typeof document === 'undefined') return null;
    const BUCKETS = 6;
    const SZ = 128;
    const HALF = SZ * 0.5;
    const bakeSet = (isScratch) => {
      const arr = [];
      for (let b = 0; b < BUCKETS; b++) {
        const u = b / (BUCKETS - 1);
        const [fr, fg, fb] = flareColorRgb(u, isScratch);
        const c = createOffscreenCanvas(SZ, SZ);
        if (!c) return null;
        const fctx = c.getContext('2d');
        if (fctx) {
          const g = fctx.createRadialGradient(HALF, HALF, HALF * 0.28, HALF, HALF, HALF);
          g.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
          g.addColorStop(0.42, `rgba(${fr}, ${fg}, ${fb}, 0.14)`);
          g.addColorStop(0.56, `rgba(${fr}, ${fg}, ${fb}, 1.0)`);
          g.addColorStop(0.76, `rgba(${fr}, ${fg}, ${fb}, 0.38)`);
          g.addColorStop(1.0, `rgba(${fr}, ${fg}, ${fb}, 0)`);
          fctx.fillStyle = g;
          fctx.fillRect(0, 0, SZ, SZ);
        }
        arr.push(c);
      }
      return arr;
    };
    this._flareSprites = { critical: bakeSet(false), scratch: bakeSet(true) };
    return this._flareSprites;
  }

  _getBannerSprite(judgmentBanner) {
    if (typeof document === 'undefined') return null;
    if (!this._bannerSprites) this._bannerSprites = Object.create(null);
    const key = `${judgmentBanner.key || ''}:${judgmentBanner.text || ''}`;
    if (this._bannerSprites[key]) return this._bannerSprites[key];

    const fontSize = 70; // 2x base (35 * 2)
    const cw = 460;
    const ch = 120;
    const c = createOffscreenCanvas(cw, ch);
    if (!c) return null;
    const bctx = c.getContext('2d');
    if (!bctx) return null;

    const textY = ch * 0.5;
    const cx = cw * 0.5;
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.font = `900 ${fontSize}px "Pretendard", "Noto Sans KR", "Segoe UI", system-ui, sans-serif`;
    bctx.lineJoin = 'round';

    const stops = judgmentBanner.gradStops || [judgmentBanner.color, judgmentBanner.color];
    const halfH = fontSize * 0.48;
    const textGrad = bctx.createLinearGradient(0, textY - halfH, 0, textY + halfH);
    if (stops.length >= 3) {
      textGrad.addColorStop(0, stops[0]);
      textGrad.addColorStop(0.5, stops[1]);
      textGrad.addColorStop(1, stops[2]);
    } else {
      textGrad.addColorStop(0, stops[0]);
      textGrad.addColorStop(1, stops[stops.length - 1]);
    }

    let outlineColor = 'rgba(15, 23, 42, 0.72)';
    if (judgmentBanner.text === 'AUTO') {
      outlineColor = '#58cf24';
    } else if (judgmentBanner.key === 'perfectPlus') {
      const gOutline = bctx.createLinearGradient(0, textY - halfH, 0, textY + halfH);
      gOutline.addColorStop(0, '#4bbef5');
      gOutline.addColorStop(0.5, '#b678f5');
      gOutline.addColorStop(1, '#f464ad');
      outlineColor = gOutline;
    } else if (judgmentBanner.key === 'perfect') {
      outlineColor = '#7e22ce';
    } else if (judgmentBanner.key === 'great') {
      outlineColor = '#c2410c';
    } else if (judgmentBanner.key === 'good') {
      outlineColor = '#0369a1';
    } else if (judgmentBanner.key === 'bad') {
      outlineColor = '#5b21b6';
    }

    const drawWithSoftGlow = (drawStrokeFn, drawFillFn) => {
      if (judgmentBanner.glow) {
        bctx.save();
        bctx.globalAlpha = 0.28;
        bctx.lineWidth = 18;
        bctx.strokeStyle = judgmentBanner.glow;
        drawStrokeFn();
        bctx.restore();
      }
      bctx.lineWidth = 8.8;
      bctx.strokeStyle = outlineColor;
      drawStrokeFn();
      bctx.fillStyle = textGrad;
      drawFillFn();
    };

    if (judgmentBanner.text === 'PERFECT+') {
      const baseWord = 'PERFECT';
      const wordW = bctx.measureText(baseWord).width;
      const starR = fontSize * 0.38;
      const totalW = wordW + starR * 1.45;
      const wordX = cx - totalW * 0.5 + wordW * 0.5;
      const starX = wordX + wordW * 0.5 + starR * 0.65;

      drawWithSoftGlow(
        () => bctx.strokeText(baseWord, wordX, textY),
        () => bctx.fillText(baseWord, wordX, textY)
      );

      this._drawFourPointStarPath(bctx, starX, textY, starR, starR * 0.28);
      bctx.lineWidth = 8.8;
      bctx.strokeStyle = outlineColor;
      bctx.stroke();
      bctx.fillStyle = '#ffffff';
      bctx.fill();
    } else {
      drawWithSoftGlow(
        () => bctx.strokeText(judgmentBanner.text, cx, textY),
        () => bctx.fillText(judgmentBanner.text, cx, textY)
      );
    }

    const entry = { canvas: c, logicalW: cw * 0.5, logicalH: ch * 0.5 };
    this._bannerSprites[key] = entry;
    return entry;
  }

  _getFsLabelSprite(labelText) {
    if (typeof document === 'undefined') return null;
    if (!this._fsLabelSprites) this._fsLabelSprites = Object.create(null);
    if (this._fsLabelSprites[labelText]) return this._fsLabelSprites[labelText];
    const fontSize = 27; // 2x base (13.5 * 2)
    const cw = 180;
    const ch = 48;
    const c = createOffscreenCanvas(cw, ch);
    if (!c) return null;
    const fctx = c.getContext('2d');
    if (fctx) {
      fctx.textAlign = 'center';
      fctx.textBaseline = 'middle';
      fctx.lineJoin = 'round';
      fctx.font = `800 ${fontSize}px "JetBrains Mono", ui-monospace, monospace`;
      fctx.lineWidth = 5.6;
      fctx.strokeStyle = 'rgba(6, 10, 24, 0.84)';
      fctx.strokeText(labelText, cw * 0.5, ch * 0.5);
      fctx.fillStyle = labelText === 'FAST' ? '#38bdf8' : '#fb7185';
      fctx.fillText(labelText, cw * 0.5, ch * 0.5);
    }
    const entry = { canvas: c, logicalW: cw * 0.5, logicalH: ch * 0.5 };
    this._fsLabelSprites[labelText] = entry;
    return entry;
  }

  _drawHitEffects(ctx, hitEffects, judgmentBanner, options) {
    const m = this.metrics;

    if (hitEffects && hitEffects.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const baseHalfH = Math.max(8, (m.yJudgeBot - m.yJudgeTop) * 0.56);

      for (const fx of hitEffects) {
        const effectiveAge = fx.effectiveAge ?? fx.age ?? 0;
        const xL = getFloorLaneX(fx.laneStart, m.yJudge, m);
        const xR = getFloorLaneX(fx.laneEnd, m.yJudge, m);
        const spanW = Math.max(24, xR - xL);
        const cx = (xL + xR) * 0.5;
        const [tr, tg, tb] = getBombTint(fx);

        // HoldEighth(900)은 시각 폭탄 없음, Sound(30/31)는 절제된 단일 잔광 링만 표시
        if (fx.isTick && !fx.isFlick) {
          if (fx.isHoldEighth) continue;
          const t = fx.progress;
          const easeOut = 1 - Math.pow(1 - t, 2.0);
          const tickAlpha = Math.max(0, 1 - t) * 0.25;
          if (tickAlpha <= 0.01) continue;
          const tickRx = Math.max(18, spanW * (0.4 + easeOut * 0.28));
          const tickRy = 5 + easeOut * 8;
          ctx.strokeStyle = `rgba(${tr}, ${tg}, ${tb}, ${tickAlpha.toFixed(3)})`;
          ctx.lineWidth = Math.max(1.1, 2.0 * (1 - t * 0.55));
          ctx.beginPath();
          ctx.ellipse(cx, m.yJudge, tickRx, tickRy, 0, 0, Math.PI * 2);
          ctx.stroke();
          continue;
        }

        // 1) BomSquare: 8프레임 순차 방출 원근 사각 테두리 (0.1s 방출, 0.3~0.5s 수명)
        if (effectiveAge < 0.6) {
          const centerLane = (fx.laneStart + fx.laneEnd) * 0.5;
          const halfLaneSpan = Math.max(0.45, (fx.laneEnd - fx.laneStart) * 0.5);
          for (let i = 0; i < 8; i++) {
            const spawn = (i + 0.5) / 80;
            const life = 0.3 + 0.2 * ((i % 3) / 2);
            const pa = effectiveAge - spawn;
            if (pa < 0 || pa >= life) continue;
            const u = pa / life;
            const a = colorModuleAlpha(u);
            if (a <= 0.02) continue;

            const startXFrac = 0.784 + 0.216 * (((i * 3) % 5) / 4);
            const startYFrac = 0.5 + 0.18 * (((i * 2) % 5) / 4);
            const widthScale = startXFrac * (1 + 0.2 * u);
            const depthScale = (startYFrac / 0.68) * (1 + 0.65 * u);
            const halfSpan = halfLaneSpan * widthScale;
            const yTop = m.yJudge - baseHalfH * depthScale;
            const yBot = m.yJudge + baseHalfH * depthScale;

            const xTL = getFloorLaneX(centerLane - halfSpan, yTop, m);
            const xTR = getFloorLaneX(centerLane + halfSpan, yTop, m);
            const xBR = getFloorLaneX(centerLane + halfSpan, yBot, m);
            const xBL = getFloorLaneX(centerLane - halfSpan, yBot, m);

            ctx.beginPath();
            ctx.moveTo(xTL, yTop);
            ctx.lineTo(xTR, yTop);
            ctx.lineTo(xBR, yBot);
            ctx.lineTo(xBL, yBot);
            ctx.closePath();

            ctx.strokeStyle = `rgba(${tr}, ${tg}, ${tb}, ${(a * 0.32).toFixed(3)})`;
            ctx.lineWidth = 4.2;
            ctx.stroke();

            ctx.strokeStyle = `rgba(255, 252, 255, ${(a * 0.2).toFixed(3)})`;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }

        // 2) BomFlare (Critical / Flick / ScratchHoldEnd): 사전 베이킹 링 스프라이트 출력
        if (fx.hasFlare && effectiveAge < 0.6) {
          const u = effectiveAge / 0.6;
          const sizeMul = flareSizeMul(u);
          const aMod = colorModuleAlpha(u);
          const isScratchFlare = Boolean(fx.isFlick || fx.isScratch);
          const flareAlpha = (isScratchFlare ? 0.6 : 0.44) * aMod;
          const flareR = Math.min(m.H * 0.26, m.wLane * 2.75) * sizeMul;

          if (flareAlpha > 0.01 && flareR > 4) {
            const flareSet = this._ensureFlareSprites();
            const bucket = Math.max(0, Math.min(5, Math.round(u * 5)));
            const spr = flareSet ? (isScratchFlare ? flareSet.scratch?.[bucket] : flareSet.critical?.[bucket]) : null;
            if (spr) {
              ctx.save();
              ctx.globalAlpha = flareAlpha;
              ctx.drawImage(spr, cx - flareR, m.yJudge - flareR, flareR * 2, flareR * 2);
              ctx.restore();
            }
          }
        }

        // 3) 플릭 처리 시 처리 방향 피드백 (과도한 블룸 없이 정갈한 보라색 쉐브론 스윕)
        if (fx.isFlick) {
          const t = Math.min(1, effectiveAge / 0.36);
          const alpha = Math.max(0, 1 - t);
          if (alpha > 0.02) {
            const easeOut = 1 - Math.pow(1 - t, 2.2);
            const dir = Number(fx.flickDir) || 0;
            const sweepDist = Math.max(96, spanW * 1.25) * (0.25 + easeOut * 0.88);
            if (dir !== 0) {
              const originX = dir > 0 ? xL + spanW * 0.25 : xR - spanW * 0.25;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              for (let c = 0; c < 2; c++) {
                const frac = 0.4 + c * 0.28 + easeOut * 0.2;
                const chX = originX + dir * sweepDist * frac;
                const chY = m.yJudge - (14 + c * 9) * easeOut;
                const chH = 12 - c * 2;
                const chW = 9 - c * 1.5;
                ctx.beginPath();
                ctx.moveTo(chX - dir * chW, chY - chH * 0.55);
                ctx.lineTo(chX + dir * chW * 0.4, chY);
                ctx.lineTo(chX - dir * chW, chY + chH * 0.55);
                ctx.strokeStyle = `rgba(192, 132, 252, ${(alpha * 0.72).toFixed(3)})`;
                ctx.lineWidth = 3.8;
                ctx.stroke();
                ctx.strokeStyle = `rgba(250, 245, 255, ${(alpha * 0.7).toFixed(3)})`;
                ctx.lineWidth = 1.6;
                ctx.stroke();
              }
            }
          }
        }
      }
      ctx.restore();
    }

    // 4) 공식 TimingEffect_anime 커브 (0->0.0833s 팝 인, 0.3333->0.4167s 3차 페이드 아웃)
    if (judgmentBanner) {
      const age = Math.max(0, judgmentBanner.age || 0);
      const kPopEnd = 0.083333336;
      const kFadeStart = 0.33333334;
      const kFadeEnd = 0.41666666;
      if (age >= kFadeEnd) return;

      const scaleMul =
        age < kPopEnd ? 0.4 + 0.6 * (1 - Math.cos((age / kPopEnd) * Math.PI * 0.5)) : 1.0;
      let bannerAlpha = 1.0;
      if (age > kFadeStart) {
        const uFade = Math.max(0, Math.min(1, (age - kFadeStart) / (kFadeEnd - kFadeStart)));
        const lin = 1 - uFade;
        bannerAlpha = lin * lin * lin;
      }
      if (bannerAlpha <= 0.02) return;

      const jPosRatio = Number(options.JudgeTextPosY ?? 49) / 100;
      const jScale = Math.max(0.1, Math.min(3.0, Number(options.JudgeTextScale ?? 1.0)));
      const jRotRad = ((Number(options.JudgeTextRotation) || 0) * Math.PI) / 180;
      const fsPosRatio = Number(options.FastSlowPosY ?? 43) / 100;
      const fsScale = Math.max(0.1, Math.min(3.0, Number(options.FastSlowScale ?? 1.5)));
      const fsRotRad = ((Number(options.FastSlowRotation) || 0) * Math.PI) / 180;

      const textY = m.H * jPosRatio;
      const fontSize = 35 * jScale * scaleMul;

      ctx.save();
      ctx.globalAlpha = bannerAlpha;

      const bannerSpr = this._getBannerSprite(judgmentBanner);
      if (Math.abs(jRotRad) > 1e-4) {
        ctx.save();
        ctx.translate(m.cx, textY);
        ctx.rotate(jRotRad);
        if (bannerSpr) {
          const s = jScale * scaleMul;
          const dw = bannerSpr.logicalW * s;
          const dh = bannerSpr.logicalH * s;
          ctx.drawImage(bannerSpr.canvas, -dw * 0.5, -dh * 0.5, dw, dh);
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `900 ${fontSize.toFixed(1)}px "Pretendard", "Noto Sans KR", "Segoe UI", system-ui, sans-serif`;
          ctx.lineWidth = Math.max(2.0, 4.4 * jScale);
          ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
          ctx.lineJoin = 'round';
          ctx.strokeText(judgmentBanner.text, 0, 0);
          ctx.fillStyle = judgmentBanner.color || '#ffffff';
          ctx.fillText(judgmentBanner.text, 0, 0);
        }
        ctx.restore();
      } else if (bannerSpr) {
        const s = jScale * scaleMul;
        const dw = bannerSpr.logicalW * s;
        const dh = bannerSpr.logicalH * s;
        ctx.drawImage(bannerSpr.canvas, m.cx - dw * 0.5, textY - dh * 0.5, dw, dh);
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `900 ${fontSize.toFixed(1)}px "Pretendard", "Noto Sans KR", "Segoe UI", system-ui, sans-serif`;
        ctx.lineWidth = Math.max(2.0, 4.4 * jScale);
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.lineJoin = 'round';
        ctx.strokeText(judgmentBanner.text, m.cx, textY);
        ctx.fillStyle = judgmentBanner.color || '#ffffff';
        ctx.fillText(judgmentBanner.text, m.cx, textY);
      }

      if (judgmentBanner.fastSlow) {
        const fsY = m.H * fsPosRatio;
        const fsS = fsScale * (0.85 + 0.15 * scaleMul);
        const drawFsAtOrigin = (cx, cy) => {
          if (judgmentBanner.fastSlow === 'FAST' || judgmentBanner.fastSlow === 'SLOW') {
            const fsSpr = this._getFsLabelSprite(judgmentBanner.fastSlow);
            if (fsSpr) {
              const dw = fsSpr.logicalW * fsS;
              const dh = fsSpr.logicalH * fsS;
              ctx.drawImage(fsSpr.canvas, cx - dw * 0.5, cy - dh * 0.5, dw, dh);
            }
          } else {
            const fsSize = 13.5 * fsS;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineJoin = 'round';
            ctx.font = `800 ${fsSize.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`;
            const isFast =
              judgmentBanner.fastSlowDir === 'FAST' ||
              judgmentBanner.fastSlow.startsWith('FAST') ||
              judgmentBanner.fastSlow.startsWith('-');
            ctx.lineWidth = Math.max(1.4, 2.8 * fsScale);
            ctx.strokeStyle = 'rgba(6, 10, 24, 0.84)';
            ctx.strokeText(judgmentBanner.fastSlow, cx, cy);
            ctx.fillStyle = isFast ? '#38bdf8' : '#fb7185';
            ctx.fillText(judgmentBanner.fastSlow, cx, cy);
          }
        };
        if (Math.abs(fsRotRad) > 1e-4) {
          ctx.save();
          ctx.translate(m.cx, fsY);
          ctx.rotate(fsRotRad);
          drawFsAtOrigin(0, 0);
          ctx.restore();
        } else {
          drawFsAtOrigin(m.cx, fsY);
        }
      }
      ctx.restore();
    }
  }

  _getHudGlyphSet(indGroup, brightText) {
    if (typeof document === 'undefined') return null;
    if (!this._hudGlyphSprites) this._hudGlyphSprites = Object.create(null);
    const key = `${indGroup}:${brightText ? 1 : 0}`;
    if (this._hudGlyphSprites[key]) return this._hudGlyphSprites[key];

    const HUD_FONT = '"Pretendard", "Noto Sans KR", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    const BASE_SIZE = 76;
    const SCALE = 1.5; // 114px baked resolution
    const FONT_PX = BASE_SIZE * SCALE;
    const PAD = 14;
    const CHARS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '%', 'COMBO'];
    const usePastelBorder = indGroup === 'ap';

    const makeFill = (gctx, yTop, yBot) => {
      const g = gctx.createLinearGradient(0, yTop, 0, yBot);
      if (indGroup === 'ap') {
        if (brightText) {
          g.addColorStop(0.0, '#d8fffb');
          g.addColorStop(0.5, '#fffce3');
          g.addColorStop(1.0, '#ffd6e8');
        } else {
          g.addColorStop(0.0, '#c2fff8');
          g.addColorStop(0.48, '#fffad4');
          g.addColorStop(1.0, '#ffbdd8');
        }
      } else if (indGroup === 'fc') {
        g.addColorStop(0.0, '#fdf2f8');
        g.addColorStop(0.48, '#f8d2e6');
        g.addColorStop(1.0, '#f29bc6');
      } else {
        g.addColorStop(0.0, '#f7e57d');
        g.addColorStop(0.52, '#f5c83d');
        g.addColorStop(1.0, '#e5a219');
      }
      return g;
    };

    const makeBorder = (gctx, yTop, yBot) => {
      if (!usePastelBorder) return 'transparent';
      const g = gctx.createLinearGradient(0, yTop, 0, yBot);
      g.addColorStop(0.0, '#5cc8ff');
      g.addColorStop(0.52, '#b47cff');
      g.addColorStop(1.0, '#ff6eb4');
      return g;
    };

    const glyphs = Object.create(null);
    const measureC = createOffscreenCanvas(16, 16);
    const mctx = measureC?.getContext('2d');
    if (!mctx) return null;
    mctx.font = `900 ${FONT_PX}px ${HUD_FONT}`;

    for (const ch of CHARS) {
      const adv = mctx.measureText(ch).width;
      const cw = Math.ceil(adv + PAD * 2);
      const chH = Math.ceil(FONT_PX * 1.24 + PAD * 2);
      const c = createOffscreenCanvas(cw, chH);
      const gctx = c?.getContext('2d');
      if (gctx) {
        const cx = cw * 0.5;
        const cy = chH * 0.5;
        const yTop = cy - FONT_PX * 0.45;
        const yBot = cy + FONT_PX * 0.45;
        gctx.font = `900 ${FONT_PX}px ${HUD_FONT}`;
        gctx.textAlign = 'center';
        gctx.textBaseline = 'middle';
        gctx.lineJoin = 'round';
        const fill = makeFill(gctx, yTop, yBot);
        const border = makeBorder(gctx, yTop, yBot);
        if (usePastelBorder) {
          gctx.lineWidth = (4.2 + 1.5) * SCALE;
          gctx.strokeStyle = border;
          gctx.strokeText(ch, cx, cy);
        }
        gctx.lineWidth = 1.5 * SCALE;
        gctx.strokeStyle = fill;
        gctx.strokeText(ch, cx, cy);
        gctx.fillStyle = fill;
        gctx.fillText(ch, cx, cy);
      }
      glyphs[ch] = {
        canvas: c,
        adv: adv / SCALE,
        w: cw / SCALE,
        h: chH / SCALE,
        baseSize: BASE_SIZE,
      };
    }

    // 4각 별 스프라이트
    const starSz = 48;
    const starC = createOffscreenCanvas(starSz, starSz);
    const sctx = starC?.getContext('2d');
    if (sctx) {
      const rOuter = 18;
      this._drawFourPointStarPath(sctx, starSz * 0.5, starSz * 0.5, rOuter, rOuter * 0.28);
      if (usePastelBorder) {
        sctx.lineWidth = 3.0;
        sctx.strokeStyle = makeBorder(sctx, starSz * 0.5 - rOuter, starSz * 0.5 + rOuter);
        sctx.stroke();
      }
      sctx.fillStyle = '#f8fbff';
      sctx.fill();
    }
    glyphs._star = { canvas: starC, size: starSz / 1.5 };

    this._hudGlyphSprites[key] = glyphs;
    return glyphs;
  }

  _drawSpriteString(ctx, glyphSet, text, x, y, targetSize, scaleX, scaleY, align = 'center', extraAlpha = 1) {
    if (!glyphSet) return 0;
    let totalAdv = 0;
    const sizeRatio = targetSize / 76;
    for (let i = 0; i < text.length; i++) {
      const g = glyphSet[text[i]];
      if (g) totalAdv += g.adv * sizeRatio * scaleX;
    }
    let curX = align === 'left' ? x : align === 'right' ? x - totalAdv : x - totalAdv * 0.5;
    if (extraAlpha !== 1) {
      ctx.save();
      ctx.globalAlpha *= extraAlpha;
    }
    for (let i = 0; i < text.length; i++) {
      const g = glyphSet[text[i]];
      if (!g || !g.canvas) continue;
      const dw = g.w * sizeRatio * scaleX;
      const dh = g.h * sizeRatio * scaleY;
      const advW = g.adv * sizeRatio * scaleX;
      ctx.drawImage(g.canvas, curX + advW * 0.5 - dw * 0.5, y - dh * 0.5, dw, dh);
      curX += advW;
    }
    if (extraAlpha !== 1) ctx.restore();
    return totalAdv;
  }

  /**
   * 화면 우측 12번째 레인 위 키 빔 위치 (OpenWDS Combo/ComboLabel/ComboCountPer100 & 정확도)
   */
  _drawLiveSideMetrics(
    ctx,
    judgeEngine,
    options,
    comboPopAge = 1,
    comboFireAge = 1,
    comboFireValue = 0
  ) {
    const showAcc = Boolean(options.Accuracy);
    const showCombo = options.ShowCombo !== false;
    if (!showAcc && !showCombo) return;

    const m = this.metrics;
    const comboBaseSize = 76;
    const accMainSize = 34;
    const accSubSize = 17;
    const comboLabelSize = 23;

    const comboBottomY = m.H * 0.5;
    const comboY = comboBottomY - comboBaseSize * 0.44;
    const comboLabelY = comboY - comboBaseSize * 0.54 - comboLabelSize * 0.5 - 8;
    const accY = comboLabelY - comboLabelSize * 0.5 - accMainSize * 0.5 - 24;

    const centerX = Math.min(m.W - 105, getFloorLaneX(11.3, m.yJudge, m));
    const indState = judgeEngine.getIndicatorState();
    const indGroup = indState === 'apPlus' || indState === 'ap' ? 'ap' : indState === 'fc' ? 'fc' : 'normal';

    const clampedPop = Math.max(0, comboPopAge);
    const comboScaleX = openwdsEvalClipCurve(COMBO_COUNT_KEYS_X, clampedPop);
    const comboScaleY = openwdsEvalClipCurve(COMBO_COUNT_KEYS_Y, clampedPop);

    const brightGlyphs = this._getHudGlyphSet(indGroup, true);
    const comboGlyphs = this._getHudGlyphSet(indGroup, false);
    if (!brightGlyphs || !comboGlyphs) return;

    ctx.save();
    ctx.globalAlpha = 0.92;

    // 1) 정확도 숫자 (제일 위: 101.00 크게 + 소수 3·4자리와 % 절반 크기로 하단 정렬)
    if (showAcc) {
      const accVal = judgeEngine.getDisplayAccuracyPercent();
      const accStr = accVal.toFixed(4);
      const mainPart = accStr.slice(0, -2);
      const subPart = `${accStr.slice(-2)}%`;
      const accScaleX = 1.02;

      let mainW = 0;
      for (let i = 0; i < mainPart.length; i++) {
        mainW += (brightGlyphs[mainPart[i]]?.adv || 0) * (accMainSize / 76) * accScaleX;
      }
      let subW = 0;
      for (let i = 0; i < subPart.length; i++) {
        subW += (brightGlyphs[subPart[i]]?.adv || 0) * (accSubSize / 76) * accScaleX;
      }
      const gap = 2;
      const startX = centerX - (mainW + gap + subW) * 0.5;
      const mainCenterY = accY;
      const subCenterY = accY + (accMainSize - accSubSize) * 0.36;

      this._drawSpriteString(ctx, brightGlyphs, mainPart, startX, mainCenterY, accMainSize, accScaleX, 1, 'left');
      this._drawSpriteString(ctx, brightGlyphs, subPart, startX + mainW + gap, subCenterY, accSubSize, accScaleX, 1, 'left');
    }

    // 2) "✦ COMBO" 텍스트 & 3) 콤보 숫자 + 100단위 배수 버스트
    if (showCombo && judgeEngine.combo > 0) {
      const comboG = brightGlyphs['COMBO'];
      const labelScaleX = 1.12;
      const comboSizeRatio = comboLabelSize / 76;
      const comboWordW = comboG ? comboG.adv * comboSizeRatio * labelScaleX : 80;
      if (comboG && comboG.canvas) {
        const dw = comboG.w * comboSizeRatio * labelScaleX;
        const dh = comboG.h * comboSizeRatio;
        ctx.drawImage(comboG.canvas, centerX - dw * 0.5, comboLabelY - dh * 0.5, dw, dh);
      }

      if (indState === 'apPlus' && brightGlyphs._star?.canvas) {
        const starDrawSz = comboLabelSize * 1.18;
        const starX = centerX - comboWordW * 0.5 - starDrawSz * 0.58 - 4;
        ctx.drawImage(
          brightGlyphs._star.canvas,
          starX - starDrawSz * 0.5,
          comboLabelY - starDrawSz * 0.5,
          starDrawSz,
          starDrawSz
        );
      }

      if (comboFireValue >= 100 && comboFireAge >= 0 && comboFireAge < 0.25) {
        const fireScale = openwdsEvalClipCurve(COMBO_FIRE_SCALE_KEYS, comboFireAge);
        const fireAlpha = Math.max(0, Math.min(1, openwdsEvalClipCurve(COMBO_FIRE_ALPHA_KEYS, comboFireAge)));
        if (fireAlpha > 0.02) {
          this._drawSpriteString(
            ctx,
            comboGlyphs,
            String(comboFireValue),
            centerX,
            comboY,
            comboBaseSize,
            1.06 * fireScale,
            fireScale,
            'center',
            fireAlpha * 0.72
          );
        }
      }

      this._drawSpriteString(
        ctx,
        comboGlyphs,
        String(judgeEngine.combo),
        centerX,
        comboY,
        comboBaseSize,
        1.06 * comboScaleX,
        comboScaleY,
        'center',
        1
      );
    }

    ctx.restore();
  }

  _drawFloorCompareGhost(ctx, ghostGeom, realGeom) {
    const m = this.metrics;
    const q = ghostGeom.baseQuad;

    ctx.save();
    traceQuad(ctx, q);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fill();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);

    const gx = ghostGeom.center.x;
    const gy = ghostGeom.center.y;
    const rx = realGeom.center.x;
    const ry = realGeom.center.y;
    const deltaPct = ((ry - gy) / m.H) * 100;

    if (Math.abs(ry - gy) > 4) {
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(rx, ry);
      ctx.stroke();

      const label = `+${deltaPct.toFixed(1)}%`;
      const lx = gx;
      const ly = Math.min(q[0].y, gy) - 10;
      ctx.font = '700 10.5px "JetBrains Mono", ui-monospace, monospace';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(8, 12, 28, 0.82)';
      ctx.fillRect(lx - tw * 0.5 - 4, ly - 9, tw + 8, 14);
      ctx.fillStyle = '#fde047';
      ctx.textAlign = 'center';
      ctx.fillText(label, lx, ly + 1);
    }
    ctx.restore();
  }

  _drawTrajectoryReferenceMarkers(ctx) {
    const m = this.metrics;
    const refs = [
      { u: 0.5, label: 'u=0.50' },
      { u: 0.25, label: 'u=0.25' },
    ];
    ctx.save();
    ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    for (const ref of refs) {
      const info = computeTrajectoryDeltaRatio(ref.u);
      const yFloor = info.yFloorRatio * m.H;
      const yNote = info.yNoteRatio * m.H;
      const xLeft = getFloorLaneX(0, yNote, m) - 14;
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.beginPath();
      ctx.moveTo(xLeft - 40, yFloor);
      ctx.lineTo(getFloorLaneX(CONFIG.lanes, yFloor, m), yFloor);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(244, 114, 182, 0.55)';
      ctx.beginPath();
      ctx.moveTo(xLeft - 40, yNote);
      ctx.lineTo(getFloorLaneX(CONFIG.lanes, yNote, m), yNote);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fde047';
      ctx.fillText(`${ref.label} +${info.deltaPercent.toFixed(1)}%H`, xLeft - 4, (yFloor + yNote) * 0.5 + 3);
    }
    ctx.restore();
  }

  _drawVanishingGuides(ctx) {
    const m = this.metrics;
    const { cx, yVpFloor, yVpNote, yVpUp, yJudge, H } = m;
    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.48)';
    ctx.lineWidth = 1.2;
    for (const laneIdx of [0, 3, 6, 9, 12]) {
      ctx.beginPath();
      ctx.moveTo(cx, yVpFloor);
      ctx.lineTo(getFloorLaneX(laneIdx, H, m), H);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.45)';
    for (const laneIdx of [0, 12]) {
      ctx.beginPath();
      ctx.moveTo(cx, yVpNote);
      ctx.lineTo(getFloorLaneX(laneIdx, yJudge, m), yJudge);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.36)';
    for (const laneIdx of [0, 6, 12]) {
      const xJudge = getFloorLaneX(laneIdx, yJudge, m);
      const tTop = (0 - yVpUp) / (yJudge - yVpUp);
      ctx.beginPath();
      ctx.moveTo(cx, yVpUp);
      ctx.lineTo(cx + (xJudge - cx) * tTop, 0);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawScreenFrameOverlay(ctx) {
    const { W, H } = this.metrics;
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeRect(0, 0, W, H);
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawVanishingPointNodes(ctx) {
    const m = this.metrics;
    const points = [
      { x: m.cx, y: m.yVpFloor, color: '#38bdf8', label: '① 바닥 소실점 (-12.4% H)' },
      { x: m.cx, y: m.yVpNote, color: '#f472b6', label: '② 노트 소실점 (-19.5% H)' },
      { x: m.cx, y: m.yVpUp, color: '#fbbf24', label: '③ 바로 위 소실점 (+1.57 H)' },
    ];
    ctx.save();
    for (const p of points) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = '700 16px "Pretendard", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(p.label, p.x + 18, p.y + 5);
    }
    ctx.restore();
  }
}
