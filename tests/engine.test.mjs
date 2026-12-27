import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  escapeHtml,
  getOptimizedCoverUrl,
  getPlayBackgroundUrl,
  getSongRowThumbUrl,
  LruCache,
  supportsLocalBackendApi,
} from '../src/utils.js';
import { DEFAULT_OPTIONS, DEFAULT_SHORTCUTS, formatKeyLabel, getResolutionMaxDpr, LANE_KEYS, NOTE_PALETTES, NOTE_TYPE, SIRIUS_CONSTANTS, SPLIT_LAYOUTS } from '../src/config.js';
import { decryptSiriusEnc } from '../src/decrypt.mjs';
import { LIVE_RESULT_EFFECT_CONFIG, resolveLiveResultEffectType } from '../src/live-result-effect.js';
import { getRandomMenuReturnTip, MENU_RETURN_DEFAULTS, STAGE_START_TIMINGS } from '../src/screen-transitions.js';
import {
  countActiveFilters,
  filterAndSortSongs,
  formatLevelDisplay,
  getInternalLevel,
  groupSongsIntoFolders,
  parseLevelInput,
} from '../src/catalog.js';
import {
  calculateOlivierAccSeishou,
  calculateOlivierLampSeishou,
  calculateOlivierPrecisionSeishou,
  calculateOlivierSeishou,
  calculateSingleChartRate,
  computeDifficultyStats,
  computePlayerStats,
  createEmptyProfile,
  exportProfileJson,
  getAccuracyTier,
  getOlivierGuideBreakdown,
  getOlivierMaxSeishou,
  getRateProgressGuide,
  getRateTier,
  getSeishouTier,
  getTierProgressPercent,
  importProfileJson,
  OLIVIER_PRECISION_THRESHOLDS,
  recordPlayResult,
} from '../src/profile.js';
import { computeNoteGeometry, computeNoteGeometryInto, createNoteGeometryBuffer, getEffectiveDisplayMs, getStageMetrics, resolveIsPortraitOrientation } from '../src/math.js';
import {
  ASSET_BASE_URL,
  buildAnotherSongs,
  buildCatalogFromMasters,
  splitCatalogAndYaneura,
} from '../src/sirius-client.js';
import {
  addBookmarkFolder,
  buildBookmarkShareUrl,
  createDefaultBookmarks,
  decodeBookmarkShareToken,
  encodeBookmarkShareToken,
  exportBookmarkFolderJson,
  importBookmarksJson,
  renameBookmarkFolder,
  toggleSongInBookmarkFolder,
} from '../src/bookmarks.js';
import {
  applyCourseForcedOptions,
  buildCustomCourseShareUrl,
  COURSE_GAUGE_PRESETS,
  decodeCustomCourseToken,
  encodeCustomCourseToken,
  exportCustomCourseJson,
  formatAccuracyParts,
  formatRandomRuleSummary,
  formatZeroPaddedCountHtml,
  getCourseRecordLamp,
  getEarnedCourseTrophies,
  getRandomRuleCandidates,
  importCustomCourseJson,
  normalizeCustomCourse,
  normalizeOfficialCourses,
  recordCoursePlayResult,
  resolveCourseTracksForPlay,
  summarizeCourseRun,
} from '../src/courses.js';
import {
  applyMirror,
  buildTimeScaleTimeline,
  computeHiddenPercent,
  siriusEase,
  timeToScaledTime,
} from '../src/math.js';
import {
  analyzeChartPatterns,
  compileChart,
  computeChartDensityStats,
  extractPatternFilterIds,
  parseChartCsv,
  parseGimmickField,
  parseMusicConfig,
} from '../src/parser.js';
import { summarizeLevelStats } from '../src/level-stats.js';
import { clampLaneIndex, ClaimManager, findScratchMotion, PointerTracker } from '../src/input.js';
import { evaluateHoldEighthDelta, evaluateTimingDelta, JudgeEngine } from '../src/judge.js';
import { BUILTIN_SONGS } from '../src/charts.js';
import { loadLanguageDict, SUPPORTED_LANGS, t } from '../src/i18n.js';
import { SoundEngine } from '../src/audio.js';
import { StageRenderer } from '../src/renderer.js';

await Promise.all(SUPPORTED_LANGS.map((lang) => loadLanguageDict(lang)));

test('music_config.txt DelaySeconds 오프셋 파싱 및 채보 CSV 정렬 검증', () => {
  const cfg = parseMusicConfig(
    'CueSheetName,CueName,DelaySeconds,CueSheetDirectory\nMusic,1,3.019,Game'
  );
  assert.equal(cfg.delaySeconds, 3.019);

  const csv = [
    '2.0,-1.0,20,5,2,0,0',
    '1.0,-1.0,50,1,3,OneDirection,2',
    '1.0,-1.0,10,9,3,0,0',
    '1.0,3.0,0,1,12,34,1', // FullSplit4 -> splitCount 4
  ].join('\n');

  const rows = parseChartCsv(csv, cfg.delaySeconds);
  assert.equal(rows.length, 4);
  // 동일 startTime(1.0 + 3.019)일 때 type 오름차순 (0 -> 10 -> 50)
  assert.deepEqual(
    rows.map((r) => r.type),
    [0, 10, 50, 20]
  );
  assert.ok(Math.abs(rows[0].startTime - 4.019) < 1e-9);
  assert.ok(Math.abs(rows[0].endTime - 6.019) < 1e-9);
  assert.equal(rows[0].splitCount, 4);
  assert.equal(rows[2].gimmickCode, 2); // OneDirection
});

test('GimmickType 분할 코드 정규화 (11~16, 31~36, 51~56, 71~76)', () => {
  assert.equal(parseGimmickField('11').splitCount, 1);
  assert.equal(parseGimmickField('16').splitCount, 6);
  assert.equal(parseGimmickField('33').splitCount, 3);
  assert.equal(parseGimmickField('55').splitCount, 5);
  assert.equal(parseGimmickField('72').splitCount, 2);
  assert.equal(SPLIT_LAYOUTS[5].length, 5);
});

test('Sirius ease(x) 단조 증가, 경계값 및 Hidden 클램프', () => {
  const e0 = siriusEase(0);
  const eHalf = siriusEase(0.5);
  const e1 = siriusEase(1.0);
  assert.ok(Math.abs(e0) < 1e-9);
  assert.ok(eHalf > e0 && eHalf < 0.25, `eHalf=${eHalf}`);
  assert.ok(Math.abs(e1 - 1.0) < 0.07, `e1=${e1}`);
  assert.equal(computeHiddenPercent(0), 0);
  assert.ok(computeHiddenPercent(0.5) > 0 && computeHiddenPercent(0.5) < 1);
});

test('HiSpeed 변속 TimeScale 적분 정확성', () => {
  const segs = buildTimeScaleTimeline([
    { time: 0, scale: 1.0 },
    { time: 2.0, scale: 0.5 },
    { time: 6.0, scale: 2.0 },
  ]);
  assert.ok(Math.abs(timeToScaledTime(2.0, segs) - 2.0) < 1e-9);
  assert.ok(Math.abs(timeToScaledTime(4.0, segs) - 3.0) < 1e-9);
  assert.ok(Math.abs(timeToScaledTime(6.0, segs) - 4.0) < 1e-9);
  assert.ok(Math.abs(timeToScaledTime(7.0, segs) - 6.0) < 1e-9);
});

test('Mirror 변환(lane = 14 - lane - laneLength, scratch 반전) 및 SyncLine/SplitRandom 규칙', () => {
  const m = applyMirror(1, 3, 2);
  assert.equal(m.leftLane, 10);
  assert.equal(m.enLane, 12);
  assert.equal(m.scratchLength, -2);

  const csv = [
    '0.0,5.0,0,1,12,14,0',
    '1.0,-1.0,10,1,3,0,0',
    '1.0,-1.0,20,10,3,0,0',
  ].join('\n');
  const rows = parseChartCsv(csv, 0);

  const compiledNormal = compileChart(rows, { SyncLine: true, SplitRandom: false });
  assert.equal(compiledNormal.syncLines.length, 1);
  assert.ok(Math.abs(compiledNormal.totalAccuracy - 2 * 1.01) < 1e-9);

  // SplitRandom 활성화 시 SyncLine 자동 비활성 (명세서 Section 7.1 & 8)
  const compiledRand = compileChart(rows, { SyncLine: true, SplitRandom: true }, 42);
  assert.equal(compiledRand.syncLines.length, 0);
});

test('ClaimManager 3단계 우선순위 (시간 -> 정확 히트박스 -> 중심 거리) 검증', () => {
  const cm = new ClaimManager(2);

  // 1) 시간 우선: 두 노트가 같은 레인에 있고 한 터치가 들어오면 더 이른 노트가 점유
  const nEarly = { id: 'early', lane: 4, width: 2, time: 1.00 };
  const nLate = { id: 'late', lane: 4, width: 2, time: 1.06 };
  const tracker1 = new PointerTracker();
  tracker1.down('p1', 5.0, 0, 0, 1.01);
  const res1 = cm.resolveClaims([nLate, nEarly], tracker1.getAll(), 1.01);
  assert.equal(res1.has('early'), true);
  assert.equal(res1.has('late'), false);

  // 2) 동일 시각: 정확 히트박스 우선 & 재할당 확인
  const nLeft = { id: 'left', lane: 2, width: 2, time: 2.00 };   // center 3.0, hitbox [1.5, 4.5]
  const nRight = { id: 'right', lane: 5, width: 2, time: 2.00 }; // center 6.0, hitbox [4.5, 7.5]
  const tracker2 = new PointerTracker();
  tracker2.down('tA', 3.1, 0, 0, 2.00); // left 정확 히트박스
  tracker2.down('tB', 5.8, 0, 0, 2.00); // right 정확 히트박스
  const res2 = cm.resolveClaims([nLeft, nRight], tracker2.getAll(), 2.00);
  assert.equal(res2.get('left')?.pointer.id, 'tA');
  assert.equal(res2.get('right')?.pointer.id, 'tB');

  // 3) 동일 시각 + 단일 터치가 두 노트의 경계에 있을 때 중심 거리가 짧은 쪽 우선
  const tracker3 = new PointerTracker();
  tracker3.down('tMid', 4.6, 0, 0, 2.00); // right hitbox 내부 (4.5~7.5), left는 fullHitbox만
  const res3 = cm.resolveClaims([nLeft, nRight], tracker3.getAll(), 2.00);
  assert.equal(res3.has('right'), true);
  assert.equal(res3.has('left'), false);
});

test('5단계 판정 윈도우, HoldEighth 완화 규칙, 101% 정확도 & 라이프 차감 검증', () => {
  assert.equal(evaluateTimingDelta(0.020).key, 'perfectPlus');
  assert.equal(evaluateTimingDelta(-0.035).key, 'perfect');
  assert.equal(evaluateTimingDelta(0.065).key, 'great');
  assert.equal(evaluateTimingDelta(-0.095).key, 'good');
  assert.equal(evaluateTimingDelta(0.120).key, 'bad');
  assert.equal(evaluateTimingDelta(0.150).key, 'miss');

  // HoldEighth 완화 규칙
  assert.equal(evaluateHoldEighthDelta(0.068).key, 'perfectPlus');
  assert.equal(evaluateHoldEighthDelta(0.110).key, 'good');
  assert.equal(evaluateHoldEighthDelta(0.140).key, 'miss');

  // 전체 AutoPlay 실행 시 101.00% 달성 검증
  const song = BUILTIN_SONGS[0];
  const cfg = parseMusicConfig(song.musicConfigCsv);
  const rows = parseChartCsv(song.difficulties[1].csv, cfg.delaySeconds);
  const compiled = compileChart(rows, { AutoPlay: true });
  const judge = new JudgeEngine(compiled, { AutoPlay: true });

  for (let t = 0; t <= compiled.duration; t += 0.02) {
    judge.update(Math.max(0, t - 0.02), t, []);
  }
  const summary = judge.getSummary();
  assert.equal(summary.counts.miss, 0);
  assert.equal(summary.isAllPerfectPlus, true);
  assert.ok(Math.abs(summary.accuracy - 101.0) < 1e-6);

  // 미입력 시 일반 Miss(-80) vs 틱 Miss(-40) 라이프 감소 검증
  const missRows = parseChartCsv(
    '1.0,-1.0,10,1,2,0,0\n1.5,-1.0,900,1,2,0,0',
    0
  );
  const missCompiled = compileChart(missRows, { AutoPlay: false });
  const missJudge = new JudgeEngine(missCompiled, { AutoPlay: false });
  missJudge.update(0, 2.0, []);
  assert.equal(missJudge.life, 1000 - 80 - 40);
});

test('ScratchHoldEnd 유효 스크래치 레인 범위 계산 검증 (명세서 Section 6.2)', () => {
  const csv = [
    '1.0,2.0,110,4,3,0,4',  // scratchLength >= 0 -> [4, 7] (0-based [3, 7])
    '3.0,4.0,111,8,3,0,-4', // enLane=10, scratchLength=-4 -> [7, 10] (0-based [6, 10])
  ].join('\n');
  const compiled = compileChart(parseChartCsv(csv, 0), { Mirror: false });
  assert.deepEqual(compiled.notes[0].scratchLaneRange, [3, 7]);
  assert.deepEqual(compiled.notes[1].scratchLaneRange, [6, 10]);
});

test('실제 게임 채보(levelData.cpp): 동일 시각 Sound(30)와 HoldEighth(900) 중복 제거 & HoldEnd 동시치기선', () => {
  const realCsv = [
    '3.0508,-1.0,80,7,4,0,0',
    '3.0508,5.0847,100,7,4,0,0',
    '3.5593,-1.0,900,7,4,0,0',
    '3.5593,-1.0,30,7,4,0,0',  // 같은 시각·같은 레인의 900은 제거되고 30만 남아야 함
    '5.0847,-1.0,10,1,4,0,0',  // HoldEnd(5.0847)와 동시치기선 생성되어야 함
  ].join('\n');
  const compiled = compileChart(parseChartCsv(realCsv, 3.019), { SyncLine: true });
  const ticksAt355 = compiled.notes.filter((n) => Math.abs(n.time - (3.5593 + 3.019)) < 1e-4);
  assert.equal(ticksAt355.length, 1);
  assert.equal(ticksAt355[0].type, NOTE_TYPE.SOUND);
  assert.equal(compiled.syncLines.length, 1);
});

test('.enc 복호화 파이프라인(AES-256-CBC + 앞 16바이트 제거 + Brotli 해제) 왕복 검증', () => {
  const testKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const keyBuf = Buffer.from(testKey, 'hex');
  const iv = crypto.randomBytes(16);

  const encryptSirius = (plainText, compressBrotli) => {
    const raw = Buffer.from(plainText, 'utf8');
    const body = compressBrotli ? zlib.brotliCompressSync(raw) : raw;
    const cipher = crypto.createCipheriv('aes-256-cbc', keyBuf, iv);
    const enc = Buffer.concat([cipher.update(body), cipher.final()]);
    return Buffer.concat([iv, enc]);
  };

  const cfgText = 'CueSheetName,CueName,DelaySeconds,CueSheetDirectory\nMusic,1,3.019,Game';
  const cfgEnc = encryptSirius(cfgText, false);
  assert.equal(decryptSiriusEnc(cfgEnc, testKey, false), cfgText);

  const chartText = '1.0169,-1.0,20,1,4,0,0\n1.0169,-1.0,20,9,4,0,0';
  const chartEnc = encryptSirius(chartText, true);
  assert.equal(decryptSiriusEnc(chartEnc, testKey, true), chartText);
});

test('001stl.htm 실측 보강: 포인트 분할선(18~20마디) 지속 시간 연장 및 SoundPurple(40) 분류', () => {
  const csv = [
    '34.5593,34.5593,0,0,0,13,1050',
    '36.5932,36.5932,0,0,0,14,1060',
    '38.6271,38.6271,0,0,0,15,10170',
    '15.4237,-1.0,40,4,3,0,0',
    '23.3898,23.6441,110,1,3,JumpScratch,6',
  ].join('\n');
  const compiled = compileChart(parseChartCsv(csv, 0));
  assert.equal(compiled.splitLines.length, 3);
  // 34.5593 -> 36.5932 (약 2.03초)로 자연스럽게 이어짐
  assert.ok(compiled.splitLines[0].endTime - compiled.splitLines[0].startTime > 1.9);
  assert.equal(compiled.splitLines[0].colorId, 1050);
  const purple = compiled.notes.find((n) => n.type === NOTE_TYPE.SOUND_PURPLE);
  assert.equal(purple.category, 'soundPurple');
  const jump = compiled.notes.find((n) => n.type === NOTE_TYPE.SCRATCH_HOLD);
  assert.deepEqual(jump.scratchLaneRange, [0, 6]);
});

test('곡 목록 필터링(Olivier 90~99, 최소~최대 구간), 정렬 및 폴더 그룹핑(난이도별 폴더 폐기) 검증', () => {
  const sampleSongs = [
    {
      id: 's1',
      musicId: 1,
      title: 'ワナビスタ！',
      artist: '鳳ここな',
      coverType: 'Original',
      troupe: { id: 'sirius', name: 'シリウス', color: '#38bdf8', order: 1 },
      releasedAt: '2023-07-01',
      difficulties: [
        { id: 3, name: 'EXTRA', level: '20', rawLevel: 20, color: '#f472b6' },
        { id: 4, name: 'STELLA', level: '25', rawLevel: 25, color: '#fbbf24' },
        { id: 5, name: 'OLIVIER', level: 'V', rawLevel: 105, color: '#c084fc' }, // 105 -> 94 정규화
      ],
    },
    {
      id: 's2',
      musicId: 2,
      title: 'Eternity',
      artist: '筆島しぐれ',
      coverType: 'Cover',
      troupe: { id: 'eden', name: 'Eden', color: '#4ade80', order: 2 },
      releasedAt: '2024-02-01',
      difficulties: [
        { id: 4, name: 'STELLA', level: '28', rawLevel: 28, color: '#fbbf24' },
      ],
    },
  ];

  // Olivier 내부 레벨 90~99 매핑 확인 (101->90, 105->94, 110->99)
  assert.equal(getInternalLevel({ id: 5, name: 'OLIVIER', rawLevel: 101 }), 90);
  assert.equal(getInternalLevel({ id: 5, name: 'OLIVIER', rawLevel: 105 }), 94);
  assert.equal(getInternalLevel({ id: 5, name: 'OLIVIER', rawLevel: 110 }), 99);

  // 극단 + 커버 필터
  const edenCover = filterAndSortSongs(sampleSongs, { troupe: 'eden', coverType: 'Cover' });
  assert.equal(edenCover.length, 1);
  assert.equal(edenCover[0].id, 's2');
  assert.equal(countActiveFilters({ troupe: 'eden', coverType: 'Cover' }), 2);

  // 최소~최대 구간 조회: 90~99(OLIVIER)
  const olivierRange = filterAndSortSongs(sampleSongs, { minLevel: 90, maxLevel: 99 });
  assert.equal(olivierRange.length, 1);
  assert.equal(olivierRange[0].id, 's1');
  assert.equal(countActiveFilters({ minLevel: 90, maxLevel: 99 }), 1);

  // 최소~최대 구간 조회: 26~30
  const highStella = filterAndSortSongs(sampleSongs, { minLevel: 26, maxLevel: 30 });
  assert.equal(highStella.length, 1);
  assert.equal(highStella[0].id, 's2');

  // 레벨 높은순 정렬
  const byLvDesc = filterAndSortSongs(sampleSongs, { sortBy: 'level_desc' });
  assert.equal(byLvDesc[0].id, 's2');

  // 레벨별 폴더 (I~X 구간 지정 시 표기는 'OLIVIER V', 내부 정렬은 94)
  const byOlivierLv = groupSongsIntoFolders(olivierRange, 'level', 'all', 'I', 'X');
  assert.deepEqual(byOlivierLv.map((f) => f.title), ['OLIVIER V']);
  assert.equal(formatLevelDisplay(90), 'I');
  assert.equal(formatLevelDisplay(99), 'X');
  assert.equal(parseLevelInput('V'), 94);
  assert.equal(parseLevelInput('X'), 99);

  const byLevel = groupSongsIntoFolders(sampleSongs, 'level', '4');
  assert.deepEqual(byLevel.map((f) => f.title), ['STELLA Lv.25', 'STELLA Lv.28']);

  const byTroupe = groupSongsIntoFolders(sampleSongs, 'troupe');
  assert.deepEqual(byTroupe.map((f) => f.title), ['シリウス', 'Eden']);

  const byCover = groupSongsIntoFolders(sampleSongs, 'coverType');
  assert.deepEqual(byCover.map((f) => f.title), ['오리지널 곡 (Original)', '커버 곡 (Cover)']);

  // 난이도별 폴더 폐기 확인: 'difficulty' 전달 시 기본 'level' 폴더로 폴백
  const fallback = groupSongsIntoFolders(sampleSongs, 'difficulty', '4');
  assert.deepEqual(fallback.map((f) => f.title), ['STELLA Lv.25', 'STELLA Lv.28']);
});

test('인접 동시 노트 간격(horizontalGapLanes) 및 SyncLine 연결 noteIds 검증', () => {
  const metrics = getStageMetrics(1280, 720);
  const leftNote = computeNoteGeometry({
    lane: 0,
    width: 6,
    u: 0.25,
    thickness: 5,
    metrics,
    horizontalGapLanes: 0.16,
  });
  const rightNote = computeNoteGeometry({
    lane: 6,
    width: 6,
    u: 0.25,
    thickness: 5,
    metrics,
    horizontalGapLanes: 0.16,
  });
  // 인접한 두 노트의 좌측 노트 우측 변과 우측 노트 좌측 변 사이에 확실하고 넉넉한 시각적 간격 존재
  assert.ok(rightNote.bodyQuad[0].x - leftNote.bodyQuad[1].x > 10.0);

  const csv = '1.0,-1.0,10,1,6,0,0\n1.0,-1.0,10,7,6,0,0';
  const compiled = compileChart(parseChartCsv(csv, 0), { SyncLine: true });
  assert.equal(compiled.syncLines.length, 1);
  assert.equal(compiled.syncLines[0].noteIds.length, 2);
});

test('プレイヤーレート(단곡 공식·Top 30·등급), 星章(OLIVIER) 및 JSON 백업 내보내기/불러오기 검증', () => {
  // 단곡 레이트 공식 경계값 연속성 검증 (Lv.25 기준)
  assert.equal(calculateSingleChartRate(25, 101.0, true), 31.05);   // L + 6.05
  assert.equal(calculateSingleChartRate(25, 100.95, true), 31.0);   // L + 6.00
  assert.equal(calculateSingleChartRate(25, 100.75, true), 29.5);   // L + 4.50
  assert.equal(calculateSingleChartRate(25, 100.50, true), 28.0);   // L + 3.00
  assert.equal(calculateSingleChartRate(25, 100.00, true), 26.5);   // L + 1.50
  assert.equal(calculateSingleChartRate(25, 98.00, true), 25.0);    // 정확히 L
  assert.equal(calculateSingleChartRate(25, 79.99, true), 0);       // 80% 미만 0
  assert.equal(calculateSingleChartRate(25, 101.0, false), 0);      // 라이프 0 미클리어

  // 레이트 등급 경계 (850 실버 / 900 골드 / 1000 레인보우)
  assert.equal(getRateTier(860).id, 'silver');
  assert.equal(getRateTier(920).id, 'gold');
  assert.equal(getRateTier(1005).id, 'rainbow');

  // OLIVIER 星章 최대치 및 이론치(AP + P+미만 10개 이하) 검증
  assert.equal(getOlivierMaxSeishou(93), 100); // IV(4): (4+6)*10 = 100
  assert.equal(getOlivierMaxSeishou(96), 130); // VII(7): (7+6)*10 = 130
  assert.equal(
    calculateOlivierSeishou({ internalLevel: 93, cleared: true, bestAccuracy: 100.98, ap: true, minNonPerfectPlus: 8 }).isMax,
    true
  );
  assert.equal(
    calculateOlivierSeishou({ internalLevel: 93, cleared: true, bestAccuracy: 100.80, ap: true, minNonPerfectPlus: 15 }).isMax,
    false
  );

  // 프로필 기록 누적(35곡 기록 -> 상위 30개 합산) + OLIVIER 별도 星章 집계 + JSON 내보내기/불러오기 병합
  const profile = createEmptyProfile('Tester');
  for (let i = 1; i <= 35; i++) {
    recordPlayResult(
      profile,
      { id: `sirius-${i}`, musicId: i, title: `Song ${i}`, isLongVersion: false },
      { id: 4, name: 'STELLA', level: '28', rawLevel: 28 },
      { accuracy: 101.0, maxCombo: 500, totalNotes: 500, life: 1000, isFullCombo: true, isAllPerfect: true, isAllPerfectPlus: true, nonPerfectPlusCount: 0 }
    );
  }
  recordPlayResult(
    profile,
    { id: 'sirius-1', musicId: 1, title: 'Song 1', isLongVersion: false },
    { id: 5, name: 'OLIVIER', level: 'V', rawLevel: 94 },
    { accuracy: 100.97, maxCombo: 700, totalNotes: 700, life: 1000, isFullCombo: true, isAllPerfect: true, isAllPerfectPlus: false, nonPerfectPlusCount: 5 }
  );

  const stats = computePlayerStats(profile, [
    { id: 'sirius-1', difficulties: [{ id: 5, name: 'OLIVIER', level: 'V', rawLevel: 94 }] },
  ]);
  assert.equal(stats.top30.length, 30);
  // 30 * (28 + 6.05) = 1021.50 -> 虹(rainbow)
  assert.ok(Math.abs(stats.totalRate - 1021.5) < 1e-6);
  assert.equal(stats.rateTier.id, 'rainbow');
  assert.equal(stats.totalEarnedSeishou, 110);
  assert.equal(stats.seishouPercent, 100);

  // JSON 내보내기 -> 빈 프로필에 불러오기 왕복 검증
  const exported = exportProfileJson(profile);
  const { profile: restored, importedCount } = importProfileJson(createEmptyProfile(), exported, 'merge');
  assert.equal(importedCount, 36);
  assert.equal(restored.nickname, 'Tester');
  const restoredStats = computePlayerStats(restored, [
    { id: 'sirius-1', difficulties: [{ id: 5, name: 'OLIVIER', level: 'V', rawLevel: 94 }] },
  ]);
  assert.ok(Math.abs(restoredStats.totalRate - 1021.5) < 1e-6);
  assert.equal(restoredStats.seishouPercent, 100);
});

