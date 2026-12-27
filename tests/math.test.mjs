import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, THICKNESS_ANCHORS } from '../src/config.js';
import {
  computeLightPillarQuad,
  computeNoteGeometry,
  computePerspectiveProgress,
  computeTrajectoryDeltaRatio,
  getFloorLaneX,
  getStageMetrics,
  getThicknessParams,
  getVisibleDuration,
  invertFloorDepth,
} from '../src/math.js';

const W = 1280;
const H = 720;
const metrics = getStageMetrics(W, H);

test('노출 지속 시간 공식 T = 7.4 / speed (속도 2.5 -> 2.96초)', () => {
  assert.ok(Math.abs(getVisibleDuration(2.5) - 2.96) < 1e-9);
  assert.ok(Math.abs(getVisibleDuration(7.4) - 1.0) < 1e-9);
});

test('소실점 비율과 원근 계수 k ≈ 6.0, m ≈ 3.8 정합성', () => {
  const kFromVp = (CONFIG.judgeCenterRatio - CONFIG.vpFloorRatio) / (0 - CONFIG.vpFloorRatio) - 1;
  const mFromVp = (CONFIG.judgeCenterRatio - CONFIG.vpNoteRatio) / (0 - CONFIG.vpNoteRatio) - 1;
  assert.ok(Math.abs(kFromVp - CONFIG.k) < 0.02, `kFromVp=${kFromVp}`);
  assert.ok(Math.abs(mFromVp - CONFIG.m) < 0.02, `mFromVp=${mFromVp}`);
});

test('바닥 등속(k=6.0) 대비 유메스테(m=3.8) 궤적 차이: u=0.5 약 3.4~3.6%, u=0.25 약 6.0~6.4%', () => {
  const d50 = computeTrajectoryDeltaRatio(0.5);
  const d25 = computeTrajectoryDeltaRatio(0.25);

  assert.ok(d50.deltaPercent >= 3.3 && d50.deltaPercent <= 3.7, `u=0.5 delta=${d50.deltaPercent}%`);
  assert.ok(d25.deltaPercent >= 6.0 && d25.deltaPercent <= 6.4, `u=0.25 delta=${d25.deltaPercent}%`);

  // 역변환 검증: 바닥 등속 t(d)에 대해 invertFloorDepth(t(d)) === d
  const dOrig = 0.42;
  const tVal = computePerspectiveProgress(dOrig, CONFIG.k);
  const dBack = invertFloorDepth(tVal, CONFIG.k);
  assert.ok(Math.abs(dBack - dOrig) < 1e-9);
});

test('두께(1~10) 실측 앵커 및 구간 선형 보간', () => {
  assert.deepEqual(getThicknessParams(1), THICKNESS_ANCHORS[1]);
  assert.deepEqual(getThicknessParams(5), THICKNESS_ANCHORS[5]);
  assert.deepEqual(getThicknessParams(10), THICKNESS_ANCHORS[10]);

  const t3 = getThicknessParams(3);
  assert.ok(Math.abs(t3.H0 - (0.423 + 0.485) / 2) < 1e-9);
  assert.ok(Math.abs(t3.tilt - (1.26 + 0.78) / 2) < 1e-9);

  const t75 = getThicknessParams(7.5);
  assert.ok(Math.abs(t75.tilt - (0.78 + 0.50) / 2) < 1e-9);
});

test('두께 1(Tilt=1.26)과 두께 10(Tilt=0.50)의 옆변 기울기 및 회전축(P) 검증', () => {
  const g1 = computeNoteGeometry({ lane: 0, width: 2, u: 0.0, thickness: 1, metrics });
  const g10 = computeNoteGeometry({ lane: 0, width: 2, u: 0.0, thickness: 10, metrics });

  // 두께 1은 P=-0.50이므로 축의 행이 앞쪽 하단 변(yNear)과 일치
  assert.ok(Math.abs(g1.yPivot - g1.yNear) < 1e-9);

  // 좌측 바깥 레인(lane 0)에서 상단 좌측 꼭짓점 X와 바닥 레인선 X 비교
  const floorAtFar1 = getFloorLaneX(0, g1.yFar, metrics);
  const floorAtFar10 = getFloorLaneX(0, g10.yFar, metrics);

  // Tilt=1.26(>1): 바닥선보다 안쪽(cx 방향, 즉 X가 더 큼)으로 좁혀짐
  assert.ok(g1.baseQuad[0].x > floorAtFar1, '두께 1은 바닥선보다 안쪽으로 기울어야 함');
  // Tilt=0.50(<1): 바닥선보다 바깥쪽(수직에 가깝게, 즉 X가 더 작음)으로 완만함
  assert.ok(g10.baseQuad[0].x < floorAtFar10, '두께 10은 바닥선보다 덜 수렴해야 함');
});

test('본체 부양(0.095 레인) 높이 및 바깥쪽 레인 외곽 어긋남 검증', () => {
  const outer = computeNoteGeometry({
    lane: 0,
    width: 1,
    u: 0.0,
    thickness: 5,
    metrics,
    enableLift: true,
  });
  const center = computeNoteGeometry({
    lane: 5,
    width: 2,
    u: 0.0,
    thickness: 5,
    metrics,
    enableLift: true,
  });

  // 판정선(yJudge) 근처에서 부양 수직 변위가 약 0.095 * wLane
  const expectedLiftPx = CONFIG.liftLanes * metrics.wLane;
  const centerDy = center.baseQuad[0].y - center.bodyQuad[0].y;
  assert.ok(Math.abs(centerDy - expectedLiftPx) < 1.5, `centerDy=${centerDy}, expected=${expectedLiftPx}`);

  // 바깥 레인(lane 0)은 본체가 바탕판보다 바깥(왼쪽, X 감소) 및 위쪽(Y 감소)으로 어긋남
  const outerDx = outer.bodyQuad[0].x - outer.baseQuad[0].x;
  assert.ok(outerDx < -0.5, `outerDx=${outerDx} should be negative (outward left)`);

  // 중앙 대칭 노트(lane 5..7)는 좌우 중심이 cx에 유지됨
  const centerBaseMidX = (center.baseQuad[0].x + center.baseQuad[1].x) * 0.5;
  const centerBodyMidX = (center.bodyQuad[0].x + center.bodyQuad[1].x) * 0.5;
  assert.ok(Math.abs(centerBodyMidX - centerBaseMidX) < 1e-6);
});

test('③ 바로 위 소실점 기반 빛기둥은 위로 갈수록 바깥으로 벌어짐', () => {
  const leftPillar = computeLightPillarQuad(0, 1, metrics, 0);
  const rightPillar = computeLightPillarQuad(11, 12, metrics, 0);

  // 왼쪽 0번 레인: 상단 좌측 X가 판정선 좌측 X보다 더 왼쪽(작음)으로 벌어짐
  assert.ok(leftPillar[0].x < leftPillar[3].x);
  // 오른쪽 11번 레인: 상단 우측 X가 판정선 우측 X보다 더 오른쪽(큼)으로 벌어짐
  assert.ok(rightPillar[1].x > rightPillar[2].x);
});
