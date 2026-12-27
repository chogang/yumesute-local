import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as sea from 'node:sea';
import { fileURLToPath } from 'node:url';
import { decryptSiriusEnc } from './src/decrypt.mjs';
import {
  buildAnotherSongs,
  buildCatalogFromMasters,
  splitCatalogAndYaneura,
} from './src/sirius-client.js';

const IS_SEA = typeof sea?.isSea === 'function' && sea.isSea();
const APP_ROOT = IS_SEA
  ? path.dirname(process.execPath)
  : (typeof import.meta?.url === 'string' && import.meta.url
      ? path.dirname(fileURLToPath(import.meta.url))
      : process.cwd());

function parseCliArgs(argv) {
  const opts = {
    port: null,
    explicitPort: false,
    host: null,
    assetsDir: null,
    open: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log(`Usage: ${IS_SEA ? path.basename(process.execPath) : 'node server.mjs'} [options]
  --port <N>       Port to bind (default: 4173, auto-fallback if busy)
  --lan            Bind 0.0.0.0 for LAN / mobile Wi-Fi access
  --host <addr>    Explicit bind host (default: 127.0.0.1 in exe, 0.0.0.0 in dev)
  --assets <dir>   Path to local assets directory (containing master/, music/, another.json)
  --open           Automatically open default browser on startup
  --no-open        Do not automatically open browser`);
      process.exit(0);
    } else if (arg === '--lan') {
      opts.host = '0.0.0.0';
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i];
    } else if (arg === '--port' && argv[i + 1]) {
      const p = Number(argv[++i]);
      if (Number.isInteger(p) && p > 0 && p <= 65535) {
        opts.port = p;
        opts.explicitPort = true;
      }
    } else if (arg === '--assets' && argv[i + 1]) {
      opts.assetsDir = argv[++i];
    } else if (arg === '--open') {
      opts.open = true;
    } else if (arg === '--no-open') {
      opts.open = false;
    }
  }
  return opts;
}

const CLI_OPTS = parseCliArgs(process.argv.slice(2));
const PORT = CLI_OPTS.port ?? (Number(process.env.PORT) || 4173);
const HOST = CLI_OPTS.host || process.env.HOST || (IS_SEA ? '127.0.0.1' : '0.0.0.0');
const SHOULD_AUTO_OPEN =
  CLI_OPTS.open !== null
    ? CLI_OPTS.open
    : IS_SEA && process.env.NO_OPEN !== '1';

const LOCAL_MUSIC_DIR = path.join(APP_ROOT, 'music');
const LOCAL_ASSET_DIRS = [
  ...new Set(
    [
      CLI_OPTS.assetsDir ? path.resolve(CLI_OPTS.assetsDir) : null,
      process.env.LOCAL_ASSETS_DIR ? path.resolve(process.env.LOCAL_ASSETS_DIR) : null,
      path.join(APP_ROOT, 'local-assets'),
      path.join(APP_ROOT, '.pages-assets'),
      path.join(APP_ROOT, 'assets-data'),
      path.join(APP_ROOT, '.r2-staging'),
      APP_ROOT,
      path.join(APP_ROOT, '.cache', 'sirius'),
      path.resolve(APP_ROOT, '..', 'local-assets'),
      path.resolve(APP_ROOT, '..', '.pages-assets'),
      ...(IS_SEA
        ? [
            path.resolve(APP_ROOT, '..', '..', 'local-assets'),
            path.resolve(APP_ROOT, '..', '..', '.pages-assets'),
          ]
        : []),
    ].filter(Boolean)
  ),
];

const SEA_ASSET_KEYS = IS_SEA ? new Set(sea.getAssetKeys()) : new Set();

function readEmbeddedSeaAsset(pathname) {
  if (!IS_SEA) return null;
  const key = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (!SEA_ASSET_KEYS.has(key)) return null;
  return { key, data: Buffer.from(sea.getRawAsset(key)) };
}

