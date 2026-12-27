/**
 * 공용 유틸리티 (LRU 캐시, XSS 이스케이프, 타임아웃 fetch)
 */

export class LruCache {
  constructor(maxEntries = 32, protectPredicate = null) {
    this.maxEntries = Math.max(1, Number(maxEntries) || 1);
    this.protectPredicate = typeof protectPredicate === 'function' ? protectPredicate : null;
    this._map = new Map();
  }

  get size() {
    return this._map.size;
  }

  has(key) {
    return this._map.has(key);
  }

  get(key) {
    if (!this._map.has(key)) return undefined;
    const val = this._map.get(key);
    this._map.delete(key);
    this._map.set(key, val);
    return val;
  }

  set(key, val) {
    if (this._map.has(key)) {
      this._map.delete(key);
    }
    this._map.set(key, val);
    this._evictIfNeeded();
    return this;
  }

  delete(key) {
    return this._map.delete(key);
  }

  clear() {
    this._map.clear();
  }

  _evictIfNeeded() {
    if (this._map.size <= this.maxEntries) return;
    for (const [k, v] of this._map.entries()) {
      if (this._map.size <= this.maxEntries) break;
      if (this.protectPredicate && this.protectPredicate(v, k)) continue;
      this._map.delete(k);
    }
  }
}

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function getOptimizedCoverUrl(url) {
  return url || '';
}

export function getSongRowThumbUrl(songOrUrl) {
  if (songOrUrl && typeof songOrUrl === 'object') {
    return songOrUrl.thumbUrl || songOrUrl.coverUrl || '';
  }
  return songOrUrl || '';
}

export function getPlayBackgroundUrl(bgUrl) {
  return bgUrl || '';
}

export function supportsLocalBackendApi(loc = typeof window !== 'undefined' ? window.location : null) {
  if (globalThis.__YUMESUTE_LOCAL_API__ === true) return true;
  if (!loc) return false;
  const apiParam = new URLSearchParams(loc.search || '').get('useLocalApi');
  if (apiParam === '0') return false;
  if (apiParam === '1') return true;
  const host = String(loc.hostname || '').toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return true;
  }
  return false;
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const extSignal = options?.signal;
  let onExtAbort = null;
  if (extSignal) {
    if (extSignal.aborted) {
      controller.abort(extSignal.reason);
    } else {
      onExtAbort = () => controller.abort(extSignal.reason);
      extSignal.addEventListener('abort', onExtAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timeout (${timeoutMs}ms): ${url}`));
  }, Math.max(100, Number(timeoutMs) || 12000));
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (extSignal && onExtAbort) {
      extSignal.removeEventListener('abort', onExtAbort);
    }
  }
}

const CHUNK_RELOAD_KEY = 'yumesute_chunk_reload_v1';

export async function importWithChunkRecovery(loader) {
  try {
    const mod = await loader();
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(CHUNK_RELOAD_KEY);
      }
    } catch {
      // ignore
    }
    return mod;
  } catch (err) {
    try {
      if (
        typeof window !== 'undefined' &&
        typeof sessionStorage !== 'undefined' &&
        sessionStorage.getItem(CHUNK_RELOAD_KEY) !== '1'
      ) {
        sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
        window.location.reload();
      }
    } catch {
      // ignore
    }
    throw err;
  }
}