test('정적 HTTPS 배포 모드(sirius-client) 카탈로그 생성 및 CDN URL 정합성 검증', () => {
  const musicList = [
    {
      Id: 1,
      Name: 'ワナビスタ！',
      PronounceName: 'わなびすた',
      MusicCoverType: 'Original',
      IsLongVersion: false,
      MusicTimeSecond: 93,
      ReleasedAt: '2023-07-01',
      VocalVersions: [{ Singer: '鳳ここな', Characters: [101, 102] }],
    },
  ];
  const liveList = [
    { MusicMasterId: 1, Difficulty: 'Stella', Level: 25 },
    { MusicMasterId: 1, Difficulty: 'Olivier', Level: 105 },
  ];
  const songs = buildCatalogFromMasters(musicList, liveList, `${ASSET_BASE_URL}/music`);
  assert.equal(songs.length, 1);
  assert.equal(songs[0].troupe.id, 'sirius');
  assert.equal(songs[0].thumbUrl, `${ASSET_BASE_URL}/music/1/cover_thumb.webp`);
  assert.equal(songs[0].coverUrl, `${ASSET_BASE_URL}/music/1/cover.webp`);
  assert.equal(songs[0].bgUrl, `${ASSET_BASE_URL}/music/1/background.webp`);
  assert.equal(songs[0].audioUrl, `${ASSET_BASE_URL}/music/1/music.mp3`);
  assert.equal(songs[0].previewUrl, `${ASSET_BASE_URL}/music/1/musicpreview.mp3`);
  assert.equal(songs[0].difficulties[1].level, 'V');
  assert.equal(songs[0].difficulties[1].rawLevel, 94);
});

test('판정 타이밍 조절(JudgeOffsetMs) FAST/SLOW 보정 정확성 검증', () => {
  const csv = '1.000,-1.0,10,4,3,0,0';
  const compiled = compileChart(parseChartCsv(csv, 0));

  // -30ms 빠르게(FAST) 친 터치 -> JudgeOffsetMs=+30ms 설정 시 PERFECT+ 보정
  const jFast = new JudgeEngine(compiled, { AutoPlay: false, JudgeOffsetMs: 30 });
  const tFast = new PointerTracker();
  tFast.down('p1', 5.0, 0, 0, 0.970);
  jFast.update(0.960, 0.970, tFast.getAll());
  assert.equal(jFast.counts.perfectPlus, 1);

  // +30ms 늦게(SLOW) 친 터치 -> JudgeOffsetMs=-30ms 설정 시 PERFECT+ 보정
  const jSlow = new JudgeEngine(compiled, { AutoPlay: false, JudgeOffsetMs: -30 });
  const tSlow = new PointerTracker();
  tSlow.down('p2', 5.0, 0, 0, 1.030);
  jSlow.update(1.020, 1.030, tSlow.getAll());
  assert.equal(jSlow.counts.perfectPlus, 1);
});

test('홀드 중간 틱(HoldEighth 900) 무음 처리 및 홀드 종점(HoldEnd) 0ms 지연 즉시 판정·타격음 검증', () => {
  const csv = [
    '1.000,-1.0,80,4,3,0,0',
    '1.000,2.000,100,4,3,0,0',
    '1.250,-1.0,900,4,3,0,0',
    '1.500,-1.0,900,4,3,0,0',
    '1.750,-1.0,900,4,3,0,0',
  ].join('\n');
  const compiled = compileChart(parseChartCsv(csv, 0));
  const firedSfx = [];
  const judge = new JudgeEngine(
    compiled,
    { AutoPlay: false },
    { onSFX: (type, time) => firedSfx.push({ type, time }) }
  );

  const tracker = new PointerTracker();
  // t=1.000 터치 시작 (HoldStart)
  tracker.down('finger1', 5.0, 0, 0, 1.000);
  judge.update(0.990, 1.000, tracker.getAll());
  tracker.endFrame();
  assert.equal(firedSfx.length, 1); // HoldStart 타격음 1회

  // t=1.250, 1.500, 1.750 홀드 유지 중 900 중간 틱 통과 -> 판정은 되지만 타격음은 0회여야 함
  judge.update(1.240, 1.250, tracker.getAll());
  judge.update(1.490, 1.500, tracker.getAll());
  judge.update(1.740, 1.750, tracker.getAll());
  assert.equal(judge.counts.perfectPlus, 4); // Start 1 + HoldEighth 3
  assert.equal(firedSfx.length, 1); // 여전히 Start 1회만 재생 (중간 틱 무음!)

  // t=2.000 정확히 홀드 종점 도달 시(유지 중) 100ms 기다리지 않고 즉시 PERFECT+ & 타격음 재생!
  judge.update(1.990, 2.000, tracker.getAll());
  assert.equal(judge.counts.perfectPlus, 5);
  assert.equal(firedSfx.length, 2);
  assert.equal(firedSfx[1].time, 2.0);
});

test('라이프 회복 OFF(기본)/ON 설정 및 라이프 0 도달 시 점수 기록 저장 + 클리어 실패 처리 검증', () => {
  // 1) 기본 OFF: MISS로 라이프 감소 후 PERFECT+를 쳐도 회복되지 않음
  const csv1 = '1.000,-1.0,10,1,3,0,0\n2.000,-1.0,10,1,3,0,0';
  const c1 = compileChart(parseChartCsv(csv1, 0));
  const jOff = new JudgeEngine(c1, { AutoPlay: false, LifeRecovery: false });
  jOff.update(0.9, 1.3, []); // 첫 노트 MISS (-80 -> 920)
  assert.equal(jOff.life, 920);
  const tr1 = new PointerTracker();
  tr1.down('p1', 2.0, 0, 0, 2.0);
  jOff.update(1.99, 2.0, tr1.getAll()); // 두 번째 노트 PERFECT+ -> 회복 OFF이므로 920 유지
  assert.equal(jOff.life, 920);

  // 2) LifeRecovery ON: 920 -> 930 회복
  const jOn = new JudgeEngine(c1, { AutoPlay: false, LifeRecovery: true });
  jOn.update(0.9, 1.3, []);
  assert.equal(jOn.life, 920);
  const tr2 = new PointerTracker();
  tr2.down('p2', 2.0, 0, 0, 2.0);
  jOn.update(1.99, 2.0, tr2.getAll());
  assert.equal(jOn.life, 930);

  // 3) MISS 13회(-1040 -> 0)로 라이프 0 도달 후 마지막 노트 PERFECT+를 쳐도 failed=true 유지, 점수는 기록되나 미클리어 처리
  const rows = [];
  for (let i = 1; i <= 14; i++) {
    rows.push(`${i}.000,-1.0,10,1,3,0,0`);
  }
  const cFail = compileChart(parseChartCsv(rows.join('\n'), 0));
  const jFail = new JudgeEngine(cFail, { AutoPlay: false, LifeRecovery: true });
  jFail.update(0, 13.5, []); // 1~13번 MISS -> life=0, failed=true
  assert.equal(jFail.life, 0);
  assert.equal(jFail.failed, true);
  const tr3 = new PointerTracker();
  tr3.down('p3', 2.0, 0, 0, 14.0);
  jFail.update(13.99, 14.0, tr3.getAll()); // 14번 PERFECT+ 쳐도 0에서 회복 불가
  assert.equal(jFail.life, 0);
  assert.equal(jFail.failed, true);

  const sum = jFail.getSummary();
  assert.equal(sum.cleared, false);
  assert.equal(sum.failed, true);
  assert.equal(sum.score, undefined);

  const prof = createEmptyProfile('FailTester');
  const res = recordPlayResult(
    prof,
    { id: 'sirius-1', musicId: 1, title: 'Song 1', isLongVersion: false },
    { id: 4, name: 'STELLA', level: '25', rawLevel: 25 },
    sum
  );
  assert.equal(res.record.cleared, false);
  assert.equal(res.record.bestScore, undefined);
  assert.ok(res.record.bestAccuracy > 0);
  assert.equal(res.record.bestRate, 0);
  assert.equal(res.singleRate, 0);
});

test('기록 상태·랭크·FC/AP/AP+ 필터링 검증', () => {
  const songs = [
    {
      id: 's1',
      musicId: 1,
      title: 'Cleared AP+ Song',
      artist: 'A',
      difficulties: [{ id: 4, name: 'STELLA', level: '25', rawLevel: 25 }],
    },
    {
      id: 's2',
      musicId: 2,
      title: 'Cleared FC SS Song',
      artist: 'B',
      difficulties: [{ id: 4, name: 'STELLA', level: '26', rawLevel: 26 }],
    },
    {
      id: 's3',
      musicId: 3,
      title: 'Failed Song',
      artist: 'C',
      difficulties: [{ id: 4, name: 'STELLA', level: '27', rawLevel: 27 }],
    },
    {
      id: 's4',
      musicId: 4,
      title: 'Unplayed Song',
      artist: 'D',
      difficulties: [{ id: 4, name: 'STELLA', level: '28', rawLevel: 28 }],
    },
  ];

  const records = {
    's1:4': { cleared: true, bestAccuracy: 101.0, grade: 'SSS', fc: true, ap: true, apPlus: true },
    's2:4': { cleared: true, bestAccuracy: 100.62, grade: 'SS', fc: true, ap: false, apPlus: false },
    's3:4': { cleared: false, bestAccuracy: 88.5, grade: 'B', fc: false, ap: false, apPlus: false },
  };

  assert.deepEqual(
    filterAndSortSongs(songs, { playStatus: 'played' }, records).map((s) => s.id),
    ['s1', 's2', 's3']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { playStatus: 'unplayed' }, records).map((s) => s.id),
    ['s4']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { playStatus: 'cleared' }, records).map((s) => s.id),
    ['s1', 's2']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { playStatus: 'failed' }, records).map((s) => s.id),
    ['s3']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { gradeFilter: 'SSS' }, records).map((s) => s.id),
    ['s1']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { gradeFilter: 'SS' }, records).map((s) => s.id),
    ['s2']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { gradeFilter: 'A_BELOW' }, records).map((s) => s.id),
    ['s3']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { gradeFilter: 'UNDER_SSS' }, records).map((s) => s.id),
    ['s2', 's3', 's4']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { lampFilter: 'apPlus' }, records).map((s) => s.id),
    ['s1']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { lampFilter: 'fc' }, records).map((s) => s.id),
    ['s1', 's2']
  );
  assert.deepEqual(
    filterAndSortSongs(songs, { lampFilter: 'no_fc' }, records).map((s) => s.id),
    ['s3', 's4']
  );
  assert.equal(
    countActiveFilters({ playStatus: 'cleared', gradeFilter: 'SSS', lampFilter: 'apPlus' }),
    3
  );
});

test('신규 기능 검증: 노트 표시 시간(ms), ヤネウラ 분리/another.json, Long Ver. 星章 제외, 신규 필터/정렬, 판정 인디케이터/오차 히스토그램', () => {
  // 1) 노트 표시 시간(ms): Hidden=0 vs Hidden=0.5 감소 확인
  const msFull = getEffectiveDisplayMs(6.0, 0, '3vp');
  const msHidden = getEffectiveDisplayMs(6.0, 0.5, '3vp');
  assert.equal(msFull, Math.round((7.4 / 6.0) * 1000));
  assert.ok(msHidden > 0 && msHidden < msFull);

  // 2) ヤネウラ(#901~#904, #9999) 이동 + another.json 파싱/배지 추출/#901~#904 채보 매핑 검증
  const masters = [
    { Id: 1, Name: 'ワナビスタ！', MusicCoverType: 'Original', IsLongVersion: false, VocalVersions: [{ Singer: 'ここな', Characters: [101] }] },
    { Id: 901, Name: '星の地図に軌跡を描いて', MusicCoverType: 'Original', IsLongVersion: false, VocalVersions: [{ Singer: 'All', Characters: [101, 201] }] },
    { Id: 904, Name: 'でん☆げき《もあ》ぶーーーーーすと！！！！！', MusicCoverType: 'Original', IsLongVersion: false, VocalVersions: [{ Singer: '電姫', Characters: [401] }] },
    { Id: 9999, Name: 'TUTORIAL', MusicCoverType: 'Original', IsLongVersion: false, VocalVersions: [{ Singer: 'Tutorial', Characters: [101] }] },
    { Id: 10005, Name: '悠久月華（Long Ver.）', MusicCoverType: 'Original', IsLongVersion: true, VocalVersions: [{ Singer: 'ラモーナ', Characters: [301] }] },
  ];
  const lives = [
    { MusicMasterId: 1, Difficulty: 'Stella', Level: 25 },
    { MusicMasterId: 901, Difficulty: 'Stella', Level: 27 },
    { MusicMasterId: 904, Difficulty: 'Olivier', Level: 106 },
    { MusicMasterId: 9999, Difficulty: 'Normal', Level: 5 },
    { MusicMasterId: 10005, Difficulty: 'Olivier', Level: 102 },
  ];
  const another = [
    { id: '20112', originalId: '904', name: '【お蔵入り】', level: [null, null, null, null, 36], singer: '' },
    { id: '20050', originalId: '1', name: '【狂】ワナビスタ！', level: [null, null, null, 29, null], singer: '' },
  ];
  const allM = buildCatalogFromMasters(masters, lives, `${ASSET_BASE_URL}/music`);
  const anSongs = buildAnotherSongs(another, masters, `${ASSET_BASE_URL}/music`);
  const { songs, yaneuraSongs } = splitCatalogAndYaneura(allM, anSongs);
  assert.deepEqual(songs.map((s) => s.musicId), [1, 10005]);
  assert.deepEqual(yaneuraSongs.map((s) => s.musicId), [904, 901, 9999, 20050]);
  // #904 OLIVIER는 20112/5.txt로 자동 매핑 + 단일 R2 WebP/MP3 규격으로 연결됨
  assert.ok(yaneuraSongs[0].difficulties[0].chartUrl.endsWith('/20112/5.txt'));
  assert.equal(yaneuraSongs[0].thumbUrl, `${ASSET_BASE_URL}/music/904/cover_thumb.webp`);
  assert.equal(yaneuraSongs[0].coverUrl, `${ASSET_BASE_URL}/music/904/cover.webp`);
  assert.equal(yaneuraSongs[0].audioUrl, `${ASSET_BASE_URL}/music/904/music.mp3`);
  assert.equal(yaneuraSongs[0].previewUrl, `${ASSET_BASE_URL}/music/904/musicpreview.mp3`);
  assert.equal(yaneuraSongs[0].missingRemoteMedia, false);
  assert.equal(yaneuraSongs[1].coverUrl, `${ASSET_BASE_URL}/music/901/cover.webp`);
  // #9999 TUTORIAL은 ヤネウラ로 이동 + TUTORIAL 배지 + 단일 R2 자켓/음원/채보 연결
  assert.equal(yaneuraSongs[2].yaneuraBadge.label, 'TUTORIAL');
  assert.equal(yaneuraSongs[2].coverUrl, `${ASSET_BASE_URL}/music/9999/cover.webp`);
  assert.equal(yaneuraSongs[2].difficulties[0].chartUrl, `${ASSET_BASE_URL}/music/9999/1.txt`);
  // 【狂】 배지 추출 + 깔끔한 곡명
  assert.equal(yaneuraSongs[3].yaneuraBadge.label, '狂');
  assert.equal(yaneuraSongs[3].title, 'ワナビスタ！');

  // 3) Long Ver. 악곡 星章 집계 제외 검증
  const prof = createEmptyProfile('LongCheck');
  recordPlayResult(
    prof,
    { id: 'sirius-10005', musicId: 10005, title: '悠久月華（Long Ver.）', isLongVersion: true },
    { id: 5, name: 'OLIVIER', level: 'II', rawLevel: 91 },
    { accuracy: 101.0, maxCombo: 500, totalNotes: 500, life: 1000, cleared: true, isFullCombo: true, isAllPerfect: true, isAllPerfectPlus: true, nonPerfectPlusCount: 0 }
  );
  const st = computePlayerStats(prof, [
    { id: 'sirius-10005', isLongVersion: true, difficulties: [{ id: 5, name: 'OLIVIER', level: 'II', rawLevel: 91 }] },
  ]);
  assert.equal(st.totalEarnedSeishou, 0);
  assert.equal(st.totalMaxSeishou, 0);
  assert.equal(st.olivierRecords.length, 0);

  // 4) 레이트 분석 가이드 & 星章 3조건 가이드 검증
  const rg = getRateProgressGuide(25, 100.60, true, 0);
  assert.equal(rg.nextRank.grade, 'SS+');
  assert.ok(rg.accPer001 > 0 && rg.accToNext001 > 0);
  const og = getOlivierGuideBreakdown(94, { internalLevel: 94, cleared: true, bestAccuracy: 100.5, fc: true, ap: false, minNonPerfectPlus: 25 });
  assert.equal(og.conditions.length, 3);
  assert.equal(og.conditions[1].current, 'FC');
  assert.equal(og.conditions[1].next, 'AP');
  assert.equal(og.conditions[2].next, '10개 이하');

  // 5) 신규 필터(곡 길이, 토글 playStatusSet/lampSet, 랭크 범위, 정렬) 검증
  const list = [
    { id: 'a', musicId: 1, title: 'Short AP', isLongVersion: false, troupe: { id: 'eden', order: 2 }, difficulties: [{ id: 4, name: 'STELLA', level: '25', rawLevel: 25 }] },
    { id: 'b', musicId: 2, title: 'Long FC', isLongVersion: true, troupe: { id: 'sirius', order: 1 }, difficulties: [{ id: 4, name: 'STELLA', level: '26', rawLevel: 26 }] },
  ];
  const recs = {
    'a:4': { cleared: true, bestAccuracy: 100.96, bestRate: 31.01, grade: 'SSS', fc: true, ap: true, apPlus: false },
    'b:4': { cleared: true, bestAccuracy: 100.55, bestRate: 0, grade: 'SS', fc: true, ap: false, apPlus: false },
  };
  assert.deepEqual(filterAndSortSongs(list, { lengthFilter: 'long' }, recs).map((s) => s.id), ['b']);
  assert.deepEqual(filterAndSortSongs(list, { minGrade: 'SS+', maxGrade: 'SSS' }, recs).map((s) => s.id), ['a']);
  assert.deepEqual(filterAndSortSongs(list, { lampSet: ['ap'] }, recs).map((s) => s.id), ['a']);
  assert.deepEqual(filterAndSortSongs(list, { sortBy: 'troupe_asc' }, recs).map((s) => s.id), ['b', 'a']);
  assert.deepEqual(filterAndSortSongs(list, { sortBy: 'accuracy_desc' }, recs).map((s) => s.id), ['a', 'b']);

  // 6) JudgeEngine AccuracyMode(+/-), VisibleJudgments 숨김, JudgeIndicator(ap/fc/normal), timingOffsetsMs
  const csv = '1.000,-1.0,10,4,3,0,0\n2.000,-1.0,10,4,3,0,0';
  const compiled = compileChart(parseChartCsv(csv, 0));
  const j = new JudgeEngine(compiled, {
    AutoPlay: false,
    AccuracyMode: 'up',
    JudgeIndicator: true,
    VisibleJudgments: { perfectPlus: false, perfect: true, great: true, good: true, bad: true, miss: true },
  });
  assert.equal(j.getDisplayAccuracyPercent(), 0);
  const tr = new PointerTracker();
  tr.down('f1', 5.0, 0, 0, 1.010); // +10ms -> P+ (숨김 대상)
  j.update(0.99, 1.010, tr.getAll());
  tr.endFrame();
  assert.equal(j.lastBanner, null); // P+ 숨김 적용됨!
  assert.equal(j.getIndicatorState(), 'apPlus');
  assert.equal(j.timingOffsetsMs.length, 1);
  assert.ok(Math.abs(j.timingOffsetsMs[0] - 10) < 0.2);
  assert.ok(Math.abs(j.getDisplayAccuracyPercent() - 50.5) < 0.01); // 0%부터 가산
});

