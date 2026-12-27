/**
 * 선곡 화면(로비), 필터/정렬/폴더 리스트, 채보·레이트 분석 모달 및 미리듣기 컨트롤러
 */
import {
  CONFIG,
  DEFAULT_OPTIONS,
  DIFF_COLORS,
  NOTE_PALETTES,
} from './config.js';
import { getEffectiveDisplayMs, timeToScaledTime } from './math.js';
import {
  analyzeChartPatterns,
  compileChart,
  computeChartDensityStats,
  extractPatternFilterIds,
  parseChartCsv,
  parseMusicConfig,
} from './parser.js';
import {
  hydrateAndMigrateLevelStatsCache,
  loadLevelStatsCache,
  loadPrecomputedLevelStats,
  saveLevelStatEntry,
  summarizeLevelStats,
} from './level-stats.js';
import {
  getEffectiveChartOffsetMs,
  hydrateChartOffsetsFromIdb,
  initChartOffsetsSyncFallback,
} from './storage-db.js';
import {
  countActiveFilters,
  DEFAULT_LIST_FILTERS,
  filterAndSortSongs,
  formatLevelDisplay,
  getTargetDifficulty,
  groupSongsIntoFolders,
  LEVEL_BOUNDS,
  parseLevelInput,
} from './catalog.js';
import {
  calculateOlivierSeishou,
  calculateSingleChartRate,
  computePlayerStats,
  getAccuracyTier,
  getOlivierGuideBreakdown,
  getRateProgressGuide,
  makeRecordKey,
} from './profile.js';
import { fetchSiriusCatalogAuto } from './sirius-client.js';
import { isSongBookmarkedAnywhere, saveBookmarks } from './bookmarks.js';
import {
  escapeHtml,
  fetchWithTimeout,
  getOptimizedCoverUrl,
  getSongRowThumbUrl,
  supportsLocalBackendApi,
} from './utils.js';
import {
  actions,
  appState,
  applyDiffChipStyle,
  els,
  ensureBuiltinChartsLoaded,
  fetchTextCached,
  formatMmSs,
  getAllCatalogSongsForStats,
  getBadgeLenClass,
  getProjectionModelLabel,
  normalizeLobbyFilters,
  saveLobbySession,
  saveOptions,
  setLaunchStatus,
  sound,
  tr,
} from './state.js';

const levelStatsMap = loadLevelStatsCache();
let lobbyStatsTimer = 0;
let lobbyStatsJobSeq = 0;
let patternScanJobSeq = 0;
let patternScanProgress = null;

function isEligibleForLevelStats(song) {
  return Boolean(song && !song.isLongVersion && !song.isYaneura);
}

function extractCompiledChartMeta(song, diff, compiled) {
  const density = computeChartDensityStats(compiled, song?.durationSec || 0, 36);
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
  const patterns = analyzeChartPatterns(compiled, { diffId: diff?.id });
  return {
    judgedCount: compiled.judgedNoteCount,
    avgNps: density.avgNps,
    peakNps: density.peakNps,
    durationSec: song?.durationSec || density.lastT || 0,
    cTap,
    cCrit,
    cHold,
    cFlick,
    patternIds: extractPatternFilterIds(patterns),
  };
}

function getLevelStatsPoolTargets(diff) {
  if (!diff) return [];
  const poolSongs =
    appState.siriusSongs.length > 0 ? appState.siriusSongs : getAllCatalogSongsForStats();
  const targets = [];
  const seenKeys = new Set();
  for (const s of poolSongs) {
    if (!isEligibleForLevelStats(s)) continue;
    const matched = (s.difficulties || []).find(
      (d) => d.id === diff.id && String(d.level) === String(diff.level)
    );
    if (!matched) continue;
    const key = makeRecordKey(s.id, matched.id);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    targets.push({ key, song: s, diff: matched });
  }
  return targets;
}

function scheduleLobbyStatsFetch(song, diff) {
  clearTimeout(lobbyStatsTimer);
  if (!song || !diff || !isEligibleForLevelStats(song)) return;
  const targets = getLevelStatsPoolTargets(diff);
  const missingNow = targets.filter((t) => !levelStatsMap.has(t.key));
  if (missingNow.length === 0) return;

  const jobId = ++lobbyStatsJobSeq;
  lobbyStatsTimer = setTimeout(async () => {
    await loadPrecomputedLevelStats(levelStatsMap);
    if (jobId !== lobbyStatsJobSeq) return;
    const missing = targets.filter((t) => !levelStatsMap.has(t.key));
    if (missing.length === 0) {
      if (appState.selectedSong?.id === song.id && appState.selectedDiff?.id === diff.id) {
        renderLobbyPreviewWidget();
      }
      return;
    }
    const CONCURRENCY = 4;
    let cursor = 0;
    let done = targets.length - missing.length;
    let dirtySaves = 0;

    const worker = async () => {
      while (jobId === lobbyStatsJobSeq) {
        const idx = cursor++;
        if (idx >= missing.length) break;
        const t = missing[idx];
        try {
          let csv = t.diff.csv || null;
          if (!csv && t.diff.chartUrl) {
            csv = await fetchTextCached(t.diff.chartUrl, 'chart');
          }
          if (csv && jobId === lobbyStatsJobSeq) {
            const compiled = compileChart(parseChartCsv(csv, 0), DEFAULT_OPTIONS);
            if (compiled.judgedNoteCount > 0) {
              const meta = extractCompiledChartMeta(t.song, t.diff, compiled);
              levelStatsMap.set(t.key, meta);
              saveLevelStatEntry(t.key, meta);
              dirtySaves++;
            }
          }
        } catch {
          // ignore single chart failure
        } finally {
          done++;
          if (
            jobId === lobbyStatsJobSeq &&
            appState.selectedSong?.id === song.id &&
            appState.selectedDiff?.id === diff.id &&
            (done === targets.length || done % 6 === 0)
          ) {
            renderLobbyPreviewWidget();
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, missing.length) }, () => worker())
    );
    if (jobId === lobbyStatsJobSeq) {
      if (dirtySaves > 0 && appState.selectedSong?.id === song.id && appState.selectedDiff?.id === diff.id) {
        renderLobbyPreviewWidget();
      }
    }
  }, 320);
}

export async function resolveSongChartData(song, diff) {
  let configCsv = song.musicConfigCsv ?? null;
  const cfgUrl = diff?.configUrl || song.configUrl;
  if (configCsv === null && cfgUrl) {
    try {
      configCsv = await fetchTextCached(cfgUrl, 'config');
    } catch {
      configCsv = '';
    }
  }
  let chartCsv = diff.csv ?? null;
  if (chartCsv === null && diff.chartUrl) {
    chartCsv = await fetchTextCached(diff.chartUrl, 'chart');
  }
  return {
    configCsv: configCsv || '',
    chartCsv: chartCsv || '',
  };
}

/**
 * 서버 API 또는 정적 HTTPS CDN에서 실제 게임 곡 카탈로그 & 로컬 music/ 폴더 로드
 */
