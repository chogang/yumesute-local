/**
 * 내장 플레이 곡 카탈로그 (Sirius CSV 포맷: music_config.txt + [1~5].txt)
 * 및 이전 데모 3-VP 실측 검증 패턴(PATTERNS)
 */

import { NOTE_TYPE } from './config.js';

/**
 * 비트 단위 채보 정의를 정확한 Sirius 7열 CSV 문자열로 직렬화하는 헬퍼
 * 열: startTime,endTime,type,leftLane(1..12),laneLength(1..12),gimmickType,scratchLength
 */
function buildCsvFromBeats(bpm, events) {
  const beatSec = 60 / bpm;
  const lines = [];
  for (const ev of events) {
    const st = (ev.beat * beatSec).toFixed(4);
    let en = '-1.0';
    if (ev.type === NOTE_TYPE.HI_SPEED) {
      en = Number(ev.scale ?? 1.0).toFixed(3);
    } else if (typeof ev.endBeat === 'number') {
      en = (ev.endBeat * beatSec).toFixed(4);
    }
    const lane = ev.lane ?? 1;
    const width = ev.width ?? 2;
    const gimmick = ev.gimmick ?? 0;
    const scratch = ev.scratch ?? 0;
    lines.push(`${st},${en},${ev.type},${lane},${width},${gimmick},${scratch}`);
  }
  return lines.join('\n');
}

/**
 * 홀드 노트 묶음(HoldStart + Hold + 선택적 HoldEighth/Sound) 생성 헬퍼
 */
function holdGroup({
  startBeat,
  endBeat,
  lane,
  width,
  variant = 'normal', // normal | critical | scratch | nontail
  scratch = 0,
  addTicks = true,
}) {
  const out = [];
  let startType = NOTE_TYPE.HOLD_START;
  let bodyType = NOTE_TYPE.HOLD;

  if (variant === 'critical') {
    startType = NOTE_TYPE.CRITICAL_HOLD_START;
    bodyType = NOTE_TYPE.CRITICAL_HOLD;
  } else if (variant === 'scratch') {
    startType = NOTE_TYPE.SCRATCH_HOLD_START;
    bodyType = NOTE_TYPE.SCRATCH_HOLD;
  } else if (variant === 'scratchCritical') {
    startType = NOTE_TYPE.SCRATCH_CRITICAL_HOLD_START;
    bodyType = NOTE_TYPE.SCRATCH_CRITICAL_HOLD;
  } else if (variant === 'nontail') {
    startType = NOTE_TYPE.HOLD_START;
    bodyType = NOTE_TYPE.NONTAIL_HOLD;
  }

  out.push({ beat: startBeat, type: startType, lane, width });
  out.push({ beat: startBeat, endBeat, type: bodyType, lane, width, scratch });

  if (addTicks) {
    for (let b = startBeat + 1; b < endBeat - 0.25; b += 1) {
      out.push({
        beat: b,
        type: variant.startsWith('scratch') ? NOTE_TYPE.SCRATCH_SOUND : NOTE_TYPE.HOLD_EIGHTH,
        lane,
        width,
      });
    }
  }
  return out;
}

