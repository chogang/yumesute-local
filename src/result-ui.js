/**
 * 라이브 결과 화면 렌더링 & 상호작용
 */
import { formatLevelDisplay, getInternalLevel } from './catalog.js';
import { DIFF_COLORS, JUDGMENT_WINDOWS } from './config.js';
import {
  actions,
  appState,
  els,
  getActiveLiveOptions,
  getAllCatalogSongsForStats,
  saveLobbySession,
  saveOptions,
  sound,
  tr,
} from './state.js';
import {
  clampChartOffsetMs,
  getChartOffsetDetail,
  setChartOffset,
} from './storage-db.js';
import {
  calculateOlivierSeishou,
  computePlayerStats,
  getAccuracyTier,
  getRateTier,
  makeRecordKey,
  recordPlayResult,
  saveProfile,
} from './profile.js';
import {
  formatAccuracyParts,
  formatForcedOptionsSummary,
  formatZeroPaddedCountHtml,
  recordCoursePlayResult,
  summarizeCourseRun,
} from './courses.js';
import { escapeHtml, getOptimizedCoverUrl } from './utils.js';
import { getRandomMenuReturnTip, MenuReturnTransition } from './screen-transitions.js';

const menuReturnTransition = els.menuReturnTransition
  ? new MenuReturnTransition(els.menuReturnTransition)
  : null;

export function drawResultTimingChart(canvas, offsetsMs = [], meanMs = 0, totalCount = 0) {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(260, Math.round(rect.width) || 560);
  const cssH = Math.max(150, Math.round(rect.height) || 240);

  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const minMs = -125;
  const maxMs = 125;
  const binSize = 5;
  const binCount = (maxMs - minMs) / binSize; // 50 bins
  const bins = new Array(binCount).fill(0);
  let totalSamples = 0;

  for (const ms of offsetsMs) {
    if (!Number.isFinite(ms)) continue;
    const clamped = Math.max(minMs, Math.min(maxMs - 0.001, ms));
    const idx = Math.floor((clamped - minMs) / binSize);
    if (idx >= 0 && idx < binCount) {
      bins[idx] += 1;
      totalSamples += 1;
    }
  }

  const totalDenom = Math.max(
    1,
    Number(totalCount) > 0 ? Math.max(totalSamples, Number(totalCount)) : totalSamples
  );
  const maxBin = Math.max(0, ...bins);
  const peakPct = totalSamples > 0 ? (maxBin / totalDenom) * 100 : 0;
  const Y_AXIS_STEPS = [12, 16, 20, 24, 28, 32, 40, 48, 60, 80, 100];
  let axisMaxPct = 100;
  if (peakPct > 0) {
    const targetPct = peakPct * 1.2;
    axisMaxPct = Y_AXIS_STEPS.find((v) => v >= targetPct) ?? 100;
  }
  const axisMaxRatio = axisMaxPct / 100;

  const padL = 34;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = cssW - padL - padR;
  const plotH = Math.max(60, cssH - padT - padB);
  const barW = plotW / binCount;

  // 가로 비율 기준선 (axisMaxPct의 100%, 75%, 50%, 25%) 및 Y축 퍼센트 라벨
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.lineWidth = 1;
  ctx.font = '600 9.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let g = 0; g <= 3; g++) {
    const gy = padT + (plotH * g) / 4;
    const pct = Math.round((axisMaxPct * (4 - g)) / 4);
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
    ctx.stroke();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.45)';
    ctx.fillText(`${pct}%`, padL - 5, gy);
  }

  // 판정 구간 배경 가이드 (±25ms, ±40ms, ±70ms, ±100ms)
  const msToX = (ms) => padL + ((ms - minMs) / (maxMs - minMs)) * plotW;
  const zones = [
    { ms: JUDGMENT_WINDOWS.good * 1000, fill: 'rgba(56, 189, 248, 0.05)' },
    { ms: JUDGMENT_WINDOWS.great * 1000, fill: 'rgba(245, 176, 37, 0.06)' },
    { ms: JUDGMENT_WINDOWS.perfect * 1000, fill: 'rgba(167, 139, 250, 0.08)' },
    { ms: JUDGMENT_WINDOWS.perfectPlus * 1000, fill: 'rgba(240, 106, 154, 0.11)' },
  ];
  for (const z of zones) {
    const x1 = msToX(-z.ms);
    const x2 = msToX(z.ms);
    ctx.fillStyle = z.fill;
    ctx.fillRect(x1, padT, x2 - x1, plotH);
  }

  // 중앙 0ms 점선 기준선
  const x0 = msToX(0);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.50)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(x0, padT);
  ctx.lineTo(x0, padT + plotH);
  ctx.stroke();
  ctx.restore();

  // 5ms 단위 바 렌더링 (좌측 판정 리스트 색상과 통일)
  for (let i = 0; i < binCount; i++) {
    const cnt = bins[i];
    if (cnt <= 0) continue;
    const binCenterMs = minMs + (i + 0.5) * binSize;
    const absMs = Math.abs(binCenterMs);
    let color = '#8b5cf6';
    if (absMs <= 25) color = '#f06a9a';
    else if (absMs <= 40) color = '#a78bfa';
    else if (absMs <= 70) color = '#f5b025';
    else if (absMs <= 100) color = '#38bdf8';

    const ratio = Math.min(1, (cnt / totalDenom) / axisMaxRatio);
    const bh = Math.max(2, ratio * plotH);
    const x = padL + i * barW + 1;
    const y = padT + plotH - bh;
    const w = Math.max(2, barW - 2);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, bh);
  }

  // 하단 축선 & 눈금 라벨
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  ctx.font = '600 10.5px "Pretendard", "Noto Sans KR", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  const ticks = [
    { ms: -125, text: '-125', align: 'left', color: '#5ec8f2' },
    { ms: -70, text: '-70', align: 'center', color: 'rgba(226, 232, 240, 0.55)' },
    { ms: -25, text: '-25', align: 'center', color: 'rgba(226, 232, 240, 0.55)' },
    { ms: 0, text: '0 ms', align: 'center', color: '#f8fafc' },
    { ms: 25, text: '+25', align: 'center', color: 'rgba(226, 232, 240, 0.55)' },
    { ms: 70, text: '+70', align: 'center', color: 'rgba(226, 232, 240, 0.55)' },
    { ms: 125, text: '+125', align: 'right', color: '#f2798f' },
  ];
  for (const tk of ticks) {
    ctx.textAlign = tk.align;
    ctx.fillStyle = tk.color;
    ctx.fillText(tk.text, msToX(tk.ms), padT + plotH + 6);
  }

  if (els.resTimingMean) {
    const sign = meanMs > 0.05 ? '+' : '';
    const bias = meanMs < -0.5 ? ' (FAST)' : meanMs > 0.5 ? ' (SLOW)' : '';
    els.resTimingMean.textContent = tr('result.timingMean', {
      sign,
      ms: meanMs.toFixed(1),
      bias,
    });
  }
  renderResultOffsetSuggestion();
}

