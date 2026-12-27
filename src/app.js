/**
 * 유메스테 Sirius 모바일 리듬게임 웹 앱 엔트리포인트 & 오케스트레이션
 */
import { CONFIG, DEFAULT_SHORTCUTS, LANE_KEYS } from './config.js';
import { applyI18nToDom, loadLanguageDict, normalizeLang } from './i18n.js';
import { importWithChunkRecovery } from './utils.js';
import {
  actions,
  appState,
  applyLightweightMode,
  els,
  getActiveLiveOptions,
  isDevicePortraitOrientation,
  isMobileTouchOnly,
  LANG_SELECTED_KEY,
  saveOptions,
  sound,
  tr,
  views,
} from './state.js';
import { initLobbyUI } from './lobby-ui.js';
import { initFastScrollbars, initModalsUI } from './modals-ui.js';
import { initCourseUI } from './course-ui.js';

let liveRuntimePromise = null;
function ensureLiveRuntime() {
  if (!liveRuntimePromise) {
    liveRuntimePromise = importWithChunkRecovery(() => import('./live-runtime.js'))
      .then((mod) => {
        mod.ensureInitialized();
        return mod;
      })
      .catch((err) => {
        liveRuntimePromise = null;
        throw err;
      });
  }
  return liveRuntimePromise;
}

export function switchScreen(name) {
  appState.screen = name;
  Object.entries(views).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
  });
  const isPlay = name === 'play';
  document.documentElement.classList.toggle('in-live-play', isPlay);
  document.body.classList.toggle('in-live-play', isPlay);
  if (isPlay) {
    actions.invalidateRendererRect?.();
    try {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      window.getSelection?.()?.removeAllRanges();
    } catch {
      // ignore
    }
    actions.startPlayLoop?.();
  } else {
    actions.stopPlayLoop?.();
  }
  updatePortraitHint();
}

function updatePortraitHint() {
  const touchOnly = isMobileTouchOnly();
  document.documentElement.classList.toggle('is-touch-only', touchOnly);

  const isPortrait = isDevicePortraitOrientation(touchOnly);
  document.documentElement.classList.toggle('is-device-landscape', !isPortrait);
  const blockMobilePortrait = touchOnly && isPortrait;
  document.documentElement.classList.toggle('is-mobile-portrait', blockMobilePortrait);
  if (els.portraitBlocker) {
    els.portraitBlocker.classList.toggle('hidden', !blockMobilePortrait);
  }

  if (blockMobilePortrait) {
    els.portraitHint.classList.add('hidden');
    if (appState.screen === 'play' && appState.mode === 'live' && !appState.isPaused) {
      actions.pauseLive?.();
    }
    return;
  }

  if (!isPortrait || appState.screen !== 'play' || appState.portraitHintDismissed) {
    els.portraitHint.classList.add('hidden');
    return;
  }
  const isStrictPortrait = window.innerHeight > window.innerWidth * 1.1;
  els.portraitHint.classList.toggle('hidden', !isStrictPortrait);
}


function handleAppHidden() {
  const previewWasActive =
    appState.screen === 'lobby' &&
    (Boolean(sound.previewAudio) || Boolean(els.btnPreviewAudio?.classList.contains('playing')));
  appState.wasPreviewPlayingBeforeHidden = previewWasActive;
  actions.stopLobbyPreviewUI?.();
  actions.stopPlayLoop?.();
  if (appState.screen === 'play' && appState.mode === 'live' && (!appState.isPaused || appState.countdownSec > 0)) {
    actions.pauseLive?.();
  }
  sound.suspendContext();
}

function handleAppVisible() {
  if (typeof document !== 'undefined' && document.hidden) return;
  scheduleViewportSync();
  if (actions.shouldRunPlayLoop?.()) {
    actions.startPlayLoop?.();
  }
  if (
    appState.screen === 'lobby' &&
    appState.wasPreviewPlayingBeforeHidden &&
    sound.enabled &&
    !appState.previewUserMuted &&
    appState.selectedSong
  ) {
    appState.wasPreviewPlayingBeforeHidden = false;
    actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) handleAppHidden();
  else handleAppVisible();
});
window.addEventListener('pagehide', handleAppHidden);
document.addEventListener('freeze', handleAppHidden);
window.addEventListener('pageshow', (e) => {
  scheduleViewportSync();
  if (e.persisted) handleAppVisible();
});


