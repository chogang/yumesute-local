/**
 * Layer 2: Chart Parser & Compiler (명세서 Section 3 & 7)
 * - music_config.txt (4열 CSV, DelaySeconds 오프셋)
 * - [1~5].txt (헤더 없는 7열 CSV)
 * - 정렬, 배속(Speed), 좌우반전(Mirror), 분할선(SplitLine) & 분할랜덤(SplitRandom),
 *   변속(HiSpeed), 동시치기선(SyncLine), 101% 정확도 총량(totalAccuracy) 컴파일
 */

import { DEFAULT_OPTIONS, GIMMICK_TYPE, NOTE_TYPE, SPLIT_LAYOUTS } from './config.js';
import { applyMirror, buildTimeScaleTimeline, timeToScaledTime } from './math.js';

/**
 * music_config.txt 파싱 (명세서 Section 3.1)
 */
export function parseMusicConfig(csvText) {
  if (!csvText || typeof csvText !== 'string') {
    return { cueSheetName: '', cueName: '', delaySeconds: 0, cueSheetDirectory: '' };
  }
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { cueSheetName: '', cueName: '', delaySeconds: 0, cueSheetDirectory: '' };
  }

  const cols = lines[1].split(',').map((s) => s.trim());
  const delay = Number(cols[2]);
  return {
    cueSheetName: cols[0] || '',
    cueName: cols[1] || '',
    delaySeconds: Number.isFinite(delay) ? delay : 0,
    cueSheetDirectory: cols[3] || '',
  };
}

/**
 * gimmickType 문자열/숫자 정규화 (명세서 Section 3.3)
 * - JumpScratch -> 1, OneDirection -> 2
 * - Split1~6 (11~16), FullSplit1~6 (31~36), LightSplit1~6 (51~56), IgnoreSplit1~6 (71~76) -> splitCount (1~6)
 */
export function parseGimmickField(raw) {
  const str = String(raw ?? '0').trim();
  if (str === 'JumpScratch') return { code: GIMMICK_TYPE.JUMP_SCRATCH, splitCount: 0, splitVariant: null };
  if (str === 'OneDirection') return { code: GIMMICK_TYPE.ONE_DIRECTION, splitCount: 0, splitVariant: null };

  const num = Number(str);
  if (!Number.isFinite(num) || num === 0) {
    return { code: 0, splitCount: 0, splitVariant: null };
  }

  // 분할선 코드 정규화 (11~16, 31~36, 51~56, 71~76)
  const ranges = [
    { min: 11, max: 16, variant: 'standard' },
    { min: 31, max: 36, variant: 'full' },
    { min: 51, max: 56, variant: 'light' },
    { min: 71, max: 76, variant: 'ignore' },
  ];
  for (const r of ranges) {
    if (num >= r.min && num <= r.max) {
      return {
        code: num,
        splitCount: num - r.min + 1,
        splitVariant: r.variant,
      };
    }
  }

  return { code: num, splitCount: 0, splitVariant: null };
}

/**
 * [1~5].txt 채보 CSV 파싱 (명세서 Section 3.2)
 * 열: startTime, endTime, type, leftLane(1..12), laneLength(1..12), gimmickType, scratchLength
 */
export function parseChartCsv(csvText, chartOffset = 0) {
  const rows = [];
  if (!csvText || typeof csvText !== 'string') return rows;

  const lines = csvText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    const cols = line.split(',').map((s) => s.trim());
    if (cols.length < 7) continue;

    const rawStart = Number(cols[0]);
    const rawEnd = Number(cols[1]);
    const type = parseInt(cols[2], 10);
    const leftLane = parseInt(cols[3], 10);
    const laneLength = parseInt(cols[4], 10);
    const gimmick = parseGimmickField(cols[5]);
    const scratchLength = parseInt(cols[6], 10) || 0;

    if (!Number.isFinite(rawStart) || !Number.isFinite(type)) continue;

    const isHiSpeed = type === NOTE_TYPE.HI_SPEED;
    const startTime = rawStart + chartOffset;
    const endTime = !isHiSpeed && rawEnd > 0 ? rawEnd + chartOffset : -1.0;

    rows.push({
      rowIndex: i,
      startTime,
      endTime,
      hiSpeedScale: isHiSpeed
        ? (Number.isFinite(rawEnd) && rawEnd >= 0 ? rawEnd : 1.0)
        : undefined,
      type,
      leftLane: Number.isFinite(leftLane) ? leftLane : 1,
      laneLength: Number.isFinite(laneLength) ? laneLength : 1,
      gimmickCode: gimmick.code,
      splitCount: gimmick.splitCount,
      splitVariant: gimmick.splitVariant,
      scratchLength,
    });
  }

  // 명세서 Section 3.2: (startTime 오름차순, 동일 시각이면 type 오름차순)
  rows.sort((a, b) => {
    if (Math.abs(a.startTime - b.startTime) > 1e-6) return a.startTime - b.startTime;
    return a.type - b.type;
  });

  return rows;
}

/**
 * 결정적 시드 기반 PRNG (SplitRandom 테스트 가능 및 재현성 확보)
 */