// ============================================================================
// Song 1: Stellarium Overture (136 BPM, 36초)
// ============================================================================
function createOvertureExtra() {
  const ev = [];
  // 0~16박: 2분할 인트로 (Split2: 1~6 / 7~12)
  ev.push({ beat: 0, endBeat: 16, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 12, scratch: 1 });
  ev.push({ beat: 4, type: NOTE_TYPE.NORMAL, lane: 2, width: 3 });
  ev.push({ beat: 6, type: NOTE_TYPE.NORMAL, lane: 8, width: 3 });
  ev.push({ beat: 8, type: NOTE_TYPE.CRITICAL, lane: 2, width: 3 });
  ev.push({ beat: 8, type: NOTE_TYPE.CRITICAL, lane: 8, width: 3 }); // SyncLine!
  ev.push({ beat: 10, type: NOTE_TYPE.NORMAL, lane: 4, width: 2 });
  ev.push({ beat: 11, type: NOTE_TYPE.NORMAL, lane: 7, width: 2 });
  ev.push({ beat: 12, type: NOTE_TYPE.FLICK, lane: 1, width: 3, scratch: -2 });
  ev.push({ beat: 12, type: NOTE_TYPE.FLICK, lane: 10, width: 3, scratch: 2 });
  ev.push({ beat: 14, type: NOTE_TYPE.NORMAL, lane: 3, width: 2 });
  ev.push({ beat: 15, type: NOTE_TYPE.NORMAL, lane: 8, width: 2 });

  // 16~32박: 4분할 (Split4) + 홀드 & 사운드 틱
  ev.push({ beat: 16, endBeat: 32, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 14, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 16, endBeat: 20, lane: 1, width: 3, variant: 'normal' }));
  ev.push({ beat: 18, type: NOTE_TYPE.NORMAL, lane: 7, width: 3 });
  ev.push({ beat: 19, type: NOTE_TYPE.CRITICAL, lane: 10, width: 3 });
  ev.push(...holdGroup({ startBeat: 20, endBeat: 24, lane: 10, width: 3, variant: 'critical' }));
  ev.push({ beat: 22, type: NOTE_TYPE.NORMAL, lane: 4, width: 3 });
  ev.push({ beat: 23, type: NOTE_TYPE.BLUE_TAP, lane: 1, width: 3 });

  // 대칭 계단 + 동시치기
  ev.push({ beat: 24, type: NOTE_TYPE.NORMAL, lane: 1, width: 3 });
  ev.push({ beat: 25, type: NOTE_TYPE.NORMAL, lane: 4, width: 3 });
  ev.push({ beat: 26, type: NOTE_TYPE.NORMAL, lane: 7, width: 3 });
  ev.push({ beat: 27, type: NOTE_TYPE.NORMAL, lane: 10, width: 3 });
  ev.push({ beat: 28, type: NOTE_TYPE.CRITICAL, lane: 1, width: 3 });
  ev.push({ beat: 28, type: NOTE_TYPE.CRITICAL, lane: 10, width: 3 });
  ev.push({ beat: 29.5, type: NOTE_TYPE.NORMAL, lane: 4, width: 2 });
  ev.push({ beat: 30, type: NOTE_TYPE.NORMAL, lane: 7, width: 2 });
  ev.push({ beat: 31, type: NOTE_TYPE.FLICK, lane: 5, width: 4, scratch: 2 });

  // 32~48박: 3분할 (Split3) 클라이맥스
  ev.push({ beat: 32, endBeat: 48, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 13, scratch: 3 });
  ev.push(...holdGroup({ startBeat: 32, endBeat: 36, lane: 5, width: 4, variant: 'scratch', scratch: 4 }));
  ev.push({ beat: 34, type: NOTE_TYPE.NORMAL, lane: 1, width: 3 });
  ev.push({ beat: 34, type: NOTE_TYPE.NORMAL, lane: 10, width: 3 });

  const climax = [
    [37, 1, 3, NOTE_TYPE.NORMAL],
    [38, 9, 4, NOTE_TYPE.NORMAL],
    [39, 5, 4, NOTE_TYPE.CRITICAL],
    [40, 1, 4, NOTE_TYPE.NORMAL],
    [40, 9, 4, NOTE_TYPE.NORMAL],
    [41, 5, 4, NOTE_TYPE.BLUE_TAP],
    [42, 1, 3, NOTE_TYPE.NORMAL],
    [42.5, 5, 3, NOTE_TYPE.NORMAL],
    [43, 9, 4, NOTE_TYPE.CRITICAL],
    [44, 1, 4, NOTE_TYPE.FLICK, -2],
    [44, 9, 4, NOTE_TYPE.FLICK, 2],
  ];
  for (const [beat, lane, width, type, scratch = 0] of climax) {
    ev.push({ beat, lane, width, type, scratch });
  }

  // 46~64박: 6분할 피날레
  ev.push({ beat: 48, endBeat: 64, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 16, scratch: 4 });
  for (let i = 0; i < 6; i++) {
    ev.push({ beat: 48 + i * 0.5, type: NOTE_TYPE.NORMAL, lane: 1 + i * 2, width: 2 });
  }
  ev.push({ beat: 52, type: NOTE_TYPE.CRITICAL, lane: 1, width: 4 });
  ev.push({ beat: 52, type: NOTE_TYPE.CRITICAL, lane: 9, width: 4 });
  ev.push(...holdGroup({ startBeat: 54, endBeat: 58, lane: 3, width: 2, variant: 'normal' }));
  ev.push(...holdGroup({ startBeat: 54, endBeat: 58, lane: 9, width: 2, variant: 'normal' }));
  ev.push({ beat: 59, type: NOTE_TYPE.NORMAL, lane: 1, width: 2 });
  ev.push({ beat: 59.5, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });
  ev.push({ beat: 60, type: NOTE_TYPE.NORMAL, lane: 11, width: 2 });
  ev.push({ beat: 61, type: NOTE_TYPE.FLICK, lane: 1, width: 4, scratch: -3 });
  ev.push({ beat: 61, type: NOTE_TYPE.FLICK, lane: 9, width: 4, scratch: 3 });
  ev.push({ beat: 63, type: NOTE_TYPE.CRITICAL, lane: 3, width: 8 });
  return buildCsvFromBeats(136, ev);
}

