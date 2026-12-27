import { CONFIG, SIRIUS_CONSTANTS, THICKNESS_ANCHORS } from './config.js';

let _lastThicknessVal = NaN;
let _lastThicknessParams = null;

/**
 * 노트 두께(1~10) 파라미터 구간 선형 보간 (직전 값 캐싱)
 * - 1~5 구간: 앵커 1 <-> 5
 * - 5~10 구간: 앵커 5 <-> 10
 */
export function getThicknessParams(thickness) {
  const t = Math.max(1, Math.min(10, Number(thickness)));
  if (t === _lastThicknessVal && _lastThicknessParams) {
    return _lastThicknessParams;
  }
  const [a, b, alpha] =
    t <= 5
      ? [THICKNESS_ANCHORS[1], THICKNESS_ANCHORS[5], (t - 1) / 4]
      : [THICKNESS_ANCHORS[5], THICKNESS_ANCHORS[10], (t - 5) / 5];

  const lerp = (v1, v2) => v1 + (v2 - v1) * alpha;
  _lastThicknessVal = t;
  _lastThicknessParams = {
    H0: lerp(a.H0, b.H0),
    e: lerp(a.e, b.e),
    tilt: lerp(a.tilt, b.tilt),
    P: lerp(a.P, b.P),
  };
  return _lastThicknessParams;
}

/**
 * 화면 기하 기준점 계산 (16:9 또는 1115:640 기준 W x H 좌표계)
 * extraWidth: Options.ExtraWidth (기본 1.0)
 */
export function getStageMetrics(W, H, extraWidth = 1.0) {
  const cx = W * 0.5;
  const yTop = 0;
  const yJudgeTop = H * CONFIG.judgeTopRatio;
  const yJudgeBot = H * CONFIG.judgeBotRatio;
  const yJudge = H * CONFIG.judgeCenterRatio;
  const yVpFloor = H * CONFIG.vpFloorRatio;
  const yVpNote = H * CONFIG.vpNoteRatio;
  const yVpUp = yJudge + H * CONFIG.vpUpOffsetRatio;
  const safeExtra = Math.max(0.5, Math.min(3.0, Number(extraWidth) || 1.0));
  const floorWidthJudge = W * CONFIG.floorWidthRatio * safeExtra;
  const wLane = floorWidthJudge / CONFIG.lanes;

  return {
    W,
    H,
    cx,
    yTop,
    yJudgeTop,
    yJudgeBot,
    yJudge,
    yVpFloor,
    yVpNote,
    yVpUp,
    floorWidthJudge,
    wLane,
    extraWidth: safeExtra,
  };
}

/**
 * 속도(NoteSpeed)에 따른 화면 표시 시간 (초): appearTime = 7.4 / NoteSpeed
 */
export function getVisibleDuration(speed) {
  const safeSpeed = Math.max(0.5, Number(speed));
  return CONFIG.speedConstant / safeSpeed;
}

/**
 * 노트 속도(NoteSpeed)와 상단 가림막(Hidden), 낙하 방식(ProjectionModel)을 반영한 실제 노트 표시 시간 (ms)
 */
export function getEffectiveDisplayMs(noteSpeed, hiddenOption = 0, projectionModel = '3vp') {
  const totalSec = getVisibleDuration(noteSpeed);
  const h = Math.max(0, Math.min(1, Number(hiddenOption) || 0));
  if (h <= 0.0001) return Math.round(totalSec * 1000);

  if (projectionModel === 'sirius') {
    const uVisible = Math.max(0, 1 - h);
    return Math.round(totalSec * uVisible * 1000);
  }

  const hiddenPct = computeHiddenPercent(h);
  const uVisible = Math.max(0, (1 - hiddenPct) / (1 + CONFIG.m * hiddenPct));
  return Math.round(totalSec * uVisible * 1000);
}

/**
 * 원근 진행률 공식 (이전 데모 3-VP 실측 모델):
 * - 유메스테 노트(m=3.8): s = u(1 + m) / (1 + m * u)
 * - 바닥 등속(k=6.0):    t = u(1 + k) / (1 + k * u)
 * (u = 1.0 상단 출현, u = 0.0 판정선 도달)
 */
export function computePerspectiveProgress(u, coeff) {
  const denom = 1 + coeff * u;
  if (denom <= 1e-4) return null;
  return (u * (1 + coeff)) / denom;
}

