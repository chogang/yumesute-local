/**
 * 동일 난이도 · 레벨 전곡 통계 집계 및 로컬 캐시 (IndexedDB + localStorage 폴백)
 */
import {
  isIdbDisabled,
  loadAllChartStatsFromIdb,
  migrateChartStatsFromLocalStorage,
  putChartStatToIdb,
  putChartStatsBatchToIdb,
} from './storage-db.js';

export const LEVEL_STATS_CACHE_KEY = 'yumesute_chart_stats_v3';
export const PRECOMPUTED_CHART_STATS_URL = './assets/chart-stats.json';

export function resolvePrecomputedChartStatsUrl() {
  return PRECOMPUTED_CHART_STATS_URL;
}

let precomputedStatsPromise = null;

export async function loadPrecomputedLevelStats(map, { force = false } = {}) {
  if (!(map instanceof Map) || typeof fetch !== 'function') {
    return { loaded: 0, total: map instanceof Map ? map.size : 0 };
  }
  if (!precomputedStatsPromise || force) {
    precomputedStatsPromise = (async () => {
      const primaryUrl = resolvePrecomputedChartStatsUrl();
      const candidates =
        primaryUrl !== PRECOMPUTED_CHART_STATS_URL
          ? [primaryUrl, PRECOMPUTED_CHART_STATS_URL]
          : [PRECOMPUTED_CHART_STATS_URL];
      for (const url of candidates) {
        try {
          const res = await fetch(url, { cache: 'default' });
          if (!res.ok) continue;
          const parsed = await res.json();
          if (parsed && typeof parsed.entries === 'object' && parsed.entries) {
            return parsed.entries;
          }
        } catch {
          // try fallback
        }
      }
      return null;
    })();
  }
  const entries = await precomputedStatsPromise;
  if (!entries) return { loaded: 0, total: map.size };
  let loaded = 0;
  for (const [k, raw] of Object.entries(entries)) {
    const item = normalizeLevelStatEntry(raw);
    if (!item) continue;
    if (!map.has(k)) {
      map.set(k, item);
      loaded += 1;
    }
  }
  return { loaded, total: map.size };
}

export function normalizeLevelStatEntry(v) {
  if (!v || !Number.isFinite(v.judgedCount) || v.judgedCount <= 0) return null;
  const item = {
    judgedCount: Math.round(v.judgedCount),
    avgNps: Number(v.avgNps) || 0,
    peakNps: Number(v.peakNps) || 0,
    durationSec: Number(v.durationSec) || 0,
    cTap: Math.round(v.cTap || 0),
    cCrit: Math.round(v.cCrit || 0),
    cHold: Math.round(v.cHold || 0),
    cFlick: Math.round(v.cFlick || 0),
  };
  if (Array.isArray(v.patternIds)) {
    item.patternIds = v.patternIds;
  }
  return item;
}