function createOvertureNormal() {
  const ev = [];
  ev.push({ beat: 0, endBeat: 32, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 12, scratch: 0 });
  const taps = [
    [4, 2, 4], [6, 7, 4], [8, 2, 4], [10, 7, 4],
    [12, 4, 5], [14, 2, 4], [15, 7, 4],
    [16, 1, 4], [18, 9, 4], [20, 4, 5], [22, 1, 4],
    [24, 9, 4], [26, 2, 4], [28, 7, 4], [30, 4, 5],
  ];
  for (const [beat, lane, width] of taps) {
    ev.push({ beat, lane, width, type: beat % 8 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL });
  }
  ev.push({ beat: 32, endBeat: 64, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 13, scratch: 1 });
  ev.push(...holdGroup({ startBeat: 32, endBeat: 36, lane: 1, width: 4, variant: 'normal' }));
  ev.push(...holdGroup({ startBeat: 38, endBeat: 42, lane: 9, width: 4, variant: 'critical' }));
  ev.push({ beat: 44, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });
  ev.push({ beat: 46, type: NOTE_TYPE.NORMAL, lane: 1, width: 4 });
  ev.push({ beat: 48, type: NOTE_TYPE.CRITICAL, lane: 1, width: 4 });
  ev.push({ beat: 48, type: NOTE_TYPE.CRITICAL, lane: 9, width: 4 });
  ev.push({ beat: 51, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });
  ev.push({ beat: 53, type: NOTE_TYPE.FLICK, lane: 5, width: 4, scratch: 0 });
  ev.push(...holdGroup({ startBeat: 56, endBeat: 60, lane: 5, width: 4, variant: 'nontail' }));
  ev.push({ beat: 62, type: NOTE_TYPE.CRITICAL, lane: 3, width: 8 });
  return buildCsvFromBeats(136, ev);
}

