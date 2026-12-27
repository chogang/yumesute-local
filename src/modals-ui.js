/**
 * 옵션, 프로필, 통계, 북마크, 3-VP 랩, 온보딩, 파일 임포트 모달 컨트롤러
 */
import {
  CONFIG,
  DEFAULT_OPTIONS,
  DEFAULT_SHORTCUTS,
  DIFF_COLORS,
  formatKeyLabel,
  LANE_KEYS,
  RESOLUTION_DPR_MAP,
  UI_SCALE_PRESETS,
} from './config.js';
import { loadLanguageDict, normalizeLang, t } from './i18n.js';
import { getEffectiveDisplayMs } from './math.js';
import { compileChart, parseChartCsv, parseMusicConfig } from './parser.js';
import { GRADE_SELECT_OPTIONS, LEVEL_SELECT_OPTIONS } from './catalog.js';
import {
  calculateOlivierSeishou,
  computeDifficultyStats,
  computePlayerStats,
  createEmptyProfile,
  exportProfileJson,
  getAccuracyTier,
  getRateTier,
  getSeishouTier,
  getTierProgressPercent,
  importProfileJson,
  RATE_TIERS,
  saveProfile,
  SEISHOU_TIERS,
} from './profile.js';
import {
  addBookmarkFolder,
  buildBookmarkShareUrl,
  decodeBookmarkShareToken,
  deleteBookmarkFolder,
  exportAllBookmarksJson,
  exportBookmarkFolderJson,
  importBookmarksJson,
  renameBookmarkFolder,
  saveBookmarks,
  toggleSongInBookmarkFolder,
} from './bookmarks.js';
import { getEarnedCourseTrophies } from './courses.js';
import {
  clampChartOffsetMs,
  clearAllChartOffsets,
  clearAssetAndCatalogCacheInIdb,
  exportChartOffsetsRecord,
  getAssetCacheStats,
  getChartOffsetDetail,
  getEffectiveChartOffsetMs,
  getSavedChartOffsetCount,
  importChartOffsetsRecord,
  resolveChartOffset,
  setChartOffset,
  switchOffsetScope,
} from './storage-db.js';
import { escapeHtml, getSongRowThumbUrl } from './utils.js';
import {
  actions,
  appState,
  applyLightweightMode,
  DIFF_META_BY_ID,
  els,
  ensureBuiltinChartsLoaded,
  getActiveLiveOptions,
  getAllCatalogSongsForStats,
  LANG_SELECTED_KEY,
  ONBOARDING_KEY,
  saveLobbySession,
  saveOptions,
  setLaunchStatus,
  sound,
  textCache,
  tr,
} from './state.js';

export function populateLevelSelectOptions() {
  const buildOptions = (sel) => {
    if (!sel) return;
    sel.innerHTML = '';
    for (const opt of LEVEL_SELECT_OPTIONS) {
      const el = document.createElement('option');
      el.value = String(opt.value);
      el.textContent = opt.label;
      sel.appendChild(el);
    }
  };
  buildOptions(els.filterMinLevel);
  buildOptions(els.filterMaxLevel);
}

export function populateGradeSelectOptions() {
  const prevMin = els.filterMinGrade?.value || 'all';
  const prevMax = els.filterMaxGrade?.value || 'all';
  const build = (sel, allLabel) => {
    if (!sel) return;
    sel.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = allLabel;
    sel.appendChild(allOpt);
    for (const g of GRADE_SELECT_OPTIONS) {
      const el = document.createElement('option');
      el.value = g;
      el.textContent = g;
      sel.appendChild(el);
    }
  };
  build(els.filterMinGrade, tr('filter.minNone'));
  build(els.filterMaxGrade, tr('filter.maxNone'));
  if (els.filterMinGrade) els.filterMinGrade.value = prevMin;
  if (els.filterMaxGrade) els.filterMaxGrade.value = prevMax;
}

export async function renderVp3BuiltinList() {
  if (!els.vp3BuiltinList) return;
  if (appState.builtinSongs.length === 0) {
    await ensureBuiltinChartsLoaded().catch(() => {});
  }
  els.vp3BuiltinList.innerHTML = '';
  for (const song of appState.builtinSongs) {
    const row = document.createElement('div');
    row.className = 'vp3-demo-row';
    const info = document.createElement('div');
    info.innerHTML = `<strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.artist)}</small>`;
    const btns = document.createElement('div');
    btns.className = 'vp3-demo-btns';
    for (const d of song.difficulties) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `diff-btn${d.id === 5 ? ' is-olivier' : ''}`;
      b.style.setProperty('--diff-color', d.color || '#f472b6');
      b.textContent = `${d.name} ${d.level}`;
      b.addEventListener('click', () => {
        els.vp3Modal.classList.add('hidden');
        appState.selectedSong = song;
        appState.selectedDiff = d;
        actions.startLiveSession?.('live');
      });
      btns.appendChild(b);
    }
    row.appendChild(info);
    row.appendChild(btns);
    els.vp3BuiltinList.appendChild(row);
  }
}

function getDisplayPlayerStats() {
  const real = computePlayerStats(appState.profile, getAllCatalogSongsForStats());
  if (!appState.options.DebugStatsOverride) {
    return real;
  }
  const totalRate = Math.round(
    Math.max(0, Math.min(1500, Number(appState.options.DebugPlayerRate) || 0)) * 100
  ) / 100;
  const seishouPercent = Math.round(
    Math.max(0, Math.min(100, Number(appState.options.DebugSeishouPercent) || 0)) * 100
  ) / 100;
  const rateTier = getRateTier(totalRate);
  const nextRateTier = [...RATE_TIERS].reverse().find((t) => t.min > totalRate) || null;
  const seishouTier = getSeishouTier(seishouPercent);
  const nextSeishouTier = [...SEISHOU_TIERS].reverse().find((t) => t.min > seishouPercent) || null;
  const totalEarnedSeishou =
    real.totalMaxSeishou > 0
      ? Math.round((real.totalMaxSeishou * seishouPercent) / 100)
      : 0;
  return {
    ...real,
    totalRate,
    rateTier,
    nextRateTier,
    seishouPercent,
    seishouTier,
    nextSeishouTier,
    totalEarnedSeishou,
  };
}

const lastPillStarTierIds = new Map();

function applyPlayerStatPill(pillEl, rateEl, starEl, starIconEl, starGradEl, stats, cacheKey) {
  if (rateEl) rateEl.textContent = stats.totalRate.toFixed(2);
  if (starEl) starEl.textContent = `${stats.seishouPercent.toFixed(2)}%`;

  const starTierId = stats.seishouTier?.id || 'base';
  const rateGlow = stats.rateTier?.glow || null;
  const starGlow = stats.seishouTier?.glow || null;
  const isRainbowGlow = rateGlow === 'rainbow' || starGlow === 'rainbow';
  const isGoldGlow = !isRainbowGlow && (rateGlow === 'gold' || starGlow === 'gold');

  if (pillEl) {
    pillEl.style.setProperty('--rate-tier-css', stats.rateTier.css);
    pillEl.style.setProperty('--rate-tier-text-css', stats.rateTier.textCss || stats.rateTier.css);
    pillEl.style.setProperty('--star-tier-css', stats.seishouTier.css);
    pillEl.classList.toggle('tier-glow-rainbow', isRainbowGlow);
    pillEl.classList.toggle('tier-glow-gold', isGoldGlow);
    pillEl.classList.toggle('is-base-rate-tier', stats.totalRate < 200);
  }

  if (starGradEl && lastPillStarTierIds.get(cacheKey) !== starTierId) {
    lastPillStarTierIds.set(cacheKey, starTierId);
    const stops = stats.seishouTier?.iconStops || ['#cbd5e1', '#94a3b8', '#64748b'];
    const ns = 'http://www.w3.org/2000/svg';
    starGradEl.replaceChildren(
      ...stops.map((color, idx) => {
        const stopEl = document.createElementNS(ns, 'stop');
        const pct = stops.length <= 1 ? 0 : Math.round((idx / (stops.length - 1)) * 100);
        stopEl.setAttribute('offset', `${pct}%`);
        stopEl.setAttribute('stop-color', color);
        return stopEl;
      })
    );
  }

  if (starIconEl) {
    starIconEl.classList.toggle('is-tier-glow', starGlow === 'rainbow');
  }
}

export function updateProfileHeaderChips() {
  const stats = getDisplayPlayerStats();
  applyPlayerStatPill(
    els.btnOpenProfile,
    els.headerRateChip,
    els.headerStarChip,
    els.headerStarIcon,
    els.headerStarGrad,
    stats,
    'header'
  );
  if (els.vp3StatsPreview) {
    applyPlayerStatPill(
      els.vp3StatsPreview,
      els.vp3PreviewRateChip,
      els.vp3PreviewStarChip,
      els.vp3PreviewStarIcon,
      els.vp3PreviewStarGrad,
      stats,
      'vp3'
    );
  }
  return stats;
}

export function syncProfileCompactHeader() {
  if (!els.profileScrollBody) return;
  const threshold = Math.max(36, (els.profileHero?.offsetHeight || 90) - 24);
  const scrolled = els.profileScrollBody.scrollTop > threshold;
  els.profileScrollBody.classList.toggle('is-scrolled', scrolled);
  if (els.profileCompactBar) {
    els.profileCompactBar.setAttribute('aria-hidden', String(!scrolled));
  }
}

function updateProfileLampCounts(stats, tabKey = appState.activeProfileTab) {
  if (!stats) return;
  const counts =
    tabKey === 'seishou'
      ? stats.seishouCounts || { played: 0, fc: 0, ap: 0, apPlus: 0 }
      : stats.ratingCounts || { played: 0, fc: 0, ap: 0, apPlus: 0 };
  if (els.profPlayedCount) els.profPlayedCount.textContent = String(counts.played || 0);
  if (els.profFcCount) els.profFcCount.textContent = String(counts.fc || 0);
  if (els.profApCount) els.profApCount.textContent = String(counts.ap || 0);
  if (els.profApPlusCount) els.profApPlusCount.textContent = String(counts.apPlus || 0);
}

