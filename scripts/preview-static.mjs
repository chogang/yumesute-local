/**
 * 순수 정적 배포 환경(dist/) 시뮬레이션 미리보기 서버
 * - /api/* 엔드포인트 없이 정적 호스팅과 동일한 조건으로 동작 검증
 * - /master/*, /another.json, /music/* 요청은 dist/ 미보유 시 로컬 에셋 디렉토리에서 폴백 서빙 (Range 206 지원)
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.resolve(ROOT, 'dist');
const PORT = Number(process.env.STATIC_PORT) || 4174;
const HOST = process.env.HOST || '127.0.0.1';

const LOCAL_ASSET_DIRS = [
  ...(process.env.LOCAL_ASSETS_DIR ? [path.resolve(process.env.LOCAL_ASSETS_DIR)] : []),
  path.join(ROOT, 'local-assets'),
  path.join(ROOT, '.pages-assets'),
  path.join(ROOT, '.r2-staging'),
  path.join(ROOT, '.cache', 'sirius'),
  path.resolve(ROOT, '..', 'local-assets'),
  path.resolve(ROOT, '..', '.pages-assets'),
];

const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

function isLocalOverlayPath(pathname) {
  return (
    pathname === '/another.json' ||
    pathname.startsWith('/master/') ||
    pathname.startsWith('/music/')
  );
}

async function readStaticOrOverlayFile(pathname) {
  const rel = pathname.replace(/^\/+/, '');
  const distPath = path.resolve(DIST, rel);
  if (!distPath.startsWith(DIST)) {
    const err = new Error('Forbidden');
    err.statusCode = 403;
    throw err;
  }
  try {
    return { filePath: distPath, data: await fs.readFile(distPath) };
  } catch (err) {
    if (err?.code !== 'ENOENT' || !isLocalOverlayPath(pathname)) {
      throw err;
    }
  }
  for (const baseDir of LOCAL_ASSET_DIRS) {
    const resolved = path.resolve(baseDir, rel);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) continue;
    try {
      return { filePath: resolved, data: await fs.readFile(resolved) };
    } catch {
      // try next root
    }
  }
  const notFound = new Error('Not Found');
  notFound.code = 'ENOENT';
  throw notFound;
}

function sendBinaryWithRange(req, res, data, contentType, extraHeaders = {}) {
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
      ...extraHeaders,
    });
    res.end(slice);
    return;
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(total),
    ...extraHeaders,
  });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://localhost:${PORT}`);
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname === '/' || pathname.endsWith('/')) pathname += 'index.html';

    const { filePath, data } = await readStaticOrOverlayFile(pathname);
    const ext = path.extname(filePath).toLowerCase();
    const extraHeaders = ext === '.html' ? { 'Content-Security-Policy': STRICT_CSP } : {};
    sendBinaryWithRange(req, res, data, MIME[ext] || 'application/octet-stream', extraHeaders);
  } catch (err) {
    const status = err?.statusCode || (err?.code === 'ENOENT' ? 404 : 500);
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(status === 403 ? 'Forbidden' : status === 404 ? 'Not Found' : 'Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Static dist/ preview running at http://${HOST}:${PORT}`);
});