test('플릭 판정 버그 수정(단일 플릭 선행탭 필수 / 롱노트 플릭 미처리 GREAT / 과거 이동량 오판 방지) 및 북마크·인디케이터·FAST/SLOW 모드 검증', () => {
  // 1) 단일 플릭(50): 선행 탭 없이 이미 누르고 있던 손가락을 움직여도 PERFECT+ 오판되면 안 됨 -> MISS
  const singleFlickCsv = '2.000,-1.0,50,4,3,0,0';
  const cSingle = compileChart(parseChartCsv(singleFlickCsv, 0));
  const jNoTap = new JudgeEngine(cSingle, { AutoPlay: false });
  const trHeld = new PointerTracker();
  trHeld.down('oldFinger', 5.0, 0, 0, 0.5);
  trHeld.move('oldFinger', 8.0, 0, 0, 0.8); // 과거에 크게 이동해둔 손가락(totalDxLane=3.0)
  trHeld.endFrame();
  jNoTap.update(1.98, 2.00, trHeld.getAll());
  jNoTap.update(2.00, 2.20, trHeld.getAll());
  assert.equal(jNoTap.counts.miss, 1);
  assert.equal(jNoTap.counts.perfectPlus, 0);

  // 2) 단일 플릭(50): 선행 탭 후 플릭 없이 떼면 GREAT
  const jTapOnly = new JudgeEngine(cSingle, { AutoPlay: false });
  const trTap = new PointerTracker();
  trTap.down('fTap', 5.0, 0, 0, 2.00);
  jTapOnly.update(1.99, 2.00, trTap.getAll());
  trTap.endFrame();
  trTap.up('fTap', 2.05);
  jTapOnly.update(2.00, 2.05, trTap.getAll());
  assert.equal(jTapOnly.counts.great, 1);

  // 3) 단일 플릭(50): 선행 탭 후 플릭 스와이프 -> PERFECT+
  const jTapFlick = new JudgeEngine(cSingle, { AutoPlay: false });
  const trFlick = new PointerTracker();
  trFlick.down('fOk', 5.0, 0, 0, 2.00);
  jTapFlick.update(1.99, 2.00, trFlick.getAll());
  trFlick.endFrame();
  trFlick.move('fOk', 5.8, 0, 0, 2.03);
  jTapFlick.update(2.00, 2.03, trFlick.getAll());
  assert.equal(jTapFlick.counts.perfectPlus, 1);

  // 4) 플릭 롱노트 내 SoundPurple(40): 홀드 유지 중 플릭 미처리 -> GREAT (절대 PERFECT+ 아님!)
  const purpleCsv = '2.000,-1.0,40,4,3,0,0';
  const cPurple = compileChart(parseChartCsv(purpleCsv, 0));
  const jPurpleHold = new JudgeEngine(cPurple, { AutoPlay: false });
  const trHold = new PointerTracker();
  trHold.down('h1', 5.0, 0, 0, 1.0);
  trHold.move('h1', 5.1, 0, 0, 1.5);
  trHold.endFrame();
  jPurpleHold.update(1.99, 2.00, trHold.getAll());
  jPurpleHold.update(2.00, 2.20, trHold.getAll());
  assert.equal(jPurpleHold.counts.great, 1);
  assert.equal(jPurpleHold.counts.perfectPlus, 0);

  // 5) FAST/SLOW 표시 방식 (ms / both / none) & 인디케이터(apPlus -> ap -> fc -> normal)
  const twoNotes = compileChart(parseChartCsv('1.0,-1.0,10,4,3,0,0\n2.0,-1.0,10,4,3,0,0', 0));
  const jBoth = new JudgeEngine(twoNotes, {
    AutoPlay: false,
    JudgeType: 0,
    FastSlowDisplayMode: 'both',
    JudgeIndicator: true,
  });
  const tMode = new PointerTracker();
  tMode.down('p1', 5.0, 0, 0, 1.032); // +32ms -> PERFECT (SLOW)
  jBoth.update(1.02, 1.032, tMode.getAll());
  tMode.endFrame();
  assert.equal(jBoth.lastBanner.fastSlow, 'SLOW +32ms');
  assert.equal(jBoth.getIndicatorState(), 'ap'); // PERFECT 1개 -> AP 유지 (not apPlus)
  tMode.down('p2', 5.0, 0, 0, 1.945); // -55ms -> GREAT (FAST)
  jBoth.update(1.94, 1.945, tMode.getAll());
  assert.equal(jBoth.lastBanner.fastSlow, 'FAST -55ms');
  assert.equal(jBoth.getIndicatorState(), 'fc'); // GREAT 발생 -> FC 유지

  // 6) 북마크 폴더 CRUD · 공유/불러오기 · 북마크 폴더 그룹핑
  const bm = createDefaultBookmarks();
  const f2 = addBookmarkFolder(bm, 'AP 목표');
  renameBookmarkFolder(bm, f2.id, 'AP 연습곡');
  toggleSongInBookmarkFolder(bm, f2.id, 's1');
  const shared = exportBookmarkFolderJson(f2);
  const bmTarget = createDefaultBookmarks();
  const importedCnt = importBookmarksJson(bmTarget, shared);
  assert.equal(importedCnt, 1);
  const bmFolders = groupSongsIntoFolders(
    [{ id: 's1', title: 'Song 1', difficulties: [{ id: 4, name: 'STELLA', level: '25', rawLevel: 25 }] }],
    'bookmark',
    'all',
    1,
    99,
    bmTarget.folders
  );
  assert.equal(bmFolders.find((f) => f.title === 'AP 연습곡')?.songs.length, 1);

  // 7) 星章 다음 구간 증가량(gain) 계산 검증
  const og = getOlivierGuideBreakdown(94, { internalLevel: 94, cleared: true, bestAccuracy: 99.0, fc: false, ap: false, minNonPerfectPlus: 40 });
  assert.ok(og.conditions[1].gain > 0);

  // 8) 판정별 FAST/SLOW 세부 집계(fastSlowByJudge) 검증
  const fsCsv = [
    '1.000,-1.0,10,4,3,0,0', // FAST -10ms -> P+
    '2.000,-1.0,10,4,3,0,0', // SLOW +12ms -> P+
    '3.000,-1.0,10,4,3,0,0', // FAST -32ms -> P
    '4.000,-1.0,10,4,3,0,0', // SLOW +55ms -> GR
    '5.000,-1.0,10,4,3,0,0', // FAST -85ms -> GO
    '6.000,-1.0,10,4,3,0,0', // SLOW +115ms -> B
  ].join('\n');
  const jFs = new JudgeEngine(compileChart(parseChartCsv(fsCsv, 0)), { AutoPlay: false });
  const trFs = new PointerTracker();
  const hits = [
    ['p1', 0.990],
    ['p2', 2.012],
    ['p3', 2.968],
    ['p4', 4.055],
    ['p5', 4.915],
    ['p6', 6.115],
  ];
  let prev = 0;
  for (const [id, t] of hits) {
    trFs.down(id, 5.0, 0, 0, t);
    jFs.update(prev, t, trFs.getAll());
    trFs.endFrame();
    trFs.up(id, t + 0.005);
    prev = t;
  }
  const fsSum = jFs.getSummary();
  assert.deepEqual(fsSum.fastSlowByJudge, {
    perfectPlus: { fast: 1, slow: 1 },
    perfect: { fast: 1, slow: 0 },
    great: { fast: 0, slow: 1 },
    good: { fast: 1, slow: 0 },
    bad: { fast: 0, slow: 1 },
  });
  assert.equal(fsSum.fastCount, 2); // P(1) + GO(1)
  assert.equal(fsSum.slowCount, 2); // GR(1) + B(1)

  // 9) 노트 종류별(TAP/CRITICAL/HOLD/FLICK) FAST/SLOW 상세 집계 검증
  const ntCsv = [
    '1.000,-1.0,10,1,2,0,0',   // TAP (FAST GREAT -55ms)
    '2.000,-1.0,20,4,2,0,0',   // CRITICAL (PERFECT+ 0ms)
    '3.000,-1.0,80,7,2,0,0',   // HOLD_START -> hold (FAST PERFECT -32ms)
    '3.000,4.000,100,7,2,0,0', // HOLD body -> hold (PERFECT+ 0ms)
    '5.000,-1.0,50,10,2,0,0',  // FLICK (MISS)
  ].join('\n');
  const jNt = new JudgeEngine(compileChart(parseChartCsv(ntCsv, 0)), { AutoPlay: false });
  const trNt = new PointerTracker();
  trNt.down('t1', 2.0, 0, 0, 0.945);
  jNt.update(0.94, 0.945, trNt.getAll());
  trNt.endFrame();
  trNt.up('t1', 0.95);
  trNt.down('t2', 5.0, 0, 0, 2.000);
  jNt.update(1.99, 2.000, trNt.getAll());
  trNt.endFrame();
  trNt.up('t2', 2.01);
  trNt.down('t3', 8.0, 0, 0, 2.968);
  jNt.update(2.96, 2.968, trNt.getAll());
  trNt.endFrame();
  jNt.update(3.98, 4.02, trNt.getAll());
  trNt.endFrame();
  trNt.up('t3', 4.03);
  jNt.update(4.03, 5.20, trNt.getAll());

  const ntSum = jNt.getSummary();
  assert.equal(ntSum.score, undefined);
  assert.equal(ntSum.noteTypeBreakdown.tap.fast.great, 1);
  assert.equal(ntSum.noteTypeBreakdown.critical.counts.perfectPlus, 1);
  assert.equal(ntSum.noteTypeBreakdown.hold.fast.perfect, 1);
  assert.equal(ntSum.noteTypeBreakdown.hold.counts.perfectPlus, 1);
  assert.equal(ntSum.noteTypeBreakdown.flick.counts.miss, 1);
  assert.equal(ntSum.noteTypeBreakdown.flick.slow.miss, 1);

  // 10) i18n (한/영/일) 번역 키 및 보간 검증
  assert.deepEqual(SUPPORTED_LANGS, ['ko', 'en', 'ja']);
  assert.equal(t('ko', 'lobby.heading'), '악곡 선택');
  assert.equal(t('en', 'lobby.heading'), 'Song Select');
  assert.equal(t('ja', 'lobby.heading'), '楽曲選択');
  assert.equal(t('en', 'lobby.loadMore', { n: 12 }), 'Load 12 more songs');

  // 11) 라이프 회복 배율(LifeRecoveryMultiplier) 검증
  const multCsv = '1.000,-1.0,10,1,3,0,0\n2.000,-1.0,10,1,3,0,0';
  const cMult = compileChart(parseChartCsv(multCsv, 0));
  const jMultOn = new JudgeEngine(cMult, { AutoPlay: false, LifeRecovery: true, LifeRecoveryMultiplier: 2.5 });
  jMultOn.update(0.9, 1.3, []); // MISS -80 -> 920
  assert.equal(jMultOn.life, 920);
  const trMult1 = new PointerTracker();
  trMult1.down('m1', 2.0, 0, 0, 2.0);
  jMultOn.update(1.99, 2.0, trMult1.getAll()); // PERFECT+ (10 * 2.5 = 25) -> 945
  assert.equal(jMultOn.life, 945);

  const jMultOff = new JudgeEngine(cMult, { AutoPlay: false, LifeRecovery: false, LifeRecoveryMultiplier: 2.5 });
  jMultOff.update(0.9, 1.3, []);
  const trMult2 = new PointerTracker();
  trMult2.down('m2', 2.0, 0, 0, 2.0);
  jMultOff.update(1.99, 2.0, trMult2.getAll()); // OFF -> 920
  assert.equal(jMultOff.life, 920);

  const multFailRows = [];
  for (let i = 1; i <= 14; i++) multFailRows.push(`${i}.000,-1.0,10,1,3,0,0`);
  const cMultFail = compileChart(parseChartCsv(multFailRows.join('\n'), 0));
  const jMultFail = new JudgeEngine(cMultFail, { AutoPlay: false, LifeRecovery: true, LifeRecoveryMultiplier: 5.0 });
  jMultFail.update(0, 13.5, []);
  assert.equal(jMultFail.failed, true);
  assert.equal(jMultFail.life, 0);
  const trMult3 = new PointerTracker();
  trMult3.down('m3', 2.0, 0, 0, 14.0);
  jMultFail.update(13.99, 14.0, trMult3.getAll());
  assert.equal(jMultFail.life, 0);
  assert.equal(jMultFail.failed, true);

  // 12) 전곡 난이도별 통계 집계 & PC 키 설정/레이블 검증
  const statSongs = [
    {
      id: 'st1',
      isLongVersion: false,
      difficulties: [
        { id: 1, name: 'NORMAL', level: '7', rawLevel: 7 },
        { id: 4, name: 'STELLA', level: '25', rawLevel: 25 },
      ],
    },
    {
      id: 'st2',
      isLongVersion: true,
      difficulties: [{ id: 4, name: 'STELLA', level: '27', rawLevel: 27 }],
    },
  ];
  const statRecords = {
    'st1:1': { cleared: true, bestAccuracy: 101.0, grade: 'SSS', fc: true, ap: true, apPlus: true },
    'st2:4': { cleared: false, bestAccuracy: 85.0, grade: 'C', fc: false, ap: false, apPlus: false },
  };
  const officialStats = computeDifficultyStats(statSongs, statRecords, { includeLong: false });
  assert.equal(officialStats.total.total, 2);
  assert.equal(officialStats.total.played, 1);
  assert.equal(officialStats.total.cleared, 1);
  assert.equal(officialStats.total.lamps.apPlus, 1);
  assert.equal(officialStats.total.grades.SSS, 1);
  assert.equal(officialStats.total.avgAccuracy, 101.0);
  const allStats = computeDifficultyStats(statSongs, statRecords, { includeLong: true });
  assert.equal(allStats.total.total, 3);
  assert.equal(allStats.total.lamps.fail, 1);
  assert.equal(allStats.total.grades.B_BELOW, 1);

  assert.equal(formatKeyLabel(' '), 'SPACE');
  assert.equal(formatKeyLabel('Escape'), 'ESC');
  assert.equal(formatKeyLabel('z'), 'Z');
  assert.equal(DEFAULT_OPTIONS.LaneKeys.length, LANE_KEYS.length);
  assert.equal(DEFAULT_OPTIONS.Shortcuts.pause, DEFAULT_SHORTCUTS.pause);
});

test('SoundEngine.getBgmChartTime()는 AudioContext running 상태에서만 차트 시간을 반환', () => {
  const sound = new SoundEngine();
  sound.isPlayingBgm = true;
  sound.bgmStartOffset = 12.5;
  sound.bgmStartCtxTime = 10.0;

  sound.ctx = { state: 'suspended', currentTime: 13.0 };
  assert.equal(sound.getBgmChartTime(), null);

  sound.ctx = { state: 'interrupted', currentTime: 13.0 };
  assert.equal(sound.getBgmChartTime(), null);

  sound.ctx = { state: 'running', currentTime: 13.0 };
  assert.equal(sound.getBgmChartTime(), 15.5);
});

test('SoundEngine.startPreview()는 document.hidden 상태에서 즉시 false 반환', async () => {
  const sound = new SoundEngine();
  const prevDoc = globalThis.document;
  const prevAudio = globalThis.Audio;
  let constructed = false;
  try {
    globalThis.document = { hidden: true };
    globalThis.Audio = function MockAudio() {
      constructed = true;
    };
    const ok = await sound.startPreview('https://example.com/preview.mp3');
    assert.equal(ok, false);
    assert.equal(constructed, false);
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = prevAudio;
  }
});

test('VideoOffsetMs 기본값 및 플릭 방향성 이펙트 메타데이터(onHitRing) 전달 검증', () => {
  assert.equal(DEFAULT_OPTIONS.VideoOffsetMs, 0);

  const tr = new PointerTracker();
  tr.down('f1', 3.0, 0, 0, 1.0);
  tr.move('f1', 4.2, 0, 0, 1.02);
  const resR = findScratchMotion(2, 4, 1, tr.getAll(), 0.25, false, null, 'f1');
  assert.equal(resR.swiped, true);
  assert.equal(resR.dir, 1);

  tr.down('f2', 8.0, 0, 0, 1.0);
  tr.move('f2', 6.8, 0, 0, 1.02);
  const resL = findScratchMotion(6, 9, -1, tr.getAll(), 0.25, false, null, 'f2');
  assert.equal(resL.swiped, true);
  assert.equal(resL.dir, -1);

  const csv = '1.000,-1.0,50,2,2,0,-1';
  const compiled = compileChart(parseChartCsv(csv, 0));
  const rings = [];
  const j = new JudgeEngine(
    compiled,
    { AutoPlay: true },
    { onHitRing: (lStart, lEnd, color, extra) => rings.push({ lStart, lEnd, color, extra }) }
  );
  j.update(0.99, 1.01, []);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].extra?.isFlick, true);
  assert.equal(rings[0].extra?.dir, -1);
});

test('난이도 전체+레벨 정렬 시 선택 난이도 전환 반영, 플릭 홀드 보라 틱 및 홀드 P+/GREAT/MISS 전용 판정 검증', () => {
  // 1) difficulty=all + sortBy=level 상태에서 activeDifficultyId에 따라 정렬 순서 갱신
  const songs = [
    {
      id: 'songA',
      musicId: 1,
      title: 'A',
      difficulties: [
        { id: 1, name: 'NORMAL', level: '10', rawLevel: 10 },
        { id: 4, name: 'STELLA', level: '20', rawLevel: 20 },
      ],
    },
    {
      id: 'songB',
      musicId: 2,
      title: 'B',
      difficulties: [
        { id: 1, name: 'NORMAL', level: '5', rawLevel: 5 },
        { id: 4, name: 'STELLA', level: '28', rawLevel: 28 },
      ],
    },
  ];
  const sortedNormal = filterAndSortSongs(songs, {
    difficulty: 'all',
    sortBy: 'level',
    sortOrder: 'asc',
    activeDifficultyId: 1,
  });
  assert.deepEqual(
    sortedNormal.map((s) => s.id),
    ['songB', 'songA']
  );

  const sortedStella = filterAndSortSongs(songs, {
    difficulty: 'all',
    sortBy: 'level',
    sortOrder: 'asc',
    activeDifficultyId: 4,
  });
  assert.deepEqual(
    sortedStella.map((s) => s.id),
    ['songA', 'songB']
  );

  // 2) 플릭 홀드(110) 내 Sound 틱(30)은 보라색(soundPurple)으로 분류
  const scratchHoldCsv = [
    '1.000,-1.0,82,3,3,0,0',
    '1.000,2.000,110,3,3,0,2',
    '1.500,-1.0,30,3,3,0,0',
    '3.000,-1.0,30,3,3,0,0', // 플릭 홀드 밖 일반 틱
  ].join('\n');
  const compiledScratch = compileChart(parseChartCsv(scratchHoldCsv, 0));
  const soundInside = compiledScratch.notes.find((n) => n.category === 'sound' && Math.abs(n.time - 1.5) < 0.01);
  const soundOutside = compiledScratch.notes.find((n) => n.category === 'sound' && Math.abs(n.time - 3.0) < 0.01);
  assert.equal(soundInside.isScratch, true);
  assert.equal(soundInside.palette, 'soundPurple');
  assert.equal(soundOutside.isScratch, false);
  assert.equal(soundOutside.palette, 'sound');

  // 3) 일반 홀드 조기 릴리즈(-80ms)는 원래대로 GOOD 판정 유지
  const normalHoldCsv = [
    '1.000,-1.0,80,3,3,0,0',
    '1.000,2.000,100,3,3,0,0',
    '1.500,-1.0,30,3,3,0,0',
  ].join('\n');
  const compiledHold = compileChart(parseChartCsv(normalHoldCsv, 0));
  const jHold = new JudgeEngine(compiledHold, { AutoPlay: false });
  const tr = new PointerTracker();
  tr.down('h1', 3.5, 0, 0, 1.0);
  jHold.update(0.99, 1.0, tr.getAll());
  tr.endFrame();
  jHold.update(1.49, 1.5, tr.getAll());
  tr.up('h1', 1.92); // 종점(2.00) 80ms 전 조기 릴리즈 -> GOOD
  jHold.update(1.91, 1.92, tr.getAll());
  assert.equal(jHold.counts.perfectPlus, 2);
  assert.equal(jHold.counts.good, 1);

  // 4) 플릭 노트 판정은 PERFECT+(처리 성공) / GREAT(누르기만 하고 플릭 X) / MISS(놓침)만 존재
  const flickOnlyCsv = [
    '1.000,-1.0,50,3,3,0,1',
    '2.000,-1.0,50,3,3,0,1',
    '3.000,-1.0,50,3,3,0,1',
  ].join('\n');
  const jFlick = new JudgeEngine(compileChart(parseChartCsv(flickOnlyCsv, 0)), { AutoPlay: false });
  const trF = new PointerTracker();
  // 1번 플릭: -80ms(0.92)에 탭 후 스와이프 -> PERFECT/GREAT/GOOD이 아니라 PERFECT+
  trF.down('f1', 3.5, 0, 0, 0.92);
  jFlick.update(0.91, 0.92, trF.getAll());
  trF.endFrame();
  trF.move('f1', 4.3, 0, 0, 0.95);
  jFlick.update(0.92, 0.95, trF.getAll());
  trF.up('f1', 0.96);
  trF.endFrame();
  // 2번 플릭: 누르기만 하고 뗌(플릭 X) -> GREAT
  trF.down('f2', 3.5, 0, 0, 2.0);
  jFlick.update(1.99, 2.0, trF.getAll());
  trF.endFrame();
  trF.up('f2', 2.05);
  jFlick.update(2.0, 2.05, trF.getAll());
  trF.endFrame();
  // 3번 플릭: 터치 없이 윈도우 경과 -> MISS
  jFlick.update(2.05, 3.3, trF.getAll());
  assert.equal(jFlick.counts.perfectPlus, 1);
  assert.equal(jFlick.counts.perfect, 0);
  assert.equal(jFlick.counts.great, 1);
  assert.equal(jFlick.counts.good, 0);
  assert.equal(jFlick.counts.bad, 0);
  assert.equal(jFlick.counts.miss, 1);

  // 5) 스크래치 홀드 미플릭 유지 종료는 GREAT
  const jScratch = new JudgeEngine(
    compileChart(parseChartCsv('1.0,-1.0,82,3,3,0,0\n1.0,2.0,110,3,3,0,2', 0)),
    { AutoPlay: false }
  );
  const tr2 = new PointerTracker();
  tr2.down('h2', 3.5, 0, 0, 1.0);
  jScratch.update(0.99, 1.0, tr2.getAll());
  tr2.endFrame();
  jScratch.update(1.99, 2.0, tr2.getAll());
  jScratch.update(2.0, 2.2, tr2.getAll());
  assert.equal(jScratch.counts.great, 1);
  assert.equal(jScratch.counts.perfectPlus, 1);

  // 6) 플릭 홀드(110) 내부 HoldEighth(900) 틱(예: 2번째 틱)도 보라색(soundPurple) 판정 이펙트를 사용하고 무음 처리
  const scratchEighthCsv = [
    '1.000,-1.0,82,3,3,0,0',
    '1.000,2.000,110,3,3,0,2',
    '1.250,-1.0,30,3,3,0,0', // 1번째 틱 (Sound)
    '1.500,-1.0,900,3,3,0,0', // 2번째 틱 (HoldEighth)
  ].join('\n');
  const compiledScratchEighth = compileChart(parseChartCsv(scratchEighthCsv, 0));
  const eighthInside = compiledScratchEighth.notes.find((n) => n.category === 'holdEighth');
  assert.equal(eighthInside.isScratch, true);
  assert.equal(eighthInside.palette, 'soundPurple');

  const pillars = [];
  const rings = [];
  const sfxCalls = [];
  const jEighth = new JudgeEngine(
    compiledScratchEighth,
    { AutoPlay: false },
    {
      onPillar: (_l0, _l1, color) => pillars.push(color),
      onHitRing: (_l0, _l1, color) => rings.push(color),
      onSFX: (type, t) => sfxCalls.push({ type, t }),
    }
  );
  const tr3 = new PointerTracker();
  tr3.down('h3', 4.0, 0, 0, 1.0);
  jEighth.update(0.99, 1.0, tr3.getAll());
  tr3.endFrame();
  jEighth.update(1.24, 1.25, tr3.getAll());
  const pillarsBeforeEighth = pillars.length;
  const ringsBeforeEighth = rings.length;
  const sfxBeforeEighth = sfxCalls.length;
  jEighth.update(1.49, 1.5, tr3.getAll());
  assert.equal(pillars.length, pillarsBeforeEighth + 1);
  assert.equal(rings.length, ringsBeforeEighth + 1);
  assert.deepEqual(pillars[pillars.length - 1], NOTE_PALETTES.soundPurple.pillarColor);
  assert.deepEqual(rings[rings.length - 1], NOTE_PALETTES.soundPurple.pillarColor);
  assert.notDeepEqual(pillars[pillars.length - 1], NOTE_PALETTES.hold.pillarColor);
  assert.equal(sfxCalls.length, sfxBeforeEighth); // HoldEighth 무음 유지
  assert.equal(jEighth.getSummary().noteTypeBreakdown.hold.counts.perfectPlus, 3); // Start(82) + Sound(30) + HoldEighth(900)
});

test('폴더 그룹핑: 레벨 및 극단 폴더 정렬이 오름차순/내림차순(sortOrder)을 반영', () => {
  const sampleSongs = [
    {
      id: 'a',
      musicId: 1,
      title: 'A',
      troupe: { id: 'sirius', name: 'シリウス', color: '#38bdf8', order: 1 },
      difficulties: [{ id: 3, name: 'EXTRA', level: '18', rawLevel: 18 }],
    },
    {
      id: 'b',
      musicId: 2,
      title: 'B',
      troupe: { id: 'eden', name: 'Eden', color: '#4ade80', order: 2 },
      difficulties: [{ id: 3, name: 'EXTRA', level: '25', rawLevel: 25 }],
    },
    {
      id: 'c',
      musicId: 3,
      title: 'C',
      troupe: { id: 'denki', name: '劇団電姫', color: '#fbbf24', order: 4 },
      difficulties: [{ id: 5, name: 'OLIVIER', level: 'V', rawLevel: 105 }],
    },
    {
      id: 'd',
      musicId: 4,
      title: 'D',
      troupe: { id: 'gingaza', name: '銀河座', color: '#f472b6', order: 3 },
      difficulties: [],
    },
  ];

  const lvAsc = groupSongsIntoFolders(sampleSongs, 'level', 'all', 1, 99, [], 'asc').map((f) => f.key);
  assert.deepEqual(lvAsc, ['lv:18', 'lv:25', 'lv:94', 'lv:none']);

  const lvDesc = groupSongsIntoFolders(sampleSongs, 'level', 'all', 1, 99, [], 'desc').map((f) => f.key);
  assert.deepEqual(lvDesc, ['lv:94', 'lv:25', 'lv:18', 'lv:none']);

  const trAsc = groupSongsIntoFolders(sampleSongs, 'troupe', 'all', 1, 99, [], 'asc').map((f) => f.key);
  assert.deepEqual(trAsc, ['troupe:sirius', 'troupe:eden', 'troupe:gingaza', 'troupe:denki']);

  const trDesc = groupSongsIntoFolders(sampleSongs, 'troupe', 'all', 1, 99, [], 'desc').map((f) => f.key);
  assert.deepEqual(trDesc, ['troupe:denki', 'troupe:gingaza', 'troupe:eden', 'troupe:sirius']);
});

test('채보 밀도 분석(computeChartDensityStats): 구간 기반 소수점 PEAK, 1노트 과대추정 방지 및 종류별 binBreakdown 검증', () => {
  // 1) 革命ダンス ヤネウラ EXTRA 케이스 (0.1724s 1노트, 곡 길이 124초)
  const oneNoteCompiled = compileChart(parseChartCsv('0.1724,-1.0,10,1,3,0,0', 0));
  const oneStats = computeChartDensityStats(oneNoteCompiled, 124, 36);
  assert.ok(oneStats.peakNps > 0 && oneStats.peakNps < 0.5);
  assert.equal(oneStats.peakNps.toFixed(1), '0.3');
  assert.ok(oneStats.avgNps < 0.05);
  assert.equal(oneStats.avgNps.toFixed(1), '0.0');
  assert.equal(oneStats.binBreakdown.length, 36);
  assert.equal(oneStats.binBreakdown[0].tap, 1);

  // 2) 일반 밀집 구간: 1구간 내 TAP 8 + CRIT 2 + FLICK 2, 70초 지점 HOLD 포함 -> 소수점 peakNps = max(bins), 종류별 집계
  const burstLines = [];
  for (let i = 0; i < 8; i++) {
    burstLines.push(`${(10 + i * 0.05).toFixed(4)},-1.0,10,${(i % 12) + 1},1,0,0`);
  }
  burstLines.push('10.4500,-1.0,20,1,2,0,0');
  burstLines.push('10.5000,-1.0,20,3,2,0,0');
  burstLines.push('10.5500,-1.0,50,5,2,3,0');
  burstLines.push('10.6000,-1.0,50,7,2,3,0');
  burstLines.push('70.0000,-1.0,10,1,1,0,0');
  const burstCompiled = compileChart(parseChartCsv(burstLines.join('\n'), 0));
  const burstStats = computeChartDensityStats(burstCompiled, 75, 36);
  const maxBin = Math.max(...burstStats.bins);
  assert.ok(Math.abs(burstStats.peakNps - maxBin) < 1e-9);
  assert.ok(!Number.isInteger(burstStats.peakNps));
  const peakIdx = burstStats.bins.indexOf(maxBin);
  assert.equal(burstStats.binBreakdown[peakIdx].tap, 8);
  assert.equal(burstStats.binBreakdown[peakIdx].crit, 2);
  assert.equal(burstStats.binBreakdown[peakIdx].flick, 2);

  // 3) 빈 채보
  const emptyStats = computeChartDensityStats({ notes: [] }, 120, 36);
  assert.equal(emptyStats.peakNps, 0);
  assert.equal(emptyStats.avgNps, 0);
  assert.equal(emptyStats.binBreakdown.length, 36);
});