function createSeededRandom(seed) {
  let s = (seed >>> 0) || 123456789;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * SplitRandom용 1~6분할 구간 순서 셔플 생성 (명세서 Section 7.2)
 */
export function createSplitRandomOrders(seed = Date.now()) {
  const rand = createSeededRandom(seed);
  const orders = {};
  for (let split = 1; split <= 6; split++) {
    const arr = Array.from({ length: split }, (_, idx) => idx);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    orders[split] = arr;
  }
  return orders;
}

/**
 * 분할 구간 내 노트 레인 치환 (SplitRandom)
 */
function remapLaneBySplit(leftLane1Based, laneLength, splitCount, order) {
  const segments = SPLIT_LAYOUTS[splitCount];
  if (!segments || !order) return leftLane1Based;

  // 노트가 속한 분할 구간 탐색
  const segIdx = segments.findIndex(([segL, segLen]) => {
    const segR = segL + segLen - 1;
    return leftLane1Based >= segL && leftLane1Based + laneLength - 1 <= segR;
  });
  if (segIdx < 0) return leftLane1Based;

  const [srcL, srcLen] = segments[segIdx];
  const targetIdx = order[segIdx];
  const [dstL, dstLen] = segments[targetIdx];
  const localOffset = leftLane1Based - srcL;
  const maxOffset = Math.max(0, dstLen - laneLength);
  return Math.max(1, Math.min(13 - laneLength, dstL + Math.min(localOffset, maxOffset)));
}

const HOLD_BODY_TYPES = new Set([
  NOTE_TYPE.HOLD,
  NOTE_TYPE.CRITICAL_HOLD,
  NOTE_TYPE.SCRATCH_HOLD,
  NOTE_TYPE.SCRATCH_CRITICAL_HOLD,
  NOTE_TYPE.NONTAIL_HOLD,
  NOTE_TYPE.NONTAIL_CRITICAL_HOLD,
  NOTE_TYPE.NONTAIL_SCRATCH_HOLD,
  NOTE_TYPE.NONTAIL_SCRATCH_CRITICAL_HOLD,
]);

const HOLD_START_TYPES = new Set([
  NOTE_TYPE.HOLD_START,
  NOTE_TYPE.CRITICAL_HOLD_START,
  NOTE_TYPE.SCRATCH_HOLD_START,
  NOTE_TYPE.SCRATCH_CRITICAL_HOLD_START,
]);

const SOUND_TYPES = new Set([
  NOTE_TYPE.SOUND,
  NOTE_TYPE.SCRATCH_SOUND,
  NOTE_TYPE.SOUND_PURPLE,
]);

const FLAT_SYNC_TYPES = new Set([
  NOTE_TYPE.NORMAL,
  NOTE_TYPE.CRITICAL,
  NOTE_TYPE.BLUE_TAP,
  NOTE_TYPE.FLICK,
  NOTE_TYPE.HOLD_START,
  NOTE_TYPE.CRITICAL_HOLD_START,
  NOTE_TYPE.SCRATCH_HOLD_START,
  NOTE_TYPE.SCRATCH_CRITICAL_HOLD_START,
]);

export function classifyNoteCategory(type) {
  if (HOLD_BODY_TYPES.has(type)) {
    const isNontail = type >= 1100;
    const isScratch =
      type === NOTE_TYPE.SCRATCH_HOLD ||
      type === NOTE_TYPE.SCRATCH_CRITICAL_HOLD ||
      type === NOTE_TYPE.NONTAIL_SCRATCH_HOLD ||
      type === NOTE_TYPE.NONTAIL_SCRATCH_CRITICAL_HOLD;
    const isCritical =
      type === NOTE_TYPE.CRITICAL_HOLD ||
      type === NOTE_TYPE.SCRATCH_CRITICAL_HOLD ||
      type === NOTE_TYPE.NONTAIL_CRITICAL_HOLD ||
      type === NOTE_TYPE.NONTAIL_SCRATCH_CRITICAL_HOLD;
    return {
      category: 'hold',
      isNontail,
      isScratch,
      isCritical,
      palette: isScratch
        ? isCritical
          ? 'scratchCriticalHold'
          : 'scratchHold'
        : isCritical
        ? 'criticalHold'
        : 'hold',
    };
  }
  if (HOLD_START_TYPES.has(type)) {
    const isScratch =
      type === NOTE_TYPE.SCRATCH_HOLD_START || type === NOTE_TYPE.SCRATCH_CRITICAL_HOLD_START;
    const isCritical =
      type === NOTE_TYPE.CRITICAL_HOLD_START || type === NOTE_TYPE.SCRATCH_CRITICAL_HOLD_START;
    return {
      category: 'flat',
      isHoldStart: true,
      isScratch,
      isCritical,
      palette: isScratch
        ? isCritical
          ? 'scratchCriticalHold'
          : 'scratchHold'
        : isCritical
        ? 'criticalHold'
        : 'hold',
    };
  }
  if (type === NOTE_TYPE.FLICK) {
    return { category: 'flick', palette: 'flick' };
  }
  if (type === NOTE_TYPE.SOUND_PURPLE) {
    // 001stl.htm 9마디 & levelData.cpp L279: 보라 홀드 내 플릭/스크래치 체크포인트
    return {
      category: 'soundPurple',
      isScratch: true,
      palette: 'soundPurple',
    };
  }
  if (SOUND_TYPES.has(type)) {
    const isScratch = type === NOTE_TYPE.SCRATCH_SOUND;
    return {
      category: 'sound',
      isScratch,
      palette: isScratch ? 'soundPurple' : 'sound',
    };
  }
  if (type === NOTE_TYPE.HOLD_EIGHTH) {
    return { category: 'holdEighth', palette: 'hold' };
  }
  if (type === NOTE_TYPE.CRITICAL) {
    return { category: 'flat', isCritical: true, palette: 'critical' };
  }
  if (type === NOTE_TYPE.BLUE_TAP) {
    return { category: 'flat', isBlue: true, palette: 'blue' };
  }
  return { category: 'flat', palette: 'tap' };
}

/**
 * 파싱된 채보 행을 실행 가능한 엔진 타임라인으로 컴파일
 */
export function compileChart(rawRows, userOptions = {}, seed = 20261127) {
  const options = { ...DEFAULT_OPTIONS, ...userOptions };
  const speedScale = Math.max(0.5, Math.min(2.0, Number(options.Speed) || 1.0));
  const useMirror = Boolean(options.Mirror);
  const useSplitRandom = Boolean(options.SplitRandom);
  const useSyncLine = Boolean(options.SyncLine) && !useSplitRandom;

  const splitOrders = useSplitRandom ? createSplitRandomOrders(seed) : null;

  // 1. HiSpeed (-1) 및 SplitLine (splitCount > 0) 먼저 수집
  const hiSpeedEvents = [];
  const splitLines = [];

  for (const row of rawRows) {
    const beat = row.startTime / speedScale;
    const endBeat = row.endTime > 0 ? row.endTime / speedScale : beat + 2.0;

    if (row.type === NOTE_TYPE.HI_SPEED) {
      // CSV에서 배속 값은 leftLane 또는 scratchLength가 아닌 endTime 또는 gimmickCode에 들어오는 케이스 방어:
      // Sirius 포맷에서는 HiSpeed 행의 endTime(또는 scratchLength/100)을 배속으로 표기하는 관례 지원
      const scaleVal =
        Number.isFinite(row.endTime) && row.endTime >= 0
          ? row.endTime - (row.startTime - row.startTime) // raw speed stored in endTime if offset=0
          : 1.0;
      // 주의: parseChartCsv에서 endTime > 0이면 chartOffset이 더해지므로, HiSpeed 전용으로 raw값 재해석 방지 위해
      // compileChart 호출 전/후 보정: 만약 row.hiSpeedScale이 명시되면 우선 사용
      const finalScale = Number.isFinite(row.hiSpeedScale)
        ? row.hiSpeedScale
        : Math.max(0.05, Math.min(8.0, Number(row.gimmickCode) > 0 ? row.gimmickCode / 100 : scaleVal));
      hiSpeedEvents.push({ time: beat, scale: finalScale });
      continue;
    }

    if (row.splitCount >= 1 && row.splitCount <= 6) {
      const dur = endBeat - beat;
      splitLines.push({
        id: `split-${splitLines.length}`,
        startTime: beat,
        endTime: dur > 0.05 ? endBeat : beat,
        isPointSplit: dur <= 0.05,
        splitCount: row.splitCount,
        variant: row.splitVariant,
        colorId: Math.abs(row.scratchLength) || 0,
        segments: SPLIT_LAYOUTS[row.splitCount],
      });
    }
  }

  // 포인트 분할선(startTime == endTime, 예: 001stl 18~20마디)은 다음 분할선 시작 전까지 자연스럽게 유지
  splitLines.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < splitLines.length; i++) {
    const sp = splitLines[i];
    if (sp.isPointSplit) {
      const next = splitLines[i + 1];
      const gap = next ? next.startTime - sp.startTime : 2.0;
      sp.endTime = sp.startTime + Math.max(0.5, Math.min(2.2, gap));
    }
  }

  // 시간축 변속(TimeScale) 세그먼트 생성
  const timeScales = buildTimeScaleTimeline(hiSpeedEvents);

  // 2. 노트 엔티티 컴파일 (levelData.cpp 기준 HoldEighth/Sound 중복 제거 포함)
  const notes = [];
  let maxTime = 0;
  const lastSoundTimeBySpan = new Map(); // key: `${leftLane}:${enLane}` -> raw startTime

  for (const row of rawRows) {
    if (row.type === NOTE_TYPE.HI_SPEED || row.type === NOTE_TYPE.NONE) continue;

    // 실제 게임 채보(levelData.cpp L292): 동일 시각·동일 레인의 Sound(30/31/40)가 있으면 HoldEighth(900) 스킵
    const spanKey = `${row.leftLane}:${row.leftLane + row.laneLength - 1}`;
    if (
      row.type === NOTE_TYPE.SOUND ||
      row.type === NOTE_TYPE.SCRATCH_SOUND ||
      row.type === NOTE_TYPE.SOUND_PURPLE
    ) {
      lastSoundTimeBySpan.set(spanKey, row.startTime);
    } else if (row.type === NOTE_TYPE.HOLD_EIGHTH) {
      const prevSound = lastSoundTimeBySpan.get(spanKey);
      if (prevSound !== undefined && Math.abs(prevSound - row.startTime) < 1e-4) {
        continue;
      }
    }

    const stTime = row.startTime / speedScale;
    const enTime = row.endTime > 0 ? row.endTime / speedScale : -1;

    let leftLane = Math.max(1, Math.min(12, row.leftLane));
    const laneLength = Math.max(1, Math.min(13 - leftLane, row.laneLength));
    let scratchLength = row.scratchLength;

    // SplitRandom 적용: 해당 시각에 활성화된 분할 구간이 있으면 그 분할 규칙으로 레인 치환
    if (useSplitRandom && splitOrders) {
      const activeSplit = splitLines.find(
        (sp) => stTime >= sp.startTime - 1e-4 && stTime <= sp.endTime + 1e-4
      );
      if (activeSplit) {
        leftLane = remapLaneBySplit(
          leftLane,
          laneLength,
          activeSplit.splitCount,
          splitOrders[activeSplit.splitCount]
        );
      }
    }

    // Mirror 적용 (명세서 Section 4.2)
    if (useMirror) {
      const mirrored = applyMirror(leftLane, laneLength, scratchLength);
      leftLane = mirrored.leftLane;
      scratchLength = mirrored.scratchLength;
    }

    const enLane = leftLane + laneLength - 1;
    const meta = classifyNoteCategory(row.type);

    const isHoldBody = meta.category === 'hold';
    const judgeTime = isHoldBody && enTime > 0 ? enTime : stTime;
    const stScaled = timeToScaledTime(stTime, timeScales);
    const judgeScaled = timeToScaledTime(judgeTime, timeScales);

    // ScratchHoldEnd 유효 스크래치 레인 범위 (명세서 Section 6.2, 1-based -> 0-based)
    let scratchLaneRange = null;
    if (meta.isScratch && isHoldBody) {
      if (scratchLength >= 0) {
        const sLen = Math.max(1, scratchLength || laneLength);
        scratchLaneRange = [leftLane - 1, Math.min(12, leftLane - 1 + sLen)];
      } else {
        const start1 = Math.max(1, enLane + scratchLength + 1);
        scratchLaneRange = [start1 - 1, enLane];
      }
    }

    // 판정 대상 여부: NontailHold 본체는 끝 판정이 없음(유지 시각 시각/효과 전용)
    const isJudged = !(isHoldBody && meta.isNontail);

    const noteObj = {
      id: `n-${notes.length}`,
      type: row.type,
      category: meta.category,
      palette: meta.palette,
      isCritical: Boolean(meta.isCritical),
      isScratch: Boolean(meta.isScratch),
      isNontail: Boolean(meta.isNontail),
      isHoldStart: Boolean(meta.isHoldStart),
      isJudged,
      // 1-based (명세서 호환) & 0-based (렌더러/기하 호환)
      leftLane,
      enLane,
      lane: leftLane - 1,
      width: laneLength,
      gimmickCode: row.gimmickCode,
      scratchLength,
      scratchLaneRange,
      // 실제 시각 (판정용) & 변속 적분 시각 (렌더링용)
      stTime,
      time: judgeTime,
      endTime: enTime > 0 ? enTime : stTime,
      stScaled,
      scaledTime: judgeScaled,
      endScaled: enTime > 0 ? timeToScaledTime(enTime, timeScales) : stScaled,
    };

    notes.push(noteObj);
    if (noteObj.endTime > maxTime) maxTime = noteObj.endTime;
    if (noteObj.time > maxTime) maxTime = noteObj.time;
  }

  // 2b. 플릭 홀드(ScratchHold) 구간 내 중계 틱(Sound 30/31 및 HoldEighth 900)은 보라색 틱으로 표시되도록 팔레트 보정
  const scratchHolds = notes.filter((n) => n.category === 'hold' && n.isScratch);
  if (scratchHolds.length > 0) {
    for (const note of notes) {
      if (note.category !== 'sound' && note.category !== 'holdEighth') continue;
      if (note.isScratch) {
        note.palette = 'soundPurple';
        continue;
      }
      const nLeft = note.lane;
      const nRight = note.lane + note.width;
      const insideScratchHold = scratchHolds.some(
        (sh) =>
          note.time >= sh.stTime - 0.02 &&
          note.time <= sh.endTime + 0.02 &&
          nLeft < sh.lane + sh.width &&
          nRight > sh.lane
      );
      if (insideScratchHold) {
        note.isScratch = true;
        note.palette = 'soundPurple';
      }
    }
  }

  // 3. 동시치기 선(SyncLine) 자동 생성 (명세서 Section 7.1 & levelData.cpp L149/L360)
  const syncLines = [];
  if (useSyncLine) {
    const groups = new Map();
    const registerSyncPoint = (tSec, tScaled, lane0, width, noteId) => {
      const bucket = Math.round(tSec * 1000);
      let g = groups.get(bucket);
      if (!g) {
        g = {
          time: tSec,
          scaledTime: tScaled,
          leftCenter: lane0 + width * 0.5,
          rightCenter: lane0 + width * 0.5,
          count: 0,
          noteIds: [],
        };
        groups.set(bucket, g);
      }
      const c = lane0 + width * 0.5;
      if (c < g.leftCenter) g.leftCenter = c;
      if (c > g.rightCenter) g.rightCenter = c;
      g.count += 1;
      g.noteIds.push(noteId);
    };

    for (const n of notes) {
      if (FLAT_SYNC_TYPES.has(n.type) || n.type === NOTE_TYPE.SOUND_PURPLE) {
        registerSyncPoint(n.stTime, n.stScaled, n.lane, n.width, n.id);
      } else if (n.category === 'hold' && !n.isNontail) {
        // 끝 판정이 있는 HoldEnd / ScratchHoldEnd도 동시치기선에 포함
        registerSyncPoint(n.endTime, n.endScaled, n.lane, n.width, n.id);
      }
    }

    for (const g of groups.values()) {
      if (g.count >= 2 && g.rightCenter - g.leftCenter > 0.25) {
        syncLines.push({
          time: g.time,
          scaledTime: g.scaledTime,
          leftCenter: g.leftCenter,
          rightCenter: g.rightCenter,
          noteIds: g.noteIds,
        });
      }
    }
    syncLines.sort((a, b) => a.time - b.time);
  }

  // 4. 101% 스케일 총 정확도 계산 (명세서 Section 6.1)
  const judgedNoteCount = notes.reduce((acc, n) => acc + (n.isJudged ? 1 : 0), 0);
  const totalAccuracy = judgedNoteCount * 1.01;

  return {
    notes,
    splitLines,
    syncLines,
    timeScales,
    judgedNoteCount,
    totalAccuracy,
    duration: maxTime + 2.0,
    options,
  };
}

