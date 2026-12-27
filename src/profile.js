/**
 * 유메스테 プレイヤーレート(플레이어 레이팅), 星章(성장) 및 로컬 프로필 관리 모듈
 * - 참고: 월드 다이 스타 꿈의 스텔라리움 시스템(2.3) 공식 레이팅·성장 구조
 * - 계정 연동 없이 localStorage 저장 + JSON 파일 내보내기/불러오기 지원
 */

import { formatLevelDisplay, getInternalLevel, LEVEL_BOUNDS } from './catalog.js';

export const PROFILE_STORAGE_KEY = 'yumesute_sirius_profile_v1';
export const RATING_TOP_COUNT = 30;

/**
 * プレイヤーレート(플레이어 레이트) 등급 색상 구간
 */
export const RATE_TIERS = [
  { min: 1000, id: 'rainbow',     glow: 'rainbow', name: '虹 (RAINBOW)',     css: 'linear-gradient(135deg,#ff6b9d,#fde047,#4ade80,#38bdf8,#c084fc)', textCss: 'linear-gradient(180deg,#f472b6 0%,#e879f9 42%,#67e8f9 100%)', textColor: '#ffffff' },
  { min: 950,  id: 'gold_p',      glow: 'gold',    name: '黄金 (GOLD+)',     css: 'linear-gradient(135deg,#fffbeb,#fde047,#f59e0b)', textCss: 'linear-gradient(180deg,#fffbeb 0%,#fde047 50%,#f59e0b 100%)', textColor: '#1e1b08' },
  { min: 900,  id: 'gold',        glow: 'gold',    name: '金 (GOLD)',        css: 'linear-gradient(135deg,#fde047,#f59e0b)', textCss: 'linear-gradient(180deg,#fef08a 0%,#fbbf24 55%,#d97706 100%)', textColor: '#1e1b08' },
  { min: 850,  id: 'silver',      glow: null,      name: '銀 (SILVER)',      css: 'linear-gradient(135deg,#f8fafc,#94a3b8)', textCss: 'linear-gradient(180deg,#ffffff 0%,#cbd5e1 65%,#94a3b8 100%)', textColor: '#0f172a' },
  { min: 800,  id: 'bronze',      glow: null,      name: '銅 (BRONZE)',      css: 'linear-gradient(135deg,#fdba74,#d97706,#9a3412)', textCss: 'linear-gradient(180deg,#fed7aa 0%,#ea580c 60%,#9a3412 100%)', textColor: '#fff7ed' },
  { min: 750,  id: 'red_grad',    glow: null,      name: '赤+ (RED GRAD)',   css: 'linear-gradient(135deg,#fecdd3,#f43f5e,#be123c)', textCss: 'linear-gradient(180deg,#fecdd3 0%,#fb7185 55%,#be123c 100%)', textColor: '#ffffff' },
  { min: 700,  id: 'red',         glow: null,      name: '赤 (RED)',         css: 'linear-gradient(135deg,#f87171,#dc2626)', textCss: 'linear-gradient(180deg,#fca5a5 0%,#ef4444 100%)', textColor: '#ffffff' },
  { min: 650,  id: 'pink_grad',   glow: null,      name: '桃+ (PINK GRAD)',  css: 'linear-gradient(135deg,#fce7f3,#f472b6,#db2777)', textCss: 'linear-gradient(180deg,#fce7f3 0%,#f472b6 55%,#db2777 100%)', textColor: '#ffffff' },
  { min: 600,  id: 'pink',        glow: null,      name: '桃 (PINK)',        css: 'linear-gradient(135deg,#f9a8d4,#ec4899)', textCss: 'linear-gradient(180deg,#fbcfe8 0%,#ec4899 100%)', textColor: '#ffffff' },
  { min: 550,  id: 'purple_grad', glow: null,      name: '紫+ (PURPLE GRAD)',css: 'linear-gradient(135deg,#f3e8ff,#c084fc,#7e22ce)', textCss: 'linear-gradient(180deg,#f3e8ff 0%,#c084fc 55%,#7e22ce 100%)', textColor: '#ffffff' },
  { min: 500,  id: 'purple',      glow: null,      name: '紫 (PURPLE)',      css: 'linear-gradient(135deg,#d8b4fe,#9333ea)', textCss: 'linear-gradient(180deg,#e9d5ff 0%,#a855f7 100%)', textColor: '#ffffff' },
  { min: 450,  id: 'blue_grad',   glow: null,      name: '青+ (BLUE GRAD)',  css: 'linear-gradient(135deg,#dbeafe,#60a5fa,#1d4ed8)', textCss: 'linear-gradient(180deg,#dbeafe 0%,#60a5fa 55%,#1d4ed8 100%)', textColor: '#ffffff' },
  { min: 400,  id: 'blue',        glow: null,      name: '青 (BLUE)',        css: 'linear-gradient(135deg,#93c5fd,#2563eb)', textCss: 'linear-gradient(180deg,#bfdbfe 0%,#3b82f6 100%)', textColor: '#ffffff' },
  { min: 350,  id: 'cyan_grad',   glow: null,      name: '水+ (CYAN GRAD)',  css: 'linear-gradient(135deg,#cffafe,#38bdf8,#0284c7)', textCss: 'linear-gradient(180deg,#cffafe 0%,#38bdf8 55%,#0284c7 100%)', textColor: '#082f49' },
  { min: 300,  id: 'cyan',        glow: null,      name: '水 (CYAN)',        css: 'linear-gradient(135deg,#67e8f9,#0ea5e9)', textCss: 'linear-gradient(180deg,#a5f3fc 0%,#0ea5e9 100%)', textColor: '#082f49' },
  { min: 250,  id: 'green_grad',  glow: null,      name: '緑+ (GREEN GRAD)', css: 'linear-gradient(135deg,#dcfce7,#4ade80,#15803d)', textCss: 'linear-gradient(180deg,#dcfce7 0%,#4ade80 55%,#15803d 100%)', textColor: '#052e16' },
  { min: 200,  id: 'green',       glow: null,      name: '緑 (GREEN)',       css: 'linear-gradient(135deg,#86efac,#16a34a)', textCss: 'linear-gradient(180deg,#bbf7d0 0%,#22c55e 100%)', textColor: '#052e16' },
  { min: 0,    id: 'white',       glow: null,      name: '白 (BEGINNER)',    css: 'linear-gradient(135deg,#475569,#334155)', textCss: 'linear-gradient(180deg,#ffffff 0%,#e2e8f0 100%)', textColor: '#f8fafc' },
];