function normalizeShortcutKey(k) {
  if (!k) return '';
  return k.length === 1 ? k.toLowerCase() : k;
}

function getOpenModalBackdrop() {
  const modals = [
    els.statsModal,
    els.courseModal,
    els.optionsModal,
    els.filterModal,
    els.quickSettingsModal,
    els.chartInsightModal,
    els.profileModal,
    els.bookmarkModal,
    els.vp3Modal,
    els.importModal,
    els.onboardingModal,
  ];
  return modals.find((m) => m && !m.classList.contains('hidden')) || null;
}

window.addEventListener(
  'keydown',
  (e) => {
    if (appState.recordingBinding) {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();

      const rec = appState.recordingBinding;
      const o = appState.options;

      if (rec.kind === 'lane') {
        if (e.key === 'Escape') {
          appState.recordingBinding = null;
          actions.renderKeybindingUI?.();
          return;
        }
        const nextKey = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
        const keys = Array.isArray(o.LaneKeys) && o.LaneKeys.length === CONFIG.lanes ? [...o.LaneKeys] : [...LANE_KEYS];
        const dupIdx = keys.indexOf(nextKey);
        if (dupIdx >= 0 && dupIdx !== rec.index) {
          keys[dupIdx] = keys[rec.index];
        }
        keys[rec.index] = nextKey;
        o.LaneKeys = keys;
      } else if (rec.kind === 'shortcut') {
        const nextKey = normalizeShortcutKey(e.key);
        const sc = { ...DEFAULT_SHORTCUTS, ...(o.Shortcuts || {}) };
        const dupAction = Object.keys(sc).find(
          (a) => a !== rec.action && normalizeShortcutKey(sc[a]) === nextKey
        );
        if (dupAction) {
          sc[dupAction] = sc[rec.action];
        }
        sc[rec.action] = nextKey;
        o.Shortcuts = sc;
      }

      appState.recordingBinding = null;
      saveOptions(o);
      actions.refreshCachedLaneKeyLabels?.();
      actions.renderKeybindingUI?.();
      return;
    }

    const sc = { ...DEFAULT_SHORTCUTS, ...(appState.options.Shortcuts || {}) };
    const pressedNorm = normalizeShortcutKey(e.key);
    const pauseKeyNorm = normalizeShortcutKey(sc.pause || 'Escape');

    if (appState.screen === 'play') {
      if (pressedNorm === pauseKeyNorm || e.key === 'Escape') {
        e.preventDefault();
        if (els.appConfirmModal && !els.appConfirmModal.classList.contains('hidden')) {
          if (typeof appState.confirmModalEscape === 'function') {
            appState.confirmModalEscape();
          } else {
            actions.closeConfirmModal?.();
          }
          return;
        }
        if (els.optionsModal && !els.optionsModal.classList.contains('hidden')) {
          actions.closeOptions?.(false);
          return;
        }
        const openModal = getOpenModalBackdrop();
        if (openModal) {
          openModal.classList.add('hidden');
          return;
        }
        if (appState.mode === 'lab') switchScreen('lobby');
        else if (appState.isPaused && appState.countdownSec <= 0) actions.resumeLiveWithCountdown?.();
        else actions.pauseLive?.();
        return;
      }
      const liveOpts = getActiveLiveOptions();
      const laneKeys =
        Array.isArray(liveOpts.LaneKeys) && liveOpts.LaneKeys.length === CONFIG.lanes
          ? liveOpts.LaneKeys
          : LANE_KEYS;
      const idx = laneKeys.indexOf(e.key.toLowerCase());
      if (idx >= 0 && !e.repeat && !appState.isPaused && appState.countdownSec <= 0) {
        actions.handleLiveLaneKeyDown?.(idx);
      }
      return;
    }

    if (appState.screen !== 'lobby' || isMobileTouchOnly()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target?.closest?.('input, textarea, select')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }

    const openModal = getOpenModalBackdrop();
    if (openModal) {
      if (!e.repeat && (pressedNorm === pauseKeyNorm || e.key === 'Escape')) {
        e.preventDefault();
        openModal.classList.add('hidden');
        els.btnToggleFilters?.setAttribute('aria-expanded', 'false');
      }
      return;
    }

    if (appState.utilityMenuOpen && (pressedNorm === pauseKeyNorm || e.key === 'Escape')) {
      e.preventDefault();
      actions.closeUtilityMenu?.();
      return;
    }

    if (e.repeat) return;
    if (pressedNorm === normalizeShortcutKey(sc.play)) {
      e.preventDefault();
      els.btnStartLive?.click();
    } else if (pressedNorm === normalizeShortcutKey(sc.preview)) {
      e.preventDefault();
      els.btnPreviewAudio?.click();
    } else if (pressedNorm === normalizeShortcutKey(sc.random)) {
      e.preventDefault();
      els.btnRandomSong?.click();
    } else if (pressedNorm === normalizeShortcutKey(sc.filter)) {
      e.preventDefault();
      actions.openFilterModal?.('filter');
    } else if (pressedNorm === normalizeShortcutKey(sc.options)) {
      e.preventDefault();
      els.btnOpenOptions?.click();
    } else if (pressedNorm === normalizeShortcutKey(sc.speedDown)) {
      e.preventDefault();
      appState.options.NoteSpeed = Math.max(1.0, Math.round((appState.options.NoteSpeed - 0.1) * 10) / 10);
      saveOptions(appState.options);
      actions.syncOptionsUI?.();
    } else if (pressedNorm === normalizeShortcutKey(sc.speedUp)) {
      e.preventDefault();
      appState.options.NoteSpeed = Math.min(25.0, Math.round((appState.options.NoteSpeed + 0.1) * 10) / 10);
      saveOptions(appState.options);
      actions.syncOptionsUI?.();
    }
  },
  true
);