export async function loadExternalCatalogs(force = false) {
  appState.siriusLoading = true;
  appState.siriusError = '';
  renderLobby();

  // 1) 로컬 music/ 폴더 스캔 (로컬 개발 서버 환경에서만 요청)
  if (supportsLocalBackendApi()) {
    try {
      const localRes = await fetch('./api/local-music');
      const ct = localRes.headers.get('content-type') || '';
      if (localRes.ok && ct.includes('application/json')) {
        const data = await localRes.json();
        const uploadedOnly = appState.localSongs.filter((s) => s.isUploaded);
        appState.localSongs = [...uploadedOnly, ...(data.songs || [])];
      }
    } catch {
      // 정적 호스팅 환경에서는 로컬 폴더 스캔 생략
    }
  }

  // 2) 실제 게임 카탈로그 + ヤネウラ 번외 채보 (로컬 API -> 정적 HTTPS CDN 자동 폴백 + SWR 백그라운드 갱신)
  if (force || appState.siriusSongs.length === 0) {
    try {
      const { songs, yaneuraSongs } = await fetchSiriusCatalogAuto({
        force,
        onBackgroundUpdate: (fresh) => {
          if (!fresh || (!fresh.songs?.length && !fresh.yaneuraSongs?.length)) return;
          appState.siriusSongs = fresh.songs || [];
          appState.yaneuraSongs = fresh.yaneuraSongs || [];
          renderLobby();
        },
      });
      appState.siriusSongs = songs || [];
      appState.yaneuraSongs = yaneuraSongs || [];
      actions.onCatalogLoaded?.();
    } catch (err) {
      appState.siriusError = tr('lobby.catalogLoadFail', { msg: err.message });
    }
  }

  // 오프라인 폴백: 외부 카탈로그가 비어 있으면 내장 데모 채보 지연 로드
  if (appState.siriusSongs.length === 0 && appState.localSongs.length === 0 && appState.builtinSongs.length === 0) {
    await ensureBuiltinChartsLoaded().catch(() => {});
  }

  // 3) 이전 세션에서 선택한 곡·난이도·스크롤 복원 (또는 기본 첫 곡 선택)
  const pool = getSourceSongs();
  if (!appState.sessionRestored) {
    const savedId = appState.pendingRestoreSession?.songId;
    const savedDiffId = appState.pendingRestoreSession?.diffId;
    const filtered = getFilteredSongList();
    const targetSong =
      (savedId && pool.find((s) => s.id === savedId)) || filtered[0] || pool[0] || null;
    if (targetSong && targetSong.difficulties?.length > 0) {
      const diffs = targetSong.difficulties;
      const targetDiff =
        diffs.find((d) => d.id === savedDiffId) ||
        diffs.find((d) => d.id === appState.activeDifficultyId) ||
        diffs.find((d) => d.id === 3) ||
        diffs[0];
      selectSongAndDiff(targetSong, targetDiff, { deferChartAnalysis: true });
      if (appState.filters.viewMode === 'folder') {
        actions.openSelectedSongFolderAndScroll?.();
      } else {
        appState.pendingScrollToSelected = true;
      }
      appState.pendingScrollBehavior = 'instant';
    }
    appState.sessionRestored = true;
    appState.pendingRestoreSession = null;
    saveLobbySession();
  } else if (force && pool.length > 0) {
    const curId = appState.selectedSong?.id;
    const rebound = (curId && pool.find((s) => s.id === curId)) || pool[0];
    if (rebound && rebound.difficulties?.length > 0) {
      const targetDiff =
        rebound.difficulties.find((d) => d.id === appState.selectedDiff?.id) ||
        rebound.difficulties.find((d) => d.id === appState.activeDifficultyId) ||
        rebound.difficulties[0];
      selectSongAndDiff(rebound, targetDiff);
    }
  }

  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      drawDensityChart(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(actions.refreshAllFastScrollbars);
  appState.siriusLoading = false;
  renderLobby();
}

export function drawDensityChart(
  canvas,
  bins,
  maxNps,
  splitRatios = [],
  hiSpeedRatios = [],
  binBreakdown = null
) {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(100, Math.round(rect.width) || 320);
  const cssH = Math.max(22, Math.round(rect.height) || 76);

  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const compact = cssH < 50;

  // 수평 가이드선
  ctx.strokeStyle = 'rgba(148, 175, 235, 0.12)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    const gy = (cssH * i) / 3;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(cssW, gy);
    ctx.stroke();
  }

  // 변속(HiSpeed) 위치 수직선
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
  ctx.setLineDash([3, 3]);
  for (const r of hiSpeedRatios) {
    const x = r * cssW;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, cssH);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const n = bins.length;
  const scaleMax = Math.max(Number(maxNps) || 0, ...bins, 0);
  if (n === 0 || scaleMax <= 0) return;

  const padTop = compact ? 3 : 14;
  const padBot = compact ? 3 : 6;
  const usableH = Math.max(8, cssH - padTop - padBot);
  const barW = cssW / n;

  for (let i = 0; i < n; i++) {
    if (bins[i] <= 0) continue;
    const ratio = Math.min(1, bins[i] / scaleMax);
    const bh = Math.max(2, ratio * usableH);
    const x = i * barW + 0.5;
    const y = cssH - padBot - bh;
    const w = Math.max(1.2, barW - 1.0);

    const bd = binBreakdown?.[i];
    const total = bd ? bd.tap + bd.crit + bd.hold + bd.flick : 0;
    if (total > 0) {
      let curY = cssH - padBot;
      const segs = [
        ['#ff5ca8', bd.tap],
        ['#fbbf24', bd.crit],
        ['#38bdf8', bd.hold],
        ['#c084fc', bd.flick],
      ].filter(([, cnt]) => cnt > 0);
      for (let s = 0; s < segs.length; s++) {
        const [color, cnt] = segs[s];
        const segH = s === segs.length - 1 ? Math.max(0, curY - y) : bh * (cnt / total);
        if (segH <= 0) continue;
        ctx.fillStyle = color;
        ctx.fillRect(x, curY - segH, w, segH);
        curY -= segH;
      }
    } else {
      if (ratio >= 0.78) ctx.fillStyle = '#ff489c';
      else if (ratio >= 0.48) ctx.fillStyle = '#c084fc';
      else ctx.fillStyle = '#38bdf8';

      ctx.fillRect(x, y, w, bh);
    }
  }

  // 분할선(SplitLine) 전환 점 마커 (하단)
  if (!compact) {
    ctx.fillStyle = '#fde047';
    for (const r of splitRatios) {
      const x = Math.max(2, Math.min(cssW - 2, r * cssW));
      ctx.beginPath();
      ctx.arc(x, cssH - 3, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function localizeOlivierCondition(c) {
  if (!c) return { label: '', current: '-', next: '-', max: '-', isMaxTarget: false };
  if (c.id === 'accuracy') {
    return {
      label: tr('insight.olAccLabel'),
      current: c.hasRecord ? `${c.acc.toFixed(2)}% (${c.accGrade})` : tr('insight.unrecorded'),
      next: c.nextAccBorder
        ? `${c.nextAccBorder.toFixed(2)}% (${c.nextAccGrade})`
        : tr('insight.maxAchieved'),
      max: '100.95% (SSS)',
      isMaxTarget: Boolean(c.isMaxTarget),
    };
  }
  if (c.id === 'lamp') {
    return {
      label: tr('insight.olLampLabel'),
      current: c.lampCurrentKey === 'notCleared' ? tr('insight.notCleared') : c.lampCurrentKey,
      next: c.lampNextKey || tr('insight.maxAchieved'),
      max: 'AP',
      isMaxTarget: Boolean(c.isMaxTarget),
    };
  }
  if (c.id === 'precision') {
    return {
      label: tr('insight.olPrecLabel'),
      current:
        c.nonPP !== null && c.nonPP !== undefined
          ? tr('insight.countUnit', { n: c.nonPP })
          : tr('insight.unrecorded'),
      next:
        c.nextNonPPThreshold !== null && c.nextNonPPThreshold !== undefined
          ? tr('insight.countOrLess', { n: c.nextNonPPThreshold })
          : tr('insight.maxAchieved'),
      max: tr('insight.countOrLess', { n: 10 }),
      isMaxTarget: Boolean(c.isMaxTarget),
    };
  }
  return {
    label: c.label,
    current: c.current,
    next: c.next,
    max: c.max,
    isMaxTarget: c.next === '최대 달성',
  };
}

const LOBBY_PREVIEW_MODES = ['chart', 'rating', 'stats'];

function normalizeLobbyPreviewMode(mode) {
  if (mode === 'rating') return 'rating';
  if (mode === 'stats') return 'stats';
  return 'chart';
}

function applyLobbyPreviewSlideTransform(dragOffsetPx = 0, isDragging = false) {
  const el = els.lobbyPreviewWidget;
  if (!el) return;
  const mode = normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget);
  const idx = LOBBY_PREVIEW_MODES.indexOf(mode);
  const track = el.querySelector('.lpw-track');
  if (track) {
    track.classList.toggle('is-dragging', isDragging);
    const pct = (-idx * 100) / LOBBY_PREVIEW_MODES.length;
    track.style.transform = `translate3d(calc(${pct}% + ${dragOffsetPx}px), 0, 0)`;
  }
  el.querySelectorAll('.lpw-dot').forEach((dot) => {
    const active = dot.dataset.lpwSlide === mode;
    dot.classList.toggle('active', active);
    dot.setAttribute('aria-pressed', String(active));
  });
}

function setLobbyPreviewMode(nextMode, { persist = true } = {}) {
  const normalized = normalizeLobbyPreviewMode(nextMode);
  if (appState.options.LobbyPreviewWidget !== normalized) {
    appState.options.LobbyPreviewWidget = normalized;
    if (persist) saveOptions(appState.options);
  }
  applyLobbyPreviewSlideTransform(0, false);
  if (normalized === 'stats') {
    scheduleLobbyStatsFetch(appState.selectedSong, appState.selectedDiff);
  }
}

export function renderLobbyPreviewWidget() {
  const el = els.lobbyPreviewWidget;
  if (!el) return;
  const mode = normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget);
  const song = appState.selectedSong;
  const diff = appState.selectedDiff;

  if (!song || !diff) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  el.classList.remove('hidden');

  const ins = appState.lastCompiledInsight;
  const patternTagsHtml =
    ins && Array.isArray(ins.patterns) && ins.patterns.length > 0
      ? ins.patterns
          .map(
            (tag) =>
              `<span class="lpw-tag-pill is-${escapeHtml(tag.tone)}">${escapeHtml(
                tr(tag.labelKey, tag.params || {})
              )}</span>`
          )
          .join('')
      : `<span class="lpw-tag-pill is-muted">${escapeHtml(tr('insight.tagStandard'))}</span>`;

  const chartSlideHtml = !ins
    ? `<div class="lpw-empty">${tr('insight.analyzing')}</div>`
    : `
      <div class="lpw-chart-row">
        <canvas id="lobbyMiniDensityCanvas" class="lpw-canvas" aria-hidden="true"></canvas>
        <div class="lpw-chart-stats">
          <div class="lpw-stat-top tnum">
            <span>${escapeHtml(tr('insight.shortNotes'))} <strong>${ins.judgedCount}</strong></span>
            <span>${escapeHtml(tr('insight.avg'))} <strong>${ins.avgNps.toFixed(1)}</strong></span>
            <span>PEAK <strong>${ins.peakNps.toFixed(1)}</strong></span>
          </div>
          <div class="lpw-pattern-tags">
            ${patternTagsHtml}
          </div>
        </div>
      </div>
    `;

  const internalLv = parseLevelInput(diff.level) ?? Number(diff.rawLevel) ?? 0;
  const isOlivier = diff.id === 5 || internalLv >= 90;
  const savedRec = appState.profile.records[makeRecordKey(song.id, diff.id)];

  let ratingSlideHtml = '';
  if (song.isLongVersion || song.isYaneura) {
    const reason = song.isYaneura ? tr('common.yaneuraReason') : 'Long Ver.';
    const targetName = isOlivier ? tr('common.starTerm') : 'RATE';
    ratingSlideHtml = `
      <div class="lpw-rating-muted">
        ${tr('insight.excludedShort', { reason, target: targetName })}
      </div>
    `;
  } else if (isOlivier) {
    const guide = getOlivierGuideBreakdown(internalLv, savedRec);
    const nextCond = guide.conditions.find((c) => !c.isMaxTarget);
    const nextLoc = nextCond ? localizeOlivierCondition(nextCond) : null;
    const nextStr = nextLoc
      ? `${nextLoc.label} ${nextLoc.next} (+♪${nextCond.gain})`
      : tr('insight.maxAchieved');
    ratingSlideHtml = `
      <div class="lpw-rating-grid tnum">
        <div class="lpw-rg-cell">
          <span>♪ OLIVIER ${diff.level}</span>
          <strong>♪ ${guide.earned} / ${guide.max} (${guide.percent.toFixed(1)}%)</strong>
        </div>
        <div class="lpw-rg-cell">
          <span>${tr('insight.nextGoal')}</span>
          <strong>${nextStr}</strong>
        </div>
      </div>
    `;
  } else {
    const stats = computePlayerStats(appState.profile, getAllCatalogSongsForStats());
    const cutline = stats.top30.length >= 30 ? stats.top30[29].computedRate : 0;
    const g = getRateProgressGuide(
      internalLv,
      savedRec?.bestAccuracy || 0,
      Boolean(savedRec?.cleared),
      cutline
    );
    const nextRankStr = g.nextRank
      ? `${g.nextRank.grade} ${g.nextRank.acc.toFixed(2)}% (+${g.nextRank.deltaSingle.toFixed(2)})`
      : tr('insight.maxRate', { max: g.maxRate.toFixed(2) });
    const stepStr = !g.hasRecord
      ? g.nextStepRate !== null
        ? `80.00% → ${g.nextStepRate.toFixed(2)}`
        : tr('insight.maxReached')
      : g.accToNext001 !== null
        ? `+${g.accToNext001.toFixed(4)}% → ${g.nextStepRate.toFixed(2)}`
        : tr('insight.maxReached');
    ratingSlideHtml = `
      <div class="lpw-rating-grid tnum">
        <div class="lpw-rg-cell">
          <span>${tr('insight.nextRank')}</span>
          <strong>${nextRankStr}</strong>
        </div>
        <div class="lpw-rg-cell">
          <span>${tr('insight.step001Rate', { cut: cutline.toFixed(2) })}</span>
          <strong>${stepStr}</strong>
        </div>
      </div>
    `;
  }

  let statsSlideHtml = '';
  if (!isEligibleForLevelStats(song)) {
    const reason = song.isYaneura ? tr('common.yaneuraReason') : 'Long Ver.';
    statsSlideHtml = `
      <div class="lpw-rating-muted">
        ${tr('insight.excludedShort', { reason, target: tr('insight.tabStats') })}
      </div>
    `;
  } else {
    const targets = getLevelStatsPoolTargets(diff);
    const entries = [];
    for (const t of targets) {
      const cached = levelStatsMap.get(t.key);
      if (cached) entries.push({ key: t.key, title: t.song.title, ...cached });
    }
    const curKey = makeRecordKey(song.id, diff.id);
    const summary = summarizeLevelStats(entries, curKey);
    if (summary.notes?.rank != null && summary.avgNps?.rank != null && summary.peakNps?.rank != null) {
      const mN = summary.notes;
      const mA = summary.avgNps;
      const mP = summary.peakNps;
      const nCls = mN.current >= mN.mean ? 'stat-above' : 'stat-below';
      const aCls = mA.current >= mA.mean ? 'stat-above' : 'stat-below';
      const pCls = mP.current >= mP.mean ? 'stat-above' : 'stat-below';
      const dN = Math.round(mN.deltaPct || 0);
      const dA = Math.round(mA.deltaPct || 0);
      const dP = Math.round(mP.deltaPct || 0);
      statsSlideHtml = `
        <div class="lpw-stats-grid tnum">
          <div class="lpw-rg-cell">
            <span>${escapeHtml(tr('insight.statNotes'))}</span>
            <strong class="${nCls}">#${mN.rank} (${dN >= 0 ? '+' : ''}${dN}%)</strong>
          </div>
          <div class="lpw-rg-cell">
            <span>${escapeHtml(tr('insight.statAvgNps'))}</span>
            <strong class="${aCls}">#${mA.rank} (${dA >= 0 ? '+' : ''}${dA}%)</strong>
          </div>
          <div class="lpw-rg-cell">
            <span>${escapeHtml(tr('insight.statPeakNps'))}</span>
            <strong class="${pCls}">#${mP.rank} (${dP >= 0 ? '+' : ''}${dP}%)</strong>
          </div>
        </div>
      `;
    } else if (mode === 'stats') {
      statsSlideHtml = `<div class="lpw-rating-muted">${escapeHtml(
        tr('insight.levelStatsLoading', { done: entries.length, total: Math.max(1, targets.length) })
      )}</div>`;
      scheduleLobbyStatsFetch(song, diff);
    } else {
      statsSlideHtml = `<div class="lpw-rating-muted">${escapeHtml(tr('insight.statsTapHint'))}</div>`;
    }
  }

  const activeIdx = LOBBY_PREVIEW_MODES.indexOf(mode);
  const trackPct = (-activeIdx * 100) / LOBBY_PREVIEW_MODES.length;
  el.innerHTML = `
    <div class="lpw-dots" role="group" aria-label="위젯 전환">
      <button type="button" class="lpw-dot${mode === 'chart' ? ' active' : ''}" data-lpw-slide="chart" aria-label="${tr('insight.prefChart')}" aria-pressed="${mode === 'chart'}"></button>
      <button type="button" class="lpw-dot${mode === 'rating' ? ' active' : ''}" data-lpw-slide="rating" aria-label="${tr('insight.prefRating')}" aria-pressed="${mode === 'rating'}"></button>
      <button type="button" class="lpw-dot${mode === 'stats' ? ' active' : ''}" data-lpw-slide="stats" aria-label="${tr('insight.prefStats')}" aria-pressed="${mode === 'stats'}"></button>
    </div>
    <div class="lpw-track" style="transform: translate3d(calc(${trackPct}% + 0px), 0, 0)">
      <div class="lpw-slide" data-slide="chart">${chartSlideHtml}</div>
      <div class="lpw-slide" data-slide="rating">${ratingSlideHtml}</div>
      <div class="lpw-slide" data-slide="stats">${statsSlideHtml}</div>
    </div>
  `;

  if (ins) {
    const miniCanvas = document.getElementById('lobbyMiniDensityCanvas');
    requestAnimationFrame(() => {
      drawDensityChart(
        miniCanvas,
        ins.bins,
        ins.peakNps,
        ins.splitRatios,
        ins.hiSpeedRatios,
        ins.binBreakdown
      );
    });
  }
}

export function drawRateCurveChart(canvas, data) {
  if (!canvas || !data) return;
  const { level, currentAcc = 0, cleared = false, cutline = 0, guide = null } = data;
  const L = Number(level);
  if (!Number.isFinite(L) || L <= 0 || L >= 90) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(220, Math.round(rect.width) || 360);
  const cssH = Math.max(100, Math.round(rect.height) || 140);

  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const padL = 38;
  const padR = 14;
  const padT = 16;
  const padB = 22;
  const plotW = Math.max(60, cssW - padL - padR);
  const plotH = Math.max(40, cssH - padT - padB);

  const breakpoints = [80, 90, 95, 98, 100, 100.5, 100.75, 100.95, 101];
  const xStops = [0, 0.10, 0.20, 0.32, 0.46, 0.62, 0.77, 0.91, 1.0];

  const accToX = (acc) => {
    const a = Math.max(80, Math.min(101, Number(acc) || 80));
    for (let i = 0; i < breakpoints.length - 1; i++) {
      const a0 = breakpoints[i];
      const a1 = breakpoints[i + 1];
      if (a <= a1 || i === breakpoints.length - 2) {
        const t = (a - a0) / Math.max(1e-6, a1 - a0);
        const rx = xStops[i] + t * (xStops[i + 1] - xStops[i]);
        return padL + rx * plotW;
      }
    }
    return padL + plotW;
  };

  const minRateRaw = calculateSingleChartRate(L, 80, true);
  const maxRateRaw = calculateSingleChartRate(L, 101, true);
  const yPad = Math.max(0.4, (maxRateRaw - minRateRaw) * 0.08);
  const yMin = Math.max(0, minRateRaw - yPad * 0.5);
  const yMax = maxRateRaw + yPad;
  const rateToY = (r) => padT + plotH - ((r - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  // 가로 기준선 + Y축 레이트 눈금
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.font = '600 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let g = 0; g <= 3; g++) {
    const gy = padT + (plotH * g) / 3;
    const rVal = yMax - ((yMax - yMin) * g) / 3;
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
    ctx.stroke();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.5)';
    ctx.fillText(rVal.toFixed(1), padL - 5, gy);
  }

  // 현재 구간 하이라이트 밴드
  const bracketStr = guide?.bracketLabel || '';
  const mBracket = bracketStr.match(/([\d.]+)~([\d.]+)/);
  if (mBracket) {
    const b0 = Number(mBracket[1]);
    const b1 = Number(mBracket[2]);
    const bx0 = accToX(b0);
    const bx1 = accToX(b1);
    ctx.fillStyle = 'rgba(244, 114, 182, 0.14)';
    ctx.fillRect(bx0, padT, Math.max(2, bx1 - bx0), plotH);
    ctx.strokeStyle = 'rgba(244, 114, 182, 0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(bx0, padT);
    ctx.lineTo(bx0, padT + plotH);
    ctx.moveTo(bx1, padT);
    ctx.lineTo(bx1, padT + plotH);
    ctx.stroke();
  }

  // TOP 30 컷라인
  if (cutline > yMin && cutline < yMax) {
    const cy = rateToY(cutline);
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, cy);
    ctx.lineTo(padL + plotW, cy);
    ctx.stroke();
    ctx.restore();
    ctx.font = '700 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#fde68a';
    ctx.fillText(`${tr('insight.graphCut')} ${cutline.toFixed(2)}`, padL + plotW - 2, cy - 2);
  }

  // 곡선 아래 영역 채움 + 메인 레이트 곡선
  const pts = breakpoints.map((a) => ({
    acc: a,
    rate: calculateSingleChartRate(L, a, true),
    x: accToX(a),
    y: rateToY(calculateSingleChartRate(L, a, true)),
  }));

  const areaGrad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  areaGrad.addColorStop(0, 'rgba(244, 114, 182, 0.28)');
  areaGrad.addColorStop(1, 'rgba(56, 189, 248, 0.03)');
  ctx.beginPath();
  ctx.moveTo(pts[0].x, padT + plotH);
  for (const pt of pts) ctx.lineTo(pt.x, pt.y);
  ctx.lineTo(pts[pts.length - 1].x, padT + plotH);
  ctx.closePath();
  ctx.fillStyle = areaGrad;
  ctx.fill();

  const lineGrad = ctx.createLinearGradient(padL, 0, padL + plotW, 0);
  lineGrad.addColorStop(0, '#38bdf8');
  lineGrad.addColorStop(0.5, '#a78bfa');
  lineGrad.addColorStop(1, '#f472b6');
  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < pts.length; i++) {
    if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
    else ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.stroke();

  for (const pt of pts) {
    ctx.fillStyle = 'rgba(248, 250, 252, 0.55)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 현재 달성률 포인트
  if (cleared && currentAcc >= 80) {
    const cAcc = Math.min(101, currentAcc);
    const cRate = calculateSingleChartRate(L, cAcc, true);
    const cx = accToX(cAcc);
    const cy = rateToY(cRate);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 목표 포인트 강조 (다음 랭크)
  if (guide?.nextRank) {
    const gAcc = guide.nextRank.acc;
    const gRate = guide.nextRank.targetRate;
    const gx = accToX(gAcc);
    const gy = rateToY(gRate);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.30)';
    ctx.beginPath();
    ctx.arc(gx, gy, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(gx, gy, 4.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    const goalTxt = `${tr('insight.graphTarget')} ${guide.nextRank.grade} (${gRate.toFixed(2)})`;
    ctx.font = '700 10px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
    ctx.textBaseline = 'bottom';
    const alignRight = gx > padL + plotW * 0.68;
    ctx.textAlign = alignRight ? 'right' : 'left';
    const labelX = alignRight ? gx - 7 : gx + 7;
    const labelY = Math.max(padT + 11, gy - 5);
    ctx.fillStyle = '#fde68a';
    ctx.fillText(goalTxt, labelX, labelY);
  }

  // 하단 X축 눈금
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  const tickValues = cssW < 360 ? [80, 95, 98, 100, 100.5, 101] : breakpoints;
  ctx.font = '600 9px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(226, 232, 240, 0.62)';
  const lastIdx = tickValues.length - 1;
  const lastTx = accToX(tickValues[lastIdx]);
  let prevRightEdge = -Infinity;
  for (let i = 0; i < tickValues.length; i++) {
    const a = tickValues[i];
    const tx = accToX(a);
    const lbl = a === 101 ? '101%' : String(a);
    const lblW = ctx.measureText(lbl).width;
    const align = i === 0 ? 'left' : i === lastIdx ? 'right' : 'center';
    const leftEdge = align === 'left' ? tx : align === 'right' ? tx - lblW : tx - lblW * 0.5;
    const rightEdge = leftEdge + lblW;
    // 인접 눈금 또는 우측 끝(101%)과 겹치면 중간 눈금 생략
    if (i > 0 && i < lastIdx) {
      if (leftEdge < prevRightEdge + 6 || rightEdge > lastTx - ctx.measureText('101%').width - 6) {
        continue;
      }
    }
    ctx.textAlign = align;
    ctx.fillText(lbl, tx, padT + plotH + 5);
    prevRightEdge = rightEdge;
  }
}

function renderInsightExcludedHtml(reason, targetName) {
  return `<p class="insight-excluded-text">${escapeHtml(
    tr('insight.excludedFrom', { reason, target: targetName })
  )}</p>`;
}

export function renderChartInsight(song, diff, compiled) {
  if (els.insightSongSub && song && diff) {
    els.insightSongSub.textContent = `${song.title} · ${diff.name} Lv.${diff.level}`;
  }

  if (!compiled || !compiled.notes || compiled.notes.length === 0) {
    appState.lastCompiledInsight = null;
    appState.lastRateCurveData = null;
    if (els.insightStatDur) els.insightStatDur.textContent = '--:--';
    if (els.insightStatNotes) els.insightStatNotes.textContent = '-';
    if (els.insightStatAvgNps) els.insightStatAvgNps.textContent = '-.- NPS';
    if (els.insightStatPeakNps) els.insightStatPeakNps.textContent = '-.- NPS';
    els.insightNoteChips.innerHTML = '';
    if (els.insightPatternTags) els.insightPatternTags.innerHTML = '';
    els.insightTargetGrid.innerHTML = '';
    els.rateCurveSection?.classList.add('hidden');
    renderLobbyPreviewWidget();
    return;
  }

  const judgedNotes = compiled.notes.filter((n) => n.isJudged);
  const { bins, binBreakdown, peakNps, avgNps, lastT, histStart, histSpan } = computeChartDensityStats(
    compiled,
    song?.durationSec || 0,
    36
  );

  const splitRatios = (compiled.splitLines || [])
    .map((sp) => (sp.startTime - histStart) / histSpan)
    .filter((r) => r >= 0 && r <= 1);
  const hiSpeedRatios = (compiled.timeScales || [])
    .slice(1)
    .map((ts) => (ts.time - histStart) / histSpan)
    .filter((r) => r >= 0 && r <= 1);

  // 노트 유형 집계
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

  const patterns = analyzeChartPatterns(compiled, { diffId: diff?.id });
  if (song && diff && judgedNotes.length > 0) {
    levelStatsMap.set(makeRecordKey(song.id, diff.id), {
      judgedCount: judgedNotes.length,
      avgNps,
      peakNps,
      durationSec: song.durationSec || lastT || 0,
      cTap,
      cCrit,
      cHold,
      cFlick,
      patternIds: extractPatternFilterIds(patterns),
    });
  }

  appState.lastCompiledInsight = {
    songId: song?.id || null,
    diffId: diff?.id || null,
    bins,
    binBreakdown,
    peakNps,
    avgNps,
    judgedCount: judgedNotes.length,
    cTap,
    cCrit,
    cFlick,
    cHold,
    splitRatios,
    hiSpeedRatios,
    patterns,
  };
  if (els.insightStatDur) els.insightStatDur.textContent = formatMmSs(song.durationSec || lastT);
  if (els.insightStatNotes) els.insightStatNotes.textContent = String(judgedNotes.length);
  if (els.insightStatAvgNps) els.insightStatAvgNps.textContent = `${avgNps.toFixed(1)} NPS`;
  if (els.insightStatPeakNps) els.insightStatPeakNps.textContent = `${peakNps.toFixed(1)} NPS`;
  drawDensityChart(els.densityCanvas, bins, peakNps, splitRatios, hiSpeedRatios, binBreakdown);

  const chips = [
    `<span class="note-stat-chip tap">TAP ${cTap}</span>`,
    `<span class="note-stat-chip crit">CRIT ${cCrit}</span>`,
    `<span class="note-stat-chip hold">HOLD ${cHold}</span>`,
    `<span class="note-stat-chip flick">FLICK ${cFlick}</span>`,
  ];
  if (compiled.splitLines.length > 0) {
    chips.push(`<span class="note-stat-chip gimmick">SPLIT ${compiled.splitLines.length}</span>`);
  }
  if (compiled.timeScales.length > 1) {
    chips.push(`<span class="note-stat-chip gimmick">HiSpeed ${compiled.timeScales.length - 1}</span>`);
  }
  els.insightNoteChips.innerHTML = chips.join('');

  if (els.insightPatternTags) {
    els.insightPatternTags.innerHTML =
      patterns.length > 0
        ? patterns
            .map(
              (tag) =>
                `<span class="pattern-tag-badge is-${escapeHtml(tag.tone)}">${escapeHtml(
                  tr(tag.labelKey, tag.params || {})
                )}</span>`
            )
            .join('')
        : `<span class="pattern-tag-badge is-muted">${escapeHtml(tr('insight.tagStandard'))}</span>`;
  }

  if (
    els.chartInsightModal &&
    !els.chartInsightModal.classList.contains('hidden') &&
    appState.activeInsightTab === 'stats'
  ) {
    actions.renderLevelStatsTab?.();
  }

  // 목표별 단곡 레이트 분석 가이드 또는 OLIVIER ★星章 3조건 가이드
  const internalLv = parseLevelInput(diff.level) ?? Number(diff.rawLevel) ?? 0;
  const isOlivier = diff.id === 5 || internalLv >= 90;
  const stats = computePlayerStats(appState.profile, getAllCatalogSongsForStats());
  const savedRec = appState.profile.records[makeRecordKey(song.id, diff.id)];
  if (els.btnInsightRatingTab) {
    els.btnInsightRatingTab.textContent = isOlivier ? tr('insight.tabStar') : tr('insight.tabRate');
  }

  const ratingHead = els.insightTargetTitle?.closest('.insight-target-head');
  const ratingPane = els.insightTargetGrid?.closest('[data-insight-pane]');
  if (song.isLongVersion || song.isYaneura) {
    appState.lastRateCurveData = null;
    els.rateCurveSection?.classList.add('hidden');
    ratingHead?.classList.add('hidden');
    ratingPane?.classList.add('is-excluded');
    const reason = song.isYaneura ? tr('common.yaneuraReason') : 'Long Ver.';
    const targetName = isOlivier ? tr('common.starTerm') : 'RATE';
    els.insightTargetGrid.innerHTML = renderInsightExcludedHtml(reason, targetName);
  } else if (isOlivier) {
    ratingHead?.classList.remove('hidden');
    ratingPane?.classList.remove('is-excluded');
    appState.lastRateCurveData = null;
    els.rateCurveSection?.classList.add('hidden');
    const guide = getOlivierGuideBreakdown(internalLv, savedRec);
    els.insightTargetTitle.textContent = tr('insight.starGuideTitle', { lv: diff.level });
    els.insightCutlineTag.textContent = tr('insight.maxStarLabel', { max: guide.max });
    const cardsHtml = guide.conditions
      .map((c) => {
        const loc = localizeOlivierCondition(c);
        const gainBadge =
          loc.isMaxTarget
            ? `<span class="sg-cond-gain">${tr('insight.maxAchieved')}</span>`
            : c.gain > 0
            ? `<span class="sg-cond-gain">+♪${c.gain} (+${c.gainPct.toFixed(1)}%)</span>`
            : `<span class="sg-cond-gain">${tr('insight.nextGoal')}</span>`;
        return `
          <div class="sg-cond-card">
            <div class="sg-cond-top">
              <span class="sg-cond-title">${loc.label}</span>
              ${gainBadge}
            </div>
            <div class="sg-cond-cols">
              <div class="sg-col"><small>${tr('insight.currentBracket')}</small><span class="${c.done ? 'done' : ''}">${loc.current}</span></div>
              <div class="sg-col"><small>${tr('insight.nextGoal')}</small><span>${loc.next}</span></div>
              <div class="sg-col"><small>MAX</small><span>${loc.max}</span></div>
            </div>
          </div>
        `;
      })
      .join('');
    els.insightTargetGrid.innerHTML = `
      <div class="seishou-guide-table">
        <div class="sg-head-bar">
          <span>${tr('insight.currentEarnedStar')}</span>
          <strong>♪ ${guide.earned} / ${guide.max} (${guide.percent.toFixed(1)}%)${guide.isMax ? ` · ${tr('insight.theoryTag')}` : ''}</strong>
        </div>
        ${cardsHtml}
      </div>
    `;
  } else {
    ratingHead?.classList.remove('hidden');
    ratingPane?.classList.remove('is-excluded');
    const cutline = stats.top30.length >= 30 ? stats.top30[29].computedRate : 0;
    const g = getRateProgressGuide(
      internalLv,
      savedRec?.bestAccuracy || 0,
      Boolean(savedRec?.cleared),
      cutline
    );

    els.insightTargetTitle.textContent = tr('insight.rateGuideTitle', { lv: internalLv });
    els.insightCutlineTag.textContent = tr('insight.cutline', { cut: cutline.toFixed(2) });

    appState.lastRateCurveData = {
      level: internalLv,
      currentAcc: savedRec?.bestAccuracy || 0,
      cleared: Boolean(savedRec?.cleared),
      cutline,
      guide: g,
    };
    els.rateCurveSection?.classList.remove('hidden');
    if (els.rateCurveRangeBar) {
      const rangeText = g.bracketLabel || (g.hasRecord ? '< 80.00%' : tr('insight.unrecorded'));
      els.rateCurveRangeBar.innerHTML = `
        <span>${tr('insight.graphRangeLabel')}: <strong>${rangeText}</strong></span>
        <span class="rate-curve-legend">
          <span><i class="rc-dot is-cur" aria-hidden="true"></i>${tr('insight.graphCurrent')}</span>
          <span><i class="rc-dot is-goal" aria-hidden="true"></i>${tr('insight.graphTarget')}</span>
        </span>
      `;
    }
    if (appState.activeInsightTab === 'rating') {
      requestAnimationFrame(() => {
        drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
      });
    }

    const nextRankHtml = g.nextRank
      ? `<strong>${g.nextRank.grade} (${g.nextRank.acc.toFixed(2)}%) → <span class="rg-accent">+${g.nextRank.deltaSingle.toFixed(2)}</span></strong>`
      : `<strong><span class="rg-accent">${tr('insight.maxRate', { max: g.maxRate.toFixed(2) })}</span></strong>`;

    const per001Html =
      g.accPer001 > 0
        ? `<strong>${g.accPer001.toFixed(4)}% → +0.01</strong>`
        : `<strong>-</strong>`;

    const remainHtml = !g.hasRecord
      ? g.nextStepRate !== null
        ? `<strong>80.00% <span class="rg-accent">(→ ${g.nextStepRate.toFixed(2)})</span></strong>`
        : `<strong><span class="rg-accent">${tr('insight.maxReached')}</span></strong>`
      : g.accToNext001 !== null
        ? `<strong>+${g.accToNext001.toFixed(4)}% <span class="rg-accent">(→ ${g.nextStepRate.toFixed(2)})</span></strong>`
        : `<strong><span class="rg-accent">${tr('insight.maxReached')}</span></strong>`;

    els.insightTargetGrid.innerHTML = `
      <div class="rate-guide-cards">
        <div class="rg-row">
          <span>${tr('insight.nextRank')}</span>
          ${nextRankHtml}
        </div>
        <div class="rg-row">
          <span>${tr('insight.currentBracket')}</span>
          ${per001Html}
        </div>
        <div class="rg-row">
          <span>${tr('insight.remain001')}</span>
          ${remainHtml}
        </div>
      </div>
    `;
  }

  // 미리듣기 버튼 상태 동기화 (로컬 API 또는 정적 CDN URL 모두 지원)
  const previewUrl =
    song.previewUrl ||
    (song.musicId ? `./api/sirius/music/${song.musicId}/musicpreview.mp3` : null);
  els.btnPreviewAudio.disabled = !previewUrl;
  els.btnPreviewAudio.dataset.previewUrl = previewUrl || '';
  renderLobbyPreviewWidget();
}

function getSongPreviewUrl(song) {
  if (!song || song.missingRemoteMedia) return null;
  return (
    song.previewUrl ||
    (song.musicId ? `./api/sirius/music/${song.musicId}/musicpreview.mp3` : null)
  );
}

function setPreviewAudioBtnState(playing) {
  els.btnPreviewAudio.classList.toggle('playing', playing);
  if (els.btnPreviewAudioText) {
    els.btnPreviewAudioText.textContent = playing ? tr('lobby.playing') : tr('lobby.preview');
  }
}

let previewDebounceTimer = 0;

export function stopLobbyPreviewUI() {
  clearTimeout(previewDebounceTimer);
  previewDebounceTimer = 0;
  sound.stopPreview();
  appState.currentPreviewUrl = null;
  appState.pendingAutoPreviewUrl = null;
  setPreviewAudioBtnState(false);
}

export async function autoPlayPreviewForSong(song, forceRestart = false, { immediate = false } = {}) {
  clearTimeout(previewDebounceTimer);
  previewDebounceTimer = 0;
  const url = getSongPreviewUrl(song);
  els.btnPreviewAudio.disabled = !url;
  els.btnPreviewAudio.dataset.previewUrl = url || '';

  if (!url) {
    stopLobbyPreviewUI();
    return;
  }

  if (
    appState.screen !== 'lobby' ||
    !sound.enabled ||
    appState.previewUserMuted ||
    (typeof document !== 'undefined' && document.hidden)
  ) {
    sound.stopPreview();
    appState.currentPreviewUrl = null;
    setPreviewAudioBtnState(false);
    return;
  }

  if (
    !forceRestart &&
    appState.currentPreviewUrl === url &&
    els.btnPreviewAudio.classList.contains('playing')
  ) {
    return;
  }

  const startNow = async () => {
    const getExpectedUrl = () =>
      getSongPreviewUrl(appState.lobbyMode === 'course' ? appState.coursePreviewSong : appState.selectedSong);
    if (getExpectedUrl() !== url || appState.screen !== 'lobby') {
      return;
    }
    if (!sound.enabled || appState.previewUserMuted || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }
    appState.currentPreviewUrl = null;
    appState.pendingAutoPreviewUrl = null;

    const ok = await sound.startPreview(
      url,
      () => {
        if (appState.currentPreviewUrl === url) {
          appState.currentPreviewUrl = null;
          setPreviewAudioBtnState(false);
        }
      },
      true
    );

    if (getExpectedUrl() !== url || appState.screen !== 'lobby') {
      return;
    }

    if (ok) {
      appState.currentPreviewUrl = url;
      appState.pendingAutoPreviewUrl = null;
      setPreviewAudioBtnState(true);
    } else {
      appState.currentPreviewUrl = null;
      appState.pendingAutoPreviewUrl = url;
      setPreviewAudioBtnState(false);
    }
  };

  if (immediate) {
    await startNow();
    return;
  }

  sound.stopPreview();
  appState.currentPreviewUrl = null;
  setPreviewAudioBtnState(false);
  previewDebounceTimer = setTimeout(() => {
    previewDebounceTimer = 0;
    startNow();
  }, 300);
}

export function selectSongAndDiff(song, diff, { deferChartAnalysis = false } = {}) {
  const songChanged = appState.selectedSong?.id !== song?.id;
  if (songChanged) {
    appState.previewUserMuted = false;
  }
  appState.selectedSong = song;
  const resolvedDiff = diff || song.difficulties[0];
  appState.selectedDiff = resolvedDiff;
  if (resolvedDiff && resolvedDiff.id >= 1 && resolvedDiff.id <= 5) {
    appState.activeDifficultyId = resolvedDiff.id;
  }
  saveLobbySession();
  setLaunchStatus('');
  const launchPromise = updateLaunchCardAsync({ deferChartAnalysis });
  if (songChanged || !els.btnPreviewAudio.classList.contains('playing')) {
    autoPlayPreviewForSong(song, songChanged);
  }
  return launchPromise;
}

function renderDifficultyCircles(song, selectedDiff) {
  if (!els.diffSelectorRow) return;
  const diffsById = new Map((song?.difficulties || []).map((d) => [d.id, d]));
  const buttons = els.diffSelectorRow.querySelectorAll('[data-diff-select]');
  buttons.forEach((btn) => {
    const id = Number(btn.dataset.diffSelect);
    const diff = diffsById.get(id) || null;
    const lvSpan = btn.querySelector('.dc-level');
    const color = DIFF_COLORS[id] || '#f06a7e';
    btn.style.setProperty('--diff-color', color);
    if (diff) {
      btn.disabled = false;
      btn.classList.remove('unavailable');
      btn.classList.toggle('active', selectedDiff?.id === id);
      btn.setAttribute('aria-checked', String(selectedDiff?.id === id));
      if (lvSpan) {
        const lvStr = String(diff.level);
        lvSpan.textContent = lvStr;
        lvSpan.className = `dc-level tnum${getBadgeLenClass(lvStr)}`;
      }
    } else {
      btn.disabled = true;
      btn.classList.add('unavailable');
      btn.classList.remove('active');
      btn.setAttribute('aria-checked', 'false');
      if (lvSpan) {
        lvSpan.textContent = '—';
        lvSpan.className = 'dc-level tnum';
      }
    }
  });
}

let deferredLaunchTimer = 0;

export async function updateLaunchCardAsync({ deferChartAnalysis = false } = {}) {
  clearTimeout(deferredLaunchTimer);
  deferredLaunchTimer = 0;
  const song = appState.selectedSong;
  const diff = appState.selectedDiff;
  if (!song || !diff) return;

  const token = ++appState.previewToken;

  if (els.launchDiffBadge) {
    els.launchDiffBadge.textContent = `${diff.name} Lv.${diff.level}`;
    applyDiffChipStyle(els.launchDiffBadge, diff);
  }
  els.launchSongTitle.textContent = song.title;
  els.launchSongArtist.textContent = song.artist;
  requestAnimationFrame(() => measureRowMarquee(document.querySelector('.terminal-meta-bar')));
  els.launchModelLabel.textContent = getProjectionModelLabel(appState.options.ProjectionModel);

  if (els.launchCoverTypeTag) {
    if (song.yaneuraBadge) {
      els.launchCoverTypeTag.textContent = song.yaneuraBadge.label;
    } else if (song.isLongVersion) {
      els.launchCoverTypeTag.textContent = 'LONG VER.';
    } else {
      els.launchCoverTypeTag.textContent = (song.coverType || 'ORIGINAL').toUpperCase();
    }
  }
  if (els.launchTroupeTag) {
    const troupeName = song.troupe?.name || '';
    if (troupeName) {
      els.launchTroupeTag.textContent = troupeName;
      if (song.troupe?.color) {
        els.launchTroupeTag.style.setProperty('--troupe-color', song.troupe.color);
      } else {
        els.launchTroupeTag.style.removeProperty('--troupe-color');
      }
      els.launchTroupeTag.classList.remove('hidden');
    } else {
      els.launchTroupeTag.textContent = '';
      els.launchTroupeTag.classList.add('hidden');
    }
  }
  if (els.launchDurationTag) {
    const durSec = Number(song.durationSec) || 0;
    if (durSec > 0) {
      els.launchDurationTag.textContent = formatMmSs(durSec);
      els.launchDurationTag.classList.remove('hidden');
    } else if (song.isLongVersion) {
      els.launchDurationTag.textContent = 'Long Ver.';
      els.launchDurationTag.classList.remove('hidden');
    } else {
      els.launchDurationTag.textContent = '';
      els.launchDurationTag.classList.add('hidden');
    }
  }

  const isBm = isSongBookmarkedAnywhere(appState.bookmarks, song.id);
  if (els.btnBookmarkCurrent) {
    els.btnBookmarkCurrent.classList.toggle('active', isBm);
    els.btnBookmarkCurrent.setAttribute('aria-pressed', String(isBm));
  }

  const mainCoverUrl = song.coverUrl || './app-icon.webp';
  const ambientUrl = song.thumbUrl || mainCoverUrl;
  if (els.launchCoverImg.dataset.coverSrc !== mainCoverUrl) {
    els.launchCoverImg.dataset.coverSrc = mainCoverUrl;
    els.launchCoverImg.onerror = () => {
      els.launchCoverImg.onerror = null;
      els.launchCoverImg.src = './app-icon.webp';
    };
    els.launchCoverImg.src = mainCoverUrl;
  }
  els.launchCoverImg.classList.remove('hidden');

  if (els.lobbyAmbientJacket && els.lobbyAmbientJacket.dataset.coverSrc !== ambientUrl) {
    els.lobbyAmbientJacket.dataset.coverSrc = ambientUrl;
    els.lobbyAmbientJacket.style.backgroundImage = `url("${ambientUrl}")`;
  }

  renderDifficultyCircles(song, diff);

  // 간결한 1~2줄 최고 기록 스트립
  const savedRec = appState.profile.records[makeRecordKey(song.id, diff.id)];
  if (savedRec) {
    const lampClass = !savedRec.cleared
      ? 'fail'
      : savedRec.apPlus
      ? 'ap-plus'
      : savedRec.ap
      ? 'ap'
      : savedRec.fc
      ? 'fc'
      : 'clear';
    const lampText = !savedRec.cleared
      ? 'FAIL'
      : savedRec.apPlus
      ? 'AP+'
      : savedRec.ap
      ? 'AP'
      : savedRec.fc
      ? 'FC'
      : 'CLEAR';
    const rightMetric = !savedRec.cleared
      ? tr('common.notCleared')
      : savedRec.isOlivier && !savedRec.isLongVersion && !savedRec.isYaneura
      ? `♪ ${calculateOlivierSeishou(savedRec).earned}/${calculateOlivierSeishou(savedRec).max}`
      : savedRec.isLongVersion || savedRec.isYaneura
      ? savedRec.isYaneura ? 'ヤネウラ' : 'Long'
      : `RATE ${(savedRec.bestRate || 0).toFixed(2)}`;
    const gradeStr = savedRec.grade || '-';
    const accTier = getAccuracyTier(savedRec.bestAccuracy);
    els.launchBestRecord.innerHTML = `
      <span class="pr-label">${tr('lobby.bestRecordLabel')}</span>
      <strong class="pr-acc tnum" data-acc-tier="${accTier}">${savedRec.bestAccuracy.toFixed(2)}%</strong>
      <span class="pr-grade" data-rank="${escapeHtml(gradeStr)}">${escapeHtml(gradeStr)}</span>
      <span class="pr-lamp ${lampClass}">${lampText}</span>
      <span class="pr-metric tnum">${rightMetric}</span>
    `;
    els.launchBestRecord.classList.toggle('is-failed', !savedRec.cleared);
  } else {
    els.launchBestRecord.classList.remove('is-failed');
    els.launchBestRecord.innerHTML = `
      <span class="pr-label">${tr('lobby.bestRecordLabel')}</span>
      <strong class="pr-acc muted tnum">---.--%</strong>
      <span class="pr-sub">${tr('lobby.unplayed')}</span>
    `;
  }

  els.launchNoteCount.textContent = '…';
  els.launchOffsetVal.textContent = '…';
  updateLobbyOffsetBadge();

  const runChartAnalysis = async () => {
    try {
      const { configCsv, chartCsv } = await resolveSongChartData(song, diff);
      if (token !== appState.previewToken) return;
      const cfg = parseMusicConfig(configCsv);
      const rows = parseChartCsv(chartCsv, cfg.delaySeconds);
      const compiled = compileChart(rows, appState.options);
      els.launchNoteCount.textContent = String(compiled.judgedNoteCount);
      els.launchOffsetVal.textContent = `${cfg.delaySeconds.toFixed(2)}s`;
      if (els.launchDurationTag && !(Number(song.durationSec) > 0) && compiled.lastNoteTime > 0) {
        els.launchDurationTag.textContent = formatMmSs(compiled.lastNoteTime);
        els.launchDurationTag.classList.remove('hidden');
      }
      renderChartInsight(song, diff, compiled);
    } catch {
      if (token !== appState.previewToken) return;
      els.launchNoteCount.textContent = '-';
      els.launchOffsetVal.textContent = '-';
      renderChartInsight(song, diff, null);
    }
  };

  if (deferChartAnalysis) {
    const scheduleIdle =
      typeof requestIdleCallback === 'function'
        ? (fn) => requestIdleCallback(fn, { timeout: 2200 })
        : (fn) => setTimeout(fn, 1200);
    deferredLaunchTimer = scheduleIdle(() => {
      deferredLaunchTimer = 0;
      if (token === appState.previewToken) {
        runChartAnalysis();
      }
    });
    return;
  }

  await runChartAnalysis();
}

function getSourceSongs() {
  const raw =
    appState.sourceTab === 'yaneura'
      ? [...appState.localSongs, ...appState.yaneuraSongs]
      : appState.siriusSongs;
  return raw.filter((s) => Array.isArray(s.difficulties) && s.difficulties.length > 0);
}

function getEffectiveDifficultyFilter() {
  return appState.sourceTab === 'sirius' && appState.filters.difficulty === 'all'
    ? String(appState.activeDifficultyId || 3)
    : appState.filters.difficulty;
}

function getFilteredSongList() {
  const effectiveDiff = getEffectiveDifficultyFilter();
  const baseFilters = {
    ...appState.filters,
    selectedSongId: appState.selectedSong?.id || null,
    selectedDiffId: appState.selectedDiff?.id ?? null,
  };
  const filtersForSort =
    appState.sourceTab === 'sirius' && appState.filters.difficulty === 'all'
      ? { ...baseFilters, activeDifficultyId: Number(effectiveDiff) }
      : baseFilters;
  const list = filterAndSortSongs(getSourceSongs(), filtersForSort, appState.profile.records, levelStatsMap);
  if (appState.sourceTab === 'sirius' && appState.filters.difficulty === 'all') {
    const activeId = Number(effectiveDiff);
    return list.filter((s) => (s.difficulties || []).some((d) => d.id === activeId));
  }
  return list;
}

const SORT_LABEL_KEYS = {
  id: 'sort.id',
  id_asc: 'sort.id',
  recent: 'sort.recent',
  level: 'sort.level',
  title: 'sort.title',
  accuracy: 'sort.accuracy',
  rate: 'sort.rate',
  seishou: 'sort.seishou',
  seishou_pct: 'sort.seishou_pct',
  troupe: 'sort.troupe',
};

const DIFF_TINY_NAMES = {
  1: 'N',
  2: 'H',
  3: 'EX',
  4: 'ST',
  5: 'OL',
  99: '★',
};

const MARQUEE_GAP_PX = 36;
const MARQUEE_SPEED_PX_PER_SEC = 28;

export function measureRowMarquee(rowEl) {
  if (!rowEl) return;
  rowEl.querySelectorAll('.marquee-clip').forEach((clip) => {
    const track = clip.querySelector('.marquee-track');
    const primary = track?.querySelector('.marquee-text');
    if (!track || !primary) return;

    const existingCopy = track.querySelector('.marquee-copy');
    const clipW = clip.clientWidth;
    const textW = primary.scrollWidth;

    if (clipW > 0 && textW > clipW + 2) {
      if (!existingCopy) {
        const copy = document.createElement('span');
        copy.className = 'marquee-copy';
        copy.setAttribute('aria-hidden', 'true');
        copy.textContent = primary.textContent;
        track.appendChild(copy);
      } else if (existingCopy.textContent !== primary.textContent) {
        existingCopy.textContent = primary.textContent;
      }
      const dist = Math.ceil(textW + MARQUEE_GAP_PX);
      const dur = Math.max(6, dist / MARQUEE_SPEED_PX_PER_SEC);
      track.style.setProperty('--marquee-dist', `-${dist}px`);
      track.style.setProperty('--marquee-dur', `${dur.toFixed(2)}s`);
      clip.classList.add('is-marquee');
      clip.classList.remove('is-marquee-paused');
    } else {
      clip.classList.remove('is-marquee', 'is-marquee-paused');
      track.style.removeProperty('--marquee-dist');
      track.style.removeProperty('--marquee-dur');
      if (existingCopy) existingCopy.remove();
    }
  });
}

function loadRowJacketIfNeeded(rowEl) {
  const thumbImg = rowEl?._refs?.thumbImg;
  if (!thumbImg) return;
  const pending = thumbImg.dataset.pendingSrc;
  if (!pending || thumbImg.dataset.loadedSrc === pending) return;
  thumbImg.dataset.loadedSrc = pending;
  thumbImg.src = pending;
  if (thumbImg.complete && thumbImg.naturalWidth > 0) {
    thumbImg.classList.add('is-loaded');
  }
}

const visibleSongRows = new Set();
let lastSongListScrollTop = 0;
let isSongListFastScrolling = false;
let songListScrollSettleTimer = null;
let visibleRowWorkRaf = 0;
let visibleRowWorkTimer = null;

function flushVisibleRowWork() {
  visibleRowWorkRaf = 0;
  visibleRowWorkTimer = null;
  if (!els.songList) return;

  const listWidthKey = String(Math.round(els.songList.clientWidth || 0));
  const toMeasure = [];

  for (const row of visibleSongRows) {
    if (!isSongListFastScrolling) {
      loadRowJacketIfNeeded(row);
    }
    const clips = row.querySelectorAll('.marquee-clip');
    for (const clip of clips) {
      if (clip.dataset.measuredW === listWidthKey) {
        if (clip.classList.contains('is-marquee')) {
          clip.classList.remove('is-marquee-paused');
        }
        continue;
      }
      const track = clip.querySelector('.marquee-track');
      const primary = track?.querySelector('.marquee-text');
      if (track && primary) {
        toMeasure.push({ clip, track, primary });
      }
    }
  }

  if (toMeasure.length === 0) return;

  // 2-Pass 일괄 측정 (읽기 -> 쓰기 분리로 레이아웃 스래싱 방지)
  const measurements = toMeasure.map(({ clip, track, primary }) => ({
    clip,
    track,
    primaryText: primary.textContent,
    clipW: clip.clientWidth,
    textW: primary.scrollWidth,
  }));

  for (const m of measurements) {
    const existingCopy = m.track.querySelector('.marquee-copy');
    if (m.clipW > 0 && m.textW > m.clipW + 2) {
      if (!existingCopy) {
        const copy = document.createElement('span');
        copy.className = 'marquee-copy';
        copy.setAttribute('aria-hidden', 'true');
        copy.textContent = m.primaryText;
        m.track.appendChild(copy);
      } else if (existingCopy.textContent !== m.primaryText) {
        existingCopy.textContent = m.primaryText;
      }
      const dist = Math.ceil(m.textW + MARQUEE_GAP_PX);
      const dur = Math.max(6, dist / MARQUEE_SPEED_PX_PER_SEC);
      m.track.style.setProperty('--marquee-dist', `-${dist}px`);
      m.track.style.setProperty('--marquee-dur', `${dur.toFixed(2)}s`);
      m.clip.classList.add('is-marquee');
      m.clip.classList.remove('is-marquee-paused');
    } else {
      m.clip.classList.remove('is-marquee', 'is-marquee-paused');
      m.track.style.removeProperty('--marquee-dist');
      m.track.style.removeProperty('--marquee-dur');
      if (existingCopy) existingCopy.remove();
    }
    m.clip.dataset.measuredW = listWidthKey;
  }
}

function scheduleVisibleRowWork(immediate = false) {
  if (!immediate && isSongListFastScrolling) {
    clearTimeout(visibleRowWorkTimer);
    visibleRowWorkTimer = setTimeout(() => {
      visibleRowWorkTimer = null;
      if (!visibleRowWorkRaf) {
        visibleRowWorkRaf = requestAnimationFrame(flushVisibleRowWork);
      }
    }, 65);
    return;
  }
  clearTimeout(visibleRowWorkTimer);
  visibleRowWorkTimer = null;
  if (!visibleRowWorkRaf) {
    visibleRowWorkRaf = requestAnimationFrame(flushVisibleRowWork);
  }
}

export function measureVisibleSongListMarquees(forceRemeasure = false) {
  if (!els.songList) return;
  if (forceRemeasure) {
    for (const row of visibleSongRows) {
      row.querySelectorAll('.marquee-clip').forEach((clip) => {
        delete clip.dataset.measuredW;
      });
    }
  }
  scheduleVisibleRowWork(true);
}

if (els.songList) {
  els.songList.addEventListener(
    'scroll',
    () => {
      isSongListFastScrolling = true;
      clearTimeout(songListScrollSettleTimer);
      songListScrollSettleTimer = setTimeout(() => {
        isSongListFastScrolling = false;
        scheduleVisibleRowWork(true);
      }, 120);
    },
    { passive: true }
  );
}

const songRowViewportObserver =
  typeof IntersectionObserver !== 'undefined' && els.songList
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              visibleSongRows.add(entry.target);
            } else {
              visibleSongRows.delete(entry.target);
              entry.target
                .querySelectorAll('.marquee-clip.is-marquee')
                .forEach((c) => c.classList.add('is-marquee-paused'));
            }
          }
          scheduleVisibleRowWork(false);
        },
        { root: els.songList, rootMargin: '100px 0px', threshold: 0.01 }
      )
    : null;