function openBrowserUrl(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // ignore browser launch failures
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

const ALLOWED_MUSIC_FILES = new Set([
  'music_config.txt',
  '1.txt',
  '2.txt',
  '3.txt',
  '4.txt',
  '5.txt',
  'music.mp3',
  'musicpreview.mp3',
  'cover_thumb.webp',
  'cover.webp',
  'background.webp',
  'cover.png',
  'background.png',
]);

const ALLOWED_MASTER_FILES = new Set([
  'MusicMaster.json',
  'LiveMaster.json',
  'MusicCourseMaster.json',
  'CourseTrophies.json',
]);

const DIFF_META = {
  Normal:  { id: 1, name: 'NORMAL',  color: '#38bdf8' },
  Hard:    { id: 2, name: 'HARD',    color: '#f5b025' },
  Extra:   { id: 3, name: 'EXTRA',   color: '#f43f7e' },
  Stella:  { id: 4, name: 'STELLA',  color: '#a855f7' },
  Olivier: { id: 5, name: 'OLIVIER', color: '#111827' },
};

const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

const DIFF_BY_ID = {
  1: DIFF_META.Normal,
  2: DIFF_META.Hard,
  3: DIFF_META.Extra,
  4: DIFF_META.Stella,
  5: DIFF_META.Olivier,
};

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

function normalizeInternalLevel(diffName, level) {
  const num = Number(level);
  if (!Number.isFinite(num)) return 0;
  if (diffName === 'Olivier') {
    // Olivier 101..110 (I..X) -> 내부 레벨 90..99
    if (num > 100) return Math.min(99, Math.max(90, num - 11));
    if (num >= 1 && num <= 10) return 89 + num;
    return Math.min(99, Math.max(90, num));
  }
  return num;
}

function formatDifficultyLevel(diffName, level) {
  const num = Number(level);
  if (!Number.isFinite(num)) return String(level ?? '?');
  if (diffName === 'Olivier') {
    const internal = normalizeInternalLevel(diffName, num);
    return toRoman(internal - 89); // 90 -> I, 99 -> X
  }
  return String(num);
}

function resolveTroupeFromCharacters(characters = []) {
  const prefixes = [...new Set(characters.map((c) => Math.floor(Number(c) / 100)).filter((p) => p >= 1 && p <= 4))];
  if (prefixes.length === 1) {
    if (prefixes[0] === 1) return { id: 'sirius', name: 'シリウス', color: '#38bdf8', order: 1 };
    if (prefixes[0] === 2) return { id: 'eden', name: 'Eden', color: '#4ade80', order: 2 };
    if (prefixes[0] === 3) return { id: 'gingaza', name: '銀河座', color: '#f472b6', order: 3 };
    if (prefixes[0] === 4) return { id: 'denki', name: '劇団電姫', color: '#fbbf24', order: 4 };
  }
  return { id: 'special', name: '合同 · 기타', color: '#c084fc', order: 5 };
}

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * 로컬 에셋 디렉토리 우선순위에 따라 파일 로드 (외부 네트워크 요청 없음)
 */
async function fetchSiriusAsset(relPath) {
  const cleanRel = String(relPath || '').replace(/^\/+/, '');
  for (const baseDir of LOCAL_ASSET_DIRS) {
    const resolved = path.resolve(baseDir, cleanRel);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
      continue;
    }
    if (await fileExists(resolved)) {
      return fs.readFile(resolved);
    }
  }
  if (IS_SEA) {
    const embedded = readEmbeddedSeaAsset(cleanRel);
    if (embedded) {
      return embedded.data;
    }
  }
  const err = new Error(`로컬 에셋을 찾을 수 없습니다: ${cleanRel}`);
  err.statusCode = 404;
  throw err;
}

async function detectPrimaryLocalAssetDir() {
  for (const baseDir of LOCAL_ASSET_DIRS) {
    if (await fileExists(path.join(baseDir, 'master', 'MusicMaster.json'))) {
      return baseDir;
    }
  }
  return null;
}

async function detectPrimaryMusicAssetDir() {
  for (const baseDir of LOCAL_ASSET_DIRS) {
    if (
      (await fileExists(path.join(baseDir, 'music', '1', 'music.mp3'))) ||
      (await fileExists(path.join(baseDir, 'music', '1', 'cover_thumb.webp')))
    ) {
      return baseDir;
    }
  }
  return null;
}