function createOvertureStella() {
  const ev = [];
  ev.push({ beat: 0, endBeat: 16, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 14, scratch: 1 });
  for (let i = 0; i < 8; i++) {
    ev.push({
      beat: 4 + i * 0.5,
      type: i % 4 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL,
      lane: i % 2 === 0 ? 1 + (i % 4) * 2 : 10 - (i % 4) * 2,
      width: 2,
    });
  }
  ev.push({ beat: 8, type: NOTE_TYPE.CRITICAL, lane: 1, width: 3 });
  ev.push({ beat: 8, type: NOTE_TYPE.CRITICAL, lane: 10, width: 3 });
  ev.push({ beat: 9, type: NOTE_TYPE.BLUE_TAP, lane: 4, width: 2 });
  ev.push({ beat: 9.5, type: NOTE_TYPE.BLUE_TAP, lane: 7, width: 2 });
  ev.push({ beat: 10, type: NOTE_TYPE.FLICK, lane: 1, width: 3, scratch: -2 });
  ev.push({ beat: 10, type: NOTE_TYPE.FLICK, lane: 10, width: 3, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 12, endBeat: 15, lane: 4, width: 2, variant: 'normal' }));
  ev.push({ beat: 13, type: NOTE_TYPE.NORMAL, lane: 9, width: 2 });
  ev.push({ beat: 14, type: NOTE_TYPE.NORMAL, lane: 11, width: 2 });
  ev.push({ beat: 15, type: NOTE_TYPE.FLICK, lane: 9, width: 3, scratch: 2 });

  // 16~36박: 5분할(Split5) + 스크래치 홀드 + 트릴
  ev.push({ beat: 16, endBeat: 36, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 15, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 16, endBeat: 20, lane: 1, width: 3, variant: 'scratchCritical', scratch: 3 }));
  ev.push({ beat: 17, type: NOTE_TYPE.NORMAL, lane: 8, width: 2 });
  ev.push({ beat: 18, type: NOTE_TYPE.NORMAL, lane: 10, width: 3 });
  ev.push({ beat: 19, type: NOTE_TYPE.NORMAL, lane: 6, width: 2 });

  for (let i = 0; i < 12; i++) {
    const b = 21 + i * 0.5;
    const lane = i % 2 === 0 ? 4 : 8;
    ev.push({ beat: b, type: i % 4 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane, width: 2 });
  }
  ev.push({ beat: 27, type: NOTE_TYPE.FLICK, lane: 1, width: 3, scratch: -2 });
  ev.push({ beat: 27, type: NOTE_TYPE.FLICK, lane: 10, width: 3, scratch: 2 });

  ev.push(...holdGroup({ startBeat: 28, endBeat: 32, lane: 10, width: 3, variant: 'critical' }));
  ev.push({ beat: 29, type: NOTE_TYPE.SOUND_PURPLE, lane: 1, width: 3 });
  ev.push({ beat: 30, type: NOTE_TYPE.SOUND_PURPLE, lane: 4, width: 2 });
  ev.push({ beat: 31, type: NOTE_TYPE.SOUND_PURPLE, lane: 6, width: 2 });
  ev.push({ beat: 32, type: NOTE_TYPE.CRITICAL, lane: 1, width: 3 });
  ev.push({ beat: 33, type: NOTE_TYPE.NORMAL, lane: 4, width: 2 });
  ev.push({ beat: 33.5, type: NOTE_TYPE.NORMAL, lane: 6, width: 2 });
  ev.push({ beat: 34, type: NOTE_TYPE.NORMAL, lane: 8, width: 2 });
  ev.push({ beat: 34.5, type: NOTE_TYPE.NORMAL, lane: 10, width: 3 });

  // 36~64박: 6분할(Split6) 연타 & 와이드
  ev.push({ beat: 36, endBeat: 64, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 16, scratch: 5 });
  const lanes6 = [1, 3, 5, 7, 9, 11, 9, 7, 5, 3, 1, 3];
  lanes6.forEach((ln, idx) => {
    ev.push({ beat: 36 + idx * 0.5, type: idx % 3 === 0 ? NOTE_TYPE.BLUE_TAP : NOTE_TYPE.NORMAL, lane: ln, width: 2 });
  });
  ev.push({ beat: 43, type: NOTE_TYPE.CRITICAL, lane: 1, width: 4 });
  ev.push({ beat: 43, type: NOTE_TYPE.CRITICAL, lane: 9, width: 4 });
  ev.push(...holdGroup({ startBeat: 44, endBeat: 48, lane: 1, width: 2, variant: 'normal' }));
  ev.push(...holdGroup({ startBeat: 44, endBeat: 48, lane: 11, width: 2, variant: 'normal' }));
  ev.push({ beat: 45, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });
  ev.push({ beat: 46, type: NOTE_TYPE.CRITICAL, lane: 3, width: 2 });
  ev.push({ beat: 46, type: NOTE_TYPE.CRITICAL, lane: 9, width: 2 });
  ev.push({ beat: 47, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });

  // 피날레 16비트 느낌 8분 동시 러시
  for (let i = 0; i < 16; i++) {
    const b = 50 + i * 0.5;
    const l1 = 1 + ((i * 2) % 6);
    const l2 = 11 - ((i * 2) % 6);
    ev.push({ beat: b, type: i % 4 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane: l1, width: 2 });
    if (i % 2 === 0) {
      ev.push({ beat: b, type: NOTE_TYPE.NORMAL, lane: l2, width: 2 });
    }
  }
  ev.push({ beat: 59, type: NOTE_TYPE.FLICK, lane: 1, width: 4, scratch: -3 });
  ev.push({ beat: 59, type: NOTE_TYPE.FLICK, lane: 9, width: 4, scratch: 3 });
  ev.push(...holdGroup({ startBeat: 60, endBeat: 63, lane: 3, width: 8, variant: 'scratchCritical', scratch: 4 }));
  return buildCsvFromBeats(136, ev);
}