/**
 * 채보 노트 밀도(평균 NPS, 36구간 히스토그램 기반 피크 NPS 및 노트 종류별 구성) 계산
 */
export function computeChartDensityStats(compiled, songDurationSec = 0, binCount = 36) {
  const safeBins = Math.max(1, Math.floor(Number(binCount) || 36));
  const songDur = Number(songDurationSec) > 0 ? Number(songDurationSec) : 0;
  const judgedNotes = (compiled?.notes || []).filter(
    (n) => n.isJudged && Number.isFinite(n.time)
  );
  const emptyBreakdown = () =>
    Array.from({ length: safeBins }, () => ({ tap: 0, crit: 0, hold: 0, flick: 0 }));

  if (judgedNotes.length === 0) {
    return {
      bins: new Array(safeBins).fill(0),
      binBreakdown: emptyBreakdown(),
      peakNps: 0,
      avgNps: 0,
      firstT: 0,
      lastT: 0,
      histStart: 0,
      histSpan: Math.max(1, songDur || 1),
    };
  }

  let firstT = Infinity;
  let lastT = -Infinity;
  for (const n of judgedNotes) {
    if (n.time < firstT) firstT = n.time;
    if (n.time > lastT) lastT = n.time;
  }

  const noteSpan = judgedNotes.length >= 2 ? Math.max(0, lastT - firstT) : 0;
  // 노트 분포 구간이 곡 전체 길이의 25% 미만(예: 1노트 특수 채보)이면 곡 길이 기준으로 계산해 과대추정 방지
  const useNoteSpan = noteSpan > 0 && (songDur <= 0 || noteSpan >= songDur * 0.25);
  const histStart = useNoteSpan ? firstT : 0;
  const histSpan = Math.max(1, useNoteSpan ? noteSpan : Math.max(songDur, lastT));

  const avgNps = judgedNotes.length / histSpan;

  const binSec = histSpan / safeBins;
  const effectiveBinSec = Math.max(1.0, binSec);
  const bins = new Array(safeBins).fill(0);
  const binBreakdown = emptyBreakdown();
  for (const n of judgedNotes) {
    const idx = Math.min(safeBins - 1, Math.max(0, Math.floor((n.time - histStart) / binSec)));
    bins[idx] += 1 / effectiveBinSec;
    if (
      n.category === 'flick' ||
      n.category === 'soundPurple' ||
      (n.category === 'hold' && n.isScratch)
    ) {
      binBreakdown[idx].flick += 1;
    } else if (
      n.category === 'hold' ||
      n.category === 'sound' ||
      n.category === 'holdEighth'
    ) {
      binBreakdown[idx].hold += 1;
    } else if (n.category === 'flat' && n.isCritical) {
      binBreakdown[idx].crit += 1;
    } else {
      binBreakdown[idx].tap += 1;
    }
  }

  const peakNps = bins.reduce((m, v) => (v > m ? v : m), 0);

  return { bins, binBreakdown, peakNps, avgNps, firstT, lastT, histStart, histSpan };
}

