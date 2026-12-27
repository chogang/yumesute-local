/**
 * IndexedDB 영속 저장소 & 4계층 악곡/채보 오프셋 관리 모듈
 * - chart_stats: 채보 파싱 통계 (키 단위 비동기 put)
 * - chart_offsets: 악곡/채보별 오프셋 (인메모리 Map 동기 O(1) 조회 + IDB/localStorage 폴백)
 * - catalog_cache: 카탈로그 스냅샷
 * - asset_cache: 압축 음원 ArrayBuffer 및 채보/설정 텍스트 (LRU 80MB 상한)
 */

export const IDB_NAME = 'yumesute_sirius_db';
export const IDB_VERSION = 1;
export const CHART_OFFSETS_FALLBACK_KEY = 'yumesute_chart_offsets_fallback_v1';
export const ASSET_CACHE_DEFAULT_MAX_BYTES = 80 * 1024 * 1024;
const LAST_ACCESS_THROTTLE_MS = 10 * 60 * 1000;

let dbPromise = null;
let idbDisabled = false;
let persistRequested = false;

export const chartOffsetsMap = new Map();

export function isIdbDisabled() {
  return idbDisabled;
}

export function _resetIdbStateForTest() {
  dbPromise = null;
  idbDisabled = false;
  persistRequested = false;
  chartOffsetsMap.clear();
}

function isFatalIdbError(err) {
  const name = err?.name || '';
  return (
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'NotSupportedError'
  );
}

export function requestStoragePersistenceOnce() {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore
  }
}

