import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  detectLocalAssetStatus,
  detectMusicAssetRoots,
  formatStartupAssetDiagnostics,
} from '../src/local-assets.mjs';

async function withTempDir(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yumesute-assets-test-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function writeDummy(filePath, content = '') {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
}

test('빈 폴더 및 미존재 폴더에서는 에셋 미검출 경고를 반환한다', async () => {
  await withTempDir(async (tmp) => {
    const emptyDir = path.join(tmp, 'empty');
    const missingDir = path.join(tmp, 'does-not-exist');
    await fs.mkdir(emptyDir, { recursive: true });

    const status = await detectLocalAssetStatus({
      assetDirs: [emptyDir, missingDir],
    });
    assert.equal(status.masterDir, null);
    assert.equal(status.music.primaryDir, null);
    assert.equal(status.music.totalUniqueTracks, 0);

    const { warningLines } = formatStartupAssetDiagnostics(status);
    assert.ok(warningLines.some((l) => l.includes('MusicMaster.json')));
    assert.ok(warningLines.some((l) => l.includes('No music asset files')));
  });
});

test('.gitkeep 스켈레톤 및 비허용 파일만 있는 폴더는 실제 에셋으로 오인하지 않는다', async () => {
  await withTempDir(async (tmp) => {
    await writeDummy(path.join(tmp, 'master', 'MusicMaster.json'), '[]');
    await writeDummy(path.join(tmp, 'music', '1', '.gitkeep'), '');
    await writeDummy(path.join(tmp, 'music', '42', '.gitkeep'), '');
    await writeDummy(path.join(tmp, 'music', '42', 'README.md'), 'ignore me');
    await writeDummy(path.join(tmp, 'music', 'non-numeric', '4.txt'), 'ignore me');

    const status = await detectLocalAssetStatus({ assetDirs: [tmp] });
    assert.equal(status.masterDir, tmp);
    assert.equal(status.music.primaryDir, null);
    assert.deepEqual(status.music.skeletonOnlyDirs, [tmp]);

    const { warningLines } = formatStartupAssetDiagnostics(status);
    assert.equal(warningLines.length, 1);
    assert.ok(warningLines[0].includes('Only empty/.gitkeep track folders'));
  });
});

test('1번 곡이 없는 일부 곡(42, 20105)만 배치해도 정상 감지되고 경고가 없다', async () => {
  await withTempDir(async (tmp) => {
    await writeDummy(path.join(tmp, 'master', 'MusicMaster.json'), '[]');
    await writeDummy(path.join(tmp, 'music', '1', '.gitkeep'), '');
    await writeDummy(path.join(tmp, 'music', '42', '4.txt'), '0,0,10,1,2,0,0');
    await writeDummy(path.join(tmp, 'music', '20105', 'cover.webp'), 'webp');

    const status = await detectLocalAssetStatus({ assetDirs: [tmp] });
    assert.equal(status.masterDir, tmp);
    assert.equal(status.music.primaryDir, tmp);
    assert.equal(status.music.totalUniqueTracks, 2);

    const { infoLines, warningLines } = formatStartupAssetDiagnostics(status);
    assert.equal(warningLines.length, 0);
    assert.ok(infoLines.some((l) => l.includes('2 tracks detected')));
  });
});

test('여러 에셋 경로가 존재할 때 우선순위·폴백 경로·중복 제거 총 곡 수를 정확히 보고한다', async () => {
  await withTempDir(async (tmp) => {
    const dirA = path.join(tmp, 'a-skeleton');
    const dirB = path.join(tmp, 'b-primary');
    const dirC = path.join(tmp, 'c-fallback');

    await writeDummy(path.join(dirA, 'master', 'MusicMaster.json'), '[]');
    await writeDummy(path.join(dirA, 'music', '1', '.gitkeep'), '');

    await writeDummy(path.join(dirB, 'music', '10', 'music.mp3'), 'mp3');
    await writeDummy(path.join(dirC, 'music', '10', 'music.mp3'), 'mp3');
    await writeDummy(path.join(dirC, 'music', '25', '3.txt'), 'chart');

    const status = await detectLocalAssetStatus({ assetDirs: [dirA, dirB, dirC] });
    assert.equal(status.masterDir, dirA);
    assert.equal(status.music.primaryDir, dirB);
    assert.equal(status.music.roots.length, 2);
    assert.equal(status.music.totalUniqueTracks, 2);

    const { infoLines, warningLines } = formatStartupAssetDiagnostics(status);
    assert.equal(warningLines.length, 0);
    assert.ok(infoLines.some((l) => l.includes('2 unique tracks across 2 roots')));
    assert.ok(infoLines.some((l) => l.includes('Fallback music:') && l.includes(dirC)));
  });
});

test('외부 에셋 경로(--assets / LOCAL_ASSETS_DIR) 지정 시 누락 및 폴백 경고를 정확히 구분한다', async () => {
  await withTempDir(async (tmp) => {
    const fallback = path.join(tmp, 'fallback');
    await writeDummy(path.join(fallback, 'master', 'MusicMaster.json'), '[]');
    await writeDummy(path.join(fallback, 'music', '77', 'cover_thumb.webp'), 'webp');

    const missingExt = path.join(tmp, 'missing-ext');
    const sMissing = await detectLocalAssetStatus({
      assetDirs: [missingExt, fallback],
      explicitDir: missingExt,
      explicitSource: '--assets',
    });
    const dMissing = formatStartupAssetDiagnostics(sMissing);
    assert.ok(dMissing.warningLines.some((l) => l.includes('--assets') && l.includes('does not exist')));

    const emptyExt = path.join(tmp, 'empty-ext');
    await fs.mkdir(emptyExt, { recursive: true });
    const sEmpty = await detectLocalAssetStatus({
      assetDirs: [emptyExt, fallback],
      explicitDir: emptyExt,
      explicitSource: 'LOCAL_ASSETS_DIR',
    });
    const dEmpty = formatStartupAssetDiagnostics(sEmpty);
    assert.ok(dEmpty.warningLines.some((l) => l.includes('LOCAL_ASSETS_DIR') && l.includes('no master or music assets')));
  });
});

test('SEA 실행 환경에서 내장 마스터 폴백 및 디스크 마스터 오버라이드를 구분한다', async () => {
  await withTempDir(async (tmp) => {
    await writeDummy(path.join(tmp, 'music', '300', 'music.mp3'), 'mp3');
    const sEmbedded = await detectLocalAssetStatus({
      assetDirs: [tmp],
      isSea: true,
      hasEmbeddedMaster: true,
    });
    const dEmbedded = formatStartupAssetDiagnostics(sEmbedded);
    assert.equal(dEmbedded.warningLines.length, 0);
    assert.ok(dEmbedded.infoLines.some((l) => l.includes('embedded (SEA)')));

    const emptyDiskWithMaster = path.join(tmp, 'disk-master-only');
    await writeDummy(path.join(emptyDiskWithMaster, 'master', 'MusicMaster.json'), '[]');
    const sOverride = await detectLocalAssetStatus({
      assetDirs: [emptyDiskWithMaster],
      isSea: true,
      hasEmbeddedMaster: true,
    });
    const dOverride = formatStartupAssetDiagnostics(sOverride);
    assert.ok(dOverride.infoLines.some((l) => l.includes('overrides embedded SEA')));
    assert.ok(dOverride.warningLines.some((l) => l.includes('next to the executable')));
  });
});

test('실제 server.mjs 프로세스가 1번 곡 없는 외부 --assets 폴더(77번 곡만 포함)를 경고 없이 서빙한다', async () => {
  await withTempDir(async (tmp) => {
    const dummyBytes = Buffer.from('DUMMY_WEBP_77');
    await writeDummy(path.join(tmp, 'master', 'MusicMaster.json'), '[]');
    await writeDummy(path.join(tmp, 'master', 'LiveMaster.json'), '[]');
    await writeDummy(path.join(tmp, 'music', '77', 'cover_thumb.webp'), dummyBytes);

    const proc = spawn(process.execPath, ['server.mjs', '--no-open', '--port', '0', '--assets', tmp], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    proc.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });

    try {
      const port = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Server start timeout. stdout=${stdout} stderr=${stderr}`)), 8000);
        const check = () => {
          const m = stdout.match(/Local:\s+http:\/\/127\.0\.0\.1:(\d+)/);
          if (m && stdout.includes('Local music root:')) {
            clearTimeout(timer);
            resolve(Number(m[1]));
          }
        };
        proc.stdout.on('data', check);
        proc.once('exit', (code) => {
          clearTimeout(timer);
          reject(new Error(`Server exited early (${code}). stdout=${stdout} stderr=${stderr}`));
        });
      });

      assert.equal(stderr.includes('[Warning]'), false, `Unexpected warning: ${stderr}`);
      assert.ok(stdout.includes(tmp) && stdout.includes('(1 tracks'), stdout);

      const res = await fetch(`http://127.0.0.1:${port}/api/sirius/music/77/cover_thumb.webp`);
      assert.equal(res.status, 200);
      const body = Buffer.from(await res.arrayBuffer());
      assert.deepEqual(body, dummyBytes);
    } finally {
      proc.kill();
    }

    const roots = await detectMusicAssetRoots([tmp]);
    assert.equal(roots.totalUniqueTracks, 1);
  });
});