/**
 * 星章(성장) 획득률 등급 색상 구간 (OLIVIER 전용 — 실측 컷 기준)
 */
export const SEISHOU_TIERS = [
  { min: 98, id: 'rainbow_pp', glow: 'rainbow', name: '虹++', css: 'linear-gradient(135deg,#fff08a,#ff6b9d,#38bdf8,#c084fc)', iconStops: ['#fef08a', '#ff7ac6', '#38bdf8', '#c084fc'], textColor: '#ffffff' },
  { min: 95, id: 'rainbow_p',  glow: 'rainbow', name: '虹+',  css: 'linear-gradient(135deg,#ff6b9d,#fde047,#4ade80,#38bdf8,#c084fc)', iconStops: ['#ff7ac6', '#fde047', '#4ade80', '#38bdf8', '#c084fc'], textColor: '#ffffff' },
  { min: 90, id: 'rainbow',    glow: 'rainbow', name: '虹',   css: 'linear-gradient(135deg,#f472b6,#facc15,#38bdf8,#a855f7)', iconStops: ['#f472b6', '#facc15', '#38bdf8', '#a855f7'], textColor: '#ffffff' },
  { min: 85, id: 'gold_pp',    glow: 'gold',    name: '金++', css: 'linear-gradient(135deg,#fffbeb,#fde047,#d97706)', iconStops: ['#fffbeb', '#fde047', '#d97706'], textColor: '#1e1b08' },
  { min: 80, id: 'gold_p',     glow: 'gold',    name: '金+',  css: 'linear-gradient(135deg,#fef08a,#f59e0b,#b45309)', iconStops: ['#fef08a', '#f59e0b', '#b45309'], textColor: '#1e1b08' },
  { min: 75, id: 'gold',       glow: 'gold',    name: '金',   css: 'linear-gradient(135deg,#fde047,#d97706)', iconStops: ['#fde047', '#f59e0b', '#b45309'], textColor: '#1e1b08' },
  { min: 70, id: 'silver_pp',  glow: null,      name: '銀++', css: 'linear-gradient(135deg,#ffffff,#e2e8f0,#94a3b8)', iconStops: ['#ffffff', '#e2e8f0', '#94a3b8'], textColor: '#0f172a' },
  { min: 60, id: 'silver_p',   glow: null,      name: '銀+',  css: 'linear-gradient(135deg,#f1f5f9,#cbd5e1,#64748b)', iconStops: ['#f8fafc', '#cbd5e1', '#64748b'], textColor: '#0f172a' },
  { min: 50, id: 'silver',     glow: null,      name: '銀',   css: 'linear-gradient(135deg,#cbd5e1,#64748b)', iconStops: ['#e2e8f0', '#94a3b8', '#64748b'], textColor: '#0f172a' },
  { min: 40, id: 'bronze_pp',  glow: null,      name: '銅++', css: 'linear-gradient(135deg,#fed7aa,#ea580c,#9a3412)', iconStops: ['#fed7aa', '#ea580c', '#9a3412'], textColor: '#fff7ed' },
  { min: 30, id: 'bronze_p',   glow: null,      name: '銅+',  css: 'linear-gradient(135deg,#fdba74,#c2410c,#7c2d12)', iconStops: ['#fdba74', '#d97706', '#9a3412'], textColor: '#fff7ed' },
  { min: 20, id: 'bronze',     glow: null,      name: '銅',   css: 'linear-gradient(135deg,#d97706,#78350f)', iconStops: ['#fcd34d', '#b45309', '#78350f'], textColor: '#fef3c7' },
  { min: 0,  id: 'base',       glow: null,      name: '一般', css: 'linear-gradient(135deg,#475569,#334155)', iconStops: ['#cbd5e1', '#94a3b8', '#64748b'], textColor: '#f8fafc' },
];

export function getRateTier(totalRate) {
  const val = Number(totalRate) || 0;
  return RATE_TIERS.find((t) => val >= t.min) || RATE_TIERS[RATE_TIERS.length - 1];
}

export function getSeishouTier(percent) {
  const val = Number(percent) || 0;
  return SEISHOU_TIERS.find((t) => val >= t.min) || SEISHOU_TIERS[SEISHOU_TIERS.length - 1];
}

export function getTierProgressPercent(value, currentTier, nextTier) {
  if (!nextTier) return 100;
  const min = Number(currentTier?.min) || 0;
  const max = Number(nextTier.min);
  if (!Number.isFinite(max) || max <= min) return 100;
  const pct = ((Number(value) || 0) - min) / (max - min);
  return Math.max(0, Math.min(100, Math.round(pct * 10000) / 100));
}

/**
 * 유메스테 공식 달성률 등급 계산 (101.00% 스케일)
 */
