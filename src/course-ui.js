/**
 * 단위 인정(공식 코스) · 자작 코스(커스텀 코스) 풀스크린 로비 뷰 & 빌더 모달 컨트롤러
 */
import {
  getInternalLevel,
  LEVEL_BOUNDS,
  LEVEL_SELECT_OPTIONS,
  TROUPE_META,
  formatLevelDisplay,
  groupSongsIntoFolders,
} from './catalog.js';
import {
  buildCustomCourseShareUrl,
  countActiveCourseFilters,
  COURSE_GAUGE_PRESETS,
  decodeCustomCourseToken,
  DEFAULT_COURSE_FILTERS,
  exportCustomCourseJson,
  formatForcedOptionsDetailed,
  formatForcedOptionsSummary,
  formatRandomRuleSummary,
  getCourseRecordLamp,
  getRandomRuleCandidates,
  importCustomCourseJson,
  isLocalOnlySongId,
  matchesCourseFilters,
  normalizeCustomCourse,
  normalizeForcedOptions,
  normalizeOfficialCourses,
  saveCustomCourses,
} from './courses.js';
import { measureRowMarquee } from './lobby-ui.js';
import { fetchOfficialCoursesAuto } from './sirius-client.js';
import {
  actions,
  appState,
  els,
  saveLobbySession,
  setLaunchStatus,
  tr,
  views,
} from './state.js';
import { escapeHtml } from './utils.js';

const DIAMOND_SVG_PATH = 'M12 2.5 L15.2 8.8 L21.5 12 L15.2 15.2 L12 21.5 L8.8 15.2 L2.5 12 L8.8 8.8 Z';

function buildCourseDiamondSvg(lamp = 'none') {
  const sparkle =
    lamp === 'apPlus'
      ? '<circle cx="12" cy="12" r="2.6" fill="#FFFFFF" stroke="none"/>'
      : '';
  return `<svg class="sr-diamond course-diamond" data-lamp="${escapeHtml(lamp)}" viewBox="0 0 24 24" aria-hidden="true"><path d="${DIAMOND_SVG_PATH}"/>${sparkle}</svg>`;
}

const uiState = {
  group: 'official', // 'official' | 'custom'
  officialSubTab: 'dan', // 'dan' | 'ura' | 'weekly' | 'special'
  danSeason: 'all',
  gaugeMode: 'normal', // 'normal' | 'hot'
  selectedOfficialId: null,
  weeklyFilter: 'all', // 'all' | 'STELLA' | 'OLIVIER'
  extraQuery: '',
  selectedCustomId: null,
  customQuery: '',
  modalMode: 'builder', // 'builder' | 'import' | 'life_info' | 'filter'
  lifeInfoCourse: null,
  lifeInfoIsHot: false,
  courseFilters: {
    ...DEFAULT_COURSE_FILTERS,
    clearStatusSet: [],
    forcedOptionKeys: [],
  },
  openOptGroups: {
    play: false,
    visual: false,
    timing: false,
  },
  editingCourseId: null,
  draft: null,
  songPickerSlotIdx: null,
  songPickerQuery: '',
  songPickerView: 'jacket', // 'jacket' | 'list'
  songPickerCat: 'all', // 'all' | 'sirius' | 'yaneura' | 'local'
  songPickerFolderBy: 'none', // 'none' | 'level' | 'troupe' | 'coverType' | 'bookmark'
  songPickerFolderKey: 'all',
  songPickerDiff: 'all', // 'all' | '1' | '2' | '3' | '4' | '5'
  songPickerMinLvIdx: 0,
  songPickerMaxLvIdx: LEVEL_SELECT_OPTIONS.length - 1,
  editingInitialSnap: null,
  builderError: '',
  lastPreviewSongId: null,
};

function getPickerAvailableLevelOptions(pool, diffFilter) {
  if (!Array.isArray(pool) || pool.length === 0 || diffFilter === 'all') {
    return LEVEL_SELECT_OPTIONS;
  }
  const targetId = Number(diffFilter);
  let minLv = Infinity;
  let maxLv = -Infinity;
  for (const s of pool) {
    for (const d of s?.difficulties || []) {
      if (Number(d.id) !== targetId) continue;
      const lv = getInternalLevel(d);
      if (lv < minLv) minLv = lv;
      if (lv > maxLv) maxLv = lv;
    }
  }
  if (!Number.isFinite(minLv) || !Number.isFinite(maxLv)) {
    return LEVEL_SELECT_OPTIONS;
  }
  const filtered = LEVEL_SELECT_OPTIONS.filter((o) => o.value >= minLv && o.value <= maxLv);
  return filtered.length > 0 ? filtered : LEVEL_SELECT_OPTIONS;
}

function getActiveSubTab() {
  return uiState.group === 'custom' ? 'custom_local' : uiState.officialSubTab;
}

function getAllCatalogSongs() {
  return [...appState.siriusSongs, ...appState.yaneuraSongs, ...appState.localSongs];
}

function getSongById(songId) {
  return getAllCatalogSongs().find((s) => s.id === songId) || null;
}

function createDraftFromCourse(course = null) {
  if (course) {
    const norm = normalizeCustomCourse(course);
    return {
      ...norm,
      tracks: norm.tracks.map((t) => ({
        ...t,
        randomRule: t.randomRule ? { ...t.randomRule, songIds: [...(t.randomRule.songIds || [])] } : undefined,
      })),
      lifeRules: { ...norm.lifeRules, damage: { ...norm.lifeRules.damage } },
      forcedOptions: { ...norm.forcedOptions },
    };
  }
  return normalizeCustomCourse({
    id: '',
    title: '',
    author: appState.profile?.nickname || 'Player',
    description: '',
    tracks: [],
    lifeRules: {
      initialLife: 300,
      recovery: false,
      recoveryMultiplier: 1.0,
      trackClearRecovery: 0,
      damagePreset: 'course_normal',
      damage: { ...COURSE_GAUGE_PRESETS.course_normal.damage },
    },
    forcedOptions: {},
  });
}

function syncCourseModalFooterVisibility() {
  const footer = document.getElementById('courseModalFooter');
  const statusEl = document.getElementById('courseFooterStatus');
  const actionsEl = document.getElementById('courseModalFooterActions');
  if (!footer) return;
  const hasStatus = Boolean(statusEl && statusEl.textContent.trim().length > 0);
  const hasActions = Boolean(actionsEl && actionsEl.childElementCount > 0);
  footer.classList.toggle('hidden', !hasStatus && !hasActions);
}

function setCourseModalFooterActions(html = '') {
  const actionsEl = document.getElementById('courseModalFooterActions');
  if (actionsEl) {
    actionsEl.innerHTML = html;
  }
  syncCourseModalFooterVisibility();
  return actionsEl;
}

function setModalStatus(msg, isError = false) {
  const el = document.getElementById('courseFooterStatus');
  if (el) {
    el.textContent = msg || '';
    el.classList.remove('is-match-count');
    el.classList.toggle('error', Boolean(isError));
  }
  syncCourseModalFooterVisibility();
}

export async function ensureOfficialCoursesLoaded(force = false) {
  if (appState.coursesLoaded && !force && appState.officialCourses.length > 0) {
    return appState.officialCourses;
  }
  try {
    const { courses, trophies } = await fetchOfficialCoursesAuto({ force });
    appState.courseTrophies = trophies || {};
    appState.officialCourses = normalizeOfficialCourses(
      courses,
      appState.courseTrophies,
      getAllCatalogSongs()
    );
    appState.coursesLoaded = true;
    if (!uiState.selectedOfficialId && appState.officialCourses.length > 0) {
      const firstDan =
        appState.officialCourses.find((c) => c.category === 'dan') || appState.officialCourses[0];
      uiState.selectedOfficialId = firstDan?.id || null;
    }
    return appState.officialCourses;
  } catch (err) {
    setLaunchStatus(err.message || tr('course.errLoadOfficial'), true);
    return [];
  }
}

function updateCourseTabBadges() {
  // 코스 개수 표기 제거
}

function parseDanSeasonSortKey(season = '') {
  const s = String(season || '');
  const yearMatch = s.match(/(\d{4})/);
  const year = yearMatch ? Number(yearMatch[1]) : 0;
  let ord = 50;
  if (/final/i.test(s)) ord = 99;
  else {
    const ordMatch = s.match(/(\d+)(?:st|nd|rd|th)/i);
    if (ordMatch) ord = Number(ordMatch[1]);
  }
  return year * 100 + ord;
}

function getWeeklyWeekNumber(course) {
  const m = String(course?.name || '').match(/第\s*(\d+)\s*回/);
  if (m) return Number(m[1]);
  return 100000 + (Number(course?.order) || Number(course?.courseMasterId) || 0);
}

function getActiveCourseListAndSelected() {
  const sub = getActiveSubTab();
  const isCustomTab = uiState.group === 'custom';
  const allSongs = getAllCatalogSongs();
  const songById = new Map(allSongs.filter((s) => s?.id).map((s) => [s.id, s]));
  const filterOpts = {
    profile: appState.profile,
    allSongs,
    songById,
    isCustomTab,
  };

  if (sub === 'dan' || sub === 'ura') {
    const allDan = appState.officialCourses.filter((c) => c.category === sub);
    const seasons = [...new Set(allDan.map((c) => c.season).filter(Boolean))].sort(
      (a, b) => parseDanSeasonSortKey(a) - parseDanSeasonSortKey(b)
    );
    if (uiState.danSeason !== 'all' && !seasons.includes(uiState.danSeason)) {
      uiState.danSeason = 'all';
    }
    const seasonRank = new Map([...seasons].reverse().map((s, idx) => [s, idx]));
    const items = allDan
      .filter((c) => uiState.danSeason === 'all' || c.season === uiState.danSeason)
      .filter((c) => matchesCourseFilters(c, uiState.courseFilters, filterOpts))
      .slice()
      .sort((a, b) => {
        const sa = seasonRank.has(a.season) ? seasonRank.get(a.season) : 999;
        const sb = seasonRank.has(b.season) ? seasonRank.get(b.season) : 999;
        if (sa !== sb) return sa - sb;
        return (b.order || 0) - (a.order || 0) || (b.courseMasterId || 0) - (a.courseMasterId || 0);
      });
    const selected =
      items.find((c) => c.id === uiState.selectedOfficialId) || items[0] || null;
    if (selected) uiState.selectedOfficialId = selected.id;
    return { items, selected, seasons };
  }

  if (sub === 'weekly') {
    const divRank = (c) => (c.division === 'OLIVIER' ? 0 : c.division === 'STELLA' ? 1 : 2);
    const items = appState.officialCourses
      .filter((c) => c.category === 'weekly')
      .filter((c) => uiState.weeklyFilter === 'all' || c.division === uiState.weeklyFilter)
      .filter((c) => matchesCourseFilters(c, uiState.courseFilters, filterOpts))
      .slice()
      .sort((a, b) => {
        const wa = getWeeklyWeekNumber(a);
        const wb = getWeeklyWeekNumber(b);
        if (wa !== wb) return wa - wb;
        const da = divRank(a);
        const db = divRank(b);
        if (da !== db) return da - db;
        return (a.order || 0) - (b.order || 0) || (a.courseMasterId || 0) - (b.courseMasterId || 0);
      });
    const selected =
      items.find((c) => c.id === uiState.selectedOfficialId) || items[0] || null;
    if (selected) uiState.selectedOfficialId = selected.id;
    return { items, selected, seasons: [] };
  }

  if (sub === 'special') {
    const q = uiState.extraQuery.trim().toLowerCase();
    const items = appState.officialCourses
      .filter((c) => c.category === 'special')
      .filter((c) => !q || c.name.toLowerCase().includes(q))
      .filter((c) => matchesCourseFilters(c, uiState.courseFilters, filterOpts))
      .slice()
      .sort((a, b) => (a.order || 0) - (b.order || 0) || (a.courseMasterId || 0) - (b.courseMasterId || 0));
    const selected =
      items.find((c) => c.id === uiState.selectedOfficialId) || items[0] || null;
    if (selected) uiState.selectedOfficialId = selected.id;
    return { items, selected, seasons: [] };
  }

  const q = uiState.customQuery.trim().toLowerCase();
  const items = appState.customCourses
    .filter((c) => !q || c.title.toLowerCase().includes(q) || c.author.toLowerCase().includes(q))
    .filter((c) => matchesCourseFilters(c, uiState.courseFilters, filterOpts));
  const selected =
    items.find((c) => c.id === uiState.selectedCustomId) || items[0] || null;
  if (selected) uiState.selectedCustomId = selected.id;
  return { items, selected, seasons: [] };
}

function updateCourseFilterBadge() {
  const count = countActiveCourseFilters(uiState.courseFilters, {
    isCustomTab: uiState.group === 'custom',
  });
  if (els.courseFilterActiveCount) {
    els.courseFilterActiveCount.textContent = String(count);
    els.courseFilterActiveCount.classList.toggle('hidden', count === 0);
  }
  els.btnToggleCourseFilters?.classList.toggle('is-active', count > 0);
}

function getCourseFirstTrackThumb(course) {
  const first = course?.tracks?.[0];
  if (!first) return './app-icon.webp';
  const song = first.song || (first.songId ? getSongById(first.songId) : null);
  return song?.thumbUrl || song?.coverUrl || './app-icon.webp';
}

function getCourseFirstTrackBg(course) {
  const first = course?.tracks?.[0];
  if (!first) return '';
  const song = first.song || (first.songId ? getSongById(first.songId) : null);
  return song?.bgUrl || song?.coverUrl || '';
}

function renderCourseContextBar(seasons = []) {
  const bar = els.courseContextBar;
  if (!bar) return;
  const sub = getActiveSubTab();

  if (uiState.group === 'official') {
    const leftHtml = `
      <div class="folder-group-pills course-subtab-pills">
        <button type="button" class="ctx-pill${sub === 'dan' ? ' active' : ''}" data-official-sub="dan">${tr('course.tabOmote')}</button>
        <button type="button" class="ctx-pill${sub === 'ura' ? ' active' : ''}" data-official-sub="ura">${tr('course.tabUra')}</button>
        <button type="button" class="ctx-pill${sub === 'weekly' ? ' active' : ''}" data-official-sub="weekly">${tr('course.tabWeekly')}</button>
        <button type="button" class="ctx-pill${sub === 'special' ? ' active' : ''}" data-official-sub="special">${tr('course.tabSpecial')}</button>
      </div>
    `;

    let rightHtml = '';
    if (sub === 'dan' || sub === 'ura') {
      rightHtml = `
        <select id="selDanSeason" class="level-select-input course-season-sel" aria-label="${escapeHtml(tr('course.seasonAria'))}">
          <option value="all">${tr('filter.all')}</option>
          ${seasons.map((s) => `<option value="${escapeHtml(s)}"${uiState.danSeason === s ? ' selected' : ''}>${escapeHtml(s)}</option>`).join('')}
        </select>
      `;
    } else if (sub === 'weekly') {
      rightHtml = `
        <div class="course-right-tools">
          <div class="folder-group-pills">
            <button type="button" class="ctx-pill${uiState.weeklyFilter === 'all' ? ' active' : ''}" data-weekly-filter="all">${tr('filter.all')}</button>
            <button type="button" class="ctx-pill${uiState.weeklyFilter === 'STELLA' ? ' active' : ''}" data-weekly-filter="STELLA">STELLA</button>
            <button type="button" class="ctx-pill${uiState.weeklyFilter === 'OLIVIER' ? ' active' : ''}" data-weekly-filter="OLIVIER">OLIVIER</button>
          </div>
        </div>
      `;
    } else {
      rightHtml = `
        <div class="course-right-tools">
          <input id="inpExtraCourseSearch" type="search" class="course-search-input" value="${escapeHtml(uiState.extraQuery)}" placeholder="${escapeHtml(tr('course.searchOfficialPlaceholder'))}" />
        </div>
      `;
    }

    bar.innerHTML = `<div class="folder-bar course-subbar">${leftHtml}${rightHtml}</div>`;

    bar.querySelectorAll('[data-official-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.officialSubTab = btn.dataset.officialSub;
        uiState.selectedOfficialId = null;
        renderCourseView();
      });
    });
    bar.querySelector('#selDanSeason')?.addEventListener('change', (e) => {
      uiState.danSeason = e.target.value;
      uiState.selectedOfficialId = null;
      renderCourseView();
    });
    bar.querySelectorAll('[data-weekly-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        uiState.weeklyFilter = btn.dataset.weeklyFilter;
        renderCourseView();
      });
    });
    bar.querySelector('#inpExtraCourseSearch')?.addEventListener('input', (e) => {
      uiState.extraQuery = e.target.value;
      renderCourseListAndDetailOnly();
    });
    return;
  }

  const customLeftHtml = `
    <div class="folder-group-pills course-subtab-pills">
      <button type="button" class="ctx-pill active" data-custom-sub="custom_local">${tr('course.tabCustomLocal')}</button>
    </div>
  `;
  const customRightHtml = `<div class="course-right-tools"><input id="inpCustomCourseSearch" type="search" class="course-search-input" value="${escapeHtml(uiState.customQuery)}" placeholder="${escapeHtml(tr('course.searchPlaceholder'))}" /></div>`;

  bar.innerHTML = `<div class="folder-bar course-subbar">${customLeftHtml}${customRightHtml}</div>`;
  bar.querySelector('#inpCustomCourseSearch')?.addEventListener('input', (e) => {
    uiState.customQuery = e.target.value;
    renderCourseListAndDetailOnly();
  });
}

