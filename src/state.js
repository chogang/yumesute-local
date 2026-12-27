/**
 * 앱 전역 상태, DOM 레퍼런스, 옵션/세션 저장 및 공용 헬퍼
 */
import {
  CONFIG,
  DEFAULT_OPTIONS,
  DEFAULT_SHORTCUTS,
  DIFF_COLORS,
  LANE_KEYS,
  UI_SCALE_PRESETS,
} from './config.js';
import { SoundEngine } from './audio.js';
import { DEFAULT_LIST_FILTERS, LEVEL_BOUNDS } from './catalog.js';
import { computePlayerStats, loadProfile } from './profile.js';
import { loadBookmarks } from './bookmarks.js';
import { loadCustomCourses } from './courses.js';
import { t } from './i18n.js';
import { importWithChunkRecovery, LruCache } from './utils.js';
import { getAssetFromIdb, putAssetToIdb } from './storage-db.js';

export const actions = {};

export const STORAGE_KEY = 'yumesute_sirius_mobile_options_v1';
export const SESSION_STORAGE_KEY = 'yumesute_sirius_session_v1';
export const ONBOARDING_KEY = 'yumesute_onboarding_seen_v1';
export const LANG_SELECTED_KEY = 'yumesute_lang_selected_v1';

export const DIFF_META_BY_ID = {
  1: { name: 'NORMAL',  color: DIFF_COLORS[1] },
  2: { name: 'HARD',    color: DIFF_COLORS[2] },
  3: { name: 'EXTRA',   color: DIFF_COLORS[3] },
  4: { name: 'STELLA',  color: DIFF_COLORS[4] },
  5: { name: 'OLIVIER', color: DIFF_COLORS[5] },
};

export function tr(key, vars) {
  return t(appState?.options?.Language || 'ko', key, vars);
}

export function getProjectionModelLabel(model) {
  return model === 'sirius' ? tr('lobby.projSirius') : tr('lobby.proj3vp');
}

export function normalizeOptions(raw) {
  const parsed = raw && typeof raw === 'object' ? raw : {};
  const laneKeys =
    Array.isArray(parsed.LaneKeys) && parsed.LaneKeys.length === CONFIG.lanes
      ? parsed.LaneKeys.map((k, i) => (k ? String(k).toLowerCase() : LANE_KEYS[i]))
      : [...LANE_KEYS];
  return {
    ...DEFAULT_OPTIONS,
    ...parsed,
    UiWindowScale: UI_SCALE_PRESETS.window[parsed.UiWindowScale] ? parsed.UiWindowScale : 'md',
    UiTextScale: UI_SCALE_PRESETS.text[parsed.UiTextScale] ? parsed.UiTextScale : 'md',
    DebugStatsOverride: Boolean(parsed.DebugStatsOverride),
    DebugPlayerRate: Math.max(0, Math.min(1500, Number(parsed.DebugPlayerRate) || 0)),
    DebugSeishouPercent: Math.max(0, Math.min(100, Number(parsed.DebugSeishouPercent) || 0)),
    RenderResolution: (() => {
      const rawRes = parsed.RenderResolution ?? parsed.RenderScale;
      if (rawRes === 'auto' || rawRes === 'low' || rawRes === 'medium' || rawRes === 'high') return rawRes;
      if (Number(rawRes) === 1) return 'low';
      if (Number(rawRes) === 1.5) return 'medium';
      if (Number(rawRes) === 2) return 'high';
      return DEFAULT_OPTIONS.RenderResolution;
    })(),
    RenderScale: (() => {
      const rawRes = parsed.RenderScale ?? parsed.RenderResolution;
      if (rawRes === 'auto' || rawRes === 'low' || rawRes === 'medium' || rawRes === 'high') return rawRes;
      if (Number(rawRes) === 1) return 'low';
      if (Number(rawRes) === 1.5) return 'medium';
      if (Number(rawRes) === 2) return 'high';
      return DEFAULT_OPTIONS.RenderScale;
    })(),
    HighFpsMode: Boolean(parsed.HighFpsMode),
    LaneKeys: laneKeys,
    Shortcuts: {
      ...DEFAULT_SHORTCUTS,
      ...(parsed.Shortcuts || {}),
    },
    VisibleJudgments: {
      ...DEFAULT_OPTIONS.VisibleJudgments,
      ...(parsed.VisibleJudgments || {}),
    },
    SfxEnabled: {
      ...DEFAULT_OPTIONS.SfxEnabled,
      ...(parsed.SfxEnabled || {}),
    },
  };
}

export function loadOptions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return normalizeOptions(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeOptions(null);
  }
}

export function saveOptions(opts) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(opts));
  } catch {
    // ignore
  }
}

// --- 앱 전역 상태 ---
export const sound = new SoundEngine();
export let pointerTracker = null;
export const stageCanvas = document.getElementById('stageCanvas');
export let renderer = null;

export function setLiveRuntimeInstances(nextPointerTracker, nextRenderer) {
  pointerTracker = nextPointerTracker;
  renderer = nextRenderer;
}

// 텍스트/이미지 에셋 LRU 캐시 (모바일 OOM 방지)
export const textCache = new LruCache(40);
export const imageCache = new LruCache(24);

export async function fetchTextCached(url, kind = 'chart') {
  if (!url) return '';
  if (textCache.has(url)) return textCache.get(url);
  const idbKey = `${kind}:${url}`;
  try {
    const cached = await getAssetFromIdb(idbKey);
    if (typeof cached?.data === 'string') {
      textCache.set(url, cached.data);
      return cached.data;
    }
  } catch {
    // fallback to network
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`파일 불러오기 실패 (${res.status}): ${url}`);
  const txt = await res.text();
  textCache.set(url, txt);
  putAssetToIdb({
    key: idbKey,
    kind,
    data: txt,
    byteLength: txt.length * 2,
  }).catch(() => {});
  return txt;
}