export function getAccuracyGrade(accuracy) {
  const a = Number(accuracy) || 0;
  if (a >= 100.95) return 'SSS';
  if (a >= 100.75) return 'SS+';
  if (a >= 100.50) return 'SS';
  if (a >= 100.25) return 'S+';
  if (a >= 100.00) return 'S';
  if (a >= 98.00) return 'A+';
  if (a >= 95.00) return 'A';
  if (a >= 90.00) return 'B';
  if (a >= 80.00) return 'C';
  return 'D';
}

export function getAccuracyTier(accuracy) {
  const a = Number(accuracy) || 0;
  if (a >= 100.95) return 'sss';
  if (a >= 100.00) return 's';
  return 'sub';
}

/**
 * 단곡 레이트 계산 공식 (プレイヤーレート — NORMAL~STELLA 대상, OLIVIER/LongVer 제외)
 * - 101.00%: L + 6.05 (이론치)
 * - 100.95%~101.00%: L + 6.00 + (A - 100.95)
 * - 100.75%~100.95%: L + 4.50 + 7.5 * (A - 100.75)
 * - 100.50%~100.75%: L + 3.00 + 6.0 * (A - 100.50)
 * - 100.00%~100.50%: L + 1.50 + 3.0 * (A - 100.00)
 * -  98.00%~100.00%: L + 0.75 * (A - 98.00)  (98.00% = 정확히 L)
 * -  95.00%~ 98.00%: L * (0.75 + (A - 95.00) / 12)
 * -  90.00%~ 95.00%: L * (0.50 + (A - 90.00) / 20)
 * -  80.00%~ 90.00%: L * A / 180
 * -  < 80.00% 또는 미클리어(life<=0): 0
 */
export function calculateSingleChartRate(level, accuracy, cleared = true) {
  const L = Number(level);
  const A = Math.min(101.0, Math.max(0, Number(accuracy) || 0));
  if (!cleared || !Number.isFinite(L) || L <= 0 || L >= LEVEL_BOUNDS.olivierMin) return 0;
  if (A < 80.0) return 0;

  let rate = 0;
  if (A >= 100.95) {
    rate = L + 6.0 + (A - 100.95);
  } else if (A >= 100.75) {
    rate = L + 4.5 + 7.5 * (A - 100.75);
  } else if (A >= 100.50) {
    rate = L + 3.0 + 6.0 * (A - 100.50);
  } else if (A >= 100.00) {
    rate = L + 1.5 + 3.0 * (A - 100.00);
  } else if (A >= 98.00) {
    rate = L + 0.75 * (A - 98.00);
  } else if (A >= 95.00) {
    rate = L * (0.75 + (A - 95.00) / 12);
  } else if (A >= 90.00) {
    rate = L * (0.50 + (A - 90.00) / 20);
  } else {
    rate = (L * A) / 180;
  }

  return Math.round(rate * 1000) / 1000;
}

/**
 * OLIVIER 단곡 최대 星章 (이론치): (OLIVIER 수치 1..10 + 6) × 10
 * - 예: I(1) -> 70, IV(4) -> 100, V(5) -> 110, VII(7) -> 130, X(10) -> 160
 */
export function getOlivierMaxSeishou(internalLevel) {
  const lv = Number(internalLevel);
  if (!Number.isFinite(lv) || lv < LEVEL_BOUNDS.olivierMin || lv > LEVEL_BOUNDS.olivierMax) {
    return 0;
  }
  const olivierRank = lv - 89; // 90->1 (I), 99->10 (X)
  return (olivierRank + 6) * 10;
}

export const OLIVIER_PRECISION_THRESHOLDS = [100, 75, 50, 30, 10];

/**
 * OLIVIER 달성률 기반 星章 계산
 * - 100.95%(SSS): olivierRank * 10 + 50
 * - 100.70%~100.95%: 0.05%마다 +1
 * - 100.00%~100.70%: 0.10%마다 +1
 * - < 100.00%: 1.00%마다 비례 증가
 */
export function calculateOlivierAccSeishou(olivierRank, accuracy) {
  const rank = Number(olivierRank);
  const acc = Math.min(101.0, Math.max(0, Number(accuracy) || 0));
  if (!Number.isFinite(rank) || rank < 1 || rank > 10 || acc <= 0) return 0;

  const accMax = rank * 10 + 50;
  if (acc >= 100.95) return accMax;
  if (acc >= 100.70) {
    return accMax - 5 + Math.floor((acc - 100.70 + 1e-9) / 0.05);
  }
  if (acc >= 100.00) {
    return accMax - 12 + Math.floor((acc - 100.00 + 1e-9) / 0.10);
  }
  return Math.max(0, Math.floor(((accMax - 12) * Math.floor(acc + 1e-9)) / 100));
}

/**
 * OLIVIER 램프 기반 星章 보너스 (FC +2, AP +3 -> 합계 +5)
 */
export function calculateOlivierLampSeishou(record) {
  if (!record?.cleared) return 0;
  if (record.ap || record.apPlus) return 5;
  if (record.fc) return 2;
  return 0;
}

/**
 * OLIVIER PERFECT 이하 판정 수 기반 星章 보너스 (100/75/50/30/10개 이하 각 +1, 최대 +5)
 */
export function calculateOlivierPrecisionSeishou(nonPP, cleared = true) {
  if (!cleared) return 0;
  const n = Number(nonPP);
  if (!Number.isFinite(n)) return 0;
  let pts = 0;
  for (const th of OLIVIER_PRECISION_THRESHOLDS) {
    if (n <= th) pts += 1;
  }
  return pts;
}

/**
 * OLIVIER 단곡 획득 星章 계산
 * - 이론치(maxStar) 조건: AP 달성 AND PERFECT 이하 판정 10개 이하 기록 (각각 최고 기록 인정)
 */