let cachedCatalog = null;
let cachedCourses = null;

async function getSiriusCatalog(force = false) {
  if (cachedCatalog && !force) return cachedCatalog;

  const [musicRaw, liveRaw, anotherRaw] = await Promise.all([
    fetchSiriusAsset('master/MusicMaster.json'),
    fetchSiriusAsset('master/LiveMaster.json'),
    fetchSiriusAsset('another.json').catch(() => null),
  ]);

  const musicList = JSON.parse(musicRaw.toString('utf8'));
  const liveList = JSON.parse(liveRaw.toString('utf8'));
  let anotherList = [];
  if (anotherRaw) {
    try {
      anotherList = JSON.parse(anotherRaw.toString('utf8'));
    } catch {
      anotherList = [];
    }
  }

  const allMaster = buildCatalogFromMasters(musicList, liveList, '/api/sirius/music');
  const anotherSongs = buildAnotherSongs(anotherList, musicList, '/api/sirius/music');
  cachedCatalog = splitCatalogAndYaneura(allMaster, anotherSongs);
  return cachedCatalog;
}

async function getSiriusCourses(force = false) {
  if (cachedCourses && !force) return cachedCourses;

  const [coursesRaw, trophiesRaw] = await Promise.all([
    fetchSiriusAsset('master/MusicCourseMaster.json'),
    fetchSiriusAsset('master/CourseTrophies.json').catch(() => null),
  ]);

  const courses = JSON.parse(coursesRaw.toString('utf8'));
  let trophies = {};
  if (trophiesRaw) {
    try {
      const parsed = JSON.parse(trophiesRaw.toString('utf8'));
      if (parsed && typeof parsed === 'object') trophies = parsed;
    } catch {
      trophies = {};
    }
  }

  cachedCourses = {
    courses: Array.isArray(courses) ? courses : [],
    trophies,
  };
  return cachedCourses;
}

/**
 * 로컬 music/{id}/ 폴더 자동 스캔
 */
async function scanLocalMusicDir() {
  if (!(await fileExists(LOCAL_MUSIC_DIR))) return [];
  const entries = await fs.readdir(LOCAL_MUSIC_DIR, { withFileTypes: true });
  const songs = [];

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const folderId = ent.name;
    const dirPath = path.join(LOCAL_MUSIC_DIR, folderId);
    const files = await fs.readdir(dirPath);
    const fileSet = new Set(files.map((f) => f.toLowerCase()));

    const diffs = [];
    for (let d = 1; d <= 5; d++) {
      if (fileSet.has(`${d}.txt`)) {
        const meta = DIFF_BY_ID[d];
        diffs.push({
          id: d,
          name: meta.name,
          level: 'LOCAL',
          color: meta.color,
          chartUrl: `/music/${encodeURIComponent(folderId)}/${d}.txt`,
        });
      }
    }
    if (diffs.length === 0) continue;

    const audioFile = files.find((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f) && !/preview/i.test(f));
    const coverFile = files.find((f) => /^cover\.(png|jpg|jpeg|webp)$/i.test(f));
    const bgFile = files.find((f) => /^background\.(png|jpg|jpeg|webp)$/i.test(f));
    const hasConfig = fileSet.has('music_config.txt');

    songs.push({
      id: `local-${folderId}`,
      title: `Local Track #${folderId}`,
      artist: `music/${folderId}/ 로컬 폴더`,
      isLocalFolder: true,
      coverUrl: coverFile ? `/music/${encodeURIComponent(folderId)}/${encodeURIComponent(coverFile)}` : null,
      bgUrl: bgFile ? `/music/${encodeURIComponent(folderId)}/${encodeURIComponent(bgFile)}` : null,
      configUrl: hasConfig ? `/music/${encodeURIComponent(folderId)}/music_config.txt` : null,
      audioUrl: audioFile ? `/music/${encodeURIComponent(folderId)}/${encodeURIComponent(audioFile)}` : null,
      difficulties: diffs,
    });
  }

  return songs;
}