export function renderProfileModal() {
  const stats = updateProfileHeaderChips();
  appState.lastProfileStats = stats;
  const nick = appState.profile.nickname || 'Stellarium Player';
  if (els.optPlayerNickname) els.optPlayerNickname.value = nick;

  els.profRateCard.style.background = stats.rateTier.css;
  els.profRateCard.style.color = stats.rateTier.textColor;
  els.profRateVal.textContent = stats.totalRate.toFixed(2);
  const rateTierName = tr(`profile.rateTier.${stats.rateTier.id}`);
  els.profRateSub.textContent = stats.nextRateTier
    ? `${rateTierName} · ${tr('profile.nextTier', { val: stats.nextRateTier.min.toFixed(2) })}`
    : `${rateTierName} · ${tr('profile.maxTier')}`;
  const ratePct = getTierProgressPercent(stats.totalRate, stats.rateTier, stats.nextRateTier);
  if (els.profRateProgressFill) els.profRateProgressFill.style.width = `${ratePct}%`;
  if (els.profRateProgressTrack) els.profRateProgressTrack.setAttribute('aria-valuenow', String(Math.round(ratePct)));

  els.profStarCard.style.background = stats.seishouTier.css;
  els.profStarCard.style.color = stats.seishouTier.textColor;
  els.profStarVal.textContent = `${stats.seishouPercent.toFixed(2)}%`;
  const seishouTierName = tr(`profile.tier.${stats.seishouTier.id}`);
  els.profStarSub.textContent = `${seishouTierName} · ${stats.totalEarnedSeishou} / ${stats.totalMaxSeishou} (${tr('profile.olivierMaxSuffix', { n: stats.olivierMaxCount })})`;
  const starPct = getTierProgressPercent(stats.seishouPercent, stats.seishouTier, stats.nextSeishouTier);
  if (els.profStarProgressFill) els.profStarProgressFill.style.width = `${starPct}%`;
  if (els.profStarProgressTrack) els.profStarProgressTrack.setAttribute('aria-valuenow', String(Math.round(starPct)));

  if (els.profCompactRateVal) {
    els.profCompactRateVal.textContent = stats.totalRate.toFixed(2);
  }
  if (els.profCompactRateChip) {
    els.profCompactRateChip.style.background = stats.rateTier.css;
    els.profCompactRateChip.style.color = stats.rateTier.textColor;
  }
  if (els.profCompactStarVal) {
    els.profCompactStarVal.textContent = `${stats.seishouPercent.toFixed(2)}%`;
  }
  if (els.profCompactStarChip) {
    els.profCompactStarChip.style.background = stats.seishouTier.css;
    els.profCompactStarChip.style.color = stats.seishouTier.textColor;
  }

  updateProfileLampCounts(stats, appState.activeProfileTab);

  const catalogById = new Map(getAllCatalogSongsForStats().map((s) => [s.id, s]));
  const createProfileRowEl = ({
    rank,
    songId,
    diffId,
    levelLabel,
    title,
    subLineHtml,
    rightSubText,
    rightSubHtml,
    rightMainHtml,
    isRainbowRow,
  }) => {
    const songObj = catalogById.get(songId);
    const coverSrc = songObj?.coverUrl || './app-icon.webp';
    const thumbSrc = songObj?.thumbUrl || coverSrc;
    const diffColor = DIFF_COLORS[diffId] || '#a855f7';
    const isOl = Number(diffId) === 5;
    const row = document.createElement('div');
    row.className = `rec-row${isRainbowRow ? ' is-rainbow-row' : ''}${songObj ? ' is-clickable' : ''}`;
    row.innerHTML = `
      <div class="rec-left">
        <span class="rec-rank tnum">#${rank}</span>
        <img class="rec-jacket" loading="lazy" decoding="async" alt="" />
        <div class="rec-info">
          <div class="rec-title-line">
            <span class="rec-lv-badge tnum${isOl ? ' is-olivier' : ''}" style="--badge-bg:${diffColor}">${escapeHtml(levelLabel)}</span>
            <strong class="rec-title">${escapeHtml(title)}</strong>
          </div>
          <div class="rec-sub-line">${subLineHtml}</div>
        </div>
      </div>
      <div class="rec-right tnum">
        <span class="rec-right-sub">${rightSubHtml ?? escapeHtml(rightSubText)}</span>
        ${rightMainHtml}
      </div>
    `;
    const img = row.querySelector('.rec-jacket');
    if (img) {
      img.addEventListener('error', () => {
        if (img.src !== coverSrc && !img.dataset.rawTried) {
          img.dataset.rawTried = '1';
          img.src = coverSrc;
          return;
        }
        if (!img.dataset.fallbackTried) {
          img.dataset.fallbackTried = '1';
          img.src = './app-icon.webp';
        }
      });
      img.src = thumbSrc;
    }
    if (songObj) {
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      const openRowDetail = async () => {
        const diffObj =
          (songObj.difficulties || []).find((d) => d.id === Number(diffId)) ||
          songObj.difficulties?.[0] ||
          null;
        if (appState.sourceTab !== 'sirius' && appState.siriusSongs.some((s) => s.id === songObj.id)) {
          appState.sourceTab = 'sirius';
        }
        els.profileModal.classList.add('hidden');
        const loadPromise = actions.selectSongAndDiff?.(songObj, diffObj);
        appState.pendingScrollToSelected = true;
        appState.pendingScrollBehavior = 'instant';
        actions.renderLobby?.();
        await loadPromise;
        actions.openChartInsightModal?.();
      };
      row.addEventListener('click', openRowDetail);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openRowDetail();
        }
      });
    }
    return row;
  };

  // Tab 1: Rating Top 30
  els.profRatingList.innerHTML = '';
  if (stats.top30.length === 0) {
    els.profRatingList.innerHTML = `<div class="empty-list-box">${tr('profile.emptyRating')}</div>`;
  } else {
    const avgRate =
      stats.top30.reduce((sum, r) => sum + (Number(r.computedRate) || 0), 0) / stats.top30.length;
    const goalPerSongRate = stats.nextRateTier ? stats.nextRateTier.min / 30 : avgRate;
    stats.top30.forEach((rec, idx) => {
      const rateVal = Number(rec.computedRate) || 0;
      const isRainbow = Boolean(rec.apPlus);
      const isAboveGoal = !isRainbow && rateVal > goalPerSongRate + 1e-6;
      const lampHtml = rec.apPlus
        ? '<span class="lamp-tag ap-plus-rainbow">AP+</span>'
        : rec.ap
        ? '<span class="lamp-tag ap">AP</span>'
        : rec.fc
        ? '<span class="lamp-tag fc">FC</span>'
        : '<span class="lamp-tag clear">CLEAR</span>';
      const accStr = `${(Number(rec.bestAccuracy) || 0).toFixed(2)}%`;
      const gradeStr = rec.grade || '-';
      const accTier = getAccuracyTier(rec.bestAccuracy);
      const valCls = isRainbow ? 'is-rainbow-val' : isAboveGoal ? 'is-above-avg' : '';
      els.profRatingList.appendChild(
        createProfileRowEl({
          rank: idx + 1,
          songId: rec.songId,
          diffId: rec.diffId,
          levelLabel: rec.levelLabel,
          title: rec.title,
          subLineHtml: lampHtml,
          rightSubHtml: `<span class="rec-grade" data-rank="${escapeHtml(gradeStr)}">${escapeHtml(gradeStr)}</span> <span class="rec-acc" data-acc-tier="${accTier}">(${escapeHtml(accStr)})</span>`,
          rightMainHtml: `<strong class="rec-right-val ${valCls}">${rateVal.toFixed(2)}</strong>`,
          isRainbowRow: isRainbow,
        })
      );
    });
  }

  // Tab 2: 성장 (OLIVIER) — 성장 수치가 0인 곡 제외
  els.profSeishouList.innerHTML = '';
  const earnedOlivierRecords = stats.olivierRecords.filter(
    (rec) => (rec.seishou?.earned || 0) > 0
  );
  if (earnedOlivierRecords.length === 0) {
    els.profSeishouList.innerHTML = `<div class="empty-list-box">${tr('profile.emptySeishou')}</div>`;
  } else {
    const goalSeishouPct = stats.nextSeishouTier ? stats.nextSeishouTier.min : stats.seishouPercent;
    earnedOlivierRecords.forEach((rec, idx) => {
      const earned = rec.seishou?.earned || 0;
      const maxStar = rec.seishou?.max || 1;
      const songPct = (earned / maxStar) * 100;
      const isMaxTheory = Boolean(rec.seishou?.isMax);
      const isRainbow = Boolean(isMaxTheory || rec.apPlus);
      const isAboveGoal = !isRainbow && songPct > goalSeishouPct + 1e-6;
      const nonPPStr =
        rec.minNonPerfectPlus !== null && rec.minNonPerfectPlus !== undefined
          ? `${tr('profile.nonPPMinus', { n: rec.minNonPerfectPlus })}${rec.minNonPerfectPlus <= 10 ? '✓' : ''}`
          : tr('profile.nonPPMinus', { n: '-' });
      const lampHtml = rec.apPlus
        ? '<span class="lamp-tag ap-plus-rainbow">AP+</span>'
        : rec.ap
        ? '<span class="lamp-tag ap">AP✓</span>'
        : rec.fc
        ? '<span class="lamp-tag fc">FC</span>'
        : '<span class="lamp-tag clear">CLEAR</span>';
      const subLineHtml = `${lampHtml}<span class="rec-sub-meta">${nonPPStr}</span>`;
      const accStr = `${(Number(rec.bestAccuracy) || 0).toFixed(2)}%`;
      const gradeStr = rec.grade || '-';
      const accTier = getAccuracyTier(rec.bestAccuracy);
      const pctStr = `${songPct.toFixed(1)}%`;
      const valCls = isRainbow ? 'is-rainbow-val' : isAboveGoal ? 'is-above-avg' : '';
      els.profSeishouList.appendChild(
        createProfileRowEl({
          rank: idx + 1,
          songId: rec.songId,
          diffId: rec.diffId || 5,
          levelLabel: rec.levelLabel,
          title: rec.title,
          subLineHtml,
          rightSubHtml: `<span class="rec-grade" data-rank="${escapeHtml(gradeStr)}">${escapeHtml(gradeStr)}</span> <span class="rec-acc" data-acc-tier="${accTier}">(${escapeHtml(accStr)})</span>`,
          rightMainHtml: `<div class="rec-right-main"><strong class="rec-right-val ${valCls}">♪ ${earned}/${maxStar}</strong><span class="rec-right-pct">(${pctStr})</span></div>`,
          isRainbowRow: isRainbow,
        })
      );
    });
  }

  // Tab 3: 단위 · 코스 보상
  const { earned: earnedTrophies, featured: featuredTrophy } = getEarnedCourseTrophies(
    appState.profile,
    appState.officialCourses,
    appState.courseTrophies
  );
  if (els.profDanCountBadge) {
    els.profDanCountBadge.textContent = String(earnedTrophies.length);
  }
  if (els.profCourseEmblem) {
    if (featuredTrophy) {
      const isHot = featuredTrophy.gauge === 'hot';
      const isUra = featuredTrophy.category === 'ura';
      els.profCourseEmblem.innerHTML = `
        <div class="pce-badge${isHot ? ' is-hot' : ''}${isUra ? ' is-ura' : ''}">
          <span class="pce-tag">${isHot ? 'HOT' : isUra ? 'URA' : 'DAN'}</span>
          <strong class="pce-name">${escapeHtml(featuredTrophy.name)}</strong>
          <span class="pce-acc tnum">${Number(featuredTrophy.bestAccuracy || 0).toFixed(2)}%</span>
        </div>
      `;
    } else {
      els.profCourseEmblem.innerHTML = `
        <button type="button" class="pce-empty-btn" id="btnProfileOpenCourse">
          <span>🏆 ${tr('profile.noDanYet')}</span>
          <small>${tr('profile.openCourseHint')}</small>
        </button>
      `;
      els.profCourseEmblem.querySelector('#btnProfileOpenCourse')?.addEventListener('click', () => {
        els.profileModal?.classList.add('hidden');
        actions.openCourseModal?.('dan');
      });
    }
  }
  if (els.profDanList) {
    els.profDanList.innerHTML = '';
    if (earnedTrophies.length === 0) {
      els.profDanList.innerHTML = `<div class="empty-list-box">${tr('profile.emptyDan')}</div>`;
    } else {
      const pinnedId = Number(appState.profile?.pinnedCourseTrophyId || 0);
      for (const tItem of earnedTrophies) {
        const isPinned = pinnedId
          ? Number(tItem.trophyId) === pinnedId
          : featuredTrophy && Number(tItem.trophyId) === Number(featuredTrophy.trophyId);
        const row = document.createElement('div');
        row.className = `rec-row dan-reward-row${tItem.gauge === 'hot' ? ' is-hot' : ''}`;
        row.innerHTML = `
          <div class="rec-left">
            <span class="dan-rarity-chip${tItem.gauge === 'hot' ? ' is-hot' : ''}">${escapeHtml(tItem.gauge === 'hot' ? 'HOT' : tItem.rarity || 'R')}</span>
            <div class="rec-info">
              <div class="rec-title-line"><strong class="rec-title">${escapeHtml(tItem.name)}</strong></div>
              <div class="rec-sub-line"><span class="rec-sub-meta">${escapeHtml(tItem.courseName)} · ${Number(tItem.bestAccuracy || 0).toFixed(2)}%</span></div>
            </div>
          </div>
          <div class="rec-right">
            <button type="button" class="mini-reset-btn${isPinned ? ' active' : ''}" data-pin-trophy="${tItem.trophyId}">${isPinned ? tr('profile.pinned') : tr('profile.pinBtn')}</button>
          </div>
        `;
        row.querySelector('[data-pin-trophy]')?.addEventListener('click', () => {
          appState.profile.pinnedCourseTrophyId = Number(tItem.trophyId);
          saveProfile(appState.profile);
          renderProfileModal();
        });
        els.profDanList.appendChild(row);
      }
    }
  }
}