function buildCoursePassStampHtml(rec) {
  if (rec?.hotCleared) {
    return `<span class="course-pass-stamp is-hot">合格</span>`;
  }
  if (rec?.normalCleared) {
    return `<span class="course-pass-stamp is-normal">合格</span>`;
  }
  const hasFailedAttempt =
    rec && (Number(rec.playCount) > 0 || Number(rec.bestTotalAccuracy) > 0 || Number(rec.bestAccuracy) > 0);
  if (hasFailedAttempt) {
    return `<span class="course-pass-stamp is-fail">不合格</span>`;
  }
  return `<span class="course-pass-stamp is-empty" aria-hidden="true">合格</span>`;
}

function playCourseLastTrackPreview(selected) {
  if (appState.lobbyMode !== 'course') return;
  const tracks = selected?.tracks || [];
  let lastSong = null;
  for (let i = tracks.length - 1; i >= 0; i--) {
    const t = tracks[i];
    if (t.isRandom) continue;
    const s = t.song || (t.songId ? getSongById(t.songId) : null);
    if (s) {
      lastSong = s;
      break;
    }
  }
  if (!lastSong) {
    uiState.lastPreviewSongId = null;
    appState.coursePreviewSong = null;
    actions.stopLobbyPreviewUI?.();
    return;
  }
  if (uiState.lastPreviewSongId === lastSong.id) return;
  uiState.lastPreviewSongId = lastSong.id;
  appState.coursePreviewSong = lastSong;
  actions.autoPlayPreviewForSong?.(lastSong, true, { immediate: true });
}

function renderCourseList(items = [], selected = null) {
  const listEl = els.courseList;
  if (!listEl) return;
  const sub = getActiveSubTab();

  if (items.length === 0) {
    const emptyMsg =
      sub === 'custom_local' ? tr('course.emptyCustom') : tr('course.emptyOfficial');
    listEl.innerHTML = `<div class="empty-list-box">${emptyMsg}</div>`;
    return;
  }

  const courseRecords = appState.profile?.courseRecords || {};
  listEl.innerHTML = '';

  for (const c of items) {
    const isSel = selected?.id === c.id;
    const recKey = c.isOfficial ? `official:${c.courseMasterId}` : `custom:${c.id}`;
    const rec = courseRecords[recKey] || null;
    const lamp = getCourseRecordLamp(rec);
    const initLife = c.isOfficial ? c.initialLife : c.lifeRules?.initialLife || 300;
    const forcedChips = c.isOfficial ? [] : formatForcedOptionsSummary(c.forcedOptions);

    const row = document.createElement('button');
    row.type = 'button';
    row.className = `course-card-row${isSel ? ' selected' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSel));

    const passStampHtml = buildCoursePassStampHtml(rec);
    const customSub = !c.isOfficial
      ? `<span class="ccr-sub">by ${escapeHtml(c.author || 'Player')} · LIFE ${initLife}</span>`
      : '';
    const forcedBadgesHtml = forcedChips.length
      ? `<div class="ccr-forced-badges">${forcedChips.map((ch) => `<span class="cr-forced-chip">${escapeHtml(ch)}</span>`).join('')}</div>`
      : '<div class="ccr-forced-badges"></div>';

    const titleText = c.name || c.title || '';
    const hasLeadingBracket = /^[【「『（［〈《]/.test(titleText);

    row.innerHTML = `
      <div class="ccr-top">
        <strong class="ccr-title${hasLeadingBracket ? ' has-leading-bracket' : ''}">${escapeHtml(titleText)}</strong>
        ${customSub}
      </div>
      <div class="ccr-bottom">
        ${forcedBadgesHtml}
        <div class="ccr-status-right">
          ${buildCourseDiamondSvg(lamp)}
          ${passStampHtml}
        </div>
      </div>
    `;

    row.addEventListener('click', () => {
      if (c.isOfficial) uiState.selectedOfficialId = c.id;
      else uiState.selectedCustomId = c.id;
      renderCourseListAndDetailOnly();
    });
    listEl.appendChild(row);
  }
}

function renderCourseTracksPreviewHtml(tracks = []) {
  return tracks
    .map((trk, idx) => {
      const song = trk.song || (trk.songId ? getSongById(trk.songId) : null);
      const diff =
        trk.diff ||
        song?.difficulties?.find((x) => Number(x.id) === Number(trk.diffId)) ||
        null;
      if (trk.isRandom) {
        const randomLabel = trk.randomRule
          ? formatRandomRuleSummary(trk.randomRule)
          : tr('course.randomTrack');
        return `
          <div class="course-track-item is-random">
            <div class="ct-thumb-ph">?</div>
            <div class="ct-meta">
              <div class="ct-diff-row">
                <span class="ct-diff-pill" style="--badge-bg:#64748b">RANDOM</span>
                <strong class="ct-level tnum">?</strong>
              </div>
              <strong class="ct-song-title">${escapeHtml(randomLabel)}</strong>
            </div>
          </div>
        `;
      }
      if (!song) {
        const missingTitle = trk.title || trk.songId || `Track #${idx + 1}`;
        const missingSub = isLocalOnlySongId(trk.songId)
          ? tr('course.localTrackMissing')
          : tr('course.errMissingTrack');
        return `
          <div class="course-track-item is-missing">
            <div class="ct-thumb-ph">!</div>
            <div class="ct-meta">
              <div class="ct-diff-row">
                <span class="ct-diff-pill" style="--badge-bg:#64748b">${escapeHtml(trk.diffName || 'LOCAL')}</span>
                <strong class="ct-level tnum">${escapeHtml(trk.level || '?')}</strong>
              </div>
              <strong class="ct-song-title">${escapeHtml(missingTitle)}</strong>
              <small class="ct-missing-sub">${escapeHtml(missingSub)}</small>
            </div>
          </div>
        `;
      }
      const isLocalTrack = Boolean(song.isUploaded || song.isLocal || isLocalOnlySongId(song.id));
      return `
        <div class="course-track-item">
          <img class="ct-thumb" src="${escapeHtml(song.thumbUrl || song.coverUrl || './app-icon.webp')}" alt="" loading="lazy" />
          <div class="ct-meta">
            <div class="ct-diff-row">
              <span class="ct-diff-pill${diff?.id === 5 ? ' is-olivier' : ''}" style="--badge-bg:${escapeHtml(diff?.color || '#f472b6')}">${escapeHtml(diff?.name || '')}</span>
              <strong class="ct-level tnum">${escapeHtml(diff?.level || '')}</strong>
              ${isLocalTrack ? `<span class="ct-local-tag">${escapeHtml(tr('course.localTrackBadge'))}</span>` : ''}
            </div>
            <strong class="ct-song-title">${escapeHtml(song.title)}</strong>
          </div>
        </div>
      `;
    })
    .join('');
}

let forcedTooltipEl = null;
let forcedTooltipActiveBtn = null;
let forcedTooltipDownAt = 0;

function hideForcedChipTooltip() {
  if (forcedTooltipEl) {
    forcedTooltipEl.classList.add('hidden');
  }
  if (forcedTooltipActiveBtn) {
    forcedTooltipActiveBtn.classList.remove('is-tip-open');
    forcedTooltipActiveBtn = null;
  }
}

function showForcedChipTooltip(btn) {
  if (!btn) return;
  const label = btn.dataset.forcedLabel || btn.textContent || '';
  const desc = btn.dataset.forcedDesc || '';
  if (!desc) return;
  if (!forcedTooltipEl) {
    forcedTooltipEl = document.createElement('div');
    forcedTooltipEl.id = 'courseForcedTooltip';
    forcedTooltipEl.className = 'course-forced-tooltip hidden';
    forcedTooltipEl.setAttribute('role', 'tooltip');
    document.body.appendChild(forcedTooltipEl);
  }
  if (forcedTooltipActiveBtn && forcedTooltipActiveBtn !== btn) {
    forcedTooltipActiveBtn.classList.remove('is-tip-open');
  }
  forcedTooltipActiveBtn = btn;
  btn.classList.add('is-tip-open');
  forcedTooltipEl.innerHTML = `<strong>${escapeHtml(label)}</strong><span>${escapeHtml(desc)}</span>`;
  forcedTooltipEl.classList.remove('hidden');

  const rect = btn.getBoundingClientRect();
  const tipW = forcedTooltipEl.offsetWidth || 220;
  const tipH = forcedTooltipEl.offsetHeight || 56;
  const left = Math.max(8, Math.min(window.innerWidth - tipW - 8, rect.left + rect.width * 0.5 - tipW * 0.5));
  const top =
    rect.top >= tipH + 10
      ? rect.top - tipH - 8
      : Math.min(window.innerHeight - tipH - 8, rect.bottom + 8);
  forcedTooltipEl.style.left = `${Math.round(left)}px`;
  forcedTooltipEl.style.top = `${Math.round(top)}px`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    if (!e.target?.closest?.('.cr-forced-chip, #courseForcedTooltip')) {
      hideForcedChipTooltip();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideForcedChipTooltip();
  });
}

