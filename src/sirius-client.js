/**
 * 듀얼 모드 Sirius 카탈로그 로더 (정규 곡 + ヤネウラ 번외 채보 + ヤネウラ 배지)
 * - 모든 마스터/채보/미디어(WebP 사전 변환, MP3)는 로컬 서버 API 또는 동일 출처 정적 경로에서 로드
 * - #901~#904 및 #9999(TUTORIAL)을 ヤネウラ 카테고리로 이동
 * - #901~#904 실채보는 another.json(20101~20112)으로 자동 매핑
 */

import { fetchWithTimeout, supportsLocalBackendApi } from './utils.js';
import { getCatalogCacheFromIdb, putCatalogCacheToIdb } from './storage-db.js';

const RAW_ASSET_BASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_ASSET_BASE_URL) ||
  (typeof globalThis !== 'undefined' && globalThis.__YUMESUTE_ASSET_BASE_URL__) ||
  (typeof process !== 'undefined' && process.env?.VITE_ASSET_BASE_URL) ||
  '.';

export const ASSET_BASE_URL = String(RAW_ASSET_BASE_URL).replace(/\/+$/, '') || '.';

export const CATALOG_REVALIDATE_TTL_MS = 10 * 60 * 1000;
export const COURSE_REVALIDATE_TTL_MS = 10 * 60 * 1000;

export const YANEURA_MUSIC_IDS = new Set([901, 902, 903, 904, 9999]);
export const EXCLUDED_MUSIC_IDS = new Set([10172]);

export function isUnreleasedPlaceholderMusic(m) {
  const midNum = Number(m?.Id);
  if (EXCLUDED_MUSIC_IDS.has(midNum)) return true;
  const releasedAt = String(m?.ReleasedAt || '');
  return releasedAt >= '2090-01-01';
}

const DIFF_META = {
  Normal:  { id: 1, name: 'NORMAL',  color: '#38bdf8' },
  Hard:    { id: 2, name: 'HARD',    color: '#f5b025' },
  Extra:   { id: 3, name: 'EXTRA',   color: '#f43f7e' },
  Stella:  { id: 4, name: 'STELLA',  color: '#a855f7' },
  Olivier: { id: 5, name: 'OLIVIER', color: '#111827' },
};

const DIFF_BY_INDEX = [
  DIFF_META.Normal,
  DIFF_META.Hard,
  DIFF_META.Extra,
  DIFF_META.Stella,
  DIFF_META.Olivier,
];

const YANEURA_BADGE_MAP = {
  お蔵入り: { label: 'お蔵入り', color: '#94a3b8' },
  謎:       { label: '謎',       color: '#c084fc' },
  不具合:   { label: '不具合',   color: '#fb7185' },
  入れ替え: { label: '入れ替え', color: '#38bdf8' },
  狂:       { label: '狂',       color: '#f43f5e' },
  易化:     { label: '易化',     color: '#4ade80' },
  裏:       { label: '裏',       color: '#fde047' },
  番外:     { label: '番外',     color: '#fb923c' },
  TUTORIAL: { label: 'TUTORIAL', color: '#38bdf8' },
};

function extractYaneuraBadge(rawName) {
  const str = String(rawName || '').trim();
  const m = str.match(/^【([^】]+)】\s*(.*)$/);
  if (!m) {
    return { badge: YANEURA_BADGE_MAP.お蔵入り, cleanTitle: str };
  }
  const tag = m[1].trim();
  const rest = m[2].trim();
  const badge = YANEURA_BADGE_MAP[tag] || { label: tag, color: '#c084fc' };
  return { badge, cleanTitle: rest };
}

