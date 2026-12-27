/**
 * Layer 4: Multi-touch Input & ClaimManager (명세서 Section 5)
 * - 2단계 히트박스: hitbox(정확 영역) vs fullHitbox(확장 영역, maxSize=2)
 * - 3단계 소유권 우선순위:
 *   1) 시간 우선 (origin.time < claim.time)
 *   2) 정확 히트박스 우선 (exact > full)
 *   3) 중심 거리 우선 (|touch.x - center_x| 최소)
 * - 홀드 유지 검사(findHoldTouch) 및 플릭/스크래치 이동 감지(findScratchMotion)
 */

import { JUDGMENT_WINDOWS, SIRIUS_CONSTANTS } from './config.js';
import { getNoteLaneHitboxes } from './math.js';

export function clampLaneIndex(laneFloat) {
  if (!Number.isFinite(laneFloat)) return -1;
  return Math.max(0, Math.min(SIRIUS_CONSTANTS.lanes - 1, Math.floor(laneFloat)));
}

/**
 * 실시간 멀티터치 포인터 추적기
 */
export class PointerTracker {
  constructor() {
    /** @type {Map<string|number, object>} */
    this.pointers = new Map();
    this._pointerList = [];
    this._activeLanes = new Set();
  }

  down(id, laneFloat, stageX, stageY, timeSec) {
    this.pointers.set(id, {
      id,
      laneFloat,
      startLaneFloat: laneFloat,
      prevLaneFloat: laneFloat,
      x: stageX,
      y: stageY,
      startY: stageY,
      prevY: stageY,
      startTime: timeSec,
      time: timeSec,
      started: true,
      ended: false,
      active: true,
      dxLane: 0,
      dy: 0,
      totalDxLane: 0,
      maxAbsDxLane: 0,
      claimedByNoteId: null,
    });
  }

  move(id, laneFloat, stageX, stageY, timeSec) {
    const p = this.pointers.get(id);
    if (!p) {
      this.down(id, laneFloat, stageX, stageY, timeSec);
      return;
    }
    const delta = laneFloat - p.laneFloat;
    const dy = stageY - p.y;
    p.prevLaneFloat = p.laneFloat;
    p.prevY = p.y;
    p.laneFloat = laneFloat;
    p.x = stageX;
    p.y = stageY;
    p.time = timeSec;
    p.dxLane += delta;
    p.dy += dy;
    p.totalDxLane = laneFloat - p.startLaneFloat;
    p.maxAbsDxLane = Math.max(p.maxAbsDxLane, Math.abs(p.totalDxLane));
  }

  up(id, timeSec) {
    const p = this.pointers.get(id);
    if (!p) return;
    p.active = false;
    p.ended = true;
    p.time = timeSec;
  }

  clearPointerStarted(id) {
    const p = this.pointers.get(id);
    if (p) p.started = false;
  }

  /**
   * 프레임 종료 후 started/ended 일회성 플래그 정리
   */
  endFrame() {
    for (const [id, p] of this.pointers.entries()) {
      p.started = false;
      p.dxLane = 0;
      p.dy = 0;
      if (p.ended && !p.active) {
        this.pointers.delete(id);
      }
    }
  }

  clear() {
    this.pointers.clear();
    this._pointerList.length = 0;
    this._activeLanes.clear();
  }

  getAll() {
    this._pointerList.length = 0;
    for (const p of this.pointers.values()) {
      this._pointerList.push(p);
    }
    return this._pointerList;
  }

  getActiveLanes() {
    this._activeLanes.clear();
    for (const p of this.pointers.values()) {
      if (!p.active) continue;
      const idx = clampLaneIndex(p.laneFloat);
      if (idx >= 0) {
        this._activeLanes.add(idx);
      }
    }
    return this._activeLanes;
  }
}

/**
 * 명세서 Section 5.2 기반 ClaimManager
 * 한 프레임에서 새로 시작된 터치(started===true)들을 판정 가능 구간 내 후보 노트들에
 * 중복 없이 최적 배정한다.
 */
export class ClaimManager {
  constructor(maxSize = SIRIUS_CONSTANTS.maxSize) {
    this.maxSize = maxSize;
    this._freshTouches = [];
    this._eligible = [];
    this._queue = [];
    this._noteClaims = new Map();
    this._touchOwners = new Map();
    this._emptyClaims = new Map();
  }

