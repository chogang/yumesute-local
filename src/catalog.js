/**
 * 곡 목록 필터링(최소~최대 레벨/랭크 구간, 곡 길이, 플레이 기록 토글, 램프 토글, OLIVIER 내부 정렬 90~99 / 표기 I~X),
 * 정렬(ID/최신/레벨/제목/정확도/레이트/星章/극단) 및 폴더 그룹핑
 */

export const TROUPE_META = {
  sirius:  { id: 'sirius',  name: 'シリウス',   color: '#38bdf8', order: 1 },
  eden:    { id: 'eden',    name: 'Eden',       color: '#4ade80', order: 2 },
  gingaza: { id: 'gingaza', name: '銀河座',     color: '#f472b6', order: 3 },
  denki:   { id: 'denki',   name: '劇団電姫',   color: '#fbbf24', order: 4 },
  special: { id: 'special', name: '合同 · 기타', color: '#c084fc', order: 5 },
  other:   { id: 'other',   name: '로컬 · 데모', color: '#94a3b8', order: 6 },
};

export const OLIVIER_ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export const LEVEL_BOUNDS = {
  min: 1,
  max: 99,
  olivierMin: 90,
  olivierMax: 99,
};

export const LEVEL_SELECT_OPTIONS = [
  ...Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
  ...OLIVIER_ROMANS.map((roman, idx) => ({ value: 90 + idx, label: roman })),
];

export const GRADE_SELECT_OPTIONS = ['D', 'C', 'B', 'A', 'A+', 'S', 'S+', 'SS', 'SS+', 'SSS'];

export const GRADE_ORDER = {
  D: 0,
  C: 1,
  B: 2,
  A: 3,
  'A+': 4,
  S: 5,
  'S+': 6,
  SS: 7,
  'SS+': 8,
  SSS: 9,
};

export const DEFAULT_LIST_FILTERS = {
  query: '',
  difficulty: 'all', // 'all' | '1' | '2' | '3' | '4' | '5'
  coverType: 'all',  // 'all' | 'Original' | 'Cover'
  lengthFilter: 'all', // 'all' | 'short' | 'long'
  troupe: 'all',     // 'all' | 'sirius' | 'eden' | 'gingaza' | 'denki' | 'special'
  minLevel: LEVEL_BOUNDS.min,
  maxLevel: LEVEL_BOUNDS.max,
  playStatusSet: [], // multi-toggle: 'unplayed' | 'failed' | 'cleared'
  minGrade: 'all',   // 'all' | 'D' .. 'SSS'
  maxGrade: 'all',   // 'all' | 'D' .. 'SSS'
  lampSet: [],       // multi-toggle: 'apPlus' | 'ap' | 'fc' | 'other'
  patternTagSet: [], // multi-toggle: 'keyLayout' | 'multiTap' | 'soflan' | 'oddMeter' | 'jackLaser' | 'fastFlick' | 'crossover' | 'holdCatch' | 'holdOverlap'
  // legacy compatibility fields
  playStatus: 'all',
  gradeFilter: 'all',
  lampFilter: 'all',
  sortBy: 'id',      // 'id' | 'recent' | 'level' | 'title' | 'accuracy' | 'rate' | 'seishou' | 'seishou_pct' | 'troupe'
  sortOrder: 'asc',  // 'asc' | 'desc'
  viewMode: 'list',  // 'list' | 'folder'
  folderBy: 'level', // 'level' | 'troupe' | 'coverType' | 'bookmark'
};

export function formatLevelDisplay(internalLevel) {
  const n = Number(internalLevel);
  if (!Number.isFinite(n)) return '?';
  if (n >= 90 && n <= 99) {
    return OLIVIER_ROMANS[n - 90];
  }
  return String(n);
}

export function parseLevelInput(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(LEVEL_BOUNDS.min, Math.min(LEVEL_BOUNDS.max, Math.round(raw)));
  }
  const str = String(raw ?? '').trim().toUpperCase();
  const romanIdx = OLIVIER_ROMANS.indexOf(str);
  if (romanIdx >= 0) return 90 + romanIdx;
  const num = Number(str);
  if (Number.isFinite(num)) {
    return Math.max(LEVEL_BOUNDS.min, Math.min(LEVEL_BOUNDS.max, Math.round(num)));
  }
  return null;
}