function renderCourseDetailPane(selected = null) {
  const pane = els.courseDetailPane;
  if (!pane) return;
  const sub = getActiveSubTab();

  if (els.lobbyAmbientJacket) {
    const bg = selected ? getCourseFirstTrackBg(selected) : '';
    els.lobbyAmbientJacket.style.backgroundImage = bg ? `url("${bg}")` : '';
  }

  if (els.btnStartLive) {
    els.btnStartLive.disabled = !selected;
  }

  if (!selected) {
    pane.innerHTML = `<div class="course-detail-shell"><div class="empty-list-box">${tr('course.noCourseSelected')}</div></div>`;
    if (els.courseBottomControls) els.courseBottomControls.innerHTML = '';
    return;
  }

  hideForcedChipTooltip();
  const isOfficial = Boolean(selected.isOfficial);
  const isDan = isOfficial && (selected.category === 'dan' || selected.category === 'ura');
  const isHot = isDan && uiState.gaugeMode === 'hot';
  const initLife = isOfficial ? selected.initialLife : selected.lifeRules?.initialLife || 300;
  const forcedChips = isOfficial ? [] : formatForcedOptionsDetailed(selected.forcedOptions, tr);
  const trophy =
    isDan && selected.trophies
      ? isHot
        ? selected.trophies.hot
        : selected.trophies.normal
      : null;

  const recKey = isOfficial ? `official:${selected.courseMasterId}` : `custom:${selected.id}`;
  const rec = appState.profile?.courseRecords?.[recKey] || null;
  const lamp = getCourseRecordLamp(rec);
  const bestTotalAcc =
    rec && (rec.bestTotalAccuracy || rec.bestAccuracy)
      ? `${Number(rec.bestTotalAccuracy || rec.bestAccuracy).toFixed(2)}%`
      : '-%';
  const passStampHtml = buildCoursePassStampHtml(rec);

  let customActionsHtml = '';
  if (!isOfficial && sub === 'custom_local') {
    customActionsHtml = `
      <div class="terminal-actions course-term-actions">
        <div class="more-menu-wrap">
          <button type="button" class="term-action-btn more-menu-btn" id="btnCourseShareMenu" aria-haspopup="menu" aria-expanded="false">${tr('common.share')} ▾</button>
          <div class="more-menu-popover hidden" role="menu">
            <button type="button" class="more-menu-item" role="menuitem" id="btnCourseCopyLink">${tr('bookmark.copyLink')}</button>
            <button type="button" class="more-menu-item" role="menuitem" id="btnCourseExportJson">${tr('bookmark.saveJson')}</button>
          </div>
        </div>
        <div class="more-menu-wrap">
          <button type="button" class="term-action-btn more-menu-btn" id="btnCourseMoreMenu" aria-haspopup="menu" aria-expanded="false" aria-label="${escapeHtml(tr('common.more'))}">⋯</button>
          <div class="more-menu-popover hidden" role="menu">
            <button type="button" class="more-menu-item" role="menuitem" id="btnCourseEdit">${tr('course.editBtn')}</button>
            <button type="button" class="more-menu-item danger-text" role="menuitem" id="btnCourseDelete">${tr('bookmark.delete')}</button>
          </div>
        </div>
      </div>
    `;
  }

  pane.innerHTML = `
    <div class="course-detail-shell">
      <div class="course-title-pill marquee-clip"><span class="marquee-track"><span class="marquee-text">${escapeHtml(selected.name || selected.title)}</span></span></div>

      ${customActionsHtml}

      <div class="course-tracks-box course-tracks-scroll">${renderCourseTracksPreviewHtml(selected.tracks)}</div>

      ${forcedChips.length ? `<div class="cr-forced-row">${forcedChips.map((ch) => `<button type="button" class="cr-forced-chip" data-forced-label="${escapeHtml(ch.label)}" data-forced-desc="${escapeHtml(ch.desc)}">${escapeHtml(ch.label)}</button>`).join('')}</div>` : ''}

      <div class="course-total-acc-row">
        <span class="cta-label">${tr('course.totalAccLabel')}</span>
        <strong class="cta-val tnum">${bestTotalAcc}</strong>
        ${buildCourseDiamondSvg(lamp)}
        ${passStampHtml}
      </div>

      ${trophy ? `<div class="cdc-trophy-preview${isHot ? ' is-hot' : ''}"><span>🏆 ${tr('course.rewardLabel')}:</span> <strong>${escapeHtml(trophy.name)}</strong></div>` : ''}
    </div>
  `;
  requestAnimationFrame(() => measureRowMarquee(pane));

  if (els.courseBottomControls) {
    els.courseBottomControls.innerHTML = `
      <button type="button" id="btnCourseLifeInfo" class="course-life-pill tnum" title="${escapeHtml(tr('course.lifeBtnTitle'))}" aria-label="${escapeHtml(tr('course.lifeBtnTitle'))}">LIFE ${initLife}</button>
      ${
        isDan
          ? `<button type="button" id="btnToggleHotGauge" class="course-hot-toggle${isHot ? ' active' : ''}" aria-pressed="${isHot}">
              <span class="cht-dot" aria-hidden="true"></span>
              <span>${tr('course.hotGaugeLabel')}</span>
            </button>`
          : ''
      }
    `;
    els.courseBottomControls.querySelector('#btnCourseLifeInfo')?.addEventListener('click', () => {
      openCourseLifeInfoModal(selected, isHot);
    });
    els.courseBottomControls.querySelector('#btnToggleHotGauge')?.addEventListener('click', () => {
      uiState.gaugeMode = uiState.gaugeMode === 'hot' ? 'normal' : 'hot';
      renderCourseDetailPane(selected);
    });
  }

  pane.querySelectorAll('.cr-forced-chip').forEach((chipBtn) => {
    chipBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      forcedTooltipDownAt = Date.now();
      const wasSame = forcedTooltipActiveBtn === chipBtn && forcedTooltipEl && !forcedTooltipEl.classList.contains('hidden');
      chipBtn.dataset.wasOpenOnDown = wasSame ? '1' : '0';
      showForcedChipTooltip(chipBtn);
    });
    chipBtn.addEventListener('pointerup', (e) => {
      e.stopPropagation();
      const heldMs = Date.now() - forcedTooltipDownAt;
      if (heldMs >= 220 || chipBtn.dataset.wasOpenOnDown === '1') {
        hideForcedChipTooltip();
      }
    });
    chipBtn.addEventListener('pointercancel', hideForcedChipTooltip);
    chipBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.detail === 0) {
        if (forcedTooltipActiveBtn === chipBtn && forcedTooltipEl && !forcedTooltipEl.classList.contains('hidden')) {
          hideForcedChipTooltip();
        } else {
          showForcedChipTooltip(chipBtn);
        }
      }
    });
  });

  const closeCourseMenus = () => {
    pane.querySelectorAll('.more-menu-popover').forEach((p) => p.classList.add('hidden'));
    pane.querySelectorAll('.more-menu-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  };
  pane.querySelectorAll('.more-menu-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const wrap = btn.closest('.more-menu-wrap');
      const pop = wrap?.querySelector('.more-menu-popover');
      if (!pop) return;
      const willOpen = pop.classList.contains('hidden');
      document.querySelectorAll('.more-menu-popover').forEach((p) => p.classList.add('hidden'));
      document.querySelectorAll('.more-menu-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (willOpen) {
        pop.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
      }
    });
  });
  pane.querySelectorAll('.more-menu-item').forEach((item) => {
    item.addEventListener('click', () => closeCourseMenus());
  });

  pane.querySelector('#btnCourseCopyLink')?.addEventListener('click', async () => {
    const url = buildCustomCourseShareUrl(selected, window.location.href);
    try {
      await navigator.clipboard.writeText(url);
      setLaunchStatus(tr('course.linkCopied', { title: selected.title }));
    } catch {
      setLaunchStatus(url);
    }
  });

  const openCourseConfirm = ({ title, desc, confirmClass = 'primary-btn btn-rose-confirm', onConfirm }) => {
    if (actions.openConfirmModal) {
      actions.openConfirmModal({
        title,
        desc,
        primaryActions: [],
        subActions: [
          { label: tr('common.no'), className: 'secondary-btn', onClick: () => {} },
          { label: tr('common.yes'), className: confirmClass, onClick: onConfirm },
        ],
      });
    } else {
      onConfirm();
    }
  };

  pane.querySelector('#btnCourseExportJson')?.addEventListener('click', () => {
    openCourseConfirm({
      title: tr('course.confirmExportTitle'),
      desc: tr('course.confirmExportDesc', { title: selected.title }),
      onConfirm: () => {
        const json = exportCustomCourseJson(selected);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `yumesute-course-${selected.title.replace(/[^\w가-힣ぁ-んァ-ヶ一-龥-]/g, '_')}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      },
    });
  });

  pane.querySelector('#btnCourseEdit')?.addEventListener('click', () => {
    openCourseBuilderModal(selected);
  });

  pane.querySelector('#btnCourseDelete')?.addEventListener('click', () => {
    openCourseConfirm({
      title: tr('course.confirmDeleteTitle'),
      desc: tr('course.confirmDeleteDesc', { title: selected.title }),
      onConfirm: () => {
        const idx = appState.customCourses.findIndex((c) => c.id === selected.id);
        if (idx >= 0) {
          appState.customCourses.splice(idx, 1);
          saveCustomCourses(appState.customCourses);
          uiState.selectedCustomId = null;
          renderCourseView();
        }
      },
    });
  });
}

function scrollSelectedCourseIntoView(behavior = 'instant') {
  const listEl = els.courseList;
  if (!listEl) return;
  const selEl = listEl.querySelector('.course-card-row.selected');
  if (selEl) {
    selEl.scrollIntoView({ block: 'center', behavior });
  } else {
    listEl.scrollTop = 0;
  }
}

function renderCourseListAndDetailOnly() {
  if (appState.lobbyMode !== 'course') return;
  updateCourseTabBadges();
  updateCourseFilterBadge();
  const { items, selected } = getActiveCourseListAndSelected();
  renderCourseList(items, selected);
  renderCourseDetailPane(selected);
  playCourseLastTrackPreview(selected);
  requestAnimationFrame(() => actions.refreshAllFastScrollbars?.());
}

export function renderCourseView() {
  if (appState.lobbyMode !== 'course') return;
  els.lobbyContextBar?.classList.add('hidden');
  document.querySelectorAll('[data-course-group]').forEach((btn) => {
    const act = btn.dataset.courseGroup === uiState.group;
    btn.classList.toggle('active', act);
    btn.setAttribute('aria-selected', String(act));
  });
  const isCustomLocal = getActiveSubTab() === 'custom_local';
  els.btnNewCustomCourseBar?.classList.toggle('hidden', !isCustomLocal);
  els.btnImportCourseBar?.classList.toggle('hidden', !isCustomLocal);

  updateCourseTabBadges();
  updateCourseFilterBadge();
  const { items, selected, seasons } = getActiveCourseListAndSelected();
  renderCourseContextBar(seasons);
  renderCourseList(items, selected);
  renderCourseDetailPane(selected);
  playCourseLastTrackPreview(selected);
  requestAnimationFrame(() => {
    scrollSelectedCourseIntoView('instant');
    actions.refreshAllFastScrollbars?.();
  });
}

function getRandomFolderOptionsForSource(source) {
  if (source === 'troupe') {
    return Object.values(TROUPE_META).map((t) => ({ value: t.id, label: t.name }));
  }
  if (source === 'coverType') {
    return [
      { value: 'Original', label: 'Original' },
      { value: 'Cover', label: 'Cover' },
      { value: 'Other', label: 'Other' },
    ];
  }
  if (source === 'bookmark') {
    return (appState.bookmarks?.folders || []).map((f) => ({ value: f.id, label: f.name }));
  }
  return [];
}

function getPickerSongsPool() {
  let pool = [];
  if (uiState.songPickerCat === 'sirius') pool = [...appState.siriusSongs];
  else if (uiState.songPickerCat === 'yaneura') pool = [...appState.yaneuraSongs];
  else if (uiState.songPickerCat === 'local') pool = [...appState.localSongs];
  else pool = getAllCatalogSongs();

  const sq = uiState.songPickerQuery.trim().toLowerCase();
  if (sq) {
    pool = pool.filter(
      (s) =>
        s.title.toLowerCase().includes(sq) ||
        (s.artist || '').toLowerCase().includes(sq)
    );
  }
  return pool;
}

function renderCustomBuilderModal() {
  const body = document.getElementById('courseModalBody');
  const titleEl = document.getElementById('courseModalTitle');
  if (!body) return;
  if (titleEl) {
    titleEl.textContent = uiState.editingCourseId
      ? tr('course.editTitle')
      : tr('course.createTitle');
  }
  if (!uiState.draft) uiState.draft = createDraftFromCourse();
  const d = uiState.draft;
  const lr = d.lifeRules;
  const fo = d.forcedOptions || {};
  const dmg = lr.damage || COURSE_GAUGE_PRESETS.course_normal.damage;
  const bmFolders = appState.bookmarks?.folders || [];

  const slotsHtml =
    d.tracks.length === 0
      ? `<div class="cb-empty-tracks">${escapeHtml(tr('course.emptyTracksHint'))}</div>`
      : d.tracks
          .map((trk, idx) => {
            const isRand = Boolean(trk.isRandom);
            const modeSeg = `
              <div class="cb-mode-seg" role="group">
                <button type="button" class="cb-mode-btn${!isRand ? ' active' : ''}" data-slot-mode="fixed" data-slot-idx="${idx}">${tr('course.modeFixed')}</button>
                <button type="button" class="cb-mode-btn${isRand ? ' active' : ''}" data-slot-mode="random" data-slot-idx="${idx}">${tr('course.modeRandom')}</button>
              </div>
            `;
            const removeBtn = `<button type="button" class="mini-reset-btn danger-text" data-remove-slot="${idx}">×</button>`;

            if (isRand) {
              const rr = trk.randomRule || {
                source: 'sirius',
                folderValue: '',
                folderLabel: '',
                songIds: [],
                difficulty: 'all',
                minLevel: 1,
                maxLevel: 99,
              };
              const folderOpts = getRandomFolderOptionsForSource(rr.source);
              if (folderOpts.length > 0 && !folderOpts.some((o) => o.value === rr.folderValue)) {
                rr.folderValue = folderOpts[0].value;
                rr.folderLabel = folderOpts[0].label;
              }
              const cands = getRandomRuleCandidates(
                rr,
                appState.siriusSongs,
                appState.yaneuraSongs,
                appState.localSongs,
                bmFolders
              );
              return `
                <div class="cb-slot-card is-random">
                  <div class="cb-slot-head">
                    <span class="ct-num tnum">#${idx + 1}</span>
                    ${modeSeg}
                    <span class="cb-cand-chip${cands.length === 0 ? ' is-empty' : ''} tnum">${tr('course.randomCandidates', { n: cands.length })}</span>
                    ${removeBtn}
                  </div>
                  <div class="cb-random-grid">
                    <label class="cb-field">
                      <span>${tr('course.randomSourceLabel')}</span>
                      <select class="level-select-input" data-rand-source="${idx}">
                        <option value="all"${rr.source === 'all' ? ' selected' : ''}>${tr('course.randomSrcAll')}</option>
                        <option value="sirius"${rr.source === 'sirius' ? ' selected' : ''}>${tr('course.randomSrcSirius')}</option>
                        <option value="yaneura"${rr.source === 'yaneura' ? ' selected' : ''}>${tr('course.randomSrcYaneura')}</option>
                        <option value="troupe"${rr.source === 'troupe' ? ' selected' : ''}>${tr('course.randomSrcTroupe')}</option>
                        <option value="coverType"${rr.source === 'coverType' ? ' selected' : ''}>${tr('course.randomSrcCover')}</option>
                        <option value="bookmark"${rr.source === 'bookmark' ? ' selected' : ''}>${tr('course.randomSrcBookmark')}</option>
                      </select>
                    </label>
                    ${
                      folderOpts.length > 0
                        ? `<label class="cb-field">
                            <span>Folder</span>
                            <select class="level-select-input" data-rand-folder="${idx}">
                              ${folderOpts.map((o) => `<option value="${escapeHtml(o.value)}"${rr.folderValue === o.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                            </select>
                          </label>`
                        : ''
                    }
                    <label class="cb-field">
                      <span>${tr('course.randomDiffLabel')}</span>
                      <select class="level-select-input" data-rand-diff="${idx}">
                        <option value="all"${rr.difficulty === 'all' ? ' selected' : ''}>${tr('filter.all')}</option>
                        <option value="1"${rr.difficulty === '1' ? ' selected' : ''}>NORMAL</option>
                        <option value="2"${rr.difficulty === '2' ? ' selected' : ''}>HARD</option>
                        <option value="3"${rr.difficulty === '3' ? ' selected' : ''}>EXTRA</option>
                        <option value="4"${rr.difficulty === '4' ? ' selected' : ''}>STELLA</option>
                        <option value="5"${rr.difficulty === '5' ? ' selected' : ''}>OLIVIER</option>
                      </select>
                    </label>
                    <label class="cb-field">
                      <span>${tr('course.randomLevelLabel')}</span>
                      <div class="cb-lv-range">
                        <select class="level-select-input" data-rand-minlv="${idx}">
                          ${LEVEL_SELECT_OPTIONS.map((o) => `<option value="${o.value}"${Number(rr.minLevel) === o.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                        </select>
                        <span>~</span>
                        <select class="level-select-input" data-rand-maxlv="${idx}">
                          ${LEVEL_SELECT_OPTIONS.map((o) => `<option value="${o.value}"${Number(rr.maxLevel) === o.value ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                        </select>
                      </div>
                    </label>
                  </div>
                </div>
              `;
            }

            const song = getSongById(trk.songId);
            const diffs = song?.difficulties || [];
            const thumb = song?.thumbUrl || song?.coverUrl || './app-icon.webp';
            return `
              <div class="cb-slot-card">
                <div class="cb-slot-head">
                  <span class="ct-num tnum">#${idx + 1}</span>
                  ${modeSeg}
                  <button type="button" class="mini-reset-btn" data-pick-slot="${idx}">${tr('course.changeSong')}</button>
                  ${removeBtn}
                </div>
                <div class="cb-slot-fixed-body">
                  <img class="cb-slot-thumb" src="${escapeHtml(thumb)}" alt="" loading="lazy" />
                  <strong class="cb-slot-title">${escapeHtml(song?.title || trk.title || trk.songId)}</strong>
                  <select class="level-select-input cb-diff-sel" data-slot-diff="${idx}">
                    ${diffs.map((df) => `<option value="${df.id}"${Number(trk.diffId) === Number(df.id) ? ' selected' : ''}>${escapeHtml(df.name)} Lv.${escapeHtml(formatLevelDisplay(getInternalLevel(df)))}</option>`).join('')}
                  </select>
                </div>
              </div>
            `;
          })
          .join('');

  const pickerPool = uiState.songPickerSlotIdx !== null ? getPickerSongsPool() : [];
  const pickerLevelOpts = getPickerAvailableLevelOptions(pickerPool, uiState.songPickerDiff);
  const maxLvOptIdx = Math.max(0, pickerLevelOpts.length - 1);
  if (uiState.songPickerMinLvIdx > maxLvOptIdx) uiState.songPickerMinLvIdx = 0;
  if (uiState.songPickerMaxLvIdx > maxLvOptIdx) uiState.songPickerMaxLvIdx = maxLvOptIdx;
  if (uiState.songPickerMinLvIdx > uiState.songPickerMaxLvIdx) {
    uiState.songPickerMinLvIdx = 0;
    uiState.songPickerMaxLvIdx = maxLvOptIdx;
  }
  const getPickerLevelMatchedDiff = (song) => {
    const lo = pickerLevelOpts[uiState.songPickerMinLvIdx]?.value ?? 1;
    const hi = pickerLevelOpts[uiState.songPickerMaxLvIdx]?.value ?? 99;
    const diffs = song?.difficulties || [];
    const matched = diffs.filter((d) => {
      if (uiState.songPickerDiff !== 'all' && Number(d.id) !== Number(uiState.songPickerDiff)) {
        return false;
      }
      const lv = getInternalLevel(d);
      return lv >= lo && lv <= hi;
    });
    if (matched.length === 0) return null;
    if (uiState.songPickerDiff !== 'all') return matched[0];
    return matched.find((d) => d.id === 4) || matched.find((d) => d.id === 3) || matched[0];
  };

  const computePickerDisplay = () => {
    const pool = pickerPool;
    let folders = [];
    let displayedSongs = pool;
    const isLevelMode = uiState.songPickerFolderBy === 'level';
    if (isLevelMode) {
      displayedSongs = pool.filter((s) => Boolean(getPickerLevelMatchedDiff(s)));
    } else if (uiState.songPickerFolderBy !== 'none') {
      folders = groupSongsIntoFolders(
        pool,
        uiState.songPickerFolderBy,
        'all',
        1,
        99,
        bmFolders,
        'asc',
        false
      );
      if (
        uiState.songPickerFolderKey !== 'all' &&
        !folders.some((f) => f.key === uiState.songPickerFolderKey)
      ) {
        uiState.songPickerFolderKey = 'all';
      }
      if (uiState.songPickerFolderKey !== 'all') {
        const targetFolder = folders.find((f) => f.key === uiState.songPickerFolderKey);
        displayedSongs = targetFolder ? targetFolder.songs : [];
      }
    }
    const shown = displayedSongs.slice(0, 150);
    const renderYaneuraBadge = (s) => {
      if (!s?.isYaneura) return '';
      const ybLabel = s.yaneuraBadge?.label || tr('common.yaneuraReason');
      const ybColor = s.yaneuraBadge?.color || '#c084fc';
      return `<span class="cb-yaneura-badge" style="--yb-color:${escapeHtml(ybColor)}">${escapeHtml(ybLabel)}</span>`;
    };
    const renderLvBadges = (s, compactInline = false) => {
      if (isLevelMode) {
        const md = getPickerLevelMatchedDiff(s);
        if (!md) return '';
        return `<span class="cb-jacket-lv-badge${md.id === 5 ? ' is-olivier' : ''}${compactInline ? ' is-inline' : ''}" style="--badge-bg:${escapeHtml(md.color || '#a855f7')}">${escapeHtml(md.name)} ${escapeHtml(formatLevelDisplay(getInternalLevel(md)))}</span>`;
      }
      const diffs = [...(s?.difficulties || [])].sort((a, b) => Number(a.id) - Number(b.id));
      if (diffs.length === 0) return '';
      const olivierDiffs = diffs.filter((d) => Number(d.id) === 5);
      const baseDiffs = diffs.filter((d) => Number(d.id) !== 5);
      const renderBadge = (d) =>
        `<span class="cb-mini-lv${d.id === 5 ? ' is-olivier' : ''}" style="--badge-bg:${escapeHtml(d.color || '#a855f7')}">${escapeHtml(formatLevelDisplay(getInternalLevel(d)))}</span>`;
      return `<div class="cb-mini-lv-strip${compactInline ? ' is-inline' : ''}">${
        olivierDiffs.length > 0
          ? `<div class="cb-mini-lv-row is-top">${olivierDiffs.map(renderBadge).join('')}</div>`
          : ''
      }${
        baseDiffs.length > 0
          ? `<div class="cb-mini-lv-row is-bottom">${baseDiffs.map(renderBadge).join('')}</div>`
          : ''
      }</div>`;
    };
    const listHtml =
      shown.length === 0
        ? `<div class="cb-picker-empty">${tr('course.pickerNoSongs')}</div>`
        : uiState.songPickerView === 'jacket'
          ? `<div class="cb-picker-grid">
              ${shown
                .map(
                  (s) => `
                  <button type="button" class="cb-jacket-card" data-choose-song="${escapeHtml(s.id)}" title="${escapeHtml(s.title)}">
                    <div class="cb-jacket-img-wrap">
                      <img class="cb-jacket-img" src="${escapeHtml(s.thumbUrl || s.coverUrl || './app-icon.webp')}" alt="" loading="lazy" />
                      ${renderYaneuraBadge(s)}
                      ${renderLvBadges(s, false)}
                    </div>
                    <strong class="cb-jacket-title">${escapeHtml(s.title)}</strong>
                    <small class="cb-jacket-artist">${escapeHtml(s.artist || '')}</small>
                  </button>
                `
                )
                .join('')}
            </div>`
          : `<div class="cb-picker-list">
              ${shown
                .map(
                  (s) => `
                  <button type="button" class="cb-picker-item" data-choose-song="${escapeHtml(s.id)}">
                    <img class="cb-picker-item-thumb" src="${escapeHtml(s.thumbUrl || s.coverUrl || './app-icon.webp')}" alt="" loading="lazy" />
                    <div class="cb-picker-item-meta">
                      <div class="cb-picker-item-title-row">
                        <strong>${escapeHtml(s.title)}</strong>
                        ${renderYaneuraBadge(s)}
                      </div>
                      <small>${escapeHtml(s.artist || '')}</small>
                    </div>
                    ${renderLvBadges(s, true)}
                  </button>
                `
                )
                .join('')}
            </div>`;
    return { folders, displayedSongs, shown, isLevelMode, listHtml };
  };

  const songPickerHtml =
    uiState.songPickerSlotIdx !== null
      ? (() => {
          const { folders, displayedSongs, shown, isLevelMode, listHtml } = computePickerDisplay();
          const loPct = maxLvOptIdx > 0 ? (uiState.songPickerMinLvIdx / maxLvOptIdx) * 100 : 0;
          const hiPct = maxLvOptIdx > 0 ? (uiState.songPickerMaxLvIdx / maxLvOptIdx) * 100 : 100;
          const levelBarHtml = isLevelMode
            ? `<div class="cb-picker-level-bar">
                <div class="cb-picker-diff-pills">
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === 'all' ? ' active' : ''}" data-picker-diff="all">${tr('filter.all')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === '1' ? ' active' : ''}" data-picker-diff="1">NORMAL</button>
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === '2' ? ' active' : ''}" data-picker-diff="2">HARD</button>
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === '3' ? ' active' : ''}" data-picker-diff="3">EXTRA</button>
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === '4' ? ' active' : ''}" data-picker-diff="4">STELLA</button>
                  <button type="button" class="ctx-pill${uiState.songPickerDiff === '5' ? ' active' : ''}" data-picker-diff="5">OLIVIER</button>
                </div>
                <div class="cb-picker-range-row">
                  <select id="selPickerMinLv" class="level-select-input cb-range-sel" aria-label="${escapeHtml(tr('course.pickerMinLv'))}">
                    ${pickerLevelOpts.map((o, i) => `<option value="${i}"${i === uiState.songPickerMinLvIdx ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                  </select>
                  <div class="cb-dual-range" style="--range-lo:${loPct.toFixed(1)}%;--range-hi:${hiPct.toFixed(1)}%;">
                    <div class="cb-dual-track"><div class="cb-dual-fill"></div></div>
                    <input id="rngPickerMinLv" type="range" min="0" max="${maxLvOptIdx}" step="1" value="${uiState.songPickerMinLvIdx}" aria-label="${escapeHtml(tr('course.pickerMinLv'))}" />
                    <input id="rngPickerMaxLv" type="range" min="0" max="${maxLvOptIdx}" step="1" value="${uiState.songPickerMaxLvIdx}" aria-label="${escapeHtml(tr('course.pickerMaxLv'))}" />
                  </div>
                  <select id="selPickerMaxLv" class="level-select-input cb-range-sel" aria-label="${escapeHtml(tr('course.pickerMaxLv'))}">
                    ${pickerLevelOpts.map((o, i) => `<option value="${i}"${i === uiState.songPickerMaxLvIdx ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
                  </select>
                </div>
              </div>`
            : '';

          return `
            <div class="cb-song-picker">
              <div class="cb-picker-head">
                <input id="inpCourseSongSearch" type="search" value="${escapeHtml(uiState.songPickerQuery)}" placeholder="${escapeHtml(tr('course.searchSong'))}" />
                <div class="cb-picker-view-seg">
                  <button type="button" class="ctx-pill${uiState.songPickerView === 'jacket' ? ' active' : ''}" data-picker-view="jacket">${tr('course.pickerViewJacket')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerView === 'list' ? ' active' : ''}" data-picker-view="list">${tr('course.pickerViewList')}</button>
                </div>
                <button type="button" id="btnCloseSongPicker" class="mini-reset-btn">${tr('common.close')}</button>
              </div>
              <div class="cb-picker-filter-row">
                <div class="folder-group-pills">
                  <button type="button" class="ctx-pill${uiState.songPickerCat === 'all' ? ' active' : ''}" data-picker-cat="all">${tr('course.pickerCatAll')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerCat === 'sirius' ? ' active' : ''}" data-picker-cat="sirius">${tr('lobby.catSirius')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerCat === 'yaneura' ? ' active' : ''}" data-picker-cat="yaneura">ヤネウラ</button>
                  ${appState.localSongs.length ? `<button type="button" class="ctx-pill${uiState.songPickerCat === 'local' ? ' active' : ''}" data-picker-cat="local">${tr('course.pickerCatLocal')}</button>` : ''}
                </div>
                <span id="cbPickerCount" class="cb-picker-count tnum">${tr('course.pickerShowingCount', { shown: shown.length, total: displayedSongs.length })}</span>
              </div>
              <div class="cb-picker-filter-row">
                <div class="folder-group-pills">
                  <button type="button" class="ctx-pill${uiState.songPickerFolderBy === 'none' ? ' active' : ''}" data-picker-folderby="none">${tr('course.pickerFolderNone')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerFolderBy === 'level' ? ' active' : ''}" data-picker-folderby="level">${tr('lobby.folderLevel')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerFolderBy === 'troupe' ? ' active' : ''}" data-picker-folderby="troupe">${tr('lobby.folderTroupe')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerFolderBy === 'coverType' ? ' active' : ''}" data-picker-folderby="coverType">${tr('lobby.folderType')}</button>
                  <button type="button" class="ctx-pill${uiState.songPickerFolderBy === 'bookmark' ? ' active' : ''}" data-picker-folderby="bookmark">${tr('lobby.folderBookmark')}</button>
                </div>
              </div>
              ${levelBarHtml}
              ${
                !isLevelMode && uiState.songPickerFolderBy !== 'none' && folders.length > 0
                  ? `<div class="cb-picker-folder-chips">
                      <button type="button" class="ctx-pill${uiState.songPickerFolderKey === 'all' ? ' active' : ''}" data-picker-folder="${escapeHtml('all')}">${tr('filter.all')}</button>
                      ${folders
                        .map(
                          (f) => `
                          <button type="button" class="ctx-pill${uiState.songPickerFolderKey === f.key ? ' active' : ''}" data-picker-folder="${escapeHtml(f.key)}">
                            <span class="cb-folder-dot" style="background:${escapeHtml(f.color || '#94a3b8')}"></span>
                            <span>${escapeHtml(f.title)} (${f.songs.length})</span>
                          </button>
                        `
                        )
                        .join('')}
                    </div>`
                  : ''
              }
              <div id="cbPickerResults">${listHtml}</div>
            </div>
          `;
        })()
      : '';

  body.innerHTML = `
    <div class="cb-wrap">
      <div class="cb-form-grid">
        <label class="cb-field">
          <span>${tr('course.fieldName')}</span>
          <input id="cbTitle" type="text" maxlength="40" value="${escapeHtml(d.title)}" placeholder="My Custom Course" />
        </label>
        <label class="cb-field">
          <span>${tr('course.fieldAuthor')}</span>
          <input id="cbAuthor" type="text" maxlength="24" value="${escapeHtml(d.author)}" />
        </label>
      </div>

      <div class="cb-section">
        <div class="cb-sec-head">
          <strong>${tr('course.tracksLabel')} (${d.tracks.length}/4)</strong>
          ${
            d.tracks.length < 4
              ? `<div class="cb-sec-btns">
                  <button type="button" id="btnAddTrackSlot" class="mini-reset-btn">+ ${tr('course.addTrack')}</button>
                  <button type="button" id="btnAddRandomSlot" class="mini-reset-btn">+ ${tr('course.addRandomTrack')}</button>
                </div>`
              : ''
          }
        </div>
        <div class="cb-slots">${slotsHtml}</div>
        ${songPickerHtml}
      </div>

      <div class="cb-section">
        <strong>${tr('course.lifeRulesLabel')}</strong>
        <div class="cb-life-grid">
          <label class="cb-field">
            <span>${tr('course.initialLife')} <small class="cb-range-hint">1~9999</small></span>
            <input id="cbInitLife" type="number" min="1" max="9999" step="10" value="${lr.initialLife}" />
          </label>
          <label class="cb-field">
            <span>${tr('course.damagePreset')}</span>
            <select id="cbDmgPreset" class="level-select-input">
              <option value="course_normal"${lr.damagePreset === 'course_normal' ? ' selected' : ''}>${tr('course.presetNormal')}</option>
              <option value="course_hot"${lr.damagePreset === 'course_hot' ? ' selected' : ''}>${tr('course.presetHot')}</option>
              <option value="standard"${lr.damagePreset === 'standard' ? ' selected' : ''}>${tr('course.presetStandard')}</option>
              <option value="sudden_death"${lr.damagePreset === 'sudden_death' ? ' selected' : ''}>${tr('course.presetSuddenDeath')}</option>
              <option value="custom"${lr.damagePreset === 'custom' ? ' selected' : ''}>${tr('course.presetCustom')}</option>
            </select>
          </label>
          <label class="cb-field">
            <span>${tr('course.trackClearRecovery')} <small class="cb-range-hint">-9999~+9999</small></span>
            <input id="cbTrackClearRecovery" type="number" min="-9999" max="9999" value="${lr.trackClearRecovery || 0}" />
          </label>
        </div>
        <div class="cb-life-signed-grid">
          <label class="cb-signed-cell"><span class="jt-pp">PERFECT+</span><input id="cbDmgPP" type="number" min="-9999" max="9999" value="${dmg.perfectPlus ?? 0}" /></label>
          <label class="cb-signed-cell"><span class="jt-p">PERFECT</span><input id="cbDmgP" type="number" min="-9999" max="9999" value="${dmg.perfect ?? 0}" /></label>
          <label class="cb-signed-cell"><span class="jt-gr">GREAT</span><input id="cbDmgGreat" type="number" min="-9999" max="9999" value="${dmg.great ?? -1}" /></label>
          <label class="cb-signed-cell"><span class="jt-go">GOOD</span><input id="cbDmgGood" type="number" min="-9999" max="9999" value="${dmg.good ?? -2}" /></label>
          <label class="cb-signed-cell"><span class="jt-b">BAD</span><input id="cbDmgBad" type="number" min="-9999" max="9999" value="${dmg.bad ?? -3}" /></label>
          <label class="cb-signed-cell"><span class="jt-m">MISS</span><input id="cbDmgMiss" type="number" min="-9999" max="9999" value="${dmg.miss ?? -3}" /></label>
        </div>
        <p class="cb-life-hint">${tr('course.lifeDeltaHint')}</p>
      </div>

      <div class="cb-section">
        <strong>${tr('course.forcedOptsLabel')}</strong>
        ${(() => {
          const playCount = [
            fo.Mirror !== undefined,
            fo.SplitRandom !== undefined,
            fo.NoteSpeed !== undefined,
            fo.Speed !== undefined,
            fo.NoteThickness !== undefined,
          ].filter(Boolean).length;
          const visualCount = [
            fo.Hidden !== undefined,
            fo.StageOpacity !== undefined,
            fo.FastSlowDisplayMode !== undefined,
            fo.JudgeType !== undefined,
            fo.FastSlowScale !== undefined,
            fo.FastSlowPosY !== undefined,
            fo.FastSlowRotation !== undefined,
            fo.VisibleJudgments !== undefined || fo.ShowJudgeText !== undefined,
            fo.JudgeTextScale !== undefined,
            fo.JudgeTextPosY !== undefined,
            fo.JudgeTextRotation !== undefined,
          ].filter(Boolean).length;
          const timingCount = [
            fo.AudioOffsetMs !== undefined,
            fo.VideoOffsetMs !== undefined,
            fo.JudgeOffsetMs !== undefined,
          ].filter(Boolean).length;
          const vj = fo.VisibleJudgments || {};
          const judgeDefs = [
            { key: 'perfectPlus', label: 'PERFECT+', cls: 'jt-pp' },
            { key: 'perfect', label: 'PERFECT', cls: 'jt-p' },
            { key: 'great', label: 'GREAT', cls: 'jt-gr' },
            { key: 'good', label: 'GOOD', cls: 'jt-go' },
            { key: 'bad', label: 'BAD', cls: 'jt-b' },
            { key: 'miss', label: 'MISS', cls: 'jt-m' },
          ];
          const getJudgeTriState = (key) => {
            if (typeof vj[key] === 'boolean') return vj[key] ? 'on' : 'off';
            if (typeof fo.ShowJudgeText === 'boolean') return fo.ShowJudgeText ? 'on' : 'off';
            return 'unset';
          };
          const playOpen = uiState.openOptGroups.play || playCount > 0;
          const visualOpen = uiState.openOptGroups.visual || visualCount > 0;
          const timingOpen = uiState.openOptGroups.timing || timingCount > 0;
          return `
            <details class="cb-opt-group" data-opt-group="play"${playOpen ? ' open' : ''}>
              <summary class="cb-opt-group-summary">
                <span class="cb-opt-group-title">${tr('course.optGroupPlay')}</span>
                <span class="cb-opt-group-right">
                  <button type="button" class="cb-opt-group-reset" data-reset-opt-group="play"${playCount === 0 ? ' disabled' : ''}>${tr('common.reset')}</button>
                  <span class="cb-opt-group-badge tnum${playCount > 0 ? ' is-active' : ''}">${playCount > 0 ? tr('course.optActiveCount', { n: playCount }) : tr('course.noForce')}</span>
                </span>
              </summary>
              <div class="cb-forced-grid">
                <label class="cb-field">
                  <span>MIRROR</span>
                  <select id="cbForceMirror" class="level-select-input">
                    <option value="none"${fo.Mirror === undefined ? ' selected' : ''}>${tr('course.noForce')}</option>
                    <option value="on"${fo.Mirror === true ? ' selected' : ''}>ON</option>
                    <option value="off"${fo.Mirror === false ? ' selected' : ''}>OFF</option>
                  </select>
                </label>
                <label class="cb-field">
                  <span>SPLIT RANDOM</span>
                  <select id="cbForceSplit" class="level-select-input">
                    <option value="none"${fo.SplitRandom === undefined ? ' selected' : ''}>${tr('course.noForce')}</option>
                    <option value="on"${fo.SplitRandom === true ? ' selected' : ''}>ON</option>
                    <option value="off"${fo.SplitRandom === false ? ' selected' : ''}>OFF</option>
                  </select>
                </label>
                <label class="cb-field">
                  <span>NOTE SPEED <small class="cb-range-hint">1~25</small></span>
                  <input id="cbForceNoteSpeed" type="number" min="1" max="25" step="0.5" placeholder="-" value="${fo.NoteSpeed !== undefined ? fo.NoteSpeed : ''}" />
                </label>
                <label class="cb-field">
                  <span>SONG SPEED (×) <small class="cb-range-hint">0.5~2.0</small></span>
                  <input id="cbForceSpeed" type="number" min="0.5" max="2.0" step="0.05" placeholder="-" value="${fo.Speed !== undefined ? fo.Speed : ''}" />
                </label>
                <label class="cb-field">
                  <span>${tr('course.forceNoteThickness')} <small class="cb-range-hint">1~10</small></span>
                  <input id="cbForceNoteThickness" type="number" min="1" max="10" step="0.5" placeholder="-" value="${fo.NoteThickness !== undefined ? fo.NoteThickness : ''}" />
                </label>
              </div>
            </details>

            <details class="cb-opt-group" data-opt-group="visual"${visualOpen ? ' open' : ''}>
              <summary class="cb-opt-group-summary">
                <span class="cb-opt-group-title">${tr('course.optGroupVisual')}</span>
                <span class="cb-opt-group-right">
                  <button type="button" class="cb-opt-group-reset" data-reset-opt-group="visual"${visualCount === 0 ? ' disabled' : ''}>${tr('common.reset')}</button>
                  <span class="cb-opt-group-badge tnum${visualCount > 0 ? ' is-active' : ''}">${visualCount > 0 ? tr('course.optActiveCount', { n: visualCount }) : tr('course.noForce')}</span>
                </span>
              </summary>
              <div class="cb-forced-grid">
                <label class="cb-field">
                  <span>HIDDEN (%) <small class="cb-range-hint">0~85%</small></span>
                  <input id="cbForceHidden" type="number" min="0" max="85" step="5" placeholder="-" value="${fo.Hidden !== undefined ? Math.round(fo.Hidden * 100) : ''}" />
                </label>
                <label class="cb-field">
                  <span>${tr('course.forceStageOpacity')} <small class="cb-range-hint">0~100%</small></span>
                  <input id="cbForceStageOpacity" type="number" min="0" max="100" step="5" placeholder="-" value="${fo.StageOpacity !== undefined ? Math.round(fo.StageOpacity * 100) : ''}" />
                </label>
              </div>

              <div class="cb-forced-subblock">
                <div class="cb-forced-subhead">FAST / SLOW</div>
                <div class="cb-forced-grid">
                  <label class="cb-field">
                    <span>${tr('course.forceFastSlow')}</span>
                    <select id="cbForceFastSlow" class="level-select-input">
                      <option value="none"${!fo.FastSlowDisplayMode ? ' selected' : ''}>${tr('course.noForce')}</option>
                      <option value="off"${fo.FastSlowDisplayMode === 'none' ? ' selected' : ''}>${tr('course.fsOff')}</option>
                      <option value="text"${fo.FastSlowDisplayMode === 'text' ? ' selected' : ''}>${tr('course.fsText')}</option>
                      <option value="ms"${fo.FastSlowDisplayMode === 'ms' ? ' selected' : ''}>${tr('course.fsMs')}</option>
                      <option value="both"${fo.FastSlowDisplayMode === 'both' ? ' selected' : ''}>${tr('course.fsBoth')}</option>
                    </select>
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceJudgeType')}</span>
                    <select id="cbForceJudgeType" class="level-select-input">
                      <option value="none"${fo.JudgeType === undefined ? ' selected' : ''}>${tr('course.noForce')}</option>
                      <option value="0"${fo.JudgeType === 0 ? ' selected' : ''}>${tr('course.judgeType0')}</option>
                      <option value="1"${fo.JudgeType === 1 ? ' selected' : ''}>${tr('course.judgeType1')}</option>
                      <option value="2"${fo.JudgeType === 2 ? ' selected' : ''}>OFF</option>
                    </select>
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceFsScale')} <small class="cb-range-hint">0.1~3.0</small></span>
                    <input id="cbForceFsScale" type="number" min="0.1" max="3.0" step="0.1" placeholder="-" value="${fo.FastSlowScale !== undefined ? fo.FastSlowScale : ''}" />
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceFsPosY')} <small class="cb-range-hint">-15~100%</small></span>
                    <input id="cbForceFsPosY" type="number" min="-15" max="100" step="1" placeholder="-" value="${fo.FastSlowPosY !== undefined ? fo.FastSlowPosY : ''}" />
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceFsRot')} <small class="cb-range-hint">-180~180°</small></span>
                    <input id="cbForceFsRot" type="number" min="-180" max="180" step="5" placeholder="-" value="${fo.FastSlowRotation !== undefined ? fo.FastSlowRotation : ''}" />
                  </label>
                </div>
              </div>

              <div class="cb-forced-subblock">
                <div class="cb-forced-subhead">
                  <span>${tr('course.forceJudgeText')}</span>
                  ${(() => {
                    const allJudgesOn = judgeDefs.every((jd) => getJudgeTriState(jd.key) === 'on');
                    return `<div class="cb-judge-bulk-btns">
                      <button type="button" class="mini-reset-btn" data-judge-bulk="${allJudgesOn ? 'off' : 'on'}">${allJudgesOn ? tr('course.allOff') : tr('course.allOn')}</button>
                      <button type="button" class="mini-reset-btn" data-judge-bulk="unset">${tr('course.clearForce')}</button>
                    </div>`;
                  })()}
                </div>
                <div class="cb-judge-tri-row">
                  ${judgeDefs
                    .map((jd) => {
                      const st = getJudgeTriState(jd.key);
                      const stateTxt = st === 'on' ? 'ON' : st === 'off' ? 'OFF' : '-';
                      return `<button type="button" class="cb-judge-tri-pill is-${st}" data-judge-tri="${jd.key}" data-tri-state="${st}"><span class="${jd.cls}">${jd.label}</span><strong class="cb-judge-tri-state tnum">${stateTxt}</strong></button>`;
                    })
                    .join('')}
                </div>
                <small class="cb-judge-tri-hint">${tr('course.judgeTriHint')}</small>
                <div class="cb-forced-grid">
                  <label class="cb-field">
                    <span>${tr('course.forceJudgeScale')} <small class="cb-range-hint">0.1~3.0</small></span>
                    <input id="cbForceJudgeScale" type="number" min="0.1" max="3.0" step="0.1" placeholder="-" value="${fo.JudgeTextScale !== undefined ? fo.JudgeTextScale : ''}" />
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceJudgePosY')} <small class="cb-range-hint">-15~100%</small></span>
                    <input id="cbForceJudgePosY" type="number" min="-15" max="100" step="1" placeholder="-" value="${fo.JudgeTextPosY !== undefined ? fo.JudgeTextPosY : ''}" />
                  </label>
                  <label class="cb-field">
                    <span>${tr('course.forceJudgeRot')} <small class="cb-range-hint">-180~180°</small></span>
                    <input id="cbForceJudgeRot" type="number" min="-180" max="180" step="5" placeholder="-" value="${fo.JudgeTextRotation !== undefined ? fo.JudgeTextRotation : ''}" />
                  </label>
                </div>
              </div>
            </details>

            <details class="cb-opt-group" data-opt-group="timing"${timingOpen ? ' open' : ''}>
              <summary class="cb-opt-group-summary">
                <span class="cb-opt-group-title">${tr('course.optGroupTiming')}</span>
                <span class="cb-opt-group-right">
                  <button type="button" class="cb-opt-group-reset" data-reset-opt-group="timing"${timingCount === 0 ? ' disabled' : ''}>${tr('common.reset')}</button>
                  <span class="cb-opt-group-badge tnum${timingCount > 0 ? ' is-active' : ''}">${timingCount > 0 ? tr('course.optActiveCount', { n: timingCount }) : tr('course.noForce')}</span>
                </span>
              </summary>
              <div class="cb-forced-grid">
                <label class="cb-field">
                  <span>${tr('course.forceAudioOffset')} <small class="cb-range-hint">-300~+300</small></span>
                  <input id="cbForceAudioOffset" type="number" min="-300" max="300" step="5" placeholder="-" value="${fo.AudioOffsetMs !== undefined ? fo.AudioOffsetMs : ''}" />
                </label>
                <label class="cb-field">
                  <span>${tr('course.forceVideoOffset')} <small class="cb-range-hint">-300~+300</small></span>
                  <input id="cbForceVideoOffset" type="number" min="-300" max="300" step="5" placeholder="-" value="${fo.VideoOffsetMs !== undefined ? fo.VideoOffsetMs : ''}" />
                </label>
                <label class="cb-field">
                  <span>${tr('course.forceJudgeOffset')} <small class="cb-range-hint">-150~+150</small></span>
                  <input id="cbForceJudgeOffset" type="number" min="-150" max="150" step="5" placeholder="-" value="${fo.JudgeOffsetMs !== undefined ? fo.JudgeOffsetMs : ''}" />
                </label>
              </div>
            </details>
          `;
        })()}
      </div>

      ${uiState.builderError ? `<div class="cb-validation-alert" role="alert">${escapeHtml(uiState.builderError)}</div>` : ''}
    </div>
  `;
  const footerActions = setCourseModalFooterActions(
    `<button type="button" id="btnSaveCustomCourse" class="primary-btn">${tr('course.saveCourse')}</button>`
  );

  const syncDraftFromInputs = ({ applyPreset = false } = {}) => {
    d.title = body.querySelector('#cbTitle')?.value || '';
    d.author = body.querySelector('#cbAuthor')?.value || 'Player';
    const initRaw = Number(body.querySelector('#cbInitLife')?.value);
    d.lifeRules.initialLife = Number.isFinite(initRaw) && initRaw >= 1 ? Math.round(initRaw) : 300;
    d.lifeRules.trackClearRecovery = Math.round(Number(body.querySelector('#cbTrackClearRecovery')?.value) || 0);
    const preset = body.querySelector('#cbDmgPreset')?.value || 'course_normal';
    d.lifeRules.damagePreset = preset;

    if (applyPreset && preset !== 'custom' && COURSE_GAUGE_PRESETS[preset]) {
      d.lifeRules.damage = { ...COURSE_GAUGE_PRESETS[preset].damage };
    } else {
      d.lifeRules.damage = {
        perfectPlus: Math.round(Number(body.querySelector('#cbDmgPP')?.value) || 0),
        perfect: Math.round(Number(body.querySelector('#cbDmgP')?.value) || 0),
        great: Math.round(Number(body.querySelector('#cbDmgGreat')?.value) || 0),
        good: Math.round(Number(body.querySelector('#cbDmgGood')?.value) || 0),
        bad: Math.round(Number(body.querySelector('#cbDmgBad')?.value) || 0),
        miss: Math.round(Number(body.querySelector('#cbDmgMiss')?.value) || 0),
        missTick: Math.round(Number(body.querySelector('#cbDmgMiss')?.value) || 0),
      };
    }

    const nextFo = {};
    const mVal = body.querySelector('#cbForceMirror')?.value;
    if (mVal === 'on') nextFo.Mirror = true;
    else if (mVal === 'off') nextFo.Mirror = false;
    const sVal = body.querySelector('#cbForceSplit')?.value;
    if (sVal === 'on') nextFo.SplitRandom = true;
    else if (sVal === 'off') nextFo.SplitRandom = false;
    const nsRaw = body.querySelector('#cbForceNoteSpeed')?.value;
    if (nsRaw !== '' && nsRaw !== undefined) nextFo.NoteSpeed = Number(nsRaw);
    const spRaw = body.querySelector('#cbForceSpeed')?.value;
    if (spRaw !== '' && spRaw !== undefined) nextFo.Speed = Number(spRaw);
    const ntRaw = body.querySelector('#cbForceNoteThickness')?.value;
    if (ntRaw !== '' && ntRaw !== undefined) nextFo.NoteThickness = Number(ntRaw);
    const hRaw = body.querySelector('#cbForceHidden')?.value;
    if (hRaw !== '' && hRaw !== undefined) nextFo.Hidden = Number(hRaw) / 100;
    const soRaw = body.querySelector('#cbForceStageOpacity')?.value;
    if (soRaw !== '' && soRaw !== undefined) nextFo.StageOpacity = Number(soRaw) / 100;
    const fsVal = body.querySelector('#cbForceFastSlow')?.value;
    if (fsVal === 'off') nextFo.FastSlowDisplayMode = 'none';
    else if (fsVal === 'text' || fsVal === 'ms' || fsVal === 'both') nextFo.FastSlowDisplayMode = fsVal;
    const jtTypeRaw = body.querySelector('#cbForceJudgeType')?.value;
    if (jtTypeRaw === '0' || jtTypeRaw === '1' || jtTypeRaw === '2') {
      nextFo.JudgeType = Number(jtTypeRaw);
    }
    const fsScaleRaw = body.querySelector('#cbForceFsScale')?.value;
    if (fsScaleRaw !== '' && fsScaleRaw !== undefined) nextFo.FastSlowScale = Number(fsScaleRaw);
    const fsPosYRaw = body.querySelector('#cbForceFsPosY')?.value;
    if (fsPosYRaw !== '' && fsPosYRaw !== undefined) nextFo.FastSlowPosY = Number(fsPosYRaw);
    const fsRotRaw = body.querySelector('#cbForceFsRot')?.value;
    if (fsRotRaw !== '' && fsRotRaw !== undefined) nextFo.FastSlowRotation = Number(fsRotRaw);

    const nextVj = {};
    body.querySelectorAll('[data-judge-tri]').forEach((btn) => {
      const k = btn.dataset.judgeTri;
      const st = btn.dataset.triState;
      if (st === 'on') nextVj[k] = true;
      else if (st === 'off') nextVj[k] = false;
    });
    if (Object.keys(nextVj).length > 0) nextFo.VisibleJudgments = nextVj;

    const jScaleRaw = body.querySelector('#cbForceJudgeScale')?.value;
    if (jScaleRaw !== '' && jScaleRaw !== undefined) nextFo.JudgeTextScale = Number(jScaleRaw);
    const jPosYRaw = body.querySelector('#cbForceJudgePosY')?.value;
    if (jPosYRaw !== '' && jPosYRaw !== undefined) nextFo.JudgeTextPosY = Number(jPosYRaw);
    const jRotRaw = body.querySelector('#cbForceJudgeRot')?.value;
    if (jRotRaw !== '' && jRotRaw !== undefined) nextFo.JudgeTextRotation = Number(jRotRaw);

    const aoRaw = body.querySelector('#cbForceAudioOffset')?.value;
    if (aoRaw !== '' && aoRaw !== undefined) nextFo.AudioOffsetMs = Number(aoRaw);
    const voRaw = body.querySelector('#cbForceVideoOffset')?.value;
    if (voRaw !== '' && voRaw !== undefined) nextFo.VideoOffsetMs = Number(voRaw);
    const joRaw = body.querySelector('#cbForceJudgeOffset')?.value;
    if (joRaw !== '' && joRaw !== undefined) nextFo.JudgeOffsetMs = Number(joRaw);
    d.forcedOptions = normalizeForcedOptions(nextFo);
  };

  const refreshOptGroupBadgesInPlace = () => {
    const foNow = d.forcedOptions || {};
    const counts = {
      play: [
        foNow.Mirror !== undefined,
        foNow.SplitRandom !== undefined,
        foNow.NoteSpeed !== undefined,
        foNow.Speed !== undefined,
        foNow.NoteThickness !== undefined,
      ].filter(Boolean).length,
      visual: [
        foNow.Hidden !== undefined,
        foNow.StageOpacity !== undefined,
        foNow.FastSlowDisplayMode !== undefined,
        foNow.JudgeType !== undefined,
        foNow.FastSlowScale !== undefined,
        foNow.FastSlowPosY !== undefined,
        foNow.FastSlowRotation !== undefined,
        foNow.VisibleJudgments !== undefined || foNow.ShowJudgeText !== undefined,
        foNow.JudgeTextScale !== undefined,
        foNow.JudgeTextPosY !== undefined,
        foNow.JudgeTextRotation !== undefined,
      ].filter(Boolean).length,
      timing: [
        foNow.AudioOffsetMs !== undefined,
        foNow.VideoOffsetMs !== undefined,
        foNow.JudgeOffsetMs !== undefined,
      ].filter(Boolean).length,
    };
    for (const grp of ['play', 'visual', 'timing']) {
      const det = body.querySelector(`.cb-opt-group[data-opt-group="${grp}"]`);
      if (!det) continue;
      const n = counts[grp];
      const badge = det.querySelector('.cb-opt-group-badge');
      const resetBtn = det.querySelector('.cb-opt-group-reset');
      if (badge) {
        badge.textContent = n > 0 ? tr('course.optActiveCount', { n }) : tr('course.noForce');
        badge.classList.toggle('is-active', n > 0);
      }
      if (resetBtn) {
        resetBtn.disabled = n === 0;
      }
    }
  };

  body.querySelectorAll('.cb-opt-group select, .cb-opt-group input').forEach((ctrl) => {
    const onOptChange = () => {
      syncDraftFromInputs();
      refreshOptGroupBadgesInPlace();
    };
    ctrl.addEventListener('change', onOptChange);
    ctrl.addEventListener('input', onOptChange);
  });

  body.querySelectorAll('.cb-opt-group').forEach((det) => {
    det.addEventListener('toggle', () => {
      const key = det.dataset.optGroup;
      if (key) uiState.openOptGroups[key] = det.open;
    });
  });

  body.querySelectorAll('[data-reset-opt-group]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      syncDraftFromInputs();
      const grp = btn.dataset.resetOptGroup;
      const foNext = { ...(d.forcedOptions || {}) };
      if (grp === 'play') {
        delete foNext.Mirror;
        delete foNext.SplitRandom;
        delete foNext.NoteSpeed;
        delete foNext.Speed;
        delete foNext.NoteThickness;
      } else if (grp === 'visual') {
        delete foNext.Hidden;
        delete foNext.StageOpacity;
        delete foNext.FastSlowDisplayMode;
        delete foNext.JudgeType;
        delete foNext.FastSlowScale;
        delete foNext.FastSlowPosY;
        delete foNext.FastSlowRotation;
        delete foNext.VisibleJudgments;
        delete foNext.ShowJudgeText;
        delete foNext.JudgeTextScale;
        delete foNext.JudgeTextPosY;
        delete foNext.JudgeTextRotation;
      } else if (grp === 'timing') {
        delete foNext.AudioOffsetMs;
        delete foNext.VideoOffsetMs;
        delete foNext.JudgeOffsetMs;
      }
      d.forcedOptions = normalizeForcedOptions(foNext);
      uiState.openOptGroups[grp] = true;
      renderCustomBuilderModal();
    });
  });

  body.querySelectorAll('[data-judge-tri]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cur = btn.dataset.triState;
      const next = cur === 'unset' ? 'on' : cur === 'on' ? 'off' : 'unset';
      btn.dataset.triState = next;
      uiState.openOptGroups.visual = true;
      syncDraftFromInputs();
      renderCustomBuilderModal();
    });
  });

  body.querySelectorAll('[data-judge-bulk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.judgeBulk;
      body.querySelectorAll('[data-judge-tri]').forEach((triBtn) => {
        triBtn.dataset.triState = mode;
      });
      uiState.openOptGroups.visual = true;
      syncDraftFromInputs();
      renderCustomBuilderModal();
    });
  });

  body.querySelector('#cbDmgPreset')?.addEventListener('change', () => {
    syncDraftFromInputs({ applyPreset: true });
    renderCustomBuilderModal();
  });
  body.querySelectorAll('.cb-life-signed-grid input').forEach((inp) => {
    inp.addEventListener('input', () => {
      d.lifeRules.damagePreset = 'custom';
      const sel = body.querySelector('#cbDmgPreset');
      if (sel) sel.value = 'custom';
    });
  });

  body.querySelector('#btnAddTrackSlot')?.addEventListener('click', () => {
    syncDraftFromInputs();
    uiState.builderError = '';
    if (d.tracks.length < 4) {
      uiState.songPickerSlotIdx = 'add';
      renderCustomBuilderModal();
    }
  });
  body.querySelector('#btnAddRandomSlot')?.addEventListener('click', () => {
    syncDraftFromInputs();
    uiState.builderError = '';
    if (d.tracks.length < 4) {
      d.tracks.push({
        isRandom: true,
        songId: null,
        randomRule: {
          source: 'sirius',
          folderValue: '',
          folderLabel: '',
          songIds: [],
          difficulty: '4',
          minLevel: 25,
          maxLevel: 30,
        },
      });
      renderCustomBuilderModal();
    }
  });

  body.querySelectorAll('[data-slot-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      const idx = Number(btn.dataset.slotIdx);
      const mode = btn.dataset.slotMode;
      if (!d.tracks[idx]) return;
      if (mode === 'random' && !d.tracks[idx].isRandom) {
        d.tracks[idx] = {
          isRandom: true,
          songId: null,
          randomRule: {
            source: 'sirius',
            folderValue: '',
            folderLabel: '',
            songIds: [],
            difficulty: '4',
            minLevel: 25,
            maxLevel: 30,
          },
        };
        if (uiState.songPickerSlotIdx === idx) uiState.songPickerSlotIdx = null;
        renderCustomBuilderModal();
      } else if (mode === 'fixed' && d.tracks[idx].isRandom) {
        const s = appState.siriusSongs[0] || appState.yaneuraSongs[0];
        const df = s?.difficulties?.[Math.min(2, (s?.difficulties?.length || 1) - 1)] || s?.difficulties?.[0];
        if (s && df) {
          d.tracks[idx] = {
            isRandom: false,
            songId: s.id,
            musicId: s.musicId || null,
            diffId: df.id,
            title: s.title,
            diffName: df.name,
            level: df.level,
          };
        }
        uiState.songPickerSlotIdx = idx;
        renderCustomBuilderModal();
      }
    });
  });

  body.querySelectorAll('[data-rand-source]').forEach((sel) => {
    sel.addEventListener('change', () => {
      syncDraftFromInputs();
      const idx = Number(sel.dataset.randSource);
      const rr = d.tracks[idx]?.randomRule;
      if (!rr) return;
      rr.source = sel.value;
      const opts = getRandomFolderOptionsForSource(rr.source);
      rr.folderValue = opts[0]?.value || '';
      rr.folderLabel = opts[0]?.label || '';
      if (rr.source === 'bookmark') {
        const bm = bmFolders.find((f) => f.id === rr.folderValue);
        rr.songIds = bm ? [...bm.songIds] : [];
      } else {
        rr.songIds = [];
      }
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-rand-folder]').forEach((sel) => {
    sel.addEventListener('change', () => {
      syncDraftFromInputs();
      const idx = Number(sel.dataset.randFolder);
      const rr = d.tracks[idx]?.randomRule;
      if (!rr) return;
      const opts = getRandomFolderOptionsForSource(rr.source);
      const found = opts.find((o) => o.value === sel.value);
      rr.folderValue = sel.value;
      rr.folderLabel = found?.label || sel.value;
      if (rr.source === 'bookmark') {
        const bm = bmFolders.find((f) => f.id === rr.folderValue);
        rr.songIds = bm ? [...bm.songIds] : [];
      }
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-rand-diff]').forEach((sel) => {
    sel.addEventListener('change', () => {
      syncDraftFromInputs();
      const idx = Number(sel.dataset.randDiff);
      if (d.tracks[idx]?.randomRule) {
        d.tracks[idx].randomRule.difficulty = sel.value;
        renderCustomBuilderModal();
      }
    });
  });
  body.querySelectorAll('[data-rand-minlv]').forEach((sel) => {
    sel.addEventListener('change', () => {
      syncDraftFromInputs();
      const idx = Number(sel.dataset.randMinlv);
      const rr = d.tracks[idx]?.randomRule;
      if (!rr) return;
      rr.minLevel = Number(sel.value);
      if (rr.minLevel > rr.maxLevel) rr.maxLevel = rr.minLevel;
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-rand-maxlv]').forEach((sel) => {
    sel.addEventListener('change', () => {
      syncDraftFromInputs();
      const idx = Number(sel.dataset.randMaxlv);
      const rr = d.tracks[idx]?.randomRule;
      if (!rr) return;
      rr.maxLevel = Number(sel.value);
      if (rr.maxLevel < rr.minLevel) rr.minLevel = rr.maxLevel;
      renderCustomBuilderModal();
    });
  });

  body.querySelectorAll('[data-pick-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      uiState.songPickerSlotIdx = Number(btn.dataset.pickSlot);
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-slot-diff]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const idx = Number(sel.dataset.slotDiff);
      const trk = d.tracks[idx];
      const song = getSongById(trk?.songId);
      const df = song?.difficulties?.find((x) => Number(x.id) === Number(sel.value));
      if (trk && df) {
        trk.diffId = df.id;
        trk.diffName = df.name;
        trk.level = df.level;
      }
    });
  });
  body.querySelectorAll('[data-remove-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      d.tracks.splice(Number(btn.dataset.removeSlot), 1);
      uiState.songPickerSlotIdx = null;
      renderCustomBuilderModal();
    });
  });
  body.querySelector('#inpCourseSongSearch')?.addEventListener('input', (e) => {
    syncDraftFromInputs();
    uiState.songPickerQuery = e.target.value;
    renderCustomBuilderModal();
    const inp = document.getElementById('inpCourseSongSearch');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    }
  });
  body.querySelectorAll('[data-picker-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      uiState.songPickerView = btn.dataset.pickerView;
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-picker-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      uiState.songPickerCat = btn.dataset.pickerCat;
      uiState.songPickerFolderKey = 'all';
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-picker-folderby]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      uiState.songPickerFolderBy = btn.dataset.pickerFolderby;
      uiState.songPickerFolderKey = 'all';
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-picker-folder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      uiState.songPickerFolderKey = btn.dataset.pickerFolder;
      renderCustomBuilderModal();
    });
  });
  body.querySelectorAll('[data-picker-diff]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromInputs();
      const nextDiff = btn.dataset.pickerDiff;
      uiState.songPickerDiff = nextDiff;
      const nextOpts = getPickerAvailableLevelOptions(getPickerSongsPool(), nextDiff);
      uiState.songPickerMinLvIdx = 0;
      uiState.songPickerMaxLvIdx = Math.max(0, nextOpts.length - 1);
      renderCustomBuilderModal();
    });
  });

  const bindChooseSongHandlers = (root) => {
    root?.querySelectorAll('[data-choose-song]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDraftFromInputs();
        const song = getSongById(btn.dataset.chooseSong);
        const idx = uiState.songPickerSlotIdx;
        if (song && idx !== null) {
          const df =
            (uiState.songPickerFolderBy === 'level' ? getPickerLevelMatchedDiff(song) : null) ||
            song.difficulties?.[Math.min(2, song.difficulties.length - 1)] ||
            song.difficulties?.[0];
          const nextTrack = {
            isRandom: false,
            songId: song.id,
            musicId: song.musicId || null,
            diffId: df?.id || 3,
            title: song.title,
            diffName: df?.name || 'EXTRA',
            level: df?.level || '',
          };
          if (idx === 'add') {
            if (d.tracks.length < 4) d.tracks.push(nextTrack);
          } else if (d.tracks[idx]) {
            d.tracks[idx] = nextTrack;
          }
        }
        uiState.builderError = '';
        uiState.songPickerSlotIdx = null;
        renderCustomBuilderModal();
      });
    });
  };

  const updatePickerLevelRangeInPlace = (minIdx, maxIdx) => {
    let lo = Math.max(0, Math.min(maxLvOptIdx, Number(minIdx) || 0));
    let hi = Math.max(0, Math.min(maxLvOptIdx, Number(maxIdx) || 0));
    if (lo > hi) [lo, hi] = [hi, lo];
    uiState.songPickerMinLvIdx = lo;
    uiState.songPickerMaxLvIdx = hi;

    const dual = body.querySelector('.cb-dual-range');
    if (dual) {
      const loPct = maxLvOptIdx > 0 ? (lo / maxLvOptIdx) * 100 : 0;
      const hiPct = maxLvOptIdx > 0 ? (hi / maxLvOptIdx) * 100 : 100;
      dual.style.setProperty('--range-lo', `${loPct.toFixed(1)}%`);
      dual.style.setProperty('--range-hi', `${hiPct.toFixed(1)}%`);
    }
    const rngMin = body.querySelector('#rngPickerMinLv');
    const rngMax = body.querySelector('#rngPickerMaxLv');
    const selMin = body.querySelector('#selPickerMinLv');
    const selMax = body.querySelector('#selPickerMaxLv');
    if (rngMin && Number(rngMin.value) !== lo) rngMin.value = String(lo);
    if (rngMax && Number(rngMax.value) !== hi) rngMax.value = String(hi);
    if (selMin && Number(selMin.value) !== lo) selMin.value = String(lo);
    if (selMax && Number(selMax.value) !== hi) selMax.value = String(hi);

    const { displayedSongs, shown, listHtml } = computePickerDisplay();
    const countEl = body.querySelector('#cbPickerCount');
    if (countEl) {
      countEl.textContent = tr('course.pickerShowingCount', {
        shown: shown.length,
        total: displayedSongs.length,
      });
    }
    const resultsEl = body.querySelector('#cbPickerResults');
    if (resultsEl) {
      resultsEl.innerHTML = listHtml;
      bindChooseSongHandlers(resultsEl);
    }
  };

  body.querySelector('#rngPickerMinLv')?.addEventListener('input', (e) => {
    updatePickerLevelRangeInPlace(
      e.target.value,
      Math.max(Number(e.target.value), uiState.songPickerMaxLvIdx)
    );
  });
  body.querySelector('#rngPickerMinLv')?.addEventListener('change', (e) => {
    updatePickerLevelRangeInPlace(
      e.target.value,
      Math.max(Number(e.target.value), uiState.songPickerMaxLvIdx)
    );
  });
  body.querySelector('#rngPickerMaxLv')?.addEventListener('input', (e) => {
    updatePickerLevelRangeInPlace(
      Math.min(uiState.songPickerMinLvIdx, Number(e.target.value)),
      e.target.value
    );
  });
  body.querySelector('#rngPickerMaxLv')?.addEventListener('change', (e) => {
    updatePickerLevelRangeInPlace(
      Math.min(uiState.songPickerMinLvIdx, Number(e.target.value)),
      e.target.value
    );
  });
  body.querySelector('#selPickerMinLv')?.addEventListener('change', (e) => {
    updatePickerLevelRangeInPlace(
      e.target.value,
      Math.max(Number(e.target.value), uiState.songPickerMaxLvIdx)
    );
  });
  body.querySelector('#selPickerMaxLv')?.addEventListener('change', (e) => {
    updatePickerLevelRangeInPlace(
      Math.min(uiState.songPickerMinLvIdx, Number(e.target.value)),
      e.target.value
    );
  });
  body.querySelector('#btnCloseSongPicker')?.addEventListener('click', () => {
    syncDraftFromInputs();
    uiState.songPickerSlotIdx = null;
    renderCustomBuilderModal();
  });
  bindChooseSongHandlers(body);

  const performSaveCustomCourse = () => {
    uiState.builderError = '';
    const saved = normalizeCustomCourse({
      ...d,
      id: uiState.editingCourseId || undefined,
    });
    const idx = appState.customCourses.findIndex((c) => c.id === saved.id);
    if (idx >= 0) appState.customCourses[idx] = saved;
    else appState.customCourses.unshift(saved);
    saveCustomCourses(appState.customCourses);
    uiState.selectedCustomId = saved.id;
    uiState.editingCourseId = null;
    uiState.editingInitialSnap = null;
    els.courseModal?.classList.add('hidden');
    setLaunchStatus(tr('course.savedMsg', { title: saved.title }));
    renderCourseView();
  };

  footerActions?.querySelector('#btnSaveCustomCourse')?.addEventListener('click', () => {
    syncDraftFromInputs();
    if (d.tracks.length === 0) {
      uiState.builderError = tr('course.errMinTrackSave');
      setModalStatus(uiState.builderError, true);
      renderCustomBuilderModal();
      return;
    }
    for (let i = 0; i < d.tracks.length; i++) {
      const trk = d.tracks[i];
      if (trk.isRandom && trk.randomRule) {
        if (trk.randomRule.source === 'bookmark') {
          const bm = bmFolders.find((f) => f.id === trk.randomRule.folderValue);
          if (bm) {
            trk.randomRule.songIds = [...bm.songIds];
            trk.randomRule.folderLabel = bm.name;
          }
        }
        const cands = getRandomRuleCandidates(
          trk.randomRule,
          appState.siriusSongs,
          appState.yaneuraSongs,
          appState.localSongs,
          bmFolders
        );
        if (cands.length === 0) {
          uiState.builderError = tr('course.errRandomEmpty', { n: i + 1 });
          setModalStatus(uiState.builderError, true);
          renderCustomBuilderModal();
          return;
        }
      }
    }
    if (
      uiState.editingCourseId &&
      uiState.editingInitialSnap &&
      JSON.stringify(d) !== uiState.editingInitialSnap &&
      actions.openConfirmModal
    ) {
      actions.openConfirmModal({
        title: tr('optConfirm.title'),
        desc: tr('optConfirm.desc'),
        primaryActions: [
          {
            label: tr('optConfirm.save'),
            className: 'primary-btn',
            onClick: () => performSaveCustomCourse(),
          },
          {
            label: tr('optConfirm.discard'),
            className: 'secondary-btn',
            onClick: () => {
              uiState.editingCourseId = null;
              uiState.editingInitialSnap = null;
              els.courseModal?.classList.add('hidden');
            },
          },
        ],
        subActions: [
          {
            label: tr('optConfirm.back'),
            className: 'ghost-btn',
            onClick: () => {},
          },
        ],
      });
      return;
    }
    performSaveCustomCourse();
  });
}