test('AutoPlay 판정 텍스트 AUTO(연두색 위쪽 밝은 그라데이션), 틱 이펙트 플래그 및 커서 최적화 정합성 검증', () => {
  const csv = [
    '1.0,-1.0,10,1,2,0,0',
    '1.5,-1.0,82,4,2,0,0',
    '1.5,3.5,83,4,2,0,0',
    '2.0,-1.0,30,4,2,0,0',
    '2.5,-1.0,900,4,2,0,0',
    '3.0,-1.0,50,7,2,3,0',
  ].join('\n');
  const compiled = compileChart(parseChartCsv(csv, 0));

  // 1) AutoPlay: text === 'AUTO', 연두색 위쪽 밝은 그라데이션, 정확도 101.00% 유지
  const banners = [];
  const pillars = [];
  const rings = [];
  const autoEngine = new JudgeEngine(
    compiled,
    { AutoPlay: true, VisibleJudgments: { perfectPlus: false } },
    {
      onJudge: (_n, _m, _fs, banner) => banners.push(banner),
      onPillar: (lStart, lEnd, color, dur, opts) =>
        pillars.push({ lStart, lEnd, color, dur, opts }),
      onHitRing: (lStart, lEnd, color, extra) => rings.push({ lStart, lEnd, color, extra }),
    }
  );
  for (let t = 0.0; t <= 3.7; t += 0.05) {
    autoEngine.update(Math.max(0, t - 0.05), t, []);
  }
  const autoSummary = autoEngine.getSummary();
  assert.equal(autoSummary.accuracy, 101);
  assert.equal(autoSummary.counts.perfectPlus, compiled.judgedNoteCount);
  assert.ok(banners.length > 0);
  for (const b of banners) {
    assert.equal(b.text, 'AUTO');
    assert.equal(b.fastSlow, '');
    assert.deepEqual(b.gradStops, ['#f7fee7', '#bef264', '#4ade80']);
  }

  // 틱 이펙트 플래그 확인: Sound(30) 및 HoldEighth(900)에서 isTick 전달 및 색상 보존
  const tickRings = rings.filter((r) => r.extra?.isTick);
  assert.equal(tickRings.length, 2);
  assert.ok(tickRings.some((r) => r.extra?.isHoldEighth === true));
  assert.ok(tickRings.every((r) => Array.isArray(r.color) && r.color.length === 3));
  assert.ok(pillars.some((p) => p.opts?.isTick === true));

  // 2) 수동 모드 커서 최적화 + 되감기(rewind) 정합성: 미판정 노트 정확히 Miss/Hold 판정
  const manualEngine = new JudgeEngine(compiled, { AutoPlay: false }, {});
  manualEngine.update(0, 0.5, []);
  manualEngine.update(0.5, 2.0, []);
  // 되감기 시 커서 초기화로 이후 정상 진행 유지
  manualEngine.update(2.0, 0.4, []);
  manualEngine.update(0.4, 4.0, []);
  const manualSummary = manualEngine.getSummary();
  assert.equal(manualSummary.judgedCount, compiled.judgedNoteCount);
  assert.equal(manualSummary.counts.miss, compiled.judgedNoteCount);
});

test('플레이어 레이팅 · 성장 현재 구간 진행률 계산 (getTierProgressPercent & nextSeishouTier)', () => {
  const beginner = getRateTier(0);
  const gold = getRateTier(925);
  const goldPlus = getRateTier(950);
  const rainbow = getRateTier(1033);
  assert.equal(getTierProgressPercent(100, beginner, { min: 200 }), 50);
  assert.equal(getTierProgressPercent(925, gold, { min: 950 }), 50);
  assert.equal(goldPlus.id, 'gold_p');
  assert.equal(getTierProgressPercent(1033, rainbow, null), 100);

  const stats = computePlayerStats(createEmptyProfile(), []);
  assert.equal(stats.nextSeishouTier?.id, 'bronze');
  assert.equal(stats.nextSeishouTier?.min, 20);
});

test('SiriusChartViewer 스타일: 노트 팔레트(외곽 테두리·홀드 프로파일), BomSquare/BomFlare 메타데이터 및 TimingEffect 수명 검증', () => {
  assert.ok(NOTE_PALETTES.tap.outerColor);
  assert.ok(NOTE_PALETTES.critical.outerColor);
  assert.ok(NOTE_PALETTES.blue.outerColor);
  assert.ok(NOTE_PALETTES.flick.outerColor);
  assert.deepEqual(NOTE_PALETTES.hold.ribbonBaseRgb, [68, 212, 243]);
  assert.deepEqual(NOTE_PALETTES.scratchHold.ribbonBaseRgb, [180, 68, 243]);
  assert.equal(NOTE_PALETTES.scratchHold.endPalette, 'flick');

  const csv = [
    '1.0,-1.0,20,1,2,0,0',
    '1.5,-1.0,50,4,2,3,0',
    '2.0,3.0,100,7,2,0,0',
  ].join('\n');
  const compiled = compileChart(parseChartCsv(csv, 0));
  const rings = [];
  const banners = [];
  const engine = new JudgeEngine(
    compiled,
    { AutoPlay: true },
    {
      onHitRing: (_lS, _lE, _col, extra) => rings.push(extra),
      onJudge: (_n, _m, _fs, banner) => banners.push(banner),
    }
  );
  for (let t = 0; t <= 3.1; t += 0.05) {
    engine.update(Math.max(0, t - 0.05), t, []);
  }
  assert.ok(banners.length >= 3);
  assert.equal(banners[0].duration, 0.42);
  assert.equal(rings[0].isCritical, true);
  assert.equal(rings[0].keyMs, 1000);
  assert.equal(rings[1].isScratch, true);
  assert.equal(rings[1].isFlick, true);
  assert.equal(rings[2].isHoldEnd, true);
  assert.equal(rings[2].keyMs, 3000);
});

test('OLIVIER 星章(성장) 공식 및 가이드(최소 +1 목표·램프 FC+2·PERFECT 이하 100/75/50/30/10) 검증', () => {
  assert.deepEqual(OLIVIER_PRECISION_THRESHOLDS, [100, 75, 50, 30, 10]);

  // 달성률(rank=5 -> accMax=100, max=110)
  assert.equal(calculateOlivierAccSeishou(5, 100.95), 100);
  assert.equal(calculateOlivierAccSeishou(5, 100.70), 95);
  assert.equal(calculateOlivierAccSeishou(5, 100.75), 96);
  assert.equal(calculateOlivierAccSeishou(5, 100.00), 88);
  assert.equal(calculateOlivierAccSeishou(5, 100.10), 89);

  // 램프(FC +2, AP +5) & PERFECT 이하(100/75/50/30/10 각 +1)
  assert.equal(calculateOlivierLampSeishou({ cleared: true, fc: false, ap: false }), 0);
  assert.equal(calculateOlivierLampSeishou({ cleared: true, fc: true, ap: false }), 2);
  assert.equal(calculateOlivierLampSeishou({ cleared: true, fc: true, ap: true }), 5);
  assert.equal(calculateOlivierPrecisionSeishou(101, true), 0);
  assert.equal(calculateOlivierPrecisionSeishou(100, true), 1);
  assert.equal(calculateOlivierPrecisionSeishou(75, true), 2);
  assert.equal(calculateOlivierPrecisionSeishou(50, true), 3);
  assert.equal(calculateOlivierPrecisionSeishou(30, true), 4);
  assert.equal(calculateOlivierPrecisionSeishou(10, true), 5);

  // 미플레이(OLIVIER V=94): 달성률 +1 이상 목표, 램프 FC +2, PERFECT 이하 판정 100개 이하 +1
  const gEmpty = getOlivierGuideBreakdown(94, null);
  assert.equal(gEmpty.max, 110);
  assert.ok(gEmpty.conditions[0].gain >= 1);
  assert.equal(gEmpty.conditions[1].next, 'FC');
  assert.equal(gEmpty.conditions[1].gain, 2);
  assert.equal(gEmpty.conditions[2].label, 'PERFECT 이하 판정');
  assert.equal(gEmpty.conditions[2].next, '100개 이하');
  assert.equal(gEmpty.conditions[2].gain, 1);

  // 진행 단계별 검증: 100.00% -> 100.10%(+1), FC -> AP(+3), nonPP 90->75, 70->50, 40->30, 20->10, 10->최대
  const gMid = getOlivierGuideBreakdown(94, {
    cleared: true,
    bestAccuracy: 100.0,
    fc: true,
    ap: false,
    minNonPerfectPlus: 90,
  });
  assert.equal(gMid.conditions[0].next, '100.10% (S)');
  assert.equal(gMid.conditions[0].gain, 1);
  assert.equal(gMid.conditions[1].next, 'AP');
  assert.equal(gMid.conditions[1].gain, 3);
  assert.equal(gMid.conditions[2].next, '75개 이하');
  assert.equal(gMid.conditions[2].gain, 1);

  assert.equal(
    getOlivierGuideBreakdown(94, { cleared: true, bestAccuracy: 100.7, minNonPerfectPlus: 70 }).conditions[0].next,
    '100.75% (SS+)'
  );
  assert.equal(
    getOlivierGuideBreakdown(94, { cleared: true, bestAccuracy: 100.7, minNonPerfectPlus: 70 }).conditions[2].next,
    '50개 이하'
  );
  assert.equal(
    getOlivierGuideBreakdown(94, { cleared: true, bestAccuracy: 100.7, minNonPerfectPlus: 40 }).conditions[2].next,
    '30개 이하'
  );
  assert.equal(
    getOlivierGuideBreakdown(94, { cleared: true, bestAccuracy: 100.7, minNonPerfectPlus: 20 }).conditions[2].next,
    '10개 이하'
  );
  assert.equal(
    getOlivierGuideBreakdown(94, { cleared: true, bestAccuracy: 100.95, ap: true, minNonPerfectPlus: 10 }).isMax,
    true
  );
});

test('완화된 플릭 기준(0.21레인, 수직 스와이프, 역방향 후 순방향) 및 정지 유지 GREAT 검증', () => {
  // 1) 단일 플릭(50): 0.21레인 소폭 이동 -> PERFECT+
  const cSingle = compileChart(parseChartCsv('2.000,-1.0,50,4,3,0,0', 0));
  const jSmall = new JudgeEngine(cSingle, { AutoPlay: false });
  const trSmall = new PointerTracker();
  trSmall.down('p1', 5.0, 500, 500, 2.00);
  jSmall.update(1.99, 2.00, trSmall.getAll());
  trSmall.endFrame();
  trSmall.move('p1', 5.21, 518, 500, 2.02);
  jSmall.update(2.00, 2.02, trSmall.getAll());
  assert.equal(jSmall.counts.perfectPlus, 1);

  // 2) 무방향 플릭(50, scratchLength=0): 가로 이동 없이 위로 -22px 수직 플릭 -> PERFECT+
  const jVert = new JudgeEngine(cSingle, { AutoPlay: false });
  const trVert = new PointerTracker();
  trVert.down('p2', 5.0, 500, 500, 2.00);
  jVert.update(1.99, 2.00, trVert.getAll());
  trVert.endFrame();
  trVert.move('p2', 5.0, 500, 478, 2.02); // -22px / 85 = 0.258 >= 0.20
  jVert.update(2.00, 2.02, trVert.getAll());
  assert.equal(jVert.counts.perfectPlus, 1);

  // 3) 우측 방향 플릭(scratchLength=+1): 왼쪽으로 0.12 살짝 밀렸다가 오른쪽으로 0.20 이동 -> PERFECT+
  const cRight = compileChart(parseChartCsv('2.000,-1.0,50,4,3,0,1', 0));
  const jBounce = new JudgeEngine(cRight, { AutoPlay: false });
  const trBounce = new PointerTracker();
  trBounce.down('p3', 5.0, 500, 500, 2.00);
  jBounce.update(1.99, 2.00, trBounce.getAll());
  trBounce.endFrame();
  trBounce.move('p3', 4.88, 490, 500, 2.01);
  jBounce.update(2.00, 2.01, trBounce.getAll());
  assert.equal(jBounce.counts.perfectPlus, 0);
  trBounce.endFrame();
  trBounce.move('p3', 5.08, 507, 500, 2.03); // 4.88 -> 5.08 (+0.20)
  jBounce.update(2.01, 2.03, trBounce.getAll());
  assert.equal(jBounce.counts.perfectPlus, 1);

  // 4) 정지 유지(이동량 0) 후 떼기 -> 여전히 GREAT
  const jStill = new JudgeEngine(cSingle, { AutoPlay: false });
  const trStill = new PointerTracker();
  trStill.down('p4', 5.0, 500, 500, 2.00);
  jStill.update(1.99, 2.00, trStill.getAll());
  trStill.endFrame();
  trStill.up('p4', 2.04);
  jStill.update(2.00, 2.04, trStill.getAll());
  assert.equal(jStill.counts.great, 1);
  assert.equal(jStill.counts.perfectPlus, 0);
});

test('홀드 플릭(SoundPurple 40 / ScratchHoldEnd 110) 조기 처리 시 미리 사라지지 않고 노트 타이밍에 판정', () => {
  // 1) SoundPurple(40): -80ms(1.92s) 조기 스와이프 후 손가락을 떼어도 1.99s까지 미판정 유지, 2.00s에 PERFECT+
  const cPurple = compileChart(parseChartCsv('2.000,-1.0,40,4,3,0,0', 0));
  const purpleNote = cPurple.notes.find((n) => n.category === 'soundPurple');
  const purpleRings = [];
  const jPurple = new JudgeEngine(
    cPurple,
    { AutoPlay: false },
    { onHitRing: (_l0, _l1, _color, extra) => purpleRings.push(extra) }
  );
  const trP = new PointerTracker();
  trP.down('hp', 5.0, 500, 500, 1.85);
  jPurple.update(1.84, 1.85, trP.getAll());
  trP.endFrame();
  trP.move('hp', 5.25, 521, 500, 1.92); // -80ms 조기 플릭
  jPurple.update(1.85, 1.92, trP.getAll());
  trP.endFrame();
  trP.up('hp', 1.94); // 조기 플릭 후 손 뗌
  jPurple.update(1.92, 1.95, trP.getAll());
  assert.equal(jPurple.states.get(purpleNote.id).judged, false);
  assert.equal(jPurple.counts.perfectPlus, 0);
  assert.equal(purpleRings.length, 0);
  trP.endFrame();
  jPurple.update(1.95, 1.99, trP.getAll());
  assert.equal(jPurple.states.get(purpleNote.id).judged, false);
  assert.equal(jPurple.counts.perfectPlus, 0);

  jPurple.update(1.99, 2.00, trP.getAll());
  assert.equal(jPurple.states.get(purpleNote.id).judged, true);
  assert.equal(jPurple.counts.perfectPlus, 1);
  assert.equal(jPurple.timingOffsetsMs[0], 0);
  assert.equal(purpleRings[0]?.isFlick, true);

  // 2) ScratchHoldEnd(110): -80ms(1.92s) 조기 스와이프 후 손가락을 떼어도 1.99s까지 holding 유지, 2.00s에 PERFECT+
  const cScratch = compileChart(parseChartCsv('1.0,-1.0,82,3,3,0,0\n1.0,2.0,110,3,3,0,2', 0));
  const holdNote = cScratch.notes.find((n) => n.category === 'hold');
  const jScratch = new JudgeEngine(cScratch, { AutoPlay: false });
  const trS = new PointerTracker();
  trS.down('hs', 4.0, 400, 500, 1.00);
  jScratch.update(0.99, 1.00, trS.getAll());
  trS.endFrame();
  trS.move('hs', 4.25, 421, 500, 1.92); // -80ms 조기 플릭
  jScratch.update(1.88, 1.92, trS.getAll());
  trS.endFrame();
  trS.up('hs', 1.94);
  jScratch.update(1.92, 1.95, trS.getAll());
  assert.equal(jScratch.states.get(holdNote.id).judged, false);
  assert.equal(jScratch.states.get(holdNote.id).holding, true);
  assert.equal(jScratch.activeHoldIds.has(holdNote.id), true);
  trS.endFrame();
  jScratch.update(1.95, 1.99, trS.getAll());
  assert.equal(jScratch.states.get(holdNote.id).judged, false);
  assert.equal(jScratch.states.get(holdNote.id).holding, true);

  jScratch.update(1.99, 2.00, trS.getAll());
  assert.equal(jScratch.states.get(holdNote.id).judged, true);
  assert.equal(jScratch.activeHoldIds.has(holdNote.id), false);
  assert.equal(jScratch.counts.perfectPlus, 2); // 홀드 시작(82) + 홀드 플릭 끝(110)

  // 3) 지각 플릭(+40ms): 윈도우 내에서는 즉시 PERFECT+ 처리
  const jLate = new JudgeEngine(cScratch, { AutoPlay: false });
  const trL = new PointerTracker();
  trL.down('hl', 4.0, 400, 500, 1.00);
  jLate.update(0.99, 1.00, trL.getAll());
  trL.endFrame();
  trL.move('hl', 4.25, 421, 500, 2.04);
  jLate.update(1.99, 2.04, trL.getAll());
  assert.equal(jLate.states.get(holdNote.id).judged, true);
  assert.equal(jLate.counts.perfectPlus, 2);
});

test('스플릿 퇴장 시간 단축(0.10s), ヤネウラ 다중 난이도 레벨 폴더 분할 및 필터 전체 기본값 검증', () => {
  assert.equal(SIRIUS_CONSTANTS.splitLineAnimationEnd, 0.10);

  const yaneuraSongs = [
    {
      id: 'yan-multi',
      title: 'ヤネウラ Multi',
      coverType: 'Original',
      difficulties: [
        { id: 3, name: 'EXTRA', level: '0', rawLevel: 0, color: '#f43f7e' },
        { id: 5, name: 'OLIVIER', level: 'I', rawLevel: 90, color: '#111827' },
      ],
    },
  ];

  // splitMultiDiffInLevel=true -> EXTRA Lv.0, OLIVIER I 각각 표시
  const splitFolders = groupSongsIntoFolders(yaneuraSongs, 'level', 'all', 0, 99, [], 'asc', true);
  assert.deepEqual(
    splitFolders.map((f) => f.title),
    ['EXTRA Lv.0', 'OLIVIER I']
  );
  assert.equal(splitFolders[0].songs[0]._folderDiff.id, 3);
  assert.equal(splitFolders[1].songs[0]._folderDiff.id, 5);

  // splitMultiDiffInLevel=false (기본값) -> 단일 대표 난이도 유지
  const defaultFolders = groupSongsIntoFolders(yaneuraSongs, 'level', 'all', 0, 99, [], 'asc', false);
  assert.equal(defaultFolders.length, 1);

  // playStatusSet=[], lampSet=[] 기본값은 전체 곡 매칭, coverType 필터 정상 동작
  const mixed = [
    { id: 'o1', coverType: 'Original', difficulties: [{ id: 4, name: 'STELLA', level: '25', rawLevel: 25 }] },
    { id: 'c1', coverType: 'Cover', difficulties: [{ id: 4, name: 'STELLA', level: '25', rawLevel: 25 }] },
  ];
  assert.equal(filterAndSortSongs(mixed, { playStatusSet: [], lampSet: [], coverType: 'all' }, {}).length, 2);
  assert.deepEqual(
    filterAndSortSongs(mixed, { coverType: 'Cover' }, {}).map((s) => s.id),
    ['c1']
  );
});

test('성장 음표 컷(20~98%), 공식 레이팅 색상 구간(200~1000) 및 첫접속/OLIVIER 가이드 다국어 검증', () => {
  // 성장(星章) 13단계 경계값 검증
  assert.equal(getSeishouTier(0).id, 'base');
  assert.equal(getSeishouTier(19.99).id, 'base');
  assert.equal(getSeishouTier(20).id, 'bronze');
  assert.equal(getSeishouTier(30).id, 'bronze_p');
  assert.equal(getSeishouTier(40).id, 'bronze_pp');
  assert.equal(getSeishouTier(50).id, 'silver');
  assert.equal(getSeishouTier(60).id, 'silver_p');
  assert.equal(getSeishouTier(70).id, 'silver_pp');
  assert.equal(getSeishouTier(75).id, 'gold');
  assert.equal(getSeishouTier(80).id, 'gold_p');
  assert.equal(getSeishouTier(85).id, 'gold_pp');
  assert.equal(getSeishouTier(90).id, 'rainbow');
  assert.equal(getSeishouTier(95).id, 'rainbow_p');
  assert.equal(getSeishouTier(97.99).id, 'rainbow_p');
  assert.equal(getSeishouTier(98).id, 'rainbow_pp');
  assert.equal(getSeishouTier(100).id, 'rainbow_pp');

  // 공식 플레이어 레이팅 주요 색상 구간 검증
  assert.equal(getRateTier(0).id, 'white');
  assert.equal(getRateTier(200).id, 'green');
  assert.equal(getRateTier(250).id, 'green_grad');
  assert.equal(getRateTier(500).id, 'purple');
  assert.equal(getRateTier(600).id, 'pink');
  assert.equal(getRateTier(700).id, 'red');
  assert.equal(getRateTier(800).id, 'bronze');
  assert.equal(getRateTier(850).id, 'silver');
  assert.equal(getRateTier(900).id, 'gold');
  assert.equal(getRateTier(950).id, 'gold_p');
  assert.equal(getRateTier(1000).id, 'rainbow');

  // OLIVIER 가이드 메타데이터 & 다국어(en/ja) 키 검증
  const og = getOlivierGuideBreakdown(94, null);
  assert.equal(og.conditions[0].id, 'accuracy');
  assert.equal(og.conditions[1].id, 'lamp');
  assert.equal(og.conditions[2].id, 'precision');
  assert.equal(t('en', 'onboarding.confirm'), 'Got it, Start!');
  assert.equal(t('ja', 'onboarding.confirm'), '確認してはじめる');
  assert.equal(t('en', 'insight.olPrecLabel'), 'PERFECT & below');
  assert.equal(t('ja', 'insight.olPrecLabel'), 'PERFECT以下判定');
  assert.equal(t('en', 'options.legalPrivacyTitle'), 'Privacy Policy');
  assert.equal(t('ja', 'options.legalCopyrightTitle'), '著作権表示');
});

test('플레이어 레이팅/성장 탭별 램프 분리 집계, ヤネウラ 선택 난이도 정렬, 옵션 다국어 정리 검증', () => {
  const prof = createEmptyProfile();
  prof.records = {
    '101:4': {
      songId: '101',
      diffId: 4,
      isOlivier: false,
      isLongVersion: false,
      isYaneura: false,
      internalLevel: 26.0,
      bestAccuracy: 100.5,
      bestRate: 30.2,
      cleared: true,
      fc: true,
      ap: true,
      apPlus: false,
    },
    '102:3': {
      songId: '102',
      diffId: 3,
      isOlivier: false,
      isLongVersion: false,
      isYaneura: false,
      internalLevel: 20.0,
      bestAccuracy: 98.0,
      bestRate: 21.0,
      cleared: true,
      fc: true,
      ap: false,
      apPlus: false,
    },
    '103:5': {
      songId: '103',
      diffId: 5,
      isOlivier: true,
      isLongVersion: false,
      isYaneura: false,
      internalLevel: 94,
      bestAccuracy: 100.8,
      cleared: true,
      fc: true,
      ap: true,
      apPlus: true,
      minNonPerfectPlus: 0,
    },
    '104:4': {
      songId: '104',
      diffId: 4,
      isOlivier: false,
      isLongVersion: true,
      isYaneura: false,
      internalLevel: 25.0,
      bestAccuracy: 101.0,
      cleared: true,
      fc: true,
      ap: true,
      apPlus: true,
    },
  };
  const stats = computePlayerStats(prof, []);
  assert.deepEqual(stats.ratingCounts, { played: 2, fc: 2, ap: 1, apPlus: 0 });
  assert.deepEqual(stats.seishouCounts, { played: 1, fc: 1, ap: 1, apPlus: 1 });

  // ヤネウラ 다중 난이도 곡 정렬 시 현재 선택 난이도 즉시 반영
  const yaneuraSongs = [
    {
      id: 'y1',
      musicId: 1,
      isYaneura: true,
      difficulties: [
        { id: 1, name: 'NORMAL', level: '5', rawLevel: 5 },
        { id: 4, name: 'STELLA', level: '28', rawLevel: 28 },
      ],
    },
    {
      id: 'y2',
      musicId: 2,
      isYaneura: true,
      difficulties: [{ id: 3, name: 'EXTRA', level: '20', rawLevel: 20 }],
    },
  ];
  const sortedByNormal = filterAndSortSongs(
    yaneuraSongs,
    { sortBy: 'level', sortOrder: 'asc', selectedSongId: 'y1', selectedDiffId: 1 },
    {}
  );
  assert.deepEqual(sortedByNormal.map((s) => s.id), ['y1', 'y2']);

  const sortedByStella = filterAndSortSongs(
    yaneuraSongs,
    { sortBy: 'level', sortOrder: 'asc', selectedSongId: 'y1', selectedDiffId: 4 },
    {}
  );
  assert.deepEqual(sortedByStella.map((s) => s.id), ['y2', 'y1']);

  // 옵션 명칭 정리 및 병합 불러오기 줄바꿈 키 검증
  assert.equal(t('ko', 'options.splitRandom'), '스플릿 랜덤');
  assert.equal(t('ja', 'options.splitRandom'), 'スプリットランダム');
  assert.equal(t('ko', 'options.splitLine'), '스플릿 이펙트 투명도');
  assert.equal(t('en', 'options.splitLine'), 'Split Effect Opacity');
  assert.equal(t('ja', 'options.splitLine'), 'スプリットエフェクト不透明度');
  assert.ok(t('ko', 'options.projModelHelp').length > 0);
  assert.ok(t('en', 'options.projModelHelp').length > 0);
  assert.ok(t('ja', 'options.projModelHelp').length > 0);
  assert.equal(t('ko', 'profile.importMergeMain'), '병합 불러오기');
  assert.equal(t('ko', 'profile.importMergeSub'), '(높은 기록 유지)');
  assert.equal(t('en', 'profile.importMergeMain'), 'Merge Import');
  assert.equal(t('ja', 'profile.importMergeMain'), '統合して読込');
});