function disconnectSongRowObserver() {
  songRowViewportObserver?.disconnect();
  visibleSongRows.clear();
  clearTimeout(visibleRowWorkTimer);
  visibleRowWorkTimer = null;
  if (visibleRowWorkRaf) {
    cancelAnimationFrame(visibleRowWorkRaf);
    visibleRowWorkRaf = 0;
  }
}

const songRowCache = new Map();

function isYaneuraSplitLevel() {
  return appState.sourceTab === 'yaneura' && appState.filters.difficulty === 'all';
}

const DIAMOND_SVG_PATH =
  'M12 1.5C13.3 8.4 15.6 10.7 22.5 12C15.6 13.3 13.3 15.6 12 22.5C10.7 15.6 8.4 13.3 1.5 12C8.4 10.7 10.7 8.4 12 1.5Z';

function buildDiamondSvg(lamp, isCurrent) {
  const sparkle = lamp === 'apPlus' ? '<circle cx="12" cy="12" r="2.6" fill="#FFFFFF" stroke="none"/>' : '';
  return `<svg class="sr-diamond${isCurrent ? ' is-current' : ''}" data-lamp="${lamp}" viewBox="0 0 24 24" aria-hidden="true"><path d="${DIAMOND_SVG_PATH}"/>${sparkle}</svg>`;
}