export function loadImageCached(url, fallbackUrl = null) {
  if (!url) return null;
  if (imageCache.has(url)) return imageCache.get(url);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  if (fallbackUrl && fallbackUrl !== url) {
    img.onerror = () => {
      img.onerror = null;
      img.src = fallbackUrl;
    };
  }
  img.src = url;
  imageCache.set(url, img);
  return img;
}

export function normalizeLobbyFilters(raw) {
  const f = raw && typeof raw === 'object' ? raw : {};
  const minLv = Math.max(
    LEVEL_BOUNDS.min,
    Math.min(LEVEL_BOUNDS.max, Math.round(Number(f.minLevel) || LEVEL_BOUNDS.min))
  );
  const maxLv = Math.max(
    minLv,
    Math.min(LEVEL_BOUNDS.max, Math.round(Number(f.maxLevel) || LEVEL_BOUNDS.max))
  );
  const folderBy = ['level', 'troupe', 'coverType', 'bookmark'].includes(f.folderBy)
    ? f.folderBy
    : DEFAULT_LIST_FILTERS.folderBy;
  return {
    ...DEFAULT_LIST_FILTERS,
    query: typeof f.query === 'string' ? f.query : '',
    difficulty: ['all', '1', '2', '3', '4', '5'].includes(String(f.difficulty))
      ? String(f.difficulty)
      : 'all',
    coverType: ['all', 'Original', 'Cover'].includes(f.coverType) ? f.coverType : 'all',
    lengthFilter: ['all', 'short', 'long'].includes(f.lengthFilter) ? f.lengthFilter : 'all',
    troupe: typeof f.troupe === 'string' && f.troupe ? f.troupe : 'all',
    minLevel: minLv,
    maxLevel: maxLv,
    playStatusSet: Array.isArray(f.playStatusSet) ? f.playStatusSet.map(String) : [],
    minGrade: typeof f.minGrade === 'string' && f.minGrade ? f.minGrade : 'all',
    maxGrade: typeof f.maxGrade === 'string' && f.maxGrade ? f.maxGrade : 'all',
    lampSet: Array.isArray(f.lampSet) ? f.lampSet.map(String) : [],
    patternTagSet: Array.isArray(f.patternTagSet) ? f.patternTagSet.map(String) : [],
    sortBy: typeof f.sortBy === 'string' && f.sortBy ? f.sortBy : 'id',
    sortOrder: f.sortOrder === 'desc' ? 'desc' : 'asc',
    viewMode: f.viewMode === 'folder' ? 'folder' : 'list',
    folderBy,
  };
}

export function loadLobbySession() {
  const defaults = {
    sourceTab: 'sirius',
    activeDifficultyId: 3,
    selectedSongId: null,
    selectedDiffId: null,
    filters: normalizeLobbyFilters(null),
  };
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    const diffNum = Number(parsed.activeDifficultyId);
    const activeDifficultyId =
      Number.isInteger(diffNum) && diffNum >= 1 && diffNum <= 5 ? diffNum : 3;
    const selDiffNum = Number(parsed.selectedDiffId);
    return {
      sourceTab: parsed.sourceTab === 'yaneura' ? 'yaneura' : 'sirius',
      activeDifficultyId,
      selectedSongId: typeof parsed.selectedSongId === 'string' && parsed.selectedSongId ? parsed.selectedSongId : null,
      selectedDiffId: Number.isFinite(selDiffNum) ? selDiffNum : null,
      filters: normalizeLobbyFilters(parsed.filters),
    };
  } catch {
    return defaults;
  }
}

let lastSavedSessionJson = '';
export function saveLobbySession() {
  if (!appState.sessionRestored) return;
  try {
    const payload = JSON.stringify({
      sourceTab: appState.sourceTab === 'yaneura' ? 'yaneura' : 'sirius',
      activeDifficultyId: appState.activeDifficultyId,
      selectedSongId: appState.selectedSong?.id || null,
      selectedDiffId: appState.selectedDiff?.id ?? null,
      filters: appState.filters,
    });
    if (payload === lastSavedSessionJson) return;
    lastSavedSessionJson = payload;
    localStorage.setItem(SESSION_STORAGE_KEY, payload);
  } catch {
    // ignore storage errors
  }
}

const initialSession = loadLobbySession();