// --- 옵션 시트 동기화 ---
export function syncOptionsUI() {
  const o = appState.options;
  const dispMs = getEffectiveDisplayMs(o.NoteSpeed, o.Hidden, o.ProjectionModel);
  if (els.valDisplayTimeMs) {
    els.valDisplayTimeMs.textContent = `${dispMs.toLocaleString()} ms`;
  }

  els.optNoteSpeed.value = String(o.NoteSpeed);
  els.valNoteSpeed.textContent = o.NoteSpeed.toFixed(1);

  els.optSpeed.value = String(o.Speed);
  els.valSpeed.textContent = `${o.Speed.toFixed(2)}×`;

  els.optHidden.value = String(o.Hidden);
  els.valHidden.textContent = `${Math.round(o.Hidden * 100)}%`;

  els.optJudgeType.value = String(o.JudgeType);
  els.optFastSlowMode.value = o.FastSlowDisplayMode || 'text';
  const fsPos = Math.round(Number(o.FastSlowPosY ?? 43));
  const fsScale = Number(o.FastSlowScale ?? 1.5);
  const jPos = Math.round(Number(o.JudgeTextPosY ?? 49));
  const jScale = Number(o.JudgeTextScale ?? 1.0);
  els.optFastSlowPosY.value = String(fsPos);
  els.valFastSlowPosY.textContent = `${fsPos}%`;
  els.optFastSlowScale.value = String(fsScale);
  els.valFastSlowScale.textContent = `${fsScale.toFixed(1)}×`;
  els.optJudgePosY.value = String(jPos);
  els.valJudgePosY.textContent = `${jPos}%`;
  els.optJudgeScale.value = String(jScale);
  els.valJudgeScale.textContent = `${jScale.toFixed(1)}×`;

  const vj = o.VisibleJudgments || DEFAULT_OPTIONS.VisibleJudgments;
  const allVis = Object.values(vj).every((v) => v !== false);
  if (els.btnToggleAllVisJudge) {
    els.btnToggleAllVisJudge.textContent = allVis ? tr('options.deselectAll') : tr('options.selectAll');
  }
  document.querySelectorAll('[data-vis-judge]').forEach((btn) => {
    const k = btn.dataset.visJudge;
    btn.classList.toggle('active', vj[k] !== false);
  });

  els.optShowCombo.checked = o.ShowCombo !== false;
  els.optAccuracyMode.value = o.AccuracyMode === 'up' ? 'up' : 'down';
  els.optAccuracy.checked = Boolean(o.Accuracy);
  els.optJudgeIndicator.checked = o.JudgeIndicator !== false;

  els.optMirror.checked = o.Mirror;
  els.optSplitRandom.checked = o.SplitRandom;
  els.optAutoSFX.checked = o.AutoSFX;
  if (els.optAutoOutputLatency) {
    els.optAutoOutputLatency.checked = o.AutoOutputLatency !== false;
  }
  sound.setAutoOutputLatency(o.AutoOutputLatency !== false);
  if (els.valDetectedLatency) {
    const rawLatMs = Math.round(sound.getRawOutputLatencySec() * 1000);
    els.valDetectedLatency.textContent = tr('options.detectedLatency', { ms: rawLatMs });
  }
  if (els.valSavedChartOffsetsCount) {
    els.valSavedChartOffsetsCount.textContent = tr('options.savedChartOffsetsCount', {
      n: getSavedChartOffsetCount(),
    });
  }
  if (els.btnClearAllChartOffsets) {
    els.btnClearAllChartOffsets.disabled = getSavedChartOffsetCount() === 0;
  }
  els.optLifeRecovery.checked = Boolean(o.LifeRecovery);
  const recMult = Number(o.LifeRecoveryMultiplier ?? 1.0) || 1.0;
  if (els.optLifeRecoveryMultiplier) {
    els.optLifeRecoveryMultiplier.value = String(recMult);
    els.optLifeRecoveryMultiplier.disabled = !o.LifeRecovery;
  }
  if (els.valLifeRecoveryMultiplier) {
    els.valLifeRecoveryMultiplier.textContent = `${recMult.toFixed(1)}×`;
  }
  if (els.optLifeRecoveryMultRow) {
    els.optLifeRecoveryMultRow.classList.toggle('is-disabled', !o.LifeRecovery);
  }
  els.optAutoPlay.checked = o.AutoPlay;

  const masterPct = Math.round((o.MasterVolume ?? 1.0) * 100);
  const bgmPct = Math.round((o.BgmVolume ?? 0.75) * 100);
  const sfxPct = Math.round((o.SfxVolume ?? 0.85) * 100);
  const aOff = Math.round(Number(o.AudioOffsetMs) || 0);
  const vOff = Math.round(Number(o.VideoOffsetMs) || 0);
  const jOff = Math.round(Number(o.JudgeOffsetMs) || 0);

  if (els.optMasterVolume && els.valMasterVolume) {
    els.optMasterVolume.value = String(masterPct);
    els.valMasterVolume.textContent = `${masterPct}%`;
  }
  els.optBgmVolume.value = String(bgmPct);
  els.valBgmVolume.textContent = `${bgmPct}%`;
  els.optSfxVolume.value = String(sfxPct);
  els.valSfxVolume.textContent = `${sfxPct}%`;

  const sfxMap = { ...DEFAULT_OPTIONS.SfxEnabled, ...(o.SfxEnabled || {}) };
  document.querySelectorAll('[data-sfx-toggle]').forEach((chk) => {
    const k = chk.dataset.sfxToggle;
    chk.checked = sfxMap[k] !== false;
  });

  els.optAudioOffset.value = String(aOff);
  els.valAudioOffset.textContent = `${aOff > 0 ? '+' : ''}${aOff} ms`;
  if (els.optVideoOffset && els.valVideoOffset) {
    els.optVideoOffset.value = String(vOff);
    els.valVideoOffset.textContent = `${vOff > 0 ? '+' : ''}${vOff} ms`;
  }
  els.optJudgeOffset.value = String(jOff);
  els.valJudgeOffset.textContent = `${jOff > 0 ? '+' : ''}${jOff} ms`;

  syncQuickChartOffsetUI();
  actions.updateLobbyOffsetBadge?.();

  sound.setMasterVolume(masterPct / 100);
  sound.setBgmVolume(bgmPct / 100);
  sound.setSfxVolume(sfxPct / 100);
  sound.setSfxEnabledMap(sfxMap);

  const beamLenPct = Math.round((o.KeyBeamLength ?? 0.40) * 100);
  const beamOpPct = Math.round((o.KeyBeamOpacity ?? 0.85) * 100);
  els.optKeyBeamLength.value = String(beamLenPct);
  els.valKeyBeamLength.textContent = `${beamLenPct}%`;
  els.optKeyBeamOpacity.value = String(beamOpPct);
  els.valKeyBeamOpacity.textContent = `${beamOpPct}%`;

  els.optSplitLine.value = String(o.SplitLine);
  els.valSplitLine.textContent = `${Math.round(o.SplitLine * 100)}%`;

  els.optExtraWidth.value = String(o.ExtraWidth);
  els.valExtraWidth.textContent = `${o.ExtraWidth.toFixed(2)}×`;

  els.optStageOpacity.value = String(o.StageOpacity);
  els.valStageOpacity.textContent = `${Math.round(o.StageOpacity * 100)}%`;

  els.optSyncLine.checked = o.SyncLine;
  els.optLockAspectRatio.checked = o.LockAspectRatio;
  if (els.optResolution) {
    els.optResolution.value = RESOLUTION_DPR_MAP[o.RenderResolution] ? o.RenderResolution : 'medium';
  }
  if (els.optHighFpsMode) {
    els.optHighFpsMode.checked = Boolean(o.HighFpsMode);
  }
  els.optLightweight.checked = o.Lightweight;

  els.optProjectionModel.value = o.ProjectionModel;
  els.optNoteThickness.value = String(o.NoteThickness);
  els.valNoteThickness.textContent = o.NoteThickness.toFixed(1);
  els.optEnableLift.checked = o.EnableLift;
  els.optShowGuides.checked = o.ShowGuides;
  els.optCompareTrajectory.checked = o.CompareTrajectory;
  els.optShowPivot.checked = o.ShowPivot;
  els.optZoomOut.checked = o.ZoomOut;

  if (els.optDebugStatsOverride) {
    els.optDebugStatsOverride.checked = Boolean(o.DebugStatsOverride);
  }
  if (els.vp3DebugFields) {
    els.vp3DebugFields.classList.toggle('is-disabled', !o.DebugStatsOverride);
  }
  const dbgRate = Math.max(0, Math.min(1500, Number(o.DebugPlayerRate) || 0));
  const dbgSeishou = Math.max(0, Math.min(100, Number(o.DebugSeishouPercent) || 0));
  if (els.optDebugPlayerRateRange) {
    els.optDebugPlayerRateRange.value = String(Math.min(1200, dbgRate));
  }
  if (els.optDebugPlayerRate && document.activeElement !== els.optDebugPlayerRate) {
    els.optDebugPlayerRate.value = dbgRate.toFixed(2);
  }
  if (els.optDebugSeishouRange) {
    els.optDebugSeishouRange.value = String(dbgSeishou);
  }
  if (els.optDebugSeishouPercent && document.activeElement !== els.optDebugSeishouPercent) {
    els.optDebugSeishouPercent.value = dbgSeishou.toFixed(2);
  }

  if (els.optPlayerNickname) {
    els.optPlayerNickname.value = appState.profile.nickname || 'Stellarium Player';
  }
  applyThemeOption();
  applyUiScaleOptions();
  renderKeybindingUI();
  actions.renderLobbyPreviewWidget?.();
}

const SHORTCUT_ORDER = ['play', 'pause', 'preview', 'random', 'filter', 'options', 'speedDown', 'speedUp'];