window.addEventListener('keyup', (e) => {
  const liveOpts = appState.screen === 'play' ? getActiveLiveOptions() : appState.options;
  const laneKeys =
    Array.isArray(liveOpts.LaneKeys) && liveOpts.LaneKeys.length === CONFIG.lanes
      ? liveOpts.LaneKeys
      : LANE_KEYS;
  const idx = laneKeys.indexOf(e.key.toLowerCase());
  if (idx >= 0) {
    actions.handleLiveLaneKeyUp?.(idx);
  }
});

const handleViewportResize = () => {
  actions.invalidateRendererRect?.();
  updatePortraitHint();
  if (appState.screen === 'lobby') {
    requestAnimationFrame(() => {
      actions.measureVisibleSongListMarquees?.(true);
      actions.measureRowMarquee?.(document.querySelector('.terminal-meta-bar'));
    });
    actions.renderLobbyPreviewWidget?.();
  }
  if (appState.screen === 'play' && !actions.isPlayLoopRunning?.() && appState.compiledChart && appState.judgeEngine) {
    actions.renderLiveFrame?.(new Set());
  }
  if (appState.screen === 'result' && appState.lastResultTiming) {
    actions.drawResultTimingChart?.(
      els.resultTimingCanvas,
      appState.lastResultTiming.offsetsMs,
      appState.lastResultTiming.meanMs,
      appState.lastResultTiming.totalNotes
    );
  }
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
  requestAnimationFrame(actions.refreshAllFastScrollbars);
};
let viewportSyncTimer = null;
function scheduleViewportSync() {
  handleViewportResize();
  clearTimeout(viewportSyncTimer);
  viewportSyncTimer = setTimeout(handleViewportResize, 180);
}
window.addEventListener('resize', handleViewportResize);
window.addEventListener('focus', scheduleViewportSync);
window.addEventListener('load', scheduleViewportSync);
window.addEventListener('orientationchange', scheduleViewportSync);
window.screen?.orientation?.addEventListener?.('change', scheduleViewportSync);
window.matchMedia?.('(orientation: landscape)')?.addEventListener?.('change', scheduleViewportSync);
window.visualViewport?.addEventListener?.('resize', scheduleViewportSync);

