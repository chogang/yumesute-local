import fs from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_MUSIC_FILES = new Set([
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

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function trackDirHasAllowedAsset(trackDir) {
  try {
    const entries = await fs.readdir(trackDir, { withFileTypes: true });
    return entries.some((ent) => ent.isFile() && ALLOWED_MUSIC_FILES.has(ent.name));
  } catch {
    return false;
  }
}

/**
 * Inspects `<baseDir>/music/<numericId>/` without depending on any specific song ID.
 */
export async function inspectMusicRoot(baseDir) {
  const musicDir = path.join(baseDir, 'music');
  let entries = [];
  try {
    entries = await fs.readdir(musicDir, { withFileTypes: true });
  } catch {
    return {
      dir: baseDir,
      exists: false,
      numericDirCount: 0,
      populatedTrackIds: [],
      sampleTrackId: null,
    };
  }

  const numericIds = entries
    .filter((ent) => ent.isDirectory() && /^[0-9]+$/.test(ent.name))
    .map((ent) => ent.name);

  const populatedTrackIds = [];
  const BATCH_SIZE = 32;
  for (let i = 0; i < numericIds.length; i += BATCH_SIZE) {
    const batch = numericIds.slice(i, i + BATCH_SIZE);
    const flags = await Promise.all(
      batch.map((id) => trackDirHasAllowedAsset(path.join(musicDir, id)))
    );
    for (let j = 0; j < batch.length; j++) {
      if (flags[j]) populatedTrackIds.push(batch[j]);
    }
  }

  return {
    dir: baseDir,
    exists: true,
    numericDirCount: numericIds.length,
    populatedTrackIds,
    sampleTrackId: populatedTrackIds[0] || null,
  };
}

export async function detectMasterAssetRoot(assetDirs = []) {
  for (const baseDir of assetDirs) {
    if (await pathExists(path.join(baseDir, 'master', 'MusicMaster.json'))) {
      return baseDir;
    }
  }
  return null;
}

export async function detectMusicAssetRoots(assetDirs = []) {
  const inspections = await Promise.all(assetDirs.map((dir) => inspectMusicRoot(dir)));
  const roots = [];
  const uniqueIds = new Set();
  const skeletonOnlyDirs = [];

  for (const info of inspections) {
    if (info.populatedTrackIds.length > 0) {
      roots.push({
        dir: info.dir,
        trackCount: info.populatedTrackIds.length,
        sampleTrackId: info.sampleTrackId,
      });
      for (const id of info.populatedTrackIds) {
        uniqueIds.add(id);
      }
    } else if (info.numericDirCount > 0) {
      skeletonOnlyDirs.push(info.dir);
    }
  }

  return {
    primaryDir: roots[0]?.dir || null,
    roots,
    totalUniqueTracks: uniqueIds.size,
    skeletonOnlyDirs,
  };
}

export async function detectLocalAssetStatus({
  assetDirs = [],
  explicitDir = null,
  explicitSource = null,
  isSea = false,
  hasEmbeddedMaster = false,
} = {}) {
  const [masterDir, music] = await Promise.all([
    detectMasterAssetRoot(assetDirs),
    detectMusicAssetRoots(assetDirs),
  ]);

  let explicitDirStatus = null;
  if (explicitDir) {
    const resolved = path.resolve(explicitDir);
    const exists = await pathExists(resolved);
    const hasMaster = exists
      ? await pathExists(path.join(resolved, 'master', 'MusicMaster.json'))
      : false;
    const matchedRoot = music.roots.find((r) => path.resolve(r.dir) === resolved);
    explicitDirStatus = {
      dir: resolved,
      source: explicitSource || 'LOCAL_ASSETS_DIR',
      exists,
      hasMaster,
      trackCount: matchedRoot ? matchedRoot.trackCount : 0,
    };
  }

  return {
    masterDir,
    hasEmbeddedMaster,
    isSea,
    music,
    explicitDirStatus,
    checkedDirs: [...assetDirs],
  };
}

export function formatStartupAssetDiagnostics(status) {
  const infoLines = [];
  const warningLines = [];

  if (status.masterDir) {
    const suffix = status.isSea && status.hasEmbeddedMaster ? ' (overrides embedded SEA)' : '';
    infoLines.push(`  Local master root:  ${status.masterDir}${suffix}`);
  } else if (status.isSea && status.hasEmbeddedMaster) {
    infoLines.push('  Local master root:  embedded (SEA)');
  } else {
    infoLines.push('  Local master root:  not found');
    warningLines.push('  [Warning] master/MusicMaster.json not found in local asset directories.');
  }

  const { roots, totalUniqueTracks, skeletonOnlyDirs, primaryDir } = status.music;
  if (roots.length === 1) {
    infoLines.push(
      `  Local music root:   ${roots[0].dir} (${roots[0].trackCount} tracks detected)`
    );
  } else if (roots.length > 1) {
    infoLines.push(
      `  Local music root:   ${roots[0].dir} (${roots[0].trackCount} tracks; ${totalUniqueTracks} unique tracks across ${roots.length} roots)`
    );
    const fallbacks = roots
      .slice(1)
      .map((r) => `${r.dir} (${r.trackCount})`)
      .join(', ');
    infoLines.push(`  Fallback music:     ${fallbacks}`);
  } else if (skeletonOnlyDirs.length > 0) {
    const placeHint = status.isSea
      ? 'Place actual media/chart files in local-assets/music/{id}/ next to the executable or pass --assets <dir>.'
      : 'Place actual media/chart files in local-assets/music/{id}/ or set --assets <dir> / LOCAL_ASSETS_DIR.';
    warningLines.push(
      `  [Warning] Only empty/.gitkeep track folders were found in ${skeletonOnlyDirs.join(', ')}. ${placeHint}`
    );
  } else {
    const placeHint = status.isSea
      ? 'Place assets in local-assets/music/{id}/ next to the executable or pass --assets <dir>.'
      : 'Place assets in local-assets/music/{id}/ or set --assets <dir> / LOCAL_ASSETS_DIR.';
    warningLines.push(
      `  [Warning] No music asset files were found in any checked directory. ${placeHint}`
    );
  }

  const exp = status.explicitDirStatus;
  if (exp) {
    if (!exp.exists) {
      warningLines.push(
        `  [Warning] Configured ${exp.source} directory does not exist: ${exp.dir}`
      );
    } else if (!exp.hasMaster && exp.trackCount === 0) {
      warningLines.push(
        `  [Warning] Configured ${exp.source} directory has no master or music assets: ${exp.dir}`
      );
    } else if (exp.trackCount === 0 && primaryDir && path.resolve(primaryDir) !== exp.dir) {
      warningLines.push(
        `  [Warning] Configured ${exp.source} directory has no music assets (falling back to ${primaryDir}): ${exp.dir}`
      );
    }
  }

  return { infoLines, warningLines };
}