export function getInternalLevel(diff) {
  if (!diff) return 0;
  if (diff.id === 5 || diff.name === 'OLIVIER') {
    if (typeof diff.level === 'string') {
      const idx = OLIVIER_ROMANS.indexOf(diff.level.trim().toUpperCase());
      if (idx >= 0) return 90 + idx;
    }
    const raw = Number.isFinite(Number(diff.rawLevel))
      ? Number(diff.rawLevel)
      : Number(diff.level);
    if (!Number.isFinite(raw)) return 90;
    if (raw > 100) return Math.min(99, Math.max(90, raw - 11));
    if (raw >= 31 && raw <= 40) return Math.min(99, Math.max(90, raw + 59));
    if (raw >= 1 && raw <= 10) return 89 + raw;
    return Math.min(99, Math.max(90, raw));
  }
  const raw = Number.isFinite(Number(diff.rawLevel))
    ? Number(diff.rawLevel)
    : Number(diff.level);
  return Number.isFinite(raw) ? raw : 0;
}

function normalizeLevelRange(minVal, maxVal) {
  let lo = parseLevelInput(minVal);
  let hi = parseLevelInput(maxVal);
  if (lo === null) lo = LEVEL_BOUNDS.min;
  if (hi === null) hi = LEVEL_BOUNDS.max;
  if (lo > hi) [lo, hi] = [hi, lo];
  return { minLevel: lo, maxLevel: hi };
}

export function getTargetDifficulty(
  song,
  difficultyFilter = 'all',
  minLevel = LEVEL_BOUNDS.min,
  maxLevel = LEVEL_BOUNDS.max,
  preferredDiffId = null
) {
  const diffs = song.difficulties || [];
  if (diffs.length === 0) return null;

  if (difficultyFilter !== 'all') {
    const idNum = Number(difficultyFilter);
    const matched = diffs.find((d) => d.id === idNum);
    if (matched) return matched;
  }

  const prefIdNum = preferredDiffId !== null ? Number(preferredDiffId) : null;
  const range = normalizeLevelRange(minLevel, maxLevel);
  const isRangeFiltered =
    range.minLevel > LEVEL_BOUNDS.min || range.maxLevel < LEVEL_BOUNDS.max;

  if (isRangeFiltered) {
    const inRange = diffs.filter((d) => {
      const lv = getInternalLevel(d);
      return lv >= range.minLevel && lv <= range.maxLevel;
    });
    if (inRange.length > 0) {
      return (
        (prefIdNum !== null ? inRange.find((d) => d.id === prefIdNum) : null) ||
        inRange.find((d) => d.id === 4) ||
        [...inRange].sort((a, b) => getInternalLevel(b) - getInternalLevel(a))[0]
      );
    }
  }

  return (
    (prefIdNum !== null ? diffs.find((d) => d.id === prefIdNum) : null) ||
    diffs.find((d) => d.id === 4) ||
    diffs.find((d) => d.id === 3) ||
    diffs[diffs.length - 1]
  );
}

export function countActiveFilters(filters) {
  const f = { ...DEFAULT_LIST_FILTERS, ...filters };
  const range = normalizeLevelRange(f.minLevel, f.maxLevel);
  let c = 0;
  if (f.difficulty !== 'all') c++;
  if (f.coverType !== 'all') c++;
  if (f.lengthFilter !== 'all') c++;
  if (f.troupe !== 'all') c++;
  if (range.minLevel > LEVEL_BOUNDS.min || range.maxLevel < LEVEL_BOUNDS.max) c++;
  if ((f.playStatusSet && f.playStatusSet.length > 0 && f.playStatusSet.length < 3) || f.playStatus !== 'all') c++;
  if (f.minGrade !== 'all' || f.maxGrade !== 'all' || f.gradeFilter !== 'all') c++;
  if ((f.lampSet && f.lampSet.length > 0 && f.lampSet.length < 4) || f.lampFilter !== 'all') c++;
  if (Array.isArray(f.patternTagSet) && f.patternTagSet.length > 0) c++;
  if ((f.sortBy !== 'id' && f.sortBy !== 'id_asc') || f.sortOrder === 'desc') c++;
  return c;
}

function getRecordStatusBucket(rec) {
  if (!rec) return 'unplayed';
  return rec.cleared ? 'cleared' : 'failed';
}

function getRecordLampBucket(rec) {
  if (!rec || !rec.cleared) return 'other';
  if (rec.apPlus) return 'apPlus';
  if (rec.ap) return 'ap';
  if (rec.fc) return 'fc';
  return 'other';
}