const JUDGE_COL_ABBR = {
  miss: 'M',
  bad: 'B',
  good: 'GO',
  great: 'GR',
  perfect: 'P',
};

const JUDGE_COL_LABEL = {
  miss: 'MISS',
  bad: 'BAD',
  good: 'GOOD',
  great: 'GREAT',
  perfect: 'PERFECT',
};

export function renderResultNoteTable(sum) {
  if (!sum) return;
  const judgeTypeOpt = Number(appState.options.JudgeType ?? 1);
  const includePerfectInFs = judgeTypeOpt !== 1; // 0(PERFECT 이하) 또는 2(OFF) -> PERFECT 포함, P+ 단일 중앙 / 1(GREAT 이하) -> P+/P 중앙

  const leftCols = includePerfectInFs
    ? ['miss', 'bad', 'good', 'great', 'perfect']
    : ['miss', 'bad', 'good', 'great'];
  const rightCols = includePerfectInFs
    ? ['perfect', 'great', 'good', 'bad', 'miss']
    : ['great', 'good', 'bad', 'miss'];

  if (els.resFsTableHead) {
    const centerTitle = includePerfectInFs ? 'PERFECT+' : 'PERFECT+ / PERFECT';
    const centerSubHtml = includePerfectInFs
      ? `<span class="jg-bar jg-pp" aria-label="PERFECT+"></span>`
      : `<span class="jg-bar jg-pp-p" aria-label="PERFECT+ / PERFECT"></span>`;

    const subColsHtml = [
      ...leftCols.map(
        (k) =>
          `<th class="th-sub col-is-fast" title="FAST ${JUDGE_COL_LABEL[k]}"><span class="jg-bar jg-${k}-fast" aria-label="FAST ${JUDGE_COL_LABEL[k]}"></span></th>`
      ),
      `<th class="th-sub col-is-center" title="${centerTitle}">${centerSubHtml}</th>`,
      ...rightCols.map(
        (k) =>
          `<th class="th-sub col-is-slow" title="SLOW ${JUDGE_COL_LABEL[k]}"><span class="jg-bar jg-${k}-slow" aria-label="SLOW ${JUDGE_COL_LABEL[k]}"></span></th>`
      ),
    ].join('');

    els.resFsTableHead.innerHTML = `
      <tr>
        <th rowspan="2" class="th-note">${tr('result.noteCol')}</th>
        <th colspan="${leftCols.length}" class="th-fast-group">◀ FAST</th>
        <th class="th-center-group" title="${centerTitle}"><span class="center-star-mark" aria-hidden="true">✦</span></th>
        <th colspan="${rightCols.length}" class="th-slow-group">SLOW ▶</th>
      </tr>
      <tr class="th-sub-row">
        ${subColsHtml}
      </tr>
    `;
  }

  const nt = sum.noteTypeBreakdown || {};
  const mergeTapStats = () => {
    const a = nt.tap || {};
    const b = nt.critical || {};
    const keys = ['perfectPlus', 'perfect', 'great', 'good', 'bad', 'miss'];
    const out = { counts: {}, fast: {}, slow: {} };
    for (const k of keys) {
      out.counts[k] = (a.counts?.[k] || 0) + (b.counts?.[k] || 0);
      out.fast[k] = (a.fast?.[k] || 0) + (b.fast?.[k] || 0);
      out.slow[k] = (a.slow?.[k] || 0) + (b.slow?.[k] || 0);
    }
    return out;
  };

  const rowsDef = [
    { label: 'TAP',   cls: 'nt-tap',   stat: mergeTapStats() },
    { label: 'HOLD',  cls: 'nt-hold',  stat: nt.hold || { counts: {}, fast: {}, slow: {} } },
    { label: 'FLICK', cls: 'nt-flick', stat: nt.flick || { counts: {}, fast: {}, slow: {} } },
  ];

  let totalFastSummary = 0;
  let totalSlowSummary = 0;

  if (els.resFsTableBody) {
    els.resFsTableBody.innerHTML = rowsDef
      .map((r) => {
        const s = r.stat;
        const c = s.counts || {};
        const totalCnt =
          (c.perfectPlus || 0) +
          (c.perfect || 0) +
          (c.great || 0) +
          (c.good || 0) +
          (c.bad || 0) +
          (c.miss || 0);

        const leftCells = leftCols
          .map((k) => {
            const v = k === 'miss' ? (s.fast?.miss ?? 0) : (s.fast?.[k] || 0);
            if (k !== 'miss') totalFastSummary += v;
            return `<td class="tnum col-is-fast${v === 0 ? ' is-zero-cell' : ''}">${v}</td>`;
          })
          .join('');

        const centerVal = includePerfectInFs
          ? (c.perfectPlus || 0)
          : (c.perfectPlus || 0) + (c.perfect || 0);
        const centerCell = `<td class="tnum col-is-center${centerVal === 0 ? ' is-zero-cell' : ''}">${centerVal}</td>`;

        const rightCells = rightCols
          .map((k) => {
            const v = k === 'miss' ? (s.slow?.miss ?? c.miss ?? 0) : (s.slow?.[k] || 0);
            if (k !== 'miss') totalSlowSummary += v;
            return `<td class="tnum col-is-slow${v === 0 ? ' is-zero-cell' : ''}">${v}</td>`;
          })
          .join('');

        return `
          <tr class="${totalCnt === 0 ? 'is-zero' : ''}">
            <td class="fs-note-cell"><span class="nt-dot ${r.cls}" aria-hidden="true"></span><span>${r.label}</span></td>
            ${leftCells}
            ${centerCell}
            ${rightCells}
          </tr>
        `;
      })
      .join('');
  }

  els.cntFast.textContent = String(totalFastSummary);
  els.cntSlow.textContent = String(totalSlowSummary);
}