function toRoman(num) {
  const table = [
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let n = num;
  let out = '';
  for (const [v, sym] of table) {
    while (n >= v) {
      out += sym;
      n -= v;
    }
  }
  return out || String(num);
}

export function normalizeInternalLevel(diffName, level) {
  const num = Number(level);
  if (!Number.isFinite(num)) return 0;
  if (diffName === 'Olivier') {
    if (num > 100) return Math.min(99, Math.max(90, num - 11));
    if (num >= 31 && num <= 40) return Math.min(99, Math.max(90, num + 59));
    if (num >= 1 && num <= 10) return 89 + num;
    return Math.min(99, Math.max(90, num));
  }
  return num;
}

export function formatDifficultyLevel(diffName, level) {
  const num = Number(level);
  if (!Number.isFinite(num)) return String(level ?? '?');
  if (diffName === 'Olivier') {
    const internal = normalizeInternalLevel(diffName, num);
    return toRoman(internal - 89);
  }
  return String(num);
}

export function resolveTroupeFromCharacters(characters = []) {
  const prefixes = [
    ...new Set(
      characters
        .map((c) => Math.floor(Number(c) / 100))
        .filter((p) => p >= 1 && p <= 4)
    ),
  ];
  if (prefixes.length === 1) {
    if (prefixes[0] === 1) return { id: 'sirius', name: 'シリウス', color: '#38bdf8', order: 1 };
    if (prefixes[0] === 2) return { id: 'eden', name: 'Eden', color: '#4ade80', order: 2 };
    if (prefixes[0] === 3) return { id: 'gingaza', name: '銀河座', color: '#f472b6', order: 3 };
    if (prefixes[0] === 4) return { id: 'denki', name: '劇団電姫', color: '#fbbf24', order: 4 };
  }
  return { id: 'special', name: '合同 · 기타', color: '#c084fc', order: 5 };
}

export function buildCatalogFromMasters(
  musicList,
  liveList,
  assetBaseUrl = `${ASSET_BASE_URL}/music`
) {
  const base = assetBaseUrl.replace(/\/+$/, '');
  const liveByMusic = new Map();

  for (const live of liveList || []) {
    const mid = live.MusicMasterId;
    if (!liveByMusic.has(mid)) liveByMusic.set(mid, []);
    const meta = DIFF_META[live.Difficulty];
    if (!meta) continue;
    liveByMusic.get(mid).push({
      id: meta.id,
      liveMasterId: Number(live.Id) || null,
      name: meta.name,
      level: formatDifficultyLevel(live.Difficulty, live.Level),
      rawLevel: normalizeInternalLevel(live.Difficulty, live.Level),
      color: meta.color,
      chartUrl: `${base}/${mid}/${meta.id}.txt`,
    });
  }

  const songs = [];
  for (const m of musicList || []) {
    if (m.Invisible) continue;
    const midNum = Number(m.Id);
    const isYaneura = YANEURA_MUSIC_IDS.has(midNum);
    if (!isYaneura && isUnreleasedPlaceholderMusic(m)) continue;
    const diffs = (liveByMusic.get(m.Id) || []).sort((a, b) => a.id - b.id);
    if (diffs.length === 0) continue;

    const singer = m.VocalVersions?.[0]?.Singer || m.Composer || 'World Dai Star';
    const troupe = resolveTroupeFromCharacters(m.VocalVersions?.[0]?.Characters || []);
    const yaneuraBadge =
      midNum === 9999
        ? YANEURA_BADGE_MAP.TUTORIAL
        : isYaneura
        ? YANEURA_BADGE_MAP.番外
        : null;

    songs.push({
      id: `sirius-${m.Id}`,
      musicId: m.Id,
      title: m.Name,
      pronounce: m.PronounceName || '',
      artist: singer === '-' ? 'World Dai Star' : singer,
      composer: m.Composer || '',
      coverType: m.MusicCoverType || 'Original',
      isLongVersion: Boolean(m.IsLongVersion),
      isYaneura,
      yaneuraBadge,
      missingRemoteMedia: false,
      troupe,
      releasedAt: m.ReleasedAt || '',
      durationSec: m.MusicTimeSecond || 100,
      isRemoteSirius: true,
      thumbUrl: `${base}/${m.Id}/cover_thumb.webp`,
      coverUrl: `${base}/${m.Id}/cover.webp`,
      bgUrl: `${base}/${m.Id}/background.webp`,
      configUrl: `${base}/${m.Id}/music_config.txt`,
      audioUrl: `${base}/${m.Id}/music.mp3`,
      previewUrl: `${base}/${m.Id}/musicpreview.mp3`,
      difficulties: diffs,
    });
  }

  songs.sort((a, b) => a.musicId - b.musicId);
  return songs;
}

export function buildAnotherSongs(
  anotherList,
  musicList,
  assetBaseUrl = `${ASSET_BASE_URL}/music`
) {
  const base = assetBaseUrl.replace(/\/+$/, '');
  const musicById = new Map((musicList || []).map((m) => [Number(m.Id), m]));
  const out = [];

  for (const item of anotherList || []) {
    const anotherId = Number(item.id);
    const origId = Number(item.originalId);
    const orig = musicById.get(origId) || null;
    const levels = Array.isArray(item.level) ? item.level : [];
    const diffs = [];

    levels.forEach((lvVal, idx) => {
      if (lvVal === null || lvVal === undefined) return;
      const meta = DIFF_BY_INDEX[idx];
      if (!meta) return;
      const diffKey = idx === 4 ? 'Olivier' : meta.name;
      diffs.push({
        id: meta.id,
        name: meta.name,
        level: formatDifficultyLevel(diffKey, lvVal),
        rawLevel: normalizeInternalLevel(diffKey, lvVal),
        color: meta.color,
        chartUrl: `${base}/${anotherId}/${meta.id}.txt`,
        configUrl: `${base}/${anotherId}/music_config.txt`,
      });
    });

    if (diffs.length === 0) continue;

    const { badge, cleanTitle } = extractYaneuraBadge(item.name);
    const title = cleanTitle || (orig ? orig.Name : `#${anotherId}`);

    const rawSinger =
      String(item.singer || '').trim() ||
      orig?.VocalVersions?.[0]?.Singer ||
      orig?.Composer ||
      'World Dai Star';
    const singer = rawSinger === '-' ? 'World Dai Star' : rawSinger;
    const troupe = resolveTroupeFromCharacters(orig?.VocalVersions?.[0]?.Characters || []);
    const mediaId = orig ? orig.Id : anotherId;
    const releaseNum = Number(item.release);
    const releasedAt =
      Number.isFinite(releaseNum) && releaseNum > 0
        ? new Date(releaseNum * 1000).toISOString().slice(0, 10)
        : orig?.ReleasedAt || '';

    out.push({
      id: `yaneura-${anotherId}`,
      musicId: anotherId,
      originalMusicId: origId || null,
      title,
      pronounce: item.pronounce || orig?.PronounceName || '',
      artist: singer,
      composer: item.composer || orig?.Composer || '',
      coverType: orig?.MusicCoverType || 'Original',
      isLongVersion: Boolean(orig?.IsLongVersion),
      isYaneura: true,
      isAnother: true,
      yaneuraBadge: badge,
      missingRemoteMedia: false,
      troupe,
      releasedAt,
      durationSec: orig?.MusicTimeSecond || 100,
      isRemoteSirius: true,
      thumbUrl: `${base}/${mediaId}/cover_thumb.webp`,
      coverUrl: `${base}/${mediaId}/cover.webp`,
      bgUrl: `${base}/${mediaId}/background.webp`,
      configUrl: `${base}/${anotherId}/music_config.txt`,
      audioUrl: `${base}/${mediaId}/music.mp3`,
      previewUrl: `${base}/${mediaId}/musicpreview.mp3`,
      difficulties: diffs,
    });
  }

  out.sort((a, b) => a.musicId - b.musicId);
  return out;
}

/**
 * 전체 정규 곡 + ヤネウラ 번외 곡 분리 빌드
 * - #901~#904는 music/901..904 폴더가 원격에 없으므로 another.json(20101~20112)의 실채보로 자동 연결!
 */
export function splitCatalogAndYaneura(allMasterSongs, anotherSongs = []) {
  const regularSongs = [];
  const movedYaneura = [];

  // #901~#904용 another.json 매핑 (originalMusicId -> Map<diffId, { chartUrl, configUrl }>)
  const anotherByOrig = new Map();
  const remainingAnother = [];
  for (const a of anotherSongs || []) {
    if (a.originalMusicId && [901, 902, 903, 904].includes(Number(a.originalMusicId))) {
      const origId = Number(a.originalMusicId);
      if (!anotherByOrig.has(origId)) anotherByOrig.set(origId, new Map());
      for (const d of a.difficulties || []) {
        anotherByOrig.get(origId).set(d.id, {
          chartUrl: d.chartUrl,
          configUrl: a.configUrl,
        });
      }
      // 중복 노출을 피하면서도 별도 20101..20112도 유지하지 않고 #901~#904 본체에 깔끔하게 통합!
      continue;
    }
    remainingAnother.push(a);
  }

  for (const s of allMasterSongs || []) {
    const mid = Number(s.musicId);
    if (s.isYaneura || YANEURA_MUSIC_IDS.has(mid)) {
      const clone = { ...s, isYaneura: true };
      const mapped = anotherByOrig.get(mid);
      if (mapped && mapped.size > 0) {
        clone.difficulties = (s.difficulties || [])
          .filter((d) => mapped.has(d.id))
          .map((d) => ({
            ...d,
            chartUrl: mapped.get(d.id).chartUrl,
            configUrl: mapped.get(d.id).configUrl,
          }));
        clone.configUrl = clone.difficulties[0]?.configUrl || clone.configUrl;
        clone.yaneuraBadge = YANEURA_BADGE_MAP.お蔵入り;
      }
      movedYaneura.push(clone);
    } else {
      regularSongs.push(s);
    }
  }

  // #904, #903, #902, #901 -> #9999 TUTORIAL -> 나머지 another.json 순
  movedYaneura.sort((a, b) => {
    if (a.musicId === 9999) return 1;
    if (b.musicId === 9999) return -1;
    return (b.musicId || 0) - (a.musicId || 0);
  });

  return {
    songs: regularSongs,
    yaneuraSongs: [...movedYaneura, ...remainingAnother],
  };
}

const CATALOG_CACHE_NAME = 'yumesute-catalog-v4-local';
const CATALOG_CACHE_KEY = './__sirius_catalog_cache__.json';
const CATALOG_IDB_ID = 'sirius_main';
const CATALOG_SCHEMA_VERSION = 4;

async function readCachedCatalog() {
  const idbRec = await getCatalogCacheFromIdb(CATALOG_IDB_ID, CATALOG_SCHEMA_VERSION);
  if (Array.isArray(idbRec?.songs) && idbRec.songs.length > 0) {
    return {
      mode: 'local-static',
      songs: idbRec.songs,
      yaneuraSongs: Array.isArray(idbRec.yaneuraSongs) ? idbRec.yaneuraSongs : [],
      savedAt: Number(idbRec.savedAt) || 0,
    };
  }
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CATALOG_CACHE_NAME);
    const res = await cache.match(CATALOG_CACHE_KEY);
    if (!res || !res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data?.songs) || data.songs.length === 0) return null;
    const yaneuraSongs = Array.isArray(data.yaneuraSongs) ? data.yaneuraSongs : [];
    const savedAt = Number(data.savedAt) || Date.now();
    const migrated = await putCatalogCacheToIdb({
      id: CATALOG_IDB_ID,
      schemaVersion: CATALOG_SCHEMA_VERSION,
      etag: null,
      savedAt,
      songs: data.songs,
      yaneuraSongs,
    });
    if (migrated) {
      caches.delete(CATALOG_CACHE_NAME).catch(() => {});
    }
    return {
      mode: 'local-static',
      songs: data.songs,
      yaneuraSongs,
      savedAt,
    };
  } catch {
    return null;
  }
}

