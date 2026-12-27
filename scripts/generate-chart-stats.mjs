/**
 * 사전 채보 통계(assets/chart-stats.json) 생성 스크립트
 * - 로컬 에셋 디렉토리(LOCAL_ASSETS_DIR / local-assets / .pages-assets / .cache/sirius / .r2-staging)에서 전곡 통계 사전 생성
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_OPTIONS } from '../src/config.js';
import {
  analyzeChartPatterns,
  compileChart,
  computeChartDensityStats,
  extractPatternFilterIds,
  parseChartCsv,
} from '../src/parser.js';
import { makeRecordKey } from '../src/profile.js';
import {
  buildAnotherSongs,
  buildCatalogFromMasters,
  splitCatalogAndYaneura,
} from '../src/sirius-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LOCAL_ASSET_DIRS = [
  ...(process.env.LOCAL_ASSETS_DIR ? [path.resolve(process.env.LOCAL_ASSETS_DIR)] : []),
  path.join(ROOT, 'local-assets'),
  path.join(ROOT, '.pages-assets'),
  path.join(ROOT, '.cache', 'sirius'),
  path.join(ROOT, '.r2-staging'),
  path.resolve(ROOT, '..', 'local-assets'),
  path.resolve(ROOT, '..', '.pages-assets'),
];
const OUT_FILE = path.join(ROOT, 'assets', 'chart-stats.json');

async function readJsonFromAssetDirs(relPath) {
  for (const dir of LOCAL_ASSET_DIRS) {
    try {
      const txt = await fs.readFile(path.join(dir, relPath), 'utf8');
      return JSON.parse(txt);
    } catch {
      // try next
    }
  }
  return null;
}

async function readLocalChartCsv(chartUrl) {
  if (!chartUrl) return null;
  const m = String(chartUrl).match(/\/music\/([^/]+)\/([^/?#]+)$/);
  if (!m) return null;
  const rel = path.join('music', m[1], m[2]);
  for (const dir of LOCAL_ASSET_DIRS) {
    try {
      return await fs.readFile(path.join(dir, rel), 'utf8');
    } catch {
      // try next
    }
  }
  return null;
}

async function main() {
  const assetBase = './music';

  const musicList = await readJsonFromAssetDirs(path.join('master', 'MusicMaster.json'));
  const liveList = await readJsonFromAssetDirs(path.join('master', 'LiveMaster.json'));
  const anotherList = (await readJsonFromAssetDirs('another.json')) || [];

  if (!Array.isArray(musicList) || !Array.isArray(liveList)) {
    throw new Error('MusicMaster.json 또는 LiveMaster.json을 찾을 수 없습니다.');
  }

  const masterSongs = buildCatalogFromMasters(musicList, liveList, assetBase);
  const anotherSongs = buildAnotherSongs(anotherList, musicList, assetBase);
  const { songs, yaneuraSongs } = splitCatalogAndYaneura(masterSongs, anotherSongs);
  const allSongs = [...songs, ...yaneuraSongs];

  const tasks = [];
  for (const song of allSongs) {
    for (const d of song.difficulties || []) {
      tasks.push({
        song,
        diff: d,
        chartUrl: d.chartUrl,
      });
    }
  }

  const entries = {};
  let computedCount = 0;
  let missingFiles = 0;
  let cursor = 0;
  const CONCURRENCY = 16;

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) break;
      const { song, diff, chartUrl } = tasks[idx];
      try {
        const csv = await readLocalChartCsv(chartUrl);
        if (!csv) {
          missingFiles += 1;
          continue;
        }
        const compiled = compileChart(parseChartCsv(csv, 0), DEFAULT_OPTIONS);
        if (!compiled || compiled.judgedNoteCount <= 0) continue;

        const density = computeChartDensityStats(compiled, song.durationSec || 0, 36);
        let cTap = 0;
        let cCrit = 0;
        let cFlick = 0;
        let cHold = 0;
        for (const n of compiled.notes) {
          if (n.category === 'flick' || n.category === 'soundPurple') cFlick++;
          else if (n.category === 'hold') cHold++;
          else if (n.category === 'flat') {
            if (n.isCritical) cCrit++;
            else cTap++;
          }
        }
        const patterns = analyzeChartPatterns(compiled, { diffId: diff.id });
        const key = makeRecordKey(song.id, diff.id);
        entries[key] = {
          judgedCount: compiled.judgedNoteCount,
          avgNps: Number((density.avgNps || 0).toFixed(2)),
          peakNps: Number((density.peakNps || 0).toFixed(2)),
          durationSec: Number((song.durationSec || density.lastT || 0).toFixed(1)),
          cTap,
          cCrit,
          cHold,
          cFlick,
          patternIds: extractPatternFilterIds(patterns),
        };
        computedCount += 1;
      } catch {
        missingFiles += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  const payload = {
    v: 4,
    generatedAt: new Date().toISOString(),
    count: computedCount,
    entries,
  };
  const jsonText = JSON.stringify(payload);
  await fs.writeFile(OUT_FILE, jsonText, 'utf8');
  console.log(
    `Generated ${OUT_FILE}: ${computedCount} charts (${(Buffer.byteLength(jsonText) / 1024).toFixed(1)} KB, missing: ${missingFiles})`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