export function renderResultRatingBox() {
  const sum = appState.lastResultSummary;
  const meta = appState.lastResultMeta;
  if (!sum || !meta || !els.resRatingBox) return;

  const { before, after, resInfo, prevSeishouEarned, cleared } = meta;

  if (meta.isAutoPlay) {
    els.resRatingBox.innerHTML = `
      <div class="res-delta-row muted"><span>${tr('result.autoPlay')}</span><span>${tr('result.autoExcluded')}</span></div>
    `;
    return;
  }

  if (meta.isSpeedModified) {
    els.resRatingBox.innerHTML = `
      <div class="res-delta-row muted"><span>${tr('result.speedChanged', { speed: (meta.liveSpeed || 1).toFixed(2) })}</span><span>${tr('result.speedExcluded')}</span></div>
    `;
    return;
  }

  let deltaHtml = '';
  if (!cleared) {
    deltaHtml = `
      <div class="res-delta-row"><span>${tr('result.accSaved')}</span><span class="tnum">${tr('result.savedUnverified')}</span></div>
      <div class="res-delta-row muted"><span>${tr('result.ratingSeishou')}</span><span>${tr('result.failExcluded')}</span></div>
    `;
  } else if (resInfo.record.isOlivier && resInfo.seishouInfo) {
    const chartStarGain = Math.max(0, resInfo.seishouInfo.earned - prevSeishouEarned);
    const sDelta = after.seishouPercent - before.seishouPercent;
    deltaHtml = `
      <div class="res-delta-row">
        <span>${tr('result.singleStar')}</span>
        <strong class="tnum">${prevSeishouEarned} ▸ ${resInfo.seishouInfo.earned}${chartStarGain > 0 ? ` <em class="res-rate-delta">+${chartStarGain}</em>` : ''}</strong>
      </div>
      <div class="res-delta-row">
        <span>${tr('result.starRate')}</span>
        <strong class="tnum">${before.seishouPercent.toFixed(2)}% ▸ ${after.seishouPercent.toFixed(2)}%${sDelta > 0.001 ? ` <em class="res-rate-delta">+${sDelta.toFixed(2)}%</em>` : ''}</strong>
      </div>
    `;
  } else if (resInfo.record.isLongVersion || resInfo.record.isYaneura) {
    const label = resInfo.record.isYaneura ? tr('common.yaneuraReason') : 'Long Ver.';
    deltaHtml = `<div class="res-delta-row muted"><span>${label}</span><span>${tr('result.autoExcluded')}</span></div>`;
  } else {
    const rDelta = after.totalRate - before.totalRate;
    deltaHtml = `
      <div class="res-delta-row">
        <span>${tr('result.singleRate')}</span>
        <strong class="tnum">${resInfo.singleRate.toFixed(2)}</strong>
      </div>
      <div class="res-delta-row">
        <span>${tr('result.playerRate')}</span>
        <strong class="tnum">${before.totalRate.toFixed(2)} ▸ ${after.totalRate.toFixed(2)}${rDelta > 0.001 ? ` <em class="res-rate-delta">+${rDelta.toFixed(2)}</em>` : ''}</strong>
      </div>
    `;
  }

  els.resRatingBox.innerHTML = deltaHtml;
}