export function applyThemeOption() {
  const theme = appState.options.Theme === 'light' ? 'light' : 'dark';
  appState.options.Theme = theme;
  document.documentElement.dataset.theme = theme;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'light' ? '#EAEBEF' : '#1B1A22');
  }
  document.querySelectorAll('[data-theme-opt]').forEach((btn) => {
    const active = btn.dataset.themeOpt === theme;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

export function applyUiScaleOptions() {
  const o = appState.options;
  const winPreset = UI_SCALE_PRESETS.window[o.UiWindowScale] ? o.UiWindowScale : 'md';
  const textPreset = UI_SCALE_PRESETS.text[o.UiTextScale] ? o.UiTextScale : 'md';
  const winScale = UI_SCALE_PRESETS.window[winPreset];
  const textScale = UI_SCALE_PRESETS.text[textPreset];

  const root = document.documentElement;
  root.dataset.winScale = winPreset;
  root.dataset.textScale = textPreset;
  root.style.setProperty('--ui-win-scale', String(winScale));
  root.style.setProperty('--ui-text-scale', String(textScale));

  document.querySelectorAll('[data-ui-win-scale]').forEach((btn) => {
    const active = btn.dataset.uiWinScale === winPreset;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  document.querySelectorAll('[data-ui-text-scale]').forEach((btn) => {
    const active = btn.dataset.uiTextScale === textPreset;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  requestAnimationFrame(() => {
    actions.refreshAllFastScrollbars?.();
    actions.redrawOpenInsightCanvas?.();
    if (appState.screen === 'result' && appState.lastResult) {
      actions.drawResultTimingChart?.(appState.lastResult.timingOffsets);
    }
    if (appState.screen === 'lobby') {
      actions.measureVisibleSongListMarquees?.(true);
      actions.measureRowMarquee?.(document.querySelector('.terminal-meta-bar'));
    }
  });
}

export function renderKeybindingUI() {
  const o = appState.options;
  const laneKeys = Array.isArray(o.LaneKeys) && o.LaneKeys.length === CONFIG.lanes ? o.LaneKeys : LANE_KEYS;
  const shortcuts = { ...DEFAULT_SHORTCUTS, ...(o.Shortcuts || {}) };
  const rec = appState.recordingBinding;

  if (els.laneKeyGrid) {
    els.laneKeyGrid.innerHTML = '';
    for (let i = 0; i < CONFIG.lanes; i++) {
      const isRec = rec && rec.kind === 'lane' && rec.index === i;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lane-key-btn${isRec ? ' is-recording' : ''}`;
      btn.dataset.laneBind = String(i);
      btn.innerHTML = `<span class="lk-num tnum">${i + 1}</span><strong class="lk-cap">${escapeHtml(isRec ? tr('options.pressAnyKey') : formatKeyLabel(laneKeys[i]))}</strong>`;
      btn.addEventListener('click', () => {
        appState.recordingBinding = isRec ? null : { kind: 'lane', index: i };
        renderKeybindingUI();
      });
      els.laneKeyGrid.appendChild(btn);
    }
  }

  if (els.shortcutKeyList) {
    els.shortcutKeyList.innerHTML = '';
    for (const action of SHORTCUT_ORDER) {
      const isRec = rec && rec.kind === 'shortcut' && rec.action === action;
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const lbl = document.createElement('span');
      lbl.className = 'shortcut-label';
      lbl.textContent = tr(`shortcut.${action}`);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `keycap-btn${isRec ? ' is-recording' : ''}`;
      btn.dataset.shortcutBind = action;
      btn.textContent = isRec ? tr('options.pressAnyKey') : formatKeyLabel(shortcuts[action]);
      btn.addEventListener('click', () => {
        appState.recordingBinding = isRec ? null : { kind: 'shortcut', action };
        renderKeybindingUI();
      });

      row.append(lbl, btn);
      els.shortcutKeyList.appendChild(row);
    }
  }
}

export function renderStatsModal() {
  if (!els.statsModal) return;
  const includeLong = appState.statsScope === 'all';
  document.querySelectorAll('[data-stats-scope]').forEach((btn) => {
    const active = btn.dataset.statsScope === appState.statsScope;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  const data = computeDifficultyStats(appState.siriusSongs, appState.profile.records, { includeLong });
  const tot = data.total;
  if (els.statsSummaryBar) {
    els.statsSummaryBar.innerHTML = `
      <span class="stats-pill">${tr('stats.summaryCleared', { c: tot.cleared, t: tot.total })}</span>
      <span class="stats-pill">${tr('stats.summaryAvg', { avg: tot.avgAccuracy.toFixed(2) })}</span>
      <span class="stats-pill ap-plus">AP+ ${tot.lamps.apPlus}</span>
      <span class="stats-pill ap">AP ${tot.lamps.ap + tot.lamps.apPlus}</span>
      <span class="stats-pill fc">FC ${tot.lamps.fc + tot.lamps.ap + tot.lamps.apPlus}</span>
    `;
  }

  const allRows = [...data.rows, tot];
  const cell = (n, extraCls = '') =>
    `<td class="tnum${extraCls ? ' ' + extraCls : ''}${n === 0 ? ' is-zero-cell' : ''}">${n}</td>`;
  const rowHeadCell = (r) => {
    if (r.id === 0) {
      return `<td class="fs-note-cell"><span class="stats-diff-label">${tr('stats.totalRow')}</span></td>`;
    }
    const c = DIFF_COLORS[r.id] || '#94a3b8';
    return `<td class="fs-note-cell"><span class="stats-diff-label"><span class="diff-dot${r.id === 5 ? ' is-olivier' : ''}" style="background:${c}" aria-hidden="true"></span><span>${r.name}</span></span></td>`;
  };

  if (els.statsRankHead && els.statsRankBody) {
    els.statsRankHead.innerHTML = `
      <tr>
        <th class="th-note">${tr('stats.colDiff')}</th>
        <th>${tr('stats.colTotal')}</th>
        <th><span class="rank-text" data-rank="SSS">SSS</span></th>
        <th><span class="rank-text" data-rank="SS+">SS+</span></th>
        <th><span class="rank-text" data-rank="SS">SS</span></th>
        <th><span class="rank-text" data-rank="S+">S+</span></th>
        <th><span class="rank-text" data-rank="S">S</span></th>
        <th><span class="rank-text" data-rank="A+">A+</span></th>
        <th><span class="rank-text" data-rank="A">A</span></th>
        <th><span class="rank-text" data-rank="B">≤B</span></th>
      </tr>
    `;
    els.statsRankBody.innerHTML = allRows
      .map(
        (r) => `
          <tr class="${r.id === 0 ? 'stats-total-row' : r.total === 0 ? 'is-zero' : ''}">
            ${rowHeadCell(r)}
            <td class="tnum">${r.total}</td>
            ${cell(r.grades.SSS, 'col-is-center')}
            ${cell(r.grades['SS+'])}
            ${cell(r.grades.SS)}
            ${cell(r.grades['S+'])}
            ${cell(r.grades.S)}
            ${cell(r.grades['A+'])}
            ${cell(r.grades.A)}
            ${cell(r.grades.B_BELOW)}
          </tr>
        `
      )
      .join('');
  }

  if (els.statsLampHead && els.statsLampBody) {
    els.statsLampHead.innerHTML = `
      <tr>
        <th class="th-note">${tr('stats.colDiff')}</th>
        <th>${tr('stats.colTotal')}</th>
        <th><span class="lamp-tag ap-plus-rainbow">AP+</span></th>
        <th><span class="lamp-tag ap">AP</span></th>
        <th><span class="lamp-tag fc">FC</span></th>
        <th><span class="lamp-tag clear">${tr('stats.colClear')}</span></th>
        <th><span class="lamp-tag fail">FAIL</span></th>
        <th>${tr('stats.colUnplayed')}</th>
        <th>${tr('stats.colAvg')}</th>
      </tr>
    `;
    els.statsLampBody.innerHTML = allRows
      .map(
        (r) => `
          <tr class="${r.id === 0 ? 'stats-total-row' : r.total === 0 ? 'is-zero' : ''}">
            ${rowHeadCell(r)}
            <td class="tnum">${r.total}</td>
            ${cell(r.lamps.apPlus, 'col-is-center')}
            ${cell(r.lamps.ap)}
            ${cell(r.lamps.fc)}
            ${cell(r.lamps.clear)}
            ${cell(r.lamps.fail)}
            ${cell(r.lamps.unplayed)}
            <td class="tnum${r.played === 0 ? ' is-zero-cell' : ''}">${r.played > 0 ? `${r.avgAccuracy.toFixed(2)}%` : '—'}</td>
          </tr>
        `
      )
      .join('');
  }
}

export function readOptionsFromUI() {
  const o = appState.options;
  o.NoteSpeed = Number(els.optNoteSpeed.value);
  o.Speed = Number(els.optSpeed.value);
  o.Hidden = Number(els.optHidden.value);
  o.JudgeType = Number(els.optJudgeType.value);
  o.FastSlowDisplayMode = els.optFastSlowMode.value || 'text';
  o.FastSlowPosY = Number(els.optFastSlowPosY.value);
  o.FastSlowScale = Number(els.optFastSlowScale.value);
  o.JudgeTextPosY = Number(els.optJudgePosY.value);
  o.JudgeTextScale = Number(els.optJudgeScale.value);
  o.ShowCombo = els.optShowCombo.checked;
  o.AccuracyMode = els.optAccuracyMode.value === 'up' ? 'up' : 'down';
  o.Accuracy = els.optAccuracy.checked;
  o.JudgeIndicator = els.optJudgeIndicator.checked;
  o.Mirror = els.optMirror.checked;
  o.SplitRandom = els.optSplitRandom.checked;
  o.AutoSFX = els.optAutoSFX.checked;
  if (els.optAutoOutputLatency) {
    o.AutoOutputLatency = Boolean(els.optAutoOutputLatency.checked);
  }
  sound.setAutoOutputLatency(o.AutoOutputLatency !== false);
  o.LifeRecovery = els.optLifeRecovery.checked;
  if (els.optLifeRecoveryMultiplier) {
    o.LifeRecoveryMultiplier = Number(els.optLifeRecoveryMultiplier.value) || 1.0;
  }
  o.AutoPlay = els.optAutoPlay.checked;
  if (els.optMasterVolume) {
    o.MasterVolume = Number(els.optMasterVolume.value) / 100;
  }
  o.BgmVolume = Number(els.optBgmVolume.value) / 100;
  o.SfxVolume = Number(els.optSfxVolume.value) / 100;
  const sfxMap = { ...DEFAULT_OPTIONS.SfxEnabled, ...(o.SfxEnabled || {}) };
  document.querySelectorAll('[data-sfx-toggle]').forEach((chk) => {
    sfxMap[chk.dataset.sfxToggle] = Boolean(chk.checked);
  });
  o.SfxEnabled = sfxMap;
  o.AudioOffsetMs = Number(els.optAudioOffset.value);
  if (els.optVideoOffset) o.VideoOffsetMs = Number(els.optVideoOffset.value);
  o.JudgeOffsetMs = Number(els.optJudgeOffset.value);
  o.KeyBeamLength = Number(els.optKeyBeamLength.value) / 100;
  o.KeyBeamOpacity = Number(els.optKeyBeamOpacity.value) / 100;
  o.SplitLine = Number(els.optSplitLine.value);
  o.ExtraWidth = Number(els.optExtraWidth.value);
  o.StageOpacity = Number(els.optStageOpacity.value);
  o.SyncLine = els.optSyncLine.checked;
  o.LockAspectRatio = els.optLockAspectRatio.checked;
  if (els.optResolution) {
    o.RenderResolution = RESOLUTION_DPR_MAP[els.optResolution.value]
      ? els.optResolution.value
      : 'medium';
  }
  if (els.optHighFpsMode) {
    o.HighFpsMode = Boolean(els.optHighFpsMode.checked);
  }
  o.Lightweight = els.optLightweight.checked;
  o.ProjectionModel = els.optProjectionModel.value;
  o.NoteThickness = Number(els.optNoteThickness.value);
  o.EnableLift = els.optEnableLift.checked;
  o.ShowGuides = els.optShowGuides.checked;
  o.CompareTrajectory = els.optCompareTrajectory.checked;
  o.ShowPivot = els.optShowPivot.checked;
  o.ZoomOut = els.optZoomOut.checked;

  saveOptions(o);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
  actions.updateLaunchCardAsync?.();
}


function closeAllMorePopovers() {
  document.querySelectorAll('.more-menu-popover.is-portaled').forEach((p) => {
    p.classList.add('hidden');
    p.classList.remove('is-portaled');
    p.remove();
  });
  document.querySelectorAll('.more-menu-popover').forEach((p) => p.classList.add('hidden'));
  document.querySelectorAll('.more-menu-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

export function renderBookmarkModal() {
  closeAllMorePopovers();
  const song = appState.selectedSong;
  els.bmCurrentSongLabel.textContent = song
    ? tr('bookmark.currentSong', { title: song.title })
    : tr('bookmark.noCurrentSong');
  els.bmCurrentToggleList.innerHTML = '';

  const toggleSelectedSongFolder = (folderId) => {
    if (!song) return;
    toggleSongInBookmarkFolder(appState.bookmarks, folderId, song.id);
    saveBookmarks(appState.bookmarks);
    renderBookmarkModal();
    actions.renderLobby?.();
    actions.updateLaunchCardAsync?.();
  };

  if (song) {
    for (const folder of appState.bookmarks.folders) {
      const active = folder.songIds.includes(song.id);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `f-pill${active ? ' active' : ''}`;
      pill.textContent = `${active ? '★' : '☆'} ${folder.name} (${folder.songIds.length})`;
      pill.addEventListener('click', () => toggleSelectedSongFolder(folder.id));
      els.bmCurrentToggleList.appendChild(pill);
    }
  }

  els.bmFolderManageList.innerHTML = '';
  if (appState.bookmarks.folders.length === 0) {
    els.bmFolderManageList.innerHTML = `<div class="empty-list-box">${tr('bookmark.emptyFolders')}</div>`;
    return;
  }

  for (const folder of appState.bookmarks.folders) {
    const isInFolder = Boolean(song && folder.songIds.includes(song.id));
    const row = document.createElement('div');
    row.className = `rec-row bm-folder-row${isInFolder ? ' is-active' : ''}${song ? ' is-clickable' : ''}`;
    if (song) {
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-pressed', String(isInFolder));
      row.addEventListener('click', () => toggleSelectedSongFolder(folder.id));
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleSelectedSongFolder(folder.id);
        }
      });
    }

    const left = document.createElement('div');
    left.className = 'rec-info';
    left.innerHTML = `<strong><span class="bm-row-star">${isInFolder ? '★' : '☆'}</span> ${escapeHtml(folder.name)}</strong><span>${escapeHtml(tr('bookmark.songCount', { n: folder.songIds.length }))}</span>`;

    const bmActions = document.createElement('div');
    bmActions.className = 'bm-folder-actions';

    const btnOpen = document.createElement('button');
    btnOpen.type = 'button';
    btnOpen.className = 'mini-reset-btn';
    btnOpen.textContent = tr('bookmark.open');
    btnOpen.addEventListener('click', (e) => {
      e.stopPropagation();
      appState.filters.viewMode = 'folder';
      appState.filters.folderBy = 'bookmark';
      appState.openFolders.clear();
      appState.openFolders.add(`bm:${folder.id}`);
      appState.folderInitialized = true;
      els.bookmarkModal.classList.add('hidden');
      actions.renderLobby?.();
    });

    const wrapMore = document.createElement('div');
    wrapMore.className = 'more-menu-wrap';

    const btnMore = document.createElement('button');
    btnMore.type = 'button';
    btnMore.className = 'mini-reset-btn more-menu-btn';
    btnMore.textContent = '⋯';
    btnMore.setAttribute('aria-haspopup', 'menu');
    btnMore.setAttribute('aria-expanded', 'false');
    btnMore.setAttribute('aria-label', tr('common.more'));

    const popover = document.createElement('div');
    popover.className = 'more-menu-popover hidden';
    popover.setAttribute('role', 'menu');

    const shareLabel = document.createElement('div');
    shareLabel.className = 'more-menu-label';
    shareLabel.textContent = tr('common.share');

    const makeMenuItem = (label, handler, cls = '') => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `more-menu-item${cls ? ` ${cls}` : ''}`;
      item.setAttribute('role', 'menuitem');
      item.textContent = label;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        popover.classList.add('hidden');
        btnMore.setAttribute('aria-expanded', 'false');
        handler(e);
      });
      return item;
    };

    const itemShareLink = makeMenuItem(tr('bookmark.copyLink'), async () => {
      const shareUrl = buildBookmarkShareUrl(folder, window.location.href);
      try {
        await navigator.clipboard.writeText(shareUrl);
        els.bmShareStatus.textContent = tr('bookmark.linkCopied', { name: folder.name });
      } catch {
        els.inpImportBookmarkText.value = shareUrl;
        if (els.bmShareDetails) els.bmShareDetails.open = true;
        els.bmShareStatus.textContent = tr('bookmark.linkCopyFallback', { name: folder.name });
      }
    });

    const itemSaveJson = makeMenuItem(tr('bookmark.saveJson'), () => {
      const json = exportBookmarkFolderJson(folder);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `yumesute-bookmark-${folder.name.replace(/[^\w가-힣ぁ-んァ-ヶ一-龥-]/g, '_')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      els.bmShareStatus.textContent = `✓ '${folder.name}' JSON saved.`;
    });

    const divider = document.createElement('div');
    divider.className = 'more-menu-divider';

    const itemRename = makeMenuItem(tr('bookmark.rename'), () => {
      const nextName = window.prompt(tr('bookmark.renamePrompt'), folder.name);
      if (nextName && renameBookmarkFolder(appState.bookmarks, folder.id, nextName)) {
        saveBookmarks(appState.bookmarks);
        renderBookmarkModal();
        actions.renderLobby?.();
      }
    });

    const itemDel = makeMenuItem(
      tr('bookmark.delete'),
      () => {
        if (!window.confirm(tr('bookmark.confirmDelete', { name: folder.name }))) return;
        deleteBookmarkFolder(appState.bookmarks, folder.id);
        saveBookmarks(appState.bookmarks);
        renderBookmarkModal();
        actions.renderLobby?.();
        actions.updateLaunchCardAsync?.();
      },
      'danger-text'
    );

    popover.append(shareLabel, itemShareLink, itemSaveJson, divider, itemRename, itemDel);
    btnMore.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
    });
    btnMore.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !popover.classList.contains('is-portaled') || popover.classList.contains('hidden');
      closeAllMorePopovers();
      if (willOpen) {
        popover.classList.add('is-fixed', 'is-portaled');
        popover.classList.remove('hidden');
        document.body.appendChild(popover);
        btnMore.setAttribute('aria-expanded', 'true');
        const btnRect = btnMore.getBoundingClientRect();
        const popH = popover.offsetHeight || 160;
        const popW = popover.offsetWidth || 154;
        const spaceBelow = window.innerHeight - btnRect.bottom - 8;
        const top =
          spaceBelow >= popH
            ? btnRect.bottom + 5
            : Math.max(8, btnRect.top - popH - 5);
        const left = Math.max(8, Math.min(window.innerWidth - popW - 8, btnRect.right - popW));
        popover.style.top = `${Math.round(top)}px`;
        popover.style.left = `${Math.round(left)}px`;
      }
    });

    wrapMore.append(btnMore);
    bmActions.append(btnOpen, wrapMore);
    row.append(left, bmActions);
    els.bmFolderManageList.appendChild(row);
  }
}

document.addEventListener('click', (e) => {
  if (!e.target?.closest?.('.more-menu-wrap, .more-menu-popover')) {
    closeAllMorePopovers();
  }
});

const openBookmarkModal = () => {
  els.bmShareStatus.textContent = '';
  renderBookmarkModal();
  els.bookmarkModal.classList.remove('hidden');
};
const closeBookmarkModal = () => {
  closeAllMorePopovers();
  els.bookmarkModal.classList.add('hidden');
};
els.bookmarkModal?.querySelector('.options-body')?.addEventListener('scroll', closeAllMorePopovers, { passive: true });
els.btnOpenBookmarks.addEventListener('click', openBookmarkModal);
els.btnBookmarkCurrent.addEventListener('click', openBookmarkModal);
els.btnCloseBookmark.addEventListener('click', closeBookmarkModal);
els.btnDoneBookmark.addEventListener('click', closeBookmarkModal);

els.btnAddBookmarkFolder.addEventListener('click', () => {
  const name = els.inpNewBookmarkName.value.trim();
  addBookmarkFolder(appState.bookmarks, name);
  els.inpNewBookmarkName.value = '';
  saveBookmarks(appState.bookmarks);
  renderBookmarkModal();
  actions.renderLobby?.();
});

els.btnExportAllBookmarks.addEventListener('click', () => {
  const json = exportAllBookmarksJson(appState.bookmarks);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `yumesute-bookmarks-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  els.bmShareStatus.textContent = '✓ 전체 북마크 폴더를 JSON 파일로 내보냈습니다.';
});

els.inpImportBookmarkFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const cnt = importBookmarksJson(appState.bookmarks, await file.text());
    saveBookmarks(appState.bookmarks);
    renderBookmarkModal();
    actions.renderLobby?.();
    actions.updateLaunchCardAsync?.();
    els.bmShareStatus.textContent = `✓ 북마크 폴더 ${cnt}개를 불러왔습니다.`;
  } catch (err) {
    els.bmShareStatus.textContent = `오류: ${err.message}`;
  }
});

els.btnImportBookmarkCode.addEventListener('click', () => {
  try {
    const cnt = importBookmarksJson(appState.bookmarks, els.inpImportBookmarkText.value);
    els.inpImportBookmarkText.value = '';
    saveBookmarks(appState.bookmarks);
    renderBookmarkModal();
    actions.renderLobby?.();
    actions.updateLaunchCardAsync?.();
    els.bmShareStatus.textContent = `✓ 공유 코드에서 북마크 폴더 ${cnt}개를 불러왔습니다.`;
  } catch (err) {
    els.bmShareStatus.textContent = `오류: ${err.message}`;
  }
});


export function stepNoteSpeed(delta) {
  const next = Math.round(Math.max(1, Math.min(25, (Number(appState.options.NoteSpeed) || 6) + delta)) * 10) / 10;
  appState.options.NoteSpeed = next;
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
}

export function stepHidden(delta) {
  const next = Math.round(Math.max(0, Math.min(1, (Number(appState.options.Hidden) || 0) + delta)) * 20) / 20;
  appState.options.Hidden = next;
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
}

els.quickNoteSpeed.addEventListener('input', (e) => {
  appState.options.NoteSpeed = Number(e.target.value);
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
});
els.btnQuickSpeedDec.addEventListener('click', () => stepNoteSpeed(-0.1));
els.btnQuickSpeedInc.addEventListener('click', () => stepNoteSpeed(0.1));

els.quickHidden.addEventListener('input', (e) => {
  appState.options.Hidden = Number(e.target.value);
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
});
els.btnQuickHiddenDec.addEventListener('click', () => stepHidden(-0.05));
els.btnQuickHiddenInc.addEventListener('click', () => stepHidden(0.05));

els.btnOptSpeedDec.addEventListener('click', () => stepNoteSpeed(-0.1));
els.btnOptSpeedInc.addEventListener('click', () => stepNoteSpeed(0.1));
els.btnOptHiddenDec.addEventListener('click', () => stepHidden(-0.05));
els.btnOptHiddenInc.addEventListener('click', () => stepHidden(0.05));

function formatSignedOffsetMs(ms, withSpace = false) {
  const n = Math.round(Number(ms) || 0);
  const sign = n > 0 ? '+' : '';
  return `${sign}${n}${withSpace ? ' ms' : 'ms'}`;
}

function getDefaultQuickOffsetTarget() {
  if (appState.screen === 'result' && appState.activeCourse) {
    const ac = appState.activeCourse;
    const trk = !ac.pendingFinal ? ac.tracks[ac.trackIndex + 1] : ac.tracks[ac.trackIndex];
    if (trk?.song && trk?.diff) return { songId: trk.song.id, diffId: trk.diff.id };
  }
  if (appState.lobbyMode === 'course') {
    const first = actions.getSelectedCourseFirstTrack?.();
    if (first?.song && first?.diff) return { songId: first.song.id, diffId: first.diff.id };
    return { songId: null, diffId: null };
  }
  if (appState.selectedSong && appState.selectedDiff) {
    return { songId: appState.selectedSong.id, diffId: appState.selectedDiff.id };
  }
  return { songId: null, diffId: null };
}

export function syncQuickChartOffsetUI(targetSong = null, targetDiff = null) {
  if (!els.quickChartOffsetBlock) return;
  const fallback = getDefaultQuickOffsetTarget();
  const desiredSongId = targetSong ? targetSong.id : fallback.songId;
  const desiredDiffId = targetDiff ? targetDiff.id : fallback.diffId;

  if (
    (targetSong && targetDiff) ||
    !appState.quickOffsetTarget ||
    appState.quickOffsetTarget.songId !== desiredSongId ||
    appState.quickOffsetTarget.diffId !== desiredDiffId
  ) {
    if (desiredSongId && desiredDiffId != null) {
      const detail = getChartOffsetDetail(desiredSongId, desiredDiffId);
      appState.quickOffsetTarget = {
        songId: desiredSongId,
        diffId: desiredDiffId,
        scope: detail.hasChartOffset && !detail.hasSongOffset ? 'chart' : 'song',
        draftSongMs: detail.songOffsetMs,
        draftChartMs: detail.chartOffsetMs,
        dirty: false,
        justSaved: false,
      };
    } else {
      appState.quickOffsetTarget = {
        songId: null,
        diffId: null,
        scope: 'song',
        draftSongMs: 0,
        draftChartMs: 0,
        dirty: false,
        justSaved: false,
      };
    }
  }

  const tgt = appState.quickOffsetTarget;
  const hasTarget = Boolean(tgt.songId && tgt.diffId != null);
  els.quickChartOffsetBlock.classList.toggle('is-disabled', !hasTarget);
  if (els.quickChartOffset) els.quickChartOffset.disabled = !hasTarget;
  if (els.btnQuickChartOffsetDec) els.btnQuickChartOffsetDec.disabled = !hasTarget;
  if (els.btnQuickChartOffsetInc) els.btnQuickChartOffsetInc.disabled = !hasTarget;
  if (els.btnQuickOffsetScopeSong) {
    els.btnQuickOffsetScopeSong.disabled = !hasTarget;
    els.btnQuickOffsetScopeSong.classList.toggle('active', tgt.scope !== 'chart');
  }
  if (els.btnQuickOffsetScopeChart) {
    els.btnQuickOffsetScopeChart.disabled = !hasTarget;
    els.btnQuickOffsetScopeChart.classList.toggle('active', tgt.scope === 'chart');
  }
  els.quickChartOffsetBlock.querySelectorAll('[data-chart-offset-nudge]').forEach((b) => {
    b.disabled = !hasTarget;
  });

  const detail = hasTarget
    ? getChartOffsetDetail(tgt.songId, tgt.diffId)
    : {
        songOffsetMs: 0,
        hasSongOffset: false,
        chartOffsetMs: 0,
        hasChartOffset: false,
        effectiveOffsetMs: 0,
        effectiveScope: 'none',
      };

  const draftSongMs = hasTarget ? clampChartOffsetMs(tgt.draftSongMs) : 0;
  const draftChartMs = hasTarget ? clampChartOffsetMs(tgt.draftChartMs) : 0;
  const activeDraftMs = tgt.scope === 'chart' ? draftChartMs : draftSongMs;

  if (els.quickScopeSongVal) {
    els.quickScopeSongVal.textContent =
      draftSongMs !== 0 ? formatSignedOffsetMs(draftSongMs) : '';
    els.quickScopeSongVal.classList.toggle('hidden', draftSongMs === 0);
  }
  if (els.quickScopeChartVal) {
    els.quickScopeChartVal.textContent =
      draftChartMs !== 0 ? formatSignedOffsetMs(draftChartMs) : '';
    els.quickScopeChartVal.classList.toggle('hidden', draftChartMs === 0);
  }

  const isDirty =
    hasTarget && (draftSongMs !== detail.songOffsetMs || draftChartMs !== detail.chartOffsetMs);
  tgt.dirty = isDirty;

  if (els.btnQuickChartOffsetSave) {
    els.btnQuickChartOffsetSave.disabled = !hasTarget || !isDirty;
    els.btnQuickChartOffsetSave.classList.toggle('is-dirty', hasTarget && isDirty);
  }

  if (els.quickChartOffsetStatus) {
    let statusText = '';
    let statusCls = 'is-default';
    if (!hasTarget) {
      statusText = '';
    } else if (isDirty) {
      statusText = tr('quick.offsetStatusUnsaved');
      statusCls = 'is-dirty';
    } else if (tgt.justSaved) {
      statusText = tr('quick.offsetStatusJustSaved');
      statusCls = 'is-saved';
    } else if (detail.effectiveScope === 'both') {
      statusText = tr('quick.offsetStatusSavedBoth');
      statusCls = 'is-saved';
    } else if (detail.effectiveScope === 'chart') {
      statusText = tr('quick.offsetStatusSavedChart');
      statusCls = 'is-saved';
    } else if (detail.effectiveScope === 'song') {
      statusText = tr('quick.offsetStatusSavedSong');
      statusCls = 'is-saved';
    } else {
      statusText = tr('quick.offsetStatusDefault');
      statusCls = 'is-default';
    }
    els.quickChartOffsetStatus.textContent = statusText;
    els.quickChartOffsetStatus.className = `quick-offset-status ${statusCls}`;
  }

  const globalMs = Math.round(Number(appState.options.AudioOffsetMs) || 0);
  const totalMs = globalMs + draftSongMs + draftChartMs;

  if (els.quickChartOffset) els.quickChartOffset.value = String(activeDraftMs);
  if (els.quickChartOffsetVal) {
    els.quickChartOffsetVal.textContent = formatSignedOffsetMs(activeDraftMs, true);
    els.quickChartOffsetVal.classList.toggle('is-nonzero', activeDraftMs !== 0);
  }
  if (els.quickEffectiveOffsetSummary) {
    els.quickEffectiveOffsetSummary.textContent = tr('quick.effectiveOffsetSummary', {
      global: formatSignedOffsetMs(globalMs),
      song: formatSignedOffsetMs(draftSongMs),
      chart: formatSignedOffsetMs(draftChartMs),
      total: formatSignedOffsetMs(totalMs),
    });
  }
}

function updateQuickChartOffsetDraft(nextVal) {
  const tgt = appState.quickOffsetTarget;
  if (!tgt?.songId || tgt.diffId == null) return;
  const clamped = clampChartOffsetMs(nextVal);
  if (tgt.scope === 'chart') {
    tgt.draftChartMs = clamped;
  } else {
    tgt.draftSongMs = clamped;
  }
  tgt.justSaved = false;
  syncQuickChartOffsetUI();
}

export function commitPendingQuickChartOffset() {
  const tgt = appState.quickOffsetTarget;
  if (!tgt?.songId || tgt.diffId == null || !tgt.dirty) return false;
  setChartOffset({
    songId: tgt.songId,
    diffId: tgt.diffId,
    scope: 'song',
    offsetMs: tgt.draftSongMs,
  });
  const detail = switchOffsetScope({
    songId: tgt.songId,
    diffId: tgt.diffId,
    targetScope: 'chart',
    offsetMs: tgt.draftChartMs,
  });
  tgt.draftSongMs = detail.songOffsetMs;
  tgt.draftChartMs = detail.chartOffsetMs;
  tgt.dirty = false;
  tgt.justSaved = true;
  syncQuickChartOffsetUI();
  actions.updateLobbyOffsetBadge?.();
  if (els.valSavedChartOffsetsCount) {
    els.valSavedChartOffsetsCount.textContent = tr('options.savedChartOffsetsCount', {
      n: getSavedChartOffsetCount(),
    });
  }
  if (els.btnClearAllChartOffsets) {
    els.btnClearAllChartOffsets.disabled = getSavedChartOffsetCount() === 0;
  }
  return true;
}

export function discardPendingQuickChartOffset() {
  appState.quickOffsetTarget = null;
}

els.quickChartOffset?.addEventListener('input', (e) => {
  updateQuickChartOffsetDraft(Number(e.target.value));
});
els.btnQuickChartOffsetDec?.addEventListener('click', (e) => {
  const cur = Number(els.quickChartOffset?.value || 0);
  updateQuickChartOffsetDraft(cur - (e.shiftKey ? 5 : 1));
});
els.btnQuickChartOffsetInc?.addEventListener('click', (e) => {
  const cur = Number(els.quickChartOffset?.value || 0);
  updateQuickChartOffsetDraft(cur + (e.shiftKey ? 5 : 1));
});
els.btnQuickOffsetScopeSong?.addEventListener('click', () => {
  const tgt = appState.quickOffsetTarget;
  if (!tgt?.songId) return;
  tgt.scope = 'song';
  tgt.justSaved = false;
  syncQuickChartOffsetUI();
});
els.btnQuickOffsetScopeChart?.addEventListener('click', () => {
  const tgt = appState.quickOffsetTarget;
  if (!tgt?.songId) return;
  tgt.scope = 'chart';
  tgt.justSaved = false;
  syncQuickChartOffsetUI();
});
els.btnQuickChartOffsetSave?.addEventListener('click', () => {
  commitPendingQuickChartOffset();
});
document.querySelectorAll('[data-chart-offset-nudge]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const delta = Number(btn.dataset.chartOffsetNudge);
    if (delta === 0) {
      updateQuickChartOffsetDraft(0);
    } else {
      const cur = Number(els.quickChartOffset?.value || 0);
      updateQuickChartOffsetDraft(cur + delta);
    }
  });
});

async function refreshIdbCacheUsageUI() {
  if (!els.valIdbCacheUsage) return;
  const stats = await getAssetCacheStats();
  if (stats.idbDisabled) {
    els.valIdbCacheUsage.textContent = tr('options.storageUnavailable');
    if (els.btnClearIdbCache) els.btnClearIdbCache.disabled = true;
    return;
  }
  const usedMb = (stats.totalBytes / (1024 * 1024)).toFixed(1);
  const maxMb = Math.round(stats.maxBytes / (1024 * 1024));
  els.valIdbCacheUsage.textContent = tr('options.storageUsage', {
    usedMb,
    maxMb,
    audioCount: stats.audioCount,
    chartCount: stats.chartCount + stats.configCount,
  });
  if (els.btnClearIdbCache) els.btnClearIdbCache.disabled = false;
}

els.btnClearAllChartOffsets?.addEventListener('click', () => {
  openConfirmModal({
    title: tr('options.confirmClearChartOffsetsTitle'),
    desc: tr('options.confirmClearChartOffsetsDesc'),
    primaryActions: [
      {
        label: tr('options.clearChartOffsetsBtn'),
        className: 'primary-btn',
        onClick: () => {
          clearAllChartOffsets();
          syncOptionsUI();
          actions.updateLobbyOffsetBadge?.();
        },
      },
    ],
    subActions: [{ label: tr('common.cancel'), className: 'ghost-btn', onClick: () => {} }],
  });
});

els.btnClearIdbCache?.addEventListener('click', () => {
  openConfirmModal({
    title: tr('options.confirmClearCacheTitle'),
    desc: tr('options.confirmClearCacheDesc'),
    primaryActions: [
      {
        label: tr('options.clearCacheBtn'),
        className: 'primary-btn',
        onClick: async () => {
          await clearAssetAndCatalogCacheInIdb();
          textCache.clear();
          await refreshIdbCacheUsageUI();
          if (els.idbCacheStatus) {
            els.idbCacheStatus.textContent = tr('options.cacheClearedMsg');
          }
        },
      },
    ],
    subActions: [{ label: tr('common.cancel'), className: 'ghost-btn', onClick: () => {} }],
  });
});


els.brandSecretTrigger?.addEventListener('click', () => {
  appState.secretClickCount += 1;
  clearTimeout(appState.secretClickTimer);
  if (appState.secretClickCount >= 3) {
    appState.secretClickCount = 0;
    els.optionsModal?.classList.add('hidden');
    syncOptionsUI();
    renderVp3BuiltinList();
    els.vp3Modal.classList.remove('hidden');
  } else {
    appState.secretClickTimer = setTimeout(() => {
      appState.secretClickCount = 0;
    }, 900);
  }
});

const closeVp3 = () => els.vp3Modal.classList.add('hidden');
els.btnCloseVp3.addEventListener('click', closeVp3);
els.btnDoneVp3.addEventListener('click', closeVp3);

export function applyDebugStatsChange({ override, rate, seishou }) {
  const o = appState.options;
  if (override !== undefined) o.DebugStatsOverride = Boolean(override);
  if (rate !== undefined) {
    o.DebugPlayerRate = Math.max(0, Math.min(1500, Number(rate) || 0));
  }
  if (seishou !== undefined) {
    o.DebugSeishouPercent = Math.max(0, Math.min(100, Number(seishou) || 0));
  }
  saveOptions(o);
  syncOptionsUI();
  updateProfileHeaderChips();
  if (els.profileModal && !els.profileModal.classList.contains('hidden')) {
    renderProfileModal();
  }
  actions.renderLobbyPreviewWidget?.();
}

els.optDebugStatsOverride?.addEventListener('change', () => {
  applyDebugStatsChange({ override: els.optDebugStatsOverride.checked });
});
els.optDebugPlayerRateRange?.addEventListener('input', () => {
  applyDebugStatsChange({ rate: els.optDebugPlayerRateRange.value });
});
els.optDebugPlayerRate?.addEventListener('input', () => {
  applyDebugStatsChange({ rate: els.optDebugPlayerRate.value });
});
els.optDebugPlayerRate?.addEventListener('change', () => {
  if (els.optDebugPlayerRate) {
    els.optDebugPlayerRate.value = (Number(appState.options.DebugPlayerRate) || 0).toFixed(2);
  }
});
els.optDebugSeishouRange?.addEventListener('input', () => {
  applyDebugStatsChange({ seishou: els.optDebugSeishouRange.value });
});
els.optDebugSeishouPercent?.addEventListener('input', () => {
  applyDebugStatsChange({ seishou: els.optDebugSeishouPercent.value });
});
els.optDebugSeishouPercent?.addEventListener('change', () => {
  if (els.optDebugSeishouPercent) {
    els.optDebugSeishouPercent.value = (Number(appState.options.DebugSeishouPercent) || 0).toFixed(2);
  }
});
els.btnResetDebugStats?.addEventListener('click', () => {
  if (els.optDebugPlayerRate) els.optDebugPlayerRate.blur();
  if (els.optDebugSeishouPercent) els.optDebugSeishouPercent.blur();
  applyDebugStatsChange({ override: false, rate: 0, seishou: 0 });
});

els.btnOpenLabFromVp3.addEventListener('click', () => {
  closeVp3();
  actions.startLiveSession?.('lab');
});

// 최초 접속 언어 선택 + 안내 모달 제어
function openOnboardingIfNeeded() {
  try {
    if (localStorage.getItem(ONBOARDING_KEY) !== '1' && els.onboardingModal) {
      els.onboardingModal.classList.remove('hidden');
      requestAnimationFrame(() => refreshAllFastScrollbars());
    }
  } catch {
    // ignore
  }
}

export function checkFirstVisitModals() {
  let langSelected = false;
  try {
    langSelected = localStorage.getItem(LANG_SELECTED_KEY) === '1';
  } catch {
    langSelected = false;
  }
  if (!langSelected && els.langSelectModal) {
    els.langSelectModal.classList.remove('hidden');
    return;
  }
  openOnboardingIfNeeded();
}

els.langSelectModal?.querySelectorAll('[data-init-lang]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const chosenLang = normalizeLang(btn.dataset.initLang);
    await loadLanguageDict(chosenLang);
    openConfirmModal({
      title: t(chosenLang, 'langInit.confirmTitle'),
      desc: t(chosenLang, 'langInit.confirmDesc'),
      primaryActions: [
        {
          label: t(chosenLang, 'langInit.confirmOk'),
          className: 'primary-btn',
          onClick: () => {
            appState.options.Language = chosenLang;
            saveOptions(appState.options);
            try {
              localStorage.setItem(LANG_SELECTED_KEY, '1');
            } catch {
              // ignore
            }
            actions.applyLanguageUI?.();
            els.langSelectModal?.classList.add('hidden');
            openOnboardingIfNeeded();
          },
        },
      ],
      subActions: [
        {
          label: t(chosenLang, 'langInit.confirmBack'),
          className: 'secondary-btn',
          onClick: () => {},
        },
      ],
    });
  });
});

// 최초 접속 안내 모달 닫기
export function closeOnboardingModal() {
  if (els.chkOnboardingDismiss?.checked) {
    try {
      localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // ignore
    }
  }
  els.onboardingModal?.classList.add('hidden');
}
els.btnCloseOnboarding?.addEventListener('click', closeOnboardingModal);
els.btnCloseOnboardingX?.addEventListener('click', closeOnboardingModal);
els.onboardingModal?.addEventListener('click', (e) => {
  if (e.target === els.onboardingModal) closeOnboardingModal();
});


export function closeConfirmModal() {
  els.appConfirmModal?.classList.add('hidden');
  if (els.appConfirmActions) els.appConfirmActions.innerHTML = '';
  appState.confirmModalEscape = null;
}

export function openConfirmModal({ title, desc, primaryActions = [], subActions = [], onEscape = null }) {
  if (!els.appConfirmModal || !els.appConfirmActions) return;
  if (els.appConfirmTitle) els.appConfirmTitle.textContent = title || '';
  if (els.appConfirmDesc) els.appConfirmDesc.textContent = desc || '';
  els.appConfirmActions.innerHTML = '';

  const makeBtn = (act) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = act.className || 'secondary-btn';
    btn.textContent = act.label || '';
    btn.addEventListener('click', () => {
      closeConfirmModal();
      act.onClick?.();
    });
    return btn;
  };

  for (const act of primaryActions) {
    els.appConfirmActions.appendChild(makeBtn(act));
  }
  if (subActions.length > 0) {
    const subRow = document.createElement('div');
    subRow.className = 'confirm-sub-row';
    for (const act of subActions) {
      subRow.appendChild(makeBtn(act));
    }
    els.appConfirmActions.appendChild(subRow);
  }

  appState.confirmModalEscape = onEscape || closeConfirmModal;
  els.appConfirmModal.classList.remove('hidden');
}


// --- 프로필 (プレイヤーレート / 星章 / JSON 백업) 모달 바인딩 ---
els.btnOpenProfile.addEventListener('click', () => {
  els.profileBackupStatus.textContent = '';
  renderProfileModal();
  if (els.profileScrollBody) {
    els.profileScrollBody.scrollTop = 0;
  }
  syncProfileCompactHeader();
  els.profileModal.classList.remove('hidden');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      actions.drawRateCurveChart?.(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      actions.drawDensityChart?.(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(refreshAllFastScrollbars);
});

els.profileScrollBody?.addEventListener('scroll', syncProfileCompactHeader, { passive: true });

const closeProfile = () => els.profileModal.classList.add('hidden');
els.btnCloseProfile.addEventListener('click', closeProfile);
els.btnDoneProfile.addEventListener('click', closeProfile);

els.optPlayerNickname?.addEventListener('change', (e) => {
  const nick = String(e.target.value || 'Stellarium Player').trim().slice(0, 24) || 'Stellarium Player';
  appState.profile.nickname = nick;
  saveProfile(appState.profile);
});

els.btnOpenAllStats?.addEventListener('click', () => {
  renderStatsModal();
  els.statsModal?.classList.remove('hidden');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      actions.drawRateCurveChart?.(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      actions.drawDensityChart?.(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(refreshAllFastScrollbars);
});
const closeStatsModal = () => els.statsModal?.classList.add('hidden');
els.btnCloseStats?.addEventListener('click', closeStatsModal);
els.btnDoneStats?.addEventListener('click', closeStatsModal);
document.querySelectorAll('[data-stats-scope]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.statsScope = btn.dataset.statsScope === 'all' ? 'all' : 'official';
    renderStatsModal();
  });
});

document.querySelectorAll('[data-theme-opt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const nextTheme = btn.dataset.themeOpt === 'light' ? 'light' : 'dark';
    if (appState.options.Theme === nextTheme) return;
    appState.options.Theme = nextTheme;
    saveOptions(appState.options);
    applyThemeOption();
  });
});

document.querySelectorAll('[data-ui-win-scale]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.options.UiWindowScale = btn.dataset.uiWinScale || 'md';
    saveOptions(appState.options);
    applyUiScaleOptions();
  });
});
document.querySelectorAll('[data-ui-text-scale]').forEach((btn) => {
  btn.addEventListener('click', () => {
    appState.options.UiTextScale = btn.dataset.uiTextScale || 'md';
    saveOptions(appState.options);
    applyUiScaleOptions();
  });
});

els.btnResetLaneKeys?.addEventListener('click', () => {
  appState.recordingBinding = null;
  appState.options.LaneKeys = [...LANE_KEYS];
  saveOptions(appState.options);
  renderKeybindingUI();
});
els.btnResetShortcuts?.addEventListener('click', () => {
  appState.recordingBinding = null;
  appState.options.Shortcuts = { ...DEFAULT_SHORTCUTS };
  saveOptions(appState.options);
  renderKeybindingUI();
});

els.btnReopenOnboarding?.addEventListener('click', () => {
  els.optionsModal?.classList.add('hidden');
  els.onboardingModal?.classList.remove('hidden');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      actions.drawRateCurveChart?.(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      actions.drawDensityChart?.(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(refreshAllFastScrollbars);
});

export function switchProfileTab(key) {
  appState.activeProfileTab = key === 'seishou' ? 'seishou' : key === 'dan' ? 'dan' : 'rating';
  document.querySelectorAll('[data-prof-tab]').forEach((t) => {
    const isAct = t.dataset.profTab === key;
    t.classList.toggle('active', isAct);
    t.setAttribute('aria-selected', String(isAct));
  });
  document.querySelectorAll('[data-prof-pane]').forEach((p) => {
    p.classList.toggle('active', p.dataset.profPane === key);
  });
  updateProfileLampCounts(appState.lastProfileStats || getDisplayPlayerStats(), appState.activeProfileTab);
  syncProfileCompactHeader();
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      actions.drawRateCurveChart?.(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      actions.drawDensityChart?.(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(() => {
    syncProfileCompactHeader();
    refreshAllFastScrollbars();
  });
}

document.querySelectorAll('[data-prof-tab]').forEach((tab) => {
  tab.addEventListener('click', () => switchProfileTab(tab.dataset.profTab));
  tab.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      switchProfileTab(tab.dataset.profTab);
    }
  });
});

els.btnExportProfile.addEventListener('click', () => {
  const json = exportProfileJson(appState.profile, exportChartOffsetsRecord());
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  a.href = url;
  a.download = `yumesute-profile-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  els.profileBackupStatus.textContent = `✓ 백업 파일(yumesute-profile-${stamp}.json)이 내보내졌습니다.`;
});

async function handleProfileImport(file, mode) {
  if (!file) return;
  try {
    const text = await file.text();
    const { profile, importedCount, importedChartOffsets } = importProfileJson(
      appState.profile,
      text,
      mode
    );
    appState.profile = profile;
    saveProfile(appState.profile);
    if (importedChartOffsets) {
      importChartOffsetsRecord(importedChartOffsets, mode);
    }
    syncOptionsUI();
    renderProfileModal();
    actions.renderLobby?.();
    actions.updateLaunchCardAsync?.();
    els.profileBackupStatus.textContent = `✓ ${importedCount}개 채보 기록을 ${mode === 'merge' ? '병합' : '덮어쓰기'} 불러오기 완료했습니다.`;
  } catch (err) {
    els.profileBackupStatus.textContent = `오류: ${err.message}`;
  }
}

els.inpImportProfileMerge.addEventListener('change', (e) => {
  handleProfileImport(e.target.files?.[0], 'merge');
  e.target.value = '';
});

els.inpImportProfileReplace.addEventListener('change', (e) => {
  handleProfileImport(e.target.files?.[0], 'replace');
  e.target.value = '';
});

els.btnResetProfile.addEventListener('click', () => {
  if (!window.confirm(tr('profile.confirmReset'))) return;
  appState.profile = createEmptyProfile(appState.profile.nickname);
  saveProfile(appState.profile);
  renderProfileModal();
  actions.renderLobby?.();
  actions.updateLaunchCardAsync?.();
  els.profileBackupStatus.textContent = '✓ 로컬 기록이 모두 초기화되었습니다.';
});

// Lab toolbar controls

els.btnOpenOptions.addEventListener('click', () => {
  actions.closeUtilityMenu?.();
  appState.optionsOpenedDuringLive = false;
  appState.pauseOptionsSnapshot = null;
  syncOptionsUI();
  appState.optionsOpenSnapshot = JSON.stringify(appState.options);
  if (els.profileBackupStatus) els.profileBackupStatus.textContent = '';
  if (els.idbCacheStatus) els.idbCacheStatus.textContent = '';
  refreshIdbCacheUsageUI();
  const body = els.optionsModal?.querySelector('.options-body');
  if (body) body.scrollTop = 0;
  els.optionsModal.classList.remove('hidden');
  if (els.chartInsightModal && !els.chartInsightModal.classList.contains('hidden')) {
    if (appState.activeInsightTab === 'rating' && appState.lastRateCurveData) {
      actions.drawRateCurveChart?.(els.rateCurveCanvas, appState.lastRateCurveData);
    } else if (appState.lastCompiledInsight) {
      const { bins, binBreakdown, peakNps, splitRatios, hiSpeedRatios } =
        appState.lastCompiledInsight;
      actions.drawDensityChart?.(
        els.densityCanvas,
        bins,
        peakNps,
        splitRatios,
        hiSpeedRatios,
        binBreakdown
      );
    }
  }
  requestAnimationFrame(refreshAllFastScrollbars);
});
function restoreOptionsFromSnapshot(snapshotStr) {
  if (!snapshotStr) return;
  try {
    const prev = JSON.parse(snapshotStr);
    appState.options = {
      ...DEFAULT_OPTIONS,
      ...prev,
      VisibleJudgments: {
        ...DEFAULT_OPTIONS.VisibleJudgments,
        ...(prev.VisibleJudgments || {}),
      },
      SfxEnabled: {
        ...DEFAULT_OPTIONS.SfxEnabled,
        ...(prev.SfxEnabled || {}),
      },
      LaneKeys: Array.isArray(prev.LaneKeys) ? [...prev.LaneKeys] : [...LANE_KEYS],
      Shortcuts: { ...DEFAULT_SHORTCUTS, ...(prev.Shortcuts || {}) },
    };
    saveOptions(appState.options);
    syncOptionsUI();
    applyThemeOption();
    actions.applyLanguageUI?.();
    applyUiScaleOptions();
    sound.setMasterVolume(appState.options.MasterVolume ?? 1.0);
    sound.setBgmVolume(appState.options.BgmVolume);
    sound.setSfxVolume(appState.options.SfxVolume);
    sound.setSfxEnabledMap(appState.options.SfxEnabled);
    actions.renderLobby?.();
    actions.updateLaunchCardAsync?.();
  } catch {
    // ignore parse fallback
  }
}

const closeOptions = (forceSave = false) => {
  appState.recordingBinding = null;
  const isLivePause =
    appState.optionsOpenedDuringLive &&
    appState.screen === 'play' &&
    appState.mode === 'live' &&
    appState.pauseOptionsSnapshot !== null;
  const currentJson = JSON.stringify(appState.options);

  if (isLivePause) {
    els.optionsModal.classList.add('hidden');
    appState.optionsOpenedDuringLive = false;
    if (currentJson !== appState.pauseOptionsSnapshot) {
      const reopenOptions = () => {
        appState.optionsOpenedDuringLive = true;
        els.optionsModal?.classList.remove('hidden');
        requestAnimationFrame(refreshAllFastScrollbars);
      };
      openConfirmModal({
        title: tr('liveOpt.title'),
        desc: tr('liveOpt.desc'),
        primaryActions: [
          {
            label: tr('liveOpt.retry'),
            className: 'primary-btn btn-rose-confirm',
            onClick: () => {
              saveOptions(appState.options);
              appState.pauseOptionsSnapshot = null;
              appState.optionsOpenSnapshot = null;
              appState.optionsOpenedDuringLive = false;
              actions.resetLiveHudCache?.();
              els.pauseOverlay?.classList.add('hidden');
              if (appState.activeCourse) {
                actions.startCourseSession?.(appState.activeCourse.course, {
                  gaugeMode: appState.activeCourse.gaugeMode,
                });
              } else {
                actions.startLiveSession?.('live');
              }
            },
          },
          {
            label: tr('liveOpt.continue'),
            className: 'secondary-btn',
            onClick: () => {
              saveOptions(appState.options);
              const liveOpts = getActiveLiveOptions();
              sound.setMasterVolume(liveOpts.MasterVolume ?? 1.0);
              sound.setBgmVolume(liveOpts.BgmVolume);
              sound.setSfxVolume(liveOpts.SfxVolume);
              sound.setSfxEnabledMap(liveOpts.SfxEnabled);
              appState.pauseOptionsSnapshot = null;
              appState.optionsOpenSnapshot = null;
              appState.optionsOpenedDuringLive = false;
              actions.resetLiveHudCache?.();
              actions.resumeLiveWithCountdown?.();
            },
          },
        ],
        subActions: [
          {
            label: tr('optConfirm.discard'),
            className: 'secondary-btn',
            onClick: () => {
              restoreOptionsFromSnapshot(appState.pauseOptionsSnapshot);
              appState.pauseOptionsSnapshot = null;
              appState.optionsOpenSnapshot = null;
              appState.optionsOpenedDuringLive = false;
              actions.resetLiveHudCache?.();
            },
          },
          {
            label: tr('optConfirm.back'),
            className: 'ghost-btn',
            onClick: reopenOptions,
          },
        ],
        onEscape: () => {
          closeConfirmModal();
          reopenOptions();
        },
      });
      return;
    }
    appState.pauseOptionsSnapshot = null;
    appState.optionsOpenSnapshot = null;
    return;
  }

  if (!forceSave && appState.optionsOpenSnapshot !== null && currentJson !== appState.optionsOpenSnapshot) {
    openConfirmModal({
      title: tr('optConfirm.title'),
      desc: tr('optConfirm.desc'),
      primaryActions: [
        {
          label: tr('optConfirm.save'),
          className: 'primary-btn btn-rose-confirm',
          onClick: () => {
            readOptionsFromUI();
            closeOptions(true);
          },
        },
      ],
      subActions: [
        {
          label: tr('optConfirm.discard'),
          className: 'secondary-btn',
          onClick: () => {
            restoreOptionsFromSnapshot(appState.optionsOpenSnapshot);
            appState.optionsOpenSnapshot = null;
            els.optionsModal?.classList.add('hidden');
          },
        },
        {
          label: tr('optConfirm.back'),
          className: 'ghost-btn',
          onClick: () => {},
        },
      ],
    });
    return;
  }

  appState.optionsOpenSnapshot = null;
  closeConfirmModal();
  els.optionsModal.classList.add('hidden');
};
els.btnCloseOptions.addEventListener('click', () => closeOptions(false));
els.btnSaveOptions.addEventListener('click', () => {
  readOptionsFromUI();
  closeOptions(false);
});
els.btnResetOptions.addEventListener('click', () => {
  appState.recordingBinding = null;
  appState.options = {
    ...DEFAULT_OPTIONS,
    LaneKeys: [...LANE_KEYS],
    Shortcuts: { ...DEFAULT_SHORTCUTS },
    VisibleJudgments: { ...DEFAULT_OPTIONS.VisibleJudgments },
    SfxEnabled: { ...DEFAULT_OPTIONS.SfxEnabled },
  };
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
  actions.renderLobby?.();
  actions.updateLaunchCardAsync?.();
});

document.querySelectorAll('[data-opt-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const key = tab.dataset.optTab;
    document.querySelectorAll('[data-opt-tab]').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('[data-opt-pane]').forEach((p) => {
      p.classList.toggle('active', p.dataset.optPane === key);
    });
    const body = els.optionsModal?.querySelector('.options-body');
    if (body) body.scrollTop = 0;
  });
});