test('해상도/120FPS 옵션 기본값, 레인 외곽 터치 키빔 클램프, 로드 전 가로화면 판정 및 낙하 설명 검증', () => {
  // 1. 해상도 DPR 매핑 & 기본값
  assert.equal(DEFAULT_OPTIONS.RenderResolution, 'auto');
  assert.equal(DEFAULT_OPTIONS.HighFpsMode, false);
  assert.equal(getResolutionMaxDpr('auto'), 1.75);
  assert.equal(getResolutionMaxDpr('auto', { lightweight: true }), 1.25);
  assert.equal(getResolutionMaxDpr('low'), 1.0);
  assert.equal(getResolutionMaxDpr('medium'), 1.5);
  assert.equal(getResolutionMaxDpr('high'), 2.0);
  assert.equal(getResolutionMaxDpr('unknown'), 1.5);

  // 2. 레인 바깥쪽 터치 시 0/11 레인 클램프
  assert.equal(clampLaneIndex(-0.8), 0);
  assert.equal(clampLaneIndex(12.6), 11);
  assert.equal(clampLaneIndex(5.3), 5);
  const pt = new PointerTracker();
  pt.down('left-outer', -0.9, -20, 480, 1.0);
  pt.down('right-outer', 12.7, 1140, 480, 1.0);
  const active = pt.getActiveLanes();
  assert.equal(active.has(0), true);
  assert.equal(active.has(11), true);

  // 3. 페이지 로드 전 가로화면 전환 시 stale screen.orientation.type='portrait-primary' 무시
  assert.equal(
    resolveIsPortraitOrientation({
      touchOnly: true,
      width: 844,
      height: 390,
      screenType: 'portrait-primary',
      legacyOrientation: 0,
      mediaLandscape: true,
    }),
    false
  );
  // 실제 세로화면이면 portrait=true
  assert.equal(
    resolveIsPortraitOrientation({
      touchOnly: true,
      width: 390,
      height: 844,
      screenType: 'portrait-primary',
      legacyOrientation: 0,
      mediaLandscape: false,
    }),
    true
  );

  // 4. i18n 키 및 Sirius 맥락 제거된 간략 낙하 설명 확인
  for (const lang of SUPPORTED_LANGS) {
    assert.ok(t(lang, 'options.resolution').length > 0);
    assert.ok(t(lang, 'options.highFpsMode').length > 0);
  }
  assert.equal(t('ko', 'options.projModelHelp').includes('Sirius'), false);
  assert.equal(t('en', 'options.projModelHelp').includes('Sirius'), false);
  assert.equal(t('ja', 'options.projModelHelp').includes('Sirius'), false);
});

test('마스터 음량 · 개별 타격음 토글 및 다국어 문구 정리/신규 키 검증', () => {
  // 1. SoundEngine 마스터 음량 & 개별 타격음 ON/OFF
  assert.equal(DEFAULT_OPTIONS.MasterVolume, 1.0);
  assert.deepEqual(DEFAULT_OPTIONS.SfxEnabled, {
    tap: true,
    critical: true,
    flick: true,
    hold: true,
    sound: true,
    stage: true,
  });

  const se = new SoundEngine();
  se.setMasterVolume(0.5);
  se.setBgmVolume(0.8);
  se.setSfxVolume(0.6);
  assert.ok(Math.abs(se.getEffectiveBgmVolume() - 0.4) < 1e-9);
  assert.ok(Math.abs(se.getEffectiveSfxVolume() - 0.3) < 1e-9);

  se.setSfxEnabledMap({ flick: false, hold: false });
  assert.equal(se.sfxEnabled.flick, false);
  assert.equal(se.sfxEnabled.hold, false);
  assert.equal(se.sfxEnabled.tap, true);
  // ensureContext 없는 환경에서도 playHit가 안전하게 조기 반환/동작
  se.playHit('scratch');
  se.playHit('scratch', { force: true });

  // 2. 코멘트 반영 문구 및 신규 키 검증
  assert.equal(t('ko', 'options.serviceDesc1').includes('12레인'), false);
  assert.equal(t('ko', 'options.projModelHelp').includes('\n'), true);
  assert.equal(t('en', 'options.projModelHelp').includes('\n'), true);
  assert.equal(t('ja', 'options.projModelHelp').includes('\n'), true);
  assert.equal(t('ko', 'profile.resetDesc'), '브라우저의 모든 플레이 기록을 삭제합니다.');
  assert.equal(t('ko', 'profile.confirmReset'), '브라우저의 모든 플레이 기록을 삭제할까요?');
  assert.equal(t('ko', 'liveOpt.desc'), '변경 사항을 적용할 방법을 선택해주세요.');
  for (const lang of SUPPORTED_LANGS) {
    assert.ok(t(lang, 'options.masterVol').length > 0);
    assert.ok(t(lang, 'options.sfxDetailSummary').length > 0);
    assert.ok(t(lang, 'pauseConfirm.restartTitle').length > 0);
    assert.ok(t(lang, 'pauseConfirm.exitTitle').length > 0);
    assert.ok(t(lang, 'insight.tabChart').length > 0);
    assert.ok(t(lang, 'insight.tabRate').length > 0);
    assert.ok(t(lang, 'common.yes').length > 0);
    assert.ok(t(lang, 'common.no').length > 0);
  }
});

test('미기록 곡 레이트 가이드(C 80.00%, 구간 미지정) 검증', () => {
  const unrec = getRateProgressGuide(20, 0, false, 0);
  assert.equal(unrec.hasRecord, false);
  assert.equal(unrec.currentGrade, '미기록');
  assert.equal(unrec.bracketLabel, null);
  assert.equal(unrec.accPer001, 0);
  assert.equal(unrec.nextRank?.grade, 'C');
  assert.equal(unrec.nextRank?.acc, 80);
  assert.equal(unrec.nextStepRate, unrec.nextRank?.targetRate);
  assert.equal(unrec.accToNext001, 80);

  const lowClear = getRateProgressGuide(20, 72.5, true, 0);
  assert.equal(lowClear.hasRecord, true);
  assert.equal(lowClear.bracketLabel, null);
  assert.equal(lowClear.nextRank?.grade, 'C');
  assert.equal(lowClear.nextRank?.acc, 80);
  assert.ok(Math.abs(lowClear.accToNext001 - 7.5) < 1e-6);
  assert.equal(DEFAULT_OPTIONS.LobbyPreviewWidget, 'chart');
});

test('성능 최적화 및 아키텍처 불변 검증 (LRU, XSS 이스케이프, shadowBlur/setInterval 0건, 모듈 분리, 경량 플릭/AutoSFX)', () => {
  // 1. LruCache 축출 및 보호 콜백 검증
  let protectedKey = 'k2';
  const lru = new LruCache(2, (_v, k) => k === protectedKey);
  lru.set('k1', 1);
  lru.set('k2', 2);
  lru.set('k3', 3); // k1 축출 (k2 보호)
  assert.equal(lru.has('k1'), false);
  assert.equal(lru.has('k2'), true);
  assert.equal(lru.has('k3'), true);
  assert.equal(lru.size, 2);

  // SoundEngine.bgmCache 상한 <= 3 확인
  const se = new SoundEngine();
  assert.equal(se.bgmCache.maxEntries, 3);
  se.bgmCache.set('a', { id: 'a' });
  se.bgmCache.set('b', { id: 'b' });
  se.bgmCache.set('c', { id: 'c' });
  se.bgmCache.set('d', { id: 'd' });
  assert.ok(se.bgmCache.size <= 3);

  // 2. escapeHtml XSS 방어 검증
  const xss = '<img src=x onerror=alert(1)><b>TEST</b>&"\'';
  assert.equal(
    escapeHtml(xss),
    '&lt;img src=x onerror=alert(1)&gt;&lt;b&gt;TEST&lt;/b&gt;&amp;&quot;&#39;'
  );

  // 3. 정적 소스 검증: renderer shadowBlur=0, audio setInterval=0, app.js <= 500줄
  const rendererSrc = fs.readFileSync('src/renderer.js', 'utf8');
  assert.equal((rendererSrc.match(/ctx\.shadowBlur/g) || []).length, 0);
  const audioSrc = fs.readFileSync('src/audio.js', 'utf8');
  assert.equal((audioSrc.match(/\bsetInterval\b/g) || []).length, 0);
  const appLines = fs.readFileSync('src/app.js', 'utf8').split(/\r?\n/).length;
  assert.ok(appLines <= 500, `app.js line count ${appLines} > 500`);

  // 4. computeNoteGeometryInto == computeNoteGeometry 정합성
  const metrics = getStageMetrics(1254, 720, 1.0);
  const geomParams = {
    lane: 3,
    width: 2,
    u: 0.42,
    thickness: 5,
    metrics,
    projectionModel: '3vp',
    enableLift: true,
    hiddenPercent: 0,
    horizontalGapLanes: 0.16,
  };
  const gAlloc = computeNoteGeometry(geomParams);
  const gBuf = createNoteGeometryBuffer();
  const gInto = computeNoteGeometryInto(geomParams, gBuf);
  assert.ok(gAlloc && gInto);
  assert.ok(Math.abs(gAlloc.center.x - gInto.center.x) < 1e-9);
  assert.ok(Math.abs(gAlloc.center.y - gInto.center.y) < 1e-9);
  assert.ok(Math.abs(gAlloc.bodyQuad[0].x - gInto.bodyQuad[0].x) < 1e-9);
  assert.ok(Math.abs(gAlloc.bodyQuad[2].y - gInto.bodyQuad[2].y) < 1e-9);

  // 5. PointerTracker.clearPointerStarted 격리 + JudgeEngine.updateFlicksOnly & AutoSFX 80ms look-ahead
  const pt = new PointerTracker();
  pt.down('p1', 2.5, 400, 600, 1.0);
  pt.down('p2', 6.5, 700, 600, 1.0);
  pt.clearPointerStarted('p1');
  assert.equal(pt.pointers.get('p1').started, false);
  assert.equal(pt.pointers.get('p2').started, true);

  const sfxCalls = [];
  const flickChart = compileChart(
    parseChartCsv('1.0,1,4,5,0,0,0,0,0,0\n1.06,1,7,8,0,0,0,0,0,0')
  );
  const je = new JudgeEngine(
    flickChart,
    { ...DEFAULT_OPTIONS, AutoSFX: true },
    { onSFX: (sfxType, noteTime, delaySec) => sfxCalls.push({ sfxType, noteTime, delaySec }) }
  );
  je.update(0.99, 1.0, []);
  // 1.00 및 1.06(80ms look-ahead 이내) 모두 예약되어야 함
  assert.equal(sfxCalls.length, 2);
  assert.ok(sfxCalls[1].delaySec > 0.05);
});

test('resource optimization helpers (direct WebP pass-through, static API guard, parallel SFX/BGM, index.html cleanup)', async () => {
  // 1. 사전 변환 WebP 직접 패스스루 확인 (Netlify Image CDN 미사용)
  const songObj = {
    thumbUrl: 'https://assets.yourdomain.com/music/1001/cover_thumb.webp',
    coverUrl: 'https://assets.yourdomain.com/music/1001/cover.webp',
    bgUrl: 'https://assets.yourdomain.com/music/1001/background.webp',
  };
  assert.equal(getSongRowThumbUrl(songObj), songObj.thumbUrl);
  assert.equal(getPlayBackgroundUrl(songObj.bgUrl), songObj.bgUrl);
  assert.equal(getOptimizedCoverUrl(songObj.coverUrl), songObj.coverUrl);
  assert.equal(getSongRowThumbUrl('blob:https://example.com/123'), 'blob:https://example.com/123');

  // 2. 로컬 전용 API 가드
  assert.equal(supportsLocalBackendApi({ protocol: 'http:', hostname: '127.0.0.1', port: '4173' }), true);
  assert.equal(supportsLocalBackendApi({ protocol: 'http:', hostname: 'localhost', port: '4173' }), true);
  assert.equal(supportsLocalBackendApi({ protocol: 'http:', hostname: '127.0.0.1', search: '?useLocalApi=0' }), false);
  assert.equal(supportsLocalBackendApi({ protocol: 'https:', hostname: 'yumesute-test.netlify.app', port: '' }), false);

  // 3. index.html 초기 로드 최적화 확인 (app-icon.webp, lazy onboarding, 플레이스홀더 제거)
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('href="./app-icon.webp"'));
  assert.ok(!/<img[^>]+id="launchCoverImg"[^>]+app-icon-192\.png/.test(html));
  assert.ok(!/<img[^>]+id="resCoverImg"[^>]+app-icon-192\.png/.test(html));
  assert.ok(/class="onboarding-icon"[^>]+loading="lazy"/.test(html) || /src="\.\/app-icon\.webp"[^>]+class="onboarding-icon"/.test(html));

  // 4. SoundEngine.loadAudioFromUrl 병렬 SFX 프리로드 & fetch 시작 확인
  const { SoundEngine } = await import('../src/audio.js');
  const se = new SoundEngine();
  const order = [];
  let releaseSfx;
  se.ensureContext = () => ({
    state: 'running',
    decodeAudioData: async () => ({ duration: 1.5 }),
  });
  se.preloadRealSfx = () =>
    new Promise((resolve) => {
      order.push('sfx_start');
      releaseSfx = () => {
        order.push('sfx_end');
        resolve();
      };
    });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    order.push(`fetch_start:${url}`);
    releaseSfx?.();
    return {
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(8),
    };
  };
  try {
    await se.loadAudioFromUrl('https://example.com/song.mp3');
  } finally {
    globalThis.fetch = origFetch;
  }
  assert.equal(order[0], 'sfx_start');
  assert.equal(order[1], 'fetch_start:https://example.com/song.mp3');
});

test('analyzeChartPatterns: n키(OLIVIER 전용), n동타, 변속, 변박, 연타/레이저, 고속 플릭, 손교차', () => {
  // 1. 스플릿(5분할/6분할) + 4동타 + 변속(HiSpeed)
  const splitChordCsv = [
    '0.00,-1.0,0,0,0,15,0',
    '4.00,-1.0,0,0,0,16,0',
    '1.00,1.5,-1,0,0,0,0',
    '1.00,-1.0,10,1,2,0,0',
    '1.00,-1.0,10,4,2,0,0',
    '1.00,-1.0,10,7,2,0,0',
    '1.00,-1.0,10,10,2,0,0',
  ].join('\n');
  const compSplit = compileChart(parseChartCsv(splitChordCsv, 0));

  // STELLA(diffId=4)에서는 n키가 절대 표시되지 않아야 함
  const tagsStella = analyzeChartPatterns(compSplit, { diffId: 4 });
  assert.ok(!tagsStella.some((x) => x.id === 'keyLayout'));
  assert.equal(tagsStella.find((x) => x.id === 'multiTap')?.params?.n, 4);
  assert.ok(tagsStella.some((x) => x.id === 'soflan'));

  // OLIVIER(diffId=5)에서는 5~6키가 표시되어야 함
  const tagsOlivier = analyzeChartPatterns(compSplit, { diffId: 5 });
  const keyTag = tagsOlivier.find((x) => x.id === 'keyLayout');
  assert.ok(keyTag);
  assert.equal(keyTag.labelKey, 'insight.tagKeyRange');
  assert.equal(keyTag.params.min, 5);
  assert.equal(keyTag.params.max, 6);

  // 2. 연타(4연타) vs 레이저(8연타)
  const jackCsv = [0.5, 0.6, 0.7, 0.8].map((t) => `${t},-1.0,10,5,2,0,0`).join('\n');
  const jackTags = analyzeChartPatterns(compileChart(parseChartCsv(jackCsv, 0)), { diffId: 4 });
  assert.ok(jackTags.some((x) => x.id === 'jack'));
  assert.ok(!jackTags.some((x) => x.id === 'laser'));

  const laserCsv = [0.5, 0.58, 0.66, 0.74, 0.82, 0.9, 0.98, 1.06]
    .map((t) => `${t},-1.0,10,5,2,0,0`)
    .join('\n');
  const laserTags = analyzeChartPatterns(compileChart(parseChartCsv(laserCsv, 0)), { diffId: 5 });
  assert.ok(laserTags.some((x) => x.id === 'laser'));

  // 3. 고속 플릭 vs 연쇄 슬라이드 스크래치 홀드(오탐 방지)
  const fastFlickCsv = [1.0, 1.12, 1.24].map((t) => `${t},-1.0,50,4,3,0,0`).join('\n');
  const fastFlickTags = analyzeChartPatterns(compileChart(parseChartCsv(fastFlickCsv, 0)), { diffId: 4 });
  assert.ok(fastFlickTags.some((x) => x.id === 'fastFlick'));

  const chainedScratchCsv = [
    '1.0,-1.0,82,1,4,0,0',
    '1.0,1.1,110,1,4,0,0',
    '1.1,-1.0,82,3,4,0,0',
    '1.1,1.2,110,3,4,0,0',
    '1.2,-1.0,82,5,4,0,0',
    '1.2,1.3,110,5,4,0,0',
  ].join('\n');
  const chainedTags = analyzeChartPatterns(compileChart(parseChartCsv(chainedScratchCsv, 0)), { diffId: 4 });
  assert.ok(!chainedTags.some((x) => x.id === 'fastFlick'));

  // 4. 손교차 패턴 A (광폭 플릭 홀드 1→12 후 반대쪽/중앙 노트 x2)
  const crossACsv = [
    '1.0,-1.0,82,1,4,0,0',
    '1.0,1.2,110,1,4,0,12',
    '1.35,-1.0,10,3,2,0,0',
    '2.0,-1.0,82,9,4,0,0',
    '2.0,2.2,110,9,4,0,-12',
    '2.35,-1.0,10,8,2,0,0',
  ].join('\n');
  const crossATags = analyzeChartPatterns(compileChart(parseChartCsv(crossACsv, 0)), { diffId: 5 });
  assert.ok(crossATags.some((x) => x.id === 'crossover'));

  // 5. 손교차 패턴 B1 (한손 홀드 중 양측 노트 x3)
  const crossB1Csv = [
    '1.0,-1.0,80,5,3,0,0',
    '1.0,1.6,100,5,3,0,0',
    '1.15,-1.0,10,2,2,0,0',
    '1.35,-1.0,10,9,2,0,0',
    '2.0,-1.0,80,5,3,0,0',
    '2.0,2.6,100,5,3,0,0',
    '2.15,-1.0,10,9,2,0,0',
    '2.35,-1.0,10,2,2,0,0',
    '3.0,-1.0,80,5,3,0,0',
    '3.0,3.6,100,5,3,0,0',
    '3.15,-1.0,10,2,2,0,0',
    '3.35,-1.0,10,10,2,0,0',
  ].join('\n');
  const crossB1Tags = analyzeChartPatterns(compileChart(parseChartCsv(crossB1Csv, 0)), { diffId: 5 });
  assert.ok(crossB1Tags.some((x) => x.id === 'crossover'));

  // 6. 변박 (4/4 구간 -> 3잇단/변박 구간 전환)
  const oddTimes = [];
  for (let i = 0; i < 22; i++) oddTimes.push((i * 0.3).toFixed(4));
  for (let i = 0; i < 22; i++) oddTimes.push((7.0 + i * 0.225).toFixed(4));
  for (let i = 0; i < 22; i++) oddTimes.push((12.5 + i * 0.3).toFixed(4));
  for (let i = 0; i < 22; i++) oddTimes.push((20.0 + i * 0.225).toFixed(4));
  const oddCsv = oddTimes.map((t) => `${t},-1.0,10,4,2,0,0`).join('\n');
  const oddTags = analyzeChartPatterns(compileChart(parseChartCsv(oddCsv, 0)), { diffId: 5 });
  assert.ok(oddTags.some((x) => x.id === 'oddMeter'));
});

test('summarizeLevelStats & CDN music subpath', () => {
  const entries = [
    { key: 'a_4', title: 'Alpha', judgedCount: 800, avgNps: 8.0, peakNps: 14.0, durationSec: 100, cTap: 500, cCrit: 100, cHold: 100, cFlick: 100 },
    { key: 'b_4', title: 'Beta', judgedCount: 1000, avgNps: 10.0, peakNps: 18.0, durationSec: 100, cTap: 600, cCrit: 150, cHold: 150, cFlick: 100 },
    { key: 'c_4', title: 'Gamma', judgedCount: 1200, avgNps: 12.0, peakNps: 22.0, durationSec: 100, cTap: 700, cCrit: 200, cHold: 200, cFlick: 100 },
  ];
  const summary = summarizeLevelStats(entries, 'c_4');
  assert.equal(summary.count, 3);
  assert.equal(summary.notes.mean, 1000);
  assert.equal(summary.notes.median, 1000);
  assert.equal(summary.notes.min, 800);
  assert.equal(summary.notes.max, 1200);
  assert.equal(summary.notes.minSong, 'Alpha');
  assert.equal(summary.notes.maxSong, 'Gamma');
  assert.equal(summary.notes.rank, 1);
  assert.equal(summary.notes.positionRatio, 1);
  assert.ok(Math.abs(summary.levelComp.tapPct - 60) < 1e-6);

  const songs = buildCatalogFromMasters(
    [{ Id: 1, Name: 'Song1', Invisible: false, MusicTimeSecond: 90, VocalVersions: [] }],
    [{ MusicMasterId: 1, Difficulty: 'Stella', Level: 25 }],
    `${ASSET_BASE_URL}/music`
  );
  assert.equal(songs[0].thumbUrl, `${ASSET_BASE_URL}/music/1/cover_thumb.webp`);
  assert.equal(songs[0].coverUrl, `${ASSET_BASE_URL}/music/1/cover.webp`);
  assert.equal(songs[0].bgUrl, `${ASSET_BASE_URL}/music/1/background.webp`);
  assert.equal(songs[0].difficulties[0].chartUrl, `${ASSET_BASE_URL}/music/1/4.txt`);
});