  /**
   * 후보 노트 목록과 포인터 목록에 대해 소유권(Claim) 매칭 수행
   * @param {Array<object>} candidateNotes - 판정 대기 중이고 입력 윈도우 내의 노트들
   * @param {Array<object>} pointers - 현재 프레임의 포인터 배열
   * @param {number} nowSec - 판정 오프셋이 적용된 현재 판정 시각
   * @param {number} judgeOffsetSec - 판정 타이밍 보정(초)
   * @returns {Map<string, object>} noteId -> { pointer, touchTime, isExact, distance }
   */
  resolveClaims(candidateNotes, pointers, nowSec, judgeOffsetSec = 0) {
    const freshTouches = this._freshTouches;
    freshTouches.length = 0;
    for (let i = 0; i < pointers.length; i++) {
      const p = pointers[i];
      if (p.started && !p.claimedByNoteId) freshTouches.push(p);
    }
    if (freshTouches.length === 0 || candidateNotes.length === 0) {
      return this._emptyClaims;
    }

    // 입력 허용 범위(±bad = ±0.125s) 내의 후보만 필터링 후 시간 오름차순 정렬
    const maxWindow = JUDGMENT_WINDOWS.bad;
    const eligible = this._eligible;
    eligible.length = 0;
    for (let i = 0; i < candidateNotes.length; i++) {
      const n = candidateNotes[i];
      if (Math.abs(nowSec - n.time) <= maxWindow) eligible.push(n);
    }
    if (eligible.length === 0) return this._emptyClaims;
    eligible.sort((a, b) => a.time - b.time);

    const noteClaims = this._noteClaims;
    noteClaims.clear();
    const touchOwners = this._touchOwners;
    touchOwners.clear();

    const comparePriority = (cand, existing) => {
      if (Math.abs(cand.note.time - existing.note.time) > 1e-6) {
        return cand.note.time < existing.note.time;
      }
      if (cand.isExact !== existing.isExact) {
        return cand.isExact;
      }
      return cand.distance < existing.distance;
    };

    const findBestTouchForNote = (note) => {
      const boxes = getNoteLaneHitboxes(note.lane, note.width, this.maxSize);
      let best = null;

      for (let i = 0; i < freshTouches.length; i++) {
        const touch = freshTouches[i];
        const pos = touch.laneFloat;
        const inFull = pos >= boxes.fullHitbox[0] && pos <= boxes.fullHitbox[1];
        if (!inFull) continue;

        const isExact = pos >= boxes.hitbox[0] && pos <= boxes.hitbox[1];
        const distance = Math.abs(pos - boxes.center);
        const candidate = { note, touch, isExact, distance };

        const existingOwner = touchOwners.get(touch.id);
        if (existingOwner && !comparePriority(candidate, existingOwner)) {
          continue;
        }

        if (!best) {
          best = candidate;
        } else {
          if (candidate.isExact !== best.isExact) {
            if (candidate.isExact) best = candidate;
          } else if (candidate.distance < best.distance) {
            best = candidate;
          }
        }
      }
      return best;
    };

    const queue = this._queue;
    queue.length = 0;
    for (let i = 0; i < eligible.length; i++) queue.push(eligible[i]);
    let qHead = 0;
    let guard = 0;
    const maxIter = eligible.length * freshTouches.length + 16;

    while (qHead < queue.length && guard < maxIter) {
      guard += 1;
      const note = queue[qHead++];
      if (noteClaims.has(note.id)) continue;

      const best = findBestTouchForNote(note);
      if (!best) continue;

      const prevOwner = touchOwners.get(best.touch.id);
      if (prevOwner) {
        noteClaims.delete(prevOwner.note.id);
        queue.push(prevOwner.note);
      }

      touchOwners.set(best.touch.id, best);
      noteClaims.set(note.id, {
        pointer: best.touch,
        touchTime: best.touch.startTime + judgeOffsetSec,
        isExact: best.isExact,
        distance: best.distance,
      });
    }

    for (const claim of noteClaims.values()) {
      claim.pointer.claimedByNoteId = true;
    }

    return noteClaims;
  }
}

/**
 * 홀드 유지 / Sound / HoldEighth용 활성 포인터 탐색 (명세서 Section 6.2)
 */