export function applyLanguageUI() {
  const lang = normalizeLang(appState.options.Language);
  appState.options.Language = lang;
  applyI18nToDom(lang);
  actions.populateGradeSelectOptions?.();

  document.querySelectorAll('[data-lang]').forEach((btn) => {
    const active = btn.dataset.lang === lang;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  actions.setPreviewAudioBtnState?.(els.btnPreviewAudio?.classList.contains('playing'));
  actions.syncOptionsUI?.();
  actions.renderLobby?.();
  actions.renderCourseModal?.();
  actions.updateLaunchCardAsync?.();
  if (els.profileModal && !els.profileModal.classList.contains('hidden')) {
    actions.renderProfileModal?.();
  }
  if (els.bookmarkModal && !els.bookmarkModal.classList.contains('hidden')) {
    actions.renderBookmarkModal?.();
  }
  if (els.statsModal && !els.statsModal.classList.contains('hidden')) {
    actions.renderStatsModal?.();
  }
  if (
    els.chartInsightModal &&
    !els.chartInsightModal.classList.contains('hidden') &&
    appState.activeInsightTab === 'stats'
  ) {
    actions.renderLevelStatsTab?.();
  }

  if (appState.screen === 'result' && appState.lastResultSummary) {
    const sum = appState.lastResultSummary;
    const cleared = sum.cleared !== undefined ? Boolean(sum.cleared) : (!sum.failed && sum.life > 0);
    els.resClearStatus.textContent = cleared ? tr('result.stageClear') : tr('result.stageFailed');
    actions.renderResultNoteTable?.(sum);
    actions.renderResultRatingBox?.();
    if (appState.lastResultTiming) {
      actions.drawResultTimingChart?.(
        els.resultTimingCanvas,
        appState.lastResultTiming.offsetsMs,
        appState.lastResultTiming.meanMs,
        appState.lastResultTiming.totalNotes
      );
    }
  }
}

document.querySelectorAll('[data-lang]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const nextLang = normalizeLang(btn.dataset.lang);
    if (appState.options.Language === nextLang) return;
    appState.options.Language = nextLang;
    saveOptions(appState.options);
    try {
      localStorage.setItem(LANG_SELECTED_KEY, '1');
    } catch {
      // ignore
    }
    await loadLanguageDict(nextLang);
    applyLanguageUI();
  });
});

// --- 로비 소스 탭, 검색, 필터, 폴더, 난이도 원형 버튼, 팝오버/모달 이벤트 ---

els.btnDismissPortraitHint.addEventListener('click', () => {
  appState.portraitHintDismissed = true;
  els.portraitHint.classList.add('hidden');
});


actions.switchScreen = switchScreen;
actions.applyLanguageUI = applyLanguageUI;

actions.startLiveSession = async (mode = 'live') => {
  const mod = await ensureLiveRuntime();
  return mod.startLiveSession(mode);
};

initLobbyUI();
initModalsUI();
initCourseUI();

// 초기 부팅
actions.populateLevelSelectOptions();
actions.populateGradeSelectOptions();
initFastScrollbars();
actions.applyThemeOption?.();
applyLightweightMode();
applyLanguageUI();
if (normalizeLang(appState.options.Language) !== 'ko') {
  loadLanguageDict(appState.options.Language).then(() => applyLanguageUI());
}
updatePortraitHint();
requestAnimationFrame(updatePortraitHint);
setTimeout(updatePortraitHint, 250);
actions.updateLaunchCardAsync({ deferChartAnalysis: true });
actions.loadExternalCatalogs(false);

els.btnStartLive?.addEventListener(
  'pointerdown',
  () => {
    ensureLiveRuntime().catch(() => {});
  },
  { once: true, passive: true }
);

actions.checkFirstVisitModals?.();

// Service Worker (PWA 오프라인 지원) 등록
if (
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  typeof window !== 'undefined' &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || swReloading) return;
      if (appState.screen === 'lobby' && !appState.isStartingLive && !appState.isStageIntroActive) {
        swReloading = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