function createSongCardElement(songEntry, forcedDiff = null) {
  const song = songEntry._origSong || songEntry;
  const folderDiff = forcedDiff || songEntry._folderDiff || null;
  const isSel = folderDiff
    ? appState.selectedSong?.id === song.id && appState.selectedDiff?.id === folderDiff.id
    : appState.selectedSong?.id === song.id;
  const isYaneuraTab = appState.sourceTab === 'yaneura';
  const diffs = song.difficulties || [];
  const diffFilter = appState.filters.difficulty;
  const desiredDiffId =
    diffFilter !== 'all' ? Number(diffFilter) : appState.activeDifficultyId || 3;

  let shownDiff = folderDiff;
  if (!shownDiff) {
    if (isYaneuraTab) {
      shownDiff =
        (isSel && appState.selectedDiff && diffs.find((d) => d.id === appState.selectedDiff.id)) ||
        (diffFilter !== 'all' ? diffs.find((d) => d.id === desiredDiffId) : null) ||
        diffs.find((d) => d.id === desiredDiffId) ||
        diffs[diffs.length - 1] ||
        diffs[0] ||
        null;
    } else {
      shownDiff =
        diffs.find((d) => d.id === desiredDiffId) ||
        (diffs.length === 1 && diffs[0].id === 99 ? diffs[0] : null) ||
        diffs[0] ||
        null;
    }
  }

  const cacheKey = `${isYaneuraTab ? 'y' : 's'}:${song.id}${folderDiff ? `:d${folderDiff.id}` : ''}`;
  let card = songRowCache.get(cacheKey);

  if (!card) {
    card = document.createElement('div');
    card.tabIndex = 0;
    card.dataset.songId = song.id;
    card.setAttribute('role', 'option');
    card.innerHTML = `
      <div class="sr-jacket-wrap">
        <img class="sr-jacket" loading="lazy" decoding="async" alt="" />
        <span class="sr-level-badge tnum"></span>
        <span class="sr-cover-overlay-tag hidden"></span>
      </div>
      <div class="sr-body">
        <div class="sr-title-row">
          <h3 class="sr-title marquee-clip">
            <span class="marquee-track"><span class="marquee-text"></span></span>
          </h3>
          <div class="sr-tags"></div>
        </div>
        <div class="sr-dotted-sep" aria-hidden="true"></div>
        <div class="sr-artist-row"></div>
        <div class="sr-bottom-row"></div>
      </div>
    `;

    const thumbImg = card.querySelector('.sr-jacket');
    card._refs = {
      thumbImg,
      badgeEl: card.querySelector('.sr-level-badge'),
      coverTagEl: card.querySelector('.sr-cover-overlay-tag'),
      titleEl: card.querySelector('.sr-title .marquee-text'),
      tagsEl: card.querySelector('.sr-tags'),
      sepEl: card.querySelector('.sr-dotted-sep'),
      artistRowEl: card.querySelector('.sr-artist-row'),
      bottomRowEl: card.querySelector('.sr-bottom-row'),
    };
    if (thumbImg) {
      thumbImg.addEventListener('load', () => {
        thumbImg.classList.add('is-loaded');
      });
      thumbImg.addEventListener('error', () => {
        const rawSrc = thumbImg.dataset.rawCoverSrc;
        if (rawSrc && thumbImg.src !== rawSrc && !thumbImg.dataset.rawFallbackApplied) {
          thumbImg.dataset.rawFallbackApplied = '1';
          thumbImg.dataset.loadedSrc = rawSrc;
          thumbImg.src = rawSrc;
          return;
        }
        if (!thumbImg.dataset.fallbackApplied) {
          thumbImg.dataset.fallbackApplied = '1';
          thumbImg.dataset.loadedSrc = './app-icon.webp';
          thumbImg.src = './app-icon.webp';
        }
        thumbImg.classList.add('is-loaded');
      });
    }

    const activateCard = () => {
      const targetSong = card._songRef || song;
      const pref =
        card._shownDiffRef ||
        getTargetDifficulty(
          targetSong,
          appState.filters.difficulty,
          appState.filters.minLevel,
          appState.filters.maxLevel
        );
      selectSongAndDiff(targetSong, pref);
      appState.pendingScrollToSelected = true;
      appState.pendingScrollBehavior = 'smooth';
      renderLobby();
    };

    card.addEventListener('click', activateCard);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateCard();
      }
    });

    songRowCache.set(cacheKey, card);
  }

  card._songRef = song;
  card._shownDiffRef = shownDiff;

  const isOl = shownDiff ? shownDiff.id === 5 : desiredDiffId === 5;
  const targetClass = `song-row${isSel ? ' selected' : ''}${isYaneuraTab ? ' is-yaneura-row' : ''}${isOl ? ' is-olivier-row' : ''}`;
  if (card.className !== targetClass) card.className = targetClass;
  card.setAttribute('aria-selected', String(isSel));

  const {
    thumbImg,
    badgeEl,
    coverTagEl,
    titleEl,
    tagsEl,
    sepEl,
    artistRowEl,
    bottomRowEl,
  } = card._refs;
  const coverSrc = song.coverUrl || './app-icon.webp';
  const thumbSrc = song.thumbUrl || coverSrc;
  if (thumbImg) {
    thumbImg.dataset.rawCoverSrc = coverSrc;
    if (thumbImg.dataset.pendingSrc !== thumbSrc) {
      thumbImg.dataset.pendingSrc = thumbSrc;
      delete thumbImg.dataset.rawFallbackApplied;
      delete thumbImg.dataset.fallbackApplied;
      if (thumbImg.dataset.loadedSrc !== thumbSrc) {
        thumbImg.classList.remove('is-loaded');
      }
    }
    if (isSel || visibleSongRows.has(card) || !songRowViewportObserver) {
      loadRowJacketIfNeeded(card);
    }
  }

  const lvColor = shownDiff
    ? shownDiff.color || DIFF_COLORS[shownDiff.id] || '#f06a7e'
    : DIFF_COLORS[desiredDiffId] || '#64748b';
  const rowDiffColor = isOl ? '#374151' : lvColor;
  if (card.dataset.rowDiffColor !== rowDiffColor) {
    card.dataset.rowDiffColor = rowDiffColor;
    card.style.setProperty('--row-diff-color', rowDiffColor);
  }
  const lvText = shownDiff ? String(shownDiff.level) : '—';
  const levelBadgeClass = `sr-level-badge tnum${isOl ? ' is-olivier' : ''}${getBadgeLenClass(lvText)}`;
  if (badgeEl) {
    if (badgeEl.className !== levelBadgeClass) badgeEl.className = levelBadgeClass;
    if (badgeEl.textContent !== lvText) badgeEl.textContent = lvText;
    if (badgeEl.dataset.badgeBg !== lvColor) {
      badgeEl.dataset.badgeBg = lvColor;
      badgeEl.style.setProperty('--badge-bg', lvColor);
    }
  }

  if (titleEl && titleEl.textContent !== song.title) {
    titleEl.textContent = song.title;
    delete titleEl.closest('.marquee-clip')?.dataset.measuredW;
  }

  if (coverTagEl) {
    if (song.yaneuraBadge) {
      if (!coverTagEl.classList.contains('hidden')) coverTagEl.className = 'sr-cover-overlay-tag hidden';
      if (coverTagEl.textContent) coverTagEl.textContent = '';
    } else {
      const isCover = song.coverType === 'Cover';
      const nextCls = `sr-cover-overlay-tag ${isCover ? 'is-cover' : 'is-original'}`;
      const nextTxt = isCover ? 'COVER' : 'ORIGINAL';
      if (coverTagEl.className !== nextCls) coverTagEl.className = nextCls;
      if (coverTagEl.textContent !== nextTxt) coverTagEl.textContent = nextTxt;
    }
  }

  const inlineTags = [];
  if (song.yaneuraBadge) {
    inlineTags.push(`<span class="sr-mini-tag" style="color:${escapeHtml(song.yaneuraBadge.color)}">${escapeHtml(song.yaneuraBadge.label)}</span>`);
  }
  const bmIconHtml = isSongBookmarkedAnywhere(appState.bookmarks, song.id)
    ? `<span class="sr-bm-dot">★</span>`
    : '';
  const tagsHtml = `${inlineTags.join('')}${bmIconHtml}`;
  if (tagsEl && tagsEl.dataset.sig !== tagsHtml) {
    tagsEl.dataset.sig = tagsHtml;
    tagsEl.innerHTML = tagsHtml;
  }

  const rec = shownDiff ? appState.profile.records[makeRecordKey(song.id, shownDiff.id)] : null;
  if (isYaneuraTab) {
    sepEl?.classList.add('hidden');
    artistRowEl?.classList.add('hidden');
    const activeChipId = isSel && appState.selectedDiff ? appState.selectedDiff.id : '';
    const chipsSig = `y:${diffs.map((d) => `${d.id}:${d.level}`).join(',')}|${activeChipId}`;
    if (bottomRowEl && bottomRowEl.dataset.sig !== chipsSig) {
      bottomRowEl.dataset.sig = chipsSig;
      bottomRowEl.className = 'sr-bottom-row is-yaneura-chips';
      bottomRowEl.innerHTML = '<div class="sr-diff-chips"></div>';
      const chipsContainer = bottomRowEl.querySelector('.sr-diff-chips');
      for (const d of diffs) {
        const chip = document.createElement('button');
        chip.type = 'button';
        const isChipActive = isSel && appState.selectedDiff?.id === d.id;
        chip.className = `sr-diff-chip tnum${d.id === 5 ? ' is-olivier' : ''}${isChipActive ? ' active' : ''}`;
        chip.style.setProperty('--chip-bg', d.color || DIFF_COLORS[d.id] || '#64748b');
        const shortName = DIFF_TINY_NAMES[d.id] || d.name?.slice(0, 2) || '?';
        chip.textContent = `${shortName} ${d.level}`;
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          selectSongAndDiff(card._songRef || song, d);
          if (appState.filters.viewMode === 'folder') {
            actions.openSelectedSongFolderAndScroll?.();
          } else {
            appState.pendingScrollToSelected = true;
          }
          appState.pendingScrollBehavior = 'smooth';
          renderLobby();
        });
        chipsContainer.appendChild(chip);
      }
    }
  } else {
    sepEl?.classList.remove('hidden');
    artistRowEl?.classList.remove('hidden');
    const artistSig = `a:${song.artist}`;
    if (artistRowEl && artistRowEl.dataset.sig !== artistSig) {
      artistRowEl.dataset.sig = artistSig;
      artistRowEl.innerHTML = `
        <div class="sr-artist marquee-clip">
          <span class="marquee-track"><span class="marquee-text">${escapeHtml(song.artist)}</span></span>
        </div>
      `;
    }
    if (isSel && card.dataset.wasSel !== '1') {
      requestAnimationFrame(() => measureRowMarquee(card));
    }
    card.dataset.wasSel = isSel ? '1' : '0';

    if (bottomRowEl) {
      const diamondIds = diffs.length === 1 && diffs[0].id === 99 ? [99] : [1, 2, 3, 4, 5];
      const diamondStates = diamondIds.map((dId) => {
        const hasDiff = diffs.some((d) => d.id === dId);
        let lamp = 'unplayed';
        if (!hasDiff) {
          lamp = 'unavailable';
        } else {
          const dRec = appState.profile.records[makeRecordKey(song.id, dId)];
          if (dRec && dRec.cleared) {
            lamp = dRec.apPlus ? 'apPlus' : dRec.ap ? 'ap' : dRec.fc ? 'fc' : 'clear';
          }
        }
        return { dId, lamp, isCurrent: Boolean(shownDiff && shownDiff.id === dId) };
      });
      const diamondSig = diamondStates.map((s) => `${s.dId}:${s.lamp}${s.isCurrent ? '*' : ''}`).join(',');
      const gradeStr = rec ? rec.grade || '-' : '';
      const accNum = rec ? Number(rec.bestAccuracy) || 0 : 0;
      const accText = rec ? `${accNum.toFixed(2)}%` : '';
      const accTier = rec ? getAccuracyTier(accNum) : '';
      const auxLamp = rec
        ? !rec.cleared
          ? 'fail'
          : rec.apPlus
          ? 'ap-plus'
          : ''
        : '';
      const starEarned =
        rec && rec.cleared && rec.isOlivier && !rec.isLongVersion && !rec.isYaneura
          ? calculateOlivierSeishou(rec).earned
          : null;
      const isLong = Boolean(song.isLongVersion);
      const bottomSig = `${diamondSig}|${isLong ? 'L' : ''}|${gradeStr}|${accText}|${auxLamp}|${starEarned ?? ''}`;
      if (bottomRowEl.dataset.sig !== bottomSig) {
        bottomRowEl.dataset.sig = bottomSig;
        bottomRowEl.className = 'sr-bottom-row';
        const diamondsHtml = `<div class="sr-diamonds" aria-label="난이도별 클리어 램프">${diamondStates
          .map((s) => buildDiamondSvg(s.lamp, s.isCurrent))
          .join('')}</div>`;
        const longTagHtml = isLong ? '<span class="sr-long-tag">LONG</span>' : '';
        let rightHtml = '';
        if (rec) {
          const auxHtml =
            auxLamp === 'fail'
              ? '<span class="sr-lamp fail">FAIL</span>'
              : auxLamp === 'ap-plus'
              ? '<span class="sr-lamp ap-plus">AP+</span>'
              : '';
          const starHtml = starEarned !== null ? `<span class="sr-rec-star tnum">♪${starEarned}</span>` : '';
          rightHtml = `
            <div class="sr-bottom-right">
              ${auxHtml}
              ${starHtml}
              <span class="sr-grade" data-rank="${escapeHtml(gradeStr)}">${escapeHtml(gradeStr)}</span>
              <span class="sr-rec-acc tnum" data-acc-tier="${accTier}">${escapeHtml(accText)}</span>
            </div>
          `;
        }
        bottomRowEl.innerHTML = `
          <div class="sr-bottom-left">
            ${diamondsHtml}
            ${longTagHtml}
          </div>
          ${rightHtml}
        `;
      }
    }
  }

  return card;
}