/**
 * Sirius 공식 지수 Easing 함수 (명세서 Section 4.2):
 * x = (times.scaled - beat) / appearTime + 1 (상단 0 -> 판정선 1)
 * ease(x) = Remap(1.06^(-45), 1.06, 0, 1.06, 1.06^(45 * (x - 1)))
 */
export function siriusEase(x) {
  const base = SIRIUS_CONSTANTS.easeBase;
  const power = SIRIUS_CONSTANTS.easePower;
  const minIn = Math.pow(base, -power);
  const maxIn = base;
  const raw = Math.pow(base, power * (x - 1));
  // Remap(minIn, maxIn, 0, maxIn, raw)
  return ((raw - minIn) / (maxIn - minIn)) * maxIn;
}

/**
 * Hidden 가림막 진행률 계산: hiddenPercent = ease(Options.Hidden)
 * (p: 0=상단, 1=판정선)
 */
export function computeHiddenPercent(hiddenOption) {
  const h = Math.max(0, Math.min(1, Number(hiddenOption) || 0));
  if (h <= 0) return 0;
  return Math.max(0, Math.min(1, siriusEase(h)));
}

/**
 * u (1=상단, 0=판정선) 를 화면 세로 진행률 p (0=상단, 1=판정선) 로 변환
 * - '3vp': 실측 3대 소실점 모델 (p = 1 - s(u, m=3.8))
 * - 'sirius': 명세서 지수 곡선 (p = siriusEase(1 - u))
 */
export function computeScreenProgressFromU(u, model = '3vp', coeff = CONFIG.m) {
  if (model === 'sirius') {
    const x = 1 - u;
    if (x < -0.1) return null;
    // x > 1.0 (판정선 통과 후)은 판정선 기울기대로 선형 연장
    if (x <= 1.0) {
      return siriusEase(x);
    }
    const p1 = siriusEase(1.0);
    const slope = (siriusEase(1.0) - siriusEase(0.98)) / 0.02;
    return p1 + slope * (x - 1.0);
  }
  const s = computePerspectiveProgress(u, coeff);
  if (s === null) return null;
  return 1 - s;
}

/**
 * 노트 진행률 s에서 대응하는 3D 바닥 깊이 d 역변환:
 * d = s / (1 + k * (1 - s))
 */
export function invertFloorDepth(s, k = CONFIG.k) {
  return s / (1 + k * (1 - s));
}

/**
 * 특정 u에서 유메스테(m=3.8)와 바닥 등속(k=6.0)의 화면 Y(%) 차이 계산
 */
export function computeTrajectoryDeltaRatio(u, m = CONFIG.m, k = CONFIG.k) {
  const sNote = computePerspectiveProgress(u, m);
  const tFloor = computePerspectiveProgress(u, k);
  const yNoteRatio = CONFIG.judgeCenterRatio * (1 - sNote);
  const yFloorRatio = CONFIG.judgeCenterRatio * (1 - tFloor);
  return {
    u,
    sNote,
    tFloor,
    yNoteRatio,
    yFloorRatio,
    deltaRatio: yNoteRatio - yFloorRatio,
    deltaPercent: (yNoteRatio - yFloorRatio) * 100,
  };
}

/**
 * 변속(HiSpeed) 타임라인 구축 (명세서 Section 7.3)
 * events: [{ time: number, scale: number }] (오름차순 정렬)
 */
export function buildTimeScaleTimeline(events = []) {
  const sorted = [...events]
    .filter((ev) => Number.isFinite(ev.time) && Number.isFinite(ev.scale))
    .sort((a, b) => a.time - b.time);

  // 시작 시점 기본 배속 1.0 (0초 이전 변속이 없으면 추가)
  const segments = [];
  let currTime = 0;
  let currScaled = 0;
  let currScale = 1.0;

  if (sorted.length > 0 && sorted[0].time <= 0) {
    currTime = sorted[0].time;
    currScaled = sorted[0].time;
    currScale = sorted[0].scale;
  }

  segments.push({ time: currTime, scaled: currScaled, scale: currScale });

  for (const ev of sorted) {
    const prev = segments[segments.length - 1];
    if (ev.time <= prev.time) {
      prev.scale = ev.scale;
      continue;
    }
    const nextScaled = prev.scaled + (ev.time - prev.time) * prev.scale;
    segments.push({ time: ev.time, scaled: nextScaled, scale: ev.scale });
  }

  return segments;
}

/**
 * 실제 시간(times.now) -> 변속 적분 시간(times.scaled) 변환
 */