function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('요청 크기가 제한을 초과했습니다.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(new Error('JSON 파싱 실패'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(obj));
}

function sendBinaryWithRange(req, res, data, contentType, cacheControl = 'public, max-age=604800, immutable') {
  const total = data.length;
  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
    let start = startStr ? parseInt(startStr, 10) : 0;
    let end = endStr ? parseInt(endStr, 10) : total - 1;
    if (!startStr && endStr) {
      start = Math.max(0, total - parseInt(endStr, 10));
      end = total - 1;
    }
    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= total || end < start) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    end = Math.min(end, total - 1);
    const slice = data.subarray(start, end + 1);
    res.writeHead(206, {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(slice.length),
      'Cache-Control': cacheControl,
    });
    res.end(slice);
    return;
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    'Cache-Control': cacheControl,
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
    let pathname = decodeURIComponent(reqUrl.pathname);

    // --- Health Check (배포 플랫폼용) ---
    if (pathname === '/healthz' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, service: 'yumesute-sirius-mobile' });
      return;
    }

    // --- API 1: 실제 게임 곡 카탈로그 + ヤネウラ 번외 채보 ---
    if (pathname === '/api/sirius/catalog' && req.method === 'GET') {
      const force = reqUrl.searchParams.get('force') === '1';
      const { songs, yaneuraSongs } = await getSiriusCatalog(force);
      sendJson(res, 200, {
        count: songs.length,
        yaneuraCount: yaneuraSongs.length,
        songs,
        yaneuraSongs,
      });
      return;
    }

    // --- API 1-b: 공식 단위 인정 / 코스 마스터 ---
    if (pathname === '/api/sirius/courses' && req.method === 'GET') {
      const force = reqUrl.searchParams.get('force') === '1';
      const { courses, trophies } = await getSiriusCourses(force);
      sendJson(res, 200, {
        count: courses.length,
        courses,
        trophies,
      });
      return;
    }

    // --- API 2: 실제 게임 곡 에셋 (로컬 디스크 전용) ---
    const musicMatch = pathname.match(/^\/api\/sirius\/music\/([0-9]+)\/([a-zA-Z0-9._-]+)$/);
    if (musicMatch && req.method === 'GET') {
      const [, id, filename] = musicMatch;
      if (!ALLOWED_MUSIC_FILES.has(filename)) {
        sendJson(res, 400, { error: '허용되지 않은 파일명입니다.' });
        return;
      }
      const data = await fetchSiriusAsset(`music/${id}/${filename}`);
      const ext = path.extname(filename).toLowerCase();
      sendBinaryWithRange(req, res, data, MIME_TYPES[ext] || 'application/octet-stream');
      return;
    }

    // --- 동일 출처 정적 마스터/another 폴백 ---
    const masterMatch = pathname.match(/^\/master\/([a-zA-Z0-9._-]+)$/);
    if (masterMatch && req.method === 'GET') {
      const [, filename] = masterMatch;
      if (!ALLOWED_MASTER_FILES.has(filename)) {
        sendJson(res, 404, { error: 'Not Found' });
        return;
      }
      const data = await fetchSiriusAsset(`master/${filename}`);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
      });
      res.end(data);
      return;
    }

    if (pathname === '/another.json' && req.method === 'GET') {
      const data = await fetchSiriusAsset('another.json');
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
      });
      res.end(data);
      return;
    }

    // --- 로컬 music/{id}/ 또는 공식 에셋 /music/{id}/{file} 폴백 (Range 206 지원) ---
    const staticMusicMatch = pathname.match(/^\/music\/([^/]+)\/([^/]+)$/);
    if (staticMusicMatch && req.method === 'GET') {
      const [, rawId, rawFile] = staticMusicMatch;
      const customPath = path.resolve(LOCAL_MUSIC_DIR, rawId, rawFile);
      if (customPath.startsWith(LOCAL_MUSIC_DIR + path.sep) && (await fileExists(customPath))) {
        const data = await fs.readFile(customPath);
        const ext = path.extname(rawFile).toLowerCase();
        sendBinaryWithRange(req, res, data, MIME_TYPES[ext] || 'application/octet-stream', 'no-cache');
        return;
      }
      if (/^[0-9]+$/.test(rawId) && ALLOWED_MUSIC_FILES.has(rawFile)) {
        const data = await fetchSiriusAsset(`music/${rawId}/${rawFile}`);
        const ext = path.extname(rawFile).toLowerCase();
        sendBinaryWithRange(req, res, data, MIME_TYPES[ext] || 'application/octet-stream');
        return;
      }
    }

    // --- API 3: 로컬 music/ 폴더 스캔 ---
    if (pathname === '/api/local-music' && req.method === 'GET') {
      const songs = await scanLocalMusicDir();
      sendJson(res, 200, { songs });
      return;
    }

    // --- API 4: 사용자 키 기반 .enc 파일 복호화 ---
    if (pathname === '/api/decrypt-enc' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const encBuf = Buffer.from(String(body.base64 || ''), 'base64');
      const text = decryptSiriusEnc(encBuf, body.key, Boolean(body.isChart));
      sendJson(res, 200, { text });
      return;
    }

    // --- 정적 파일 서빙 (SEA 내장 에셋 우선, 일반 모드 디스크 서빙) ---
    if (pathname === '/') pathname = '/index.html';
    if (IS_SEA) {
      const embedded = readEmbeddedSeaAsset(pathname);
      if (!embedded) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(embedded.key).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      if (ext === '.mp3' || ext === '.wav' || ext === '.ogg' || ext === '.m4a') {
        sendBinaryWithRange(req, res, embedded.data, contentType, 'no-cache');
        return;
      }
      const headers = {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      };
      if (ext === '.html') {
        headers['Content-Security-Policy'] = STRICT_CSP;
      }
      res.writeHead(200, headers);
      res.end(embedded.data);
      return;
    }

    const filePath = path.resolve(APP_ROOT, '.' + pathname);
    if (!filePath.startsWith(APP_ROOT)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    };
    if (ext === '.html') {
      headers['Content-Security-Policy'] = STRICT_CSP;
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch (err) {
    const code = err?.statusCode || (err?.code === 'ENOENT' ? 404 : 500);
    if (req.url?.startsWith('/api/')) {
      sendJson(res, code, { error: err?.message || 'Internal Server Error' });
    } else {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(code === 404 ? 'Not Found' : 'Internal Server Error');
    }
  }
});