// 표시 판정 개별 토글 & 전체 선택/해제 1버튼
document.querySelectorAll('[data-vis-judge]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.visJudge;
    if (!appState.options.VisibleJudgments) {
      appState.options.VisibleJudgments = { ...DEFAULT_OPTIONS.VisibleJudgments };
    }
    appState.options.VisibleJudgments[key] = appState.options.VisibleJudgments[key] === false;
    saveOptions(appState.options);
    syncOptionsUI();
  });
});

els.btnToggleAllVisJudge.addEventListener('click', () => {
  const vj = appState.options.VisibleJudgments || DEFAULT_OPTIONS.VisibleJudgments;
  const allOn = Object.values(vj).every((v) => v !== false);
  const nextVal = !allOn;
  appState.options.VisibleJudgments = {
    perfectPlus: nextVal,
    perfect: nextVal,
    great: nextVal,
    good: nextVal,
    bad: nextVal,
    miss: nextVal,
  };
  saveOptions(appState.options);
  applyLightweightMode();
  actions.refreshCachedLaneKeyLabels?.();
  syncOptionsUI();
});

[
  els.optNoteSpeed,
  els.optSpeed,
  els.optHidden,
  els.optJudgeType,
  els.optFastSlowMode,
  els.optFastSlowPosY,
  els.optFastSlowScale,
  els.optJudgePosY,
  els.optJudgeScale,
  els.optShowCombo,
  els.optAccuracyMode,
  els.optAccuracy,
  els.optJudgeIndicator,
  els.optMirror,
  els.optSplitRandom,
  els.optAutoSFX,
  els.optAutoOutputLatency,
  els.optLifeRecovery,
  els.optLifeRecoveryMultiplier,
  els.optAutoPlay,
  els.optMasterVolume,
  els.optBgmVolume,
  els.optSfxVolume,
  ...document.querySelectorAll('[data-sfx-toggle]'),
  els.optAudioOffset,
  els.optVideoOffset,
  els.optJudgeOffset,
  els.optKeyBeamLength,
  els.optKeyBeamOpacity,
  els.optSplitLine,
  els.optExtraWidth,
  els.optStageOpacity,
  els.optSyncLine,
  els.optLockAspectRatio,
  els.optResolution,
  els.optHighFpsMode,
  els.optLightweight,
  els.optProjectionModel,
  els.optNoteThickness,
  els.optEnableLift,
  els.optShowGuides,
  els.optCompareTrajectory,
  els.optShowPivot,
  els.optZoomOut,
].forEach((ctrl) => {
  if (!ctrl) return;
  ctrl.addEventListener('input', readOptionsFromUI);
  ctrl.addEventListener('change', readOptionsFromUI);
});