test('holdCatch(롱잡), holdOverlap(홀드 겹칩), extractPatternFilterIds, patternTagSet 필터 및 다국어 검증', () => {
  // 1. 롱잡: 홀드 4개 동안 다른 레인 노트 다수(>=25%) 배치
  const catchLines = [];
  for (let i = 0; i < 4; i++) {
    const t0 = 1.0 + i * 1.0;
    catchLines.push(`${t0},-1.0,80,1,3,0,0`);
    catchLines.push(`${t0},${t0 + 0.7},100,1,3,0,0`);
    catchLines.push(`${t0 + 0.15},-1.0,10,6,2,0,0`);
    catchLines.push(`${t0 + 0.35},-1.0,10,9,2,0,0`);
    catchLines.push(`${t0 + 0.55},-1.0,10,6,2,0,0`);
  }
  const catchTags = analyzeChartPatterns(compileChart(parseChartCsv(catchLines.join('\n'), 0)), { diffId: 4 });
  assert.ok(catchTags.some((x) => x.id === 'holdCatch'));
  assert.ok(!catchTags.some((x) => x.id === 'holdOverlap'));

  // 2. 홀드 겹칩: 홀드 레인(1~4) 위에 탭 노트 3개 겹쳐 출현
  const overlapLines = [
    '1.0,-1.0,80,1,4,0,0',
    '1.0,2.5,100,1,4,0,0',
    '1.3,-1.0,10,2,2,0,0',
    '1.7,-1.0,10,3,2,0,0',
    '2.1,-1.0,10,1,2,0,0',
  ];
  const overlapTags = analyzeChartPatterns(compileChart(parseChartCsv(overlapLines.join('\n'), 0)), { diffId: 5 });
  assert.ok(overlapTags.some((x) => x.id === 'holdOverlap'));

  // 3. extractPatternFilterIds: n키 범위 확장 + n동타/연타/레이저/계단 분리
  assert.deepEqual(
    extractPatternFilterIds([
      { id: 'keyLayout', params: { min: 5, max: 6, counts: [5, 6] } },
      { id: 'multiTap', params: { n: 2 } },
      { id: 'jack' },
      { id: 'laser' },
      { id: 'stairs' },
      { id: 'fastStairs' },
    ]),
    ['key5', 'key6', 'chord2', 'jack', 'laser', 'stairs', 'fastStairs']
  );

  // 4. 계단 / 고속 계단 / 2동타 / 트릴 미검출 검증
  const stairCsv = [
    '1.00,-1.0,10,1,2,0,0',
    '1.10,-1.0,10,3,2,0,0',
    '1.20,-1.0,10,5,2,0,0',
    '1.30,-1.0,10,7,2,0,0',
    '1.40,-1.0,10,5,2,0,0',
    '1.50,-1.0,10,3,2,0,0',
    '1.60,-1.0,10,5,2,0,0',
    '1.70,-1.0,10,7,2,0,0',
  ].join('\n');
  const stairTags = analyzeChartPatterns(compileChart(parseChartCsv(stairCsv, 0)), { diffId: 4 });
  assert.ok(stairTags.some((x) => x.id === 'stairs'));
  assert.ok(!stairTags.some((x) => x.id === 'fastStairs'));

  const fastStairCsv = [
    '1.00,-1.0,10,1,2,0,0',
    '1.05,-1.0,10,3,2,0,0',
    '1.10,-1.0,10,5,2,0,0',
    '1.15,-1.0,10,7,2,0,0',
    '1.20,-1.0,10,9,2,0,0',
    '1.25,-1.0,10,11,2,0,0',
  ].join('\n');
  const fastStairTags = analyzeChartPatterns(compileChart(parseChartCsv(fastStairCsv, 0)), { diffId: 5 });
  assert.ok(fastStairTags.some((x) => x.id === 'fastStairs'));

  // 2동타 검출 & 2레인 트릴은 계단 미검출
  const trill2ChordCsv = [
    '1.00,-1.0,10,2,2,0,0',
    '1.00,-1.0,10,9,2,0,0',
    '1.10,-1.0,10,2,2,0,0',
    '1.20,-1.0,10,5,2,0,0',
    '1.30,-1.0,10,2,2,0,0',
    '1.40,-1.0,10,5,2,0,0',
    '1.50,-1.0,10,2,2,0,0',
    '1.60,-1.0,10,5,2,0,0',
  ].join('\n');
  const trillTags = analyzeChartPatterns(compileChart(parseChartCsv(trill2ChordCsv, 0)), { diffId: 4 });
  assert.equal(trillTags.find((x) => x.id === 'multiTap')?.params?.n, 2);
  assert.ok(!trillTags.some((x) => x.id === 'stairs' || x.id === 'fastStairs'));

  // 5. filterAndSortSongs 그룹 내 OR / 그룹 간 AND 매칭 검증
  const mockSongs = [
    { id: 's1', musicId: 1, title: 'S1', difficulties: [{ id: 5, name: 'OLIVIER', level: 'V' }] },
    { id: 's2', musicId: 2, title: 'S2', difficulties: [{ id: 5, name: 'OLIVIER', level: 'V' }] },
  ];
  const metaMap = new Map([
    ['s1:5', { patternIds: ['key5', 'key6', 'chord4', 'holdCatch', 'holdOverlap'] }],
    ['s2:5', { patternIds: ['key5', 'chord3', 'holdCatch'] }],
  ]);
  const resKey6 = filterAndSortSongs(mockSongs, { difficulty: '5', patternTagSet: ['key6'] }, {}, metaMap);
  assert.deepEqual(resKey6.map((s) => s.id), ['s1']);
  const resKey5 = filterAndSortSongs(mockSongs, { difficulty: '5', patternTagSet: ['key5'] }, {}, metaMap);
  assert.equal(resKey5.length, 2);
  const resChordOr = filterAndSortSongs(mockSongs, { difficulty: '5', patternTagSet: ['chord3', 'chord4'] }, {}, metaMap);
  assert.equal(resChordOr.length, 2);
  const resAnd = filterAndSortSongs(mockSongs, { difficulty: '5', patternTagSet: ['key5', 'holdOverlap'] }, {}, metaMap);
  assert.deepEqual(resAnd.map((s) => s.id), ['s1']);
  assert.equal(countActiveFilters({ patternTagSet: ['key5'] }), 1);

  // 6. 신규 다국어 키 검증
  for (const lang of SUPPORTED_LANGS) {
    assert.ok(!t('insight.tagStairs', lang).includes('insight.'));
    assert.ok(!t('insight.tagFastStairs', lang).includes('insight.'));
    assert.ok(!t('insight.shortNotes', lang).includes('insight.'));
    assert.ok(!t('filter.patGroupKey', lang).includes('filter.'));
    assert.ok(!t('filter.patChord2', lang).includes('filter.'));
    assert.ok(!t('options.interfaceSection', lang).includes('options.'));
    assert.ok(!t('options.themeLabel', lang).includes('options.'));
    assert.ok(!t('options.themeDark', lang).includes('options.'));
    assert.ok(!t('options.themeLight', lang).includes('options.'));
  }

  // 7. 화면 테마 기본값 및 index.html 배치 순서 검증 (테마 -> 언어 -> 창 크기)
  assert.equal(DEFAULT_OPTIONS.Theme, 'dark');
  const htmlSrc = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(htmlSrc.includes('id="utilityMenuPopover"'));
  const menuSlice = htmlSrc.slice(
    htmlSrc.indexOf('id="utilityMenuPopover"'),
    htmlSrc.indexOf('id="btnSoundToggle"')
  );
  assert.ok(menuSlice.includes('data-theme-opt="light"'));

  const genSlice = htmlSrc.slice(
    htmlSrc.indexOf('data-opt-pane="general"'),
    htmlSrc.indexOf('options.playerSection')
  );
  const idxTheme = genSlice.indexOf('data-theme-opt="light"');
  const idxLang = genSlice.indexOf('data-lang="ko"');
  const idxWin = genSlice.indexOf('data-ui-win-scale="md"');
  assert.ok(idxTheme > 0 && idxLang > idxTheme && idxWin > idxLang);
});

test('LiveResultEffect 등급 매핑 및 레이어 설정 정합성 검증', () => {
  assert.equal(resolveLiveResultEffectType({ cleared: false, life: 0 }), 'FINISH');
  assert.equal(resolveLiveResultEffectType({ failed: true, life: 0 }), 'FINISH');
  assert.equal(resolveLiveResultEffectType({ cleared: true, life: 500, isFullCombo: false, isAllPerfect: false }), 'CLEAR');
  assert.equal(resolveLiveResultEffectType({ cleared: true, life: 1000, isFullCombo: true, isAllPerfect: false }), 'FULL_COMBO');
  assert.equal(resolveLiveResultEffectType({ cleared: true, life: 1000, isFullCombo: true, isAllPerfect: true }), 'ALL_PERFECT');
  assert.equal(resolveLiveResultEffectType({ cleared: true, life: 1000, isAllPerfectPlus: true }), 'ALL_PERFECT');

  const f = LIVE_RESULT_EFFECT_CONFIG.FINISH;
  const c = LIVE_RESULT_EFFECT_CONFIG.CLEAR;
  const fc = LIVE_RESULT_EFFECT_CONFIG.FULL_COMBO;
  const ap = LIVE_RESULT_EFFECT_CONFIG.ALL_PERFECT;

  assert.equal(f.label, 'FINISH');
  assert.equal(c.label, 'CLEAR');
  assert.equal(fc.label, 'FULL COMBO');
  assert.equal(ap.label, 'ALL PERFECT');

  assert.equal(f.spotlights.length, 1);
  assert.deepEqual(f.spotlights.map((s) => [s.angle, s.color, s.left]), [[0, '#CFE6FF', '50%']]);
  assert.equal(f.ringColor, '#66B2FF');
  assert.equal(f.starCount, 18);
  assert.ok(f.outerStarScaleMax <= 0.4);
  assert.equal(f.fireworks, false);

  assert.equal(c.spotlights.length, 1);
  assert.deepEqual(c.spotlights.map((s) => [s.angle, s.color, s.left]), [[0, '#FFD86B', '50%']]);
  assert.equal(c.ringColor, '#FFD24D');
  assert.equal(c.starCount, 28);
  assert.ok(c.outerStarScaleMin >= 0.85 && c.outerStarScaleMax <= 1.0);
  assert.equal(c.fireworks, false);

  assert.equal(fc.spotlights.length, 3);
  assert.deepEqual(fc.spotlights.map((s) => [s.angle, s.color, s.left]), [
    [-15, '#FF4DB8', '16%'],
    [0, '#FF4DB8', '50%'],
    [15, '#FF4DB8', '84%'],
  ]);
  assert.equal(fc.ringColor, '#FF66CC');
  assert.equal(fc.starCount, 40);
  assert.ok(fc.outerStarScaleMin >= 1.1 && fc.outerStarScaleMax <= 1.3);
  assert.ok(fc.outerStarScaleMax > ap.outerStarScaleMax && fc.outerStarScaleMax > c.outerStarScaleMax);
  assert.equal(fc.fireworks, false);

  assert.equal(ap.spotlights.length, 5);
  assert.deepEqual(ap.spotlights.map((s) => [s.angle, s.color, s.left]), [
    [-24, '#FF3B5C', '8%'],
    [-10, '#FFE047', '29%'],
    [0, '#4DFF73', '50%'],
    [10, '#38D4FF', '71%'],
    [24, '#9D4DFF', '92%'],
  ]);
  assert.equal(ap.ringColor, '#E0A3FF');
  assert.equal(ap.starCount, 55);
  assert.ok(ap.outerStarScaleMin >= 0.85 && ap.outerStarScaleMax <= 1.0);
  assert.equal(ap.fireworks, true);

  assert.ok(f.sparkleCount < c.sparkleCount && c.sparkleCount < fc.sparkleCount && fc.sparkleCount < ap.sparkleCount);
});

test('StageStartTransition & MenuReturnTransition 상수·팁·컨테이너 검증', () => {
  assert.equal(STAGE_START_TIMINGS.curtainCloseMs, 1500);
  assert.equal(STAGE_START_TIMINGS.minLoadingMs, 400);
  assert.equal(STAGE_START_TIMINGS.curtainOpenMs, 1500);
  assert.equal(STAGE_START_TIMINGS.introFadeOutMs, 450);
  assert.equal(STAGE_START_TIMINGS.stageLightUpMs, 400);

  assert.equal(MENU_RETURN_DEFAULTS.fadeInMs, 260);
  assert.equal(MENU_RETURN_DEFAULTS.minDurationMs, 2200);
  assert.equal(MENU_RETURN_DEFAULTS.fadeOutMs, 260);

  for (const lang of ['ko', 'en', 'ja']) {
    const tip = getRandomMenuReturnTip(lang);
    assert.ok(Array.isArray(tip.lines) && tip.lines.length >= 2);
    assert.ok(typeof tip.author === 'string' && tip.author.length > 0);
  }

  const htmlSrc = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.ok(htmlSrc.includes('id="stageStartTransition"'));
  assert.ok(htmlSrc.includes('id="menuReturnTransition"'));
});