export function findHoldTouch(lane0Based, width, pointers, maxSize = SIRIUS_CONSTANTS.maxSize) {
  const boxes = getNoteLaneHitboxes(lane0Based, width, maxSize);
  let best = null;
  let bestDist = Infinity;

  for (const p of pointers) {
    if (!p.active) continue;
    if (p.laneFloat >= boxes.fullHitbox[0] && p.laneFloat <= boxes.fullHitbox[1]) {
      const dist = Math.abs(p.laneFloat - boxes.center);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
  }
  return best;
}

const LANE_PX_EQUIV = 85;

/**
 * 플릭/스크래치 모션 감지 (현재 터치 원점 기준 상대 이동량 추적 — 과거 누적 totalDxLane 오판 방지)
 * @param {number} laneStart0
 * @param {number} laneEnd0
 * @param {number} scratchLength - >0 우측, <0 좌측, 0 무방향
 * @param {Array<object>} pointers
 * @param {number} minSwipeLanes
 * @param {boolean} oneDirection
 * @param {Map<string|number, {lane:number, y:number}|number>|null} originMap - 포인터별 기준 위치 맵
 * @param {string|number|null} requiredPointerId - 단일 플릭의 경우 선행 탭한 포인터 ID로 제한
 */
export function findScratchMotion(
  laneStart0,
  laneEnd0,
  scratchLength,
  pointers,
  minSwipeLanes = 0.22,
  oneDirection = false,
  originMap = null,
  requiredPointerId = null
) {
  const width = Math.max(1, laneEnd0 - laneStart0);
  const boxes = getNoteLaneHitboxes(laneStart0, width, SIRIUS_CONSTANTS.maxSize);
  let touchedInZone = false;

  for (const p of pointers) {
    if (!p.active && !p.ended) continue;
    if (requiredPointerId !== null && p.id !== requiredPointerId) continue;

    const inZone =
      requiredPointerId !== null ||
      (p.laneFloat >= boxes.fullHitbox[0] && p.laneFloat <= boxes.fullHitbox[1]) ||
      (p.startLaneFloat >= boxes.fullHitbox[0] && p.startLaneFloat <= boxes.fullHitbox[1]);
    if (!inZone) continue;

    touchedInZone = true;

    let origin = null;
    if (originMap) {
      let raw = originMap.get(p.id);
      if (raw === undefined) {
        raw = { lane: p.laneFloat, y: p.y ?? 0 };
        originMap.set(p.id, raw);
      } else if (typeof raw === 'number') {
        raw = { lane: raw, y: p.y ?? 0 };
        originMap.set(p.id, raw);
      }
      origin = raw;
    }

    if (scratchLength !== 0) {
      const expectedDir = scratchLength > 0 ? 1 : -1;
      if (origin && (p.laneFloat - origin.lane) * expectedDir < 0) {
        origin.lane = p.laneFloat;
      }
      const fromOriginLane = origin ? p.laneFloat - origin.lane : p.dxLane;
      const relLaneDelta =
        Math.abs(fromOriginLane) >= Math.abs(p.dxLane) ? fromOriginLane : p.dxLane;
      if (relLaneDelta * expectedDir >= minSwipeLanes) {
        return { swiped: true, touched: true, pointer: p, dir: expectedDir };
      }
      continue;
    }

    const fromOriginLane = origin ? p.laneFloat - origin.lane : p.dxLane;
    const relLaneDelta =
      Math.abs(fromOriginLane) >= Math.abs(p.dxLane) ? fromOriginLane : p.dxLane;
    const frameDy = (p.dy ?? 0) / LANE_PX_EQUIV;
    const fromOriginY = origin ? ((p.y ?? 0) - origin.y) / LANE_PX_EQUIV : frameDy;
    const relYDelta = Math.abs(fromOriginY) >= Math.abs(frameDy) ? fromOriginY : frameDy;
    const moveDist = Math.hypot(relLaneDelta, relYDelta);

    if (moveDist >= minSwipeLanes) {
      const motionDir =
        Math.abs(relLaneDelta) >= Math.abs(relYDelta) * 0.5
          ? relLaneDelta > 0
            ? 1
            : relLaneDelta < 0
              ? -1
              : 0
          : 0;
      return { swiped: true, touched: true, pointer: p, dir: motionDir };
    }
  }

  return { swiped: false, touched: touchedInZone, pointer: null, dir: 0 };
}