// 실제 타격음 테스트 버튼 및 오프셋 ±ms 미세 조정 버튼
document.querySelectorAll('[data-sfx-test]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    sound.ensureContext();
    await sound.preloadRealSfx();
    sound.playHit(btn.dataset.sfxTest, { force: true });
  });
});

document.querySelectorAll('[data-offset-nudge]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [kind, deltaRaw] = btn.dataset.offsetNudge.split(',');
    const delta = Number(deltaRaw);
    if (kind === 'audio') {
      const next = delta === 0 ? 0 : Math.max(-300, Math.min(300, (Number(appState.options.AudioOffsetMs) || 0) + delta));
      appState.options.AudioOffsetMs = next;
    } else if (kind === 'video') {
      const next = delta === 0 ? 0 : Math.max(-300, Math.min(300, (Number(appState.options.VideoOffsetMs) || 0) + delta));
      appState.options.VideoOffsetMs = next;
    } else {
      const next = delta === 0 ? 0 : Math.max(-150, Math.min(150, (Number(appState.options.JudgeOffsetMs) || 0) + delta));
      appState.options.JudgeOffsetMs = next;
    }
    saveOptions(appState.options);
    syncOptionsUI();
  });
});

// --- 실제 게임 파일 / 폴더 / .enc 불러오기 로직 ---
let pendingImport = {
  audioBuffer: null,
  coverUrl: null,
  bgUrl: null,
  multiDiffs: [], // 폴더/다중 파일 선택 시 1~5.txt 모두 보관
};

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function readChartOrConfigFile(file, isChart) {
  if (!file.name.toLowerCase().endsWith('.enc')) {
    return file.text();
  }
  const key = (isChart ? els.impChartKey.value : els.impInfoKey.value).trim();
  if (!key) {
    throw new Error(
      `${file.name} 복호화를 위해 ${isChart ? 'chart_key' : 'info_key'}를 입력해 주세요.`
    );
  }
  const arr = await file.arrayBuffer();
  const res = await fetch('./api/decrypt-enc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64: arrayBufferToBase64(arr), key, isChart }),
  });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('application/json')) {
    throw new Error('.enc 복호화는 Node 서버 환경(npm run dev / Docker 배포)에서만 지원됩니다. 정적 호스팅에서는 복호화된 .txt 파일을 선택해 주세요.');
  }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '.enc 복호화 실패');
  return data.text;
}