function countNonSortFilters(f) {
  const withoutSort = { ...f, sortBy: 'id', sortOrder: 'asc' };
  let cnt = countActiveFilters(withoutSort);
  if ((f.query || '').trim()) cnt += 1;
  return cnt;
}

function syncFilterUI(totalCount, filteredCount) {
  const f = appState.filters;
  const activeCount = countNonSortFilters(f);
  const sortKey = f.sortBy === 'id_asc' ? 'id' : f.sortBy;
  const isCustomSort = sortKey !== 'id' || f.sortOrder === 'desc';

  els.btnToggleFilters.classList.toggle('active', activeCount > 0);
  if (els.filterActiveCount) {
    els.filterActiveCount.textContent = String(activeCount);
    els.filterActiveCount.classList.toggle('hidden', activeCount === 0);
  }
  if (els.btnOpenSortFilter) {
    els.btnOpenSortFilter.classList.toggle('active', isCustomSort);
  }
  if (els.sortSummaryBadge) {
    const labelKey = SORT_LABEL_KEYS[sortKey] || 'sort.id';
    const label = tr(labelKey);
    const arrow = f.sortOrder === 'desc' ? '↓' : '↑';
    els.sortSummaryBadge.textContent = `${label} ${arrow}`;
  }
  if (els.songSearchInput && els.songSearchInput.value !== (f.query || '')) {
    els.songSearchInput.value = f.query || '';
  }
  if (els.btnClearSearch) {
    els.btnClearSearch.classList.toggle('hidden', !(f.query || '').trim());
  }

  const isFolderMode = f.viewMode === 'folder';
  els.folderBar.classList.toggle('hidden', !isFolderMode);
  const showActiveStrip = activeCount > 0 || Boolean((f.query || '').trim());
  if (els.activeFilterStrip) {
    els.activeFilterStrip.classList.toggle('hidden', !showActiveStrip);
    if (els.activeFilterSummary) {
      const qTrim = (f.query || '').trim();
      els.activeFilterSummary.textContent = qTrim
        ? tr('lobby.searchSummary', { q: qTrim, filtered: filteredCount, total: totalCount })
        : tr('lobby.countRatio', { filtered: filteredCount, total: totalCount });
    }
  }
  if (els.lobbyContextBar) {
    els.lobbyContextBar.classList.toggle('hidden', !isFolderMode && !showActiveStrip);
  }

  document.querySelectorAll('[data-view-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.viewMode === f.viewMode);
  });
  document.querySelectorAll('[data-filter-diff]').forEach((b) => {
    b.classList.toggle('active', b.dataset.filterDiff === f.difficulty);
  });
  document.querySelectorAll('[data-filter-troupe]').forEach((b) => {
    b.classList.toggle('active', b.dataset.filterTroupe === f.troupe);
  });
  document.querySelectorAll('[data-filter-length]').forEach((b) => {
    b.classList.toggle('active', b.dataset.filterLength === f.lengthFilter);
  });
  document.querySelectorAll('[data-filter-cover-type]').forEach((b) => {
    b.classList.toggle('active', b.dataset.filterCoverType === (f.coverType || 'all'));
  });
  const playStatusSet = f.playStatusSet || [];
  document.querySelectorAll('[data-filter-play-status]').forEach((b) => {
    const v = b.dataset.filterPlayStatus;
    b.classList.toggle('active', v === 'all' ? playStatusSet.length === 0 : playStatusSet.includes(v));
  });
  const lampSet = f.lampSet || [];
  document.querySelectorAll('[data-filter-lamp]').forEach((b) => {
    const v = b.dataset.filterLamp;
    b.classList.toggle('active', v === 'all' ? lampSet.length === 0 : lampSet.includes(v));
  });
  const patternTagSet = f.patternTagSet || [];
  document.querySelectorAll('[data-filter-pattern-tag]').forEach((b) => {
    const v = b.dataset.filterPatternTag;
    b.classList.toggle('active', v === 'all' ? patternTagSet.length === 0 : patternTagSet.includes(v));
  });
  if (els.filterPatternScanStatus) {
    const showScan = Boolean(patternScanProgress && patternTagSet.length > 0);
    els.filterPatternScanStatus.classList.toggle('hidden', !showScan);
    if (showScan) {
      els.filterPatternScanStatus.textContent = tr('filter.patternScanning', {
        done: patternScanProgress.done,
        total: patternScanProgress.total,
      });
    }
  }
  document.querySelectorAll('[data-folder-by]').forEach((b) => {
    b.classList.toggle('active', b.dataset.folderBy === f.folderBy);
  });
  document.querySelectorAll('[data-sort-by]').forEach((b) => {
    b.classList.toggle('active', b.dataset.sortBy === sortKey);
  });
  document.querySelectorAll('[data-sort-order]').forEach((b) => {
    b.classList.toggle('active', b.dataset.sortOrder === (f.sortOrder || 'asc'));
  });

  if (els.filterCoverType) els.filterCoverType.value = f.coverType;
  els.filterMinLevel.value = String(f.minLevel);
  els.filterMaxLevel.value = String(f.maxLevel);
  els.levelRangeBadge.textContent = `Lv.${formatLevelDisplay(f.minLevel)} ~ ${formatLevelDisplay(f.maxLevel)}`;

  els.filterMinGrade.value = f.minGrade || 'all';
  els.filterMaxGrade.value = f.maxGrade || 'all';
  if (f.minGrade === 'all' && f.maxGrade === 'all') {
    els.gradeRangeBadge.textContent = tr('filter.all');
  } else {
    els.gradeRangeBadge.textContent = `${f.minGrade === 'all' ? 'D' : f.minGrade} ~ ${f.maxGrade === 'all' ? 'SSS' : f.maxGrade}`;
  }

  els.filterSortBy.value = sortKey;
  if (els.btnSortOrder) {
    els.btnSortOrder.textContent = f.sortOrder === 'desc' ? tr('sort.desc') : tr('sort.asc');
  }
  els.filterSummaryText.textContent = tr('lobby.summaryFiltered', {
    filtered: filteredCount,
    total: totalCount,
  });
}

// --- 로비 렌더링 ---
function flushPendingScrollToSelected(onAfterScroll = null) {
  const behavior = appState.pendingScrollBehavior || 'instant';
  appState.pendingScrollToSelected = false;
  appState.pendingScrollBehavior = 'instant';
  requestAnimationFrame(() => {
    const selEl = els.songList.querySelector('.song-row.selected');
    if (selEl) {
      selEl.scrollIntoView({ block: 'center', behavior });
    }
    if (onAfterScroll) onAfterScroll();
  });
}

