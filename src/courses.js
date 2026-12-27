/**
 * 단위 인정(공식 코스 모드) · 자작 코스(커스텀 코스) · 공유/기록/보상 로직 모듈
 */
import { formatLevelDisplay, getInternalLevel, LEVEL_BOUNDS } from './catalog.js';
import { getAccuracyGrade } from './profile.js';

export const CUSTOM_COURSES_STORAGE_KEY = 'yumesute_custom_courses_v1';

export const COURSE_GAUGE_PRESETS = {
  course_normal: {
    id: 'course_normal',
    recovery: false,
    damage: { perfectPlus: 0, perfect: 0, great: -1, good: -2, bad: -3, miss: -3, missTick: -3 },
  },
  course_hot: {
    id: 'course_hot',
    recovery: false,
    damage: { perfectPlus: 0, perfect: -1, great: -2, good: -3, bad: -4, miss: -4, missTick: -4 },
  },
  standard: {
    id: 'standard',
    recovery: false,
    damage: { perfectPlus: 0, perfect: 0, great: 0, good: -20, bad: -50, miss: -80, missTick: -40 },
  },
  sudden_death: {
    id: 'sudden_death',
    recovery: false,
    damage: { perfectPlus: 0, perfect: 0, great: 0, good: -9999, bad: -9999, miss: -9999, missTick: -9999 },
  },
};

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function encodeBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(token) {
  const clean = String(token || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!clean) throw new Error('빈 코스 공유 토큰입니다.');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * 공식 코스 목록 정규화 (291종: DanClass, AdvancedDanClass, Weekly(5), Special, TournamentQualifying)
 */
export function normalizeOfficialCourses(rawCourses = [], trophiesMap = {}, allSongs = []) {
  const byLiveId = new Map();
  const byMusicDiffKey = new Map();
  for (const song of allSongs || []) {
    if (!song) continue;
    for (const d of song.difficulties || []) {
      if (d.liveMasterId) {
        byLiveId.set(Number(d.liveMasterId), { song, diff: d });
      }
      if (song.musicId && !song.isAnother) {
        byMusicDiffKey.set(`${Number(song.musicId)}:${Number(d.id)}`, { song, diff: d });
      }
    }
  }

  const resolveByLiveMasterId = (liveMasterId) => {
    const lid = Number(liveMasterId);
    if (!lid) return null;
    if (byLiveId.has(lid)) return byLiveId.get(lid);
    const diffId = lid % 100;
    const musicId = Math.floor(lid / 100);
    if (musicId > 0 && diffId >= 1 && diffId <= 5) {
      return byMusicDiffKey.get(`${musicId}:${diffId}`) || null;
    }
    return null;
  };

  const out = [];
  for (const raw of rawCourses || []) {
    if (!raw || !raw.Id) continue;
    const typeStr = String(raw.MusicCourseType || '');
    let category = 'special';
    if (typeStr === 'DanClass') category = 'dan';
    else if (typeStr === 'AdvancedDanClass') category = 'ura';
    else if (typeStr === '5') category = 'weekly';
    else if (typeStr === 'TournamentQualifying') category = 'special';

    const name = String(raw.Name || `Course #${raw.Id}`);
    let season = '';
    let danLabel = '';
    if (category === 'dan' || category === 'ura') {
      const danMatch = name.match(/^【([^】]+)】\s*段位認定(.+?)(?:ウラ)?$/);
      if (danMatch) {
        danLabel = danMatch[1].trim();
        season = danMatch[2].trim();
      }
    }
    const division = name.includes('OLIVIER')
      ? 'OLIVIER'
      : name.includes('STELLA')
        ? 'STELLA'
        : '';

    const details = [...(raw.Details || [])].sort(
      (a, b) => (Number(a.SetListNumber) || 0) - (Number(b.SetListNumber) || 0)
    );
    const tracks = details.map((d, idx) => {
      const lid = d.LiveMasterId !== null && d.LiveMasterId !== undefined ? Number(d.LiveMasterId) : null;
      const resolved = lid ? resolveByLiveMasterId(lid) : null;
      return {
        setListNumber: Number(d.SetListNumber) || idx + 1,
        liveMasterId: lid,
        isRandom: lid === null,
        song: resolved?.song || null,
        diff: resolved?.diff || null,
        songId: resolved?.song?.id || null,
        diffId: resolved?.diff?.id || null,
      };
    });

    const trophyEntry = trophiesMap?.[String(raw.Id)] || null;
    out.push({
      id: `official-${raw.Id}`,
      courseMasterId: Number(raw.Id),
      isOfficial: true,
      musicCourseType: typeStr,
      category,
      name,
      season,
      danLabel,
      division,
      order: Number(raw.Order) || 0,
      initialLife: Math.max(1, Number(raw.InitialLife) || 300),
      tracks,
      hasRandomTracks: tracks.some((t) => t.isRandom),
      trophies: trophyEntry,
      forcedOptions: {},
    });
  }

  return out;
}

export function normalizeRandomRule(raw = {}) {
  const allowedSources = ['all', 'sirius', 'yaneura', 'troupe', 'coverType', 'bookmark'];
  const source = allowedSources.includes(raw?.source) ? raw.source : 'sirius';
  const folderValue = String(raw?.folderValue || '').trim().slice(0, 64);
  const folderLabel = String(raw?.folderLabel || '').trim().slice(0, 48);
  const diffStr = String(raw?.difficulty ?? 'all');
  const difficulty = ['all', '1', '2', '3', '4', '5'].includes(diffStr) ? diffStr : 'all';
  let minLevel = Math.round(clampNum(raw?.minLevel, LEVEL_BOUNDS.min, LEVEL_BOUNDS.max, LEVEL_BOUNDS.min));
  let maxLevel = Math.round(clampNum(raw?.maxLevel, LEVEL_BOUNDS.min, LEVEL_BOUNDS.max, LEVEL_BOUNDS.max));
  if (minLevel > maxLevel) {
    [minLevel, maxLevel] = [maxLevel, minLevel];
  }
  const songIds = Array.isArray(raw?.songIds)
    ? [...new Set(raw.songIds.map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 300)
    : [];
  return {
    source,
    folderValue,
    folderLabel,
    songIds,
    difficulty,
    minLevel,
    maxLevel,
  };
}

export function formatRandomRuleSummary(rawRule = {}) {
  const rule = normalizeRandomRule(rawRule);
  const scopeMap = {
    all: 'ALL',
    sirius: 'OFFICIAL',
    yaneura: 'YANEURA',
    troupe: rule.folderLabel || rule.folderValue || 'TROUPE',
    coverType: rule.folderLabel || rule.folderValue || 'TYPE',
    bookmark: rule.folderLabel || 'BOOKMARK',
  };
  const diffMap = {
    all: 'ALL DIFF',
    '1': 'NORMAL',
    '2': 'HARD',
    '3': 'EXTRA',
    '4': 'STELLA',
    '5': 'OLIVIER',
  };
  const lvMin = formatLevelDisplay(rule.minLevel);
  const lvMax = formatLevelDisplay(rule.maxLevel);
  const lvStr = lvMin === lvMax ? `Lv.${lvMin}` : `Lv.${lvMin}~${lvMax}`;
  return `RANDOM · ${scopeMap[rule.source] || 'ALL'} · ${diffMap[rule.difficulty] || 'ALL'} ${lvStr}`;
}

export function getRandomRuleCandidates(
  rawRule,
  siriusSongs = [],
  yaneuraSongs = [],
  localSongs = [],
  bookmarkFolders = []
) {
  const rule = normalizeRandomRule(rawRule);
  const allSongs = [...(siriusSongs || []), ...(yaneuraSongs || []), ...(localSongs || [])];
  let pool = [];
  if (rule.source === 'sirius') {
    pool = [...(siriusSongs || [])];
  } else if (rule.source === 'yaneura') {
    pool = [...(yaneuraSongs || [])];
  } else if (rule.source === 'troupe') {
    pool = allSongs.filter((s) => (s?.troupe?.id || 'other') === rule.folderValue);
  } else if (rule.source === 'coverType') {
    pool = allSongs.filter((s) => (s?.coverType || 'Other') === rule.folderValue);
  } else if (rule.source === 'bookmark') {
    const bm = (bookmarkFolders || []).find((f) => f && f.id === rule.folderValue);
    const ids = bm ? bm.songIds || [] : rule.songIds || [];
    const idSet = new Set(ids.map(String));
    pool = allSongs.filter((s) => s && idSet.has(String(s.id)));
  } else {
    pool = allSongs;
  }

  const out = [];
  for (const song of pool) {
    if (!song) continue;
    for (const diff of song.difficulties || []) {
      if (rule.difficulty !== 'all' && Number(diff.id) !== Number(rule.difficulty)) continue;
      const lv = getInternalLevel(diff);
      if (lv >= rule.minLevel && lv <= rule.maxLevel) {
        out.push({ song, diff });
      }
    }
  }
  return out;
}

/**
 * 랜덤 트랙 포함 공식 코스(6종) 및 일반 코스의 실제 플레이 트랙 해석
 */
export function resolveCourseTracksForPlay(
  course,
  siriusSongs = [],
  yaneuraSongs = [],
  customSongs = [],
  bookmarkFolders = []
) {
  const allById = new Map();
  for (const s of [...siriusSongs, ...yaneuraSongs, ...customSongs]) {
    if (s && s.id) allById.set(s.id, s);
  }

  const pickRandomPool = (courseObj) => {
    const cid = Number(courseObj?.courseMasterId);
    if (cid === 85) {
      return yaneuraSongs.filter((s) => (s.difficulties || []).length > 0);
    }
    const basePool = siriusSongs.filter((s) => !s.isLongVersion && (s.difficulties || []).length > 0);
    if (cid === 78 || cid === 80 || courseObj?.division === 'OLIVIER') {
      return basePool.filter((s) => (s.difficulties || []).some((d) => d.id === 5));
    }
    if (cid === 77 || cid === 79 || courseObj?.division === 'STELLA') {
      return basePool.filter((s) => (s.difficulties || []).some((d) => d.id === 4));
    }
    return basePool;
  };

  const usedKeys = new Set();
  const randomPool = pickRandomPool(course);

  return (course?.tracks || []).map((tr, idx) => {
    if (!tr.isRandom) {
      let song = tr.song || allById.get(tr.songId) || null;
      let diff = tr.diff || null;
      if (song && !diff && tr.diffId) {
        diff = (song.difficulties || []).find((d) => Number(d.id) === Number(tr.diffId)) || song.difficulties?.[0] || null;
      }
      if (song && diff) {
        usedKeys.add(`${song.id}:${diff.id}`);
      }
      return {
        setListNumber: tr.setListNumber || idx + 1,
        song,
        diff,
      };
    }

    if (tr.randomRule) {
      const allCands = getRandomRuleCandidates(
        tr.randomRule,
        siriusSongs,
        yaneuraSongs,
        customSongs,
        bookmarkFolders
      );
      const freshCands = allCands.filter((c) => !usedKeys.has(`${c.song.id}:${c.diff.id}`));
      const pool = freshCands.length > 0 ? freshCands : allCands;
      const chosen = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
      if (chosen) {
        usedKeys.add(`${chosen.song.id}:${chosen.diff.id}`);
      }
      return {
        setListNumber: tr.setListNumber || idx + 1,
        song: chosen?.song || null,
        diff: chosen?.diff || null,
      };
    }

    const candidates = [];
    for (const s of randomPool) {
      let d = null;
      if (course.division === 'OLIVIER') {
        d = s.difficulties.find((x) => x.id === 5);
      } else if (course.division === 'STELLA') {
        d = s.difficulties.find((x) => x.id === 4);
      } else {
        d = s.difficulties[Math.floor(Math.random() * s.difficulties.length)];
      }
      if (!d) continue;
      if (!usedKeys.has(`${s.id}:${d.id}`)) {
        candidates.push({ song: s, diff: d });
      }
    }
    const chosen = candidates[Math.floor(Math.random() * candidates.length)] || null;
    if (chosen) {
      usedKeys.add(`${chosen.song.id}:${chosen.diff.id}`);
    }
    return {
      setListNumber: tr.setListNumber || idx + 1,
      song: chosen?.song || null,
      diff: chosen?.diff || null,
    };
  });
}

const JUDGMENT_KEYS = ['perfectPlus', 'perfect', 'great', 'good', 'bad', 'miss'];
const JUDGMENT_SHORT_LABELS = {
  perfectPlus: 'P+',
  perfect: 'P',
  great: 'GR',
  good: 'GO',
  bad: 'B',
  miss: 'M',
};

export function isLocalOnlySongId(songId) {
  const s = String(songId || '').trim();
  if (!s) return true;
  return !/^(sirius|yaneura)-\d+$/.test(s);
}

export function courseHasLocalOnlyTracks(course, localSongs = []) {
  const localIds = new Set((localSongs || []).map((s) => String(s?.id || '')).filter(Boolean));
  for (const trk of course?.tracks || []) {
    if (!trk) continue;
    if (!trk.isRandom) {
      if (isLocalOnlySongId(trk.songId) || localIds.has(String(trk.songId || ''))) {
        return true;
      }
      continue;
    }
    const rr = trk.randomRule;
    if (rr && rr.source === 'bookmark' && Array.isArray(rr.songIds) && rr.songIds.length > 0) {
      const hasOfficial = rr.songIds.some((id) => !isLocalOnlySongId(id) && !localIds.has(String(id)));
      if (!hasOfficial) return true;
    }
  }
  return false;
}

export function normalizeForcedOptions(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  if (typeof raw.Mirror === 'boolean') out.Mirror = raw.Mirror;
  if (typeof raw.SplitRandom === 'boolean') out.SplitRandom = raw.SplitRandom;
  if (raw.Hidden !== undefined && raw.Hidden !== null && raw.Hidden !== '') {
    out.Hidden = Math.round(clampNum(raw.Hidden, 0, 0.85, 0) * 20) / 20;
  }
  if (raw.NoteSpeed !== undefined && raw.NoteSpeed !== null && raw.NoteSpeed !== '') {
    out.NoteSpeed = Math.round(clampNum(raw.NoteSpeed, 1, 25, 6) * 10) / 10;
  }
  if (raw.Speed !== undefined && raw.Speed !== null && raw.Speed !== '') {
    out.Speed = Math.round(clampNum(raw.Speed, 0.5, 2.0, 1.0) * 20) / 20;
  }
  if (raw.NoteThickness !== undefined && raw.NoteThickness !== null && raw.NoteThickness !== '') {
    out.NoteThickness = Math.round(clampNum(raw.NoteThickness, 1, 10, 5) * 2) / 2;
  }
  if (raw.StageOpacity !== undefined && raw.StageOpacity !== null && raw.StageOpacity !== '') {
    out.StageOpacity = Math.round(clampNum(raw.StageOpacity, 0, 1, 0.85) * 20) / 20;
  }
  if (['none', 'text', 'ms', 'both'].includes(raw.FastSlowDisplayMode)) {
    out.FastSlowDisplayMode = raw.FastSlowDisplayMode;
  }
  if (raw.JudgeType !== undefined && raw.JudgeType !== null && raw.JudgeType !== '') {
    const jt = Number(raw.JudgeType);
    if (Number.isInteger(jt) && jt >= 0 && jt <= 2) out.JudgeType = jt;
  }
  if (raw.FastSlowScale !== undefined && raw.FastSlowScale !== null && raw.FastSlowScale !== '') {
    out.FastSlowScale = Math.round(clampNum(raw.FastSlowScale, 0.1, 3.0, 1.5) * 10) / 10;
  }
  if (raw.FastSlowPosY !== undefined && raw.FastSlowPosY !== null && raw.FastSlowPosY !== '') {
    out.FastSlowPosY = Math.round(clampNum(raw.FastSlowPosY, -15, 100, 43));
  }
  if (raw.FastSlowRotation !== undefined && raw.FastSlowRotation !== null && raw.FastSlowRotation !== '') {
    out.FastSlowRotation = Math.round(clampNum(raw.FastSlowRotation, -180, 180, 0));
  }
  if (raw.VisibleJudgments && typeof raw.VisibleJudgments === 'object') {
    const vj = {};
    for (const k of JUDGMENT_KEYS) {
      if (typeof raw.VisibleJudgments[k] === 'boolean') {
        vj[k] = raw.VisibleJudgments[k];
      }
    }
    if (Object.keys(vj).length > 0) {
      out.VisibleJudgments = vj;
    }
  } else if (typeof raw.ShowJudgeText === 'boolean') {
    out.ShowJudgeText = raw.ShowJudgeText;
  }
  if (raw.JudgeTextScale !== undefined && raw.JudgeTextScale !== null && raw.JudgeTextScale !== '') {
    out.JudgeTextScale = Math.round(clampNum(raw.JudgeTextScale, 0.1, 3.0, 1.0) * 10) / 10;
  }
  if (raw.JudgeTextPosY !== undefined && raw.JudgeTextPosY !== null && raw.JudgeTextPosY !== '') {
    out.JudgeTextPosY = Math.round(clampNum(raw.JudgeTextPosY, -15, 100, 49));
  }
  if (raw.JudgeTextRotation !== undefined && raw.JudgeTextRotation !== null && raw.JudgeTextRotation !== '') {
    out.JudgeTextRotation = Math.round(clampNum(raw.JudgeTextRotation, -180, 180, 0));
  }
  if (raw.AudioOffsetMs !== undefined && raw.AudioOffsetMs !== null && raw.AudioOffsetMs !== '') {
    out.AudioOffsetMs = Math.round(clampNum(raw.AudioOffsetMs, -300, 300, 0));
  }
  if (raw.VideoOffsetMs !== undefined && raw.VideoOffsetMs !== null && raw.VideoOffsetMs !== '') {
    out.VideoOffsetMs = Math.round(clampNum(raw.VideoOffsetMs, -300, 300, 0));
  }
  if (raw.JudgeOffsetMs !== undefined && raw.JudgeOffsetMs !== null && raw.JudgeOffsetMs !== '') {
    out.JudgeOffsetMs = Math.round(clampNum(raw.JudgeOffsetMs, -150, 150, 0));
  }
  return out;
}

export function applyCourseForcedOptions(baseOptions = {}, forcedOptions = {}, { isOfficial = false } = {}) {
  const merged = {
    ...baseOptions,
    VisibleJudgments: { ...(baseOptions.VisibleJudgments || {}) },
    SfxEnabled: { ...(baseOptions.SfxEnabled || {}) },
    LaneKeys: Array.isArray(baseOptions.LaneKeys) ? [...baseOptions.LaneKeys] : undefined,
    Shortcuts: baseOptions.Shortcuts ? { ...baseOptions.Shortcuts } : undefined,
  };
  merged.AutoPlay = false;
  merged.LifeRecovery = false;
  merged.LifeRecoveryMultiplier = 1.0;
  merged.Speed = 1.0;

  const fo = normalizeForcedOptions(forcedOptions);
  if (typeof fo.Mirror === 'boolean') merged.Mirror = fo.Mirror;
  if (typeof fo.SplitRandom === 'boolean') {
    merged.SplitRandom = fo.SplitRandom;
    if (fo.SplitRandom) merged.SyncLine = false;
  }
  if (fo.Hidden !== undefined) merged.Hidden = fo.Hidden;
  if (fo.NoteSpeed !== undefined) merged.NoteSpeed = fo.NoteSpeed;
  if (!isOfficial && fo.Speed !== undefined) merged.Speed = fo.Speed;
  if (fo.NoteThickness !== undefined) merged.NoteThickness = fo.NoteThickness;
  if (fo.StageOpacity !== undefined) merged.StageOpacity = fo.StageOpacity;
  if (fo.FastSlowDisplayMode) {
    merged.FastSlowDisplayMode = fo.FastSlowDisplayMode;
    if (fo.FastSlowDisplayMode !== 'none' && Number(merged.JudgeType) === 2 && fo.JudgeType === undefined) {
      merged.JudgeType = 1;
    }
  }
  if (fo.JudgeType !== undefined) merged.JudgeType = fo.JudgeType;
  if (fo.FastSlowScale !== undefined) merged.FastSlowScale = fo.FastSlowScale;
  if (fo.FastSlowPosY !== undefined) merged.FastSlowPosY = fo.FastSlowPosY;
  if (fo.FastSlowRotation !== undefined) merged.FastSlowRotation = fo.FastSlowRotation;
  if (fo.VisibleJudgments) {
    for (const k of JUDGMENT_KEYS) {
      if (typeof fo.VisibleJudgments[k] === 'boolean') {
        merged.VisibleJudgments[k] = fo.VisibleJudgments[k];
      }
    }
  } else if (typeof fo.ShowJudgeText === 'boolean') {
    for (const k of JUDGMENT_KEYS) {
      merged.VisibleJudgments[k] = fo.ShowJudgeText;
    }
  }
  if (fo.JudgeTextScale !== undefined) merged.JudgeTextScale = fo.JudgeTextScale;
  if (fo.JudgeTextPosY !== undefined) merged.JudgeTextPosY = fo.JudgeTextPosY;
  if (fo.JudgeTextRotation !== undefined) merged.JudgeTextRotation = fo.JudgeTextRotation;
  if (fo.AudioOffsetMs !== undefined) merged.AudioOffsetMs = fo.AudioOffsetMs;
  if (fo.VideoOffsetMs !== undefined) merged.VideoOffsetMs = fo.VideoOffsetMs;
  if (fo.JudgeOffsetMs !== undefined) merged.JudgeOffsetMs = fo.JudgeOffsetMs;
  return merged;
}

const DEFAULT_FO_DESC = {
  Mirror: (v) =>
    v ? '채보의 12레인을 좌우 반전(MIRROR ON)으로 강제합니다.' : 'MIRROR(좌우 반전)를 강제 해제합니다.',
  SplitRandom: (v) =>
    v ? '분할 구간 단위로 노트를 랜덤 배치(SPLIT RANDOM ON)합니다.' : 'SPLIT RANDOM을 강제 해제합니다.',
  NoteSpeed: (v) => `노트 낙하 속도를 ${v.toFixed(1)}로 고정합니다.`,
  Speed: (v) => `악곡 재생 배속을 ${v.toFixed(2)}×로 고정합니다.`,
  NoteThickness: (v) => `노트 두께를 ${v.toFixed(1)}로 고정합니다.`,
  Hidden: (v) => `상단에서 노트가 ${Math.round(v * 100)}% 가려진 상태로 플레이합니다.`,
  StageOpacity: (v) => `배경 스테이지 불투명도를 ${Math.round(v * 100)}%로 고정합니다.`,
  FastSlowDisplayMode: (v) =>
    v === 'none'
      ? 'FAST / SLOW 표기를 강제로 숨깁니다.'
      : `FAST / SLOW 표기 방식을 ${v.toUpperCase()} 모드로 고정합니다.`,
  JudgeType: (v) =>
    v === 0
      ? 'PERFECT 이하 판정부터 FAST / SLOW를 표시합니다.'
      : v === 1
        ? 'GREAT 이하 판정부터 FAST / SLOW를 표시합니다.'
        : 'FAST / SLOW 판정 기준을 OFF로 고정합니다.',
  FastSlowScale: (v) => `FAST / SLOW 표시 크기를 ${v.toFixed(1)}배로 고정합니다.`,
  FastSlowPosY: (v) => `FAST / SLOW 세로 위치를 화면 높이 ${v}%로 고정합니다.`,
  FastSlowRotation: (v) => `FAST / SLOW 텍스트를 ${v}° 회전해 표시합니다.`,
  ShowJudgeText: (v) =>
    v ? '모든 판정 텍스트(PERFECT+~MISS)를 표시합니다.' : '모든 판정 텍스트를 숨깁니다.',
  VisibleJudgments: (txt) => `판정 텍스트 개별 표시 설정을 강제합니다 (${txt}).`,
  JudgeTextScale: (v) => `판정 텍스트 크기를 ${v.toFixed(1)}배로 고정합니다.`,
  JudgeTextPosY: (v) => `판정 텍스트 세로 위치를 화면 높이 ${v}%로 고정합니다.`,
  JudgeTextRotation: (v) => `판정 텍스트를 ${v}° 회전해 표시합니다.`,
  AudioOffsetMs: (v) => `오디오 오프셋을 ${v > 0 ? '+' : ''}${v}ms로 고정합니다.`,
  VideoOffsetMs: (v) => `비디오(노트) 오프셋을 ${v > 0 ? '+' : ''}${v}ms로 고정합니다.`,
  JudgeOffsetMs: (v) => `판정 타이밍 오프셋을 ${v > 0 ? '+' : ''}${v}ms로 고정합니다.`,
};

export function formatForcedOptionsDetailed(forcedOptions = {}, trFn = null) {
  const fo = normalizeForcedOptions(forcedOptions);
  const getDesc = (key, vars, fallback) => {
    if (typeof trFn === 'function') {
      const res = trFn(`course.foDesc.${key}`, vars);
      if (res && res !== `course.foDesc.${key}`) return res;
    }
    return fallback;
  };
  const chips = [];
  if (typeof fo.Mirror === 'boolean') {
    chips.push({
      key: 'Mirror',
      category: 'Mirror',
      label: `MIRROR ${fo.Mirror ? 'ON' : 'OFF'}`,
      desc: getDesc(fo.Mirror ? 'mirrorOn' : 'mirrorOff', {}, DEFAULT_FO_DESC.Mirror(fo.Mirror)),
    });
  }
  if (typeof fo.SplitRandom === 'boolean') {
    chips.push({
      key: 'SplitRandom',
      category: 'SplitRandom',
      label: `SPLIT RND ${fo.SplitRandom ? 'ON' : 'OFF'}`,
      desc: getDesc(
        fo.SplitRandom ? 'splitOn' : 'splitOff',
        {},
        DEFAULT_FO_DESC.SplitRandom(fo.SplitRandom)
      ),
    });
  }
  if (fo.NoteSpeed !== undefined) {
    chips.push({
      key: 'NoteSpeed',
      category: 'NoteSpeed',
      label: `NOTE SPD ${fo.NoteSpeed.toFixed(1)}`,
      desc: getDesc('noteSpeed', { val: fo.NoteSpeed.toFixed(1) }, DEFAULT_FO_DESC.NoteSpeed(fo.NoteSpeed)),
    });
  }
  if (fo.Speed !== undefined) {
    chips.push({
      key: 'Speed',
      category: 'Speed',
      label: `SONG SPD ${fo.Speed.toFixed(2)}×`,
      desc: getDesc('songSpeed', { val: fo.Speed.toFixed(2) }, DEFAULT_FO_DESC.Speed(fo.Speed)),
    });
  }
  if (fo.NoteThickness !== undefined) {
    chips.push({
      key: 'NoteThickness',
      category: 'NoteThickness',
      label: `THICK ${fo.NoteThickness.toFixed(1)}`,
      desc: getDesc(
        'noteThickness',
        { val: fo.NoteThickness.toFixed(1) },
        DEFAULT_FO_DESC.NoteThickness(fo.NoteThickness)
      ),
    });
  }
  if (fo.Hidden !== undefined) {
    const pct = Math.round(fo.Hidden * 100);
    chips.push({
      key: 'Hidden',
      category: 'Hidden',
      label: `HIDDEN ${pct}%`,
      desc: getDesc('hidden', { val: pct }, DEFAULT_FO_DESC.Hidden(fo.Hidden)),
    });
  }
  if (fo.StageOpacity !== undefined) {
    const pct = Math.round(fo.StageOpacity * 100);
    chips.push({
      key: 'StageOpacity',
      category: 'StageOpacity',
      label: `BG OP ${pct}%`,
      desc: getDesc('stageOpacity', { val: pct }, DEFAULT_FO_DESC.StageOpacity(fo.StageOpacity)),
    });
  }
  if (fo.FastSlowDisplayMode) {
    const fsMap = { none: 'OFF', text: 'TEXT', ms: 'MS', both: 'ALL' };
    const modeLabel = fsMap[fo.FastSlowDisplayMode] || fo.FastSlowDisplayMode;
    chips.push({
      key: 'FastSlowDisplayMode',
      category: 'FastSlow',
      label: `F/S ${modeLabel}`,
      desc: getDesc(
        fo.FastSlowDisplayMode === 'none' ? 'fastSlowOff' : 'fastSlowMode',
        { val: modeLabel },
        DEFAULT_FO_DESC.FastSlowDisplayMode(fo.FastSlowDisplayMode)
      ),
    });
  }
  if (fo.JudgeType !== undefined) {
    const jtLabels = ['≤PERF', '≤GREAT', 'OFF'];
    const lbl = jtLabels[fo.JudgeType] || String(fo.JudgeType);
    chips.push({
      key: 'JudgeType',
      category: 'FastSlow',
      label: `F/S RNG ${lbl}`,
      desc: getDesc(`judgeType${fo.JudgeType}`, {}, DEFAULT_FO_DESC.JudgeType(fo.JudgeType)),
    });
  }
  if (fo.FastSlowScale !== undefined) {
    chips.push({
      key: 'FastSlowScale',
      category: 'FastSlow',
      label: `F/S SCALE ${fo.FastSlowScale.toFixed(1)}×`,
      desc: getDesc(
        'fastSlowScale',
        { val: fo.FastSlowScale.toFixed(1) },
        DEFAULT_FO_DESC.FastSlowScale(fo.FastSlowScale)
      ),
    });
  }
  if (fo.FastSlowPosY !== undefined) {
    chips.push({
      key: 'FastSlowPosY',
      category: 'FastSlow',
      label: `F/S Y ${fo.FastSlowPosY}%`,
      desc: getDesc('fastSlowPosY', { val: fo.FastSlowPosY }, DEFAULT_FO_DESC.FastSlowPosY(fo.FastSlowPosY)),
    });
  }
  if (fo.FastSlowRotation !== undefined) {
    chips.push({
      key: 'FastSlowRotation',
      category: 'FastSlow',
      label: `F/S ROT ${fo.FastSlowRotation}°`,
      desc: getDesc(
        'fastSlowRot',
        { val: fo.FastSlowRotation },
        DEFAULT_FO_DESC.FastSlowRotation(fo.FastSlowRotation)
      ),
    });
  }
  if (fo.VisibleJudgments) {
    const entries = JUDGMENT_KEYS.filter((k) => typeof fo.VisibleJudgments[k] === 'boolean');
    const allTrue = entries.length === JUDGMENT_KEYS.length && entries.every((k) => fo.VisibleJudgments[k]);
    const allFalse = entries.length === JUDGMENT_KEYS.length && entries.every((k) => !fo.VisibleJudgments[k]);
    if (allTrue || allFalse) {
      chips.push({
        key: 'VisibleJudgments',
        category: 'JudgeText',
        label: `JUDGE TXT ${allTrue ? 'ON' : 'OFF'}`,
        desc: getDesc(
          allTrue ? 'judgeTextOn' : 'judgeTextOff',
          {},
          DEFAULT_FO_DESC.ShowJudgeText(allTrue)
        ),
      });
    } else if (entries.length > 0) {
      const detail = entries
        .map((k) => `${JUDGMENT_SHORT_LABELS[k]}:${fo.VisibleJudgments[k] ? 'ON' : 'OFF'}`)
        .join(' ');
      chips.push({
        key: 'VisibleJudgments',
        category: 'JudgeText',
        label: `JUDGE ${detail}`,
        desc: getDesc('visibleJudgments', { val: detail }, DEFAULT_FO_DESC.VisibleJudgments(detail)),
      });
    }
  } else if (typeof fo.ShowJudgeText === 'boolean') {
    chips.push({
      key: 'ShowJudgeText',
      category: 'JudgeText',
      label: `JUDGE TXT ${fo.ShowJudgeText ? 'ON' : 'OFF'}`,
      desc: getDesc(
        fo.ShowJudgeText ? 'judgeTextOn' : 'judgeTextOff',
        {},
        DEFAULT_FO_DESC.ShowJudgeText(fo.ShowJudgeText)
      ),
    });
  }
  if (fo.JudgeTextScale !== undefined) {
    chips.push({
      key: 'JudgeTextScale',
      category: 'JudgeText',
      label: `J-SCALE ${fo.JudgeTextScale.toFixed(1)}×`,
      desc: getDesc(
        'judgeTextScale',
        { val: fo.JudgeTextScale.toFixed(1) },
        DEFAULT_FO_DESC.JudgeTextScale(fo.JudgeTextScale)
      ),
    });
  }
  if (fo.JudgeTextPosY !== undefined) {
    chips.push({
      key: 'JudgeTextPosY',
      category: 'JudgeText',
      label: `J-Y ${fo.JudgeTextPosY}%`,
      desc: getDesc('judgeTextPosY', { val: fo.JudgeTextPosY }, DEFAULT_FO_DESC.JudgeTextPosY(fo.JudgeTextPosY)),
    });
  }
  if (fo.JudgeTextRotation !== undefined) {
    chips.push({
      key: 'JudgeTextRotation',
      category: 'JudgeText',
      label: `J-ROT ${fo.JudgeTextRotation}°`,
      desc: getDesc(
        'judgeTextRot',
        { val: fo.JudgeTextRotation },
        DEFAULT_FO_DESC.JudgeTextRotation(fo.JudgeTextRotation)
      ),
    });
  }
  if (fo.AudioOffsetMs !== undefined) {
    const signed = `${fo.AudioOffsetMs > 0 ? '+' : ''}${fo.AudioOffsetMs}`;
    chips.push({
      key: 'AudioOffsetMs',
      category: 'Offset',
      label: `A-OFF ${signed}ms`,
      desc: getDesc('audioOffset', { val: signed }, DEFAULT_FO_DESC.AudioOffsetMs(fo.AudioOffsetMs)),
    });
  }
  if (fo.VideoOffsetMs !== undefined) {
    const signed = `${fo.VideoOffsetMs > 0 ? '+' : ''}${fo.VideoOffsetMs}`;
    chips.push({
      key: 'VideoOffsetMs',
      category: 'Offset',
      label: `V-OFF ${signed}ms`,
      desc: getDesc('videoOffset', { val: signed }, DEFAULT_FO_DESC.VideoOffsetMs(fo.VideoOffsetMs)),
    });
  }
  if (fo.JudgeOffsetMs !== undefined) {
    const signed = `${fo.JudgeOffsetMs > 0 ? '+' : ''}${fo.JudgeOffsetMs}`;
    chips.push({
      key: 'JudgeOffsetMs',
      category: 'Offset',
      label: `J-OFF ${signed}ms`,
      desc: getDesc('judgeOffset', { val: signed }, DEFAULT_FO_DESC.JudgeOffsetMs(fo.JudgeOffsetMs)),
    });
  }
  return chips;
}

export function formatForcedOptionsSummary(forcedOptions = {}) {
  return formatForcedOptionsDetailed(forcedOptions).map((c) => c.label);
}

export function normalizeCustomCourse(raw = {}) {
  const lr = raw.lifeRules && typeof raw.lifeRules === 'object' ? raw.lifeRules : {};
  const presetKey =
    lr.damagePreset && COURSE_GAUGE_PRESETS[lr.damagePreset] ? lr.damagePreset : lr.damagePreset === 'custom' ? 'custom' : 'course_normal';
  const preset = COURSE_GAUGE_PRESETS[presetKey] || COURSE_GAUGE_PRESETS.course_normal;
  const rawDmg = lr.damage && typeof lr.damage === 'object' ? lr.damage : preset.damage;
  const legacyMult = Math.round(clampNum(lr.recoveryMultiplier, 0.1, 5.0, 1.0) * 10) / 10;
  const legacyRecDefault = Boolean(lr.recovery && rawDmg.perfectPlus === undefined && rawDmg.perfect === undefined);
  const trackClearRecovery = Math.round(clampNum(lr.trackClearRecovery, -9999, 9999, 0));

  const damage = {
    perfectPlus: Math.round(
      clampNum(
        rawDmg.perfectPlus,
        -9999,
        9999,
        legacyRecDefault ? Math.round(10 * legacyMult) : (preset.damage.perfectPlus ?? 0)
      )
    ),
    perfect: Math.round(
      clampNum(
        rawDmg.perfect,
        -9999,
        9999,
        legacyRecDefault ? Math.round(6 * legacyMult) : (preset.damage.perfect ?? 0)
      )
    ),
    great: Math.round(clampNum(rawDmg.great, -9999, 9999, preset.damage.great ?? 0)),
    good: Math.round(clampNum(rawDmg.good, -9999, 9999, preset.damage.good ?? -2)),
    bad: Math.round(clampNum(rawDmg.bad, -9999, 9999, preset.damage.bad ?? -3)),
    miss: Math.round(clampNum(rawDmg.miss, -9999, 9999, preset.damage.miss ?? -3)),
    missTick: Math.round(clampNum(rawDmg.missTick, -9999, 9999, preset.damage.missTick ?? -3)),
  };

  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks
        .slice(0, 4)
        .filter((t) => t && ((t.isRandom && t.randomRule) || t.songId))
        .map((t, idx) => {
          if (t.isRandom && t.randomRule) {
            const randomRule = normalizeRandomRule(t.randomRule);
            return {
              setListNumber: idx + 1,
              isRandom: true,
              songId: null,
              randomRule,
              title: formatRandomRuleSummary(randomRule),
              diffName: 'RANDOM',
              level: '?',
            };
          }
          return {
            setListNumber: idx + 1,
            isRandom: false,
            songId: String(t.songId),
            musicId: t.musicId ? Number(t.musicId) : null,
            diffId: Number(t.diffId) === 99 ? 99 : Math.round(clampNum(t.diffId, 1, 5, 3)),
            title: String(t.title || '').slice(0, 80),
            diffName: String(t.diffName || '').slice(0, 16),
            level: String(t.level || '').slice(0, 12),
          };
        })
    : [];

  const hasAnyRecovery = Boolean(trackClearRecovery > 0 || Object.values(damage).some((v) => v > 0));

  return {
    id: String(raw.id || `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    isOfficial: false,
    title: String(raw.title || 'My Custom Course').trim().slice(0, 40) || 'My Custom Course',
    author: String(raw.author || 'Player').trim().slice(0, 24) || 'Player',
    description: String(raw.description || '').trim().slice(0, 120),
    createdAt: raw.createdAt || new Date().toISOString(),
    tracks,
    lifeRules: {
      initialLife: Math.round(clampNum(lr.initialLife, 1, 9999, 300)),
      recovery: hasAnyRecovery,
      recoveryMultiplier: legacyMult,
      trackClearRecovery,
      damagePreset: presetKey,
      damage,
    },
    forcedOptions: normalizeForcedOptions(raw.forcedOptions),
  };
}

export function loadCustomCourses() {
  try {
    const raw = localStorage.getItem(CUSTOM_COURSES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((c) => normalizeCustomCourse(c)).filter((c) => c.tracks.length > 0);
  } catch {
    return [];
  }
}

export function saveCustomCourses(list = []) {
  try {
    localStorage.setItem(CUSTOM_COURSES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

function compactTrackId(songId) {
  const s = String(songId || '');
  if (s.startsWith('sirius-')) {
    const n = Number(s.slice(7));
    if (Number.isInteger(n) && n > 0) return n;
  }
  if (s.startsWith('yaneura-')) {
    const n = Number(s.slice(8));
    if (Number.isInteger(n) && n > 0) return `y:${n}`;
  }
  return s;
}

function expandTrackId(val) {
  if (typeof val === 'number' && Number.isInteger(val) && val > 0) return `sirius-${val}`;
  const s = String(val || '').trim();
  if (s.startsWith('y:')) {
    const n = Number(s.slice(2));
    if (Number.isInteger(n) && n > 0) return `yaneura-${n}`;
  }
  return s;
}

export function encodeCustomCourseToken(course) {
  const norm = normalizeCustomCourse(course);
  if (norm.tracks.length === 0) {
    throw new Error('공유할 곡이 1곡 이상 필요합니다.');
  }
  const d = norm.lifeRules.damage;
  const compact = {
    v: 2,
    t: norm.title,
    a: norm.author,
    d: norm.description || undefined,
    tr: norm.tracks.map((tr) => {
      if (tr.isRandom && tr.randomRule) {
        const rr = tr.randomRule;
        return {
          r: 1,
          s: rr.source,
          fv: rr.folderValue || undefined,
          fl: rr.folderLabel || undefined,
          d: rr.difficulty,
          min: rr.minLevel,
          max: rr.maxLevel,
          ids: rr.source === 'bookmark' && rr.songIds?.length ? rr.songIds.map(compactTrackId) : undefined,
        };
      }
      return [compactTrackId(tr.songId), tr.diffId];
    }),
    lr: {
      i: norm.lifeRules.initialLife,
      p: norm.lifeRules.damagePreset,
      tc: norm.lifeRules.trackClearRecovery || 0,
      d: [d.perfectPlus, d.perfect, d.great, d.good, d.bad, d.miss, d.missTick],
    },
    fo: Object.keys(norm.forcedOptions).length > 0 ? norm.forcedOptions : undefined,
  };
  return encodeBase64Url(JSON.stringify(compact));
}

export function decodeCustomCourseToken(tokenOrUrl) {
  let token = String(tokenOrUrl || '').trim();
  if (!token) throw new Error('코스 공유 링크가 비어 있습니다.');

  if (token.includes('course=')) {
    try {
      const u = new URL(token, 'https://yumesute.local');
      token =
        u.searchParams.get('course') ||
        (u.hash ? new URLSearchParams(u.hash.replace(/^#/, '')).get('course') : '') ||
        '';
    } catch {
      const m = token.match(/[?&#]course=([^&#\s]+)/);
      if (m) token = decodeURIComponent(m[1]);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(decodeBase64Url(token));
  } catch {
    throw new Error('유효하지 않은 코스 공유 링크입니다.');
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.tr) || parsed.tr.length === 0) {
    throw new Error('손상된 코스 공유 데이터입니다.');
  }

  const tracks = parsed.tr.slice(0, 4).map((item) => {
    if (item && !Array.isArray(item) && item.r) {
      return {
        isRandom: true,
        randomRule: {
          source: item.s || 'sirius',
          folderValue: item.fv || '',
          folderLabel: item.fl || '',
          difficulty: item.d || 'all',
          minLevel: item.min ?? 1,
          maxLevel: item.max ?? 99,
          songIds: Array.isArray(item.ids) ? item.ids.map(expandTrackId) : [],
        },
      };
    }
    const rawDiffId = Number(Array.isArray(item) ? item[1] : item?.diffId);
    return {
      isRandom: false,
      songId: expandTrackId(Array.isArray(item) ? item[0] : item?.songId),
      diffId: rawDiffId === 99 ? 99 : Math.round(clampNum(rawDiffId, 1, 5, 3)),
    };
  });

  let lifeRules;
  if (parsed.lr && !Array.isArray(parsed.lr) && typeof parsed.lr === 'object') {
    const arr = Array.isArray(parsed.lr.d) ? parsed.lr.d : [];
    lifeRules = {
      initialLife: parsed.lr.i ?? 300,
      damagePreset: parsed.lr.p || 'course_normal',
      trackClearRecovery: parsed.lr.tc ?? 0,
      damage: {
        perfectPlus: arr[0] ?? 0,
        perfect: arr[1] ?? 0,
        great: arr[2] ?? -1,
        good: arr[3] ?? -2,
        bad: arr[4] ?? -3,
        miss: arr[5] ?? -3,
        missTick: arr[6] ?? -3,
      },
    };
  } else {
    const lrArr = Array.isArray(parsed.lr) ? parsed.lr : [];
    lifeRules = {
      initialLife: lrArr[0] ?? 300,
      recovery: Boolean(lrArr[1]),
      recoveryMultiplier: lrArr[2] ?? 1.0,
      damagePreset: lrArr[3] || 'course_normal',
      damage: {
        great: lrArr[4] ?? -1,
        good: lrArr[5] ?? -2,
        bad: lrArr[6] ?? -3,
        miss: lrArr[7] ?? -3,
        missTick: lrArr[8] ?? -3,
      },
    };
  }

  return normalizeCustomCourse({
    title: parsed.t || 'Shared Custom Course',
    author: parsed.a || 'Player',
    description: parsed.d || '',
    tracks,
    lifeRules,
    forcedOptions: parsed.fo || {},
  });
}

export function buildCustomCourseShareUrl(course, baseHref = '') {
  const token = encodeCustomCourseToken(course);
  const rawBase =
    baseHref || (typeof window !== 'undefined' ? window.location.href : 'https://yumesute.local/');
  const url = new URL(rawBase, 'https://yumesute.local');
  url.search = '';
  url.hash = '';
  url.searchParams.set('course', token);
  return url.toString();
}

export function exportCustomCourseJson(course) {
  const norm = normalizeCustomCourse(course);
  return JSON.stringify(
    {
      format: 'yumesute-custom-course',
      version: 1,
      exportedAt: new Date().toISOString(),
      course: norm,
    },
    null,
    2
  );
}

export function importCustomCourseJson(rawText) {
  const raw = String(rawText || '').trim();
  if (!raw) throw new Error('가져올 코스 코드 또는 JSON을 입력하세요.');
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.includes('course=')) {
    return decodeCustomCourseToken(raw);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('올바른 코스 JSON 또는 공유 링크가 아닙니다.');
  }
  const obj = parsed?.course && typeof parsed.course === 'object' ? parsed.course : parsed;
  const norm = normalizeCustomCourse({ ...obj, id: undefined });
  if (norm.tracks.length === 0) {
    throw new Error('유효한 트랙 정보가 없는 코스 파일입니다.');
  }
  return norm;
}

export function getCourseRecordLamp(rec) {
  if (!rec) return 'none';
  if (rec.apPlus) return 'apPlus';
  if (rec.ap) return 'ap';
  if (rec.fc) return 'fc';
  if (rec.normalCleared || rec.hotCleared) return 'clear';
  return 'none';
}

export function formatAccuracyParts(accVal) {
  const num = Math.max(0, Number(accVal) || 0);
  const fixed = num.toFixed(4);
  const dotIdx = fixed.indexOf('.');
  return {
    main: fixed.slice(0, dotIdx + 3),
    sub: `${fixed.slice(dotIdx + 3)}%`,
  };
}

export function formatZeroPaddedCountHtml(num, digits = 4) {
  const safe = Math.max(0, Math.round(Number(num) || 0));
  const str = String(safe);
  if (str.length >= digits) return str;
  const pad = '0'.repeat(digits - str.length);
  return `<span class="zero-pad">${pad}</span>${str}`;
}

/**
 * 코스 플레이 결과 집계 (1~4곡 누적 판정, 합계/가중 정확도, 램프, 트로피 획득 판정)
 */
export function summarizeCourseRun(activeCourse) {
  const results = Array.isArray(activeCourse?.trackResults) ? activeCourse.trackResults : [];
  const totalCounts = { perfectPlus: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0 };
  let totalNotes = 0;
  let weightedAccSum = 0;
  let totalAccuracySum = 0;
  let maxCombo = 0;

  for (const r of results) {
    const sum = r?.summary;
    if (!sum) continue;
    const n = Number(sum.totalNotes) || 0;
    const trkAcc = Number(sum.accuracy) || 0;
    totalNotes += n;
    weightedAccSum += trkAcc * n;
    totalAccuracySum += trkAcc;
    maxCombo = Math.max(maxCombo, Number(sum.maxCombo) || 0);
    for (const k of Object.keys(totalCounts)) {
      totalCounts[k] += Number(sum.counts?.[k]) || 0;
    }
  }

  const accuracy = totalNotes > 0 ? weightedAccSum / totalNotes : 0;
  const rank = getAccuracyGrade(accuracy);
  const lastTrack = results[results.length - 1] || null;
  const remainingLife = Math.max(0, Math.round(Number(activeCourse?.currentLife ?? lastTrack?.lifeAfter ?? 0)));
  const maxLife = Math.max(1, Math.round(Number(activeCourse?.maxLife || activeCourse?.course?.initialLife || 300)));
  const totalExpectedTracks = activeCourse?.tracks?.length || results.length;
  const passed =
    results.length === totalExpectedTracks &&
    remainingLife > 0 &&
    results.every((r) => r?.summary && !r.summary.failed && r.summary.life > 0);

  let courseLamp = 'FAILED';
  if (passed) {
    if (totalNotes > 0 && totalCounts.perfectPlus === totalNotes) courseLamp = 'AP+';
    else if (totalNotes > 0 && totalCounts.perfectPlus + totalCounts.perfect === totalNotes) courseLamp = 'AP';
    else if (totalNotes > 0 && totalCounts.good === 0 && totalCounts.bad === 0 && totalCounts.miss === 0) courseLamp = 'FC';
    else courseLamp = 'CLEAR';
  }

  const course = activeCourse?.course;
  const gaugeMode = activeCourse?.gaugeMode === 'hot' ? 'hot' : 'normal';
  const earnedTrophy =
    passed && course?.isOfficial && course?.trophies
      ? (gaugeMode === 'hot' ? course.trophies.hot : course.trophies.normal) || course.trophies.normal || null
      : null;

  return {
    course,
    gaugeMode,
    passed,
    remainingLife,
    maxLife,
    accuracy,
    totalAccuracySum,
    rank,
    maxCombo,
    totalNotes,
    counts: totalCounts,
    courseLamp,
    trackResults: results,
    tracks: activeCourse?.tracks || [],
    earnedTrophy,
    forcedOptions: activeCourse?.forcedOptions || {},
  };
}

export function recordCoursePlayResult(profile, runSummary) {
  if (!profile || !runSummary?.course) return null;
  if (!profile.courseRecords || typeof profile.courseRecords !== 'object') {
    profile.courseRecords = {};
  }
  const c = runSummary.course;
  const key = c.isOfficial ? `official:${c.courseMasterId}` : `custom:${c.id}`;
  const prev = profile.courseRecords[key] || null;
  const passed = Boolean(runSummary.passed);
  const isHot = runSummary.gaugeMode === 'hot';

  const merged = {
    key,
    courseId: c.id,
    courseMasterId: c.courseMasterId || null,
    isOfficial: Boolean(c.isOfficial),
    name: c.name || c.title || 'Course',
    category: c.category || 'custom',
    normalCleared: Boolean(prev?.normalCleared || (passed && !isHot)),
    hotCleared: Boolean(prev?.hotCleared || (passed && isHot)),
    fc: Boolean(prev?.fc || (passed && ['FC', 'AP', 'AP+'].includes(runSummary.courseLamp))),
    ap: Boolean(prev?.ap || (passed && ['AP', 'AP+'].includes(runSummary.courseLamp))),
    apPlus: Boolean(prev?.apPlus || (passed && runSummary.courseLamp === 'AP+')),
    bestAccuracy: Math.max(Number(prev?.bestAccuracy) || 0, Number(runSummary.accuracy) || 0),
    bestTotalAccuracy: Math.max(
      Number(prev?.bestTotalAccuracy) || 0,
      Number(runSummary.totalAccuracySum) || 0
    ),
    bestLife: Math.max(Number(prev?.bestLife) || 0, passed ? runSummary.remainingLife : 0),
    playCount: (prev?.playCount || 0) + 1,
    updatedAt: new Date().toISOString(),
  };

  profile.courseRecords[key] = merged;
  return merged;
}

/**
 * 프로필 모달 표시용 획득 단위 인정 / 코스 트로피 목록 추출
 */
export function getEarnedCourseTrophies(profile, officialCourses = [], trophiesMap = {}) {
  const records = profile?.courseRecords || {};
  const courseByMasterId = new Map(
    (officialCourses || []).map((c) => [Number(c.courseMasterId), c])
  );
  const earned = [];

  for (const rec of Object.values(records)) {
    if (!rec?.isOfficial || !rec.courseMasterId) continue;
    const cid = Number(rec.courseMasterId);
    const course = courseByMasterId.get(cid);
    const tPair = course?.trophies || trophiesMap?.[String(cid)] || null;
    if (!tPair) continue;

    if (rec.hotCleared && tPair.hot) {
      earned.push({
        trophyId: tPair.hot.id,
        name: tPair.hot.name,
        rarity: tPair.hot.rarity || 'SR',
        unlockText: tPair.hot.unlockText || '',
        courseMasterId: cid,
        courseName: course?.name || rec.name,
        category: course?.category || rec.category || 'dan',
        gauge: 'hot',
        order: course?.order || 0,
        bestAccuracy: rec.bestAccuracy || 0,
        bestLife: rec.bestLife || 0,
      });
    }
    if (rec.normalCleared && tPair.normal) {
      earned.push({
        trophyId: tPair.normal.id,
        name: tPair.normal.name,
        rarity: tPair.normal.rarity || 'R',
        unlockText: tPair.normal.unlockText || '',
        courseMasterId: cid,
        courseName: course?.name || rec.name,
        category: course?.category || rec.category || 'dan',
        gauge: 'normal',
        order: course?.order || 0,
        bestAccuracy: rec.bestAccuracy || 0,
        bestLife: rec.bestLife || 0,
      });
    }
  }

  earned.sort((a, b) => {
    const hotDiff = (b.gauge === 'hot' ? 1 : 0) - (a.gauge === 'hot' ? 1 : 0);
    if (hotDiff !== 0) return hotDiff;
    const catScore = (cat) => (cat === 'ura' ? 3 : cat === 'dan' ? 2 : 1);
    const catDiff = catScore(b.category) - catScore(a.category);
    if (catDiff !== 0) return catDiff;
    return (b.order || 0) - (a.order || 0) || (b.courseMasterId || 0) - (a.courseMasterId || 0);
  });

  const pinnedId = profile?.pinnedCourseTrophyId ? Number(profile.pinnedCourseTrophyId) : null;
  const featured =
    (pinnedId ? earned.find((t) => Number(t.trophyId) === pinnedId) : null) || earned[0] || null;

  return { earned, featured };
}

export const DEFAULT_COURSE_FILTERS = {
  clearStatusSet: [], // 'unplayed' | 'failed' | 'normalCleared' | 'hotCleared' | 'fc' | 'ap' | 'apPlus'
  accMode: 'total',   // 'total' | 'avg'
  minAcc: null,       // number | null
  maxAcc: null,       // number | null
  minLevel: LEVEL_BOUNDS.min,
  maxLevel: LEVEL_BOUNDS.max,
  forcedMode: 'all',  // 'all' | 'has' | 'none' (custom tab only)
  forcedOptionKeys: [], // ['Mirror', 'SplitRandom', 'NoteSpeed', 'Speed', 'NoteThickness', 'Hidden', 'StageOpacity', 'FastSlow', 'JudgeText', 'Offset']
};

export function countActiveCourseFilters(filters = {}, { isCustomTab = false } = {}) {
  let n = 0;
  if (Array.isArray(filters.clearStatusSet) && filters.clearStatusSet.length > 0) n += 1;
  if (
    (filters.minAcc !== null && filters.minAcc !== undefined && filters.minAcc !== '') ||
    (filters.maxAcc !== null && filters.maxAcc !== undefined && filters.maxAcc !== '')
  ) {
    n += 1;
  }
  const minLv = Number(filters.minLevel ?? LEVEL_BOUNDS.min);
  const maxLv = Number(filters.maxLevel ?? LEVEL_BOUNDS.max);
  if (minLv > LEVEL_BOUNDS.min || maxLv < LEVEL_BOUNDS.max) n += 1;
  if (isCustomTab) {
    if (filters.forcedMode === 'has' || filters.forcedMode === 'none') n += 1;
    if (Array.isArray(filters.forcedOptionKeys) && filters.forcedOptionKeys.length > 0) n += 1;
  }
  return n;
}

function getCourseLevelSpan(course, songById) {
  let minLv = Infinity;
  let maxLv = -Infinity;
  for (const trk of course?.tracks || []) {
    if (!trk) continue;
    if (trk.isRandom) {
      if (trk.randomRule) {
        const rMin = Number(trk.randomRule.minLevel);
        const rMax = Number(trk.randomRule.maxLevel);
        if (Number.isFinite(rMin)) minLv = Math.min(minLv, rMin);
        if (Number.isFinite(rMax)) maxLv = Math.max(maxLv, rMax);
      } else if (course?.division === 'OLIVIER') {
        minLv = Math.min(minLv, LEVEL_BOUNDS.olivierMin);
        maxLv = Math.max(maxLv, LEVEL_BOUNDS.olivierMax);
      }
      continue;
    }
    const song = trk.song || (trk.songId ? songById.get(trk.songId) : null);
    const diff =
      trk.diff ||
      song?.difficulties?.find((d) => Number(d.id) === Number(trk.diffId)) ||
      song?.difficulties?.[0] ||
      null;
    if (diff) {
      const lv = getInternalLevel(diff);
      if (Number.isFinite(lv)) {
        minLv = Math.min(minLv, lv);
        maxLv = Math.max(maxLv, lv);
      }
    }
  }
  if (!Number.isFinite(minLv) || !Number.isFinite(maxLv)) return null;
  return { minLv, maxLv };
}

function getCourseForcedCategories(forcedOptions = {}) {
  const fo = normalizeForcedOptions(forcedOptions);
  const cats = new Set();
  if (typeof fo.Mirror === 'boolean') cats.add('Mirror');
  if (typeof fo.SplitRandom === 'boolean') cats.add('SplitRandom');
  if (fo.NoteSpeed !== undefined) cats.add('NoteSpeed');
  if (fo.Speed !== undefined) cats.add('Speed');
  if (fo.NoteThickness !== undefined) cats.add('NoteThickness');
  if (fo.Hidden !== undefined) cats.add('Hidden');
  if (fo.StageOpacity !== undefined) cats.add('StageOpacity');
  if (
    fo.FastSlowDisplayMode !== undefined ||
    fo.JudgeType !== undefined ||
    fo.FastSlowScale !== undefined ||
    fo.FastSlowPosY !== undefined ||
    fo.FastSlowRotation !== undefined
  ) {
    cats.add('FastSlow');
  }
  if (
    fo.VisibleJudgments !== undefined ||
    typeof fo.ShowJudgeText === 'boolean' ||
    fo.JudgeTextScale !== undefined ||
    fo.JudgeTextPosY !== undefined ||
    fo.JudgeTextRotation !== undefined
  ) {
    cats.add('JudgeText');
  }
  if (
    fo.AudioOffsetMs !== undefined ||
    fo.VideoOffsetMs !== undefined ||
    fo.JudgeOffsetMs !== undefined
  ) {
    cats.add('Offset');
  }
  return cats;
}

export function matchesCourseFilters(
  course,
  filters = {},
  { profile = null, allSongs = [], isCustomTab = false, songById = null } = {}
) {
  if (!course) return false;
  const f = filters || {};
  const recKey = course.isOfficial ? `official:${course.courseMasterId}` : `custom:${course.id}`;
  const rec = profile?.courseRecords?.[recKey] || null;

  // 1) Clear status multi-toggle
  if (Array.isArray(f.clearStatusSet) && f.clearStatusSet.length > 0) {
    const isUnplayed = !rec || !rec.playCount;
    const isCleared = Boolean(rec && (rec.normalCleared || rec.hotCleared));
    const isFailed = Boolean(rec && rec.playCount > 0 && !isCleared);
    const matchedStatus = f.clearStatusSet.some((st) => {
      if (st === 'unplayed') return isUnplayed;
      if (st === 'failed') return isFailed;
      if (st === 'normalCleared') return Boolean(rec?.normalCleared);
      if (st === 'hotCleared') return Boolean(rec?.hotCleared);
      if (st === 'fc') return Boolean(rec?.fc);
      if (st === 'ap') return Boolean(rec?.ap);
      if (st === 'apPlus') return Boolean(rec?.apPlus);
      return false;
    });
    if (!matchedStatus) return false;
  }

  // 2) Accuracy range
  const hasMinAcc = f.minAcc !== null && f.minAcc !== undefined && f.minAcc !== '';
  const hasMaxAcc = f.maxAcc !== null && f.maxAcc !== undefined && f.maxAcc !== '';
  if (hasMinAcc || hasMaxAcc) {
    if (!rec || !rec.playCount) return false;
    const accVal =
      f.accMode === 'avg'
        ? Number(rec.bestAccuracy || 0)
        : Number(rec.bestTotalAccuracy || rec.bestAccuracy || 0);
    if (hasMinAcc && accVal < Number(f.minAcc)) return false;
    if (hasMaxAcc && accVal > Number(f.maxAcc)) return false;
  }

  // 3) Difficulty level span
  const minLvFilter = Number(f.minLevel ?? LEVEL_BOUNDS.min);
  const maxLvFilter = Number(f.maxLevel ?? LEVEL_BOUNDS.max);
  if (minLvFilter > LEVEL_BOUNDS.min || maxLvFilter < LEVEL_BOUNDS.max) {
    const map =
      songById instanceof Map
        ? songById
        : new Map((allSongs || []).filter((s) => s?.id).map((s) => [s.id, s]));
    const span = getCourseLevelSpan(course, map);
    if (!span) return false;
    if (span.maxLv < minLvFilter || span.minLv > maxLvFilter) return false;
  }

  // 4) Forced options (enabled only in Custom Courses tab)
  if (isCustomTab) {
    const cats = getCourseForcedCategories(course.forcedOptions);
    if (f.forcedMode === 'has' && cats.size === 0) return false;
    if (f.forcedMode === 'none' && cats.size > 0) return false;
    if (Array.isArray(f.forcedOptionKeys) && f.forcedOptionKeys.length > 0) {
      const hasMatch = f.forcedOptionKeys.some((k) => cats.has(k));
      if (!hasMatch) return false;
    }
  }

  return true;
}