export function finishLiveSession({ courseTrackContext = null } = {}) {
  sound.stopBgm();
  els.resultSingleView?.classList.remove('hidden', 'is-course-final');
  els.courseResultPanel?.classList.add('hidden');
  els.resCoursePassStamp?.classList.add('hidden');
  els.resCourseGaugeBox?.classList.add('hidden');
  els.btnResultCourseTrackDetails?.classList.add('hidden');
  els.btnResultOptions?.classList.remove('hidden');
  els.btnResultReplay?.classList.toggle('hidden', Boolean(courseTrackContext));
  if (els.resAccLabel) els.resAccLabel.textContent = tr('result.accLabel');
  if (els.resRank) els.resRank.classList.remove('hidden');

  if (els.resCourseTrackBadge) {
    if (courseTrackContext) {
      const hotTag =
        courseTrackContext.isOfficial && courseTrackContext.gaugeMode === 'hot' ? ' · HOT' : '';
      els.resCourseTrackBadge.textContent = `TRACK ${courseTrackContext.trackIndex + 1}/${courseTrackContext.totalTracks}${hotTag}`;
      els.resCourseTrackBadge.classList.toggle(
        'is-hot',
        Boolean(courseTrackContext.isOfficial && courseTrackContext.gaugeMode === 'hot')
      );
      els.resCourseTrackBadge.classList.remove('hidden');
    } else {
      els.resCourseTrackBadge.classList.add('hidden');
      els.resCourseTrackBadge.classList.remove('is-hot');
    }
  }

  const song = appState.selectedSong;
  const diff = appState.selectedDiff;
  const sum = appState.judgeEngine.getSummary();

  if (els.resCoverImg) {
    const coverUrl = song.coverUrl || './app-icon.webp';
    els.resCoverImg.onerror = () => {
      els.resCoverImg.onerror = null;
      els.resCoverImg.src = './app-icon.webp';
    };
    els.resCoverImg.src = coverUrl;
  }

  const diffColor = diff.color || DIFF_COLORS[diff.id] || '#f06a7e';
  const resHeader = els.resDiffBadge?.closest('.res-song-header');
  if (resHeader) {
    resHeader.style.setProperty('--res-diff-color', diff.id === 5 ? '#262b38' : diffColor);
  }
  els.resDiffBadge.textContent = `${diff.name} Lv.${diff.level}`;
  els.resDiffBadge.classList.toggle('is-olivier', diff.id === 5);

  els.resSongTitle.textContent = song.title;
  els.resRank.textContent = sum.rank;
  els.resRank.dataset.rank = sum.rank;
  els.resAccuracy.textContent = `${sum.accuracy.toFixed(2)}%`;
  els.resAccuracy.dataset.accTier = getAccuracyTier(sum.accuracy);
  els.resMaxCombo.textContent = String(sum.maxCombo);
  if (els.resTotalNotes) {
    els.resTotalNotes.textContent = `/ ${sum.totalNotes}`;
  }

  const lifeNum = Math.round(sum.life);
  els.resLife.textContent = courseTrackContext
    ? `${lifeNum}/${courseTrackContext.maxLife}`
    : String(lifeNum);
  els.resLife.classList.toggle('is-zero', lifeNum <= 0);

  const prevRec = appState.profile.records[makeRecordKey(song.id, diff.id)];
  const prevBestAcc = prevRec ? Number(prevRec.bestAccuracy) || 0 : 0;
  const prevSeishouEarned =
    prevRec && prevRec.isOlivier && !prevRec.isLongVersion && !prevRec.isYaneura
      ? calculateOlivierSeishou(prevRec).earned
      : 0;

  const liveOpts = getActiveLiveOptions();
  const liveSpeed = Number(liveOpts.Speed ?? appState.livePlaybackSpeed ?? 1.0) || 1.0;
  const isAutoPlay = Boolean(liveOpts.AutoPlay);
  const isSpeedModified = Math.abs(liveSpeed - 1.0) > 1e-4;
  const skipRecordSave = Boolean(courseTrackContext) || isAutoPlay || isSpeedModified;

  if (els.resAccDelta) {
    if (!skipRecordSave && sum.accuracy > prevBestAcc + 0.0005) {
      const accDiff = sum.accuracy - prevBestAcc;
      els.resAccDelta.textContent = prevRec
        ? `+${accDiff.toFixed(2)}% NEW BEST`
        : 'NEW RECORD';
      els.resAccDelta.classList.remove('hidden');
    } else {
      els.resAccDelta.textContent = '';
      els.resAccDelta.classList.add('hidden');
    }
  }

  const cleared = sum.cleared !== undefined ? Boolean(sum.cleared) : (!sum.failed && sum.life > 0);
  els.resClearStatus.classList.toggle('failed', !cleared);
  els.resClearStatus.textContent = cleared ? tr('result.stageClear') : tr('result.stageFailed');

  if (els.resPerfBadge) {
    els.resPerfBadge.className = 'res-perf-badge';
    if (cleared && sum.isAllPerfectPlus) {
      els.resPerfBadge.textContent = 'ALL PERFECT+';
      els.resPerfBadge.classList.add('ap-plus');
    } else if (cleared && sum.isAllPerfect) {
      els.resPerfBadge.textContent = 'ALL PERFECT';
      els.resPerfBadge.classList.add('ap');
    } else if (cleared && sum.isFullCombo) {
      els.resPerfBadge.textContent = 'FULL COMBO';
      els.resPerfBadge.classList.add('fc');
    } else {
      els.resPerfBadge.textContent = '';
      els.resPerfBadge.classList.add('empty');
    }
  }

  const setJudgeCount = (el, val) => {
    if (!el) return;
    el.textContent = String(val);
    el.closest('.rj-row')?.classList.toggle('is-zero', val === 0);
  };
  setJudgeCount(els.cntPP, sum.counts.perfectPlus);
  setJudgeCount(els.cntP, sum.counts.perfect);
  setJudgeCount(els.cntGr, sum.counts.great);
  setJudgeCount(els.cntGo, sum.counts.good);
  setJudgeCount(els.cntB, sum.counts.bad);
  setJudgeCount(els.cntM, sum.counts.miss);

  appState.lastResultSummary = sum;
  renderResultNoteTable(sum);

  const catalog = getAllCatalogSongsForStats();
  if (courseTrackContext) {
    appState.lastResultMeta = null;
    if (els.resRatingBox) {
      els.resRatingBox.innerHTML = `
        <div class="res-delta-row"><span>${escapeHtml(courseTrackContext.courseTitle)}</span></div>
      `;
    }
  } else if (skipRecordSave) {
    appState.lastResultMeta = {
      song,
      diff,
      cleared,
      before: null,
      after: null,
      resInfo: null,
      prevSeishouEarned,
      isAutoPlay,
      isSpeedModified,
      liveSpeed,
    };
    renderResultRatingBox();
  } else {
    const before = computePlayerStats(appState.profile, catalog);
    const resInfo = recordPlayResult(appState.profile, song, diff, sum);
    saveProfile(appState.profile);
    const after = computePlayerStats(appState.profile, catalog);
    actions.updateProfileHeaderChips?.();
    appState.lastResultMeta = {
      song,
      diff,
      cleared,
      before,
      after,
      resInfo,
      prevSeishouEarned,
      isAutoPlay: false,
      isSpeedModified: false,
      liveSpeed,
    };
    renderResultRatingBox();
  }

  appState.lastResultTiming = {
    offsetsMs: sum.timingOffsetsMs || [],
    meanMs: sum.meanOffsetMs || 0,
    totalNotes: sum.totalNotes || 0,
    songId: song.id,
    diffId: diff.id,
    isAutoPlay,
    appliedSong: false,
    appliedGlobal: false,
  };
  renderResultOffsetSuggestion();

  actions.switchScreen?.('result');
  requestAnimationFrame(() => {
    drawResultTimingChart(
      els.resultTimingCanvas,
      appState.lastResultTiming.offsetsMs,
      appState.lastResultTiming.meanMs,
      appState.lastResultTiming.totalNotes
    );
  });
}