export function renderLobby() {
  saveLobbySession();
  els.siriusCountBadge.textContent = appState.siriusLoading
    ? '…'
    : String(appState.siriusSongs.filter((s) => s.difficulties?.length > 0).length);
  els.yaneuraCountBadge.textContent = appState.siriusLoading
    ? '…'
    : String(
        [...appState.localSongs, ...appState.yaneuraSongs].filter(
          (s) => s.difficulties?.length > 0
        ).length
      );
  actions.updateProfileHeaderChips?.();

  document.querySelectorAll('[data-source-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.sourceTab === appState.sourceTab);
  });

  const sourceAll = getSourceSongs();
  const filtered = getFilteredSongList();
  syncFilterUI(sourceAll.length, filtered.length);

  // 이전 스크롤 위치 보존 (모달/난이도 전환 시 목록 흔들림 및 이미지 재로딩 방지)
  const prevScrollTop = els.songList.scrollTop;

  if (appState.siriusLoading && sourceAll.length === 0) {
    disconnectSongRowObserver();
    delete els.songList.dataset.listSig;
    els.songList.innerHTML = `<div class="empty-list-box">${tr('lobby.loadingCatalog')}</div>`;
  } else if (appState.siriusError && sourceAll.length === 0) {
    disconnectSongRowObserver();
    delete els.songList.dataset.listSig;
    els.songList.innerHTML = `<div class="empty-list-box">${escapeHtml(appState.siriusError)}</div>`;
  } else if (filtered.length === 0) {
    disconnectSongRowObserver();
    delete els.songList.dataset.listSig;
    if (appState.sourceTab === 'yaneura' && sourceAll.length === 0) {
      els.songList.innerHTML = `<div class="empty-list-box">${tr('lobby.emptyYaneura')}</div>`;
    } else {
      els.songList.innerHTML = `<div class="empty-list-box">${tr('lobby.emptyFilter')}</div>`;
    }
  } else if (appState.filters.viewMode === 'folder') {
    disconnectSongRowObserver();
    delete els.songList.dataset.listSig;
    const folders = groupSongsIntoFolders(
      filtered,
      appState.filters.folderBy,
      getEffectiveDifficultyFilter(),
      appState.filters.minLevel,
      appState.filters.maxLevel,
      appState.bookmarks.folders,
      appState.filters.sortOrder,
      isYaneuraSplitLevel()
    );

    if (!appState.folderInitialized && folders.length > 0) {
      const selFolder = appState.selectedSong
        ? folders.find((fo) =>
            fo.songs.some(
              (s) =>
                s.id === appState.selectedSong.id &&
                (!s._folderDiff || s._folderDiff.id === appState.selectedDiff?.id)
            )
          ) || folders.find((fo) => fo.songs.some((s) => s.id === appState.selectedSong.id))
        : null;
      appState.openFolders.add(selFolder ? selFolder.key : folders[0].key);
      appState.folderInitialized = true;
    }

    const allExpanded = folders.length > 0 && folders.every((fo) => appState.openFolders.has(fo.key));
    els.btnToggleAllFolders.textContent = allExpanded ? tr('lobby.collapseAll') : tr('lobby.expandAll');

    const folderNodes = [];
    for (const folder of folders) {
      const isOpen = appState.openFolders.has(folder.key);
      const block = document.createElement('section');
      block.className = 'folder-block';
      block.style.setProperty('--folder-accent', folder.color || '#f06a7e');

      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'folder-header';
      header.setAttribute('aria-expanded', String(isOpen));
      header.innerHTML = `
        <span class="folder-header-left">
          <span class="folder-dot" aria-hidden="true"></span>
          <span class="folder-title">${escapeHtml(folder.title)}</span>
        </span>
        <span class="folder-header-right">
          <span class="folder-count-pill tnum">${folder.songs.length}곡</span>
          <span class="folder-chevron">${isOpen ? '▾' : '▸'}</span>
        </span>
      `;
      header.addEventListener('click', () => {
        if (appState.openFolders.has(folder.key)) appState.openFolders.delete(folder.key);
        else appState.openFolders.add(folder.key);
        appState.folderInitialized = true;
        renderLobby();
      });
      block.appendChild(header);

      if (isOpen) {
        const body = document.createElement('div');
        body.className = 'folder-body';
        for (const song of folder.songs) {
          const rowEl = createSongCardElement(song);
          songRowViewportObserver?.observe(rowEl);
          body.appendChild(rowEl);
        }
        block.appendChild(body);
      }

      folderNodes.push(block);
    }
    els.songList.replaceChildren(...folderNodes);

    if (appState.pendingScrollToSelected) {
      flushPendingScrollToSelected();
    } else {
      els.songList.scrollTop = prevScrollTop;
    }
  } else {
    if (appState.pendingScrollToSelected && appState.selectedSong) {
      const selIdx = filtered.findIndex((s) => s.id === appState.selectedSong.id);
      if (selIdx >= 0 && selIdx >= appState.siriusPageLimit) {
        appState.siriusPageLimit = selIdx + 50;
      }
    }
    const limit = appState.siriusPageLimit;
    const slice = filtered.slice(0, limit);
    const hasMore = filtered.length > slice.length;
    const desiredSig = `${appState.sourceTab}:${slice.map((s) => s.id).join(',')}|more:${hasMore ? 1 : 0}`;
    const canPatchInPlace = els.songList.dataset.listSig === desiredSig;

    if (canPatchInPlace) {
      for (const song of slice) {
        createSongCardElement(song);
      }
      if (hasMore) {
        const moreBtn = els.songList.querySelector('.load-more-btn');
        if (moreBtn) {
          moreBtn.textContent = tr('lobby.loadMore', { n: filtered.length - slice.length });
        }
      }
    } else {
      disconnectSongRowObserver();
      els.songList.dataset.listSig = desiredSig;
      const nodes = slice.map((song) => {
        const rowEl = createSongCardElement(song);
        songRowViewportObserver?.observe(rowEl);
        return rowEl;
      });
      if (hasMore) {
        const moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'load-more-btn';
        moreBtn.textContent = tr('lobby.loadMore', { n: filtered.length - slice.length });
        moreBtn.addEventListener('click', () => {
          appState.siriusPageLimit += 200;
          renderLobby();
        });
        nodes.push(moreBtn);
      }
      els.songList.replaceChildren(...nodes);
    }

    if (appState.pendingScrollToSelected) {
      flushPendingScrollToSelected(measureVisibleSongListMarquees);
    } else {
      if (!canPatchInPlace) {
        els.songList.scrollTop = prevScrollTop;
      }
      requestAnimationFrame(measureVisibleSongListMarquees);
    }
  }

  // 빠른 컨트롤 동기화
  const displayMs = getEffectiveDisplayMs(
    appState.options.NoteSpeed,
    appState.options.Hidden,
    appState.options.ProjectionModel
  );
  els.quickDisplayTimeVal.textContent = `${displayMs.toLocaleString()} ms`;
  els.quickNoteSpeed.value = String(appState.options.NoteSpeed);
  els.quickNoteSpeedVal.textContent = appState.options.NoteSpeed.toFixed(1);

  els.quickHidden.value = String(appState.options.Hidden);
  els.quickHiddenVal.textContent = `${Math.round(appState.options.Hidden * 100)}%`;

  els.btnQuickMirror.classList.toggle('active', appState.options.Mirror);
  els.btnQuickMirror.textContent = appState.options.Mirror ? tr('quick.mirrorOn') : tr('quick.mirrorOff');

  els.btnQuickSplitRandom.classList.toggle('active', appState.options.SplitRandom);
  els.btnQuickSplitRandom.textContent = appState.options.SplitRandom
    ? tr('quick.splitOn')
    : tr('quick.splitOff');

  els.btnQuickModel.classList.toggle('active', appState.options.ProjectionModel === '3vp');
  els.btnQuickModel.textContent =
    appState.options.ProjectionModel === '3vp' ? tr('lobby.proj3vp') : tr('lobby.projSirius');
}


export function updateLobbyOffsetBadge() {
  if (appState.lobbyMode === 'course') {
    if (els.lobbyOffsetBadge) {
      els.lobbyOffsetBadge.textContent = '';
      els.lobbyOffsetBadge.classList.add('hidden');
    }
    const first = actions.getSelectedCourseFirstTrack?.();
    const courseMs =
      first?.song && first?.diff ? getEffectiveChartOffsetMs(first.song.id, first.diff.id) : 0;
    const courseLabel = courseMs !== 0 ? `OFFSET ${courseMs > 0 ? '+' : ''}${courseMs}ms` : '';
    if (els.launchCustomOffsetBadge) {
      els.launchCustomOffsetBadge.textContent = courseLabel;
      els.launchCustomOffsetBadge.classList.toggle('hidden', !courseLabel);
    }
    return;
  }
  const song = appState.selectedSong;
  const diff = appState.selectedDiff;
  const ms = song && diff ? getEffectiveChartOffsetMs(song.id, diff.id) : 0;
  const label = ms !== 0 ? `OFFSET ${ms > 0 ? '+' : ''}${ms}ms` : '';
  if (els.lobbyOffsetBadge) {
    els.lobbyOffsetBadge.textContent = label;
    els.lobbyOffsetBadge.classList.toggle('hidden', !label);
  }
  if (els.launchCustomOffsetBadge) {
    els.launchCustomOffsetBadge.textContent = label;
    els.launchCustomOffsetBadge.classList.toggle('hidden', !label);
  }
}