export function calculateOlivierSeishou(record) {
  if (!record || !record.cleared) return { earned: 0, max: 0, isMax: false };
  const max = getOlivierMaxSeishou(record.internalLevel);
  if (max <= 0) return { earned: 0, max: 0, isMax: false };

  const olivierRank = Number(record.internalLevel) - 89;
  const hasAp = Boolean(record.ap || record.apPlus);
  const nonPP =
    record.minNonPerfectPlus !== null &&
    record.minNonPerfectPlus !== undefined &&
    Number.isFinite(Number(record.minNonPerfectPlus))
      ? Number(record.minNonPerfectPlus)
      : Infinity;

  if (hasAp && nonPP <= 10) {
    return { earned: max, max, isMax: true };
  }

  const accStars = calculateOlivierAccSeishou(olivierRank, record.bestAccuracy);
  const lampStars = calculateOlivierLampSeishou(record);
  const precStars = calculateOlivierPrecisionSeishou(nonPP, true);
  const earned = Math.max(0, Math.min(max - 1, accStars + lampStars + precStars));

  return {
    earned,
    max,
    isMax: false,
  };
}

export function makeRecordKey(songId, diffId) {
  return `${songId}:${diffId}`;
}

export function createEmptyProfile(nickname = 'Stellarium Player') {
  return {
    version: 1,
    nickname,
    updatedAt: new Date().toISOString(),
    records: {},
    courseRecords: {},
    pinnedCourseTrophyId: null,
  };
}

/**
 * localStorage에서 프로필 로드
 */
export function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (!raw) return createEmptyProfile();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.records !== 'object') {
      return createEmptyProfile();
    }
    return {
      version: 1,
      nickname: String(parsed.nickname || 'Stellarium Player').slice(0, 24),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      records: parsed.records || {},
      courseRecords:
        parsed.courseRecords && typeof parsed.courseRecords === 'object' ? parsed.courseRecords : {},
      pinnedCourseTrophyId: parsed.pinnedCourseTrophyId || null,
    };
  } catch {
    return createEmptyProfile();
  }
}

