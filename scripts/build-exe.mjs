/**
 * Node.js Single Executable Application (SEA) 단독 실행 패키지 빌드 스크립트
 * - dist/ 정적 앱 번들 생성 후 server.mjs와 함께 단일 실행 파일(release/yumesute.exe)로 패키징
 * - Node.js 25.5+ (--build-sea 내장 지원) 필요
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SEA_WORK_DIR = path.join(ROOT, '.sea-build');
const RELEASE_DIR = path.join(ROOT, 'release');

const EXCLUDED_FILES = new Set([
  '_headers',
  '_redirects',
  '.nojekyll',
  '404.html',
  'api-404.json',
  'another.json',
]);

async function collectEmbeddedDistAssets(dir, baseDir = dir, out = {}) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = path.relative(baseDir, abs).replace(/\\/g, '/');
    if (ent.isDirectory()) {
      if (rel === 'master' || rel === 'music') continue;
      await collectEmbeddedDistAssets(abs, baseDir, out);
    } else if (ent.isFile()) {
      if (EXCLUDED_FILES.has(rel)) continue;
      out[rel] = abs;
    }
  }
  return out;
}

async function main() {
  console.log('[1/4] 정적 앱 번들(dist/) 빌드 중...');
  const buildStaticRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'build-static.mjs')],
    { cwd: ROOT, stdio: 'inherit' }
  );
  if (buildStaticRes.status !== 0) {
    throw new Error('scripts/build-static.mjs 실행 실패');
  }

  await fs.rm(SEA_WORK_DIR, { recursive: true, force: true });
  await fs.mkdir(SEA_WORK_DIR, { recursive: true });
  await fs.mkdir(RELEASE_DIR, { recursive: true });

  console.log('[2/4] server.mjs CJS 번들 생성 중...');
  const serverCjsPath = path.join(SEA_WORK_DIR, 'server.cjs');
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server.mjs')],
    bundle: true,
    minify: true,
    platform: 'node',
    format: 'cjs',
    target: ['node20'],
    outfile: serverCjsPath,
  });

  console.log('[3/4] 내장 정적 에셋 수집 및 SEA 설정 생성 중...');
  const assets = await collectEmbeddedDistAssets(DIST);
  const localAssetsRoot = path.join(ROOT, 'local-assets');
  const masterRelKeys = [
    'master/MusicMaster.json',
    'master/LiveMaster.json',
    'master/MusicCourseMaster.json',
    'master/CourseTrophies.json',
    'another.json',
  ];
  for (const relKey of masterRelKeys) {
    const absPath = path.join(localAssetsRoot, relKey);
    try {
      await fs.access(absPath);
      assets[relKey] = absPath;
    } catch {
      // ignore missing optional master file
    }
  }
  const exeName = process.platform === 'win32' ? 'yumesute.exe' : 'yumesute';
  const outExePath = path.join(RELEASE_DIR, exeName);
  await fs.rm(outExePath, { force: true });

  const seaConfigPath = path.join(SEA_WORK_DIR, 'sea-config.json');
  const seaConfig = {
    main: serverCjsPath,
    output: outExePath,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets,
  };
  await fs.writeFile(seaConfigPath, JSON.stringify(seaConfig, null, 2), 'utf8');

  console.log(`[4/4] 단일 실행 파일(${exeName}) 생성 중 (${Object.keys(assets).length}개 에셋 내장)...`);
  const seaRes = spawnSync(process.execPath, [`--build-sea=${seaConfigPath}`], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (seaRes.status !== 0) {
    throw new Error(
      `--build-sea 실행 실패 (Node.js 25.5+ 이상이 필요합니다. 현재 버전: ${process.version})`
    );
  }

  const readmeTxt = `유메스테(ユメステ / Sirius) 로컬 오프라인 단독 실행 패키지
============================================================

1. 실행 방법
   - ${exeName} 파일을 더블클릭하면 로컬 전용 서버(127.0.0.1)가 자동으로 시작되고 기본 브라우저가 열립니다.
   - 별도의 Node.js 설치가 필요하지 않습니다.

2. 게임 에셋 배치 안내
   - master/*.json 및 another.json 은 실행 파일에 기본 내장되어 있습니다.
   - 실제 음원·이미지·채보 파일은 ${exeName} 옆의 local-assets/music/{id}/ 폴더에 배치하세요.
     (커스텀 채보 폴더는 실행 파일 옆 music/{id}/ 에 두면 자동 스캔됩니다.)

3. CLI 옵션
   - ${exeName} --lan            같은 Wi-Fi 모바일 기기 접속 허용 (0.0.0.0)
   - ${exeName} --port 4173      포트 지정 (미지정 시 4173, 사용 중이면 자동 빈 포트 할당)
   - ${exeName} --assets <경로>  게임 에셋 디렉토리 직접 지정
   - ${exeName} --no-open        브라우저 자동 열기 비활성화
`;
  await fs.writeFile(path.join(RELEASE_DIR, 'README-LOCAL.txt'), readmeTxt, 'utf8');

  await fs.rm(SEA_WORK_DIR, { recursive: true, force: true });
  const stat = await fs.stat(outExePath);
  const mb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`Standalone executable ready -> ${outExePath} (${mb} MB)`);
}

main().catch(async (err) => {
  await fs.rm(SEA_WORK_DIR, { recursive: true, force: true }).catch(() => {});
  console.error('[build-exe] 오류:', err?.message || err);
  process.exit(1);
});