function renderCourseImportModal() {
  const body = document.getElementById('courseModalBody');
  const titleEl = document.getElementById('courseModalTitle');
  if (!body) return;
  if (titleEl) titleEl.textContent = tr('course.importModalTitle');
  setCourseModalFooterActions('');
  body.innerHTML = `
    <div class="cb-wrap">
      <label class="secondary-btn file-btn">
        <span>${tr('course.importFile')}</span>
        <input type="file" id="inpImportCourseFile" accept=".json,application/json" />
      </label>
      <textarea id="inpImportCourseCode" rows="4" placeholder="${escapeHtml(tr('course.importPlaceholder'))}"></textarea>
      <div class="cb-actions-bar">
        <button type="button" id="btnImportCourseCode" class="primary-btn">${tr('course.importCodeBtn')}</button>
      </div>
    </div>
  `;
  body.querySelector('#inpImportCourseFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const course = importCustomCourseJson(await file.text());
      appState.customCourses.unshift(course);
      saveCustomCourses(appState.customCourses);
      uiState.selectedCustomId = course.id;
      els.courseModal?.classList.add('hidden');
      setLaunchStatus(tr('course.importedMsg', { title: course.title }));
      renderCourseView();
    } catch (err) {
      setModalStatus(err.message, true);
    }
  });
  body.querySelector('#btnImportCourseCode')?.addEventListener('click', () => {
    const val = body.querySelector('#inpImportCourseCode')?.value || '';
    try {
      const course = importCustomCourseJson(val);
      appState.customCourses.unshift(course);
      saveCustomCourses(appState.customCourses);
      uiState.selectedCustomId = course.id;
      els.courseModal?.classList.add('hidden');
      setLaunchStatus(tr('course.importedMsg', { title: course.title }));
      renderCourseView();
    } catch (err) {
      setModalStatus(err.message, true);
    }
  });
}