export function openDB() {
  if (idbDisabled || typeof indexedDB === 'undefined') {
    if (typeof indexedDB === 'undefined') idbDisabled = true;
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('chart_stats')) {
          const s = db.createObjectStore('chart_stats', { keyPath: 'key' });
          s.createIndex('by_updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('chart_offsets')) {
          const s = db.createObjectStore('chart_offsets', { keyPath: 'key' });
          s.createIndex('by_songId', 'songId', { unique: false });
        }
        if (!db.objectStoreNames.contains('catalog_cache')) {
          db.createObjectStore('catalog_cache', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('asset_cache')) {
          const s = db.createObjectStore('asset_cache', { keyPath: 'key' });
          s.createIndex('by_lastAccess', 'lastAccess', { unique: false });
          s.createIndex('by_kind', 'kind', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (isFatalIdbError(req.error) || !req.error) {
          idbDisabled = true;
        }
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch (err) {
      if (isFatalIdbError(err)) idbDisabled = true;
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function idbReq(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function waitTx(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

// ==================== chart_stats ====================

export async function loadAllChartStatsFromIdb() {
  const db = await openDB();
  if (!db) return [];
  try {
    const tx = db.transaction('chart_stats', 'readonly');
    const res = await idbReq(tx.objectStore('chart_stats').getAll());
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

export async function putChartStatToIdb(entry) {
  if (!entry?.key) return false;
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction('chart_stats', 'readwrite');
    tx.objectStore('chart_stats').put({
      ...entry,
      updatedAt: entry.updatedAt || Date.now(),
    });
    await waitTx(tx);
    return true;
  } catch {
    return false;
  }
}

export async function putChartStatsBatchToIdb(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return false;
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction('chart_stats', 'readwrite');
    const store = tx.objectStore('chart_stats');
    const now = Date.now();
    for (const entry of entries) {
      if (!entry?.key) continue;
      store.put({ ...entry, updatedAt: entry.updatedAt || now });
    }
    await waitTx(tx);
    return true;
  } catch {
    return false;
  }
}

export async function migrateChartStatsFromLocalStorage(lsKey = 'yumesute_chart_stats_v3') {
  if (typeof localStorage === 'undefined') {
    return { migrated: 0, removedLegacy: false };
  }
  let raw = null;
  try {
    raw = localStorage.getItem(lsKey);
  } catch {
    return { migrated: 0, removedLegacy: false };
  }
  if (!raw) return { migrated: 0, removedLegacy: false };

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { migrated: 0, removedLegacy: false };
  }
  if (parsed?.v !== 3 || !parsed.entries || typeof parsed.entries !== 'object') {
    return { migrated: 0, removedLegacy: false };
  }

  const validEntries = [];
  const now = Date.now();
  for (const [k, v] of Object.entries(parsed.entries)) {
    if (v && Number.isFinite(v.judgedCount) && v.judgedCount > 0) {
      validEntries.push({ key: k, ...v, updatedAt: v.updatedAt || now });
    }
  }

  const db = await openDB();
  if (!db) {
    return { migrated: 0, removedLegacy: false };
  }

  try {
    const tx = db.transaction('chart_stats', 'readwrite');
    const store = tx.objectStore('chart_stats');
    for (const item of validEntries) {
      store.put(item);
    }
    await waitTx(tx);
    try {
      localStorage.removeItem(lsKey);
    } catch {
      // ignore remove error
    }
    return { migrated: validEntries.length, removedLegacy: true };
  } catch {
    return { migrated: 0, removedLegacy: false };
  }
}

// ==================== catalog_cache ====================

export async function getCatalogCacheFromIdb(id = 'sirius_main', expectedSchemaVersion = null) {
  const db = await openDB();
  if (!db) return null;
  try {
    const tx = db.transaction('catalog_cache', 'readonly');
    const rec = await idbReq(tx.objectStore('catalog_cache').get(id));
    if (!rec) return null;
    if (expectedSchemaVersion !== null && rec.schemaVersion !== expectedSchemaVersion) {
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export async function putCatalogCacheToIdb(record) {
  if (!record?.id) return false;
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction('catalog_cache', 'readwrite');
    tx.objectStore('catalog_cache').put(record);
    await waitTx(tx);
    return true;
  } catch {
    return false;
  }
}

export async function clearCatalogCacheInIdb() {
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction('catalog_cache', 'readwrite');
    tx.objectStore('catalog_cache').clear();
    await waitTx(tx);
    return true;
  } catch {
    return false;
  }
}

// ==================== asset_cache ====================

export async function computeAssetBudgetBytes() {
  let budget = ASSET_CACHE_DEFAULT_MAX_BYTES;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (est && Number(est.quota) > 0) {
        const avail = Math.max(0, Number(est.quota) - (Number(est.usage) || 0));
        budget = Math.max(
          8 * 1024 * 1024,
          Math.min(ASSET_CACHE_DEFAULT_MAX_BYTES, Math.floor(avail * 0.15))
        );
      }
    }
  } catch {
    // ignore estimate errors
  }
  return budget;
}

export async function getAssetFromIdb(key) {
  if (!key) return null;
  const db = await openDB();
  if (!db) return null;
  try {
    const tx = db.transaction('asset_cache', 'readonly');
    const rec = await idbReq(tx.objectStore('asset_cache').get(key));
    if (!rec) return null;
    const now = Date.now();
    if (now - (rec.lastAccess || 0) >= LAST_ACCESS_THROTTLE_MS) {
      try {
        const wtx = db.transaction('asset_cache', 'readwrite');
        wtx.objectStore('asset_cache').put({ ...rec, lastAccess: now });
      } catch {
        // ignore background touch failure
      }
    }
    return rec;
  } catch {
    return null;
  }
}

export async function enforceAssetBudget(pinnedKeys = [], maxBytesOverride = null) {
  const db = await openDB();
  if (!db) return { evictedCount: 0, totalBytes: 0 };
  const budget =
    Number.isFinite(maxBytesOverride) && maxBytesOverride > 0
      ? maxBytesOverride
      : await computeAssetBudgetBytes();
  const pinnedSet = new Set(pinnedKeys.filter(Boolean));
  try {
    const rtx = db.transaction('asset_cache', 'readonly');
    const all = await idbReq(rtx.objectStore('asset_cache').getAll());
    let total = 0;
    for (const item of all || []) {
      total += Number(item?.byteLength) || 0;
    }
    if (total <= budget) {
      return { evictedCount: 0, totalBytes: total };
    }

    const target = Math.floor(budget * 0.8);
    let evictedCount = 0;
    const wtx = db.transaction('asset_cache', 'readwrite');
    const idx = wtx.objectStore('asset_cache').index('by_lastAccess');
    await new Promise((resolve, reject) => {
      const cursorReq = idx.openCursor(null, 'next');
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || total <= target) {
          resolve();
          return;
        }
        const val = cursor.value;
        if (!pinnedSet.has(val.key)) {
          total -= Number(val.byteLength) || 0;
          evictedCount += 1;
          cursor.delete();
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    });
    await waitTx(wtx);
    return { evictedCount, totalBytes: Math.max(0, total) };
  } catch {
    return { evictedCount: 0, totalBytes: 0 };
  }
}

export async function putAssetToIdb(
  { key, kind, data, byteLength },
  pinnedKeys = [],
  maxBytesOverride = null
) {
  if (!key || data === undefined || data === null) return false;
  const db = await openDB();
  if (!db) return false;
  const now = Date.now();
  const entry = {
    key,
    kind: kind || 'chart',
    byteLength: Number(byteLength) || 0,
    data,
    lastAccess: now,
    savedAt: now,
  };
  const pins = [key, ...pinnedKeys];
  try {
    const tx = db.transaction('asset_cache', 'readwrite');
    tx.objectStore('asset_cache').put(entry);
    await waitTx(tx);
    await enforceAssetBudget(pins, maxBytesOverride);
    return true;
  } catch (err) {
    if (err?.name === 'QuotaExceededError') {
      try {
        await enforceAssetBudget(pins, maxBytesOverride);
        const tx2 = db.transaction('asset_cache', 'readwrite');
        tx2.objectStore('asset_cache').put(entry);
        await waitTx(tx2);
        return true;
      } catch {
        idbDisabled = true;
      }
    }
    return false;
  }
}

export async function getAssetCacheStats() {
  const maxBytes = await computeAssetBudgetBytes();
  const db = await openDB();
  if (!db) {
    return {
      totalBytes: 0,
      maxBytes,
      audioCount: 0,
      chartCount: 0,
      configCount: 0,
      entryCount: 0,
      idbDisabled: true,
    };
  }
  try {
    const tx = db.transaction('asset_cache', 'readonly');
    const all = await idbReq(tx.objectStore('asset_cache').getAll());
    let totalBytes = 0;
    let audioCount = 0;
    let chartCount = 0;
    let configCount = 0;
    for (const item of all || []) {
      totalBytes += Number(item?.byteLength) || 0;
      if (item?.kind === 'audio') audioCount += 1;
      else if (item?.kind === 'config') configCount += 1;
      else chartCount += 1;
    }
    return {
      totalBytes,
      maxBytes,
      audioCount,
      chartCount,
      configCount,
      entryCount: (all || []).length,
      idbDisabled: false,
    };
  } catch {
    return {
      totalBytes: 0,
      maxBytes,
      audioCount: 0,
      chartCount: 0,
      configCount: 0,
      entryCount: 0,
      idbDisabled: true,
    };
  }
}

export async function clearAssetAndCatalogCacheInIdb() {
  const db = await openDB();
  if (!db) return false;
  try {
    const tx = db.transaction(['asset_cache', 'catalog_cache'], 'readwrite');
    tx.objectStore('asset_cache').clear();
    tx.objectStore('catalog_cache').clear();
    await waitTx(tx);
    return true;
  } catch {
    return false;
  }
}

// ==================== chart_offsets (O2) ====================

export function makeSongOffsetKey(songId) {
  return `song:${songId}`;
}

export function makeChartOffsetKey(songId, diffId) {
  return `chart:${songId}:${diffId}`;
}

export function clampChartOffsetMs(ms) {
  return Math.max(-300, Math.min(300, Math.round(Number(ms) || 0)));
}

function parseOffsetKeyMeta(key) {
  if (typeof key !== 'string') return null;
  if (key.startsWith('song:')) {
    const songId = key.slice(5);
    return songId ? { songId, diffId: null } : null;
  }
  if (key.startsWith('chart:')) {
    const rest = key.slice(6);
    const sep = rest.lastIndexOf(':');
    if (sep <= 0) return null;
    const songId = rest.slice(0, sep);
    const diffId = Number(rest.slice(sep + 1));
    if (!songId || !Number.isFinite(diffId)) return null;
    return { songId, diffId };
  }
  return null;
}

function saveChartOffsetsFallbackSync() {
  if (typeof localStorage === 'undefined') return;
  try {
    if (chartOffsetsMap.size === 0) {
      localStorage.removeItem(CHART_OFFSETS_FALLBACK_KEY);
      return;
    }
    const obj = {};
    for (const [k, v] of chartOffsetsMap.entries()) {
      obj[k] = v.offsetMs;
    }
    localStorage.setItem(CHART_OFFSETS_FALLBACK_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage errors
  }
}

export function initChartOffsetsSyncFallback() {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(CHART_OFFSETS_FALLBACK_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [key, val] of Object.entries(parsed)) {
      const meta = parseOffsetKeyMeta(key);
      if (!meta || !Number.isFinite(Number(val))) continue;
      chartOffsetsMap.set(key, {
        key,
        songId: meta.songId,
        diffId: meta.diffId,
        offsetMs: clampChartOffsetMs(val),
        updatedAt: now,
      });
    }
  } catch {
    // ignore
  }
}

export async function hydrateChartOffsetsFromIdb() {
  const db = await openDB();
  if (!db) {
    initChartOffsetsSyncFallback();
    return Array.from(chartOffsetsMap.values());
  }
  try {
    const tx = db.transaction('chart_offsets', 'readonly');
    const rows = await idbReq(tx.objectStore('chart_offsets').getAll());
    if (Array.isArray(rows) && rows.length > 0) {
      for (const row of rows) {
        if (!row?.key) continue;
        chartOffsetsMap.set(row.key, {
          key: row.key,
          songId: String(row.songId),
          diffId: row.diffId === null || row.diffId === undefined ? null : Number(row.diffId),
          offsetMs: clampChartOffsetMs(row.offsetMs),
          updatedAt: Number(row.updatedAt) || Date.now(),
        });
      }
    } else if (chartOffsetsMap.size > 0) {
      const wtx = db.transaction('chart_offsets', 'readwrite');
      const store = wtx.objectStore('chart_offsets');
      for (const entry of chartOffsetsMap.values()) {
        store.put(entry);
      }
      await waitTx(wtx);
    }
    return Array.from(chartOffsetsMap.values());
  } catch {
    initChartOffsetsSyncFallback();
    return Array.from(chartOffsetsMap.values());
  }
}

export function resolveChartOffset(songId, diffId) {
  const sKey = songId !== null && songId !== undefined && songId !== '' ? makeSongOffsetKey(songId) : null;
  const cKey =
    sKey && diffId !== null && diffId !== undefined ? makeChartOffsetKey(songId, diffId) : null;
  const sEntry = sKey ? chartOffsetsMap.get(sKey) : null;
  const cEntry = cKey ? chartOffsetsMap.get(cKey) : null;
  const songOffsetMs = sEntry ? sEntry.offsetMs : 0;
  const chartOffsetMs = cEntry ? cEntry.offsetMs : 0;
  const offsetMs = songOffsetMs + chartOffsetMs;
  const scope =
    songOffsetMs !== 0 && chartOffsetMs !== 0
      ? 'both'
      : chartOffsetMs !== 0
        ? 'chart'
        : songOffsetMs !== 0
          ? 'song'
          : 'none';
  return {
    offsetMs,
    songOffsetMs,
    chartOffsetMs,
    scope,
    key: cEntry?.key || sEntry?.key || null,
  };
}

export function getEffectiveChartOffsetMs(songId, diffId) {
  return resolveChartOffset(songId, diffId).offsetMs;
}

export function getEffectiveAudioOffsetSec(options, songId, diffId) {
  const globalMs = Number(options?.AudioOffsetMs) || 0;
  const localMs = getEffectiveChartOffsetMs(songId, diffId);
  return (globalMs + localMs) / 1000;
}

export function getChartOffsetDetail(songId, diffId) {
  const hasSong = songId !== null && songId !== undefined && songId !== '';
  const hasDiff = hasSong && diffId !== null && diffId !== undefined;
  const sEntry = hasSong ? chartOffsetsMap.get(makeSongOffsetKey(songId)) : null;
  const cEntry = hasDiff ? chartOffsetsMap.get(makeChartOffsetKey(songId, diffId)) : null;
  const resolved = resolveChartOffset(songId, diffId);
  return {
    songOffsetMs: sEntry ? sEntry.offsetMs : 0,
    hasSongOffset: Boolean(sEntry),
    chartOffsetMs: cEntry ? cEntry.offsetMs : 0,
    hasChartOffset: Boolean(cEntry),
    effectiveOffsetMs: resolved.offsetMs,
    effectiveScope: resolved.scope,
  };
}

export function clearChartScopeOffset(songId, diffId) {
  if (songId !== null && songId !== undefined && diffId !== null && diffId !== undefined) {
    const key = makeChartOffsetKey(songId, diffId);
    if (chartOffsetsMap.delete(key)) {
      persistOffsetOpsToIdb([], [key]);
    }
  }
  return resolveChartOffset(songId, diffId);
}

export function switchOffsetScope({ songId, diffId = null, targetScope = 'song', offsetMs = 0 }) {
  if (songId === null || songId === undefined || songId === '') {
    return getChartOffsetDetail(songId, diffId);
  }
  setChartOffset({
    songId,
    diffId,
    scope: targetScope === 'chart' ? 'chart' : 'song',
    offsetMs,
  });
  return getChartOffsetDetail(songId, diffId);
}

function persistOffsetOpsToIdb(puts = [], deletes = []) {
  saveChartOffsetsFallbackSync();
  if (idbDisabled || typeof indexedDB === 'undefined') return;
  openDB()
    .then((db) => {
      if (!db) return;
      try {
        const tx = db.transaction('chart_offsets', 'readwrite');
        const store = tx.objectStore('chart_offsets');
        for (const k of deletes) store.delete(k);
        for (const entry of puts) store.put(entry);
      } catch {
        // ignore
      }
    })
    .catch(() => {});
}

export function setChartOffset({ songId, diffId = null, scope = 'song', offsetMs }) {
  if (songId === null || songId === undefined || songId === '') {
    return { offsetMs: 0, scope: 'none', key: null };
  }
  const sId = String(songId);
  const val = clampChartOffsetMs(offsetMs);
  const puts = [];
  const deletes = [];

  if (scope === 'chart' && diffId !== null && diffId !== undefined) {
    const dId = Number(diffId);
    const key = makeChartOffsetKey(sId, dId);
    if (val === 0) {
      chartOffsetsMap.delete(key);
      deletes.push(key);
    } else {
      const entry = {
        key,
        songId: sId,
        diffId: dId,
        offsetMs: val,
        updatedAt: Date.now(),
      };
      chartOffsetsMap.set(key, entry);
      puts.push(entry);
      requestStoragePersistenceOnce();
    }
  } else {
    const key = makeSongOffsetKey(sId);
    if (val === 0) {
      chartOffsetsMap.delete(key);
      deletes.push(key);
    } else {
      const entry = {
        key,
        songId: sId,
        diffId: null,
        offsetMs: val,
        updatedAt: Date.now(),
      };
      chartOffsetsMap.set(key, entry);
      puts.push(entry);
      requestStoragePersistenceOnce();
    }
  }

  persistOffsetOpsToIdb(puts, deletes);
  return resolveChartOffset(sId, diffId);
}

export function clearAllChartOffsets() {
  chartOffsetsMap.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(CHART_OFFSETS_FALLBACK_KEY);
    }
  } catch {
    // ignore
  }
  if (!idbDisabled && typeof indexedDB !== 'undefined') {
    openDB()
      .then((db) => {
        if (!db) return;
        try {
          const tx = db.transaction('chart_offsets', 'readwrite');
          tx.objectStore('chart_offsets').clear();
        } catch {
          // ignore
        }
      })
      .catch(() => {});
  }
}

export function getSavedChartOffsetCount() {
  return chartOffsetsMap.size;
}

export function exportChartOffsetsRecord() {
  const out = {};
  for (const [k, v] of chartOffsetsMap.entries()) {
    out[k] = v.offsetMs;
  }
  return out;
}

export function importChartOffsetsRecord(record, mode = 'merge') {
  if (mode === 'replace') {
    clearAllChartOffsets();
  }
  if (!record || typeof record !== 'object') return 0;
  let count = 0;
  const puts = [];
  const now = Date.now();
  for (const [key, rawVal] of Object.entries(record)) {
    const meta = parseOffsetKeyMeta(key);
    const num = Number(rawVal);
    if (!meta || !Number.isFinite(num)) continue;
    const entry = {
      key,
      songId: meta.songId,
      diffId: meta.diffId,
      offsetMs: clampChartOffsetMs(num),
      updatedAt: now,
    };
    chartOffsetsMap.set(key, entry);
    puts.push(entry);
    count += 1;
  }
  if (puts.length > 0) {
    persistOffsetOpsToIdb(puts, []);
  }
  return count;
}