let portFallbackAttempted = false;
server.on('error', (err) => {
  if (
    err?.code === 'EADDRINUSE' &&
    !portFallbackAttempted &&
    !CLI_OPTS.explicitPort &&
    !process.env.PORT
  ) {
    portFallbackAttempted = true;
    server.listen(0, HOST);
    return;
  }
  console.error(`Server failed to start (${HOST}:${PORT}):`, err?.message || err);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : PORT;
  const localUrl = `http://127.0.0.1:${actualPort}`;
  const activeMasterDir = await detectPrimaryLocalAssetDir();
  const activeMusicDir = await detectPrimaryMusicAssetDir();
  console.log(`Yumesute Mobile Web App (${IS_SEA ? 'Standalone EXE' : 'Local Offline Edition'}) running:`);
  console.log(`  Local:   ${localUrl}`);
  if (HOST === '0.0.0.0') {
    for (const url of getLanUrls(actualPort)) {
      console.log(`  Mobile:  ${url}`);
    }
  }
  console.log(`  Local music folder: ${LOCAL_MUSIC_DIR}`);
  console.log(`  Local master root:  ${activeMasterDir || (IS_SEA ? 'embedded' : 'not found')}`);
  if (activeMusicDir) {
    console.log(`  Local music root:   ${activeMusicDir}`);
  } else {
    console.warn(`  [Warning] Actual media/charts not found in local-assets/music/{id}/.`);
  }
  if (SHOULD_AUTO_OPEN) {
    openBrowserUrl(localUrl);
  }
});