export const appState = {
  screen: 'lobby', // 'lobby' | 'play' | 'result'
  lobbyMode: 'song', // 'song' | 'course'
  mode: 'live',    // 'live' | 'lab'
  sourceTab: initialSession.sourceTab, // 'sirius' | 'yaneura'
  activeDifficultyId: initialSession.activeDifficultyId, // 현재 악곡 선택 화면 기준 난이도 (1..5)
  filters: initialSession.filters,
  pendingRestoreSession: {
    songId: initialSession.selectedSongId,
    diffId: initialSession.selectedDiffId,
  },
  sessionRestored: false,
  filterPanelOpen: false,
  searchOpen: false,
  utilityMenuOpen: false,
  openFolders: new Set(),
  folderInitialized: false,
  pendingScrollToSelected: false,
  pendingScrollBehavior: 'instant',
  siriusPageLimit: 400,
  siriusLoading: false,
  siriusError: '',

  options: loadOptions(),
  profile: loadProfile(),
  bookmarks: loadBookmarks(),
  officialCourses: [],
  courseTrophies: {},
  customCourses: loadCustomCourses(),
  coursesLoaded: false,
  activeCourse: null,
  lastCourseResult: null,
  siriusSongs: [],
  yaneuraSongs: [],
  localSongs: [],
  builtinSongs: [],
  labSnapshotNotes: null,

  selectedSong: null,
  selectedDiff: null,
  lastCompiledInsight: null, // { song, diff, bins, maxNps, splitRatios, hiSpeedRatios }
  lastRateCurveData: null,   // { level, currentAcc, cleared, cutline, guide }
  activeInsightTab: 'chart',
  confirmModalEscape: null,
  lastResultTiming: null,    // { offsetsMs, meanMs }
  lastResultSummary: null,
  lastResultMeta: null,      // { song, diff, before, after, resInfo, prevSeishouEarned }
  liveSongId: null,
  liveDiffId: null,
  quickOffsetTarget: null,   // { songId, diffId, scope }
  previewToken: 0,
  previewUserMuted: false,
  wasPreviewPlayingBeforeHidden: false,
  currentPreviewUrl: null,
  pendingAutoPreviewUrl: null,
  isStartingLive: false,
  secretClickCount: 0,
  secretClickTimer: null,
  activeProfileTab: 'rating',
  lastProfileStats: null,

  // 라이브 런타임
  compiledChart: null,
  judgeEngine: null,
  activeBackgroundImage: null,
  liveSessionOptions: null,
  pauseOptionsSnapshot: null,
  optionsOpenSnapshot: null,
  optionsOpenedDuringLive: false,
  livePlaybackSpeed: 1.0,
  isPaused: false,
  isFinishingLive: false,
  isStageIntroActive: false,
  isReturningToLobby: false,
  countdownSec: 0,
  songTime: 0,
  prevSongTime: 0,
  nowSec: 0,
  pillars: [],
  hitEffects: [],
  judgmentBanner: null,
  comboPopAge: 1,
  comboFireAge: 1,
  comboFireValue: 0,
  lastComboMilestone: 0,
  labSnapshotMode: true,
  portraitHintDismissed: false,
  statsScope: 'official',
  recordingBinding: null,
  isTouchDevice:
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || navigator.maxTouchPoints > 0),
};

// --- DOM 참조 ---
export const views = {
  lobby: document.getElementById('lobbyView'),
  play: document.getElementById('playView'),
  result: document.getElementById('resultView'),
};