/**
 * 채보 패턴 태그(가명) 자동 분석
 * - n키(OLIVIER 이상 전용), n동타, 변속, 변박, 레이저/연타, 고속 플릭, 손교차
 */
export function analyzeChartPatterns(compiled, { diffId = 0 } = {}) {
  const tags = [];
  if (!compiled || !Array.isArray(compiled.notes) || compiled.notes.length === 0) {
    return tags;
  }

  // 1. n키 (스플릿 라인 분할 기준, 스텔라 이하(diffId < 5)에서는 표시하지 않음)
  if (Number(diffId) >= 5 && Array.isArray(compiled.splitLines) && compiled.splitLines.length > 0) {
    const durBySplit = new Map();
    let totalDur = 0;
    for (const sp of compiled.splitLines) {
      if (!sp || sp.splitCount < 2) continue;
      const dur = Math.max(0.5, (Number(sp.endTime) || 0) - (Number(sp.startTime) || 0));
      durBySplit.set(sp.splitCount, (durBySplit.get(sp.splitCount) || 0) + dur);
      totalDur += dur;
    }
    if (durBySplit.size > 0 && totalDur > 0) {
      const has3Plus = [...durBySplit.keys()].some((k) => k >= 3);
      const candidates = [...durBySplit.entries()].filter(([k]) => (!has3Plus || k >= 3));
      const pool = candidates.length > 0 ? candidates : [...durBySplit.entries()];
      const poolDur = pool.reduce((s, [, d]) => s + d, 0) || totalDur;
      let sigCounts = pool
        .filter(([, d]) => d / poolDur >= 0.12)
        .map(([k]) => k)
        .sort((a, b) => a - b);
      if (sigCounts.length === 0) {
        pool.sort((a, b) => b[1] - a[1]);
        sigCounts = [pool[0][0]];
      }
      if (sigCounts.length === 1) {
        tags.push({
          id: 'keyLayout',
          labelKey: 'insight.tagKeySingle',
          params: { n: sigCounts[0], counts: sigCounts },
          tone: 'key',
        });
      } else if (sigCounts.length >= 2) {
        tags.push({
          id: 'keyLayout',
          labelKey: 'insight.tagKeyRange',
          params: { min: sigCounts[0], max: sigCounts[sigCounts.length - 1], counts: sigCounts },
          tone: 'key',
        });
      }
    }
  }

  // 판정 대상 타격 온셋(탭/크리티컬/플릭/보라 틱)
  const onsets = compiled.notes
    .filter(
      (n) =>
        n.isJudged &&
        (n.category === 'flat' || n.category === 'flick' || n.category === 'soundPurple')
    )
    .sort((a, b) => a.stTime - b.stTime);

  // 2. n동타 (동시 노트 개수 >= 2)
  let maxSim = 0;
  for (let i = 0; i < onsets.length; ) {
    let j = i + 1;
    while (j < onsets.length && onsets[j].stTime - onsets[i].stTime <= 0.008) j++;
    const cnt = j - i;
    if (cnt > maxSim) maxSim = cnt;
    i = j;
  }
  if (maxSim >= 2) {
    tags.push({
      id: 'multiTap',
      labelKey: 'insight.tagChord',
      params: { n: maxSim },
      tone: 'chord',
    });
  }

  // 3. 변속 / 변박 (HiSpeed 이벤트 + IOI 주기 클러스터링 기반)
  const uniqueTimes = [];
  for (const o of onsets) {
    if (uniqueTimes.length === 0 || o.stTime - uniqueTimes[uniqueTimes.length - 1] > 0.012) {
      uniqueTimes.push(o.stTime);
    }
  }
  const iois = [];
  for (let i = 1; i < uniqueTimes.length; i++) {
    const dt = uniqueTimes[i] - uniqueTimes[i - 1];
    if (dt >= 0.045 && dt <= 1.2) {
      iois.push({ t: uniqueTimes[i], dt });
    }
  }

  let tempoShifts = 0;
  let tripletOrOddShifts = 0;
  let oddSubdivWindows = 0;
  let totalWindows = 0;
  let dominantPeriod = null;
  if (iois.length >= 24) {
    const normPeriod = (dt) => {
      let p = dt;
      while (p < 0.25) p *= 2;
      while (p >= 0.5) p /= 2;
      return p;
    };
    const winSize = 20;
    const step = 10;
    const winPeriods = [];
    for (let i = 0; i + winSize <= iois.length; i += step) {
      totalWindows++;
      const slice = iois.slice(i, i + winSize);
      const vals = slice.map((x) => normPeriod(x.dt));
      let bestCenter = vals[0];
      let bestCount = 0;
      for (const v of vals) {
        let c = 0;
        for (const u of vals) {
          const diff = Math.min(Math.abs(u - v), Math.abs(u - v * 2), Math.abs(u * 2 - v));
          if (diff <= 0.012) c++;
        }
        if (c > bestCount) {
          bestCount = c;
          bestCenter = v;
        }
      }
      const ratio = bestCount / winSize;
      if (ratio >= 0.65) {
        const near = vals.filter((u) => Math.abs(u - bestCenter) <= 0.012);
        const mean = near.reduce((a, b) => a + b, 0) / near.length;
        winPeriods.push({ t: slice[0].t, p: mean });
      } else if (ratio < 0.45) {
        oddSubdivWindows++;
      }
    }
    if (winPeriods.length > 0) {
      const sortedP = [...winPeriods].map((w) => w.p).sort((a, b) => a - b);
      dominantPeriod = sortedP[Math.floor(sortedP.length / 2)];
    }
    for (let i = 1; i < winPeriods.length; i++) {
      const r = winPeriods[i].p / winPeriods[i - 1].p;
      const distPow2 = Math.min(Math.abs(r - 1), Math.abs(r - 2), Math.abs(r - 0.5));
      if (distPow2 > 0.045) {
        const distTriplet = Math.min(
          Math.abs(r - 1.5),
          Math.abs(r - 0.75),
          Math.abs(r - 4 / 3),
          Math.abs(r - 2 / 3)
        );
        if (distTriplet <= 0.03) tripletOrOddShifts++;
        else tempoShifts++;
      }
    }
  }

  if ((compiled.timeScales?.length || 0) > 1 || tempoShifts >= 2) {
    tags.push({ id: 'soflan', labelKey: 'insight.tagSoflan', params: {}, tone: 'gimmick' });
  }
  if (tripletOrOddShifts >= 3 || (totalWindows >= 6 && oddSubdivWindows / totalWindows >= 0.3)) {
    tags.push({ id: 'oddMeter', labelKey: 'insight.tagOddMeter', params: {}, tone: 'gimmick' });
  }

  // 4. 레이저 / 연타 (동일 레인 고속 연속 타격)
  const tapLike = compiled.notes
    .filter((n) => n.isJudged && (n.category === 'flat' || n.category === 'sound'))
    .sort((a, b) => a.stTime - b.stTime);

  let maxJackStreak = 0;
  let maxLaserStreak = 0;
  let fastJack3Count = 0;
  const jackWindows = [];

  for (let i = 0; i < tapLike.length; i++) {
    const a = tapLike[i];
    const aL = a.lane;
    const aR = a.lane + a.width;
    const ca = aL + a.width * 0.5;
    let streak = 1;
    let laserStreak = 1;
    let lastT = a.stTime;
    let minL = aL;
    let maxR = aR;

    for (let j = i + 1; j < tapLike.length; j++) {
      const b = tapLike[j];
      const dt = b.stTime - lastT;
      if (dt > 0.14) break;
      if (dt < 0.015) continue;
      const bL = b.lane;
      const bR = b.lane + b.width;
      const cb = bL + b.width * 0.5;
      if (Math.abs(ca - cb) <= 1.25 && Math.min(aR, bR) > Math.max(aL, bL)) {
        streak++;
        if (dt <= 0.125) laserStreak++;
        lastT = b.stTime;
        if (bL < minL) minL = bL;
        if (bR > maxR) maxR = bR;
      }
    }

    if (streak > maxJackStreak) maxJackStreak = streak;
    if (laserStreak > maxLaserStreak) maxLaserStreak = laserStreak;
    if (streak >= 3 && lastT - a.stTime <= 0.45) {
      fastJack3Count++;
      jackWindows.push({ start: a.stTime, end: lastT, laneL: minL, laneR: maxR });
    }
  }

  if (maxLaserStreak >= 7) {
    tags.push({ id: 'laser', labelKey: 'insight.tagLaser', params: {}, tone: 'speed' });
  } else if (maxJackStreak >= 4 || fastJack3Count >= 4) {
    tags.push({ id: 'jack', labelKey: 'insight.tagJack', params: {}, tone: 'speed' });
  }

  // 5. 고속 플릭 (단일 플릭/보라 틱 + 비연쇄 스크래치 홀드 종점)
  const scratchHolds = compiled.notes
    .filter((n) => n.category === 'hold' && n.isScratch)
    .sort((a, b) => a.stTime - b.stTime);

  const flickEvents = [];
  for (const n of compiled.notes) {
    if (!n.isJudged) continue;
    if (n.type === NOTE_TYPE.FLICK || n.type === NOTE_TYPE.SOUND_PURPLE) {
      flickEvents.push(n.stTime);
    } else if (n.category === 'hold' && n.isScratch) {
      // 연속 슬라이드 스크래치 홀드는 종점 연쇄를 반복 플릭으로 오인하지 않도록 제외
      const chained = scratchHolds.some(
        (other) =>
          other !== n &&
          Math.abs(other.stTime - n.endTime) <= 0.03 &&
          Math.min(other.lane + other.width, n.lane + n.width) > Math.max(other.lane, n.lane)
      );
      if (!chained) {
        flickEvents.push(n.endTime);
      }
    }
  }
  flickEvents.sort((a, b) => a - b);

  const dedupFlicks = [];
  for (const t of flickEvents) {
    if (dedupFlicks.length === 0 || t - dedupFlicks[dedupFlicks.length - 1] > 0.015) {
      dedupFlicks.push(t);
    }
  }

  let maxFastFlickStreak = 0;
  let curFlickStreak = 1;
  let fastFlickPairs = 0;
  for (let i = 1; i < dedupFlicks.length; i++) {
    const dt = dedupFlicks[i] - dedupFlicks[i - 1];
    if (dt <= 0.125) fastFlickPairs++;
    if (dt <= 0.165) {
      curFlickStreak++;
      if (curFlickStreak > maxFastFlickStreak) maxFastFlickStreak = curFlickStreak;
    } else {
      curFlickStreak = 1;
    }
  }
  if (maxFastFlickStreak >= 3 || fastFlickPairs >= 4) {
    tags.push({ id: 'fastFlick', labelKey: 'insight.tagFastFlick', params: {}, tone: 'flick' });
  }

  // 6. 손교차 (광폭 스크래치 후 반대/중앙 노트, 또는 한손 홀드/연타 중 양측 교차)
  let scrCrossCount = 0;
  for (const sh of scratchHolds) {
    const range = sh.scratchLaneRange || [sh.lane, sh.lane + sh.width];
    const sL = range[0];
    const sR = range[1];
    if (sR - sL >= 7 && sL <= 3 && sR >= 9) {
      const destCenter = (sh.scratchLength || 0) >= 0 ? sR - 1 : sL + 1;
      const follow = onsets.find(
        (o) =>
          o.stTime > sh.endTime + 0.01 &&
          o.stTime <= sh.endTime + 0.38 &&
          Math.abs(o.lane + o.width * 0.5 - destCenter) >= 3.5
      );
      if (follow) scrCrossCount++;
    }
  }

  let holdCrossCount = 0;
  const holds = compiled.notes.filter(
    (n) => n.category === 'hold' && n.endTime - n.stTime >= 0.25 && n.width <= 8
  );
  for (const h of holds) {
    let sawLeft = false;
    let sawRight = false;
    for (const o of onsets) {
      if (o.stTime <= h.stTime + 0.04) continue;
      if (o.stTime >= h.endTime - 0.04) break;
      if (o.lane + o.width <= h.lane + 0.1) sawLeft = true;
      if (o.lane >= h.lane + h.width - 0.1) sawRight = true;
      if (sawLeft && sawRight) break;
    }
    if (sawLeft && sawRight) holdCrossCount++;
  }

  let jackCrossCount = 0;
  for (const jw of jackWindows) {
    let sawLeft = false;
    let sawRight = false;
    for (const o of onsets) {
      if (o.stTime < jw.start - 0.02) continue;
      if (o.stTime > jw.end + 0.02) break;
      if (o.lane + o.width <= jw.laneL + 0.1) sawLeft = true;
      if (o.lane >= jw.laneR - 0.1) sawRight = true;
      if (sawLeft && sawRight) break;
    }
    if (sawLeft && sawRight) jackCrossCount++;
  }

  if (scrCrossCount >= 2 || holdCrossCount >= 3 || jackCrossCount >= 2) {
    tags.push({ id: 'crossover', labelKey: 'insight.tagCrossover', params: {}, tone: 'cross' });
  }

  // 7. 롱잡 (홀드 유지 중 다른 레인 노트 다수 출현) & 홀드 겹칩 (홀드 위 동일 레인 노트 출현)
  const hitOnsets = compiled.notes
    .filter((n) => n.isJudged && (n.category === 'flat' || n.category === 'flick'))
    .sort((a, b) => a.stTime - b.stTime);

  let holdCatchHolds = 0;
  let holdCatchNotes = 0;
  let holdOverlapCount = 0;
  for (const h of holds) {
    let otherLaneNotes = 0;
    let overlapNotes = 0;
    for (const o of hitOnsets) {
      if (o.stTime <= h.stTime + 0.04) continue;
      if (o.stTime >= h.endTime - 0.04) break;
      const overlaps = o.lane < h.lane + h.width && o.lane + o.width > h.lane;
      if (overlaps) overlapNotes++;
      else otherLaneNotes++;
    }
    if (otherLaneNotes >= 2) {
      holdCatchHolds++;
      holdCatchNotes += otherLaneNotes;
    }
    holdOverlapCount += overlapNotes;
  }

  const judgedCount = compiled.judgedNoteCount || onsets.length;
  if (
    (holdCatchHolds >= 15 &&
      (holdCatchNotes >= 90 || (judgedCount > 0 && holdCatchNotes / judgedCount >= 0.11))) ||
    (holdCatchHolds >= 4 && judgedCount > 0 && holdCatchNotes / judgedCount >= 0.25)
  ) {
    tags.push({ id: 'holdCatch', labelKey: 'insight.tagHoldCatch', params: {}, tone: 'hold' });
  }
  if (holdOverlapCount >= 3) {
    tags.push({ id: 'holdOverlap', labelKey: 'insight.tagHoldOverlap', params: {}, tone: 'overlap' });
  }

  // 8. 계단 / 고속 계단 (인접 레인 순차 이동 패턴, 24분음 이상 고속은 고속 계단)
  const chords = [];
  for (const o of hitOnsets) {
    const c = o.lane + o.width * 0.5;
    const last = chords[chords.length - 1];
    if (last && o.stTime - last.t <= 0.012) {
      last.centers.push(c);
    } else {
      chords.push({ t: o.stTime, centers: [c] });
    }
  }

  const fastStepLimit = Math.max(
    0.045,
    Math.min(0.075, dominantPeriod ? dominantPeriod / 5.4 : 0.072)
  );
  let stairRuns = 0;
  let fastStairRuns = 0;
  let maxStairLen = 0;
  let maxFastStairLen = 0;

  for (let i = 0; i < chords.length; i++) {
    if (chords[i].centers.length > 2) continue;
    for (const startC of chords[i].centers) {
      const chain = [{ t: chords[i].t, c: startC }];
      let lastT = chords[i].t;
      let lastC = startC;
      for (let j = i + 1; j < chords.length; j++) {
        const dt = chords[j].t - lastT;
        if (dt > 0.14) break;
        if (dt < 0.02) continue;
        let nextC = null;
        let bestDist = Infinity;
        for (const cand of chords[j].centers) {
          const dist = Math.abs(cand - lastC);
          if (dist >= 1.0 && dist <= 3.6 && dist < bestDist) {
            bestDist = dist;
            nextC = cand;
          }
        }
        if (nextC === null) break;
        chain.push({ t: chords[j].t, c: nextC });
        lastT = chords[j].t;
        lastC = nextC;
      }
      if (chain.length < 4) continue;
      const distinct = new Set(chain.map((p) => Math.round(p.c))).size;
      if (distinct < 3) continue;
      let minC = Infinity;
      let maxC = -Infinity;
      let hasConsecSameDir = false;
      let prevDir = 0;
      for (let k = 0; k < chain.length; k++) {
        if (chain[k].c < minC) minC = chain[k].c;
        if (chain[k].c > maxC) maxC = chain[k].c;
        if (k > 0) {
          const dir = Math.sign(chain[k].c - chain[k - 1].c);
          if (dir !== 0 && dir === prevDir) hasConsecSameDir = true;
          prevDir = dir;
        }
      }
      if (maxC - minC < 3.0 || !hasConsecSameDir) continue;

      let hasFastSub = false;
      for (let k = 0; k + 3 < chain.length; k++) {
        const subAvg = (chain[k + 3].t - chain[k].t) / 3;
        let subMax = 0;
        for (let m = k + 1; m <= k + 3; m++) {
          const d = chain[m].t - chain[m - 1].t;
          if (d > subMax) subMax = d;
        }
        if (subAvg <= fastStepLimit && subMax <= fastStepLimit * 1.3) {
          hasFastSub = true;
          break;
        }
      }
      if (hasFastSub) {
        fastStairRuns++;
        if (chain.length > maxFastStairLen) maxFastStairLen = chain.length;
      } else {
        stairRuns++;
        if (chain.length > maxStairLen) maxStairLen = chain.length;
      }
      i += chain.length - 2;
      break;
    }
  }

  if (fastStairRuns >= 2 || maxFastStairLen >= 6 || (fastStairRuns >= 1 && chords.length <= 20)) {
    tags.push({ id: 'fastStairs', labelKey: 'insight.tagFastStairs', params: {}, tone: 'speed' });
  } else if (stairRuns >= 5 || maxStairLen >= 6 || (stairRuns >= 1 && chords.length <= 20)) {
    tags.push({ id: 'stairs', labelKey: 'insight.tagStairs', params: {}, tone: 'stair' });
  }

  return tags;
}