function openCourseTrackDetailsModal(runSummary) {
  if (!els.courseTrackDetailsModal || !els.courseTrackDetailsBody || !runSummary) return;
  const tracks = runSummary.tracks || [];
  const results = runSummary.trackResults || [];
  const colsHtml = tracks
    .map((trk, idx) => {
      const res = results[idx];
      const song = res?.song || trk.song;
      const diff = res?.diff || trk.diff;
      const sum = res?.summary;
      const coverUrl = song?.thumbUrl || song?.coverUrl || './app-icon.webp';
      const diffColor = diff?.id === 5 ? '#333642' : (diff?.color || '#a855f7');
      const accParts = sum ? formatAccuracyParts(sum.accuracy) : { main: '---.--', sub: '--%' };
      const counts = sum?.counts || {};
      const judgeRows = [
        { cls: 'pp', label: 'PERFECT+', val: counts.perfectPlus || 0 },
        { cls: 'p', label: 'PERFECT', val: counts.perfect || 0 },
        { cls: 'gr', label: 'GREAT', val: counts.great || 0 },
        { cls: 'go', label: 'GOOD', val: counts.good || 0 },
        { cls: 'b', label: 'BAD', val: counts.bad || 0 },
        { cls: 'm', label: 'MISS', val: counts.miss || 0 },
      ];
      return `
        <div class="ctd-col${!sum ? ' is-unplayed' : ''}">
          <div class="ctd-song-pill" title="${escapeHtml(song?.title || '')}">${escapeHtml(song?.title || `Track #${idx + 1}`)}</div>
          <div class="ctd-meta-row">
            <img class="ctd-cover" src="${escapeHtml(coverUrl)}" alt="" />
            <div class="ctd-diff-stack">
              <span class="ctd-diff-pill${diff?.id === 5 ? ' is-olivier' : ''}" style="--badge-bg:${escapeHtml(diffColor)}">${escapeHtml(diff?.name || 'EXTRA')}</span>
              <strong class="ctd-level tnum">Lv.${escapeHtml(diff ? formatLevelDisplay(getInternalLevel(diff)) : '?')}</strong>
            </div>
          </div>
          <div class="ctd-stat-row">
            <span class="ctd-coral-pill">COMBO</span>
            <strong class="ctd-stat-val tnum">${sum ? sum.maxCombo : '-'}</strong>
          </div>
          <div class="ctd-stat-row">
            <span class="ctd-coral-pill">${tr('result.accLabel')}</span>
            <strong class="ctd-acc-val tnum">${accParts.main}<small>${accParts.sub}</small></strong>
          </div>
          <div class="ctd-judge-head">
            <span class="ctd-coral-pill">${tr('course.noteJudgeLabel')}</span>
          </div>
          <div class="ctd-judge-rows tnum">
            ${
              sum
                ? judgeRows
                    .map(
                      (r) =>
                        `<div class="ctd-jrow ${r.cls}"><span class="rj-label jt-${r.cls}">${r.label}</span><strong class="ctd-jval">${formatZeroPaddedCountHtml(r.val, 4)}</strong></div>`
                    )
                    .join('')
                : `<div class="ctd-unplayed-msg">${tr('course.notPlayed')}</div>`
            }
          </div>
        </div>
      `;
    })
    .join('');

  els.courseTrackDetailsBody.innerHTML = `<div class="ctd-grid" style="--ctd-cols:${Math.max(1, tracks.length)}">${colsHtml}</div>`;
  els.courseTrackDetailsModal.classList.remove('hidden');
}

export function renderCourseFinalResult(runSummary) {
  if (!runSummary) return;
  appState.lastCourseResult = runSummary;
  els.resOffsetSuggestBar?.classList.add('hidden');

  els.courseResultPanel?.classList.add('hidden');
  if (!els.resultSingleView) return;
  els.resultSingleView.classList.remove('hidden');
  els.resultSingleView.classList.add('is-course-final');
  els.btnResultOptions?.classList.add('hidden');
  els.btnResultReplay?.classList.remove('hidden');
  els.btnResultCourseTrackDetails?.classList.remove('hidden');
  els.resCourseTrackBadge?.classList.add('hidden');
  els.resRank?.classList.add('hidden');

  const c = runSummary.course || {};
  const title = c.name || c.title || 'Course';
  const isHot = c.isOfficial && runSummary.gaugeMode === 'hot';
  const lastResultTrack =
    runSummary.trackResults?.[runSummary.trackResults.length - 1] ||
    runSummary.tracks?.[0] ||
    null;
  const headerCover =
    lastResultTrack?.song?.thumbUrl || lastResultTrack?.song?.coverUrl || './app-icon.webp';
  const lifePct = Math.max(
    0,
    Math.min(100, (Number(runSummary.remainingLife || 0) / Math.max(1, Number(runSummary.maxLife || 1))) * 100)
  );
  const accParts = formatAccuracyParts(runSummary.totalAccuracySum ?? runSummary.accuracy);
  const forcedChips = formatForcedOptionsSummary(runSummary.forcedOptions);
  const lampKey = runSummary.courseLamp || 'CLEAR';
  const lampClass =
    lampKey === 'AP+'
      ? 'ap-plus'
      : lampKey === 'AP'
        ? 'ap'
        : lampKey === 'FC'
          ? 'fc'
          : lampKey === 'FAILED'
            ? 'empty'
            : 'clear';
  const lampLabel =
    lampKey === 'AP+'
      ? 'ALL PERFECT+'
      : lampKey === 'AP'
        ? 'ALL PERFECT'
        : lampKey === 'FC'
          ? 'FULL COMBO'
          : lampKey === 'CLEAR'
            ? 'CLEAR'
            : '';

  if (els.resCoverImg) {
    els.resCoverImg.onerror = () => {
      els.resCoverImg.onerror = null;
      els.resCoverImg.src = './app-icon.webp';
    };
    els.resCoverImg.src = headerCover;
  }
  const resHeader = els.resDiffBadge?.closest('.res-song-header');
  if (resHeader) {
    resHeader.style.setProperty('--res-diff-color', isHot ? '#e11d48' : '#e07370');
  }
  if (els.resSongTitle) els.resSongTitle.textContent = title;
  if (els.resDiffBadge) {
    els.resDiffBadge.textContent = `${(runSummary.trackResults || []).length}/${(runSummary.tracks || []).length} TRACKS${isHot ? ' · HOT' : ''}`;
    els.resDiffBadge.classList.remove('is-olivier');
  }

  if (els.resCoursePassStamp) {
    els.resCoursePassStamp.className = `cr-pass-stamp res-course-stamp ${runSummary.passed ? (isHot ? 'is-hot' : 'is-normal') : 'is-fail'}`;
    els.resCoursePassStamp.textContent = runSummary.passed ? '合格' : '不合格';
  }

  if (els.resCourseGaugeBox) {
    els.resCourseGaugeBox.classList.remove('hidden');
    els.resCourseGaugeBox.innerHTML = `
      <div class="cr-gauge-heart ${isHot ? 'is-hot' : 'is-normal'}" aria-hidden="true">♥</div>
      <div class="cr-gauge-main">
        <div class="cr-gauge-top tnum">
          <span class="cr-gauge-num">${runSummary.remainingLife}/${runSummary.maxLife}</span>
          <span class="cr-gauge-label">COURSE GAUGE</span>
        </div>
        <div class="cr-gauge-track">
          <div class="cr-gauge-fill ${isHot ? 'is-hot' : 'is-normal'}" style="width:${lifePct.toFixed(1)}%"></div>
        </div>
      </div>
    `;
  }

  if (els.resClearStatus) {
    els.resClearStatus.classList.toggle('failed', !runSummary.passed);
    els.resClearStatus.textContent = runSummary.passed
      ? isHot
        ? tr('course.hotClear')
        : tr('course.clear')
      : tr('course.failed');
  }
  if (els.resLife) {
    els.resLife.textContent = `${runSummary.remainingLife}/${runSummary.maxLife}`;
    els.resLife.classList.toggle('is-zero', runSummary.remainingLife <= 0);
  }
  if (els.resAccLabel) els.resAccLabel.textContent = tr('course.totalAccLabel');
  if (els.resAccuracy) {
    els.resAccuracy.innerHTML = `${accParts.main}<small>${accParts.sub}</small>`;
    els.resAccuracy.dataset.accTier = runSummary.passed ? 'ss' : 'd';
  }
  els.resAccDelta?.classList.add('hidden');

  if (els.resPerfBadge) {
    els.resPerfBadge.className = `res-perf-badge ${lampClass}`;
    els.resPerfBadge.textContent = lampLabel;
  }

  const counts = runSummary.counts || {};
  const setCount = (el, val) => {
    if (!el) return;
    el.textContent = String(val || 0);
    el.closest('.rj-row')?.classList.toggle('is-zero', (val || 0) === 0);
  };
  setCount(els.cntPP, counts.perfectPlus);
  setCount(els.cntP, counts.perfect);
  setCount(els.cntGr, counts.great);
  setCount(els.cntGo, counts.good);
  setCount(els.cntB, counts.bad);
  setCount(els.cntM, counts.miss);

  if (els.resRatingBox) {
    const forcedHtml = forcedChips.length
      ? `<div class="cr-forced-row">${forcedChips.map((ch) => `<span class="cr-forced-chip">${escapeHtml(ch)}</span>`).join('')}</div>`
      : '';
    const trophyHtml = runSummary.earnedTrophy
      ? `<div class="cr-trophy-card${isHot ? ' is-hot' : ''}">
          <span class="cr-trophy-badge">${escapeHtml(runSummary.earnedTrophy.rarity || 'R')}</span>
          <div class="cr-trophy-meta">
            <strong>${escapeHtml(runSummary.earnedTrophy.name)}</strong>
            <small>${escapeHtml(runSummary.earnedTrophy.unlockText || tr('course.trophyUnlocked'))}</small>
          </div>
        </div>`
      : '';
    els.resRatingBox.innerHTML = forcedHtml + trophyHtml;
  }
}

export function finishCourseSession() {
  sound.stopBgm();
  const ac = appState.activeCourse;
  if (!ac) {
    finishLiveSession();
    return;
  }

  const runSummary = summarizeCourseRun(ac);
  const liveOpts = getActiveLiveOptions();
  const liveSpeed = Number(liveOpts.Speed ?? appState.livePlaybackSpeed ?? 1.0) || 1.0;
  const isAutoPlay = Boolean(liveOpts.AutoPlay);
  const isSpeedModified = Boolean(runSummary.course?.isOfficial && Math.abs(liveSpeed - 1.0) > 1e-4);
  if (!isAutoPlay && !isSpeedModified) {
    recordCoursePlayResult(appState.profile, runSummary);
    saveProfile(appState.profile);
    actions.updateProfileHeaderChips?.();
  }

  renderCourseFinalResult(runSummary);
  actions.switchScreen?.('result');
}

function formatSignedMs(ms) {
  const n = Math.round(Number(ms) || 0);
  return `${n > 0 ? '+' : ''}${n}ms`;
}

export function renderResultOffsetSuggestion() {
  if (!els.resOffsetSuggestBar) return;
  const t = appState.lastResultTiming;
  if (!t || t.isAutoPlay || (t.offsetsMs?.length || 0) < 20) {
    els.resOffsetSuggestBar.classList.add('hidden');
    return;
  }
  const delta = -Math.round(Number(t.meanMs) || 0);
  if (Math.abs(delta) < 2) {
    els.resOffsetSuggestBar.classList.add('hidden');
    return;
  }
  const signed = formatSignedMs(delta);
  els.resOffsetSuggestBar.classList.remove('hidden');
  if (els.btnApplySongOffset) {
    els.btnApplySongOffset.disabled = Boolean(t.appliedSong);
    els.btnApplySongOffset.textContent = t.appliedSong
      ? tr('result.offsetApplied')
      : tr('result.applySongOffset', { delta: signed });
  }
  if (els.btnApplyGlobalOffset) {
    els.btnApplyGlobalOffset.disabled = Boolean(t.appliedGlobal);
    els.btnApplyGlobalOffset.textContent = t.appliedGlobal
      ? tr('result.offsetApplied')
      : tr('result.applyGlobalOffset', { delta: signed });
  }
  if (els.resOffsetSuggestStatus && !t.appliedSong && !t.appliedGlobal) {
    els.resOffsetSuggestStatus.classList.add('hidden');
    els.resOffsetSuggestStatus.textContent = '';
  }
}

export function initResultUI() {
  els.btnApplySongOffset?.addEventListener('click', () => {
    const t = appState.lastResultTiming;
    if (!t || t.appliedSong || !t.songId) return;
    const delta = -Math.round(Number(t.meanMs) || 0);
    if (Math.abs(delta) < 2) return;
    const detail = getChartOffsetDetail(t.songId, t.diffId);
    const scope = detail.hasChartOffset && !detail.hasSongOffset ? 'chart' : 'song';
    const prevEff = detail.effectiveOffsetMs;
    const baseVal = scope === 'chart' ? detail.chartOffsetMs : detail.songOffsetMs;
    const nextLayerVal = clampChartOffsetMs(baseVal + delta);
    const updated = setChartOffset({
      songId: t.songId,
      diffId: t.diffId,
      scope,
      offsetMs: nextLayerVal,
    });
    const nextEff = updated.offsetMs;
    t.appliedSong = true;
    renderResultOffsetSuggestion();
    if (els.resOffsetSuggestStatus) {
      els.resOffsetSuggestStatus.textContent = tr('result.offsetAppliedDetail', {
        prev: formatSignedMs(prevEff),
        next: formatSignedMs(nextEff),
      });
      els.resOffsetSuggestStatus.classList.remove('hidden');
    }
    actions.syncOptionsUI?.();
    actions.updateLobbyOffsetBadge?.();
  });

  els.btnApplyGlobalOffset?.addEventListener('click', () => {
    const t = appState.lastResultTiming;
    if (!t || t.appliedGlobal) return;
    const delta = -Math.round(Number(t.meanMs) || 0);
    if (Math.abs(delta) < 2) return;
    const prev = Math.round(Number(appState.options.AudioOffsetMs) || 0);
    const next = clampChartOffsetMs(prev + delta);
    appState.options.AudioOffsetMs = next;
    saveOptions(appState.options);
    t.appliedGlobal = true;
    renderResultOffsetSuggestion();
    if (els.resOffsetSuggestStatus) {
      els.resOffsetSuggestStatus.textContent = tr('result.offsetAppliedDetail', {
        prev: formatSignedMs(prev),
        next: formatSignedMs(next),
      });
      els.resOffsetSuggestStatus.classList.remove('hidden');
    }
    actions.syncOptionsUI?.();
  });
  els.btnResultOptions?.addEventListener('click', () => {
    actions.openQuickSettingsModal?.();
  });
  els.btnResultCourseTrackDetails?.addEventListener('click', () => {
    if (appState.lastCourseResult) {
      openCourseTrackDetailsModal(appState.lastCourseResult);
    }
  });
  els.btnResultReplay.addEventListener('click', () => {
    if (els.resultSingleView?.classList.contains('is-course-final') && appState.lastCourseResult) {
      actions.startCourseSession?.(appState.lastCourseResult.course, {
        gaugeMode: appState.lastCourseResult.gaugeMode,
      });
      return;
    }
    if (appState.activeCourse) return;
    actions.startLiveSession?.('live');
  });
  els.btnResultLobby.addEventListener('click', () => {
    const ac = appState.activeCourse;
    if (ac && ac.phase === 'track_result') {
      if (!ac.pendingFinal) {
        ac.trackIndex += 1;
        ac.phase = 'playing';
        actions.startLiveSession?.('live', { fromCourse: true });
        return;
      }
      ac.phase = 'final_result';
      finishCourseSession();
      return;
    }

    appState.activeCourse = null;
    if (appState.isReturningToLobby) return;
    const applyLobbyView = () => {
      appState.activeBackgroundImage = null;
      if (appState.lobbyMode === 'course') {
        actions.renderCourseView?.();
      } else {
        appState.pendingScrollToSelected = true;
        appState.pendingScrollBehavior = 'instant';
        actions.renderLobby?.();
        actions.updateLaunchCardAsync?.();
      }
      actions.switchScreen?.('lobby');
    };

    if (menuReturnTransition) {
      appState.isReturningToLobby = true;
      menuReturnTransition.show({
        isVisible: true,
        isLoading: false,
        tip: getRandomMenuReturnTip(appState.options.Language),
        onCovered: () => {
          applyLobbyView();
        },
        onComplete: () => {
          appState.isReturningToLobby = false;
          if (appState.lobbyMode !== 'course') {
            actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
          }
        },
      });
    } else {
      applyLobbyView();
      if (appState.lobbyMode !== 'course') {
        actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
      }
    }
  });
  const closeTrackDetails = () => els.courseTrackDetailsModal?.classList.add('hidden');
  document.getElementById('btnCloseCourseTrackDetails')?.addEventListener('click', closeTrackDetails);

  actions.finishLiveSession = finishLiveSession;
  actions.finishCourseSession = finishCourseSession;
  actions.renderCourseFinalResult = renderCourseFinalResult;
}