export const els = {
  brandSecretTrigger: document.getElementById('brandSecretTrigger'),
  lobbyAmbientJacket: document.getElementById('lobbyAmbientJacket'),
  songList: document.getElementById('songList'),
  siriusCountBadge: document.getElementById('siriusCountBadge'),
  yaneuraCountBadge: document.getElementById('yaneuraCountBadge'),
  songSearchInput: document.getElementById('songSearchInput'),
  btnClearSearch: document.getElementById('btnClearSearch'),
  btnToggleFilters: document.getElementById('btnToggleFilters'),
  btnToggleCourseFilters: document.getElementById('btnToggleCourseFilters'),
  courseFilterActiveCount: document.getElementById('courseFilterActiveCount'),
  filterActiveCount: document.getElementById('filterActiveCount'),
  btnOpenSortFilter: document.getElementById('btnOpenSortFilter'),
  sortSummaryBadge: document.getElementById('sortSummaryBadge'),
  btnOpenUtilityMenu: document.getElementById('btnOpenUtilityMenu'),
  utilityMenuPopover: document.getElementById('utilityMenuPopover'),
  soundToggleState: document.getElementById('soundToggleState'),
  btnRandomSong: document.getElementById('btnRandomSong'),
  btnOpenBookmarks: document.getElementById('btnOpenBookmarks'),
  btnOpenCourseModal: document.getElementById('btnOpenCourseModal'),
  btnBackToSongs: document.getElementById('btnBackToSongs'),
  btnNewCustomCourseBar: document.getElementById('btnNewCustomCourseBar'),
  btnImportCourseBar: document.getElementById('btnImportCourseBar'),
  btnOpenQuickSettings: document.getElementById('btnOpenQuickSettings'),
  lobbyScreenHeading: document.getElementById('lobbyScreenHeading'),
  songCategorySwitch: document.getElementById('songCategorySwitch'),
  courseCategorySwitch: document.getElementById('courseCategorySwitch'),
  courseBottomControls: document.getElementById('courseBottomControls'),
  courseContextBar: document.getElementById('courseContextBar'),
  courseList: document.getElementById('courseList'),
  courseDetailPane: document.getElementById('courseDetailPane'),
  btnRefreshCatalog: document.getElementById('btnRefreshCatalog'),
  lobbyContextBar: document.getElementById('lobbyContextBar'),
  activeFilterStrip: document.getElementById('activeFilterStrip'),
  activeFilterSummary: document.getElementById('activeFilterSummary'),
  btnQuickResetFilters: document.getElementById('btnQuickResetFilters'),
  filterModal: document.getElementById('filterModal'),
  btnCloseFilterModal: document.getElementById('btnCloseFilterModal'),
  btnApplyFilterModal: document.getElementById('btnApplyFilterModal'),
  filterMinLevel: document.getElementById('filterMinLevel'),
  filterMaxLevel: document.getElementById('filterMaxLevel'),
  levelRangeBadge: document.getElementById('levelRangeBadge'),
  filterMinGrade: document.getElementById('filterMinGrade'),
  filterMaxGrade: document.getElementById('filterMaxGrade'),
  gradeRangeBadge: document.getElementById('gradeRangeBadge'),
  filterCoverType: document.getElementById('filterCoverType'),
  filterSortBy: document.getElementById('filterSortBy'),
  btnSortOrder: document.getElementById('btnSortOrder'),
  filterPatternScanStatus: document.getElementById('filterPatternScanStatus'),
  filterSummaryText: document.getElementById('filterSummaryText'),
  btnResetFilters: document.getElementById('btnResetFilters'),
  folderBar: document.getElementById('folderBar'),
  btnToggleAllFolders: document.getElementById('btnToggleAllFolders'),

  launchCoverImg: document.getElementById('launchCoverImg'),
  launchCoverTypeTag: document.getElementById('launchCoverTypeTag'),
  launchTroupeTag: document.getElementById('launchTroupeTag'),
  launchDurationTag: document.getElementById('launchDurationTag'),
  launchDiffBadge: document.getElementById('launchDiffBadge'),
  diffSelectorRow: document.getElementById('diffSelectorRow'),
  lobbyPreviewWidget: document.getElementById('lobbyPreviewWidget'),
  btnBookmarkCurrent: document.getElementById('btnBookmarkCurrent'),
  btnOpenChartInfo: document.getElementById('btnOpenChartInfo'),
  launchSongTitle: document.getElementById('launchSongTitle'),
  launchSongArtist: document.getElementById('launchSongArtist'),
  launchNoteCount: document.getElementById('launchNoteCount'),
  launchOffsetVal: document.getElementById('launchOffsetVal'),
  launchModelLabel: document.getElementById('launchModelLabel'),
  launchBestRecord: document.getElementById('launchBestRecord'),
  launchStatusMsg: document.getElementById('launchStatusMsg'),
  lobbyOffsetBadge: document.getElementById('lobbyOffsetBadge'),
  launchCustomOffsetBadge: document.getElementById('launchCustomOffsetBadge'),
  quickSettingsModal: document.getElementById('quickSettingsModal'),
  btnCloseQuickSettings: document.getElementById('btnCloseQuickSettings'),
  btnDoneQuickSettings: document.getElementById('btnDoneQuickSettings'),
  btnOpenOptionsFromQuick: document.getElementById('btnOpenOptionsFromQuick'),
  quickDisplayTimeVal: document.getElementById('quickDisplayTimeVal'),
  quickNoteSpeed: document.getElementById('quickNoteSpeed'),
  quickNoteSpeedVal: document.getElementById('quickNoteSpeedVal'),
  btnQuickSpeedDec: document.getElementById('btnQuickSpeedDec'),
  btnQuickSpeedInc: document.getElementById('btnQuickSpeedInc'),
  quickChartOffsetBlock: document.getElementById('quickChartOffsetBlock'),
  quickChartOffset: document.getElementById('quickChartOffset'),
  quickChartOffsetVal: document.getElementById('quickChartOffsetVal'),
  quickChartOffsetStatus: document.getElementById('quickChartOffsetStatus'),
  btnQuickChartOffsetSave: document.getElementById('btnQuickChartOffsetSave'),
  btnQuickChartOffsetDec: document.getElementById('btnQuickChartOffsetDec'),
  btnQuickChartOffsetInc: document.getElementById('btnQuickChartOffsetInc'),
  btnQuickOffsetScopeSong: document.getElementById('btnQuickOffsetScopeSong'),
  btnQuickOffsetScopeChart: document.getElementById('btnQuickOffsetScopeChart'),
  quickScopeSongVal: document.getElementById('quickScopeSongVal'),
  quickScopeChartVal: document.getElementById('quickScopeChartVal'),
  quickEffectiveOffsetSummary: document.getElementById('quickEffectiveOffsetSummary'),
  quickHidden: document.getElementById('quickHidden'),
  quickHiddenVal: document.getElementById('quickHiddenVal'),
  btnQuickHiddenDec: document.getElementById('btnQuickHiddenDec'),
  btnQuickHiddenInc: document.getElementById('btnQuickHiddenInc'),
  btnQuickMirror: document.getElementById('btnQuickMirror'),
  btnQuickSplitRandom: document.getElementById('btnQuickSplitRandom'),
  btnQuickModel: document.getElementById('btnQuickModel'),
  btnStartLive: document.getElementById('btnStartLive'),
  btnStartLiveText: document.getElementById('btnStartLiveText'),
  chartInsightModal: document.getElementById('chartInsightModal'),
  btnCloseChartInsight: document.getElementById('btnCloseChartInsight'),
  btnDoneChartInsight: document.getElementById('btnDoneChartInsight'),
  insightSongSub: document.getElementById('insightSongSub'),
  btnInsightRatingTab: document.getElementById('btnInsightRatingTab'),
  btnInsightStatsTab: document.getElementById('btnInsightStatsTab'),
  insightStatDur: document.getElementById('insightStatDur'),
  insightStatNotes: document.getElementById('insightStatNotes'),
  insightStatAvgNps: document.getElementById('insightStatAvgNps'),
  insightStatPeakNps: document.getElementById('insightStatPeakNps'),
  insightPatternTags: document.getElementById('insightPatternTags'),
  insightLevelStatsPanel: document.getElementById('insightLevelStatsPanel'),
  insightLevelStatsTitle: document.getElementById('insightLevelStatsTitle'),
  insightLevelStatsCount: document.getElementById('insightLevelStatsCount'),
  insightLevelStatsProgress: document.getElementById('insightLevelStatsProgress'),
  insightLevelStatsFill: document.getElementById('insightLevelStatsFill'),
  insightLevelStatsStatus: document.getElementById('insightLevelStatsStatus'),
  insightLevelStatsBody: document.getElementById('insightLevelStatsBody'),
  rateCurveSection: document.getElementById('rateCurveSection'),
  rateCurveCanvas: document.getElementById('rateCurveCanvas'),
  rateCurveRangeBar: document.getElementById('rateCurveRangeBar'),
  btnPreviewAudio: document.getElementById('btnPreviewAudio'),
  btnPreviewAudioText: document.getElementById('btnPreviewAudioText'),
  densityCanvas: document.getElementById('densityCanvas'),
  insightNoteChips: document.getElementById('insightNoteChips'),
  insightTargetTitle: document.getElementById('insightTargetTitle'),
  insightCutlineTag: document.getElementById('insightCutlineTag'),
  insightTargetGrid: document.getElementById('insightTargetGrid'),
  btnOpenProfile: document.getElementById('btnOpenProfile'),
  headerRateChip: document.getElementById('headerRateChip'),
  headerStarIcon: document.getElementById('headerStarIcon'),
  headerStarGrad: document.getElementById('headerStarGrad'),
  headerStarChip: document.getElementById('headerStarChip'),
  btnSoundToggle: document.getElementById('btnSoundToggle'),
  btnOpenOptions: document.getElementById('btnOpenOptions'),
  btnOpenImport: document.getElementById('btnOpenImport'),

  // HUD (진행바·점수·상단정확도 제거 -> 정확도/콤보는 캔버스 우측 중상단 렌더링)
  hudDiffBadge: document.getElementById('hudDiffBadge'),
  hudSongTitle: document.getElementById('hudSongTitle'),
  hudCourseBadge: document.getElementById('hudCourseBadge'),
  hudHiSpeedBadge: document.getElementById('hudHiSpeedBadge'),
  hudLifeFill: document.getElementById('hudLifeFill'),
  hudLifeText: document.getElementById('hudLifeText'),
  btnPauseLive: document.getElementById('btnPauseLive'),
  portraitHint: document.getElementById('portraitHint'),
  btnDismissPortraitHint: document.getElementById('btnDismissPortraitHint'),

  // Pause & Countdown
  countdownOverlay: document.getElementById('countdownOverlay'),
  countdownNum: document.getElementById('countdownNum'),
  pauseOverlay: document.getElementById('pauseOverlay'),
  pauseSongInfo: document.getElementById('pauseSongInfo'),
  liveFinishOverlay: document.getElementById('liveFinishOverlay'),
  btnResume: document.getElementById('btnResume'),
  btnRestart: document.getElementById('btnRestart'),
  btnPauseOptions: document.getElementById('btnPauseOptions'),
  btnExitToLobby: document.getElementById('btnExitToLobby'),
  appConfirmModal: document.getElementById('appConfirmModal'),
  appConfirmTitle: document.getElementById('appConfirmTitle'),
  appConfirmDesc: document.getElementById('appConfirmDesc'),
  appConfirmActions: document.getElementById('appConfirmActions'),

  // Lab toolbar
  labToolbar: document.getElementById('labToolbar'),
  labBtnSnapshot: document.getElementById('labBtnSnapshot'),
  labBtnGuides: document.getElementById('labBtnGuides'),
  labBtnCompare: document.getElementById('labBtnCompare'),
  labBtnLift: document.getElementById('labBtnLift'),
  labBtnPivot: document.getElementById('labBtnPivot'),
  labBtnZoom: document.getElementById('labBtnZoom'),
  labBtnThickness: document.getElementById('labBtnThickness'),
  labBtnExit: document.getElementById('labBtnExit'),

  // Result
  resCoverImg: document.getElementById('resCoverImg'),
  resDiffBadge: document.getElementById('resDiffBadge'),
  resCourseTrackBadge: document.getElementById('resCourseTrackBadge'),
  resCoursePassStamp: document.getElementById('resCoursePassStamp'),
  resCourseGaugeBox: document.getElementById('resCourseGaugeBox'),
  resAccLabel: document.getElementById('resAccLabel'),
  resSongTitle: document.getElementById('resSongTitle'),
  resClearStatus: document.getElementById('resClearStatus'),
  resRank: document.getElementById('resRank'),
  resAccuracy: document.getElementById('resAccuracy'),
  resAccDelta: document.getElementById('resAccDelta'),
  resPerfBadge: document.getElementById('resPerfBadge'),
  resMaxCombo: document.getElementById('resMaxCombo'),
  resTotalNotes: document.getElementById('resTotalNotes'),
  resLife: document.getElementById('resLife'),
  cntPP: document.getElementById('cntPP'),
  cntP: document.getElementById('cntP'),
  cntGr: document.getElementById('cntGr'),
  cntGo: document.getElementById('cntGo'),
  cntB: document.getElementById('cntB'),
  cntM: document.getElementById('cntM'),
  cntFast: document.getElementById('cntFast'),
  cntSlow: document.getElementById('cntSlow'),
  resTimingMean: document.getElementById('resTimingMean'),
  resOffsetSuggestBar: document.getElementById('resOffsetSuggestBar'),
  btnApplySongOffset: document.getElementById('btnApplySongOffset'),
  btnApplyGlobalOffset: document.getElementById('btnApplyGlobalOffset'),
  resOffsetSuggestStatus: document.getElementById('resOffsetSuggestStatus'),
  resultTimingCanvas: document.getElementById('resultTimingCanvas'),
  resFsTableHead: document.getElementById('resFsTableHead'),
  resFsTableBody: document.getElementById('resFsTableBody'),
  resRatingBox: document.getElementById('resRatingBox'),
  resultSingleView: document.getElementById('resultSingleView'),
  courseResultPanel: document.getElementById('courseResultPanel'),
  courseTrackDetailsModal: document.getElementById('courseTrackDetailsModal'),
  courseTrackDetailsBody: document.getElementById('courseTrackDetailsBody'),
  btnResultOptions: document.getElementById('btnResultOptions'),
  btnResultCourseTrackDetails: document.getElementById('btnResultCourseTrackDetails'),
  btnResultReplay: document.getElementById('btnResultReplay'),
  btnResultLobby: document.getElementById('btnResultLobby'),

  // Profile / Rating & Seishou modal
  profileModal: document.getElementById('profileModal'),
  btnCloseProfile: document.getElementById('btnCloseProfile'),
  btnDoneProfile: document.getElementById('btnDoneProfile'),
  profileScrollBody: document.getElementById('profileScrollBody'),
  profileHero: document.getElementById('profileHero'),
  profileCompactBar: document.getElementById('profileCompactBar'),
  profCompactRateChip: document.getElementById('profCompactRateChip'),
  profCompactRateVal: document.getElementById('profCompactRateVal'),
  profCompactStarChip: document.getElementById('profCompactStarChip'),
  profCompactStarVal: document.getElementById('profCompactStarVal'),
  profRateCard: document.getElementById('profRateCard'),
  profRateVal: document.getElementById('profRateVal'),
  profRateSub: document.getElementById('profRateSub'),
  profRateProgressTrack: document.getElementById('profRateProgressTrack'),
  profRateProgressFill: document.getElementById('profRateProgressFill'),
  profStarCard: document.getElementById('profStarCard'),
  profStarVal: document.getElementById('profStarVal'),
  profStarSub: document.getElementById('profStarSub'),
  profStarProgressTrack: document.getElementById('profStarProgressTrack'),
  profStarProgressFill: document.getElementById('profStarProgressFill'),
  profPlayedCount: document.getElementById('profPlayedCount'),
  profFcCount: document.getElementById('profFcCount'),
  profApCount: document.getElementById('profApCount'),
  profApPlusCount: document.getElementById('profApPlusCount'),
  profRatingList: document.getElementById('profRatingList'),
  profSeishouList: document.getElementById('profSeishouList'),
  profDanList: document.getElementById('profDanList'),
  profCourseEmblem: document.getElementById('profCourseEmblem'),
  profDanCountBadge: document.getElementById('profDanCountBadge'),
  courseModal: document.getElementById('courseModal'),
  btnExportProfile: document.getElementById('btnExportProfile'),
  inpImportProfileMerge: document.getElementById('inpImportProfileMerge'),
  inpImportProfileReplace: document.getElementById('inpImportProfileReplace'),
  profileBackupStatus: document.getElementById('profileBackupStatus'),
  btnResetProfile: document.getElementById('btnResetProfile'),

  // Options modal
  optionsModal: document.getElementById('optionsModal'),
  btnCloseOptions: document.getElementById('btnCloseOptions'),
  btnSaveOptions: document.getElementById('btnSaveOptions'),
  btnResetOptions: document.getElementById('btnResetOptions'),
  valDisplayTimeMs: document.getElementById('valDisplayTimeMs'),
  optNoteSpeed: document.getElementById('optNoteSpeed'),
  valNoteSpeed: document.getElementById('valNoteSpeed'),
  btnOptSpeedDec: document.getElementById('btnOptSpeedDec'),
  btnOptSpeedInc: document.getElementById('btnOptSpeedInc'),
  optSpeed: document.getElementById('optSpeed'),
  valSpeed: document.getElementById('valSpeed'),
  optHidden: document.getElementById('optHidden'),
  valHidden: document.getElementById('valHidden'),
  btnOptHiddenDec: document.getElementById('btnOptHiddenDec'),
  btnOptHiddenInc: document.getElementById('btnOptHiddenInc'),
  optJudgeType: document.getElementById('optJudgeType'),
  optFastSlowMode: document.getElementById('optFastSlowMode'),
  optFastSlowPosY: document.getElementById('optFastSlowPosY'),
  valFastSlowPosY: document.getElementById('valFastSlowPosY'),
  optFastSlowScale: document.getElementById('optFastSlowScale'),
  valFastSlowScale: document.getElementById('valFastSlowScale'),
  optJudgePosY: document.getElementById('optJudgePosY'),
  valJudgePosY: document.getElementById('valJudgePosY'),
  optJudgeScale: document.getElementById('optJudgeScale'),
  valJudgeScale: document.getElementById('valJudgeScale'),
  btnToggleAllVisJudge: document.getElementById('btnToggleAllVisJudge'),
  optShowCombo: document.getElementById('optShowCombo'),
  optAccuracyMode: document.getElementById('optAccuracyMode'),
  optAccuracy: document.getElementById('optAccuracy'),
  optJudgeIndicator: document.getElementById('optJudgeIndicator'),
  optMirror: document.getElementById('optMirror'),
  optSplitRandom: document.getElementById('optSplitRandom'),
  optAutoSFX: document.getElementById('optAutoSFX'),
  optAutoOutputLatency: document.getElementById('optAutoOutputLatency'),
  valDetectedLatency: document.getElementById('valDetectedLatency'),
  valSavedChartOffsetsCount: document.getElementById('valSavedChartOffsetsCount'),
  btnClearAllChartOffsets: document.getElementById('btnClearAllChartOffsets'),
  valIdbCacheUsage: document.getElementById('valIdbCacheUsage'),
  btnClearIdbCache: document.getElementById('btnClearIdbCache'),
  idbCacheStatus: document.getElementById('idbCacheStatus'),
  optLifeRecovery: document.getElementById('optLifeRecovery'),
  optLifeRecoveryMultiplier: document.getElementById('optLifeRecoveryMultiplier'),
  valLifeRecoveryMultiplier: document.getElementById('valLifeRecoveryMultiplier'),
  optLifeRecoveryMultRow: document.getElementById('optLifeRecoveryMultRow'),
  optAutoPlay: document.getElementById('optAutoPlay'),
  optMasterVolume: document.getElementById('optMasterVolume'),
  valMasterVolume: document.getElementById('valMasterVolume'),
  optBgmVolume: document.getElementById('optBgmVolume'),
  valBgmVolume: document.getElementById('valBgmVolume'),
  optSfxVolume: document.getElementById('optSfxVolume'),
  valSfxVolume: document.getElementById('valSfxVolume'),
  optAudioOffset: document.getElementById('optAudioOffset'),
  valAudioOffset: document.getElementById('valAudioOffset'),
  optVideoOffset: document.getElementById('optVideoOffset'),
  valVideoOffset: document.getElementById('valVideoOffset'),
  optJudgeOffset: document.getElementById('optJudgeOffset'),
  valJudgeOffset: document.getElementById('valJudgeOffset'),
  optKeyBeamLength: document.getElementById('optKeyBeamLength'),
  valKeyBeamLength: document.getElementById('valKeyBeamLength'),
  optKeyBeamOpacity: document.getElementById('optKeyBeamOpacity'),
  valKeyBeamOpacity: document.getElementById('valKeyBeamOpacity'),
  optSplitLine: document.getElementById('optSplitLine'),
  valSplitLine: document.getElementById('valSplitLine'),
  optExtraWidth: document.getElementById('optExtraWidth'),
  valExtraWidth: document.getElementById('valExtraWidth'),
  optStageOpacity: document.getElementById('optStageOpacity'),
  valStageOpacity: document.getElementById('valStageOpacity'),
  optSyncLine: document.getElementById('optSyncLine'),
  optLockAspectRatio: document.getElementById('optLockAspectRatio'),
  optResolution: document.getElementById('optResolution'),
  optHighFpsMode: document.getElementById('optHighFpsMode'),
  optLightweight: document.getElementById('optLightweight'),
  optProjectionModel: document.getElementById('optProjectionModel'),
  optNoteThickness: document.getElementById('optNoteThickness'),
  valNoteThickness: document.getElementById('valNoteThickness'),

  // Secret 3-VP modal
  vp3Modal: document.getElementById('vp3Modal'),
  btnCloseVp3: document.getElementById('btnCloseVp3'),
  btnDoneVp3: document.getElementById('btnDoneVp3'),
  btnOpenLabFromVp3: document.getElementById('btnOpenLabFromVp3'),
  vp3BuiltinList: document.getElementById('vp3BuiltinList'),
  optEnableLift: document.getElementById('optEnableLift'),
  optShowGuides: document.getElementById('optShowGuides'),
  optCompareTrajectory: document.getElementById('optCompareTrajectory'),
  optShowPivot: document.getElementById('optShowPivot'),
  optZoomOut: document.getElementById('optZoomOut'),
  optDebugStatsOverride: document.getElementById('optDebugStatsOverride'),
  vp3StatsPreview: document.getElementById('vp3StatsPreview'),
  vp3PreviewRateChip: document.getElementById('vp3PreviewRateChip'),
  vp3PreviewStarIcon: document.getElementById('vp3PreviewStarIcon'),
  vp3PreviewStarGrad: document.getElementById('vp3PreviewStarGrad'),
  vp3PreviewStarChip: document.getElementById('vp3PreviewStarChip'),
  vp3DebugFields: document.getElementById('vp3DebugFields'),
  optDebugPlayerRateRange: document.getElementById('optDebugPlayerRateRange'),
  optDebugPlayerRate: document.getElementById('optDebugPlayerRate'),
  optDebugSeishouRange: document.getElementById('optDebugSeishouRange'),
  optDebugSeishouPercent: document.getElementById('optDebugSeishouPercent'),
  btnResetDebugStats: document.getElementById('btnResetDebugStats'),

  // Onboarding & First-visit Language modals
  langSelectModal: document.getElementById('langSelectModal'),
  onboardingModal: document.getElementById('onboardingModal'),
  chkOnboardingDismiss: document.getElementById('chkOnboardingDismiss'),
  btnCloseOnboarding: document.getElementById('btnCloseOnboarding'),
  btnCloseOnboardingX: document.getElementById('btnCloseOnboardingX'),

  // Bookmark modal
  bookmarkModal: document.getElementById('bookmarkModal'),
  btnCloseBookmark: document.getElementById('btnCloseBookmark'),
  btnDoneBookmark: document.getElementById('btnDoneBookmark'),
  bmCurrentSongLabel: document.getElementById('bmCurrentSongLabel'),
  bmCurrentToggleList: document.getElementById('bmCurrentToggleList'),
  inpNewBookmarkName: document.getElementById('inpNewBookmarkName'),
  btnAddBookmarkFolder: document.getElementById('btnAddBookmarkFolder'),
  bmFolderManageList: document.getElementById('bmFolderManageList'),
  btnExportAllBookmarks: document.getElementById('btnExportAllBookmarks'),
  inpImportBookmarkFile: document.getElementById('inpImportBookmarkFile'),
  inpImportBookmarkText: document.getElementById('inpImportBookmarkText'),
  btnImportBookmarkCode: document.getElementById('btnImportBookmarkCode'),
  bmShareDetails: document.getElementById('bmShareDetails'),
  bmShareStatus: document.getElementById('bmShareStatus'),

  // Import modal
  importModal: document.getElementById('importModal'),
  btnCloseImport: document.getElementById('btnCloseImport'),
  btnCancelImport: document.getElementById('btnCancelImport'),
  btnApplyImport: document.getElementById('btnApplyImport'),
  impFolderInput: document.getElementById('impFolderInput'),
  impMultiFileInput: document.getElementById('impMultiFileInput'),
  impTitle: document.getElementById('impTitle'),
  impConfigFile: document.getElementById('impConfigFile'),
  impConfigFileName: document.getElementById('impConfigFileName'),
  impChartFile: document.getElementById('impChartFile'),
  impChartFileName: document.getElementById('impChartFileName'),
  impAudioFile: document.getElementById('impAudioFile'),
  impAudioFileName: document.getElementById('impAudioFileName'),
  impInfoKey: document.getElementById('impInfoKey'),
  impChartKey: document.getElementById('impChartKey'),
  impConfigText: document.getElementById('impConfigText'),
  impChartText: document.getElementById('impChartText'),
  impStatus: document.getElementById('impStatus'),

  // General tab, Stats modal & Mobile portrait blocker
  optPlayerNickname: document.getElementById('optPlayerNickname'),
  btnOpenAllStats: document.getElementById('btnOpenAllStats'),
  laneKeyGrid: document.getElementById('laneKeyGrid'),
  btnResetLaneKeys: document.getElementById('btnResetLaneKeys'),
  shortcutKeyList: document.getElementById('shortcutKeyList'),
  btnResetShortcuts: document.getElementById('btnResetShortcuts'),
  btnReopenOnboarding: document.getElementById('btnReopenOnboarding'),
  statsModal: document.getElementById('statsModal'),
  btnCloseStats: document.getElementById('btnCloseStats'),
  btnDoneStats: document.getElementById('btnDoneStats'),
  statsSummaryBar: document.getElementById('statsSummaryBar'),
  statsRankHead: document.getElementById('statsRankHead'),
  statsRankBody: document.getElementById('statsRankBody'),
  statsLampHead: document.getElementById('statsLampHead'),
  statsLampBody: document.getElementById('statsLampBody'),
  portraitBlocker: document.getElementById('portraitBlocker'),
  stageStartTransition: document.getElementById('stageStartTransition'),
  menuReturnTransition: document.getElementById('menuReturnTransition'),
};