export function loadLevelStatsCache() {
  const map = new Map();
  if (typeof localStorage === 'undefined') return map;
  try {
    const raw = localStorage.getItem(LEVEL_STATS_CACHE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    if (parsed?.v !== 3 || !parsed.entries || typeof parsed.entries !== 'object') {
      return map;
    }
    for (const [k, v] of Object.entries(parsed.entries)) {
      if (v && Number.isFinite(v.judgedCount) && v.judgedCount > 0) {
        map.set(k, v);
      }
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

export function saveLevelStatEntry(key, v) {
  if (!key) return;
  const item = normalizeLevelStatEntry(v);
  if (!item) return;
  if (typeof indexedDB !== 'undefined' && !isIdbDisabled()) {
    putChartStatToIdb({ key, ...item, updatedAt: Date.now() }).catch(() => {});
  }
}

export async function hydrateAndMigrateLevelStatsCache(map) {
  if (!(map instanceof Map)) return { loaded: 0, migrated: 0 };
  const mig = await migrateChartStatsFromLocalStorage(LEVEL_STATS_CACHE_KEY);
  const rows = await loadAllChartStatsFromIdb();
  let loaded = 0;
  for (const row of rows) {
    if (!row?.key) continue;
    const item = normalizeLevelStatEntry(row);
    if (item) {
      map.set(row.key, item);
      loaded += 1;
    }
  }
  return { loaded, migrated: mig.migrated, removedLegacy: mig.removedLegacy };
}

export function saveLevelStatsCache(map) {
  if (!(map instanceof Map)) return;
  if (typeof indexedDB !== 'undefined' && !isIdbDisabled()) {
    const batch = [];
    const now = Date.now();
    for (const [k, v] of map.entries()) {
      const item = normalizeLevelStatEntry(v);
      if (item) batch.push({ key: k, ...item, updatedAt: now });
    }
    putChartStatsBatchToIdb(batch).catch(() => {});
    return;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    const entries = {};
    for (const [k, v] of map.entries()) {
      const item = normalizeLevelStatEntry(v);
      if (item) entries[k] = item;
    }
    localStorage.setItem(LEVEL_STATS_CACHE_KEY, JSON.stringify({ v: 3, entries }));
  } catch {
    // ignore quota errors
  }
}

function summarizeMetric(validEntries, field, currentEntry) {
  const sorted = [...validEntries].sort((a, b) => Number(a[field]) - Number(b[field]));
  const count = sorted.length;
  if (count === 0) {
    return null;
  }

  let sum = 0;
  for (const e of sorted) sum += Number(e[field]) || 0;
  const mean = sum / count;

  const mid = Math.floor(count / 2);
  const median =
    count % 2 === 1
      ? Number(sorted[mid][field]) || 0
      : ((Number(sorted[mid - 1][field]) || 0) + (Number(sorted[mid][field]) || 0)) * 0.5;

  const minEntry = sorted[0];
  const maxEntry = sorted[count - 1];
  const min = Number(minEntry[field]) || 0;
  const max = Number(maxEntry[field]) || 0;

  const current = currentEntry && Number.isFinite(Number(currentEntry[field]))
    ? Number(currentEntry[field])
    : null;

  let rank = null;
  let topPercent = null;
  let positionRatio = null;
  let deltaPct = null;

  if (current !== null) {
    // 내림차순 순위 (#1 = 해당 지표 최고치)
    const higherCount = validEntries.filter((e) => Number(e[field]) > current + 1e-9).length;
    rank = higherCount + 1;
    topPercent = Math.max(1, Math.round((rank / count) * 100));
    positionRatio = max > min ? Math.max(0, Math.min(1, (current - min) / (max - min))) : 0.5;
    deltaPct = mean > 0 ? ((current - mean) / mean) * 100 : 0;
  }

  return {
    count,
    mean,
    median,
    min,
    max,
    minSong: minEntry.title || '',
    maxSong: maxEntry.title || '',
    current,
    rank,
    topPercent,
    positionRatio,
    deltaPct,
  };
}

function computeCompPct(cTap, cCrit, cHold, cFlick) {
  const total = (cTap || 0) + (cCrit || 0) + (cHold || 0) + (cFlick || 0);
  if (total <= 0) {
    return { tapPct: 0, critPct: 0, holdPct: 0, flickPct: 0 };
  }
  return {
    tapPct: ((cTap || 0) / total) * 100,
    critPct: ((cCrit || 0) / total) * 100,
    holdPct: ((cHold || 0) / total) * 100,
    flickPct: ((cFlick || 0) / total) * 100,
  };
}

export function summarizeLevelStats(entries = [], currentKey = null) {
  const valid = entries.filter(
    (e) => e && Number.isFinite(e.judgedCount) && e.judgedCount > 0
  );
  const currentEntry = currentKey ? valid.find((e) => e.key === currentKey) || null : null;

  const notes = summarizeMetric(valid, 'judgedCount', currentEntry);
  const avgNps = summarizeMetric(valid, 'avgNps', currentEntry);
  const peakNps = summarizeMetric(valid, 'peakNps', currentEntry);
  const duration = summarizeMetric(valid, 'durationSec', currentEntry);

  let sumTap = 0;
  let sumCrit = 0;
  let sumHold = 0;
  let sumFlick = 0;
  for (const e of valid) {
    sumTap += Number(e.cTap) || 0;
    sumCrit += Number(e.cCrit) || 0;
    sumHold += Number(e.cHold) || 0;
    sumFlick += Number(e.cFlick) || 0;
  }

  const levelComp = computeCompPct(sumTap, sumCrit, sumHold, sumFlick);
  const currentComp = currentEntry
    ? computeCompPct(currentEntry.cTap, currentEntry.cCrit, currentEntry.cHold, currentEntry.cFlick)
    : null;

  return {
    count: valid.length,
    notes,
    avgNps,
    peakNps,
    duration,
    levelComp,
    currentComp,
  };
}