// ============================================================================
// Song 2: Prism Acceleration (150 BPM, 35초 — HiSpeed + Split1~6 + All Gimmicks)
// ============================================================================
function createPrismStella() {
  const ev = [];
  // 기본 배속 1.0 -> 20박 감속(0.55x) -> 28박 고속(1.35x) -> 44박 정상(1.0x)
  ev.push({ beat: 0, type: NOTE_TYPE.HI_SPEED, scale: 1.0 });
  ev.push({ beat: 20, type: NOTE_TYPE.HI_SPEED, scale: 0.55 });
  ev.push({ beat: 28, type: NOTE_TYPE.HI_SPEED, scale: 1.35 });
  ev.push({ beat: 44, type: NOTE_TYPE.HI_SPEED, scale: 1.0 });

  // 0~20박: 3분할
  ev.push({ beat: 0, endBeat: 20, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 13, scratch: 0 });
  for (let i = 0; i < 8; i++) {
    ev.push({
      beat: 4 + i,
      type: i % 2 === 0 ? NOTE_TYPE.NORMAL : NOTE_TYPE.BLUE_TAP,
      lane: i % 3 === 0 ? 1 : i % 3 === 1 ? 5 : 9,
      width: 4,
    });
  }
  ev.push({ beat: 12, type: NOTE_TYPE.CRITICAL, lane: 1, width: 4 });
  ev.push({ beat: 12, type: NOTE_TYPE.CRITICAL, lane: 9, width: 4 });
  ev.push({ beat: 13, type: NOTE_TYPE.FLICK, lane: 5, width: 4, gimmick: 'OneDirection', scratch: 3 });
  ev.push(...holdGroup({ startBeat: 14, endBeat: 18, lane: 1, width: 4, variant: 'nontail' }));
  ev.push({ beat: 15, type: NOTE_TYPE.NORMAL, lane: 9, width: 4 });
  ev.push({ beat: 16, type: NOTE_TYPE.NORMAL, lane: 5, width: 4 });
  ev.push({ beat: 17, type: NOTE_TYPE.CRITICAL, lane: 9, width: 4 });

  // 20~28박: 감속 구간 + 2분할
  ev.push({ beat: 20, endBeat: 28, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 12, scratch: 1 });
  ev.push({ beat: 20, type: NOTE_TYPE.CRITICAL, lane: 1, width: 6 });
  ev.push({ beat: 22, type: NOTE_TYPE.CRITICAL, lane: 7, width: 6 });
  ev.push({ beat: 24, type: NOTE_TYPE.FLICK, lane: 1, width: 5, scratch: -3 });
  ev.push({ beat: 24, type: NOTE_TYPE.FLICK, lane: 8, width: 5, scratch: 3 });
  ev.push({ beat: 26, type: NOTE_TYPE.NORMAL, lane: 4, width: 6 });

  // 28~44박: 고속 구간 + 5분할
  ev.push({ beat: 28, endBeat: 44, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 15, scratch: 3 });
  const seq5 = [1, 4, 6, 8, 10, 8, 6, 4];
  seq5.forEach((ln, idx) => {
    const w = ln === 1 || ln === 10 ? 3 : 2;
    ev.push({ beat: 28 + idx * 0.75, type: idx % 2 === 0 ? NOTE_TYPE.NORMAL : NOTE_TYPE.CRITICAL, lane: ln, width: w });
  });
  ev.push(...holdGroup({ startBeat: 35, endBeat: 40, lane: 4, width: 2, variant: 'scratch', scratch: -2 }));
  ev.push(...holdGroup({ startBeat: 35, endBeat: 40, lane: 8, width: 2, variant: 'scratch', scratch: 2 }));
  ev.push({ beat: 41, type: NOTE_TYPE.NORMAL, lane: 1, width: 3 });
  ev.push({ beat: 42, type: NOTE_TYPE.NORMAL, lane: 10, width: 3 });
  ev.push({ beat: 43, type: NOTE_TYPE.CRITICAL, lane: 5, width: 4 });

  // 44~64박: 정상 복귀 + 4분할 피날레
  ev.push({ beat: 44, endBeat: 64, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 14, scratch: 4 });
  for (let i = 0; i < 12; i++) {
    const b = 45 + i * 0.5;
    const ln = 1 + (i % 4) * 3;
    ev.push({ beat: b, type: i % 4 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane: ln, width: 3 });
  }
  ev.push({ beat: 52, type: NOTE_TYPE.FLICK, lane: 1, width: 3, scratch: -2 });
  ev.push({ beat: 52, type: NOTE_TYPE.FLICK, lane: 10, width: 3, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 54, endBeat: 59, lane: 1, width: 3, variant: 'critical' }));
  ev.push(...holdGroup({ startBeat: 54, endBeat: 59, lane: 10, width: 3, variant: 'critical' }));
  ev.push({ beat: 56, type: NOTE_TYPE.SOUND, lane: 4, width: 3 });
  ev.push({ beat: 57, type: NOTE_TYPE.SOUND, lane: 7, width: 3 });
  ev.push({ beat: 60, type: NOTE_TYPE.FLICK, lane: 4, width: 6, scratch: 4 });
  ev.push({ beat: 62, type: NOTE_TYPE.CRITICAL, lane: 1, width: 12 });
  return buildCsvFromBeats(150, ev);
}