async function writeCachedCatalog(payload) {
  if (!payload?.songs?.length) return;
  const saved = await putCatalogCacheToIdb({
    id: CATALOG_IDB_ID,
    schemaVersion: CATALOG_SCHEMA_VERSION,
    etag: payload.etag || null,
    savedAt: Date.now(),
    songs: payload.songs,
    yaneuraSongs: payload.yaneuraSongs || [],
  });
  if (saved || typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(CATALOG_CACHE_NAME);
    const body = JSON.stringify({
      songs: payload.songs,
      yaneuraSongs: payload.yaneuraSongs || [],
      savedAt: Date.now(),
    });
    await cache.put(
      CATALOG_CACHE_KEY,
      new Response(body, {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    );
  } catch {
    // ignore CacheStorage quota/availability errors
  }
}

async function fetchJsonStrict(url, { force = false } = {}) {
  const fetchOpts = force ? { cache: 'no-cache' } : {};
  const res = await fetchWithTimeout(url, fetchOpts, 15000);
  if (!res.ok) {
    throw new Error(`로컬 카탈로그 요청 실패 (${res.status}): ${url}`);
  }
  return res.json();
}

async function fetchStaticCatalogFresh({ force = false } = {}) {
  const [musicList, liveList, anotherList] = await Promise.all([
    fetchJsonStrict(`${ASSET_BASE_URL}/master/MusicMaster.json`, { force }),
    fetchJsonStrict(`${ASSET_BASE_URL}/master/LiveMaster.json`, { force }),
    fetchJsonStrict(`${ASSET_BASE_URL}/another.json`, { force }).catch(() => []),
  ]);
  const assetBase = `${ASSET_BASE_URL}/music`;
  const masterSongs = buildCatalogFromMasters(musicList, liveList, assetBase);
  const anotherSongs = buildAnotherSongs(anotherList, musicList, assetBase);
  const { songs, yaneuraSongs } = splitCatalogAndYaneura(masterSongs, anotherSongs);
  const result = { mode: 'local-static', songs, yaneuraSongs };
  writeCachedCatalog(result);
  return result;
}

export async function fetchSiriusCatalogAuto({ onBackgroundUpdate, force = false } = {}) {
  if (supportsLocalBackendApi()) {
    try {
      const apiUrl = force ? './api/sirius/catalog?force=1' : './api/sirius/catalog';
      const apiRes = await fetchWithTimeout(apiUrl, { cache: 'no-cache' }, 8000);
      const ct = apiRes.headers.get('content-type') || '';
      if (apiRes.ok && ct.includes('application/json')) {
        const data = await apiRes.json();
        if (Array.isArray(data.songs) && data.songs.length > 0) {
          return {
            mode: 'server',
            songs: data.songs,
            yaneuraSongs: Array.isArray(data.yaneuraSongs) ? data.yaneuraSongs : [],
          };
        }
      }
    } catch {
      // 로컬 API 미존재 시 동일 출처 정적 파일 폴백
    }
  }

  // SWR: 캐시가 있으면 즉시 반환하고, TTL 경과 시에만 백그라운드에서 최신 카탈로그 갱신
  if (!force) {
    const cached = await readCachedCatalog();
    if (cached) {
      const age = Date.now() - (cached.savedAt || 0);
      if (age >= CATALOG_REVALIDATE_TTL_MS) {
        fetchStaticCatalogFresh({ force: false })
          .then((fresh) => {
            if (typeof onBackgroundUpdate === 'function') onBackgroundUpdate(fresh);
          })
          .catch(() => {});
      }
      return cached;
    }
  }

  return fetchStaticCatalogFresh({ force });
}

const COURSE_CACHE_NAME = 'yumesute-courses-v2-local';
const COURSE_CACHE_KEY = './__sirius_courses_cache__.json';

export async function fetchOfficialCoursesAuto({ force = false } = {}) {
  if (supportsLocalBackendApi()) {
    try {
      const apiUrl = force ? './api/sirius/courses?force=1' : './api/sirius/courses';
      const apiRes = await fetchWithTimeout(apiUrl, { cache: 'no-cache' }, 8000);
      const ct = apiRes.headers.get('content-type') || '';
      if (apiRes.ok && ct.includes('application/json')) {
        const data = await apiRes.json();
        if (Array.isArray(data?.courses)) {
          return {
            courses: data.courses,
            trophies: data.trophies && typeof data.trophies === 'object' ? data.trophies : {},
          };
        }
      }
    } catch {
      // 로컬 API 미존재 시 동일 출처 정적 파일 폴백
    }
  }

  const readCached = async () => {
    if (typeof caches === 'undefined') return null;
    try {
      const cache = await caches.open(COURSE_CACHE_NAME);
      const res = await cache.match(COURSE_CACHE_KEY);
      if (!res || !res.ok) return null;
      const data = await res.json();
      if (!Array.isArray(data?.courses) || data.courses.length === 0) return null;
      return {
        courses: data.courses,
        trophies: data.trophies || {},
        savedAt: Number(data.savedAt) || 0,
      };
    } catch {
      return null;
    }
  };

  const writeCached = async (payload) => {
    if (typeof caches === 'undefined' || !payload?.courses?.length) return;
    try {
      const cache = await caches.open(COURSE_CACHE_NAME);
      await cache.put(
        COURSE_CACHE_KEY,
        new Response(JSON.stringify({ ...payload, savedAt: Date.now() }), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      );
    } catch {
      // ignore
    }
  };

  const fetchFresh = async ({ force: forceReq = false } = {}) => {
    const [courses, trophies] = await Promise.all([
      fetchJsonStrict(`${ASSET_BASE_URL}/master/MusicCourseMaster.json`, { force: forceReq }),
      fetchJsonStrict(`${ASSET_BASE_URL}/master/CourseTrophies.json`, { force: forceReq }).catch(() => ({})),
    ]);
    const payload = {
      courses: Array.isArray(courses) ? courses : [],
      trophies: trophies && typeof trophies === 'object' ? trophies : {},
    };
    writeCached(payload);
    return payload;
  };

  if (!force) {
    const cached = await readCached();
    if (cached) {
      const age = Date.now() - (cached.savedAt || 0);
      if (age >= COURSE_REVALIDATE_TTL_MS) {
        fetchFresh({ force: false }).catch(() => {});
      }
      return cached;
    }
  }
  return fetchFresh({ force });
}