export function timeToScaledTime(time, segments) {
  if (!segments || segments.length === 0) return time;
  if (time <= segments[0].time) {
    return segments[0].scaled + (time - segments[0].time) * segments[0].scale;
  }
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segments[mid].time <= time) lo = mid;
    else hi = mid - 1;
  }
  const seg = segments[lo];
  return seg.scaled + (time - seg.time) * seg.scale;
}

/**
 * 좌우 반전(Mirror) 변환 (명세서 Section 4.2, 1-based lane)
 * lane = 14 - lane - laneLength
 */
export function applyMirror(leftLane1Based, laneLength, scratchLength = 0) {
  const mirroredLeft = 14 - leftLane1Based - laneLength;
  return {
    leftLane: mirroredLeft,
    enLane: mirroredLeft + laneLength - 1,
    scratchLength: scratchLength === 0 ? 0 : -scratchLength,
  };
}

/**
 * 바닥 레인 경계 i (0..12)의 특정 Y 행에서의 X 좌표
 */
export function getFloorLaneX(laneIndex, y, metrics) {
  const r = (y - metrics.yVpFloor) / (metrics.yJudge - metrics.yVpFloor);
  const laneOffset = laneIndex - CONFIG.lanes / 2;
  return metrics.cx + laneOffset * metrics.wLane * r;
}

export function createNoteGeometryBuffer() {
  return {
    baseQuad: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    bodyQuad: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    pivotLine: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    center: { x: 0, y: 0 },
    u: 0,
    p: 0,
    s: 0,
    d: 0,
    r: 0,
    h: 0,
    yFar: 0,
    yNear: 0,
    yPivot: 0,
    liftFactor: 0,
    params: null,
  };
}

/**
 * 단일 노트의 바탕판(baseQuad), 본체(bodyQuad), 보조 디버그 기하 계산 (사전 할당 버퍼 재사용)
 */
export function computeNoteGeometryInto(
  {
    lane,
    width,
    u,
    thickness,
    metrics,
    coeff = CONFIG.m,
    projectionModel = '3vp',
    enableLift = true,
    liftLanes = CONFIG.liftLanes,
    hiddenPercent = 0,
    horizontalGapLanes = 0,
  },
  out
) {
  if (u > 1.0 || u < CONFIG.uMinRender) return null;

  const p = computeScreenProgressFromU(u, projectionModel, coeff);
  if (p === null) return null;

  // Hidden 가림막 클램핑 (명세서 Section 4.2)
  if (hiddenPercent > 0 && p < hiddenPercent) {
    return null;
  }

  const s = 1 - p;
  const { cx, yJudge, yVpFloor, yVpUp, wLane } = metrics;
  const y = yJudge * p;
  const r = (y - yVpFloor) / (yJudge - yVpFloor);
  if (r <= 0.01) return null;

  const params = getThicknessParams(thickness);
  const { H0, e, tilt, P } = params;

  const h = H0 * Math.pow(r, e) * wLane;
  const yFar = y - h * 0.5;
  const yNear = y + h * 0.5;
  const yPivot = y - P * h;

  const rPivot = (yPivot - yVpFloor) / (yJudge - yVpFloor);
  if (rPivot <= 0.005) return null;

  const safeGap = Math.max(0, Math.min(width * 0.25, Number(horizontalGapLanes) || 0));
  const laneL = lane + safeGap - CONFIG.lanes / 2;
  const laneR = lane + width - safeGap - CONFIG.lanes / 2;
  const xPivotL = cx + laneL * wLane * rPivot;
  const xPivotR = cx + laneR * wLane * rPivot;

  const invPivotSpan = 1 / (yPivot - yVpFloor);
  const kappaFar = (yFar - yVpFloor) * invPivotSpan;
  const kappaNear = (yNear - yVpFloor) * invPivotSpan;
  const multFar = 1 + tilt * (kappaFar - 1);
  const multNear = 1 + tilt * (kappaNear - 1);

  const bq = out.baseQuad;
  bq[0].x = cx + (xPivotL - cx) * multFar;
  bq[0].y = yFar;
  bq[1].x = cx + (xPivotR - cx) * multFar;
  bq[1].y = yFar;
  bq[2].x = cx + (xPivotR - cx) * multNear;
  bq[2].y = yNear;
  bq[3].x = cx + (xPivotL - cx) * multNear;
  bq[3].y = yNear;

  const effectiveLift = enableLift ? liftLanes : 0;
  const liftFactor = (effectiveLift * wLane * r) / (yVpUp - yJudge);
  const clampedLift = Math.min(0.45, Math.max(-0.45, liftFactor));
  const invLift = 1 / (1 - clampedLift);

  const bodyQ = out.bodyQuad;
  for (let i = 0; i < 4; i++) {
    bodyQ[i].x = cx + (bq[i].x - cx) * invLift;
    bodyQ[i].y = yVpUp + (bq[i].y - yVpUp) * invLift;
  }

  out.pivotLine[0].x = xPivotL;
  out.pivotLine[0].y = yPivot;
  out.pivotLine[1].x = xPivotR;
  out.pivotLine[1].y = yPivot;
  out.center.x = (xPivotL + xPivotR) * 0.5;
  out.center.y = y;
  out.u = u;
  out.p = p;
  out.s = s;
  out.d = invertFloorDepth(s);
  out.r = r;
  out.h = h;
  out.yFar = yFar;
  out.yNear = yNear;
  out.yPivot = yPivot;
  out.liftFactor = clampedLift;
  out.params = params;
  return out;
}