function createPrismOlivier() {
  const ev = [];
  ev.push({ beat: 0, type: NOTE_TYPE.HI_SPEED, scale: 1.0 });
  ev.push({ beat: 24, type: NOTE_TYPE.HI_SPEED, scale: 1.45 });
  ev.push({ beat: 40, type: NOTE_TYPE.HI_SPEED, scale: 0.75 });
  ev.push({ beat: 48, type: NOTE_TYPE.HI_SPEED, scale: 1.15 });

  ev.push({ beat: 0, endBeat: 24, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 16, scratch: 5 });
  for (let i = 0; i < 24; i++) {
    const b = 4 + i * 0.5;
    const lane = 1 + ((i * 2) % 12);
    ev.push({ beat: b, type: i % 6 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane, width: 2 });
    if (i % 4 === 0) {
      const opp = 11 - ((i * 2) % 10);
      ev.push({ beat: b, type: NOTE_TYPE.BLUE_TAP, lane: opp, width: 2 });
    }
  }
  ev.push({ beat: 17, type: NOTE_TYPE.FLICK, lane: 1, width: 2, scratch: -2 });
  ev.push({ beat: 17, type: NOTE_TYPE.FLICK, lane: 11, width: 2, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 18, endBeat: 22, lane: 3, width: 2, variant: 'scratchCritical', scratch: 2 }));
  ev.push(...holdGroup({ startBeat: 18, endBeat: 22, lane: 9, width: 2, variant: 'scratchCritical', scratch: -2 }));

  ev.push({ beat: 24, endBeat: 48, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 14, scratch: 2 });
  for (let i = 0; i < 24; i++) {
    const b = 24 + i * 0.5;
    const lA = i % 2 === 0 ? 1 : 4;
    const lB = i % 2 === 0 ? 10 : 7;
    ev.push({ beat: b, type: i % 4 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane: lA, width: 2 });
    if (i % 3 !== 2) {
      ev.push({ beat: b, type: NOTE_TYPE.NORMAL, lane: lB, width: 2 });
    }
  }
  ev.push({ beat: 37, type: NOTE_TYPE.FLICK, lane: 4, width: 2, scratch: -2 });
  ev.push({ beat: 37, type: NOTE_TYPE.FLICK, lane: 7, width: 2, scratch: 2 });
  ev.push(...holdGroup({ startBeat: 40, endBeat: 46, lane: 1, width: 3, variant: 'normal' }));
  ev.push(...holdGroup({ startBeat: 40, endBeat: 46, lane: 10, width: 3, variant: 'normal' }));
  ev.push({ beat: 42, type: NOTE_TYPE.SOUND_PURPLE, lane: 5, width: 4 });
  ev.push({ beat: 44, type: NOTE_TYPE.SOUND_PURPLE, lane: 5, width: 4 });

  ev.push({ beat: 48, endBeat: 64, type: NOTE_TYPE.NONE, lane: 1, width: 12, gimmick: 16, scratch: 1 });
  for (let i = 0; i < 16; i++) {
    const b = 48 + i * 0.5;
    ev.push({ beat: b, type: i % 2 === 0 ? NOTE_TYPE.CRITICAL : NOTE_TYPE.NORMAL, lane: 1 + (i % 6) * 2, width: 2 });
  }
  ev.push({ beat: 57, type: NOTE_TYPE.FLICK, lane: 1, width: 4, scratch: -3 });
  ev.push({ beat: 57, type: NOTE_TYPE.FLICK, lane: 9, width: 4, scratch: 3 });
  ev.push({ beat: 59, type: NOTE_TYPE.CRITICAL, lane: 1, width: 12 });
  ev.push({ beat: 61, type: NOTE_TYPE.FLICK, lane: 1, width: 12, scratch: 4 });
  return buildCsvFromBeats(150, ev);
}