async function processMultipleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  pendingImport = { audioBuffer: null, coverUrl: null, bgUrl: null, multiDiffs: [] };
  els.impStatus.textContent = `파일 ${files.length}개 분석 중…`;

  // 폴더명이 있으면 제목 자동 채움
  const firstRel = files[0].webkitRelativePath || '';
  if (firstRel.includes('/')) {
    const folderName = firstRel.split('/')[0];
    if (folderName) els.impTitle.value = `Local Track (${folderName})`;
  }

  let foundAudioName = '';
  let foundConfigName = '';

  try {
    for (const file of files) {
      const lower = file.name.toLowerCase();

      if (lower === 'music_config.txt' || lower === 'music_config.enc') {
        const txt = await readChartOrConfigFile(file, false);
        els.impConfigText.value = txt;
        foundConfigName = file.name;
        els.impConfigFileName.textContent = `✓ ${file.name}`;
        continue;
      }

      const diffMatch = lower.match(/^([1-5])\.(txt|enc)$/);
      if (diffMatch) {
        const diffId = Number(diffMatch[1]);
        const meta = DIFF_META_BY_ID[diffId];
        const csv = await readChartOrConfigFile(file, true);
        pendingImport.multiDiffs.push({
          id: diffId,
          name: meta.name,
          level: 'FILE',
          color: meta.color,
          csv,
        });
        continue;
      }

      if (/\.(mp3|wav|ogg|m4a)$/i.test(lower) && !lower.includes('preview')) {
        els.impAudioFileName.textContent = `디코딩 중… (${file.name})`;
        const arr = await file.arrayBuffer();
        pendingImport.audioBuffer = await sound.loadCustomAudioFile(arr);
        foundAudioName = file.name;
        els.impAudioFileName.textContent = `✓ ${file.name} (${pendingImport.audioBuffer.duration.toFixed(1)}s)`;
        continue;
      }

      if (/^cover\.(png|jpg|jpeg|webp)$/i.test(lower)) {
        pendingImport.coverUrl = URL.createObjectURL(file);
        continue;
      }

      if (/^background\.(png|jpg|jpeg|webp)$/i.test(lower)) {
        pendingImport.bgUrl = URL.createObjectURL(file);
        continue;
      }
    }

    pendingImport.multiDiffs.sort((a, b) => a.id - b.id);
    if (pendingImport.multiDiffs.length > 0) {
      const pref = pendingImport.multiDiffs[pendingImport.multiDiffs.length - 1];
      els.impChartText.value = pref.csv;
      els.impChartFileName.textContent = `✓ ${pendingImport.multiDiffs.length}개 난이도 인식됨`;
    }

    els.impStatus.textContent = `완료: 채보 ${pendingImport.multiDiffs.length}개` +
      (foundConfigName ? ` · 설정(${foundConfigName})` : '') +
      (foundAudioName ? ` · 음원(${foundAudioName})` : '');
  } catch (err) {
    els.impStatus.textContent = `오류: ${err.message}`;
  }
}