function computeSeishouRatioForSort(rec) {
  if (!rec || !rec.cleared || !rec.isOlivier || rec.isLongVersion || rec.isYaneura) {
    return { earned: -1, pct: -1 };
  }
  const idx = Math.max(1, Math.min(10, (Number(rec.internalLevel) || 90) - 89));
  const max = (idx + 6) * 10;
  const hasAp = Boolean(rec.ap || rec.apPlus);
  const nonPP =
    rec.minNonPerfectPlus !== null && rec.minNonPerfectPlus !== undefined
      ? Number(rec.minNonPerfectPlus)
      : Infinity;
  if (hasAp && nonPP <= 10) {
    return { earned: max, pct: 100 };
  }
  const acc = Math.min(101.0, Math.max(0, Number(rec.bestAccuracy) || 0));
  if (acc < 80.0) {
    const e = Math.floor(max * 0.1);
    return { earned: e, pct: (e / max) * 100 };
  }
  const accRatio = 0.78 * Math.min(1, acc / 101.0);
  const lampRatio = hasAp ? 0.11 : rec.fc ? 0.07 : 0.04;
  let precRatio = 0;
  if (nonPP <= 10) precRatio = 0.11;
  else if (nonPP <= 30) precRatio = 0.07;
  else if (nonPP <= 50) precRatio = 0.04;
  else if (nonPP <= 80) precRatio = 0.02;
  const earned = Math.max(1, Math.min(max - 1, Math.floor(max * (accRatio + lampRatio + precRatio))));
  return { earned, pct: (earned / max) * 100 };
}

function matchesRecordFilters(rec, f) {
  // 1) 플레이 기록 토글 (playStatusSet) + 레거시 playStatus 호환
  const pSet = Array.isArray(f.playStatusSet) ? f.playStatusSet : [];
  if (pSet.length > 0 && pSet.length < 3) {
    if (!pSet.includes(getRecordStatusBucket(rec))) return false;
  } else if (f.playStatus && f.playStatus !== 'all') {
    if (f.playStatus === 'played' && !rec) return false;
    if (f.playStatus === 'unplayed' && rec) return false;
    if (f.playStatus === 'cleared' && (!rec || !rec.cleared)) return false;
    if (f.playStatus === 'failed' && (!rec || rec.cleared)) return false;
  }

  // 2) 랭크 최소~최대 범위 (minGrade ~ maxGrade) + 레거시 gradeFilter 호환
  const hasGradeRange = (f.minGrade && f.minGrade !== 'all') || (f.maxGrade && f.maxGrade !== 'all');
  if (hasGradeRange) {
    if (!rec || !rec.grade || !(rec.grade in GRADE_ORDER)) return false;
    let lo = f.minGrade && f.minGrade !== 'all' ? GRADE_ORDER[f.minGrade] : 0;
    let hi = f.maxGrade && f.maxGrade !== 'all' ? GRADE_ORDER[f.maxGrade] : GRADE_ORDER.SSS;
    if (lo > hi) [lo, hi] = [hi, lo];
    const g = GRADE_ORDER[rec.grade];
    if (g < lo || g > hi) return false;
  } else if (f.gradeFilter && f.gradeFilter !== 'all') {
    if (f.gradeFilter === 'UNDER_SSS') {
      if (rec && rec.grade === 'SSS') return false;
    } else if (f.gradeFilter === 'A_BELOW') {
      if (!rec || (GRADE_ORDER[rec.grade] ?? 0) > GRADE_ORDER.A) return false;
    } else {
      if (!rec || rec.grade !== f.gradeFilter) return false;
    }
  }

  // 3) 램프 토글 (lampSet: AP+ / AP / FC / 그 외) + 레거시 lampFilter 호환
  const lSet = Array.isArray(f.lampSet) ? f.lampSet : [];
  if (lSet.length > 0 && lSet.length < 4) {
    if (!lSet.includes(getRecordLampBucket(rec))) return false;
  } else if (f.lampFilter && f.lampFilter !== 'all') {
    const hasApPlus = Boolean(rec?.apPlus);
    const hasAp = Boolean(rec?.ap || hasApPlus);
    const hasFc = Boolean(rec?.fc || hasAp);
    if (f.lampFilter === 'fc' && !hasFc) return false;
    if (f.lampFilter === 'ap' && !hasAp) return false;
    if (f.lampFilter === 'apPlus' && !hasApPlus) return false;
    if (f.lampFilter === 'no_fc' && hasFc) return false;
    if (f.lampFilter === 'no_ap' && hasAp) return false;
  }

  return true;
}