/**
 * 단일 노트의 바탕판(baseQuad), 본체(bodyQuad), 보조 디버그 기하 계산
 * lane: 0-based (0..11), width: 레인 폭(1..12)
 */
export function computeNoteGeometry(opts) {
  return computeNoteGeometryInto(opts, createNoteGeometryBuffer());
}

/**
 * 터치 시 빛기둥(光の柱) 사다리꼴 4개 꼭짓점 계산
 * ③ 소실점 V = (cx, yVpUp)에서 판정선 좌·우 점 A, B를 통과해 위쪽 yTop까지 연장
 */
export function computeLightPillarQuad(laneStart, laneEnd, metrics, yTop = 0) {
  const { cx, yJudge, yVpUp } = metrics;
  const xL = getFloorLaneX(laneStart, yJudge, metrics);
  const xR = getFloorLaneX(laneEnd, yJudge, metrics);

  const t = (yTop - yVpUp) / (yJudge - yVpUp);
  const xTopL = cx + (xL - cx) * t;
  const xTopR = cx + (xR - cx) * t;

  return [
    { x: xTopL, y: yTop },
    { x: xTopR, y: yTop },
    { x: xR, y: yJudge },
    { x: xL, y: yJudge },
  ];
}

/**
 * 화면 좌표 (sx, sy)에서 연속 레인 위치(0..12 실수) 역산
 * 판정선 Y 행을 기준으로 X좌표를 매핑하면 모바일 엄지/검지 입력이 Y 위치에 흔들리지 않고 안정적임
 */
export function stageXToLaneFloat(sx, metrics) {
  return (sx - metrics.cx) / metrics.wLane + CONFIG.lanes / 2;
}

/**
 * 1-based 레인 구간에 대한 2단계 히트박스 계산 (명세서 Section 5.1)
 * 반환값은 0..12 연속 레인 좌표계 [minLane, maxLane]
 */
export function getNoteLaneHitboxes(lane0Based, width, maxSize = SIRIUS_CONSTANTS.maxSize) {
  const L = lane0Based;
  const R = lane0Based + width;
  // 명세서: hitbox = [L - width/2, R + width/2], fullHitbox = [L - width*(maxSize+1)/2, R + width*(maxSize+1)/2]
  // 단, 1레인 단위 여유가 과도하게 번지지 않도록 레인 단위(1.0) 기준과 명세서 식을 정확히 제공
  const unitW = 1.0;
  const exactPad = unitW * 0.5;
  const fullPad = unitW * ((maxSize + 1) / 2);
  return {
    center: (L + R) * 0.5,
    hitbox: [L - exactPad, R + exactPad],
    fullHitbox: [L - fullPad, R + fullPad],
  };
}

export function resolveIsPortraitOrientation({
  touchOnly = false,
  width = 0,
  height = 0,
  screenType = '',
  legacyOrientation = null,
  mediaLandscape = null,
} = {}) {
  const st = String(screenType || '');
  const leg = Number(legacyOrientation);
  const hasLeg = legacyOrientation !== null && legacyOrientation !== undefined && Number.isFinite(leg);

  if (width > 0 && height > 0) {
    if (width > height) {
      return false;
    }
    if (height > width) {
      if (touchOnly && (st.startsWith('landscape') || (hasLeg && Math.abs(leg) === 90)) && height <= width * 1.25) {
        return false;
      }
      return true;
    }
  }

  if (mediaLandscape === true || st.startsWith('landscape') || (hasLeg && Math.abs(leg) === 90)) {
    return false;
  }
  if (st.startsWith('portrait') || (hasLeg && leg === 0)) {
    return true;
  }
  return false;
}