els.btnOpenImport.addEventListener('click', () => {
  actions.closeUtilityMenu?.();
  els.impStatus.textContent = '';
  els.importModal.classList.remove('hidden');
});

const closeImport = () => els.importModal.classList.add('hidden');
els.btnCloseImport.addEventListener('click', closeImport);
els.btnCancelImport.addEventListener('click', closeImport);

els.impFolderInput.addEventListener('change', (e) => processMultipleFiles(e.target.files));
els.impMultiFileInput.addEventListener('change', (e) => processMultipleFiles(e.target.files));

els.impConfigFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const txt = await readChartOrConfigFile(file, false);
    els.impConfigText.value = txt;
    els.impConfigFileName.textContent = `✓ ${file.name}`;
    els.impStatus.textContent = '';
  } catch (err) {
    els.impStatus.textContent = `오류: ${err.message}`;
  }
});

els.impChartFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const txt = await readChartOrConfigFile(file, true);
    els.impChartText.value = txt;
    els.impChartFileName.textContent = `✓ ${file.name}`;
    pendingImport.multiDiffs = [];
    els.impStatus.textContent = '';
  } catch (err) {
    els.impStatus.textContent = `오류: ${err.message}`;
  }
});

els.impAudioFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  els.impAudioFileName.textContent = `디코딩 중… (${file.name})`;
  try {
    const arr = await file.arrayBuffer();
    pendingImport.audioBuffer = await sound.loadCustomAudioFile(arr);
    els.impAudioFileName.textContent = `✓ ${file.name} (${pendingImport.audioBuffer.duration.toFixed(1)}s)`;
  } catch (err) {
    pendingImport.audioBuffer = null;
    els.impAudioFileName.textContent = `오류: ${err.message}`;
  }
});

els.btnApplyImport.addEventListener('click', () => {
  const title = (els.impTitle.value || 'Custom Sirius Track').trim();
  const cfgText = els.impConfigText.value || '';
  const cfg = parseMusicConfig(cfgText);

  let difficulties = pendingImport.multiDiffs;
  if (!difficulties || difficulties.length === 0) {
    const chartText = els.impChartText.value || '';
    const rows = parseChartCsv(chartText, cfg.delaySeconds);
    const compiled = compileChart(rows, appState.options);
    if (compiled.notes.length === 0) {
      els.impStatus.textContent = '유효한 채보 노트를 찾지 못했습니다. 7열 CSV 또는 1~5.txt 파일을 확인하세요.';
      return;
    }
    difficulties = [
      { id: 99, name: 'CUSTOM', level: '★', color: '#38bdf8', csv: chartText },
    ];
  }

  const customSong = {
    id: `uploaded-${Date.now()}`,
    title,
    artist: `내 기기 파일 · Offset ${cfg.delaySeconds.toFixed(3)}s`,
    isUploaded: true,
    customAudioBuffer: pendingImport.audioBuffer,
    coverUrl: pendingImport.coverUrl,
    bgUrl: pendingImport.bgUrl,
    musicConfigCsv: cfgText,
    difficulties,
  };

  appState.localSongs.unshift(customSong);
  appState.sourceTab = 'yaneura';
  actions.selectSongAndDiff?.(customSong, difficulties[0]);
  actions.renderLobby?.();
  closeImport();
});


const fastScrollbarSyncFns = [];

export function refreshAllFastScrollbars() {
  for (const syncFn of fastScrollbarSyncFns) syncFn();
}

export function initFastScrollbars() {
  const hosts = document.querySelectorAll(
    '.song-list, .options-body, .profile-scroll-body, .onboarding-scroll-body, .utility-popover, .res-fs-table-wrap:not(.stats-table-wrap)'
  );
  for (const el of hosts) {
    const parent = el.parentElement;
    if (!parent || el.classList.contains('fast-scroll-host')) continue;
    if (getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
    }
    el.classList.add('fast-scroll-host');

    const track = document.createElement('div');
    track.className = 'fast-scrollbar hidden';
    track.setAttribute('aria-hidden', 'true');
    const thumb = document.createElement('div');
    thumb.className = 'fast-scrollbar-thumb';
    track.appendChild(thumb);
    parent.appendChild(track);

    let rafId = 0;
    let dragging = false;

    const sync = () => {
      rafId = 0;
      const ch = el.clientHeight;
      const sh = el.scrollHeight;
      const maxScroll = sh - ch;
      if (ch <= 0 || maxScroll <= 2) {
        track.classList.add('hidden');
        return;
      }
      track.classList.remove('hidden');
      const trackH = Math.max(24, ch - 8);
      track.style.top = `${el.offsetTop + 4}px`;
      track.style.left = `${el.offsetLeft + el.clientWidth - 15}px`;
      track.style.height = `${trackH}px`;

      const thumbH = Math.max(28, Math.min(trackH, Math.round((ch / sh) * trackH)));
      const maxTravel = Math.max(1, trackH - thumbH);
      const thumbY = Math.round((el.scrollTop / maxScroll) * maxTravel);
      thumb.style.height = `${thumbH}px`;
      thumb.style.transform = `translateY(${thumbY}px)`;
    };

    const scheduleSync = () => {
      if (!rafId) rafId = requestAnimationFrame(sync);
    };

    const jumpToClientY = (clientY) => {
      const rect = track.getBoundingClientRect();
      const thumbH = thumb.offsetHeight || 28;
      const usable = Math.max(1, rect.height - thumbH);
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top - thumbH * 0.5) / usable));
      el.scrollTop = ratio * Math.max(0, el.scrollHeight - el.clientHeight);
      sync();
    };

    track.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      track.classList.add('is-dragging');
      track.setPointerCapture?.(e.pointerId);
      jumpToClientY(e.clientY);
    });
    track.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      e.preventDefault();
      jumpToClientY(e.clientY);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('is-dragging');
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);
    track.addEventListener('click', (e) => e.stopPropagation());

    el.addEventListener('scroll', scheduleSync, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(scheduleSync).observe(el);
    }
    if (typeof MutationObserver !== 'undefined') {
      const isSongList = el.classList.contains('song-list');
      new MutationObserver(scheduleSync).observe(
        el,
        isSongList
          ? { childList: true }
          : { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open'] }
      );
    }

    fastScrollbarSyncFns.push(scheduleSync);
    sync();
  }
}


export function checkIncomingBookmarkShareLink() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  const bmToken = params.get('bm');
  if (!bmToken) return false;
  params.delete('bm');
  const nextQuery = params.toString();
  const cleanedUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', cleanedUrl);

  try {
    const decoded = decodeBookmarkShareToken(bmToken);
    openConfirmModal({
      title: tr('bookmark.incomingTitle'),
      desc: tr('bookmark.incomingDesc', { name: decoded.name, count: decoded.songIds.length }),
      primaryActions: [
        {
          label: tr('bookmark.incomingImport'),
          className: 'primary-btn btn-rose-confirm',
          onClick: () => {
            importBookmarksJson(appState.bookmarks, JSON.stringify({ folders: [decoded] }));
            saveBookmarks(appState.bookmarks);
            const targetFolder = appState.bookmarks.folders.find((f) => f.name === decoded.name);
            appState.filters.viewMode = 'folder';
            appState.filters.folderBy = 'bookmark';
            appState.openFolders.clear();
            if (targetFolder) appState.openFolders.add(`bm:${targetFolder.id}`);
            appState.folderInitialized = true;
            actions.renderLobby?.();
            actions.updateLaunchCardAsync?.();
          },
        },
      ],
      subActions: [
        {
          label: tr('common.cancel'),
          className: 'secondary-btn',
          onClick: () => {},
        },
      ],
    });
    return true;
  } catch (err) {
    setLaunchStatus(err.message || 'Invalid bookmark link', true);
    return false;
  }
}

export function initModalsUI() {
  actions.populateLevelSelectOptions = populateLevelSelectOptions;
  actions.populateGradeSelectOptions = populateGradeSelectOptions;
  actions.updateProfileHeaderChips = updateProfileHeaderChips;
  actions.renderProfileModal = renderProfileModal;
  actions.syncOptionsUI = syncOptionsUI;
  actions.applyThemeOption = applyThemeOption;
  actions.applyUiScaleOptions = applyUiScaleOptions;
  actions.renderKeybindingUI = renderKeybindingUI;
  actions.renderStatsModal = renderStatsModal;
  actions.readOptionsFromUI = readOptionsFromUI;
  actions.renderBookmarkModal = renderBookmarkModal;
  actions.stepNoteSpeed = stepNoteSpeed;
  actions.stepHidden = stepHidden;
  actions.openConfirmModal = openConfirmModal;
  actions.closeConfirmModal = closeConfirmModal;
  actions.closeOptions = closeOptions;
  actions.refreshAllFastScrollbars = refreshAllFastScrollbars;
  actions.syncQuickChartOffsetUI = syncQuickChartOffsetUI;
  actions.commitPendingQuickChartOffset = commitPendingQuickChartOffset;
  actions.discardPendingQuickChartOffset = discardPendingQuickChartOffset;
  actions.refreshIdbCacheUsageUI = refreshIdbCacheUsageUI;
  actions.checkFirstVisitModals = checkFirstVisitModals;
  checkIncomingBookmarkShareLink();
}