function openCourseBuilderModal(course = null) {
  uiState.modalMode = 'builder';
  uiState.editingCourseId = course?.id || null;
  uiState.draft = createDraftFromCourse(course);
  uiState.editingInitialSnap = course ? JSON.stringify(uiState.draft) : null;
  uiState.songPickerSlotIdx = null;
  uiState.builderError = '';
  setModalStatus('');
  renderCustomBuilderModal();
  els.courseModal?.classList.remove('hidden');
  requestAnimationFrame(() => actions.refreshAllFastScrollbars?.());
}

function openCourseImportModal() {
  uiState.modalMode = 'import';
  setModalStatus('');
  renderCourseImportModal();
  els.courseModal?.classList.remove('hidden');
}

function formatLifeDelta(val) {
  const n = Math.round(Number(val) || 0);
  if (n > 0) return { text: `+${n}`, cls: 'cli-delta-pos' };
  if (n < 0) return { text: `${n}`, cls: 'cli-delta-neg' };
  return { text: '0', cls: 'cli-delta-zero' };
}

function renderCourseLifeInfoModal() {
  const body = document.getElementById('courseModalBody');
  const titleEl = document.getElementById('courseModalTitle');
  const course = uiState.lifeInfoCourse;
  if (!body || !course) return;
  if (titleEl) titleEl.textContent = tr('course.lifeInfoTitle');
  setCourseModalFooterActions('');

  const isOfficial = Boolean(course.isOfficial);
  const isHot = isOfficial && Boolean(uiState.lifeInfoIsHot);
  const preset = isOfficial
    ? isHot
      ? COURSE_GAUGE_PRESETS.course_hot
      : COURSE_GAUGE_PRESETS.course_normal
    : null;
  const initLife = Math.max(
    1,
    Math.round(Number(isOfficial ? course.initialLife : course.lifeRules?.initialLife) || 300)
  );
  const dmg = isOfficial
    ? preset.damage
    : course.lifeRules?.damage || COURSE_GAUGE_PRESETS.course_normal.damage;
  const trackClearRecovery = isOfficial ? 0 : Number(course.lifeRules?.trackClearRecovery) || 0;
  const hasAnyRecovery = Boolean(
    trackClearRecovery > 0 || Object.values(dmg).some((v) => Number(v) > 0)
  );

  let gaugeLabel = tr('course.lifeInfoGaugeNormal');
  let gaugeCls = 'is-normal';
  if (isOfficial) {
    gaugeLabel = isHot ? tr('course.lifeInfoGaugeHot') : tr('course.lifeInfoGaugeNormal');
    gaugeCls = isHot ? 'is-hot' : 'is-normal';
  } else {
    const p = course.lifeRules?.damagePreset || 'course_normal';
    if (p === 'course_hot') {
      gaugeLabel = tr('course.lifeInfoGaugeHot');
      gaugeCls = 'is-hot';
    } else if (p === 'course_normal') {
      gaugeLabel = tr('course.lifeInfoGaugeNormal');
      gaugeCls = 'is-normal';
    } else {
      gaugeLabel = tr('course.lifeInfoGaugeCustom');
      gaugeCls = 'is-custom';
    }
  }

  const ppDelta = Number(dmg.perfectPlus ?? 0);
  const pDelta = Number(dmg.perfect ?? 0);
  const grDelta = Number(dmg.great ?? -1);
  const goDelta = Number(dmg.good ?? -2);
  const bDelta = Number(dmg.bad ?? -3);
  const mDelta = Number(dmg.miss ?? -3);
  const mtDelta = Number(dmg.missTick ?? dmg.miss ?? -3);

  const rows = [
    { label: 'PERFECT+', cls: 'jt-pp', delta: formatLifeDelta(ppDelta) },
    { label: 'PERFECT', cls: 'jt-p', delta: formatLifeDelta(pDelta) },
    { label: 'GREAT', cls: 'jt-gr', delta: formatLifeDelta(grDelta) },
    { label: 'GOOD', cls: 'jt-go', delta: formatLifeDelta(goDelta) },
    { label: 'BAD', cls: 'jt-b', delta: formatLifeDelta(bDelta) },
    { label: 'MISS', cls: 'jt-m', delta: formatLifeDelta(mDelta) },
  ];
  if (!isOfficial || trackClearRecovery !== 0) {
    rows.push({
      label: tr('course.lifeInfoTrackClear'),
      cls: 'jt-pp',
      delta: formatLifeDelta(trackClearRecovery),
    });
  }

  body.innerHTML = `
    <div class="course-life-info-wrap">
      <div class="cli-hero-card">
        <div class="cli-course-name">${escapeHtml(course.name || course.title || '')}</div>
        <div class="cli-hero-meta">
          <div class="cli-life-pill">
            <span>${tr('course.lifeInfoInit')}</span>
            <strong class="tnum">♥ ${initLife} / ${initLife}</strong>
          </div>
          ${
            isOfficial
              ? `<div class="cli-gauge-pill ${gaugeCls}">
                  <span>${tr('course.lifeInfoGauge')}</span>
                  <strong>${escapeHtml(gaugeLabel)}</strong>
                </div>`
              : ''
          }
        </div>
      </div>

      <div class="cli-dmg-section">
        <strong class="cli-sec-title">${tr('course.lifeInfoDamageTitle')}</strong>
        <div class="cli-dmg-table tnum">
          ${rows
            .map(
              (r) => `
            <div class="cli-dmg-row">
              <span class="rj-label ${r.cls}">${escapeHtml(r.label)}</span>
              <strong class="${r.delta.cls}">${r.delta.text}</strong>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <p class="cli-rules-note">${tr('course.lifeInfoRulesNote')}</p>
    </div>
  `;
}

function openCourseLifeInfoModal(course, isHot = false) {
  if (!course) return;
  uiState.modalMode = 'life_info';
  uiState.lifeInfoCourse = course;
  uiState.lifeInfoIsHot = Boolean(isHot);
  setModalStatus('');
  renderCourseLifeInfoModal();
  els.courseModal?.classList.remove('hidden');
}

function renderCourseFilterModal() {
  const body = document.getElementById('courseModalBody');
  const titleEl = document.getElementById('courseModalTitle');
  if (!body) return;
  if (titleEl) titleEl.textContent = tr('course.filterTitle');

  const f = uiState.courseFilters;
  const isCustomTab = uiState.group === 'custom';
  const clearDefs = [
    { key: 'unplayed', label: tr('course.filterStatusUnplayed') },
    { key: 'failed', label: tr('course.filterStatusFailed') },
    { key: 'normalCleared', label: tr('course.filterStatusNormal') },
    { key: 'hotCleared', label: tr('course.filterStatusHot') },
    { key: 'fc', label: 'FC' },
    { key: 'ap', label: 'AP' },
    { key: 'apPlus', label: 'AP+' },
  ];
  const forcedCatKeys = [
    'Mirror',
    'SplitRandom',
    'NoteSpeed',
    'Speed',
    'NoteThickness',
    'Hidden',
    'StageOpacity',
    'FastSlow',
    'JudgeText',
    'Offset',
  ];
  const { items } = getActiveCourseListAndSelected();

  body.innerHTML = `
    <div class="course-filter-wrap">
      <div class="cf-section">
        <strong class="cf-label">${tr('course.filterClearStatus')}</strong>
        <div class="cf-pill-row">
          ${clearDefs
            .map(
              (cd) => `<button type="button" class="ctx-pill${f.clearStatusSet.includes(cd.key) ? ' active' : ''}" data-cf-status="${cd.key}">${escapeHtml(cd.label)}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="cf-section">
        <div class="cf-head-row">
          <strong class="cf-label">${tr('course.filterAccRange')}</strong>
          <div class="cf-seg-mini">
            <button type="button" class="ctx-pill${f.accMode === 'total' ? ' active' : ''}" data-cf-accmode="total">${tr('course.filterAccTotal')}</button>
            <button type="button" class="ctx-pill${f.accMode === 'avg' ? ' active' : ''}" data-cf-accmode="avg">${tr('course.filterAccAvg')}</button>
          </div>
        </div>
        <div class="cf-range-inputs">
          <input id="cfMinAcc" type="number" min="0" max="404" step="0.1" placeholder="${f.accMode === 'avg' ? '0.00' : '0.00'}" value="${f.minAcc ?? ''}" />
          <span>~</span>
          <input id="cfMaxAcc" type="number" min="0" max="404" step="0.1" placeholder="${f.accMode === 'avg' ? '101.00' : '404.00'}" value="${f.maxAcc ?? ''}" />
          <small class="cb-range-hint">${f.accMode === 'avg' ? '0~101%' : '0~404%'}</small>
        </div>
      </div>

      <div class="cf-section">
        <strong class="cf-label">${tr('course.filterLevelRange')}</strong>
        <div class="cf-range-inputs">
          <select id="cfMinLevel" class="level-select-input">
            ${LEVEL_SELECT_OPTIONS.map((o) => `<option value="${o.value}"${Number(f.minLevel) === o.value ? ' selected' : ''}>Lv.${escapeHtml(o.label)}</option>`).join('')}
          </select>
          <span>~</span>
          <select id="cfMaxLevel" class="level-select-input">
            ${LEVEL_SELECT_OPTIONS.map((o) => `<option value="${o.value}"${Number(f.maxLevel) === o.value ? ' selected' : ''}>Lv.${escapeHtml(o.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="cf-section${isCustomTab ? '' : ' is-disabled'}">
        <strong class="cf-label">${tr('course.filterForcedTitle')}</strong>
        ${
          isCustomTab
            ? `<div class="cf-pill-row">
                <button type="button" class="ctx-pill${f.forcedMode === 'all' ? ' active' : ''}" data-cf-fmode="all">${tr('course.filterForcedAll')}</button>
                <button type="button" class="ctx-pill${f.forcedMode === 'has' ? ' active' : ''}" data-cf-fmode="has">${tr('course.filterForcedAny')}</button>
                <button type="button" class="ctx-pill${f.forcedMode === 'none' ? ' active' : ''}" data-cf-fmode="none">${tr('course.filterForcedNone')}</button>
              </div>
              <div class="cf-sublabel">${tr('course.filterForcedCondLabel')}</div>
              <div class="cf-pill-row">
                ${forcedCatKeys
                  .map(
                    (k) => `<button type="button" class="ctx-pill${f.forcedOptionKeys.includes(k) ? ' active' : ''}" data-cf-fopt="${k}">${escapeHtml(tr(`course.filterForcedOpt.${k}`))}</button>`
                  )
                  .join('')}
              </div>`
            : `<p class="cf-disabled-note">${tr('course.filterForcedCustomOnly')}</p>`
        }
      </div>
    </div>
  `;

  const statusEl = document.getElementById('courseFooterStatus');
  if (statusEl) {
    statusEl.textContent = tr('course.filterMatchCount', { n: items.length });
    statusEl.classList.remove('error');
    statusEl.classList.add('is-match-count');
  }
  const footerActions = setCourseModalFooterActions(`
    <button type="button" id="btnResetCourseFilters" class="secondary-btn">${tr('course.filterReset')}</button>
    <button type="button" id="btnApplyCourseFilters" class="primary-btn">${tr('common.close')}</button>
  `);

  const applyAndRefresh = (reRenderModal = true) => {
    renderCourseView();
    if (reRenderModal) renderCourseFilterModal();
  };

  body.querySelectorAll('[data-cf-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.cfStatus;
      const idx = f.clearStatusSet.indexOf(key);
      if (idx >= 0) f.clearStatusSet.splice(idx, 1);
      else f.clearStatusSet.push(key);
      applyAndRefresh(true);
    });
  });

  body.querySelectorAll('[data-cf-accmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      f.accMode = btn.dataset.cfAccmode === 'avg' ? 'avg' : 'total';
      applyAndRefresh(true);
    });
  });

  const bindAccInput = (id, field) => {
    body.querySelector(id)?.addEventListener('change', (e) => {
      const raw = e.target.value.trim();
      f[field] = raw === '' ? null : Math.max(0, Math.min(404, Number(raw)));
      applyAndRefresh(true);
    });
  };
  bindAccInput('#cfMinAcc', 'minAcc');
  bindAccInput('#cfMaxAcc', 'maxAcc');

  body.querySelector('#cfMinLevel')?.addEventListener('change', (e) => {
    f.minLevel = Number(e.target.value);
    if (f.minLevel > f.maxLevel) f.maxLevel = f.minLevel;
    applyAndRefresh(true);
  });
  body.querySelector('#cfMaxLevel')?.addEventListener('change', (e) => {
    f.maxLevel = Number(e.target.value);
    if (f.maxLevel < f.minLevel) f.minLevel = f.maxLevel;
    applyAndRefresh(true);
  });

  body.querySelectorAll('[data-cf-fmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      f.forcedMode = btn.dataset.cfFmode;
      if (f.forcedMode === 'none') f.forcedOptionKeys = [];
      applyAndRefresh(true);
    });
  });

  body.querySelectorAll('[data-cf-fopt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.cfFopt;
      const idx = f.forcedOptionKeys.indexOf(key);
      if (idx >= 0) f.forcedOptionKeys.splice(idx, 1);
      else f.forcedOptionKeys.push(key);
      if (f.forcedOptionKeys.length > 0 && f.forcedMode === 'none') {
        f.forcedMode = 'all';
      }
      applyAndRefresh(true);
    });
  });

  footerActions?.querySelector('#btnResetCourseFilters')?.addEventListener('click', () => {
    uiState.courseFilters = {
      ...DEFAULT_COURSE_FILTERS,
      clearStatusSet: [],
      forcedOptionKeys: [],
    };
    applyAndRefresh(true);
  });

  footerActions?.querySelector('#btnApplyCourseFilters')?.addEventListener('click', () => {
    els.courseModal?.classList.add('hidden');
  });
}

function openCourseFilterModal() {
  uiState.modalMode = 'filter';
  setModalStatus('');
  renderCourseFilterModal();
  els.courseModal?.classList.remove('hidden');
  requestAnimationFrame(() => actions.refreshAllFastScrollbars?.());
}

export async function openCourseView(tab = null) {
  if (tab === 'custom_local' || tab === 'custom') {
    uiState.group = 'custom';
  } else if (tab === 'dan' || tab === 'ura' || tab === 'weekly' || tab === 'special') {
    uiState.group = 'official';
    uiState.officialSubTab = tab;
  }
  uiState.lastPreviewSongId = null;
  appState.lobbyMode = 'course';
  actions.updateLobbyOffsetBadge?.();
  actions.closeUtilityMenu?.();
  views.lobby?.classList.add('is-course-mode');

  if (els.lobbyScreenHeading) {
    els.lobbyScreenHeading.textContent = tr('course.screenHeading');
  }
  els.songCategorySwitch?.classList.add('hidden');
  els.courseCategorySwitch?.classList.remove('hidden');
  els.btnToggleFilters?.classList.add('hidden');
  els.btnOpenSortFilter?.classList.add('hidden');
  els.lobbyContextBar?.classList.add('hidden');
  els.songList?.classList.add('hidden');
  els.courseContextBar?.classList.remove('hidden');
  els.courseList?.classList.remove('hidden');
  els.courseDetailPane?.classList.remove('hidden');

  document.querySelectorAll('.song-only-pane, .song-only-ctrl').forEach((el) => {
    el.classList.add('hidden');
  });
  document.querySelectorAll('.course-only-ctrl').forEach((el) => {
    el.classList.remove('hidden');
  });

  renderCourseView();
  await ensureOfficialCoursesLoaded(false);
  renderCourseView();
}

export function exitCourseView() {
  if (appState.lobbyMode !== 'course') return;
  hideForcedChipTooltip();
  appState.lobbyMode = 'song';
  actions.updateLobbyOffsetBadge?.();
  views.lobby?.classList.remove('is-course-mode');

  if (els.lobbyScreenHeading) {
    els.lobbyScreenHeading.textContent = tr('lobby.heading');
  }
  els.songCategorySwitch?.classList.remove('hidden');
  els.courseCategorySwitch?.classList.add('hidden');
  els.btnToggleFilters?.classList.remove('hidden');
  els.btnOpenSortFilter?.classList.remove('hidden');
  els.songList?.classList.remove('hidden');
  els.courseContextBar?.classList.add('hidden');
  els.courseList?.classList.add('hidden');
  els.courseDetailPane?.classList.add('hidden');

  document.querySelectorAll('.song-only-pane, .song-only-ctrl').forEach((el) => {
    el.classList.remove('hidden');
  });
  document.querySelectorAll('.course-only-ctrl').forEach((el) => {
    el.classList.add('hidden');
  });

  if (els.btnStartLive) {
    els.btnStartLive.disabled = !appState.selectedSong || !appState.selectedDiff;
  }
  actions.renderLobby?.();
  actions.updateLaunchCardAsync?.();
  actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
}

export function startSelectedCourse() {
  if (appState.lobbyMode !== 'course') return;
  const { selected } = getActiveCourseListAndSelected();
  if (!selected) return;
  const isDan = selected.isOfficial && (selected.category === 'dan' || selected.category === 'ura');
  actions.startCourseSession?.(selected, {
    gaugeMode: isDan ? uiState.gaugeMode : 'normal',
  });
}

export function checkIncomingCourseShareLink() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  const token = params.get('course');
  if (!token) return false;
  params.delete('course');
  const nextQuery = params.toString();
  const cleanedUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', cleanedUrl);

  try {
    const course = decodeCustomCourseToken(token);
    actions.openConfirmModal?.({
      title: tr('course.incomingTitle'),
      desc: tr('course.incomingDesc', { title: course.title, count: course.tracks.length }),
      primaryActions: [
        {
          label: tr('course.incomingSavePlay'),
          className: 'primary-btn btn-rose-confirm',
          onClick: () => {
            appState.customCourses.unshift(course);
            saveCustomCourses(appState.customCourses);
            uiState.selectedCustomId = course.id;
            actions.startCourseSession?.(course, { gaugeMode: 'normal' });
          },
        },
        {
          label: tr('course.incomingSaveOnly'),
          className: 'secondary-btn',
          onClick: () => {
            appState.customCourses.unshift(course);
            saveCustomCourses(appState.customCourses);
            uiState.selectedCustomId = course.id;
            openCourseView('custom_local');
          },
        },
      ],
      subActions: [
        {
          label: tr('common.cancel'),
          className: 'ghost-btn',
          onClick: () => {},
        },
      ],
    });
    return true;
  } catch (err) {
    setLaunchStatus(err.message || tr('course.errInvalidLink'), true);
    return false;
  }
}

export function getSelectedCourseFirstTrack() {
  const { selected } = getActiveCourseListAndSelected();
  const trk = selected?.tracks?.[0];
  if (!trk || trk.isRandom) return null;
  const song = trk.song || (trk.songId ? getSongById(trk.songId) : null);
  if (!song) return null;
  const diff =
    trk.diff ||
    song.difficulties?.find((x) => Number(x.id) === Number(trk.diffId)) ||
    song.difficulties?.[0] ||
    null;
  if (!diff) return null;
  return { song, diff };
}

export function initCourseUI() {
  let incomingCourseChecked = false;
  const runIncomingCourseCheckOnce = () => {
    if (incomingCourseChecked) return;
    incomingCourseChecked = true;
    checkIncomingCourseShareLink();
  };

  actions.getSelectedCourseFirstTrack = getSelectedCourseFirstTrack;
  actions.openCourseModal = openCourseView;
  actions.openCourseView = openCourseView;
  actions.exitCourseView = exitCourseView;
  actions.renderCourseView = renderCourseView;
  actions.renderCourseModal = () => {
    if (appState.lobbyMode === 'course') {
      if (els.lobbyScreenHeading) els.lobbyScreenHeading.textContent = tr('course.screenHeading');
      renderCourseView();
    }
    if (els.courseModal && !els.courseModal.classList.contains('hidden')) {
      if (uiState.modalMode === 'life_info') renderCourseLifeInfoModal();
      else if (uiState.modalMode === 'filter') renderCourseFilterModal();
      else if (uiState.modalMode === 'import') renderCourseImportModal();
      else renderCustomBuilderModal();
    }
    if (
      appState.screen === 'result' &&
      appState.lastCourseResult &&
      els.resultSingleView?.classList.contains('is-course-final')
    ) {
      actions.renderCourseFinalResult?.(appState.lastCourseResult);
    }
  };
  actions.startSelectedCourse = startSelectedCourse;
  actions.onCatalogLoaded = () => {
    ensureOfficialCoursesLoaded(false).then(() => {
      if (appState.lobbyMode === 'course') {
        renderCourseView();
      }
      if (els.profileModal && !els.profileModal.classList.contains('hidden')) {
        actions.renderProfileModal?.();
      }
    });
    runIncomingCourseCheckOnce();
  };

  els.btnOpenCourseModal?.addEventListener('click', () => openCourseView());
  els.btnToggleCourseFilters?.addEventListener('click', () => openCourseFilterModal());
  els.btnBackToSongs?.addEventListener('click', exitCourseView);
  els.btnNewCustomCourseBar?.addEventListener('click', () => openCourseBuilderModal(null));
  els.btnImportCourseBar?.addEventListener('click', openCourseImportModal);

  const requestCloseCourseModal = () => {
    if (
      uiState.modalMode === 'builder' &&
      uiState.editingCourseId &&
      uiState.editingInitialSnap &&
      uiState.draft &&
      actions.openConfirmModal
    ) {
      const saveBtn = document.getElementById('btnSaveCustomCourse');
      // Sync latest form inputs if possible by reading current DOM values
      const titleEl = document.getElementById('cbTitle');
      const authorEl = document.getElementById('cbAuthor');
      const descEl = document.getElementById('cbDesc');
      if (titleEl) uiState.draft.title = titleEl.value.trim();
      if (authorEl) uiState.draft.author = authorEl.value.trim();
      if (descEl) uiState.draft.description = descEl.value.trim();
      if (JSON.stringify(uiState.draft) !== uiState.editingInitialSnap) {
        actions.openConfirmModal({
          title: tr('optConfirm.title'),
          desc: tr('optConfirm.desc'),
          primaryActions: [
            {
              label: tr('optConfirm.save'),
              className: 'primary-btn',
              onClick: () => saveBtn?.click(),
            },
            {
              label: tr('optConfirm.discard'),
              className: 'secondary-btn',
              onClick: () => {
                uiState.editingCourseId = null;
                uiState.editingInitialSnap = null;
                els.courseModal?.classList.add('hidden');
                saveLobbySession();
              },
            },
          ],
          subActions: [
            {
              label: tr('optConfirm.back'),
              className: 'ghost-btn',
              onClick: () => {},
            },
          ],
        });
        return;
      }
    }
    uiState.editingCourseId = null;
    uiState.editingInitialSnap = null;
    els.courseModal?.classList.add('hidden');
    saveLobbySession();
  };

  document.getElementById('btnCloseCourseModal')?.addEventListener('click', requestCloseCourseModal);

  document.querySelectorAll('[data-course-group]').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      uiState.group = tabBtn.dataset.courseGroup === 'custom' ? 'custom' : 'official';
      renderCourseView();
    });
  });

  if (appState.siriusSongs.length > 0 || appState.yaneuraSongs.length > 0) {
    runIncomingCourseCheckOnce();
  }
}