export function saveProfile(profile) {
  try {
    profile.updatedAt = new Date().toISOString();
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

/**
 * 플레이 결과를 프로필에 반영 (최고 기록 병합)
 * 반환: { record, isNewBestAccuracy, prevRate, newRate, seishouInfo }
 */
export function recordPlayResult(profile, song, diff, summary) {
  const key = makeRecordKey(song.id, diff.id);
  const prev = profile.records[key];
  const internalLevel = getInternalLevel(diff);
  const isOlivier = diff.id === 5 || internalLevel >= LEVEL_BOUNDS.olivierMin;
  const isLongVersion = Boolean(song.isLongVersion);
  const isYaneura = Boolean(song.isYaneura);
  const cleared =
    summary.cleared !== undefined
      ? Boolean(summary.cleared)
      : !summary.failed && (summary.life ?? 0) > 0;
  const acc = Number(summary.accuracy) || 0;
  const nonPP = Number.isFinite(Number(summary.nonPerfectPlusCount))
    ? Number(summary.nonPerfectPlusCount)
    : (summary.counts?.perfect || 0) +
      (summary.counts?.great || 0) +
      (summary.counts?.good || 0) +
      (summary.counts?.bad || 0) +
      (summary.counts?.miss || 0);

  const singleRate =
    !isOlivier && !isLongVersion && !isYaneura
      ? calculateSingleChartRate(internalLevel, acc, cleared)
      : 0;

  const merged = {
    songId: song.id,
    musicId: song.musicId || null,
    title: song.title || 'Unknown',
    diffId: diff.id,
    diffName: diff.name || 'CUSTOM',
    levelLabel: formatLevelDisplay(internalLevel) || String(diff.level || ''),
    internalLevel,
    isOlivier,
    isLongVersion,
    isYaneura,
    bestAccuracy: Math.max(prev?.bestAccuracy ?? 0, acc),
    bestCombo: Math.max(prev?.bestCombo ?? 0, summary.maxCombo || 0),
    totalNotes: summary.totalNotes || prev?.totalNotes || 0,
    grade: getAccuracyGrade(Math.max(prev?.bestAccuracy ?? 0, acc)),
    cleared: Boolean(prev?.cleared || cleared),
    fc: Boolean(prev?.fc || (cleared && summary.isFullCombo)),
    ap: Boolean(prev?.ap || (cleared && summary.isAllPerfect)),
    apPlus: Boolean(prev?.apPlus || (cleared && summary.isAllPerfectPlus)),
    minNonPerfectPlus: cleared
      ? Math.min(prev?.minNonPerfectPlus ?? Infinity, nonPP)
      : (prev?.minNonPerfectPlus ?? Infinity),
    bestRate: Math.max(prev?.bestRate ?? 0, singleRate),
    playCount: (prev?.playCount || 0) + 1,
    updatedAt: new Date().toISOString(),
  };

  // JSON 직렬화 안전 처리 (Infinity -> null)
  if (!Number.isFinite(merged.minNonPerfectPlus)) {
    merged.minNonPerfectPlus = null;
  }

  profile.records[key] = merged;

  const seishouInfo =
    isOlivier && !isLongVersion && !isYaneura ? calculateOlivierSeishou(merged) : null;
  return {
    record: merged,
    singleRate,
    isNewBestAccuracy: !prev || acc > prev.bestAccuracy + 1e-4,
    seishouInfo,
  };
}

/**
 * 전체 プレイヤーレート(상위 30개 채보 합계) 및 星章(전체 OLIVIER 획득률) 집계
 * - Long Ver. 및 ヤネウラ 악곡은 레이팅과 星章 집계 모두에서 제외
 */
export function computePlayerStats(profile, catalogSongs = []) {
  const allRecords = Object.values(profile?.records || {});

  // 1. プレイヤーレート (OLIVIER / Long Ver. / ヤネウラ 제외 상위 30채보)
  const ratingEligibleRecords = allRecords.filter(
    (r) =>
      !r.isOlivier &&
      !r.isLongVersion &&
      !r.isYaneura &&
      r.internalLevel > 0 &&
      r.internalLevel < 90
  );
  const rateCandidates = ratingEligibleRecords
    .map((r) => {
      const rate = Number.isFinite(Number(r.bestRate))
        ? Number(r.bestRate)
        : calculateSingleChartRate(r.internalLevel, r.bestAccuracy, r.cleared);
      return { ...r, computedRate: rate };
    })
    .filter((r) => r.computedRate > 0)
    .sort((a, b) => b.computedRate - a.computedRate || b.bestAccuracy - a.bestAccuracy);

  const top30 = rateCandidates.slice(0, RATING_TOP_COUNT);
  const totalRate = Math.round(top30.reduce((sum, r) => sum + r.computedRate, 0) * 100) / 100;
  const rateTier = getRateTier(totalRate);
  const nextRateTier =
    [...RATE_TIERS].reverse().find((t) => t.min > totalRate) || null;

  // 2. 星章 (정규 OLIVIER 채보 기준 — Long Ver. 및 ヤネウラ 제외)
  let totalMaxSeishou = 0;
  const olivierCatalogKeys = new Set();

  for (const song of catalogSongs || []) {
    if (song.isLongVersion || song.isYaneura) continue;
    for (const d of song.difficulties || []) {
      const lv = getInternalLevel(d);
      if (d.id === 5 || lv >= LEVEL_BOUNDS.olivierMin) {
        totalMaxSeishou += getOlivierMaxSeishou(lv);
        olivierCatalogKeys.add(makeRecordKey(song.id, d.id));
      }
    }
  }

  const olivierRecords = [];
  let totalEarnedSeishou = 0;
  let olivierMaxCount = 0;

  for (const r of allRecords) {
    if (r.isLongVersion || r.isYaneura) continue;
    if (!r.isOlivier && r.internalLevel < LEVEL_BOUNDS.olivierMin) continue;
    const key = makeRecordKey(r.songId, r.diffId);
    const info = calculateOlivierSeishou(r);
    totalEarnedSeishou += info.earned;
    if (info.isMax) olivierMaxCount += 1;
    if (!olivierCatalogKeys.has(key)) {
      totalMaxSeishou += info.max;
    }
    olivierRecords.push({ ...r, seishou: info });
  }

  olivierRecords.sort((a, b) => b.seishou.earned - a.seishou.earned || b.bestAccuracy - a.bestAccuracy);

  const seishouPercent =
    totalMaxSeishou > 0
      ? Math.round((totalEarnedSeishou / totalMaxSeishou) * 10000) / 100
      : 0;
  const seishouTier = getSeishouTier(seishouPercent);
  const nextSeishouTier =
    [...SEISHOU_TIERS].reverse().find((t) => t.min > seishouPercent) || null;

  const summarizeCounts = (list) => ({
    played: list.length,
    fc: list.filter((r) => r.fc).length,
    ap: list.filter((r) => r.ap).length,
    apPlus: list.filter((r) => r.apPlus).length,
  });
  const ratingCounts = summarizeCounts(ratingEligibleRecords);
  const seishouCounts = summarizeCounts(olivierRecords);

  const fcCount = allRecords.filter((r) => r.fc).length;
  const apCount = allRecords.filter((r) => r.ap).length;
  const apPlusCount = allRecords.filter((r) => r.apPlus).length;

  return {
    totalRate,
    rateTier,
    nextRateTier,
    top30,
    totalPlayedCharts: allRecords.length,
    totalEarnedSeishou,
    totalMaxSeishou,
    seishouPercent,
    seishouTier,
    nextSeishouTier,
    olivierRecords,
    olivierMaxCount,
    olivierTotalCharts: olivierCatalogKeys.size || olivierRecords.length,
    ratingCounts,
    seishouCounts,
    fcCount,
    apCount,
    apPlusCount,
  };
}

/**
 * JSON 파일 내보내기용 직렬화
 */
export function exportProfileJson(profile, chartOffsets = null) {
  return JSON.stringify(
    {
      format: 'yumesute-sirius-profile',
      version: 1,
      exportedAt: new Date().toISOString(),
      nickname: profile.nickname || 'Stellarium Player',
      records: profile.records || {},
      courseRecords: profile.courseRecords || {},
      pinnedCourseTrophyId: profile.pinnedCourseTrophyId || null,
      chartOffsets: chartOffsets && typeof chartOffsets === 'object' ? chartOffsets : {},
    },
    null,
    2
  );
}

/**
 * JSON 파일 불러오기 파싱 및 병합/덮어쓰기
 * @param {object} currentProfile
 * @param {string} jsonText
 * @param {'merge'|'replace'} mode
 */
export function importProfileJson(currentProfile, jsonText, mode = 'merge') {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('올바른 JSON 파일이 아닙니다.');
  }

  if (!parsed || typeof parsed !== 'object' || !parsed.records || typeof parsed.records !== 'object') {
    throw new Error('유효한 유메스테 프로필 백업 파일이 아닙니다 (records 누락).');
  }

  const nextRecords = mode === 'replace' ? {} : { ...(currentProfile.records || {}) };
  let importedCount = 0;

  for (const [key, rec] of Object.entries(parsed.records)) {
    if (!rec || typeof rec !== 'object' || !rec.songId) continue;
    importedCount += 1;
    const prev = nextRecords[key];
    if (!prev || mode === 'replace') {
      nextRecords[key] = { ...rec };
    } else {
      const prevNonPP = prev.minNonPerfectPlus ?? Infinity;
      const recNonPP = rec.minNonPerfectPlus ?? Infinity;
      const bestNonPP = Math.min(prevNonPP, recNonPP);
      const bestAcc = Math.max(prev.bestAccuracy || 0, rec.bestAccuracy || 0);
      nextRecords[key] = {
        ...prev,
        ...rec,
        bestAccuracy: bestAcc,
        bestCombo: Math.max(prev.bestCombo || 0, rec.bestCombo || 0),
        bestRate: Math.max(prev.bestRate || 0, rec.bestRate || 0),
        grade: getAccuracyGrade(bestAcc),
        cleared: Boolean(prev.cleared || rec.cleared),
        fc: Boolean(prev.fc || rec.fc),
        ap: Boolean(prev.ap || rec.ap),
        apPlus: Boolean(prev.apPlus || rec.apPlus),
        minNonPerfectPlus: Number.isFinite(bestNonPP) ? bestNonPP : null,
        playCount: Math.max(prev.playCount || 0, rec.playCount || 0),
      };
    }
  }

  const nextCourseRecords =
    mode === 'replace' ? {} : { ...(currentProfile.courseRecords || {}) };
  if (parsed.courseRecords && typeof parsed.courseRecords === 'object') {
    for (const [ckey, crec] of Object.entries(parsed.courseRecords)) {
      if (!crec || typeof crec !== 'object') continue;
      const prevC = nextCourseRecords[ckey];
      if (!prevC || mode === 'replace') {
        nextCourseRecords[ckey] = { ...crec };
      } else {
        nextCourseRecords[ckey] = {
          ...prevC,
          ...crec,
          normalCleared: Boolean(prevC.normalCleared || crec.normalCleared),
          hotCleared: Boolean(prevC.hotCleared || crec.hotCleared),
          fc: Boolean(prevC.fc || crec.fc),
          ap: Boolean(prevC.ap || crec.ap),
          apPlus: Boolean(prevC.apPlus || crec.apPlus),
          bestAccuracy: Math.max(Number(prevC.bestAccuracy) || 0, Number(crec.bestAccuracy) || 0),
          bestTotalAccuracy: Math.max(
            Number(prevC.bestTotalAccuracy) || 0,
            Number(crec.bestTotalAccuracy) || 0
          ),
          bestLife: Math.max(Number(prevC.bestLife) || 0, Number(crec.bestLife) || 0),
          playCount: Math.max(Number(prevC.playCount) || 0, Number(crec.playCount) || 0),
        };
      }
    }
  }

  const importedChartOffsets =
    parsed.chartOffsets && typeof parsed.chartOffsets === 'object' && !Array.isArray(parsed.chartOffsets)
      ? parsed.chartOffsets
      : null;

  return {
    profile: {
      version: 1,
      nickname: String(parsed.nickname || currentProfile.nickname || 'Stellarium Player').slice(0, 24),
      updatedAt: new Date().toISOString(),
      records: nextRecords,
      courseRecords: nextCourseRecords,
      pinnedCourseTrophyId:
        mode === 'replace'
          ? parsed.pinnedCourseTrophyId || null
          : currentProfile.pinnedCourseTrophyId || parsed.pinnedCourseTrophyId || null,
    },
    importedCount,
    importedChartOffsets,
  };
}

/**
 * 단곡 레이트 분석 가이드:
 * - 다음 달성률 랭크 도달 시 단곡/TOP30 증가량
 * - 현재 달성률 구간에서 +0.01 레이트에 필요한 달성률(%) 및 환산 점수
 * - 현재 기록 기준 다음 +0.01 레이트까지 남은 달성률(%)
 */
export function getRateProgressGuide(level, currentAcc = 0, cleared = false, top30Cutline = 0) {
  const L = Number(level) || 0;
  const acc = Math.max(0, Math.min(101.0, Number(currentAcc) || 0));
  const curRate = cleared ? calculateSingleChartRate(L, acc, true) : 0;
  const maxRate = calculateSingleChartRate(L, 101.0, true);
  const baseCompare = Math.max(Number(top30Cutline) || 0, curRate);

  const borders = [
    { grade: 'C', acc: 80.0 },
    { grade: 'B', acc: 90.0 },
    { grade: 'A', acc: 95.0 },
    { grade: 'A+', acc: 98.0 },
    { grade: 'S', acc: 100.0 },
    { grade: 'S+', acc: 100.25 },
    { grade: 'SS', acc: 100.50 },
    { grade: 'SS+', acc: 100.75 },
    { grade: 'SSS', acc: 100.95 },
    { grade: 'AP+', acc: 101.00 },
  ];

  // 미클리어 또는 0% 기록이면 C(80.00%)를 기본 다음 목표 구간으로 안내
  const hasRecord = cleared && acc > 0;
  const nextBorder = !hasRecord
    ? borders[0]
    : borders.find((b) => b.acc > acc + 1e-6) || null;

  let nextRank = null;
  if (nextBorder) {
    const targetRate = calculateSingleChartRate(L, nextBorder.acc, true);
    nextRank = {
      grade: nextBorder.grade,
      acc: nextBorder.acc,
      targetRate,
      deltaSingle: Math.max(0, Math.round((targetRate - curRate) * 100) / 100),
      deltaTop30: Math.max(0, Math.round((targetRate - baseCompare) * 100) / 100),
    };
  }

  // 현재 구간 기울기(dRate / dAcc)
  let bracketLabel = null;
  let slope = 0;
  if (cleared && acc >= 80.0) {
    if (acc >= 100.95) {
      bracketLabel = '100.95~101.00%';
      slope = 1.0;
    } else if (acc >= 100.75) {
      bracketLabel = '100.75~100.95%';
      slope = 7.5;
    } else if (acc >= 100.50) {
      bracketLabel = '100.50~100.75%';
      slope = 6.0;
    } else if (acc >= 100.00) {
      bracketLabel = '100.00~100.50%';
      slope = 3.0;
    } else if (acc >= 98.00) {
      bracketLabel = '98.00~100.00%';
      slope = 0.75;
    } else if (acc >= 95.00) {
      bracketLabel = '95.00~98.00%';
      slope = L / 12;
    } else if (acc >= 90.00) {
      bracketLabel = '90.00~95.00%';
      slope = L / 20;
    } else {
      bracketLabel = '80.00~90.00%';
      slope = L / 180;
    }
  }

  const accPer001 = slope > 0 ? 0.01 / slope : 0;

  // 현재 레이트에서 +0.01 증가까지 필요한 남은 달성률 % (이분 탐색)
  let accToNext001 = null;
  let nextStepRate = null;
  if (!hasRecord || acc < 80.0) {
    nextStepRate = calculateSingleChartRate(L, 80.0, true);
    accToNext001 = Math.max(0, 80.0 - (cleared ? acc : 0));
  } else if (curRate < maxRate - 1e-6) {
    const rawTarget = Math.min(maxRate, Math.floor(curRate * 100 + 1 + 1e-6) / 100);
    nextStepRate = rawTarget;
    let lo = Math.max(80.0, acc);
    let hi = 101.0;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) * 0.5;
      if (calculateSingleChartRate(L, mid, true) >= rawTarget - 1e-9) hi = mid;
      else lo = mid;
    }
    accToNext001 = Math.max(0, hi - acc);
  }

  return {
    hasRecord,
    currentAcc: acc,
    currentGrade: hasRecord ? getAccuracyGrade(acc) : '미기록',
    curRate,
    maxRate,
    nextRank,
    bracketLabel,
    accPer001,
    nextStepRate,
    accToNext001,
  };
}

