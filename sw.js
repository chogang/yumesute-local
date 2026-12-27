const SHELL_CACHE = '__SHELL_CACHE_NAME__';
const STATIC_ASSET_CACHE = 'yumesute-static-local-v1';
const CATALOG_CACHE = 'yumesute-catalog-json-local-v1';
const JACKET_CACHE = 'yumesute-jackets-webp-local-v1';
const MAX_JACKET_ENTRIES = 450;
const STATIC_ICON_PATHS = new Set(['./icon.svg', './app-icon.webp', './app-icon-192.png', './app-icon-512.png']);

const BUILT_PRECACHE_URLS = '__PRECACHE_URLS__';
const IS_BUILT = Array.isArray(BUILT_PRECACHE_URLS);
const ACTIVE_SHELL_CACHE = IS_BUILT ? SHELL_CACHE : 'yumesute-shell-local-dev-v1';
const PRECACHE_URLS = IS_BUILT
  ? BUILT_PRECACHE_URLS
  : [
      './',
      './manifest.webmanifest',
      './app-icon.webp',
    ];

const ACTIVE_CACHES = new Set([ACTIVE_SHELL_CACHE, STATIC_ASSET_CACHE, CATALOG_CACHE, JACKET_CACHE]);
const PRECACHE_PATH_SET = new Set(
  PRECACHE_URLS.map((u) => {
    try {
      return new URL(u, self.location.href).pathname;
    } catch {
      return '';
    }
  }).filter(Boolean)
);
const STATIC_ICON_PATH_SET = new Set(
  [...STATIC_ICON_PATHS].map((u) => {
    try {
      return new URL(u, self.location.href).pathname;
    } catch {
      return '';
    }
  }).filter(Boolean)
);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(ACTIVE_SHELL_CACHE)
      .then((cache) => Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((k) => {
            if (!ACTIVE_CACHES.has(k)) return caches.delete(k);
            return Promise.resolve();
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

async function staleWhileRevalidate(req, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  const networkPromise = fetch(req)
    .then((res) => {
      if (res && res.ok) {
        cache.put(req, res.clone()).catch(() => {});
      }
      return res;
    })
    .catch(() => null);
  return cached || (await networkPromise) || Response.error();
}

async function cacheFirstWithCap(req, cacheName, maxEntries = 0) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  if (cached) return cached;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) {
      cache
        .put(req, res.clone())
        .then(() => {
          if (maxEntries > 0) return trimCache(cacheName, maxEntries);
          return null;
        })
        .catch(() => {});
    }
    return res;
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 로컬 전용 모드: 동일 출처 요청만 처리
  if (url.origin !== self.location.origin) {
    return;
  }

  // 1) 네비게이션 / index.html: NetworkFirst (오프라인 시 캐시 폴백)
  if (req.mode === 'navigate' || url.pathname.endsWith('/index.html')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(ACTIVE_SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match(req)) || (await caches.match('./index.html')))
    );
    return;
  }

  // 2) 카탈로그 JSON / 사전 계산 통계: 기본 StaleWhileRevalidate, 수동 새로고침(no-cache) 시 네트워크 우선
  if (
    url.pathname.endsWith('/master/MusicMaster.json') ||
    url.pathname.endsWith('/master/LiveMaster.json') ||
    url.pathname.endsWith('/master/MusicCourseMaster.json') ||
    url.pathname.endsWith('/master/CourseTrophies.json') ||
    url.pathname.endsWith('/another.json') ||
    url.pathname.endsWith('/assets/chart-stats.json')
  ) {
    if (req.cache === 'no-cache') {
      event.respondWith(
        fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CATALOG_CACHE).then((c) => c.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(async () => (await caches.open(CATALOG_CACHE)).match(req) || Response.error())
      );
      return;
    }
    event.respondWith(staleWhileRevalidate(req, CATALOG_CACHE));
    return;
  }

  // 2.5) 타격음 SFX: CacheFirst (버전 독립 장기 캐시)
  if (url.pathname.startsWith('/assets/sfx/')) {
    event.respondWith(cacheFirstWithCap(req, STATIC_ASSET_CACHE, 0));
    return;
  }

  // 3) 사전 변환 WebP 자켓/커버 이미지: CacheFirst (최대 450개)
  if (url.pathname.endsWith('/cover_thumb.webp') || url.pathname.endsWith('/cover.webp')) {
    event.respondWith(cacheFirstWithCap(req, JACKET_CACHE, MAX_JACKET_ENTRIES));
    return;
  }

  // 3.5) Web App Manifest & 루트 아이콘: CacheFirst (매 방문 재요청 방지)
  if (url.pathname.endsWith('/manifest.webmanifest')) {
    event.respondWith(cacheFirstWithCap(req, STATIC_ASSET_CACHE, 0));
    return;
  }
  if (STATIC_ICON_PATH_SET.has(url.pathname)) {
    event.respondWith(cacheFirstWithCap(req, STATIC_ASSET_CACHE, 0));
    return;
  }

  // 4) 동일 출처 정적 에셋 (API/SW 경로 제외, /assets/ 및 명시적 프리캐시 대상 한정)
  if (!url.pathname.startsWith('/api/') && !url.pathname.endsWith('/sw.js')) {
    // 개발(미빌드) 환경의 무해시 /src/*.js, /styles.css 는 항상 네트워크 우선
    if (!IS_BUILT && (url.pathname.startsWith('/src/') || url.pathname.endsWith('/styles.css'))) {
      event.respondWith(
        fetch(req).catch(async () => (await caches.match(req)) || Response.error())
      );
      return;
    }
    if (url.pathname.startsWith('/assets/') || PRECACHE_PATH_SET.has(url.pathname)) {
      event.respondWith(cacheFirstWithCap(req, ACTIVE_SHELL_CACHE, 0));
    }
  }
});
