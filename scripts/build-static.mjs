/**
 * 로컬 정적 번들(dist/) 빌드 스크립트
 * - esbuild 기반 JS/CSS 번들링·미니파이 및 콘텐츠 해시 파일명 생성
 * - Service Worker(sw.js) 프리캐시 목록 자동 주입
 * - 외부 통신 차단('self' 전용 CSP) 및 선택적 에셋 통합(--bundle-assets) 지원
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const BUNDLE_ASSETS = process.argv.includes('--bundle-assets');

const LOCAL_ASSET_DIRS = [
  ...(process.env.LOCAL_ASSETS_DIR ? [path.resolve(process.env.LOCAL_ASSETS_DIR)] : []),
  path.join(ROOT, 'local-assets'),
  path.join(ROOT, '.pages-assets'),
  path.join(ROOT, '.r2-staging'),
  path.resolve(ROOT, '..', 'local-assets'),
  path.resolve(ROOT, '..', '.pages-assets'),
];

async function copyDirRecursive(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const ent of entries) {
    if (ent.name === '.gitkeep') continue;
    const src = path.join(srcDir, ent.name);
    const dest = path.join(destDir, ent.name);
    if (ent.isDirectory()) {
      count += await copyDirRecursive(src, dest);
    } else if (ent.isFile()) {
      await fs.copyFile(src, dest);
      count += 1;
    }
  }
  return count;
}

async function bundleLocalGameAssets() {
  let masterRoot = null;
  for (const dir of LOCAL_ASSET_DIRS) {
    try {
      await fs.access(path.join(dir, 'master', 'MusicMaster.json'));
      masterRoot = dir;
      break;
    } catch {
      // try next
    }
  }
  if (!masterRoot) {
    throw new Error('통합할 로컬 게임 에셋(master/MusicMaster.json)을 찾을 수 없습니다.');
  }
  let musicRoot = null;
  for (const dir of LOCAL_ASSET_DIRS) {
    try {
      await fs.access(path.join(dir, 'music', '1', 'music.mp3'));
      musicRoot = dir;
      break;
    } catch {
      try {
        await fs.access(path.join(dir, 'music', '1', 'cover_thumb.webp'));
        musicRoot = dir;
        break;
      } catch {
        // try next
      }
    }
  }

  let copied = 0;
  try {
    copied += await copyDirRecursive(path.join(masterRoot, 'master'), path.join(DIST, 'master'));
  } catch {
    // ignore missing optional subdir
  }
  try {
    await fs.copyFile(path.join(masterRoot, 'another.json'), path.join(DIST, 'another.json'));
    copied += 1;
  } catch {
    // ignore missing another.json
  }
  if (musicRoot) {
    copied += await copyDirRecursive(path.join(musicRoot, 'music'), path.join(DIST, 'music'));
  }
  return { activeRoot: musicRoot || masterRoot, copied };
}

const ROOT_FILES = [
  'manifest.webmanifest',
  'icon.svg',
  'app-icon.webp',
  'app-icon-192.png',
  'app-icon-512.png',
];

const STATIC_ICON_CACHE_PATHS = [
  './app-icon.webp',
  './app-icon-192.png',
  './app-icon-512.png',
  './icon.svg',
];

function buildHeadersContent() {
  return `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'

/
  Cache-Control: public, max-age=300, stale-while-revalidate=86400

/index.html
  Cache-Control: public, max-age=300, stale-while-revalidate=86400

/sw.js
  Cache-Control: public, max-age=300, must-revalidate

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/assets/sfx/*
  Cache-Control: public, max-age=31536000, immutable

/*.webmanifest
  Content-Type: application/manifest+json; charset=utf-8
  Cache-Control: public, max-age=86400

/app-icon.webp
  Cache-Control: public, max-age=2592000, immutable

/app-icon-192.png
  Cache-Control: public, max-age=2592000, immutable

/app-icon-512.png
  Cache-Control: public, max-age=2592000, immutable

/icon.svg
  Cache-Control: public, max-age=2592000, immutable
`;
}

const REDIRECTS_CONTENT = `/api/* /api-404.json 404!
`;

async function build() {
  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(path.join(DIST, 'assets'), { recursive: true });

  for (const file of ROOT_FILES) {
    await fs.copyFile(path.join(ROOT, file), path.join(DIST, file));
  }

  // 1. esbuild로 JS & CSS 번들링·미니파이 (코드 분할 + 해시 파일명 + 로컬 동일 출처 주입)
  const jsRes = await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'app.js')],
    bundle: true,
    minify: true,
    splitting: true,
    format: 'esm',
    target: ['es2020'],
    entryNames: 'assets/app-[hash]',
    chunkNames: 'assets/chunk-[name]-[hash]',
    outdir: DIST,
    metafile: true,
    define: {
      'import.meta.env.VITE_ASSET_BASE_URL': JSON.stringify('.'),
    },
  });

  const cssRes = await esbuild.build({
    entryPoints: [path.join(ROOT, 'styles.css')],
    bundle: false,
    minify: true,
    entryNames: 'assets/styles-[hash]',
    outdir: DIST,
    metafile: true,
  });

  const jsOutputs = Object.entries(jsRes.metafile.outputs).filter(([p]) => p.endsWith('.js'));
  const mainJsEntry = jsOutputs.find(([, meta]) => meta.entryPoint)?.[0] || jsOutputs[0]?.[0];
  const jsRelPaths = jsOutputs.map(
    ([p]) => './' + path.relative(DIST, path.resolve(p)).replace(/\\/g, '/')
  );
  const cssOutRel = Object.keys(cssRes.metafile.outputs).find((p) => p.endsWith('.css'));
  const jsRelPath = './' + path.relative(DIST, path.resolve(mainJsEntry)).replace(/\\/g, '/');
  const cssRelPath = './' + path.relative(DIST, path.resolve(cssOutRel)).replace(/\\/g, '/');

  // 2. index.html 경로 치환 및 안전 미니파이
  let indexHtml = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');
  indexHtml = indexHtml
    .replace('./styles.css', cssRelPath)
    .replace('./src/app.js', jsRelPath)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .trim();
  await fs.writeFile(path.join(DIST, 'index.html'), indexHtml, 'utf8');

  // 3. 실제 타격음 에셋(assets/sfx/*.mp3) 복사
  const sfxSrcDir = path.join(ROOT, 'assets', 'sfx');
  const sfxDistDir = path.join(DIST, 'assets', 'sfx');
  await fs.mkdir(sfxDistDir, { recursive: true });
  const copiedSfxNames = [];
  try {
    const sfxFiles = await fs.readdir(sfxSrcDir);
    for (const f of sfxFiles) {
      if (!/\.(mp3|wav|ogg)$/i.test(f)) continue;
      await fs.copyFile(path.join(sfxSrcDir, f), path.join(sfxDistDir, f));
      copiedSfxNames.push(`./assets/sfx/${f}`);
    }
  } catch {
    // ignore if assets/sfx missing
  }

  // 3-b. 사전 계산된 채보 통계 JSON 복사
  const precomputedStatsSrc = path.join(ROOT, 'assets', 'chart-stats.json');
  const precomputedStatsDist = path.join(DIST, 'assets', 'chart-stats.json');
  const extraPrecache = [];
  try {
    await fs.copyFile(precomputedStatsSrc, precomputedStatsDist);
    extraPrecache.push('./assets/chart-stats.json');
  } catch {
    // ignore if chart-stats.json missing
  }

  // 4. Service Worker(sw.js)에 핵심 앱 셸만 프리캐시 목록으로 주입 (번들 경량화)
  const precacheList = [
    './',
    cssRelPath,
    jsRelPath,
    './manifest.webmanifest',
    './app-icon.webp',
  ];
  let swSource = await fs.readFile(path.join(ROOT, 'sw.js'), 'utf8');
  const buildId = path.basename(jsRelPath, '.js');
  swSource = swSource
    .replace("'__SHELL_CACHE_NAME__'", `'yumesute-shell-${buildId}'`)
    .replace("'__PRECACHE_URLS__'", JSON.stringify(precacheList));
  await fs.writeFile(path.join(DIST, 'sw.js'), swSource, 'utf8');

  // 5. 정적 호환 파일 생성
  await fs.writeFile(path.join(DIST, '.nojekyll'), '');
  await fs.writeFile(path.join(DIST, '_headers'), buildHeadersContent(), 'utf8');
  await fs.writeFile(path.join(DIST, '_redirects'), REDIRECTS_CONTENT, 'utf8');
  await fs.writeFile(path.join(DIST, 'api-404.json'), '{"error":"not_found"}\n', 'utf8');
  await fs.copyFile(path.join(DIST, 'index.html'), path.join(DIST, '404.html'));

  let bundledSummary = '';
  if (BUNDLE_ASSETS) {
    const res = await bundleLocalGameAssets();
    bundledSummary = `, bundled ${res.copied} local assets from ${res.activeRoot}`;
  }

  console.log(
    `Local static build complete -> ${DIST} (${jsRelPath}, ${cssRelPath}, ${copiedSfxNames.length} SFX clips${bundledSummary})`
  );
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