/**
 * OLIVIER 星章 이론치 가이드 (달성률 / 램프 / PERFECT 이하 판정 3조건별 현재·다음·최대 구간 + 다음 구간 달성 시 증가량)
 */
export function getOlivierGuideBreakdown(internalLevel, record = null) {
  const max = getOlivierMaxSeishou(internalLevel);
  const olivierRank = Number(internalLevel) - 89;
  const baseRec = record
    ? { ...record, internalLevel }
    : {
        internalLevel,
        cleared: false,
        bestAccuracy: 0,
        fc: false,
        ap: false,
        apPlus: false,
        minNonPerfectPlus: null,
      };
  const info = calculateOlivierSeishou(baseRec);
  const percent = max > 0 ? Math.round((info.earned / max) * 1000) / 10 : 0;
  const pctForDelta = (delta) => (max > 0 ? Math.round((delta / max) * 1000) / 10 : 0);

  // 1) 달성률: 최소 1점이 오르는 다음 달성률 구간 탐색
  const cleared = Boolean(record?.cleared);
  const acc = Math.min(101.0, Math.max(0, Number(record?.bestAccuracy) || 0));
  const curAccBase = cleared ? acc : 0;
  const curAccStars = cleared ? calculateOlivierAccSeishou(olivierRank, acc) : 0;

  const accCandidates = [];
  for (let p = 1; p <= 99; p++) accCandidates.push(p);
  for (let p = 1000; p <= 1007; p++) accCandidates.push(Math.round(p) / 10);
  accCandidates.push(100.75, 100.80, 100.85, 100.90, 100.95);

  let nextAccBorder = null;
  let accGainDelta = 0;
  if (olivierRank >= 1 && olivierRank <= 10 && (!cleared || acc < 100.95 - 1e-6)) {
    for (const cand of accCandidates) {
      if (cand <= curAccBase + 1e-6) continue;
      const nextStars = calculateOlivierAccSeishou(olivierRank, cand);
      if (nextStars >= curAccStars + 1) {
        nextAccBorder = cand;
        accGainDelta = nextStars - curAccStars;
        break;
      }
    }
  }
  const accGain = { delta: accGainDelta, deltaPct: pctForDelta(accGainDelta) };

  // 2) 램프: 기본 목표 FC (+2) -> 다음 AP (+3)
  const hasAp = Boolean(record?.ap || record?.apPlus);
  const hasFc = Boolean(record?.fc || hasAp);
  const lampCurrent = !cleared ? '미클리어' : record?.apPlus ? 'AP+' : hasAp ? 'AP' : hasFc ? 'FC' : 'CLEAR';
  let lampNext = 'FC';
  let lampDelta = 2;
  if (hasAp) {
    lampNext = '최대 달성';
    lampDelta = 0;
  } else if (hasFc) {
    lampNext = 'AP';
    lampDelta = 3;
  }
  const lampGain = { delta: lampDelta, deltaPct: pctForDelta(lampDelta) };

  // 3) PERFECT 이하 판정 (100 / 75 / 50 / 30 / 10개 이하 각 +1)
  const nonPP =
    record && record.minNonPerfectPlus !== null && record.minNonPerfectPlus !== undefined
      ? Number(record.minNonPerfectPlus)
      : null;
  let nonPPCurrent = '미기록';
  let nonPPNext = '100개 이하';
  let nonPPDelta = 1;
  if (cleared && nonPP !== null && Number.isFinite(nonPP)) {
    nonPPCurrent = `${nonPP}개`;
    if (nonPP <= 10) {
      nonPPNext = '최대 달성';
      nonPPDelta = 0;
    } else if (nonPP <= 30) {
      nonPPNext = '10개 이하';
    } else if (nonPP <= 50) {
      nonPPNext = '30개 이하';
    } else if (nonPP <= 75) {
      nonPPNext = '50개 이하';
    } else if (nonPP <= 100) {
      nonPPNext = '75개 이하';
    } else {
      nonPPNext = '100개 이하';
    }
  }
  const nonPPGain = { delta: nonPPDelta, deltaPct: pctForDelta(nonPPDelta) };

  return {
    earned: info.earned,
    max,
    percent,
    isMax: info.isMax,
    conditions: [
      {
        id: 'accuracy',
        label: '달성률',
        current: record ? `${acc.toFixed(2)}% (${getAccuracyGrade(acc)})` : '미기록',
        next: nextAccBorder ? `${nextAccBorder.toFixed(2)}% (${getAccuracyGrade(nextAccBorder)})` : '최대 달성',
        gain: accGain.delta,
        gainPct: accGain.deltaPct,
        max: '100.95% (SSS)',
        done: cleared && acc >= 100.95,
        isMaxTarget: !nextAccBorder,
        hasRecord: Boolean(record),
        acc,
        accGrade: getAccuracyGrade(acc),
        nextAccBorder,
        nextAccGrade: nextAccBorder ? getAccuracyGrade(nextAccBorder) : null,
      },
      {
        id: 'lamp',
        label: '램프',
        current: lampCurrent,
        next: lampNext,
        gain: lampGain.delta,
        gainPct: lampGain.deltaPct,
        max: 'AP',
        done: hasAp,
        isMaxTarget: hasAp,
        lampCurrentKey: !cleared ? 'notCleared' : record?.apPlus ? 'AP+' : hasAp ? 'AP' : hasFc ? 'FC' : 'CLEAR',
        lampNextKey: hasAp ? null : hasFc ? 'AP' : 'FC',
      },
      {
        id: 'precision',
        label: 'PERFECT 이하 판정',
        current: nonPPCurrent,
        next: nonPPNext,
        gain: nonPPGain.delta,
        gainPct: nonPPGain.deltaPct,
        max: '10개 이하',
        done: cleared && nonPP !== null && nonPP <= 10,
        isMaxTarget: cleared && nonPP !== null && nonPP <= 10,
        nonPP: cleared && nonPP !== null && Number.isFinite(nonPP) ? nonPP : null,
        nextNonPPThreshold:
          cleared && nonPP !== null && Number.isFinite(nonPP)
            ? nonPP <= 10
              ? null
              : nonPP <= 30
                ? 10
                : nonPP <= 50
                  ? 30
                  : nonPP <= 75
                    ? 50
                    : nonPP <= 100
                      ? 75
                      : 100
            : 100,
      },
    ],
  };
}