export function filterAndSortSongs(songs, userFilters = {}, profileRecords = {}, chartMetaMap = null) {
  const f = { ...DEFAULT_LIST_FILTERS, ...userFilters };
  const q = (f.query || '').trim().toLowerCase();
  const { minLevel, maxLevel } = normalizeLevelRange(f.minLevel, f.maxLevel);
  const hasLevelRange = minLevel > LEVEL_BOUNDS.min || maxLevel < LEVEL_BOUNDS.max;

  const pSet = Array.isArray(f.playStatusSet) ? f.playStatusSet : [];
  const lSet = Array.isArray(f.lampSet) ? f.lampSet : [];
  const hasPlayStatusFilter =
    (pSet.length > 0 && pSet.length < 3) || (f.playStatus && f.playStatus !== 'all');
  const hasGradeFilter =
    (f.minGrade && f.minGrade !== 'all') ||
    (f.maxGrade && f.maxGrade !== 'all') ||
    (f.gradeFilter && f.gradeFilter !== 'all');
  const hasLampFilter =
    (lSet.length > 0 && lSet.length < 4) || (f.lampFilter && f.lampFilter !== 'all');
  const hasRecordFilter = hasPlayStatusFilter || hasGradeFilter || hasLampFilter;
  const pTagSet = Array.isArray(f.patternTagSet) ? f.patternTagSet : [];
  const hasPatternFilter = pTagSet.length > 0;
  let patternGroups = null;
  if (hasPatternFilter) {
    const grouped = new Map();
    for (const tag of pTagSet) {
      const gKey =
        tag === 'key4' || tag === 'key5' || tag === 'key6'
          ? '__key__'
          : tag === 'chord2' || tag === 'chord3' || tag === 'chord4' || tag === 'chord5p'
          ? '__chord__'
          : tag === 'jack' || tag === 'laser'
          ? '__jack__'
          : tag === 'stairs' || tag === 'fastStairs'
          ? '__stairs__'
          : tag;
      if (!grouped.has(gKey)) grouped.set(gKey, []);
      grouped.get(gKey).push(tag);
    }
    patternGroups = [...grouped.values()];
  }

  const filtered = (songs || []).filter((song) => {
    if (q) {
      const hay = `${song.musicId || ''} ${song.title || ''} ${song.pronounce || ''} ${song.artist || ''} ${song.composer || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (f.difficulty !== 'all') {
      const diffId = Number(f.difficulty);
      if (!(song.difficulties || []).some((d) => d.id === diffId)) return false;
    }

    if (f.coverType !== 'all') {
      if ((song.coverType || 'Original') !== f.coverType) return false;
    }

    if (f.lengthFilter === 'short' && song.isLongVersion) return false;
    if (f.lengthFilter === 'long' && !song.isLongVersion) return false;

    if (f.troupe !== 'all') {
      const tid = song.troupe?.id || 'other';
      if (tid !== f.troupe) return false;
    }

    let candidateDiffs = song.difficulties || [];
    if (f.difficulty !== 'all') {
      const diffId = Number(f.difficulty);
      candidateDiffs = candidateDiffs.filter((d) => d.id === diffId);
    }
    if (hasLevelRange) {
      candidateDiffs = candidateDiffs.filter((d) => {
        const lv = getInternalLevel(d);
        return lv >= minLevel && lv <= maxLevel;
      });
      if (candidateDiffs.length === 0) return false;
    }

    if (hasRecordFilter) {
      const recordsMap = profileRecords || {};
      if (f.difficulty !== 'all') {
        const d = candidateDiffs[0];
        const rec = d ? recordsMap[`${song.id}:${d.id}`] || null : null;
        if (!matchesRecordFilters(rec, f)) return false;
      } else {
        // 난이도 '전체'일 때 미플레이/그외/미달성 포함 조건이면 대표 난이도 기준, 긍정 조건이면 후보 난이도 중 하나라도 충족
        const includesNegative =
          pSet.includes('unplayed') ||
          lSet.includes('other') ||
          f.playStatus === 'unplayed' ||
          f.gradeFilter === 'UNDER_SSS' ||
          f.lampFilter === 'no_fc' ||
          f.lampFilter === 'no_ap';

        if (includesNegative && !hasGradeFilter) {
          const target = getTargetDifficulty(song, 'all', minLevel, maxLevel);
          const rec = target ? recordsMap[`${song.id}:${target.id}`] || null : null;
          if (!matchesRecordFilters(rec, f)) return false;
        } else {
          const matchedAny = candidateDiffs.some((d) => {
            const rec = recordsMap[`${song.id}:${d.id}`] || null;
            return matchesRecordFilters(rec, f);
          });
          if (!matchedAny) return false;
        }
      }
    }

    if (hasPatternFilter) {
      let patDiffs = candidateDiffs;
      if (f.difficulty === 'all' && f.activeDifficultyId) {
        const activeMatched = candidateDiffs.filter((d) => d.id === Number(f.activeDifficultyId));
        if (activeMatched.length > 0) patDiffs = activeMatched;
      }
      const matchedPattern = patDiffs.some((d) => {
        const key = `${song.id}:${d.id}`;
        const meta = chartMetaMap instanceof Map ? chartMetaMap.get(key) : chartMetaMap?.[key];
        const ids = meta?.patternIds;
        return Array.isArray(ids) && patternGroups.every((grp) => grp.some((tag) => ids.includes(tag)));
      });
      if (!matchedPattern) return false;
    }

    return true;
  });

  const sortDiffFilter =
    f.difficulty !== 'all'
      ? f.difficulty
      : f.activeDifficultyId
      ? String(f.activeDifficultyId)
      : 'all';

  const recordsMap = profileRecords || {};
  const getSortDifficulty = (song) => {
    if (f.selectedSongId && song.id === f.selectedSongId && f.selectedDiffId != null) {
      const matched = (song.difficulties || []).find((d) => d.id === Number(f.selectedDiffId));
      if (matched) return matched;
    }
    return getTargetDifficulty(song, sortDiffFilter, minLevel, maxLevel);
  };
  const getRecForSort = (song, preferOlivier = false) => {
    if (preferOlivier) {
      const ol = (song.difficulties || []).find((d) => d.id === 5);
      return ol ? recordsMap[`${song.id}:${ol.id}`] || null : null;
    }
    const target = getSortDifficulty(song);
    return target ? recordsMap[`${song.id}:${target.id}`] || null : null;
  };

  // 정렬 키 + 오름차순/내림차순(sortOrder) 정규화 (레거시 _asc/_desc 키 호환)
  let sortKey = String(f.sortBy || 'id');
  let dir = f.sortOrder === 'desc' ? -1 : 1;
  if (sortKey.endsWith('_desc')) {
    sortKey = sortKey.slice(0, -5);
    if (!userFilters || userFilters.sortOrder === undefined) dir = -1;
  } else if (sortKey.endsWith('_asc')) {
    sortKey = sortKey.slice(0, -4);
    if (!userFilters || userFilters.sortOrder === undefined) dir = 1;
  } else if (sortKey === 'recent' && (!userFilters || userFilters.sortOrder === undefined)) {
    dir = -1;
  }

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    let cmp = 0;
    if (sortKey === 'title') {
      cmp = String(a.title || '').localeCompare(String(b.title || ''), 'ja');
    } else if (sortKey === 'level') {
      const lvA = getInternalLevel(getSortDifficulty(a));
      const lvB = getInternalLevel(getSortDifficulty(b));
      cmp = lvA - lvB;
    } else if (sortKey === 'recent') {
      const rA = String(a.releasedAt || '');
      const rB = String(b.releasedAt || '');
      cmp = rA.localeCompare(rB);
    } else if (sortKey === 'accuracy') {
      const accA = getRecForSort(a)?.bestAccuracy ?? -1;
      const accB = getRecForSort(b)?.bestAccuracy ?? -1;
      cmp = accA - accB;
    } else if (sortKey === 'rate') {
      const rA = getRecForSort(a)?.bestRate ?? -1;
      const rB = getRecForSort(b)?.bestRate ?? -1;
      cmp = rA - rB;
    } else if (sortKey === 'seishou' || sortKey === 'seishou_pct') {
      const sA = computeSeishouRatioForSort(getRecForSort(a, true));
      const sB = computeSeishouRatioForSort(getRecForSort(b, true));
      cmp = sortKey === 'seishou' ? sA.earned - sB.earned : sA.pct - sB.pct;
    } else if (sortKey === 'troupe') {
      const tA = a.troupe?.order ?? 99;
      const tB = b.troupe?.order ?? 99;
      cmp = tA - tB;
    } else {
      cmp = (a.musicId || 0) - (b.musicId || 0);
    }

    if (cmp !== 0) return cmp * dir;
    return (a.musicId || 0) - (b.musicId || 0);
  });

  return sorted;
}

export function groupSongsIntoFolders(
  songs,
  folderBy = 'level',
  difficultyFilter = 'all',
  minLevel = LEVEL_BOUNDS.min,
  maxLevel = LEVEL_BOUNDS.max,
  bookmarkFolders = [],
  sortOrder = 'asc',
  splitMultiDiffInLevel = false
) {
  if (folderBy === 'bookmark') {
    const byId = new Map((songs || []).map((s) => [s.id, s]));
    return (bookmarkFolders || []).map((bm, idx) => ({
      key: `bm:${bm.id}`,
      bookmarkId: bm.id,
      title: bm.name,
      color: '#fbbf24',
      sortKey: idx,
      songs: (bm.songIds || []).map((id) => byId.get(id)).filter(Boolean),
    }));
  }

  const mode = folderBy === 'troupe' || folderBy === 'coverType' ? folderBy : 'level';
  const map = new Map();
  const range = mode === 'level' && splitMultiDiffInLevel ? normalizeLevelRange(minLevel, maxLevel) : null;

  const add = (key, title, color, sortKey, song) => {
    let folder = map.get(key);
    if (!folder) {
      folder = { key, title, color, sortKey, songs: [] };
      map.set(key, folder);
    }
    folder.songs.push(song);
  };

  for (const song of songs || []) {
    if (mode === 'troupe') {
      const t = song.troupe || TROUPE_META.other;
      add(`troupe:${t.id}`, t.name, t.color, t.order ?? 99, song);
    } else if (mode === 'coverType') {
      const ct = song.coverType || 'Other';
      if (ct === 'Original') add('cover:Original', '오리지널 곡 (Original)', '#f472b6', 1, song);
      else if (ct === 'Cover') add('cover:Cover', '커버 곡 (Cover)', '#38bdf8', 2, song);
      else add('cover:Other', '기타 · 커스텀', '#94a3b8', 3, song);
    } else if (splitMultiDiffInLevel) {
      const isRangeFiltered =
        range.minLevel > LEVEL_BOUNDS.min || range.maxLevel < LEVEL_BOUNDS.max;
      const matchedDiffs = (song.difficulties || []).filter((d) => {
        if (difficultyFilter !== 'all' && d.id !== Number(difficultyFilter)) return false;
        if (!isRangeFiltered) return true;
        const lv = getInternalLevel(d);
        return lv >= range.minLevel && lv <= range.maxLevel;
      });
      if (matchedDiffs.length === 0) {
        add('lv:none', '레벨 미지정', '#94a3b8', 9999, song);
        continue;
      }
      for (const d of matchedDiffs) {
        const lv = getInternalLevel(d);
        const isOlivier = d.id === 5 || lv >= LEVEL_BOUNDS.olivierMin;
        const displayLv = formatLevelDisplay(lv);
        const label = isOlivier ? `OLIVIER ${displayLv}` : `${d.name} Lv.${displayLv}`;
        add(`lv:${lv}:${d.id}`, label, isOlivier ? '#374151' : (d.color || '#a855f7'), lv * 10 + d.id, {
          ...song,
          _folderDiff: d,
          _origSong: song,
        });
      }
    } else {
      const target = getTargetDifficulty(song, difficultyFilter, minLevel, maxLevel);
      if (!target) {
        add('lv:none', '레벨 미지정', '#94a3b8', 999, song);
        continue;
      }
      const lv = getInternalLevel(target);
      const isOlivier = target.id === 5 || lv >= LEVEL_BOUNDS.olivierMin;
      const displayLv = formatLevelDisplay(lv);
      const label = isOlivier ? `OLIVIER ${displayLv}` : `${target.name} Lv.${displayLv}`;
      add(`lv:${lv}`, label, isOlivier ? '#374151' : (target.color || '#a855f7'), lv || 999, song);
    }
  }

  const dir = sortOrder === 'desc' ? -1 : 1;
  return Array.from(map.values()).sort((a, b) => {
    if (mode === 'level') {
      if (a.key === 'lv:none') return 1;
      if (b.key === 'lv:none') return -1;
      return (a.sortKey - b.sortKey) * dir;
    }
    if (mode === 'troupe') {
      return (a.sortKey - b.sortKey) * dir;
    }
    return a.sortKey - b.sortKey;
  });
}