export function getAllCatalogSongsForStats() {
  return [...appState.siriusSongs, ...appState.localSongs];
}


export function isMobileTouchOnly() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(hover: hover)').matches;
}

export function isDevicePortraitOrientation(touchOnly = isMobileTouchOnly()) {
  if (!touchOnly || typeof window === 'undefined') return false;
  const vv = window.visualViewport;
  const w = vv?.width || window.innerWidth || document.documentElement?.clientWidth || 0;
  const h = vv?.height || window.innerHeight || document.documentElement?.clientHeight || 0;
  if (w > 0 && h > 0) return h > w;
  return Boolean(window.matchMedia?.('(orientation: portrait)').matches);
}

export function setLaunchStatus(message = '', isError = false) {
  if (!els.launchStatusMsg) return;
  els.launchStatusMsg.textContent = message;
  els.launchStatusMsg.classList.toggle('hidden', !message);
  els.launchStatusMsg.classList.toggle('error', Boolean(isError));
}

export function applyDiffChipStyle(el, diff) {
  if (!el || !diff) return;
  el.style.setProperty('--diff-color', diff.color || '#f472b6');
  el.classList.toggle('is-olivier', diff.id === 5);
}

export function formatMmSs(sec) {
  const safe = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function getBadgeLenClass(lvText) {
  const len = String(lvText ?? '').length;
  if (len >= 4) return ' is-xl-lv';
  if (len >= 3) return ' is-wide-lv';
  return '';
}

export function cloneOptionsSnapshot(opts) {
  return {
    ...opts,
    VisibleJudgments: { ...(opts.VisibleJudgments || DEFAULT_OPTIONS.VisibleJudgments) },
    SfxEnabled: { ...(opts.SfxEnabled || DEFAULT_OPTIONS.SfxEnabled) },
    LaneKeys: Array.isArray(opts.LaneKeys) ? [...opts.LaneKeys] : [...LANE_KEYS],
    Shortcuts: { ...(opts.Shortcuts || DEFAULT_SHORTCUTS) },
  };
}

export function applyLightweightMode() {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('is-lightweight', Boolean(appState?.options?.Lightweight));
}

let _builtinChartsPromise = null;
export async function ensureBuiltinChartsLoaded() {
  if (appState.builtinSongs.length > 0 && appState.labSnapshotNotes) {
    return {
      BUILTIN_SONGS: appState.builtinSongs,
      LAB_SNAPSHOT_NOTES: appState.labSnapshotNotes,
    };
  }
  if (!_builtinChartsPromise) {
    _builtinChartsPromise = importWithChunkRecovery(() => import('./charts.js')).then((mod) => {
      appState.builtinSongs = [...(mod.BUILTIN_SONGS || [])];
      appState.labSnapshotNotes = mod.LAB_SNAPSHOT_NOTES || null;
      return mod;
    });
  }
  try {
    return await _builtinChartsPromise;
  } catch (err) {
    _builtinChartsPromise = null;
    throw err;
  }
}

export function getActiveLiveOptions() {
  if (appState.screen === 'play' && appState.mode === 'live' && appState.liveSessionOptions) {
    return appState.liveSessionOptions;
  }
  return appState.options;
}