/**
 * 난이도별(NORMAL~OLIVIER + 합계) 전곡 달성률·랭크·램프 통계 집계
 */
export function computeDifficultyStats(catalogSongs = [], records = {}, { includeLong = false } = {}) {
  const diffDefs = [
    { id: 1, name: 'NORMAL' },
    { id: 2, name: 'HARD' },
    { id: 3, name: 'EXTRA' },
    { id: 4, name: 'STELLA' },
    { id: 5, name: 'OLIVIER' },
  ];

  const makeBucket = (id, name) => ({
    id,
    name,
    total: 0,
    played: 0,
    cleared: 0,
    failed: 0,
    unplayed: 0,
    accSum: 0,
    avgAccuracy: 0,
    grades: {
      SSS: 0,
      'SS+': 0,
      SS: 0,
      'S+': 0,
      S: 0,
      'A+': 0,
      A: 0,
      B_BELOW: 0,
    },
    lamps: {
      apPlus: 0,
      ap: 0,
      fc: 0,
      clear: 0,
      fail: 0,
      unplayed: 0,
    },
  });

  const byId = new Map(diffDefs.map((d) => [d.id, makeBucket(d.id, d.name)]));
  const totalBucket = makeBucket(0, 'TOTAL');

  const applyToBucket = (bucket, rec) => {
    bucket.total += 1;
    if (!rec) {
      bucket.unplayed += 1;
      bucket.lamps.unplayed += 1;
      return;
    }
    bucket.played += 1;
    const acc = Number(rec.bestAccuracy) || 0;
    bucket.accSum += acc;
    if (rec.cleared) bucket.cleared += 1;
    else bucket.failed += 1;

    const grade = rec.grade || getAccuracyGrade(acc);
    if (Object.prototype.hasOwnProperty.call(bucket.grades, grade)) {
      bucket.grades[grade] += 1;
    } else {
      bucket.grades.B_BELOW += 1;
    }

    if (!rec.cleared) bucket.lamps.fail += 1;
    else if (rec.apPlus) bucket.lamps.apPlus += 1;
    else if (rec.ap) bucket.lamps.ap += 1;
    else if (rec.fc) bucket.lamps.fc += 1;
    else bucket.lamps.clear += 1;
  };

  for (const song of catalogSongs || []) {
    if (!song || song.isYaneura) continue;
    if (!includeLong && song.isLongVersion) continue;
    for (const d of song.difficulties || []) {
      const b = byId.get(Number(d.id));
      if (!b) continue;
      const rec = records?.[makeRecordKey(song.id, d.id)] || null;
      applyToBucket(b, rec);
      applyToBucket(totalBucket, rec);
    }
  }

  const rows = [...diffDefs.map((d) => byId.get(d.id)), totalBucket];
  for (const r of rows) {
    r.avgAccuracy = r.played > 0 ? Math.round((r.accSum / r.played) * 100) / 100 : 0;
    delete r.accSum;
  }

  return {
    rows: diffDefs.map((d) => byId.get(d.id)),
    total: totalBucket,
  };
}