export function initLobbyUI() {
  function closeUtilityMenu() {
  appState.utilityMenuOpen = false;
  els.utilityMenuPopover?.classList.add('hidden');
  els.btnOpenUtilityMenu?.setAttribute('aria-expanded', 'false');
}

  function setFilterModalTab(tab = 'filter') {
  document.querySelectorAll('[data-filter-tab]').forEach((t) => {
    const active = t.dataset.filterTab === tab;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-filter-pane]').forEach((p) => {
    p.classList.toggle('active', p.dataset.filterPane === tab);
  });
  const body = els.filterModal?.querySelector('.options-body');
  if (body) body.scrollTop = 0;
}

  function openFilterModal(tab = 'filter') {
  closeUtilityMenu();
  setFilterModalTab(tab);
  els.filterModal?.classList.remove('hidden');
  els.btnToggleFilters?.setAttribute('aria-expanded', 'true');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      drawDensityChart(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(actions.refreshAllFastScrollbars);
  if (tab === 'filter') {
    requestAnimationFrame(() => els.songSearchInput?.focus());
  }
}

  function closeFilterModal() {
  els.filterModal?.classList.add('hidden');
  els.btnToggleFilters?.setAttribute('aria-expanded', 'false');
}

  let quickMetaSeq = 0;

  async function refreshQuickSettingsChartMeta(song, diff) {
    const seq = ++quickMetaSeq;
    if (els.launchModelLabel) {
      els.launchModelLabel.textContent = getProjectionModelLabel(appState.options.ProjectionModel);
    }
    if (!song || !diff) {
      if (els.launchDiffBadge) {
        els.launchDiffBadge.textContent = 'RANDOM';
        els.launchDiffBadge.style.setProperty('--diff-color', '#64748b');
        els.launchDiffBadge.classList.remove('is-olivier');
      }
      if (els.launchNoteCount) els.launchNoteCount.textContent = '-';
      if (els.launchOffsetVal) els.launchOffsetVal.textContent = '-';
      return;
    }
    if (els.launchDiffBadge) {
      els.launchDiffBadge.textContent = `${diff.name} Lv.${diff.level}`;
      applyDiffChipStyle(els.launchDiffBadge, diff);
    }
    if (els.launchNoteCount) els.launchNoteCount.textContent = '…';
    if (els.launchOffsetVal) els.launchOffsetVal.textContent = '…';
    try {
      const { configCsv, chartCsv } = await resolveSongChartData(song, diff);
      if (seq !== quickMetaSeq) return;
      const cfg = parseMusicConfig(configCsv);
      const rows = parseChartCsv(chartCsv, cfg.delaySeconds);
      const compiled = compileChart(rows, appState.options);
      if (els.launchNoteCount) els.launchNoteCount.textContent = String(compiled.judgedNoteCount);
      if (els.launchOffsetVal) els.launchOffsetVal.textContent = `${cfg.delaySeconds.toFixed(2)}s`;
    } catch {
      if (seq !== quickMetaSeq) return;
      if (els.launchNoteCount) els.launchNoteCount.textContent = '-';
      if (els.launchOffsetVal) els.launchOffsetVal.textContent = '-';
    }
  }

  function openQuickSettingsModal() {
  closeUtilityMenu();
  actions.syncOptionsUI?.();
  if (appState.screen === 'result' && appState.activeCourse) {
    const ac = appState.activeCourse;
    const trk = !ac.pendingFinal
      ? ac.tracks[ac.trackIndex + 1]
      : ac.tracks[ac.trackIndex];
    refreshQuickSettingsChartMeta(trk?.song, trk?.diff);
    actions.syncQuickChartOffsetUI?.(trk?.song || null, trk?.diff || null);
  } else if (appState.lobbyMode === 'course') {
    const first = actions.getSelectedCourseFirstTrack?.();
    refreshQuickSettingsChartMeta(first?.song || null, first?.diff || null);
    actions.syncQuickChartOffsetUI?.(first?.song || null, first?.diff || null);
  } else {
    refreshQuickSettingsChartMeta(appState.selectedSong, appState.selectedDiff);
    actions.syncQuickChartOffsetUI?.(appState.selectedSong, appState.selectedDiff);
  }
  els.quickSettingsModal?.classList.remove('hidden');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      drawDensityChart(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(actions.refreshAllFastScrollbars);
}

  function closeQuickSettingsModal() {
  els.quickSettingsModal?.classList.add('hidden');
}

  let levelStatsJobSeq = 0;

  function cancelLevelStatsJob() {
    levelStatsJobSeq += 1;
  }

  function formatMetricValue(field, val) {
    if (!Number.isFinite(val)) return '-';
    if (field === 'judgedCount') return String(Math.round(val));
    if (field === 'durationSec') return formatMmSs(val);
    return `${val.toFixed(1)}`;
  }

  function renderLevelStatsView(song, diff, entries, doneCount, totalCount) {
    if (!els.insightLevelStatsBody || !song || !diff) return;
    els.insightLevelStatsTitle?.closest('.insight-target-head')?.classList.remove('hidden');
    els.insightLevelStatsBody?.closest('[data-insight-pane]')?.classList.remove('is-excluded');
    if (els.insightLevelStatsTitle) {
      els.insightLevelStatsTitle.textContent = tr('insight.levelStatsTitle', {
        diff: diff.name,
        lv: diff.level,
      });
    }
    if (els.insightLevelStatsCount) {
      els.insightLevelStatsCount.textContent = tr('insight.levelStatsCount', {
        n: entries.length,
      });
    }
    if (els.insightLevelStatsProgress) {
      const loading = doneCount < totalCount;
      els.insightLevelStatsProgress.classList.toggle('hidden', !loading);
      if (loading) {
        const pct = Math.round((doneCount / Math.max(1, totalCount)) * 100);
        if (els.insightLevelStatsFill) els.insightLevelStatsFill.style.width = `${pct}%`;
        if (els.insightLevelStatsStatus) {
          els.insightLevelStatsStatus.textContent = tr('insight.levelStatsLoading', {
            done: doneCount,
            total: totalCount,
          });
        }
      }
    }

    const currentKey = makeRecordKey(song.id, diff.id);
    const summary = summarizeLevelStats(entries, currentKey);
    if (summary.count === 0) {
      els.insightLevelStatsBody.innerHTML =
        doneCount >= totalCount
          ? `<div class="lpw-empty">${escapeHtml(tr('insight.levelStatsNoPeers'))}</div>`
          : '';
      return;
    }

    const metricSpecs = [
      { key: 'notes', field: 'judgedCount', label: tr('insight.statNotes'), unit: '' },
      { key: 'avgNps', field: 'avgNps', label: tr('insight.statAvgNps'), unit: ' NPS' },
      { key: 'peakNps', field: 'peakNps', label: tr('insight.statPeakNps'), unit: ' NPS' },
      { key: 'duration', field: 'durationSec', label: tr('insight.statDur'), unit: '' },
    ];

    const cardsHtml = metricSpecs
      .map((spec) => {
        const m = summary[spec.key];
        if (!m) return '';
        const avgRatio =
          m.max > m.min ? Math.max(0, Math.min(1, (m.mean - m.min) / (m.max - m.min))) : 0.5;
        const trendClass =
          m.current !== null ? (m.current >= m.mean ? 'stat-above' : 'stat-below') : '';
        const curHtml =
          m.current !== null
            ? `${formatMetricValue(spec.field, m.current)}${spec.unit}${
                m.deltaPct !== null
                  ? `<em class="${trendClass}">(${m.deltaPct >= 0 ? '+' : ''}${m.deltaPct.toFixed(0)}%)</em>`
                  : ''
              }`
            : '-';
        const rankHtml =
          m.rank !== null
            ? `<div class="level-stat-sub tnum ${trendClass}">${escapeHtml(
                tr('insight.levelStatsRank', {
                  rank: m.rank,
                  total: m.count,
                  pct: m.topPercent,
                })
              )}</div>`
            : '';

        return `
          <div class="level-stat-card">
            <div class="level-stat-head">
              <span>${escapeHtml(spec.label)}</span>
              <strong class="tnum">${curHtml}</strong>
            </div>
            <div class="level-stat-track" aria-hidden="true">
              <span class="level-stat-avg-tick" style="left:${(avgRatio * 100).toFixed(1)}%"></span>
              ${
                m.positionRatio !== null
                  ? `<span class="level-stat-cur-dot" style="left:${(m.positionRatio * 100).toFixed(1)}%"></span>`
                  : ''
              }
            </div>
            <div class="level-stat-range tnum">
              <span>${escapeHtml(tr('insight.levelStatsMin'))} ${formatMetricValue(spec.field, m.min)}</span>
              <span>${escapeHtml(tr('insight.levelStatsAvg'))} ${formatMetricValue(spec.field, m.mean)}</span>
              <span>${escapeHtml(tr('insight.levelStatsMed'))} ${formatMetricValue(spec.field, m.median)}</span>
              <span>${escapeHtml(tr('insight.levelStatsMax'))} ${formatMetricValue(spec.field, m.max)}</span>
            </div>
            ${rankHtml}
          </div>
        `;
      })
      .join('');

    const curComp = summary.currentComp;
    const lvComp = summary.levelComp;
    const compItems = [
      { label: 'TAP', cur: curComp?.tapPct, lv: lvComp.tapPct },
      { label: 'CRIT', cur: curComp?.critPct, lv: lvComp.critPct },
      { label: 'HOLD', cur: curComp?.holdPct, lv: lvComp.holdPct },
      { label: 'FLICK', cur: curComp?.flickPct, lv: lvComp.flickPct },
    ];
    const compHtml = `
      <div class="level-stat-card">
        <div class="level-stat-head">
          <span>${escapeHtml(tr('insight.levelStatsCompTitle'))}</span>
        </div>
        <div class="level-comp-row tnum">
          ${compItems
            .map((c) => {
              let diffHtml = '';
              if (curComp) {
                const diffPct = c.cur - c.lv;
                const diffCls =
                  diffPct > 0.05 ? 'stat-above' : diffPct < -0.05 ? 'stat-below' : 'stat-neutral';
                diffHtml = `<small class="${diffCls}">${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%</small>`;
              }
              return `
            <div class="level-comp-cell">
              <span>${c.label}</span>
              <strong>${c.lv.toFixed(1)}%</strong>
              ${diffHtml}
            </div>
          `;
            })
            .join('')}
        </div>
      </div>
    `;

    const benchHtml =
      summary.notes && summary.avgNps && summary.peakNps
        ? `
      <div class="level-stat-card">
        <div class="level-stat-head">
          <span>${escapeHtml(tr('insight.levelStatsExtremes'))}</span>
        </div>
        <div class="level-bench-grid tnum">
          <div class="level-bench-item">
            <span>${escapeHtml(tr('insight.levelStatsMaxNotes'))} · ${Math.round(summary.notes.max)}</span>
            <strong title="${escapeHtml(summary.notes.maxSong)}">${escapeHtml(summary.notes.maxSong)}</strong>
          </div>
          <div class="level-bench-item">
            <span>${escapeHtml(tr('insight.levelStatsMinNotes'))} · ${Math.round(summary.notes.min)}</span>
            <strong title="${escapeHtml(summary.notes.minSong)}">${escapeHtml(summary.notes.minSong)}</strong>
          </div>
          <div class="level-bench-item">
            <span>${escapeHtml(tr('insight.levelStatsMaxNps'))} · ${summary.avgNps.max.toFixed(1)}</span>
            <strong title="${escapeHtml(summary.avgNps.maxSong)}">${escapeHtml(summary.avgNps.maxSong)}</strong>
          </div>
          <div class="level-bench-item">
            <span>${escapeHtml(tr('insight.levelStatsMaxPeak'))} · ${summary.peakNps.max.toFixed(1)}</span>
            <strong title="${escapeHtml(summary.peakNps.maxSong)}">${escapeHtml(summary.peakNps.maxSong)}</strong>
          </div>
        </div>
      </div>
    `
        : '';

    els.insightLevelStatsBody.innerHTML = cardsHtml + compHtml + benchHtml;
    actions.refreshAllFastScrollbars?.();
  }

  async function renderLevelStatsTab(song, diff) {
    if (!song || !diff) return;
    const jobId = ++levelStatsJobSeq;

    if (!isEligibleForLevelStats(song)) {
      els.insightLevelStatsProgress?.classList.add('hidden');
      els.insightLevelStatsTitle?.closest('.insight-target-head')?.classList.add('hidden');
      els.insightLevelStatsBody?.closest('[data-insight-pane]')?.classList.add('is-excluded');
      if (els.insightLevelStatsBody) {
        const reason = song.isYaneura ? tr('common.yaneuraReason') : 'Long Ver.';
        els.insightLevelStatsBody.innerHTML = renderInsightExcludedHtml(
          reason,
          tr('insight.tabStats')
        );
      }
      actions.refreshAllFastScrollbars?.();
      return;
    }

    const targets = getLevelStatsPoolTargets(diff);
    await loadPrecomputedLevelStats(levelStatsMap);
    if (jobId !== levelStatsJobSeq) return;

    // 현재 선택된 곡의 이미 컴파일된 인사이트가 있으면 캐시에 즉시 반영
    const curIns = appState.lastCompiledInsight;
    const curKey = makeRecordKey(song.id, diff.id);
    if (curIns && curIns.songId === song.id && curIns.diffId === diff.id && curIns.judgedCount > 0) {
      levelStatsMap.set(curKey, {
        judgedCount: curIns.judgedCount,
        avgNps: curIns.avgNps,
        peakNps: curIns.peakNps,
        durationSec: song.durationSec || 0,
        cTap: curIns.cTap,
        cCrit: curIns.cCrit,
        cHold: curIns.cHold,
        cFlick: curIns.cFlick,
        patternIds: extractPatternFilterIds(curIns.patterns),
      });
    }

    const collectEntries = () => {
      const out = [];
      for (const t of targets) {
        const cached = levelStatsMap.get(t.key);
        if (cached) {
          out.push({ key: t.key, title: t.song.title, ...cached });
        }
      }
      return out;
    };

    const missing = targets.filter((t) => !levelStatsMap.has(t.key));
    let doneCount = targets.length - missing.length;
    renderLevelStatsView(song, diff, collectEntries(), doneCount, targets.length);
    if (missing.length === 0) return;

    const CONCURRENCY = 6;
    let cursor = 0;
    let dirtySaves = 0;

    const worker = async () => {
      while (jobId === levelStatsJobSeq) {
        const idx = cursor++;
        if (idx >= missing.length) break;
        const t = missing[idx];
        try {
          let csv = t.diff.csv || null;
          if (!csv && t.diff.chartUrl) {
            csv = await fetchTextCached(t.diff.chartUrl, 'chart');
          }
          if (csv && jobId === levelStatsJobSeq) {
            const compiled = compileChart(parseChartCsv(csv, 0), DEFAULT_OPTIONS);
            if (compiled.judgedNoteCount > 0) {
              const meta = extractCompiledChartMeta(t.song, t.diff, compiled);
              levelStatsMap.set(t.key, meta);
              saveLevelStatEntry(t.key, meta);
              dirtySaves++;
            }
          }
        } catch {
          // 개별 곡 로드 실패는 건너뜀
        } finally {
          doneCount++;
          if (jobId === levelStatsJobSeq) {
            if (doneCount === targets.length || doneCount % 4 === 0) {
              renderLevelStatsView(song, diff, collectEntries(), doneCount, targets.length);
            }
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, missing.length) }, () => worker())
    );
    if (jobId === levelStatsJobSeq) {
      renderLevelStatsView(song, diff, collectEntries(), targets.length, targets.length);
    }
  }

  function setChartInsightTab(tab = 'chart') {
  const nextTab = tab === 'rating' ? 'rating' : tab === 'stats' ? 'stats' : 'chart';
  appState.activeInsightTab = nextTab;
  document.querySelectorAll('[data-insight-tab]').forEach((t) => {
    const active = t.dataset.insightTab === nextTab;
    t.classList.toggle('active', active);
    t.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-insight-pane]').forEach((p) => {
    p.classList.toggle('active', p.dataset.insightPane === nextTab);
  });
  const body = els.chartInsightModal?.querySelector('.options-body');
  if (body) body.scrollTop = 0;
  if (nextTab === 'stats') {
    renderLevelStatsTab(appState.selectedSong, appState.selectedDiff);
  }
  requestAnimationFrame(() => {
    if (nextTab === 'rating' && appState.lastRateCurveData) {
      drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (nextTab === 'chart' && appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      drawDensityChart(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
    actions.refreshAllFastScrollbars?.();
  });
}

document.querySelectorAll('[data-insight-tab]').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    setChartInsightTab(tabBtn.dataset.insightTab);
  });
});

  function openChartInsightModal(initialTab = 'chart') {
  closeUtilityMenu();
  if (deferredLaunchTimer || !appState.lastCompiledInsight) {
    updateLaunchCardAsync({ deferChartAnalysis: false });
  }
  els.chartInsightModal?.classList.remove('hidden');
  setChartInsightTab(initialTab);
}

  function closeChartInsightModal() {
  cancelLevelStatsJob();
  els.chartInsightModal?.classList.add('hidden');
}

  function openSelectedSongFolderAndScroll() {
  const filtered = getFilteredSongList();
  const folders = groupSongsIntoFolders(
    filtered,
    appState.filters.folderBy,
    getEffectiveDifficultyFilter(),
    appState.filters.minLevel,
    appState.filters.maxLevel,
    appState.bookmarks.folders,
    appState.filters.sortOrder,
    isYaneuraSplitLevel()
  );
  appState.openFolders.clear();
  const selFolder = appState.selectedSong
    ? folders.find((fo) =>
        fo.songs.some(
          (s) =>
            s.id === appState.selectedSong.id &&
            (!s._folderDiff || s._folderDiff.id === appState.selectedDiff?.id)
        )
      ) || folders.find((fo) => fo.songs.some((s) => s.id === appState.selectedSong.id))
    : null;
  if (selFolder) {
    appState.openFolders.add(selFolder.key);
  } else if (folders.length > 0) {
    appState.openFolders.add(folders[0].key);
  }
  appState.folderInitialized = true;
  appState.pendingScrollToSelected = true;
}

// 5개 원형 난이도 선택 버튼
if (els.diffSelectorRow) {
  els.diffSelectorRow.querySelectorAll('[data-diff-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const diffId = Number(btn.dataset.diffSelect);
      const song = appState.selectedSong;
      if (!song) return;
      const target = (song.difficulties || []).find((d) => d.id === diffId);
      if (!target) return;
      appState.activeDifficultyId = diffId;
      selectSongAndDiff(song, target);
      if (appState.filters.viewMode === 'folder') {
        actions.openSelectedSongFolderAndScroll?.();
      } else {
        appState.pendingScrollToSelected = true;
      }
      appState.pendingScrollBehavior = 'smooth';
      renderLobby();
    });
  });
}

document.querySelectorAll('[data-source-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.sourceTab = btn.dataset.sourceTab;
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    const list = getFilteredSongList();
    if (list.length > 0 && !list.some((s) => s.id === appState.selectedSong?.id)) {
      const firstSong = list[0];
      const pref =
        appState.sourceTab === 'yaneura'
          ? firstSong.difficulties[firstSong.difficulties.length - 1] || firstSong.difficulties[0]
          : firstSong.difficulties.find((d) => d.id === appState.activeDifficultyId) ||
            firstSong.difficulties[0];
      selectSongAndDiff(firstSong, pref);
    }
    if (els.songList) els.songList.scrollTop = 0;
    renderLobby();
  });
});

els.btnClearSearch?.addEventListener('click', () => {
  appState.filters.query = '';
  if (els.songSearchInput) els.songSearchInput.value = '';
  renderLobby();
});

els.songSearchInput?.addEventListener('input', (e) => {
  appState.filters.query = e.target.value;
  appState.siriusPageLimit = 400;
  renderLobby();
});

document.querySelectorAll('[data-filter-tab]').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    setFilterModalTab(tabBtn.dataset.filterTab);
  });
});

els.btnToggleFilters.addEventListener('click', () => openFilterModal('filter'));
els.btnOpenSortFilter?.addEventListener('click', () => openFilterModal('sort'));
els.btnCloseFilterModal?.addEventListener('click', closeFilterModal);
els.btnApplyFilterModal?.addEventListener('click', closeFilterModal);

els.btnOpenQuickSettings?.addEventListener('click', openQuickSettingsModal);
els.btnCloseQuickSettings?.addEventListener('click', () => {
  actions.discardPendingQuickChartOffset?.();
  closeQuickSettingsModal();
});
els.btnDoneQuickSettings?.addEventListener('click', () => {
  actions.commitPendingQuickChartOffset?.();
  closeQuickSettingsModal();
});
els.btnOpenOptionsFromQuick?.addEventListener('click', () => {
  actions.commitPendingQuickChartOffset?.();
  closeQuickSettingsModal();
  actions.syncOptionsUI?.();
  const body = els.optionsModal?.querySelector('.options-body');
  if (body) body.scrollTop = 0;
  els.optionsModal.classList.remove('hidden');
});

els.btnOpenChartInfo?.addEventListener('click', openChartInsightModal);
els.btnCloseChartInsight?.addEventListener('click', closeChartInsightModal);
els.btnDoneChartInsight?.addEventListener('click', closeChartInsightModal);

if (els.lobbyPreviewWidget) {
  const lpwEl = els.lobbyPreviewWidget;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let isDragging = false;
  let suppressNextClick = false;
  let suppressTimer = 0;

  const resetPointerState = () => {
    activePointerId = null;
    isDragging = false;
    lastDx = 0;
  };

  lpwEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.lpw-dot')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    activePointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastDx = 0;
    isDragging = false;
  });

  lpwEl.addEventListener('pointermove', (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!isDragging) {
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
        isDragging = true;
        try {
          lpwEl.setPointerCapture?.(e.pointerId);
        } catch {
          // ignore if pointer capture is unavailable
        }
      } else {
        return;
      }
    }
    lastDx = dx;
    const idx = LOBBY_PREVIEW_MODES.indexOf(
      normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget)
    );
    const atLeftBound = idx === 0 && dx > 0;
    const atRightBound = idx === LOBBY_PREVIEW_MODES.length - 1 && dx < 0;
    const effectiveDx = atLeftBound || atRightBound ? dx * 0.25 : dx;
    applyLobbyPreviewSlideTransform(effectiveDx, true);
  });

  const finishSwipe = (e) => {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    if (lpwEl.hasPointerCapture?.(e.pointerId)) {
      try {
        lpwEl.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (isDragging) {
      const dx = e.type === 'pointercancel' ? 0 : lastDx;
      const idx = LOBBY_PREVIEW_MODES.indexOf(
        normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget)
      );
      suppressNextClick = true;
      clearTimeout(suppressTimer);
      suppressTimer = setTimeout(() => {
        suppressNextClick = false;
      }, 180);

      if (e.type !== 'pointercancel' && dx <= -28 && idx < LOBBY_PREVIEW_MODES.length - 1) {
        setLobbyPreviewMode(LOBBY_PREVIEW_MODES[idx + 1]);
      } else if (e.type !== 'pointercancel' && dx >= 28 && idx > 0) {
        setLobbyPreviewMode(LOBBY_PREVIEW_MODES[idx - 1]);
      } else {
        applyLobbyPreviewSlideTransform(0, false);
      }
    }
    resetPointerState();
  };

  lpwEl.addEventListener('pointerup', finishSwipe);
  lpwEl.addEventListener('pointercancel', finishSwipe);

  lpwEl.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-lpw-slide]');
    if (dot) {
      e.stopPropagation();
      setLobbyPreviewMode(dot.dataset.lpwSlide);
      return;
    }
    if (suppressNextClick) {
      suppressNextClick = false;
      clearTimeout(suppressTimer);
      return;
    }
    openChartInsightModal(normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget));
  });

  lpwEl.addEventListener('keydown', (e) => {
    const idx = LOBBY_PREVIEW_MODES.indexOf(
      normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget)
    );
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setLobbyPreviewMode(LOBBY_PREVIEW_MODES[Math.max(0, idx - 1)]);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setLobbyPreviewMode(LOBBY_PREVIEW_MODES[Math.min(LOBBY_PREVIEW_MODES.length - 1, idx + 1)]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openChartInsightModal(normalizeLobbyPreviewMode(appState.options.LobbyPreviewWidget));
    }
  });
}

els.btnOpenUtilityMenu?.addEventListener('click', (e) => {
  e.stopPropagation();
  appState.utilityMenuOpen = !appState.utilityMenuOpen;
  els.utilityMenuPopover?.classList.toggle('hidden', !appState.utilityMenuOpen);
  els.btnOpenUtilityMenu.setAttribute('aria-expanded', String(appState.utilityMenuOpen));
  if (appState.utilityMenuOpen) requestAnimationFrame(actions.refreshAllFastScrollbars);
});

document.addEventListener('click', (e) => {
  if (
    appState.utilityMenuOpen &&
    els.utilityMenuPopover &&
    !els.utilityMenuPopover.contains(e.target) &&
    !els.btnOpenUtilityMenu?.contains(e.target)
  ) {
    closeUtilityMenu();
  }
});