/**
 * 패턴 태그 목록을 필터링용 정규화 ID 배열로 변환
 * - keyLayout: key4 / key5 / key6 (범위 포함)
 * - multiTap: chord2 / chord3 / chord4 / chord5p
 * - jack / laser, stairs / fastStairs 각각 분리
 */
export function extractPatternFilterIds(patterns = []) {
  const out = new Set();
  for (const t of patterns || []) {
    if (!t || !t.id) continue;
    if (t.id === 'keyLayout') {
      const p = t.params || {};
      if (Array.isArray(p.counts)) {
        for (const c of p.counts) {
          if (c >= 4 && c <= 6) out.add(`key${c}`);
        }
      }
      if (Number.isFinite(p.min) && Number.isFinite(p.max)) {
        for (let c = 4; c <= 6; c++) {
          if (c >= p.min && c <= p.max) out.add(`key${c}`);
        }
      } else if (Number.isFinite(p.n) && p.n >= 4 && p.n <= 6) {
        out.add(`key${p.n}`);
      }
    } else if (t.id === 'multiTap') {
      const n = Number(t.params?.n) || 0;
      if (n >= 5) out.add('chord5p');
      else if (n >= 2) out.add(`chord${n}`);
    } else {
      out.add(t.id);
    }
  }
  return [...out];
}