test('QA Q1~Q7 회귀 방지 검증 (그라데이션 상한/SW/XSS/타임아웃/suspended/경량블러/랩루프)', async () => {
  // Q1: StageRenderer._gradCache 상한(<= 64) 및 홀드 리본 고정 그라데이션 키 검증
  const mockCtx = {
    createLinearGradient: () => ({ addColorStop: () => {} }),
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => {},
    stroke: () => {},
  };
  const fakeCanvas = { getContext: () => mockCtx };
  const sr = new StageRenderer(fakeCanvas);
  const holdNote = { lane: 2, width: 2, palette: 'hold', isScratch: false };
  for (let i = 0; i < 200; i++) {
    const uHead = 0.05 + (i % 50) * 0.01;
    const uTail = uHead + 0.35;
    sr._drawHoldRibbon(mockCtx, holdNote, uHead, uTail, i % 2 === 0, { ProjectionModel: '3vp' }, 0, i * 0.05);
  }
  assert.ok(Object.keys(sr._gradCache).length <= 64);

  // Q1: 일반 키라도 128 상한 초과 시 초기화되어 무제한 누수 방지
  for (let i = 0; i < 150; i++) {
    sr._getCachedGradient(mockCtx, `k:${i}`, () => ({}));
  }
  assert.ok(Object.keys(sr._gradCache).length <= 128);

  // Q2: sw.js & build-static.mjs 규칙 검증
  const swSrc = fs.readFileSync('sw.js', 'utf8');
  assert.ok(swSrc.includes('url.origin !== self.location.origin'));
  assert.ok(swSrc.includes("url.pathname.endsWith('/manifest.webmanifest')"));
  assert.ok(swSrc.includes('Promise.allSettled'));
  assert.ok(swSrc.includes('./app-icon-192.png'));
  const buildSrc = fs.readFileSync('scripts/build-static.mjs', 'utf8');
  assert.ok(buildSrc.includes("'./app-icon-192.png'"));

  // Q3: lobby-ui.js song.artist 및 기록 카드 이스케이프 확인
  const lobbySrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(!lobbySrc.includes('>${song.artist}<'));
  assert.ok(lobbySrc.includes('${escapeHtml(song.artist)}'));

  // Q4: SoundEngine.loadAudioFromUrl 타임아웃 및 AbortController 취소 검증
  const seTimeout = new SoundEngine();
  seTimeout.ensureContext = () => ({ state: 'running', decodeAudioData: async () => ({ duration: 1 }) });
  seTimeout.preloadRealSfx = async () => {};
  const origFetch = globalThis.fetch;
  globalThis.fetch = (_url, opts) =>
    new Promise((_resolve, reject) => {
      opts?.signal?.addEventListener('abort', () => reject(opts.signal.reason || new DOMException('Aborted', 'AbortError')));
    });
  try {
    await assert.rejects(
      () => seTimeout.loadAudioFromUrl('https://example.com/slow.mp3', { timeoutMs: 120 }),
      /시간 초과/
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // Q5: SoundEngine.startPreview suspended 상태에서 fetch 없이 false 반환
  const seSusp = new SoundEngine();
  let previewFetched = false;
  seSusp.ensureContext = () => ({ state: 'suspended', resume: async () => {} });
  globalThis.fetch = async () => {
    previewFetched = true;
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  try {
    const ok = await seSusp.startPreview('https://example.com/preview.mp3');
    assert.equal(ok, false);
    assert.equal(previewFetched, false);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Q6: i18n 동적 분할, charts.js 초기 비정적 import, Lightweight/reduced-motion 블러 비활성화, app.js <= 500줄
  const i18nSrc = fs.readFileSync('src/i18n.js', 'utf8');
  assert.ok(i18nSrc.includes("import('./i18n/en.js')") && i18nSrc.includes("import('./i18n/ja.js')"));
  for (const file of ['src/state.js', 'src/modals-ui.js', 'src/live-controller.js']) {
    const s = fs.readFileSync(file, 'utf8');
    assert.ok(!/from\s+['"]\.\/charts\.js['"]/.test(s), `${file} should not statically import ./charts.js`);
  }
  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('html.is-lightweight .modal-backdrop'));
  assert.ok(cssSrc.includes('prefers-reduced-motion: reduce'));
  const appLines = fs.readFileSync('src/app.js', 'utf8').split(/\r?\n/).length;
  assert.ok(appLines <= 500, `app.js line count ${appLines} > 500`);

  // Q7: live-controller.js tick() 내부 .map( 호출 0건
  const lcSrc = fs.readFileSync('src/live-controller.js', 'utf8');
  const tickStart = lcSrc.indexOf('function tick(now)');
  const tickEnd = lcSrc.indexOf('export function initLiveController()');
  const tickBody = lcSrc.slice(tickStart, tickEnd);
  assert.equal((tickBody.match(/\.map\(/g) || []).length, 0);
});

test('모바일 가로 레이아웃, 라이트 모드 대비 토큰, rem/win-scale 스케일링 및 JS 리사이즈 훅 검증', () => {
  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.ok(htmlSrc.includes('<div class="terminal-body-row">'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('font-size: calc(16px * var(--ui-text-scale, 1));'));
  assert.ok(cssSrc.includes('@media (max-height: 540px) and (orientation: landscape)'));
  assert.ok(cssSrc.includes('font-size: calc(13.5px * var(--ui-text-scale, 1));'));
  assert.ok(cssSrc.includes('width: clamp(68px, calc(76px * var(--ui-win-scale, 1)), 92px);'));
  assert.ok(cssSrc.includes('--badge-clear-bg: #FEF9C3;'));
  assert.ok(cssSrc.includes('--badge-fail-bg: #FEE2E2;'));
  assert.ok(cssSrc.includes('--star-score-text: #3F3E48;'));
  assert.ok(cssSrc.includes('white-space: nowrap;') && cssSrc.includes('.pr-label'));
  assert.ok(cssSrc.includes('calc(100dvh - 104px - env(safe-area-inset-top) - env(safe-area-inset-bottom))'));

  const modalsSrc = fs.readFileSync('src/modals-ui.js', 'utf8');
  assert.ok(modalsSrc.includes('actions.redrawOpenInsightCanvas?.();'));
  assert.ok(modalsSrc.includes('actions.drawResultTimingChart?.(appState.lastResult.timingOffsets);'));
  assert.ok(modalsSrc.includes('actions.refreshAllFastScrollbars?.();'));

  const lobbySrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(lobbySrc.includes('actions.redrawOpenInsightCanvas = () =>'));
});

test('곡 상세 메타 태그, 5난이도 다이아몬드 램프 및 통합 랭크·정확도·램프 색상 체계 검증', () => {
  assert.equal(getAccuracyTier(101.0), 'sss');
  assert.equal(getAccuracyTier(100.95), 'sss');
  assert.equal(getAccuracyTier(100.94), 's');
  assert.equal(getAccuracyTier(100.0), 's');
  assert.equal(getAccuracyTier(99.99), 'sub');
  assert.equal(getAccuracyTier(0), 'sub');

  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.ok(htmlSrc.includes('id="lampClearGrad"'));
  assert.ok(htmlSrc.includes('id="lampFcGrad"'));
  assert.ok(htmlSrc.includes('id="lampApGrad"'));
  assert.ok(htmlSrc.includes('class="term-meta-tags"'));
  assert.ok(htmlSrc.includes('id="launchTroupeTag"'));
  assert.ok(htmlSrc.includes('id="launchDurationTag"'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.sr-diamonds'));
  assert.ok(cssSrc.includes('.sr-diamond[data-lamp="apPlus"]'));
  assert.ok(cssSrc.includes('--rank-sss-grad: linear-gradient(180deg, #FEDB3B 0%, #FCAA1B 100%);'));
  assert.ok(cssSrc.includes('--rank-sss-grad: linear-gradient(180deg, #FCD02E 0%, #E59400 100%);'));
  assert.ok(cssSrc.includes('--acc-sss: #D64564;'));
  assert.ok(cssSrc.includes('--acc-sss: #F29A96;'));
  assert.ok(!/\.terminal-meta-bar\s*\{[^}]*border-top\s*:\s*var\(--divider-dotted\)/.test(cssSrc));

  const lobbySrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(lobbySrc.includes('data-rank='));
  assert.ok(lobbySrc.includes('data-acc-tier='));
  assert.ok(lobbySrc.includes('buildDiamondSvg('));

  const resultSrc = fs.readFileSync('src/result-ui.js', 'utf8');
  assert.ok(resultSrc.includes('els.resAccuracy.dataset.accTier = getAccuracyTier(sum.accuracy);'));

  const modalsSrc = fs.readFileSync('src/modals-ui.js', 'utf8');
  assert.ok(modalsSrc.includes('data-rank='));
  assert.ok(modalsSrc.includes('data-acc-tier='));
  assert.ok(modalsSrc.includes('stats-pill ap-plus'));
});

test('곡 목록 2줄→3줄 확장, 재킷 오버레이 배지, LONG 필 및 통일된 램프/랭크 색상 검증', () => {
  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.ok(htmlSrc.includes('stop-color="#FCE14B"'));
  assert.ok(htmlSrc.includes('stop-color="#EACB4F"'));

  const lobbySrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(lobbySrc.includes('sr-cover-overlay-tag'));
  assert.ok(lobbySrc.includes('sr-dotted-sep'));
  assert.ok(lobbySrc.includes('sr-artist-row'));
  assert.ok(lobbySrc.includes('sr-bottom-row'));
  assert.ok(lobbySrc.includes('sr-long-tag'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.song-row.selected .sr-artist-row'));
  assert.ok(cssSrc.includes('.song-row.selected .sr-dotted-sep'));
  assert.ok(cssSrc.includes('.sr-cover-overlay-tag.is-original'));
  assert.ok(cssSrc.includes('.sr-cover-overlay-tag.is-cover'));
  assert.ok(cssSrc.includes('.sr-long-tag'));
  assert.ok(cssSrc.includes('--rank-s: #CA8A04;'));
  assert.ok(cssSrc.includes('--rank-s: #F6D432;'));
  assert.ok(cssSrc.includes('--rank-a: #D64564;'));
  assert.ok(cssSrc.includes('--rank-a: #F4728A;'));
  assert.ok(cssSrc.includes('#8B7AD8 0%, #EC6FB2 52%, #5BC0EB 100%'));
  assert.ok(cssSrc.includes('#FCE7F3') && cssSrc.includes('#EDACCA'));
  assert.ok(cssSrc.includes('#FEF9C3') && cssSrc.includes('#EACB4F'));
});

test('정규 곡 목록에서 미출시 더미 중복 곡(#10172 青空Jumping Heart 등) 제외 및 ヤネウラ 예외 유지 검증', () => {
  const musicList = [
    { Id: 172, Name: '青空Jumping Heart', Invisible: false, ReleasedAt: '2024-12-04 17:00:00', VocalVersions: [] },
    { Id: 10172, Name: '青空Jumping Heart', Invisible: false, ReleasedAt: '2099-12-01 17:00:00', VocalVersions: [] },
    { Id: 10999, Name: 'Future Dummy', Invisible: false, ReleasedAt: '2099-01-01 00:00:00', VocalVersions: [] },
    { Id: 901, Name: '星の地図に軌跡を描いて', Invisible: false, ReleasedAt: '2099-12-01 00:00:00', VocalVersions: [] },
    { Id: 9999, Name: 'TUTORIAL', Invisible: false, ReleasedAt: '2099-12-30 17:00:00', VocalVersions: [] },
  ];
  const liveList = [172, 10172, 10999, 901, 9999].map((mid, idx) => ({
    Id: idx + 1,
    MusicMasterId: mid,
    Difficulty: 'Extra',
    Level: 20,
  }));

  const built = buildCatalogFromMasters(musicList, liveList, 'https://example.com/music');
  const ids = built.map((s) => s.musicId);
  assert.deepEqual(ids, [172, 901, 9999]);

  const { songs, yaneuraSongs } = splitCatalogAndYaneura(built, []);
  assert.deepEqual(songs.map((s) => s.musicId), [172]);
  assert.deepEqual(yaneuraSongs.map((s) => s.musicId), [901, 9999]);
});

test('북마크 폴더 링크 공유 인코딩/디코딩 및 URL 붙여넣기 가져오기 검증', () => {
  const folder = {
    id: 'bm-1',
    name: '내 최애곡 ★',
    songIds: ['sirius-12', 'yaneura-20101', 'uploaded-99'],
  };
  const token = encodeBookmarkShareToken(folder);
  const shareUrl = buildBookmarkShareUrl(folder, 'https://yumesute.local/?foo=bar');
  assert.ok(shareUrl.startsWith('https://yumesute.local/?bm='));

  const decoded = decodeBookmarkShareToken(token);
  assert.equal(decoded.name, '내 최애곡 ★');
  assert.deepEqual(decoded.songIds, ['sirius-12', 'yaneura-20101', 'uploaded-99']);

  const store = createDefaultBookmarks();
  const count = importBookmarksJson(store, shareUrl);
  assert.equal(count, 1);
  const imported = store.folders.find((f) => f.name === '내 최애곡 ★');
  assert.ok(imported);
  assert.deepEqual(imported.songIds, ['sirius-12', 'yaneura-20101', 'uploaded-99']);
});

test('단위 인정(공식 코스) 정규화, 랜덤 트랙 해석, 라이프 규칙 및 프로필 보상 연동 검증', () => {
  const musicList = [
    { Id: 10, Name: 'Song A', Invisible: false, ReleasedAt: '2024-01-01', VocalVersions: [] },
    { Id: 20, Name: 'Song B', Invisible: false, ReleasedAt: '2024-01-01', VocalVersions: [] },
    { Id: 30, Name: 'Song C', Invisible: false, ReleasedAt: '2024-01-01', VocalVersions: [] },
  ];
  const liveList = [
    { Id: 1004, MusicMasterId: 10, Difficulty: 'Stella', Level: 25 },
    { Id: 2004, MusicMasterId: 20, Difficulty: 'Stella', Level: 26 },
    { Id: 3004, MusicMasterId: 30, Difficulty: 'Stella', Level: 27 },
  ];
  const songs = buildCatalogFromMasters(musicList, liveList, 'https://example.com/music');
  assert.equal(songs[0].difficulties[0].liveMasterId, 1004);

  const rawCourses = [
    {
      Id: 1,
      Name: '【初段】段位認定2025 1st Season',
      MusicCourseType: 'DanClass',
      Order: 1,
      InitialLife: 150,
      Details: [
        { Id: 101, LiveMasterId: 1004, SetListNumber: 1 },
        { Id: 102, LiveMasterId: 2004, SetListNumber: 2 },
        { Id: 103, LiveMasterId: 3004, SetListNumber: 3 },
      ],
    },
    {
      Id: 77,
      Name: 'ランダムコース～スタンダード～ 【STELLA部門】',
      MusicCourseType: 'Special',
      Order: 10,
      InitialLife: 300,
      Details: [
        { Id: 7701, LiveMasterId: null, SetListNumber: 1 },
        { Id: 7702, LiveMasterId: null, SetListNumber: 2 },
        { Id: 7703, LiveMasterId: null, SetListNumber: 3 },
      ],
    },
  ];
  const trophies = {
    '1': {
      normal: { id: 208001, name: '段位認定2025 1st Season 初段', rarity: 'R', unlockText: '' },
      hot: { id: 208012, name: '段位認定2025 1st Season 初段（HOT）', rarity: 'SR', unlockText: '' },
    },
  };

  const normalized = normalizeOfficialCourses(rawCourses, trophies, songs);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].category, 'dan');
  assert.equal(normalized[0].tracks[0].song.id, 'sirius-10');
  assert.equal(normalized[1].hasRandomTracks, true);

  const resolvedRandom = resolveCourseTracksForPlay(normalized[1], songs, []);
  assert.equal(resolvedRandom.length, 3);
  assert.ok(resolvedRandom.every((t) => t.song && t.diff && t.diff.id === 4));

  // JudgeEngine 코스 라이프 규칙 (HOT 게이지: GREAT -1, MISS -10, 회복 OFF)
  const csv = '1.000,-1.0,10,1,2,0,0\n2.000,-1.0,10,1,2,0,0';
  const chart = compileChart(parseChartCsv(csv, 0));
  const jHot = new JudgeEngine(chart, {
    AutoPlay: false,
    CourseLifeRules: {
      initialLife: 150,
      maxLife: 150,
      recovery: false,
      damage: COURSE_GAUGE_PRESETS.course_hot.damage,
    },
  });
  assert.equal(jHot.life, 150);
  assert.equal(jHot.maxLife, 150);
  jHot.update(0, 2.5, []); // 2 MISS * -4 = -8 -> 142
  assert.equal(jHot.life, 142);

  // 코스 결과 집계 & 프로필 트로피 반영
  const runSummary = summarizeCourseRun({
    course: normalized[0],
    gaugeMode: 'hot',
    tracks: normalized[0].tracks,
    currentLife: 120,
    maxLife: 150,
    forcedOptions: {},
    trackResults: normalized[0].tracks.map((t, i) => ({
      trackIndex: i,
      song: t.song,
      diff: t.diff,
      lifeAfter: 140 - i * 10,
      summary: {
        accuracy: 100.5,
        totalNotes: 100,
        maxCombo: 100,
        life: 140 - i * 10,
        failed: false,
        counts: { perfectPlus: 95, perfect: 5, great: 0, good: 0, bad: 0, miss: 0 },
      },
    })),
  });
  assert.equal(runSummary.passed, true);
  assert.equal(runSummary.courseLamp, 'AP');
  assert.equal(runSummary.totalAccuracySum, 301.5);
  assert.equal(runSummary.earnedTrophy.id, 208012);

  const accParts = formatAccuracyParts(301.8108);
  assert.equal(accParts.main, '301.81');
  assert.equal(accParts.sub, '08%');
  assert.equal(formatZeroPaddedCountHtml(126, 4), '<span class="zero-pad">0</span>126');
  assert.equal(formatZeroPaddedCountHtml(4580, 4), '4580');
  assert.equal(getCourseRecordLamp({ normalCleared: true }), 'clear');
  assert.equal(getCourseRecordLamp({ hotCleared: true, fc: true }), 'fc');
  assert.equal(getCourseRecordLamp({ normalCleared: true, ap: true }), 'ap');

  const prof = createEmptyProfile();
  recordCoursePlayResult(prof, runSummary);
  assert.equal(prof.courseRecords['official:1'].bestTotalAccuracy, 301.5);
  const { earned, featured } = getEarnedCourseTrophies(prof, normalized, trophies);
  assert.equal(earned.length, 1);
  assert.equal(featured.trophyId, 208012);

  const exported = exportProfileJson(prof);
  const { profile: reimported } = importProfileJson(createEmptyProfile(), exported, 'replace');
  assert.ok(reimported.courseRecords['official:1'].hotCleared);
});

test('자작 코스 옵션 강제 및 링크/JSON 공유 검증', async () => {
  const baseOpts = { Mirror: false, SplitRandom: false, SyncLine: true, Hidden: 0, NoteSpeed: 6, AutoPlay: true };
  const forced = applyCourseForcedOptions(
    baseOpts,
    { Mirror: true, SplitRandom: true, Hidden: 0.25, NoteSpeed: 8.5 },
    { isOfficial: true }
  );
  assert.equal(forced.Mirror, true);
  assert.equal(forced.SplitRandom, true);
  assert.equal(forced.SyncLine, false);
  assert.equal(forced.Hidden, 0.25);
  assert.equal(forced.NoteSpeed, 8.5);
  assert.equal(forced.AutoPlay, false);
  assert.equal(baseOpts.Mirror, false); // 원본 불변

  const customCourse = {
    title: '테스트 코스',
    author: 'Tester',
    tracks: [
      { songId: 'sirius-1', diffId: 4 },
      { songId: 'yaneura-20101', diffId: 5 },
    ],
    lifeRules: {
      initialLife: 200,
      recovery: false,
      recoveryMultiplier: 1,
      damagePreset: 'sudden_death',
      damage: COURSE_GAUGE_PRESETS.sudden_death.damage,
    },
    forcedOptions: { Mirror: true, Hidden: 0.2 },
  };
  const url = buildCustomCourseShareUrl(customCourse, 'https://yumesute.local/');
  assert.ok(url.includes('?course='));
  const decoded = decodeCustomCourseToken(url);
  assert.equal(decoded.title, '테스트 코스');
  assert.equal(decoded.tracks.length, 2);
  assert.equal(decoded.tracks[1].songId, 'yaneura-20101');
  assert.equal(decoded.forcedOptions.Mirror, true);
  assert.equal(decoded.forcedOptions.Hidden, 0.2);

  const json = exportCustomCourseJson(customCourse);
  const fromJson = importCustomCourseJson(json);
  assert.equal(fromJson.lifeRules.initialLife, 200);
});

test('풀스크린 코스 선택 화면(좌측 목록 · 우측 상세 · 랜덤/즐겨찾기/악곡분석 비표시) 구성 검증', () => {
  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.ok(htmlSrc.includes('id="courseCategorySwitch"'));
  assert.ok(htmlSrc.includes('id="courseContextBar"'));
  assert.ok(htmlSrc.includes('id="courseList"'));
  assert.ok(htmlSrc.includes('id="courseDetailPane"'));
  assert.ok(htmlSrc.includes('id="btnBackToSongs"'));
  assert.ok(htmlSrc.includes('data-course-group="official"'));
  assert.ok(htmlSrc.includes('data-course-group="custom"'));
  assert.ok(htmlSrc.includes('id="courseBottomControls"'));
  assert.ok(htmlSrc.includes('id="courseTrackDetailsModal"'));
  assert.ok(htmlSrc.includes('id="btnRandomSong" class="bottom-util-btn song-only-ctrl"'));
  assert.ok(htmlSrc.includes('id="btnOpenBookmarks" class="bottom-util-btn song-only-ctrl"'));
  assert.ok(htmlSrc.includes('id="btnOpenChartInfo" class="bottom-icon-btn song-only-ctrl"'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.lobby-screen.is-course-mode .song-only-pane'));
  assert.ok(cssSrc.includes('.lobby-screen.is-course-mode .song-only-ctrl'));
  assert.ok(cssSrc.includes('.course-pass-stamp.is-normal'));
  assert.ok(cssSrc.includes('.course-pass-stamp.is-hot'));
  assert.ok(cssSrc.includes('.course-pass-stamp.is-fail'));
  assert.ok(cssSrc.includes('.course-pass-stamp.is-empty'));
  assert.ok(cssSrc.includes('.cr-gauge-fill.is-normal'));
  assert.ok(cssSrc.includes('.cr-gauge-fill.is-hot'));

  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes("views.lobby?.classList.add('is-course-mode')"));
  assert.ok(courseUiSrc.includes("views.lobby?.classList.remove('is-course-mode')"));
  assert.ok(courseUiSrc.includes('actions.startSelectedCourse = startSelectedCourse;'));
  assert.ok(courseUiSrc.includes('playCourseLastTrackPreview('));
  assert.ok(courseUiSrc.includes('合格') && courseUiSrc.includes('不合格'));

  const liveCtrlSrc = fs.readFileSync('src/live-controller.js', 'utf8');
  assert.ok(!liveCtrlSrc.includes('beginLiveFinishTransition({ courseFailed: true })'));
});

test('코스 UI/UX 세부 개선 11항목 (i18n · 정렬 · 스크롤 · 폭 고정 · 라이프 상세 · 노란 테두리) 검증', async () => {
  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  const newKeys = [
    'course.seasonAria',
    'course.lifeBtnTitle',
    'course.lifeInfoTitle',
    'course.lifeInfoInit',
    'course.lifeInfoGauge',
    'course.lifeInfoGaugeNormal',
    'course.lifeInfoGaugeHot',
    'course.lifeInfoGaugeCustom',
    'course.lifeInfoRecovery',
    'course.lifeInfoRecOn',
    'course.lifeInfoRecOff',
    'course.lifeInfoDamageTitle',
    'course.lifeInfoHoldTickMiss',
    'course.lifeInfoRulesNote',
    'course.errLoadOfficial',
    'course.errMinTrack',
    'course.errInvalidLink',
    'course.errMissingTrack',
    'course.optCount',
  ];
  for (const k of newKeys) {
    assert.ok(ko[k], `ko missing ${k}`);
    assert.ok(en[k], `en missing ${k}`);
    assert.ok(ja[k], `ja missing ${k}`);
  }

  const appSrc = fs.readFileSync('src/app.js', 'utf8');
  assert.ok(appSrc.split(/\r?\n/).length <= 500, 'src/app.js must stay <= 500 lines');
  assert.ok(appSrc.includes('actions.renderCourseModal?.()'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.course-subbar .ctx-pill.active'));
  assert.ok(cssSrc.includes('-webkit-text-stroke: 0.75px #eab308'));
  assert.ok(cssSrc.includes('-webkit-text-stroke: 1.5px #eab308'));
  assert.ok(cssSrc.includes('.course-detail-pane {\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  width: 100%;') || cssSrc.includes('.course-detail-pane {\r\n  display: flex;\r\n  flex-direction: column;\r\n  gap: 10px;\r\n  width: 100%;'));
  assert.ok(cssSrc.includes('.course-life-info-wrap'));

  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes('parseDanSeasonSortKey'));
  assert.ok(courseUiSrc.includes('getWeeklyWeekNumber'));
  assert.ok(courseUiSrc.includes('scrollSelectedCourseIntoView'));
  assert.ok(courseUiSrc.includes('id="btnCourseLifeInfo"'));
  assert.ok(courseUiSrc.includes('openCourseLifeInfoModal'));
  assert.ok(!courseUiSrc.includes("id=\"inpExtraCourseSearch\" type=\"search\" class=\"course-search-input\" value=\"${escapeHtml(uiState.extraQuery)}\" placeholder=\"${escapeHtml(tr('course.searchPlaceholder'))}\" />\n        </div>\n      `;\n    } else"));
});

test('공식 NORMAL/HOT 실측 라이프, 자작 코스 부호 자유 입력·0곡 기본값·랜덤 폴더/레벨 규칙·자켓 피커 검증', async () => {
  // 1) 공식 NORMAL / HOT 정확한 감소 수치 확인
  assert.deepEqual(COURSE_GAUGE_PRESETS.course_normal.damage, {
    perfectPlus: 0,
    perfect: 0,
    great: -1,
    good: -2,
    bad: -3,
    miss: -3,
    missTick: -3,
  });
  assert.deepEqual(COURSE_GAUGE_PRESETS.course_hot.damage, {
    perfectPlus: 0,
    perfect: -1,
    great: -2,
    good: -3,
    bad: -4,
    miss: -4,
    missTick: -4,
  });

  // 2) HOT 게이지에서 일반 PERFECT(-1) 감소 검증
  const csv = '1.000,-1.0,10,1,2,0,0\n2.000,-1.0,10,1,2,0,0';
  const chart = compileChart(parseChartCsv(csv, 0));
  const jHotP = new JudgeEngine(chart, {
    AutoPlay: false,
    CourseLifeRules: {
      initialLife: 50,
      maxLife: 50,
      damage: COURSE_GAUGE_PRESETS.course_hot.damage,
    },
  });
  const trHot = new PointerTracker();
  trHot.down('p1', 0, 500, 500, 1.03); // +30ms -> PERFECT
  jHotP.update(0.99, 1.03, trHot.getAll());
  trHot.endFrame();
  assert.equal(jHotP.counts.perfect, 1);
  assert.equal(jHotP.life, 49);

  // 3) 자작 코스: 대미지 양수(회복) & 회복 음수(감소) & trackClearRecovery 지원
  const customSigned = normalizeCustomCourse({
    title: 'Signed Life Test',
    tracks: [{ songId: 'sirius-1', diffId: 4 }],
    lifeRules: {
      initialLife: 100,
      trackClearRecovery: 25,
      damagePreset: 'custom',
      damage: {
        perfectPlus: -2,
        perfect: -1,
        great: 0,
        good: 5,
        bad: 8,
        miss: 10,
        missTick: 4,
      },
    },
  });
  assert.equal(customSigned.lifeRules.trackClearRecovery, 25);
  assert.equal(customSigned.lifeRules.damage.perfectPlus, -2);
  assert.equal(customSigned.lifeRules.damage.miss, 10);

  const jCustom = new JudgeEngine(chart, {
    AutoPlay: false,
    CourseLifeRules: {
      initialLife: 50,
      maxLife: 100,
      damage: customSigned.lifeRules.damage,
    },
  });
  jCustom.update(0, 2.5, []); // 2 MISS * +10 = +20 -> 70
  assert.equal(jCustom.life, 70);

  // 4) 자작 코스 랜덤 규칙 (레벨 범위 + 극단/즐겨찾기 폴더) & v2 공유 토큰 왕복
  const mockSirius = [
    {
      id: 'sirius-10',
      title: 'Song A',
      troupe: { id: 'sirius', name: 'シリウス' },
      coverType: 'Original',
      difficulties: [
        { id: 4, name: 'STELLA', level: '27', internalLevel: 27 },
        { id: 5, name: 'OLIVIER', level: 'III', internalLevel: 92 },
      ],
    },
    {
      id: 'sirius-11',
      title: 'Song B',
      troupe: { id: 'eden', name: 'Eden' },
      coverType: 'Cover',
      difficulties: [{ id: 4, name: 'STELLA', level: '22', internalLevel: 22 }],
    },
  ];
  const bmFolders = [{ id: 'bm-1', name: 'My Fav', songIds: ['sirius-11'] }];

  const candsLv = getRandomRuleCandidates(
    { source: 'sirius', difficulty: '4', minLevel: 25, maxLevel: 30 },
    mockSirius,
    [],
    [],
    bmFolders
  );
  assert.equal(candsLv.length, 1);
  assert.equal(candsLv[0].song.id, 'sirius-10');

  const candsBm = getRandomRuleCandidates(
    { source: 'bookmark', folderValue: 'bm-1', difficulty: 'all', minLevel: 1, maxLevel: 99 },
    mockSirius,
    [],
    [],
    bmFolders
  );
  assert.equal(candsBm.length, 1);
  assert.equal(candsBm[0].song.id, 'sirius-11');

  const randCourse = normalizeCustomCourse({
    title: 'Random Rule Course',
    tracks: [
      {
        isRandom: true,
        randomRule: {
          source: 'troupe',
          folderValue: 'sirius',
          folderLabel: 'シリウス',
          difficulty: '5',
          minLevel: 90,
          maxLevel: 95,
        },
      },
    ],
    lifeRules: customSigned.lifeRules,
  });
  assert.equal(randCourse.tracks[0].isRandom, true);
  assert.ok(formatRandomRuleSummary(randCourse.tracks[0].randomRule).includes('OLIVIER'));

  const resolvedRand = resolveCourseTracksForPlay(randCourse, mockSirius, [], [], bmFolders);
  assert.equal(resolvedRand[0].song.id, 'sirius-10');
  assert.equal(resolvedRand[0].diff.id, 5);

  const v2Token = encodeCustomCourseToken(randCourse);
  const v2Decoded = decodeCustomCourseToken(v2Token);
  assert.equal(v2Decoded.tracks[0].isRandom, true);
  assert.equal(v2Decoded.tracks[0].randomRule.folderValue, 'sirius');
  assert.equal(v2Decoded.lifeRules.trackClearRecovery, 25);
  assert.equal(v2Decoded.lifeRules.damage.perfectPlus, -2);
  assert.equal(v2Decoded.lifeRules.damage.miss, 10);

  // 5) i18n, CSS 서브바 높이 통일 & 0곡 기본값 확인
  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  for (const k of [
    'course.searchOfficialPlaceholder',
    'course.trackClearRecovery',
    'course.errMinTrackSave',
    'course.addRandomTrack',
    'course.pickerViewJacket',
  ]) {
    assert.ok(ko[k] && en[k] && ja[k], `missing ${k}`);
  }
  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.course-subbar .ctx-pill,\n.course-subbar .course-season-sel') || cssSrc.includes('.course-subbar .ctx-pill {\n  display: inline-flex;'));
  assert.ok(cssSrc.includes('.cb-picker-grid'));
  assert.ok(cssSrc.includes('.cb-jacket-card'));
  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes('tracks: [],'));
});

test('코스 결과 화면 재사용 · 어시스트 미적용 · 리트라이 제어 · 배지/텍스트/레벨 수정 검증', async () => {
  // 1) 코스 도전 시 어시스트 3종(AutoPlay, LifeRecovery, Speed) 미적용 (공식 & 자작 모두)
  const assistBase = {
    AutoPlay: true,
    LifeRecovery: true,
    LifeRecoveryMultiplier: 2.5,
    Speed: 1.5,
    Mirror: false,
  };
  const offOpts = applyCourseForcedOptions(assistBase, { Speed: 1.25 }, { isOfficial: true });
  assert.equal(offOpts.AutoPlay, false);
  assert.equal(offOpts.LifeRecovery, false);
  assert.equal(offOpts.LifeRecoveryMultiplier, 1.0);
  assert.equal(offOpts.Speed, 1.0);

  const custOpts = applyCourseForcedOptions(assistBase, {}, { isOfficial: false });
  assert.equal(custOpts.AutoPlay, false);
  assert.equal(custOpts.LifeRecovery, false);
  assert.equal(custOpts.Speed, 1.0);

  const custForcedSpd = applyCourseForcedOptions(assistBase, { Speed: 1.25 }, { isOfficial: false });
  assert.equal(custForcedSpd.Speed, 1.25);

  // 2) i18n course.noCourseSelected 존재 확인
  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  assert.ok(ko['course.noCourseSelected'] && en['course.noCourseSelected'] && ja['course.noCourseSelected']);

  // 3) course-ui.js: .ccr-forced-badges, 홀드 틱 MISS 제거, getSelectedCourseFirstTrack
  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes('ccr-forced-badges'));
  assert.ok(!courseUiSrc.includes('id="cbDmgTickMiss"'));
  assert.ok(!courseUiSrc.includes("tr('course.lifeInfoHoldTickMiss')"));
  assert.ok(courseUiSrc.includes('getSelectedCourseFirstTrack'));

  // 4) result-ui.js, live-controller.js, lobby-ui.js, styles.css 검증
  const resultUiSrc = fs.readFileSync('src/result-ui.js', 'utf8');
  assert.ok(resultUiSrc.includes('ctd-level'));
  assert.ok(resultUiSrc.includes('is-course-final'));
  assert.ok(resultUiSrc.includes('btnResultOptions'));
  assert.ok(resultUiSrc.includes('btnResultCourseTrackDetails'));

  const liveCtrlSrc = fs.readFileSync('src/live-controller.js', 'utf8');
  assert.ok(liveCtrlSrc.includes("els.btnRestart?.classList.toggle('hidden', Boolean(appState.activeCourse))"));
  assert.ok(liveCtrlSrc.includes('courseTrackContext'));

  const lobbyUiSrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(lobbyUiSrc.includes('refreshQuickSettingsChartMeta'));
  assert.ok(lobbyUiSrc.includes('getSelectedCourseFirstTrack'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('[data-theme="light"] .cr-forced-chip'));
  assert.ok(cssSrc.includes('.cb-wrap textarea'));
  assert.ok(cssSrc.includes('.result-stage-grid.is-course-final .res-analysis-panel'));
});

test('코스 개수 표기 제거 · 드롭다운 정렬 · OLIVIER Lv 표기 · 피커 레벨 범위 바 · 확인 팝업 · 전각 괄호 오프셋 검증', async () => {
  // 1) 코스 개수 표기 제거
  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.ok(!htmlSrc.includes('id="courseOfficialCountBadge"'));
  assert.ok(!htmlSrc.includes('id="courseCustomTotalCountBadge"'));

  // 2) OLIVIER Lv.? 표기 수정 확인
  assert.equal(formatLevelDisplay(getInternalLevel({ id: 5, name: 'OLIVIER', level: 'V' })), 'V');
  assert.equal(formatLevelDisplay(getInternalLevel({ id: 5, name: 'OLIVIER', level: 'X' })), 'X');

  // 3) course-ui.js, styles.css, i18n 키 검증
  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes('has-leading-bracket'));
  assert.ok(courseUiSrc.includes('openCourseConfirm'));
  assert.ok(courseUiSrc.includes('rngPickerMinLv'));
  assert.ok(courseUiSrc.includes('data-picker-diff'));

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('.ccr-title.has-leading-bracket'));
  assert.ok(cssSrc.includes('.cb-dual-range'));
  assert.ok(cssSrc.includes('.course-subbar .course-season-sel'));

  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  for (const k of [
    'course.confirmExportTitle',
    'course.confirmEditTitle',
    'course.confirmDeleteTitle',
    'course.pickerMinLv',
    'course.pickerMaxLv',
  ]) {
    assert.ok(ko[k] && en[k] && ja[k], `missing ${k}`);
  }
});

test('코스·결과 UI 개선 검증', async () => {

  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.equal(htmlSrc.includes('btnCloseCourseTrackDetailsX'), false);

  const resultUiSrc = fs.readFileSync('src/result-ui.js', 'utf8');
  assert.equal(resultUiSrc.includes('btnCloseCourseTrackDetailsX'), false);
  assert.equal(resultUiSrc.includes('<div class="res-delta-row muted"><span>LIFE</span>'), false);

  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.includes('getPickerAvailableLevelOptions'));
  assert.ok(courseUiSrc.includes('updatePickerLevelRangeInPlace'));
  assert.ok(courseUiSrc.includes("addEventListener('input'"));
  assert.ok(courseUiSrc.includes('editingInitialSnap'));
  assert.ok(courseUiSrc.includes("tr('optConfirm.title')"));
  assert.ok(courseUiSrc.includes("tr('optConfirm.back')"));
  assert.equal(courseUiSrc.includes("tr('optConfirm.continue')"), false);

  const cssSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssSrc.includes('padding-left: 12px;'));
  assert.ok(cssSrc.includes('#appConfirmModal'));
  assert.ok(cssSrc.includes('#44d4f3'));
  assert.ok(cssSrc.includes('#ffe4e6'));
  assert.ok(cssSrc.includes('.result-left-sheet .cr-gauge-label'));
  assert.ok(cssSrc.includes('.res-actions-stack .cr-detail-btn'));
});

test('4계층 오프셋 SSOT, outputLatency 토글/클램프, IDB 폴백 및 백업 확장 검증', async () => {
  const dbMod = await import('../src/storage-db.js');
  dbMod._resetIdbStateForTest();

  // 1. chart_offsets 합산 (song + chart), 클램프, 0ms 정리
  assert.deepEqual(dbMod.resolveChartOffset('s100', 4), {
    offsetMs: 0,
    songOffsetMs: 0,
    chartOffsetMs: 0,
    scope: 'none',
    key: null,
  });

  dbMod.setChartOffset({ songId: 's100', diffId: 3, scope: 'song', offsetMs: 15.4 });
  assert.equal(dbMod.getEffectiveChartOffsetMs('s100', 3), 15);
  assert.equal(dbMod.getEffectiveChartOffsetMs('s100', 4), 15); // 곡 전체 상속

  dbMod.setChartOffset({ songId: 's100', diffId: 4, scope: 'chart', offsetMs: 999 });
  assert.equal(dbMod.getEffectiveChartOffsetMs('s100', 4), 315); // 15 + 300(클램프) 합산
  assert.equal(dbMod.getEffectiveChartOffsetMs('s100', 3), 15); // EXTRA는 15 유지

  // chart 스코프 0ms로 되돌리면 chart 키만 정리되고 song 15ms 유지
  const resZeroChart = dbMod.setChartOffset({ songId: 's100', diffId: 4, scope: 'chart', offsetMs: 0 });
  assert.equal(resZeroChart.scope, 'song');
  assert.equal(resZeroChart.offsetMs, 15);

  // song 오프셋을 0으로 되돌리면 저장 건수 0
  dbMod.setChartOffset({ songId: 's100', diffId: 3, scope: 'song', offsetMs: 0 });
  assert.equal(dbMod.getSavedChartOffsetCount(), 0);

  // SSOT 합산 오프셋
  dbMod.setChartOffset({ songId: 's200', diffId: 4, scope: 'song', offsetMs: 15 });
  assert.equal(dbMod.getEffectiveAudioOffsetSec({ AudioOffsetMs: 10 }, 's200', 4), 0.025);
  assert.equal(dbMod.getEffectiveAudioOffsetSec({ AudioOffsetMs: -20 }, 's200', 4), -0.005);

  // switchOffsetScope & getChartOffsetDetail 합산 검증 (song 15ms + chart -5ms = 10ms)
  const d1 = dbMod.switchOffsetScope({ songId: 's200', diffId: 4, targetScope: 'chart', offsetMs: -5 });
  assert.equal(d1.hasSongOffset, true);
  assert.equal(d1.songOffsetMs, 15);
  assert.equal(d1.hasChartOffset, true);
  assert.equal(d1.chartOffsetMs, -5);
  assert.equal(d1.effectiveOffsetMs, 10);
  assert.equal(d1.effectiveScope, 'both');

  // 곡 전체를 +25ms로 변경해도 채보 -5ms 유지 (25 + (-5) = 20ms)
  const d2 = dbMod.switchOffsetScope({ songId: 's200', diffId: 4, targetScope: 'song', offsetMs: 25 });
  assert.equal(d2.hasChartOffset, true);
  assert.equal(d2.chartOffsetMs, -5);
  assert.equal(d2.songOffsetMs, 25);
  assert.equal(d2.effectiveOffsetMs, 20);
  assert.equal(d2.effectiveScope, 'both');
  dbMod.setChartOffset({ songId: 's200', diffId: 4, scope: 'chart', offsetMs: 0 });
  dbMod.setChartOffset({ songId: 's200', diffId: 4, scope: 'song', offsetMs: 15 });

  // 2. SoundEngine outputLatency 토글 및 클램프 검증
  const se = new SoundEngine();
  se.ctx = { outputLatency: 0.025, baseLatency: 0.01 };
  assert.equal(se.getOutputLatencySec(), 0.025);
  se.setAutoOutputLatency(false);
  assert.equal(se.getOutputLatencySec(), 0);
  assert.equal(se.getRawOutputLatencySec(), 0.025);
  se.setAutoOutputLatency(true);
  se.ctx = { outputLatency: 0.9, baseLatency: 0.01 };
  assert.equal(se.getOutputLatencySec(), 0.35);
  se.ctx = { outputLatency: -0.2, baseLatency: 0 };
  assert.equal(se.getOutputLatencySec(), 0);

  // 3. live-controller.js SSOT & AutoSFX 배속 보정 + app.js <= 500줄 검증
  const liveCtrlSrc = fs.readFileSync('src/live-controller.js', 'utf8');
  assert.ok(liveCtrlSrc.includes('getEffectiveAudioOffsetSec'));
  assert.equal(liveCtrlSrc.includes('delaySec / speed'), false);
  const appLines = fs.readFileSync('src/app.js', 'utf8').split(/\r?\n/).length;
  assert.ok(appLines <= 500, `app.js line count ${appLines} > 500`);

  // 4. profile.js chartOffsets 백업 내보내기/불러오기 및 구버전 호환
  const exported = exportProfileJson(createEmptyProfile('Tester'), dbMod.exportChartOffsetsRecord());
  const parsedExp = JSON.parse(exported);
  assert.deepEqual(parsedExp.chartOffsets, { 'song:s200': 15 });

  const impNew = importProfileJson(createEmptyProfile('Tester'), exported, 'merge');
  assert.deepEqual(impNew.importedChartOffsets, { 'song:s200': 15 });

  const legacyJson = JSON.stringify({ format: 'yumesute-sirius-profile', version: 1, records: {} });
  const impLegacy = importProfileJson(createEmptyProfile('Tester'), legacyJson, 'merge');
  assert.equal(impLegacy.importedChartOffsets, null);

  // 5. IDB 불가 시 Graceful Degradation 검증
  const dbNull = await dbMod.openDB();
  assert.equal(dbNull, null);
  assert.equal(dbMod.isIdbDisabled(), true);
  const stats = await dbMod.getAssetCacheStats();
  assert.equal(stats.idbDisabled, true);

  // 6. 신규 i18n 키 3개국어 검증
  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  for (const k of [
    'quick.chartDelay',
    'quick.chartOffset',
    'quick.offsetScopeSong',
    'quick.offsetScopeChart',
    'quick.offsetSaveBtn',
    'quick.offsetStatusDefault',
    'quick.offsetStatusSavedSong',
    'quick.offsetStatusSavedChart',
    'quick.offsetStatusSavedBoth',
    'quick.offsetStatusJustSaved',
    'quick.offsetStatusUnsaved',
    'quick.offsetStatusUnsavedClearChart',
    'quick.effectiveOffsetSummary',
    'options.autoOutputLatency',
    'options.detectedLatency',
    'options.savedChartOffsetsCount',
    'options.clearChartOffsetsBtn',
    'options.storageTitle',
    'options.storageUsage',
    'options.clearCacheBtn',
    'result.applySongOffset',
    'result.applyGlobalOffset',
    'result.offsetApplied',
  ]) {
    assert.ok(ko[k] && en[k] && ja[k], `missing i18n key ${k}`);
  }
  assert.ok(ko['quick.effectiveOffsetSummary'].includes('{song}') && ko['quick.effectiveOffsetSummary'].includes('{chart}'));

  // 8. 확인창 취소 버튼 너비, 코스 모드 배지 숨김, 사전 계산 chart-stats.json 검증
  const cssText = fs.readFileSync('styles.css', 'utf8');
  assert.ok(cssText.includes('repeat(auto-fit, minmax(0, 1fr))'));
  const lobbySrc = fs.readFileSync('src/lobby-ui.js', 'utf8');
  assert.ok(lobbySrc.includes('loadPrecomputedLevelStats'));
  assert.ok(lobbySrc.includes("if (appState.lobbyMode === 'course')"));
  const precomputedRaw = fs.readFileSync('assets/chart-stats.json', 'utf8');
  const precomputed = JSON.parse(precomputedRaw);
  assert.equal(precomputed.v, 4);
  assert.ok(precomputed.count >= 1500);
  const firstStat = Object.values(precomputed.entries)[0];
  assert.ok(firstStat && Number.isFinite(firstStat.judgedCount) && Array.isArray(firstStat.patternIds));

  dbMod._resetIdbStateForTest();

  // 7. migrateChartStatsFromLocalStorage 무손실 이관 모의 검증 (성공 시 삭제, 실패 시 보존)
  const prevLs = globalThis.localStorage;
  const prevIdb = globalThis.indexedDB;
  try {
    const lsStore = new Map();
    globalThis.localStorage = {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => lsStore.set(k, String(v)),
      removeItem: (k) => lsStore.delete(k),
    };
    lsStore.set(
      'yumesute_chart_stats_v3',
      JSON.stringify({
        v: 3,
        entries: {
          's1:4': { judgedCount: 123, avgNps: 6.5, peakNps: 11, durationSec: 120 },
        },
      })
    );
    const idbRows = new Map();
    globalThis.indexedDB = {
      open() {
        const req = {
          result: {
            objectStoreNames: { contains: () => true },
            transaction() {
              const tx = {
                oncomplete: null,
                onerror: null,
                onabort: null,
                objectStore() {
                  return {
                    put(item) {
                      idbRows.set(item.key, item);
                    },
                  };
                },
              };
              queueMicrotask(() => tx.oncomplete?.());
              return tx;
            },
          },
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
        };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };

    const migRes = await dbMod.migrateChartStatsFromLocalStorage('yumesute_chart_stats_v3');
    assert.equal(migRes.migrated, 1);
    assert.equal(migRes.removedLegacy, true);
    assert.equal(lsStore.has('yumesute_chart_stats_v3'), false);
    assert.equal(idbRows.get('s1:4')?.judgedCount, 123);
  } finally {
    dbMod._resetIdbStateForTest();
    globalThis.localStorage = prevLs;
    globalThis.indexedDB = prevIdb;
  }
});

test('자작 코스 강제 옵션 확장, 라이프 상세, 피커 배지 및 더보기 메뉴 검증', async () => {
  const coursesMod = await import('../src/courses.js');
  const fo = coursesMod.normalizeForcedOptions({
    AccuracyMode: 'up',
    NoteThickness: 8.4,
    StageOpacity: 0.42,
    FastSlowDisplayMode: 'both',
    ShowJudgeText: false,
    AudioOffsetMs: 25,
    VideoOffsetMs: -15,
    JudgeOffsetMs: 10,
  });
  assert.equal(fo.AccuracyMode, undefined);
  assert.equal(fo.NoteThickness, 8.5);
  assert.equal(fo.StageOpacity, 0.4);
  assert.equal(fo.FastSlowDisplayMode, 'both');
  assert.equal(fo.ShowJudgeText, false);
  assert.equal(fo.AudioOffsetMs, 25);
  assert.equal(fo.VideoOffsetMs, -15);
  assert.equal(fo.JudgeOffsetMs, 10);

  const applied = coursesMod.applyCourseForcedOptions(
    { ...DEFAULT_OPTIONS, JudgeType: 2, VisibleJudgments: { perfectPlus: true, perfect: true, great: true, good: true, bad: true, miss: true } },
    fo,
    { isOfficial: false }
  );
  assert.equal(applied.NoteThickness, 8.5);
  assert.equal(applied.StageOpacity, 0.4);
  assert.equal(applied.FastSlowDisplayMode, 'both');
  assert.equal(applied.JudgeType, 1);
  assert.equal(applied.VisibleJudgments.perfectPlus, false);
  assert.equal(applied.VisibleJudgments.miss, false);
  assert.equal(applied.AudioOffsetMs, 25);
  assert.equal(applied.VideoOffsetMs, -15);
  assert.equal(applied.JudgeOffsetMs, 10);

  const chips = coursesMod.formatForcedOptionsSummary(fo);
  assert.ok(chips.some((c) => c.includes('THICK 8.5')));
  assert.ok(chips.some((c) => c.includes('BG OP 40%')));
  assert.ok(chips.some((c) => c.includes('F/S ALL')));
  assert.ok(chips.some((c) => c.includes('JUDGE TXT OFF')));
  assert.ok(chips.some((c) => c.includes('A-OFF +25ms')));

  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  assert.ok(courseUiSrc.indexOf('course-tracks-box') < courseUiSrc.indexOf('cr-forced-row'));
  assert.ok(courseUiSrc.includes('cb-opt-group'));
  assert.ok(courseUiSrc.includes('cb-yaneura-badge'));
  assert.ok(courseUiSrc.includes('cb-mini-lv-strip'));
  assert.ok(courseUiSrc.includes('cli-hero-card'));
  assert.equal(courseUiSrc.includes('course.lifeInfoRecovery'), false);
  assert.equal(courseUiSrc.includes('cbForceAccMode'), false);
  assert.ok(courseUiSrc.includes('more-menu-popover'));

  const modalsUiSrc = fs.readFileSync('src/modals-ui.js', 'utf8');
  assert.ok(modalsUiSrc.includes('more-menu-popover'));

  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  for (const k of [
    'common.share',
    'common.more',
    'bookmark.saveJson',
    'course.optGroupPlay',
    'course.optGroupVisual',
    'course.optGroupTiming',
    'course.optActiveCount',
    'course.forceNoteThickness',
    'course.forceStageOpacity',
    'course.forceFastSlow',
    'course.forceJudgeText',
    'course.forceAudioOffset',
    'course.forceVideoOffset',
    'course.forceJudgeOffset',
  ]) {
    assert.ok(ko[k] && en[k] && ja[k], `missing ${k}`);
  }
});

test('expanded forced options, course filters, local yaneura guard, and bookmark/menu cleanup', async () => {
  const {
    applyCourseForcedOptions,
    countActiveCourseFilters,
    courseHasLocalOnlyTracks,
    DEFAULT_COURSE_FILTERS,
    formatForcedOptionsDetailed,
    isLocalOnlySongId,
    matchesCourseFilters,
    normalizeCustomCourse,
    normalizeForcedOptions,
  } = await import('../src/courses.js');

  const fo = normalizeForcedOptions({
    JudgeType: 0,
    FastSlowScale: 2.24,
    FastSlowPosY: 38,
    FastSlowRotation: -45,
    VisibleJudgments: { perfectPlus: false, perfect: true, great: false },
    JudgeTextScale: 1.4,
    JudgeTextPosY: 52,
    JudgeTextRotation: 90,
  });
  assert.equal(fo.JudgeType, 0);
  assert.equal(fo.FastSlowScale, 2.2);
  assert.equal(fo.FastSlowPosY, 38);
  assert.equal(fo.FastSlowRotation, -45);
  assert.deepEqual(fo.VisibleJudgments, { perfectPlus: false, perfect: true, great: false });
  assert.equal(fo.JudgeTextScale, 1.4);
  assert.equal(fo.JudgeTextPosY, 52);
  assert.equal(fo.JudgeTextRotation, 90);

  const applied = applyCourseForcedOptions(
    { VisibleJudgments: { perfectPlus: true, perfect: true, great: true, good: true, bad: true, miss: true } },
    fo
  );
  assert.equal(applied.JudgeType, 0);
  assert.equal(applied.FastSlowRotation, -45);
  assert.equal(applied.JudgeTextRotation, 90);
  assert.equal(applied.VisibleJudgments.perfectPlus, false);
  assert.equal(applied.VisibleJudgments.perfect, true);
  assert.equal(applied.VisibleJudgments.great, false);
  assert.equal(applied.VisibleJudgments.good, true);

  const detailed = formatForcedOptionsDetailed(fo);
  assert.ok(detailed.some((d) => d.label === 'F/S ROT -45°' && d.desc.includes('-45°')));
  assert.ok(detailed.some((d) => d.label === 'J-ROT 90°' && d.desc.includes('90°')));
  assert.ok(detailed.some((d) => d.label.includes('P+:OFF') && d.desc.length > 0));

  // Local-only vs official Yaneura track validation
  assert.equal(isLocalOnlySongId('sirius-12'), false);
  assert.equal(isLocalOnlySongId('yaneura-20105'), false);
  assert.equal(isLocalOnlySongId('uploaded-1700000000'), true);
  assert.equal(isLocalOnlySongId('local-custom'), true);

  const customLocalCourse = normalizeCustomCourse({
    title: 'Local Yaneura',
    tracks: [{ songId: 'uploaded-1234', diffId: 99, title: 'My Chart', diffName: 'CUSTOM', level: '★' }],
  });
  assert.equal(customLocalCourse.tracks[0].diffId, 99);
  assert.equal(courseHasLocalOnlyTracks(customLocalCourse), true);

  const officialYaneuraCourse = normalizeCustomCourse({
    title: 'Official Yaneura',
    tracks: [{ songId: 'yaneura-20105', diffId: 5, title: 'Yaneura Song', diffName: 'OLIVIER', level: 'IV' }],
    forcedOptions: fo,
  });
  assert.equal(courseHasLocalOnlyTracks(officialYaneuraCourse), false);

  // Course filter matching
  const sampleCourses = [
    {
      id: 'cc-1',
      isOfficial: false,
      tracks: [{ isRandom: false, songId: 'sirius-1', diffId: 4 }],
      forcedOptions: { Mirror: true },
    },
    {
      id: 'cc-2',
      isOfficial: false,
      tracks: [{ isRandom: false, songId: 'sirius-2', diffId: 5 }],
      forcedOptions: {},
    },
  ];
  const sampleSongs = [
    { id: 'sirius-1', difficulties: [{ id: 4, level: '27', rawLevel: 27 }] },
    { id: 'sirius-2', difficulties: [{ id: 5, level: 'IV', rawLevel: 93 }] },
  ];
  const sampleProfile = {
    courseRecords: {
      'custom:cc-1': { normalCleared: true, hotCleared: false, fc: true, bestTotalAccuracy: 295.5, bestAccuracy: 98.5, playCount: 1 },
    },
  };
  assert.equal(
    countActiveCourseFilters({ ...DEFAULT_COURSE_FILTERS, forcedMode: 'has', forcedOptionKeys: ['Mirror'] }, { isCustomTab: false }),
    0
  );
  assert.equal(
    countActiveCourseFilters({ ...DEFAULT_COURSE_FILTERS, forcedMode: 'has', forcedOptionKeys: ['Mirror'] }, { isCustomTab: true }),
    2
  );
  assert.equal(
    matchesCourseFilters(
      sampleCourses[0],
      { ...DEFAULT_COURSE_FILTERS, clearStatusSet: ['fc'], forcedMode: 'has', forcedOptionKeys: ['Mirror'] },
      { profile: sampleProfile, allSongs: sampleSongs, isCustomTab: true }
    ),
    true
  );
  assert.equal(
    matchesCourseFilters(
      sampleCourses[1],
      { ...DEFAULT_COURSE_FILTERS, clearStatusSet: ['fc'] },
      { profile: sampleProfile, allSongs: sampleSongs, isCustomTab: true }
    ),
    false
  );
  assert.equal(
    matchesCourseFilters(
      sampleCourses[1],
      { ...DEFAULT_COURSE_FILTERS, minLevel: 90, maxLevel: 99 },
      { profile: sampleProfile, allSongs: sampleSongs, isCustomTab: true }
    ),
    true
  );

  // HTML & Bookmark cleanup checks
  const htmlSrc = fs.readFileSync('index.html', 'utf8');
  assert.equal(htmlSrc.includes('btnOpenCourseFromMenu'), false);
  assert.equal(htmlSrc.includes('btnDoneCourseModal'), false);
  assert.ok(htmlSrc.includes('btnToggleCourseFilters'));
  assert.ok(htmlSrc.includes('courseModalFooterActions'));

  const stylesSrc = fs.readFileSync('styles.css', 'utf8');
  assert.ok(stylesSrc.includes('flex-shrink: 0;'));
  assert.ok(stylesSrc.includes('.course-modal-footer-actions'));
  assert.equal(stylesSrc.includes('max-height: 62px;'), false);

  const modalsUiSrc = fs.readFileSync('src/modals-ui.js', 'utf8');
  assert.equal(modalsUiSrc.includes('itemShareCopy'), false);
  assert.ok(modalsUiSrc.includes('is-portaled'));
  const switchTabMatch = modalsUiSrc.match(/export function switchProfileTab[\s\S]*?^}/m);
  assert.ok(switchTabMatch && !switchTabMatch[0].includes('scrollTop = 0'));

  const [{ default: ko }, { default: en }, { default: ja }] = await Promise.all([
    import('../src/i18n/ko.js'),
    import('../src/i18n/en.js'),
    import('../src/i18n/ja.js'),
  ]);
  for (const k of [
    'common.reset',
    'course.filterTitle',
    'course.filterForcedCustomOnly',
    'course.foDesc.mirrorOn',
    'course.foDesc.fastSlowRot',
    'course.foDesc.judgeTextRot',
    'langInit.confirmTitle',
    'langInit.confirmDesc',
    'langInit.confirmOk',
    'langInit.confirmBack',
  ]) {
    assert.ok(ko[k] && en[k] && ja[k], `missing ${k}`);
  }
  assert.ok(ko['langInit.confirmDesc'].includes('우측 메뉴에서 변경 가능합니다'));
  assert.ok(htmlSrc.includes('id="langSelectModal"'));
  assert.ok(htmlSrc.includes('data-init-lang="ko"'));
  assert.ok(htmlSrc.includes('data-init-lang="en"'));
  assert.ok(htmlSrc.includes('data-init-lang="ja"'));
  const stateSrc = fs.readFileSync('src/state.js', 'utf8');
  assert.ok(stateSrc.includes('LANG_SELECTED_KEY'));
});

test('로컬 오프라인 전용 모드 전환 및 외부 참조/온라인 코스 제거 검증', async () => {
  const siriusMod = await import('../src/sirius-client.js');
  assert.equal(siriusMod.ASSET_BASE_URL, '.');
  assert.equal(siriusMod.API_BASE_URL, undefined);

  const coursesMod = await import('../src/courses.js');
  assert.equal(coursesMod.fetchOnlineCustomCourses, undefined);
  assert.equal(coursesMod.publishOnlineCustomCourse, undefined);
  assert.equal(coursesMod.deleteOnlineCustomCourse, undefined);
  assert.equal(coursesMod.isOwnedOnlineCourse, undefined);

  const coursesSrc = fs.readFileSync('src/courses.js', 'utf8');
  assert.ok(!coursesSrc.includes('/api/custom-courses'));
  assert.ok(!coursesSrc.includes('API_BASE_URL'));

  const courseUiSrc = fs.readFileSync('src/course-ui.js', 'utf8');
  for (const forbidden of ['btnCoursePublishOnline', 'btnCourseDeleteOnline', 'custom_online', 'loadOnlineCourses', 'inpOnlineCourseSearch']) {
    assert.ok(!courseUiSrc.includes(forbidden), 'course-ui.js must not contain ' + forbidden);
  }

  const serverSrc = fs.readFileSync('server.mjs', 'utf8');
  assert.ok(!/\bfetch\s*\(/.test(serverSrc), 'server.mjs must not perform outbound fetch');
  assert.ok(serverSrc.includes('/api/sirius/courses'));
  assert.ok(serverSrc.includes('.pages-assets'));
  assert.ok(serverSrc.includes("connect-src 'self';"));

  const audioSrc = fs.readFileSync('src/audio.js', 'utf8');
  assert.ok(!audioSrc.includes('resolveRemoteStaticAssetUrl'));
  assert.ok(!audioSrc.includes('ASSET_BASE_URL'));

  const statsSrc = fs.readFileSync('src/level-stats.js', 'utf8');
  assert.ok(!statsSrc.includes('ASSET_BASE_URL'));
  const { PRECOMPUTED_CHART_STATS_URL, resolvePrecomputedChartStatsUrl } = await import('../src/level-stats.js');
  assert.equal(PRECOMPUTED_CHART_STATS_URL, './assets/chart-stats.json');
  assert.equal(resolvePrecomputedChartStatsUrl(), './assets/chart-stats.json');

  const swSrc = fs.readFileSync('sw.js', 'utf8');
  assert.ok(!swSrc.includes('ASSET_ORIGIN'));
  assert.ok(swSrc.includes('url.origin !== self.location.origin'));

  const buildSrc = fs.readFileSync('scripts/build-static.mjs', 'utf8');
  assert.ok(!buildSrc.includes('VITE_API_BASE_URL'));
  assert.ok(buildSrc.includes("connect-src 'self';"));

  const forbiddenPatterns = [
    'assets.yourdomain.com',
    'workers.dev',
    'netlify.app',
    'raw.githubusercontent.com',
    'cdn.jsdelivr.net',
    'redive.estertion.win',
    '/.netlify/images',
    '/api/custom-courses',
  ];
  const filesToAudit = [
    'server.mjs',
    'sw.js',
    'scripts/build-static.mjs',
    'scripts/preview-static.mjs',
    'scripts/generate-chart-stats.mjs',
    ...fs.readdirSync('src').filter((f) => f.endsWith('.js')).map((f) => 'src/' + f),
  ];
  for (const file of filesToAudit) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pat of forbiddenPatterns) {
      assert.ok(!content.includes(pat), file + ' must not contain ' + pat);
    }
  }

  assert.equal(fs.existsSync('scripts/build-exe.mjs'), true);
  const pkgJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.equal(pkgJson.scripts['build:exe'], 'node scripts/build-exe.mjs');
  assert.ok(serverSrc.includes('node:sea'));
  assert.ok(serverSrc.includes('--lan'));
  assert.ok(serverSrc.includes('--no-open'));

  for (const rel of [
    'local-assets/master/MusicMaster.json',
    'local-assets/master/LiveMaster.json',
    'local-assets/master/MusicCourseMaster.json',
    'local-assets/master/CourseTrophies.json',
    'local-assets/another.json',
  ]) {
    assert.equal(fs.existsSync(rel), true, 'missing ' + rel);
  }
  const musicSkeletonDirs = fs.readdirSync('local-assets/music', { withFileTypes: true }).filter((d) => d.isDirectory());
  assert.ok(musicSkeletonDirs.length >= 400);
  const sampleFiles = fs.readdirSync('local-assets/music/' + musicSkeletonDirs[0].name);
  assert.deepEqual(sampleFiles, ['.gitkeep']);
});