// 모달 배경 클릭 시 닫기
[
  [els.filterModal, closeFilterModal],
  [els.quickSettingsModal, () => { actions.discardPendingQuickChartOffset?.(); closeQuickSettingsModal(); }],
  [els.chartInsightModal, closeChartInsightModal],
  [els.optionsModal, () => actions.closeOptions?.(false)],
  [els.profileModal, () => els.profileModal?.classList.add('hidden')],
  [els.bookmarkModal, () => els.bookmarkModal?.classList.add('hidden')],
  [els.importModal, () => els.importModal?.classList.add('hidden')],
  [els.vp3Modal, () => els.vp3Modal?.classList.add('hidden')],
].forEach(([modal, closer]) => {
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closer();
  });
});

document.querySelectorAll('[data-view-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.viewMode;
    const prevMode = appState.filters.viewMode;
    appState.filters.viewMode = nextMode;
    if (nextMode === 'folder' && prevMode !== 'folder') {
      openSelectedSongFolderAndScroll();
    } else if (nextMode === 'list' && prevMode !== 'list') {
      appState.pendingScrollToSelected = true;
      appState.pendingScrollBehavior = 'instant';
    }
    renderLobby();
  });
});

// 🎲 랜덤 선곡
els.btnRandomSong.addEventListener('click', () => {
  const list = getFilteredSongList();
  if (list.length === 0) return;
  const basePool =
    list.length > 1 && appState.selectedSong
      ? list.filter((s) => s.id !== appState.selectedSong.id)
      : list;
  const preferredDiffId =
    appState.filters.difficulty !== 'all'
      ? Number(appState.filters.difficulty)
      : appState.selectedDiff?.id || appState.activeDifficultyId || null;
  const isRangeUnfiltered =
    appState.filters.minLevel <= LEVEL_BOUNDS.min &&
    appState.filters.maxLevel >= LEVEL_BOUNDS.max;
  let pool = basePool;
  if (appState.filters.difficulty === 'all' && isRangeUnfiltered && preferredDiffId) {
    const matchingDiffPool = basePool.filter((s) =>
      (s.difficulties || []).some((d) => d.id === preferredDiffId)
    );
    if (matchingDiffPool.length > 0) {
      pool = matchingDiffPool;
    }
  }
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  const diff = getTargetDifficulty(
    chosen,
    appState.filters.difficulty,
    appState.filters.minLevel,
    appState.filters.maxLevel,
    preferredDiffId
  );
  selectSongAndDiff(chosen, diff);
  if (appState.filters.viewMode === 'folder') {
    openSelectedSongFolderAndScroll();
  } else {
    appState.pendingScrollToSelected = true;
  }
  renderLobby();
});

document.querySelectorAll('[data-filter-diff]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.difficulty = btn.dataset.filterDiff;
    if (btn.dataset.filterDiff !== 'all') {
      appState.activeDifficultyId = Number(btn.dataset.filterDiff);
    }
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    if (appState.filters.viewMode === 'folder') {
      openSelectedSongFolderAndScroll();
    } else {
      appState.pendingScrollToSelected = true;
    }
    appState.pendingScrollBehavior = 'smooth';
    renderLobby();
  });
});

document.querySelectorAll('[data-filter-troupe]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.troupe = btn.dataset.filterTroupe;
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
  });
});

document.querySelectorAll('[data-filter-length]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.lengthFilter = btn.dataset.filterLength;
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
  });
});

document.querySelectorAll('[data-filter-play-status]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.filterPlayStatus;
    if (val === 'all') {
      appState.filters.playStatusSet = [];
    } else {
      const set = new Set(appState.filters.playStatusSet || []);
      if (set.has(val)) set.delete(val);
      else set.add(val);
      appState.filters.playStatusSet = set.size >= 3 ? [] : [...set];
    }
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
  });
});

document.querySelectorAll('[data-filter-lamp]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.filterLamp;
    if (val === 'all') {
      appState.filters.lampSet = [];
    } else {
      const set = new Set(appState.filters.lampSet || []);
      if (set.has(val)) set.delete(val);
      else set.add(val);
      appState.filters.lampSet = set.size >= 4 ? [] : [...set];
    }
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
  });
});

async function ensurePatternTagsScannedForCurrentScope() {
  const tagSet = appState.filters.patternTagSet || [];
  if (tagSet.length === 0) {
    patternScanJobSeq++;
    patternScanProgress = null;
    els.filterPatternScanStatus?.classList.add('hidden');
    return;
  }

  const jobId = ++patternScanJobSeq;
  await loadPrecomputedLevelStats(levelStatsMap);
  if (jobId !== patternScanJobSeq) return;
  const effectiveDiff = getEffectiveDifficultyFilter();
  const baseFilters = {
    ...appState.filters,
    patternTagSet: [],
    activeDifficultyId:
      appState.sourceTab === 'sirius' && appState.filters.difficulty === 'all'
        ? Number(effectiveDiff)
        : undefined,
  };
  let preFiltered = filterAndSortSongs(getSourceSongs(), baseFilters, appState.profile.records);
  if (appState.sourceTab === 'sirius' && appState.filters.difficulty === 'all') {
    const activeId = Number(effectiveDiff);
    preFiltered = preFiltered.filter((s) => (s.difficulties || []).some((d) => d.id === activeId));
  }

  const targets = [];
  for (const s of preFiltered) {
    let diffs = s.difficulties || [];
    if (appState.filters.difficulty !== 'all') {
      diffs = diffs.filter((d) => d.id === Number(appState.filters.difficulty));
    } else if (appState.sourceTab === 'sirius') {
      const activeId = Number(effectiveDiff);
      const matched = diffs.filter((d) => d.id === activeId);
      if (matched.length > 0) diffs = matched;
    }
    for (const d of diffs) {
      const key = makeRecordKey(s.id, d.id);
      const cached = levelStatsMap.get(key);
      if (!cached || !Array.isArray(cached.patternIds)) {
        targets.push({ key, song: s, diff: d });
      }
    }
  }

  if (targets.length === 0) {
    patternScanProgress = null;
    els.filterPatternScanStatus?.classList.add('hidden');
    return;
  }

  let done = 0;
  patternScanProgress = { done: 0, total: targets.length };
  if (els.filterPatternScanStatus) {
    els.filterPatternScanStatus.classList.remove('hidden');
    els.filterPatternScanStatus.textContent = tr('filter.patternScanning', patternScanProgress);
  }

  const CONCURRENCY = 6;
  let cursor = 0;
  let dirtySaves = 0;

  const worker = async () => {
    while (jobId === patternScanJobSeq) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const t = targets[idx];
      try {
        let csv = t.diff.csv || null;
        if (!csv && t.diff.chartUrl) {
          csv = await fetchTextCached(t.diff.chartUrl, 'chart');
        }
        if (csv && jobId === patternScanJobSeq) {
          const compiled = compileChart(parseChartCsv(csv, 0), DEFAULT_OPTIONS);
          if (compiled.judgedNoteCount > 0) {
            const meta = extractCompiledChartMeta(t.song, t.diff, compiled);
            levelStatsMap.set(t.key, meta);
            saveLevelStatEntry(t.key, meta);
            dirtySaves++;
          }
        }
      } catch {
        // skip failed chart
      } finally {
        done++;
        if (jobId === patternScanJobSeq) {
          patternScanProgress = { done, total: targets.length };
          if (done === targets.length || done % 6 === 0) {
            renderLobby();
          }
        }
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, targets.length) }, () => worker())
  );
  if (jobId === patternScanJobSeq) {
    patternScanProgress = null;
    renderLobby();
  }
}

document.querySelectorAll('[data-filter-pattern-tag]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const val = btn.dataset.filterPatternTag;
    if (val === 'all') {
      appState.filters.patternTagSet = [];
    } else {
      const set = new Set(appState.filters.patternTagSet || []);
      if (set.has(val)) set.delete(val);
      else set.add(val);
      appState.filters.patternTagSet = [...set];
    }
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
    ensurePatternTagsScannedForCurrentScope();
  });
});

document.querySelectorAll('[data-filter-cover-type]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.coverType = btn.dataset.filterCoverType || 'all';
    appState.siriusPageLimit = 400;
    appState.openFolders.clear();
    appState.folderInitialized = false;
    renderLobby();
  });
});

els.filterMinGrade.addEventListener('change', (e) => {
  appState.filters.minGrade = e.target.value;
  appState.siriusPageLimit = 400;
  appState.openFolders.clear();
  appState.folderInitialized = false;
  renderLobby();
});

els.filterMaxGrade.addEventListener('change', (e) => {
  appState.filters.maxGrade = e.target.value;
  appState.siriusPageLimit = 400;
  appState.openFolders.clear();
  appState.folderInitialized = false;
  renderLobby();
});

els.filterCoverType?.addEventListener('change', (e) => {
  appState.filters.coverType = e.target.value;
  appState.siriusPageLimit = 400;
  appState.openFolders.clear();
  appState.folderInitialized = false;
  renderLobby();
});

  function updateLevelRange(nextMin, nextMax) {
  let lo = parseLevelInput(nextMin);
  let hi = parseLevelInput(nextMax);
  if (lo === null) lo = 1;
  if (hi === null) hi = 99;
  if (lo > hi) [lo, hi] = [hi, lo];
  appState.filters.minLevel = lo;
  appState.filters.maxLevel = hi;
  appState.siriusPageLimit = 400;
  appState.openFolders.clear();
  appState.folderInitialized = false;
  renderLobby();
}

els.filterMinLevel.addEventListener('change', (e) => {
  updateLevelRange(e.target.value, appState.filters.maxLevel);
});

els.filterMaxLevel.addEventListener('change', (e) => {
  updateLevelRange(appState.filters.minLevel, e.target.value);
});

document.querySelectorAll('[data-sort-by]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.sortBy = btn.dataset.sortBy;
    appState.siriusPageLimit = 400;
    renderLobby();
  });
});

document.querySelectorAll('[data-sort-order]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.sortOrder = btn.dataset.sortOrder === 'desc' ? 'desc' : 'asc';
    appState.siriusPageLimit = 400;
    renderLobby();
  });
});

els.filterSortBy.addEventListener('change', (e) => {
  appState.filters.sortBy = e.target.value;
  appState.siriusPageLimit = 400;
  renderLobby();
});

els.btnSortOrder.addEventListener('click', () => {
  appState.filters.sortOrder = appState.filters.sortOrder === 'desc' ? 'asc' : 'desc';
  appState.siriusPageLimit = 400;
  renderLobby();
});

  function resetAllLobbyFilters() {
  const vm = appState.filters.viewMode;
  const fb = appState.filters.folderBy;
  appState.filters = {
    ...DEFAULT_LIST_FILTERS,
    playStatusSet: [],
    lampSet: [],
    patternTagSet: [],
    viewMode: vm,
    folderBy: fb,
  };
  patternScanJobSeq++;
  patternScanProgress = null;
  if (els.songSearchInput) els.songSearchInput.value = '';
  appState.siriusPageLimit = 400;
  appState.openFolders.clear();
  appState.folderInitialized = false;
  renderLobby();
}

els.btnResetFilters.addEventListener('click', resetAllLobbyFilters);
els.btnQuickResetFilters?.addEventListener('click', resetAllLobbyFilters);

document.querySelectorAll('[data-folder-by]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.filters.folderBy = btn.dataset.folderBy;
    openSelectedSongFolderAndScroll();
    renderLobby();
  });
});

els.btnToggleAllFolders.addEventListener('click', () => {
  const folders = groupSongsIntoFolders(
    getFilteredSongList(),
    appState.filters.folderBy,
    getEffectiveDifficultyFilter(),
    appState.filters.minLevel,
    appState.filters.maxLevel,
    appState.bookmarks.folders,
    appState.filters.sortOrder,
    isYaneuraSplitLevel()
  );
  const allOpen = folders.length > 0 && folders.every((fo) => appState.openFolders.has(fo.key));
  appState.openFolders.clear();
  if (!allOpen) {
    folders.forEach((fo) => appState.openFolders.add(fo.key));
    appState.pendingScrollToSelected = true;
    appState.pendingScrollBehavior = 'smooth';
  }
  appState.folderInitialized = true;
  renderLobby();
});

els.btnRefreshCatalog.addEventListener('click', () => {
  closeUtilityMenu();
  loadExternalCatalogs(true);
});

// --- 공통 버튼 바인딩 ---
els.btnSoundToggle?.addEventListener('click', () => {
  const next = !sound.enabled;
  sound.setEnabled(next);
  sound.ensureContext();
  els.btnSoundToggle.classList.toggle('active', next);
  els.btnSoundToggle.setAttribute('aria-pressed', String(next));
  els.btnSoundToggle.setAttribute('aria-checked', String(next));
  els.btnSoundToggle.querySelector('.icon-sound-on')?.classList.toggle('hidden', !next);
  els.btnSoundToggle.querySelector('.icon-sound-off')?.classList.toggle('hidden', next);
  if (els.soundToggleState) {
    els.soundToggleState.textContent = next ? 'ON' : 'OFF';
    els.soundToggleState.classList.toggle('is-off', !next);
  }
  if (!next) {
    stopLobbyPreviewUI();
  } else if (appState.screen === 'lobby' && !appState.previewUserMuted) {
    autoPlayPreviewForSong(appState.selectedSong, true);
  }
});


els.btnQuickMirror.addEventListener('click', () => {
  appState.options.Mirror = !appState.options.Mirror;
  saveOptions(appState.options);
  actions.syncOptionsUI?.();
  renderLobby();
  updateLaunchCardAsync();
});

els.btnQuickSplitRandom.addEventListener('click', () => {
  appState.options.SplitRandom = !appState.options.SplitRandom;
  saveOptions(appState.options);
  actions.syncOptionsUI?.();
  renderLobby();
  updateLaunchCardAsync();
});

els.btnQuickModel.addEventListener('click', () => {
  appState.options.ProjectionModel =
    appState.options.ProjectionModel === '3vp' ? 'sirius' : '3vp';
  saveOptions(appState.options);
  actions.syncOptionsUI?.();
  renderLobby();
  updateLaunchCardAsync();
});

els.btnStartLive.addEventListener('click', () => {
  if (appState.lobbyMode === 'course') {
    actions.startSelectedCourse?.();
    return;
  }
  actions.startLiveSession?.('live');
});

// 일반 옵션 · 안내/서비스 정보 SIRIUS 3-VP 배지 3회 클릭 -> 3-VP 실측 옵션 & 랩 모달 오픈

els.btnPreviewAudio.addEventListener('click', async () => {
  if (els.btnPreviewAudio.classList.contains('playing')) {
    appState.previewUserMuted = true;
    stopLobbyPreviewUI();
    return;
  }
  appState.previewUserMuted = false;
  autoPlayPreviewForSong(appState.selectedSong, true, { immediate: true });
});


  actions.loadExternalCatalogs = loadExternalCatalogs;
  actions.resolveSongChartData = resolveSongChartData;
  actions.renderLobby = renderLobby;
  actions.updateLaunchCardAsync = updateLaunchCardAsync;
  actions.renderLobbyPreviewWidget = renderLobbyPreviewWidget;
  actions.drawRateCurveChart = drawRateCurveChart;
  actions.drawDensityChart = drawDensityChart;
  actions.autoPlayPreviewForSong = autoPlayPreviewForSong;
  actions.stopLobbyPreviewUI = stopLobbyPreviewUI;
  actions.setPreviewAudioBtnState = setPreviewAudioBtnState;
  actions.selectSongAndDiff = selectSongAndDiff;
  actions.measureVisibleSongListMarquees = measureVisibleSongListMarquees;
  actions.measureRowMarquee = measureRowMarquee;
  actions.openFilterModal = openFilterModal;
  actions.closeFilterModal = closeFilterModal;
  actions.openQuickSettingsModal = openQuickSettingsModal;
  actions.closeQuickSettingsModal = closeQuickSettingsModal;
  actions.openChartInsightModal = openChartInsightModal;
  actions.closeChartInsightModal = closeChartInsightModal;
  actions.redrawOpenInsightCanvas = () => {
    if (!els.chartInsightModal || els.chartInsightModal.classList.contains('hidden')) return;
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      drawRateCurveChart(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      drawDensityChart(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  };
  actions.renderLevelStatsTab = () =>
    renderLevelStatsTab(appState.selectedSong, appState.selectedDiff);
  actions.openSelectedSongFolderAndScroll = openSelectedSongFolderAndScroll;
  actions.closeUtilityMenu = closeUtilityMenu;
  actions.updateLobbyOffsetBadge = updateLobbyOffsetBadge;

  initChartOffsetsSyncFallback();
  updateLobbyOffsetBadge();
  hydrateChartOffsetsFromIdb()
    .then(() => {
      updateLobbyOffsetBadge();
      actions.syncOptionsUI?.();
    })
    .catch(() => {});
  loadPrecomputedLevelStats(levelStatsMap)
    .then((res) => {
      if (res.loaded > 0) {
        renderLobbyPreviewWidget();
      }
    })
    .catch(() => {});
  const scheduleStatsHydrate =
    typeof requestIdleCallback === 'function'
      ? (fn) => requestIdleCallback(fn, { timeout: 1500 })
      : (fn) => setTimeout(fn, 250);
  scheduleStatsHydrate(() => {
    hydrateAndMigrateLevelStatsCache(levelStatsMap)
      .then((res) => {
        if (res.loaded > 0 || res.migrated > 0) {
          renderLobbyPreviewWidget();
        }
      })
      .catch(() => {});
  });
}