export const BUILTIN_SONGS = [
  {
    id: 'stellarium-overture',
    title: 'Stellarium Overture',
    artist: 'Sirius Stage Synth · 136 BPM',
    bpm: 136,
    style: 'overture',
    durationSec: 32,
    accent: '#ff4294',
    musicConfigCsv: 'CueSheetName,CueName,DelaySeconds,CueSheetDirectory\nMusic,1,1.600,Game',
    difficulties: [
      { id: 1, name: 'NORMAL', level: 8, color: '#38bdf8', csv: createOvertureNormal() },
      { id: 3, name: 'EXTRA', level: 18, color: '#f472b6', csv: createOvertureExtra() },
      { id: 4, name: 'STELLA', level: 26, color: '#a855f7', csv: createOvertureStella() },
    ],
  },
  {
    id: 'prism-acceleration',
    title: 'Prism Acceleration',
    artist: 'HiSpeed & Split Gimmick · 150 BPM',
    bpm: 150,
    style: 'prism',
    durationSec: 30,
    accent: '#a855f7',
    musicConfigCsv: 'CueSheetName,CueName,DelaySeconds,CueSheetDirectory\nMusic,2,1.500,Game',
    difficulties: [
      { id: 4, name: 'STELLA', level: 28, color: '#a855f7', csv: createPrismStella() },
      { id: 5, name: 'OLIVIER', level: 'I', rawLevel: 90, color: '#111827', csv: createPrismOlivier() },
    ],
  },
];

/**
 * 이전 데모 검증용 정지 스냅샷 패턴 (u = 0.75, 0.50, 0.25, 0.00)
 */
export const LAB_SNAPSHOT_NOTES = [
  { id: 'snap-75-l', u: 0.75, lane: 0, width: 2, palette: 'tap', label: 'u=0.75' },
  { id: 'snap-75-c', u: 0.75, lane: 5, width: 2, palette: 'tap' },
  { id: 'snap-75-r', u: 0.75, lane: 10, width: 2, palette: 'tap' },

  { id: 'snap-50-l', u: 0.50, lane: 0, width: 2, palette: 'tap', label: 'u=0.50' },
  { id: 'snap-50-c', u: 0.50, lane: 5, width: 2, palette: 'tap' },
  { id: 'snap-50-r', u: 0.50, lane: 10, width: 2, palette: 'tap' },

  { id: 'snap-25-l', u: 0.25, lane: 0, width: 2, palette: 'tap', label: 'u=0.25' },
  { id: 'snap-25-c', u: 0.25, lane: 5, width: 2, palette: 'tap' },
  { id: 'snap-25-r', u: 0.25, lane: 10, width: 2, palette: 'tap' },

  { id: 'snap-00-l', u: 0.0, lane: 0, width: 2, palette: 'critical', label: 'u=0.00' },
  { id: 'snap-00-c', u: 0.0, lane: 5, width: 2, palette: 'tap' },
  { id: 'snap-00-r', u: 0.0, lane: 10, width: 2, palette: 'critical' },
];
