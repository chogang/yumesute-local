/**
 * 라이브 스테이지 루프, 멀티터치 입력 및 판정/일시정지 컨트롤러
 */
import {
  CONFIG,
  formatKeyLabel,
  LANE_KEYS,
  LIFE_CONFIG,
  NOTE_PALETTES,
} from './config.js';
import { stageXToLaneFloat, timeToScaledTime } from './math.js';
import { compileChart, parseChartCsv, parseMusicConfig } from './parser.js';
import { clampLaneIndex } from './input.js';
import { JudgeEngine } from './judge.js';
import {
  applyCourseForcedOptions,
  COURSE_GAUGE_PRESETS,
  resolveCourseTracksForPlay,
} from './courses.js';
import { getPlayBackgroundUrl } from './utils.js';
import { getEffectiveAudioOffsetSec } from './storage-db.js';
import { LiveResultEffect, resolveLiveResultEffectType } from './live-result-effect.js';
import { getRandomMenuReturnTip, MenuReturnTransition, StageStartTransition } from './screen-transitions.js';
import {
  actions,
  appState,
  applyDiffChipStyle,
  cloneOptionsSnapshot,
  els,
  ensureBuiltinChartsLoaded,
  getActiveLiveOptions,
  isMobileTouchOnly,
  loadImageCached,
  pointerTracker,
  renderer,
  setLaunchStatus,
  sound,
  stageCanvas,
  tr,
  views,
} from './state.js';

// --- 이펙트 스폰 ---
export function spawnPillar(laneStart, laneEnd, color = [255, 110, 178], duration = 0.28, opts = null) {
  const isTick = Boolean(opts?.isTick);
  const maxAlpha = isTick ? (opts?.isHoldEighth ? 0.24 : 0.36) : 1;
  const existing = appState.pillars.find(
    (p) =>
      !p.isPress &&
      Boolean(p.isTick) === isTick &&
      p.laneStart === laneStart &&
      p.laneEnd === laneEnd &&
      (isTick || p.age < 0.05)
  );
  if (existing) {
    existing.age = 0;
    existing.duration = duration;
    existing.color = color;
    existing.maxAlpha = Math.max(existing.maxAlpha ?? maxAlpha, maxAlpha);
    existing.alpha = existing.maxAlpha;
    return;
  }
  if (appState.pillars.length >= 24) {
    appState.pillars.shift();
  }
  appState.pillars.push({
    laneStart,
    laneEnd,
    color,
    age: 0,
    duration,
    maxAlpha,
    alpha: maxAlpha,
    isTick,
  });
}

function spawnHitRing(laneStart, laneEnd, color = [255, 232, 165], extra = null) {
  const isCritical = Boolean(extra?.isCritical);
  const isScratch = Boolean(extra?.isScratch);
  const isFlick = Boolean(extra?.isFlick);
  const isHoldEnd = Boolean(extra?.isHoldEnd);
  const isTick = Boolean(extra?.isTick) && !isFlick;
  const isHoldEighth = Boolean(extra?.isHoldEighth);
  const keyMs = Number.isFinite(extra?.keyMs) ? extra.keyMs : Math.round(appState.songTime * 1000);
  const hasFlare = !isTick && (isCritical || isFlick || (isHoldEnd && isScratch));
  const duration = isTick ? (isHoldEighth ? 0.14 : 0.18) : 0.65;

  if (isTick) {
    const existing = appState.hitEffects.find(
      (fx) =>
        fx.isTick &&
        !fx.isFlick &&
        fx.laneStart === laneStart &&
        fx.laneEnd === laneEnd &&
        fx.age < 0.09
    );
    if (existing) {
      existing.age = 0;
      existing.effectiveAge = 0;
      existing.duration = duration;
      existing.progress = 0;
      existing.color = color;
      existing.isHoldEighth = existing.isHoldEighth && isHoldEighth;
      return;
    }
  } else {
    // BombControllerBase.SimulationHighSpeed (3.0x): 서로 다른 keyMs를 가진 기존 이펙트 가속
    for (const fx of appState.hitEffects) {
      if (!fx.isTick && fx.keyMs !== keyMs) {
        fx.speedUp = true;
      }
    }
  }

  if (appState.hitEffects.length >= 28) {
    appState.hitEffects.shift();
  }
  appState.hitEffects.push({
    laneStart,
    laneEnd,
    color,
    isCritical,
    isScratch,
    isFlick,
    isHoldEnd,
    isTick,
    isHoldEighth,
    hasFlare,
    keyMs,
    speedUp: false,
    flickDir: Number(extra?.dir) || 0,
    age: 0,
    effectiveAge: 0,
    duration,
    maxEffectLife: 0.6,
    progress: 0,
  });
}

// --- 악곡 종료 트랜지션 ---
const liveResultEffect = els.liveFinishOverlay ? new LiveResultEffect(els.liveFinishOverlay) : null;
const stageStartTransition = els.stageStartTransition
  ? new StageStartTransition(els.stageStartTransition, { playViewEl: views.play })
  : null;
const labMenuReturnPreview = els.menuReturnTransition
  ? new MenuReturnTransition(els.menuReturnTransition)
  : null;

function buildStageSongInfo(song, diff, courseMeta = null) {
  const baseCredits = song?.artist || '';
  const credits = courseMeta
    ? `TRACK ${courseMeta.trackIndex + 1}/${courseMeta.totalTracks} · ${courseMeta.courseTitle}${baseCredits ? ` · ${baseCredits}` : ''}`
    : baseCredits;
  return {
    title: song?.title || '',
    difficultyName: diff?.name || 'EXTRA',
    difficultyColor: diff?.id === 5 ? '#C084FC' : (diff?.color || '#f472b6'),
    levelBadge: diff?.level !== undefined && diff?.level !== null ? `Lv.${diff.level}` : '',
    jacketUrl: song?.coverUrl || '',
    credits,
  };
}

export function cancelLiveFinishTransition() {
  appState.isFinishingLive = false;
  liveResultEffect?.hide();
}

function completeLiveFinishTransition() {
  if (!appState.isFinishingLive) return;
  cancelLiveFinishTransition();

  const ac = appState.activeCourse;
  if (ac && appState.judgeEngine) {
    const sum = appState.judgeEngine.getSummary();
    const song = appState.selectedSong;
    const diff = appState.selectedDiff;
    let lifeAfter = Math.max(0, Math.round(Number(sum.life) || 0));
    let failed = Boolean(sum.failed) || lifeAfter <= 0;
    const clearDelta = Number(ac.lifeRules?.trackClearRecovery) || 0;
    if (!failed && clearDelta !== 0) {
      lifeAfter = Math.max(0, Math.min(ac.maxLife, lifeAfter + clearDelta));
      if (lifeAfter <= 0) {
        lifeAfter = 0;
        failed = true;
      }
    }
    ac.currentLife = lifeAfter;
    ac.trackResults.push({
      trackIndex: ac.trackIndex,
      song,
      diff,
      summary: sum,
      lifeAfter,
    });

    ac.failedAtTrack = failed ? ac.trackIndex : null;
    ac.pendingFinal = failed || ac.trackIndex + 1 >= ac.tracks.length;
    ac.phase = 'track_result';
    actions.finishLiveSession?.({
      courseTrackContext: {
        trackIndex: ac.trackIndex,
        totalTracks: ac.tracks.length,
        courseTitle: ac.course.name || ac.course.title,
        gaugeMode: ac.gaugeMode,
        isOfficial: Boolean(ac.course.isOfficial),
        remainingLife: lifeAfter,
        maxLife: ac.maxLife,
        failed,
        pendingFinal: ac.pendingFinal,
      },
    });
    return;
  }

  actions.finishLiveSession?.();
}

export function beginLiveFinishTransition({ courseFailed = false } = {}) {
  if (appState.isFinishingLive || appState.screen !== 'play' || !appState.judgeEngine) return;
  appState.isFinishingLive = true;
  appState.isPaused = false;
  appState.countdownSec = 0;
  sound.setHoldLoopActive(false);
  sound.stopBgm();
  pointerTracker.clear();
  els.pauseOverlay?.classList.add('hidden');
  els.countdownOverlay?.classList.add('hidden');
  stopPlayLoop();
  if (appState.compiledChart && appState.judgeEngine) {
    renderLiveFrame(new Set());
  }

  const sum = appState.judgeEngine.getSummary();
  const effectType = courseFailed ? 'FINISH' : resolveLiveResultEffectType(sum);

  if (liveResultEffect) {
    liveResultEffect.show({
      type: effectType,
      onComplete: () => completeLiveFinishTransition(),
    });
  } else {
    completeLiveFinishTransition();
  }
}

export async function startCourseSession(course, { gaugeMode = 'normal' } = {}) {
  if (!course || appState.isStartingLive) return;
  const resolvedTracks = resolveCourseTracksForPlay(
    course,
    appState.siriusSongs,
    appState.yaneuraSongs,
    appState.localSongs,
    appState.bookmarks?.folders || []
  );
  if (resolvedTracks.length === 0 || resolvedTracks.some((t) => !t.song || !t.diff)) {
    setLaunchStatus(tr('course.errMissingTrack'), true);
    return;
  }

  const isOfficial = Boolean(course.isOfficial);
  const preset =
    isOfficial
      ? gaugeMode === 'hot'
        ? COURSE_GAUGE_PRESETS.course_hot
        : COURSE_GAUGE_PRESETS.course_normal
      : null;

  const initialLife = Math.max(
    1,
    Math.round(Number(isOfficial ? course.initialLife : course.lifeRules?.initialLife) || 300)
  );
  const lifeRules = isOfficial
    ? {
        initialLife,
        maxLife: initialLife,
        recovery: false,
        recoveryMultiplier: 1.0,
        trackClearRecovery: 0,
        damage: { ...preset.damage },
      }
    : {
        initialLife,
        maxLife: initialLife,
        recovery: Boolean(course.lifeRules?.recovery),
        recoveryMultiplier: Number(course.lifeRules?.recoveryMultiplier) || 1.0,
        trackClearRecovery: Number(course.lifeRules?.trackClearRecovery) || 0,
        damage: { ...(course.lifeRules?.damage || COURSE_GAUGE_PRESETS.course_normal.damage) },
      };

  appState.lastCourseResult = null;
  appState.activeCourse = {
    course,
    gaugeMode: isOfficial && gaugeMode === 'hot' ? 'hot' : 'normal',
    tracks: resolvedTracks,
    trackIndex: 0,
    initialLife,
    maxLife: initialLife,
    currentLife: initialLife,
    lifeRules,
    forcedOptions: course.forcedOptions || {},
    trackResults: [],
    failedAtTrack: null,
    phase: 'playing',
    pendingFinal: false,
  };

  els.courseModal?.classList.add('hidden');
  return startLiveSession('live', { fromCourse: true });
}

// --- 라이브 시작 ---
export async function startLiveSession(mode = 'live', { fromCourse = false } = {}) {
  if (appState.isStartingLive) return;
  if (!fromCourse || mode === 'lab') {
    appState.activeCourse = null;
    appState.lastCourseResult = null;
  }
  cancelLiveFinishTransition();
  actions.stopLobbyPreviewUI?.();
  sound.ensureContext();
  appState.mode = mode;
  appState.isPaused = false;
  appState.countdownSec = 0;
  appState.pillars = [];
  appState.hitEffects = [];
  appState.judgmentBanner = null;
  appState.comboPopAge = 1;
  appState.comboFireAge = 1;
  appState.comboFireValue = 0;
  appState.lastComboMilestone = 0;
  appState.pauseOptionsSnapshot = null;
  appState.optionsOpenedDuringLive = false;
  resetLiveHudCache();
  actions.closeConfirmModal?.();
  pointerTracker.clear();

  els.pauseOverlay.classList.add('hidden');
  els.countdownOverlay.classList.add('hidden');

  if (mode === 'lab') {
    await ensureBuiltinChartsLoaded().catch(() => {});
    refreshCachedLaneKeyLabels();
    appState.labSnapshotMode = true;
    appState.options.ShowGuides = true;
    appState.options.CompareTrajectory = true;
    appState.options.EnableLift = true;
    appState.options.ProjectionModel = '3vp';
    appState.compiledChart = null;
    appState.judgeEngine = null;
    appState.activeBackgroundImage = null;
    sound.stopBgm();

    els.hudDiffBadge.textContent = '3-VP LAB';
    els.hudDiffBadge.style.setProperty('--diff-color', '#8b5cf6');
    els.hudDiffBadge.classList.remove('is-olivier');
    els.hudSongTitle.textContent = '3대 소실점 실측 검증 랩';
    els.hudLifeText.textContent = 'LAB MODE';
    els.hudLifeFill.style.width = '100%';
    els.hudLifeFill.classList.remove('danger');
    els.hudHiSpeedBadge.classList.add('hidden');
    els.labToolbar.classList.remove('hidden');
    syncLabButtons();
    actions.switchScreen?.('play');
    spawnPillar(0, 2, [255, 206, 86], 0.9);
    spawnPillar(10, 12, [255, 206, 86], 0.9);
    return;
  }

  // 실전 라이브 모드
  const ac = appState.activeCourse;
  if (ac) {
    const trk = ac.tracks[ac.trackIndex];
    if (!trk?.song || !trk?.diff) {
      appState.activeCourse = null;
      return;
    }
    appState.selectedSong = trk.song;
    appState.selectedDiff = trk.diff;
  }

  const song = appState.selectedSong;
  const diff = appState.selectedDiff;
  if (!song || !diff) return;

  const courseTitle = ac ? ac.course.name || ac.course.title : '';
  const courseMeta = ac
    ? {
        trackIndex: ac.trackIndex,
        totalTracks: ac.tracks.length,
        courseTitle,
      }
    : null;

  appState.isStartingLive = true;
  appState.isStageIntroActive = Boolean(stageStartTransition);
  els.btnStartLive.disabled = true;
  els.btnStartLiveText.textContent = 'LOADING…';
  setLaunchStatus(tr('live.loadingData'));

  let curtainClosed = !stageStartTransition;
  let dataReady = false;
  let loadFailed = false;
  let introCompleted = false;

  const syncHudCourseBadge = () => {
    if (!els.hudCourseBadge) return;
    if (ac) {
      const hotTag = ac.course.isOfficial && ac.gaugeMode === 'hot' ? ' · HOT' : '';
      els.hudCourseBadge.textContent = `TRACK ${ac.trackIndex + 1}/${ac.tracks.length}${hotTag}`;
      els.hudCourseBadge.classList.toggle('is-hot', ac.course.isOfficial && ac.gaugeMode === 'hot');
      els.hudCourseBadge.classList.remove('hidden');
    } else {
      els.hudCourseBadge.classList.add('hidden');
      els.hudCourseBadge.classList.remove('is-hot');
    }
  };

  const tryBeginGameplay = () => {
    if (!dataReady || !introCompleted || loadFailed) return;
    appState.isStageIntroActive = false;
    appState.isStartingLive = false;
    els.btnStartLive.disabled = false;
    els.btnStartLiveText.textContent = 'PLAY';
    setLaunchStatus('');
    if (sound.bgmBuffer) {
      sound.startBgm(0, appState.livePlaybackSpeed);
    }
    startPlayLoop();
  };

  if (stageStartTransition) {
    stageStartTransition.start({
      isLoading: true,
      songInfo: buildStageSongInfo(song, diff, courseMeta),
      onCurtainClosed: () => {
        curtainClosed = true;
        if (loadFailed) return;
        els.labToolbar.classList.add('hidden');
        els.hudDiffBadge.textContent = `${diff.name} ${diff.level}`;
        applyDiffChipStyle(els.hudDiffBadge, diff);
        els.hudSongTitle.textContent = song.title;
        syncHudCourseBadge();
        els.pauseSongInfo.textContent = ac
          ? `TRACK ${ac.trackIndex + 1}/${ac.tracks.length} · ${song.title} · ${diff.name} Lv.${diff.level}`
          : `${song.title} · ${diff.name} Lv.${diff.level}`;
        actions.switchScreen?.('play');
        if (dataReady && appState.compiledChart && appState.judgeEngine) {
          updateLiveHud();
          renderLiveFrame(new Set());
        }
      },
      onReadyToPlay: () => {
        introCompleted = true;
        tryBeginGameplay();
      },
    });
  }

  try {
    let liveOpts = cloneOptionsSnapshot(appState.options);
    if (ac) {
      liveOpts = applyCourseForcedOptions(liveOpts, ac.forcedOptions, {
        isOfficial: Boolean(ac.course.isOfficial),
      });
      liveOpts.CourseLifeRules = {
        ...ac.lifeRules,
        initialLife: ac.currentLife,
        maxLife: ac.maxLife,
      };
    }
    appState.liveSessionOptions = liveOpts;
    appState.liveSongId = song.id;
    appState.liveDiffId = diff.id;
    sound.setAutoOutputLatency(liveOpts.AutoOutputLatency !== false);
    sound.setMasterVolume(liveOpts.MasterVolume ?? 1.0);
    sound.setBgmVolume(liveOpts.BgmVolume);
    sound.setSfxVolume(liveOpts.SfxVolume);
    sound.setSfxEnabledMap(liveOpts.SfxEnabled);
    sound.setSfxVolume(liveOpts.SfxVolume);

    const { configCsv, chartCsv } = await actions.resolveSongChartData(song, diff);
    const cfg = parseMusicConfig(configCsv);
    const rawRows = parseChartCsv(chartCsv, cfg.delaySeconds);
    const compiled = compileChart(rawRows, liveOpts);

    if (compiled.notes.length === 0) {
      throw new Error('채보에 유효한 노트가 없습니다.');
    }

    // 배경 이미지 사전 로드 (사전 변환 WebP 직접 로드)
    appState.activeBackgroundImage = song.bgUrl ? loadImageCached(song.bgUrl) : null;

    // 음원 디코딩 (실제 music.mp3 / 업로드 오디오 / 내장 신스; 원격 음원 누락 시 무음 클럭 플레이 폴백)
    if (song.customAudioBuffer) {
      sound.bgmBuffer = song.customAudioBuffer;
    } else if (song.audioUrl) {
      setLaunchStatus(tr('live.loadingData'));
      try {
        await sound.loadAudioFromUrl(song.audioUrl);
      } catch {
        sound.clearBgmBuffer();
      }
    } else if (song.bpm) {
      setLaunchStatus(tr('live.loadingData'));
      await sound.prepareSynthSong(
        `${song.id}-bgm`,
        song.bpm,
        song.durationSec,
        cfg.delaySeconds,
        song.style
      );
    } else {
      sound.clearBgmBuffer();
    }

    // 오디오 길이에 맞춰 종료 시각 보정
    if (sound.bgmBuffer && sound.bgmBuffer.duration > 0) {
      const audioScaledDur = sound.bgmBuffer.duration / (liveOpts.Speed || 1.0);
      compiled.duration = Math.max(compiled.duration, audioScaledDur + 1.0);
    }

    appState.compiledChart = compiled;
    appState.livePlaybackSpeed = Number(liveOpts.Speed) || 1.0;
    appState.timeScaleCursor = 0;
    appState.pressPillars = new Array(CONFIG.lanes).fill(null);
    refreshCachedLaneKeyLabels();
    appState.comboPopAge = 1;
    appState.comboFireAge = 1;
    appState.comboFireValue = 0;
    appState.lastComboMilestone = 0;
    appState.judgeEngine = new JudgeEngine(compiled, liveOpts, {
      onSFX: (type, _noteTime, delaySec = 0) => {
        const whenCtxTime = sound.ctx && delaySec > 0 ? sound.ctx.currentTime + delaySec : null;
        sound.playHit(type, { whenCtxTime });
      },
      onPillar: (lStart, lEnd, color, dur, opts) => spawnPillar(lStart, lEnd, color, dur, opts),
      onHitRing: (lStart, lEnd, color, extra) => spawnHitRing(lStart, lEnd, color, extra),
      onJudge: (_note, meta, _fs, banner) => {
        if (banner) appState.judgmentBanner = banner;
        if (meta && meta.combo) {
          appState.comboPopAge = 0;
          const milestone = Math.floor((appState.judgeEngine?.combo || 0) / 100);
          if (milestone > appState.lastComboMilestone && milestone >= 1) {
            appState.lastComboMilestone = milestone;
            appState.comboFireValue = milestone * 100;
            appState.comboFireAge = 0;
          }
        } else if (meta && !meta.combo) {
          appState.lastComboMilestone = 0;
        }
      },
    });

    const audioOffsetSec = getLiveEffectiveAudioOffsetSec(liveOpts);
    appState.songTime = audioOffsetSec;
    appState.prevSongTime = appState.songTime;
    dataReady = true;

    if (stageStartTransition) {
      if (curtainClosed) {
        updateLiveHud();
        renderLiveFrame(new Set());
      }
      stageStartTransition.setLoading(false);
    } else {
      els.labToolbar.classList.add('hidden');
      els.hudDiffBadge.textContent = `${diff.name} ${diff.level}`;
      applyDiffChipStyle(els.hudDiffBadge, diff);
      els.hudSongTitle.textContent = song.title;
      syncHudCourseBadge();
      els.pauseSongInfo.textContent = ac
        ? `TRACK ${ac.trackIndex + 1}/${ac.tracks.length} · ${song.title} · ${diff.name} Lv.${diff.level}`
        : `${song.title} · ${diff.name} Lv.${diff.level}`;
      updateLiveHud();
      setLaunchStatus('');
      actions.switchScreen?.('play');
      introCompleted = true;
      tryBeginGameplay();
    }
  } catch (err) {
    loadFailed = true;
    stageStartTransition?.abort();
    appState.isStageIntroActive = false;
    appState.isStartingLive = false;
    els.btnStartLive.disabled = false;
    els.btnStartLiveText.textContent = 'PLAY';
    if (curtainClosed && appState.screen === 'play') {
      actions.switchScreen?.('lobby');
    }
    setLaunchStatus(`로드 오류: ${err.message}`, true);
  }
}

const _liveHudCache = {
  lifePct: -1,
  danger: null,
  lifeText: '',
  hsText: null,
};

function resetLiveHudCache() {
  _liveHudCache.lifePct = -1;
  _liveHudCache.danger = null;
  _liveHudCache.lifeText = '';
  _liveHudCache.hsText = null;
}

function updateLiveHud() {
  if (!appState.judgeEngine || !appState.compiledChart) return;
  const life = Number(appState.judgeEngine.life) || 0;
  const maxLife = Math.max(1, Number(appState.judgeEngine.maxLife) || LIFE_CONFIG.max);
  const failed = Boolean(appState.judgeEngine.failed);
  const lifePct = Math.round(Math.max(0, Math.min(100, (life / maxLife) * 100)) * 10) / 10;
  const isDanger = failed || lifePct < 25;
  const lifeText = failed
    ? 'LIFE 0 (FAILED)'
    : appState.activeCourse
      ? `LIFE ${Math.round(life)} / ${maxLife}`
      : `LIFE ${Math.round(life)}`;

  if (_liveHudCache.lifePct !== lifePct) {
    _liveHudCache.lifePct = lifePct;
    els.hudLifeFill.style.width = `${lifePct}%`;
  }
  if (_liveHudCache.danger !== isDanger) {
    _liveHudCache.danger = isDanger;
    els.hudLifeFill.classList.toggle('danger', isDanger);
  }
  if (els.hudLifeFill) {
    const isCourse = Boolean(appState.activeCourse);
    const isCourseHot = isCourse && appState.activeCourse?.gaugeMode === 'hot';
    els.hudLifeFill.classList.toggle('is-course-normal', isCourse && !isCourseHot);
    els.hudLifeFill.classList.toggle('is-course-hot', isCourse && isCourseHot);
  }
  if (_liveHudCache.lifeText !== lifeText) {
    _liveHudCache.lifeText = lifeText;
    els.hudLifeText.textContent = lifeText;
  }

  const segs = appState.compiledChart.timeScales;
  let currScale = 1.0;
  if (segs && segs.length > 0) {
    let idx = appState.timeScaleCursor || 0;
    if (idx >= segs.length || segs[idx].time > appState.songTime) {
      idx = 0;
    }
    while (idx + 1 < segs.length && segs[idx + 1].time <= appState.songTime) {
      idx += 1;
    }
    appState.timeScaleCursor = idx;
    currScale = segs[idx].scale;
  }
  const hsText = Math.abs(currScale - 1.0) > 0.02 ? `HS ${currScale.toFixed(2)}×` : '';
  if (_liveHudCache.hsText !== hsText) {
    _liveHudCache.hsText = hsText;
    if (hsText) {
      els.hudHiSpeedBadge.textContent = hsText;
      els.hudHiSpeedBadge.classList.remove('hidden');
    } else {
      els.hudHiSpeedBadge.classList.add('hidden');
    }
  }
}

export function pauseLive() {
  if (appState.screen !== 'play' || appState.mode === 'lab' || appState.isFinishingLive || appState.isStageIntroActive) return;
  appState.isPaused = true;
  appState.countdownSec = 0;
  els.countdownOverlay.classList.add('hidden');
  pointerTracker.clear();
  sound.stopBgm();
  els.btnRestart?.classList.toggle('hidden', Boolean(appState.activeCourse));
  els.pauseOverlay.classList.remove('hidden');
  stopPlayLoop();
  if (appState.compiledChart && appState.judgeEngine) {
    renderLiveFrame(new Set());
  }
}

export function resumeLiveWithCountdown() {
  if (appState.screen !== 'play' || appState.mode !== 'live' || appState.isFinishingLive) return;
  sound.unlockOnGesture();
  els.pauseOverlay.classList.add('hidden');
  appState.isPaused = true;
  appState.countdownSec = 3.0;
  els.countdownNum.textContent = '3';
  els.countdownOverlay.classList.remove('hidden');
  lastTs = performance.now();
  startPlayLoop();
}


export function syncLabButtons() {
  const o = appState.options;
  els.labBtnSnapshot.classList.toggle('active', appState.labSnapshotMode);
  els.labBtnGuides.classList.toggle('active', o.ShowGuides);
  els.labBtnCompare.classList.toggle('active', o.CompareTrajectory);
  els.labBtnLift.classList.toggle('active', o.EnableLift);
  els.labBtnPivot.classList.toggle('active', o.ShowPivot);
  els.labBtnZoom.classList.toggle('active', o.ZoomOut);
  els.labBtnThickness.textContent = `두께 ${o.NoteThickness}`;
}

export function getLiveEffectiveAudioOffsetSec(liveOpts = getActiveLiveOptions()) {
  return getEffectiveAudioOffsetSec(liveOpts, appState.liveSongId, appState.liveDiffId);
}

export function getCurrentLiveSongTime() {
  const liveOpts = getActiveLiveOptions();
  const audioOffsetSec = getLiveEffectiveAudioOffsetSec(liveOpts);
  const audioTime = sound.getBgmChartTime();
  if (audioTime !== null) {
    return Math.max(appState.songTime, audioTime + audioOffsetSec);
  }
  return appState.songTime;
}

export function renderLiveFrame(activeLanes) {
  if (appState.screen !== 'play' || !appState.compiledChart || !appState.judgeEngine) return;
  const liveOpts = getActiveLiveOptions();
  const videoOffsetSec = (Number(liveOpts.VideoOffsetMs) || 0) / 1000;
  const visualNowSec = appState.songTime + videoOffsetSec;
  const scaledNow = timeToScaledTime(visualNowSec, appState.compiledChart.timeScales);
  renderer.render({
    options: liveOpts,
    nowSec: visualNowSec,
    scaledNow,
    chart: appState.compiledChart,
    judgeEngine: appState.judgeEngine,
    backgroundImage: appState.activeBackgroundImage,
    pressedLanes: activeLanes,
    pillars: appState.pillars,
    hitEffects: appState.hitEffects,
    judgmentBanner: appState.judgmentBanner,
    comboPopAge: appState.comboPopAge,
    comboFireAge: appState.comboFireAge,
    comboFireValue: appState.comboFireValue,
    snapshotNotes: null,
    showKeyHints: appState.cachedShowKeyHints ?? !isMobileTouchOnly(),
    laneKeyLabels: appState.cachedLaneKeyLabels || LANE_KEYS,
  });
}

export function processLiveInputImmediate(pointerId = null) {
  if (
    appState.screen !== 'play' ||
    appState.mode !== 'live' ||
    appState.isPaused ||
    appState.isFinishingLive ||
    appState.countdownSec > 0 ||
    !appState.judgeEngine ||
    !appState.compiledChart
  ) {
    return 0;
  }
  const liveNow = getCurrentLiveSongTime();
  const prevJudged = appState.judgeEngine.judgedCount;
  appState.prevSongTime = appState.songTime;
  appState.songTime = Math.max(appState.songTime, liveNow);

  appState.judgeEngine.update(appState.prevSongTime, appState.songTime, pointerTracker.getAll());
  sound.setHoldLoopActive(appState.judgeEngine.activeHoldIds.size > 0);
  if (pointerId !== null) {
    pointerTracker.clearPointerStarted(pointerId);
  }

  return appState.judgeEngine.judgedCount - prevJudged;
}

// --- 멀티터치 PointerEvent 입력 파이프라인 ---
stageCanvas.addEventListener(
  'pointerdown',
  (e) => {
    if (appState.screen !== 'play' || appState.isPaused || appState.isFinishingLive || appState.countdownSec > 0) return;
    e.preventDefault();
    if (!sound.ctx || sound.ctx.state !== 'running') {
      sound.ensureContext();
    }
    try {
      stageCanvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const pt = renderer.clientToStage(e.clientX, e.clientY);
    const laneFloat = stageXToLaneFloat(pt.x, renderer.metrics);
    const liveNow = appState.mode === 'live' ? getCurrentLiveSongTime() : appState.songTime;
    pointerTracker.down(e.pointerId, laneFloat, pt.x, pt.y, liveNow);

    const laneIdx = clampLaneIndex(laneFloat);
    if (laneIdx >= 0) {
      spawnPillar(laneIdx, laneIdx + 1, NOTE_PALETTES.tap.pillarColor, 0.22);
    }
    const hitCount = processLiveInputImmediate(e.pointerId);
    if (laneIdx >= 0) {
      if (appState.mode === 'lab') sound.playHit('perfect');
      else if (hitCount === 0 && !getActiveLiveOptions().AutoPlay) sound.playHit('stage');
    }
  },
  { passive: false }
);

stageCanvas.addEventListener(
  'pointermove',
  (e) => {
    if (!pointerTracker.pointers.has(e.pointerId)) return;
    e.preventDefault();
    const pt = renderer.clientToStage(e.clientX, e.clientY);
    const laneFloat = stageXToLaneFloat(pt.x, renderer.metrics);
    const prevLane = clampLaneIndex(pointerTracker.pointers.get(e.pointerId).laneFloat);
    const liveNow = appState.mode === 'live' ? getCurrentLiveSongTime() : appState.songTime;
    pointerTracker.move(e.pointerId, laneFloat, pt.x, pt.y, liveNow);
    const nextLane = clampLaneIndex(laneFloat);
    if (nextLane !== prevLane && nextLane >= 0) {
      spawnPillar(nextLane, nextLane + 1, NOTE_PALETTES.tap.pillarColor, 0.16);
    }
    if (
      appState.screen === 'play' &&
      appState.mode === 'live' &&
      !appState.isPaused &&
      !appState.isFinishingLive &&
      appState.countdownSec <= 0 &&
      appState.judgeEngine
    ) {
      appState.songTime = Math.max(appState.songTime, liveNow);
      appState.judgeEngine.updateFlicksOnly(appState.songTime, pointerTracker.getAll());
    }
  },
  { passive: false }
);

function handlePointerUp(e) {
  if (!pointerTracker.pointers.has(e.pointerId)) return;
  const liveNow = appState.mode === 'live' ? getCurrentLiveSongTime() : appState.songTime;
  pointerTracker.up(e.pointerId, liveNow);
}
stageCanvas.addEventListener('pointerup', handlePointerUp);
stageCanvas.addEventListener('pointercancel', handlePointerUp);
stageCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

// 모바일 iOS Safari / Android Chrome 홀드(길게 누르기) 및 세 손가락 텍스트 편집 제스처(Undo/Redo/Copy/Paste HUD) 완전 차단
const blockNativeTouchMenu = (e) => {
  if (appState.screen === 'play') {
    e.preventDefault();
  }
};
stageCanvas.addEventListener('touchstart', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('touchmove', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('touchend', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('touchcancel', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('gesturestart', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('gesturechange', blockNativeTouchMenu, { passive: false });
stageCanvas.addEventListener('gestureend', blockNativeTouchMenu, { passive: false });

// iOS Safari 3손가락 제스처 및 전역 기본 제스처 캡처 단계 차단
const blockPlayGesturesCapture = (e) => {
  if (appState.screen !== 'play' || appState.isPaused) return;
  if (e.target && typeof e.target.closest === 'function' && e.target.closest('.modal-backdrop')) {
    return;
  }
  const touchCount = e.touches ? e.touches.length : 0;
  const changedCount = e.changedTouches ? e.changedTouches.length : 0;
  const isThreeFinger = touchCount >= 3 || (e.type === 'touchstart' && touchCount + changedCount >= 3);
  const isGestureEvt = e.type.startsWith('gesture');
  const targetInteractive =
    e.target && typeof e.target.closest === 'function'
      ? e.target.closest('button, input, select, label, a')
      : null;

  if (isThreeFinger || isGestureEvt || !targetInteractive) {
    if (e.cancelable) e.preventDefault();
  }
};
window.addEventListener('touchstart', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('touchmove', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('touchend', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('touchcancel', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('gesturestart', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('gesturechange', blockPlayGesturesCapture, { passive: false, capture: true });
window.addEventListener('gestureend', blockPlayGesturesCapture, { passive: false, capture: true });

document.addEventListener('selectstart', (e) => {
  if (appState.screen === 'play') {
    e.preventDefault();
  }
});
document.addEventListener('selectionchange', () => {
  if (appState.screen === 'play') {
    try {
      window.getSelection?.()?.removeAllRanges();
    } catch {
      // ignore
    }
  }
});
document.addEventListener('beforeinput', (e) => {
  if (appState.screen === 'play' && !e.target?.closest?.('input, textarea')) {
    e.preventDefault();
  }
});
['copy', 'cut', 'paste'].forEach((evtName) => {
  document.addEventListener(evtName, (e) => {
    if (appState.screen === 'play') {
      e.preventDefault();
    }
  });
});
document.addEventListener('contextmenu', (e) => {
  if (appState.screen === 'play') {
    e.preventDefault();
  }
});

// 브라우저 자동재생 정책으로 첫 제스처 전 보류된 미리듣기를 첫 터치/클릭 시 즉시 시작
const unlockPendingAutoPreview = () => {
  if (
    appState.screen === 'lobby' &&
    appState.pendingAutoPreviewUrl &&
    sound.enabled &&
    !appState.previewUserMuted &&
    appState.selectedSong
  ) {
    appState.pendingAutoPreviewUrl = null;
    actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
  }
};
window.addEventListener('pointerdown', unlockPendingAutoPreview, { capture: true, passive: true });
window.addEventListener('keydown', unlockPendingAutoPreview, { capture: true, passive: true });


els.btnPauseLive.addEventListener('click', () => {
  if (appState.mode === 'lab') {
    actions.switchScreen?.('lobby');
    actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
  } else {
    pauseLive();
  }
});


export function performExitToLobby() {
  cancelLiveFinishTransition();
  stageStartTransition?.abort();
  appState.isStageIntroActive = false;
  sound.stopBgm();
  appState.isPaused = false;
  appState.countdownSec = 0;
  appState.pauseOptionsSnapshot = null;
  appState.optionsOpenSnapshot = null;
  appState.optionsOpenedDuringLive = false;
  appState.liveSessionOptions = null;
  appState.activeCourse = null;
  appState.activeBackgroundImage = null;
  pointerTracker.clear();
  els.countdownOverlay.classList.add('hidden');
  els.pauseOverlay.classList.add('hidden');
  actions.closeConfirmModal?.();
  if (appState.lobbyMode === 'course') {
    actions.renderCourseView?.();
  }
  actions.switchScreen?.('lobby');
  actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
}

els.btnResume.addEventListener('click', resumeLiveWithCountdown);
els.btnRestart.addEventListener('click', () => {
  actions.openConfirmModal?.({
    title: tr('pauseConfirm.restartTitle'),
    desc: tr('pauseConfirm.restartDesc'),
    primaryActions: [],
    subActions: [
      {
        label: tr('common.no'),
        className: 'secondary-btn',
        onClick: () => {},
      },
      {
        label: tr('common.yes'),
        className: 'primary-btn btn-rose-confirm',
        onClick: () => {
          if (appState.activeCourse) {
            startCourseSession(appState.activeCourse.course, {
              gaugeMode: appState.activeCourse.gaugeMode,
            });
          } else {
            startLiveSession('live');
          }
        },
      },
    ],
  });
});


els.btnPauseOptions.addEventListener('click', () => {
  actions.syncOptionsUI?.();
  const snap = JSON.stringify(appState.options);
  appState.pauseOptionsSnapshot = snap;
  appState.optionsOpenSnapshot = snap;
  appState.optionsOpenedDuringLive = true;
  if (els.profileBackupStatus) els.profileBackupStatus.textContent = '';
  const body = els.optionsModal?.querySelector('.options-body');
  if (body) body.scrollTop = 0;
  els.optionsModal.classList.remove('hidden');
  requestAnimationFrame(actions.refreshAllFastScrollbars);
});
els.btnExitToLobby.addEventListener('click', () => {
  actions.openConfirmModal?.({
    title: tr('pauseConfirm.exitTitle'),
    desc: tr('pauseConfirm.exitDesc'),
    primaryActions: [],
    subActions: [
      {
        label: tr('common.no'),
        className: 'secondary-btn',
        onClick: () => {},
      },
      {
        label: tr('common.yes'),
        className: 'primary-btn btn-rose-confirm',
        onClick: performExitToLobby,
      },
    ],
  });
});

els.labBtnSnapshot.addEventListener('click', () => {
  appState.labSnapshotMode = !appState.labSnapshotMode;
  syncLabButtons();
});
els.labBtnGuides.addEventListener('click', () => {
  appState.options.ShowGuides = !appState.options.ShowGuides;
  syncLabButtons();
});
els.labBtnCompare.addEventListener('click', () => {
  appState.options.CompareTrajectory = !appState.options.CompareTrajectory;
  syncLabButtons();
});
els.labBtnLift.addEventListener('click', () => {
  appState.options.EnableLift = !appState.options.EnableLift;
  syncLabButtons();
});
els.labBtnPivot.addEventListener('click', () => {
  appState.options.ShowPivot = !appState.options.ShowPivot;
  syncLabButtons();
});
els.labBtnZoom.addEventListener('click', () => {
  appState.options.ZoomOut = !appState.options.ZoomOut;
  syncLabButtons();
});
els.labBtnThickness.addEventListener('click', () => {
  const cycle = [1, 5, 10];
  const idx = cycle.indexOf(Math.round(appState.options.NoteThickness));
  appState.options.NoteThickness = cycle[(idx + 1) % cycle.length];
  syncLabButtons();
});
for (const btn of els.labToolbar?.querySelectorAll('[data-lab-result-effect]') || []) {
  btn.addEventListener('click', () => {
    if (appState.mode !== 'lab' || !liveResultEffect) return;
    const type = btn.getAttribute('data-lab-result-effect') || 'CLEAR';
    appState.isFinishingLive = true;
    stopPlayLoop();
    liveResultEffect.show({
      type,
      onComplete: () => {
        appState.isFinishingLive = false;
        startPlayLoop();
      },
    });
  });
}
for (const btn of els.labToolbar?.querySelectorAll('[data-lab-transition]') || []) {
  btn.addEventListener('click', () => {
    if (appState.mode !== 'lab') return;
    const kind = btn.getAttribute('data-lab-transition');
    if (kind === 'stageStart' && stageStartTransition) {
      appState.isStageIntroActive = true;
      stopPlayLoop();
      const songInfo = appState.selectedSong && appState.selectedDiff
        ? buildStageSongInfo(appState.selectedSong, appState.selectedDiff)
        : {
            title: '3대 소실점 실측 검증 랩',
            difficultyName: 'STELLA',
            difficultyColor: '#a855f7',
            levelBadge: 'Lv.26',
            jacketUrl: '',
            credits: 'SIRIUS 3-VP LAB',
          };
      stageStartTransition.start({
        isLoading: false,
        songInfo,
        onReadyToPlay: () => {
          appState.isStageIntroActive = false;
          startPlayLoop();
        },
      });
    } else if (kind === 'menuReturn' && labMenuReturnPreview) {
      labMenuReturnPreview.show({
        isVisible: true,
        isLoading: false,
        tip: getRandomMenuReturnTip(appState.options.Language),
      });
    }
  });
}
els.labBtnExit.addEventListener('click', () => {
  cancelLiveFinishTransition();
  stageStartTransition?.abort();
  labMenuReturnPreview?.hide();
  appState.isStageIntroActive = false;
  appState.options.ZoomOut = false;
  appState.options.ShowGuides = false;
  appState.options.CompareTrajectory = false;
  actions.switchScreen?.('lobby');
  actions.autoPlayPreviewForSong?.(appState.selectedSong, true);
});


// --- 메인 60/120fps 애니메이션 루프 (플레이 화면에서만 온디맨드 구동) ---
export function refreshCachedLaneKeyLabels() {
  appState.cachedLaneKeyLabels = (appState.options.LaneKeys || LANE_KEYS).map(formatKeyLabel);
  appState.cachedShowKeyHints = !isMobileTouchOnly();
}

const FRAME_60_MS = 1000 / 60;
let lastTs = performance.now();
let nextRenderTargetTs = 0;
let playRafId = 0;

export function isPlayLoopRunning() {
  return Boolean(playRafId);
}

export function shouldRunPlayLoop() {
  if (appState.screen !== 'play') return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  if (appState.isFinishingLive || appState.isStageIntroActive) return false;
  if (appState.mode === 'lab') return true;
  return !appState.isPaused || appState.countdownSec > 0;
}

export function stopPlayLoop() {
  if (playRafId) {
    cancelAnimationFrame(playRafId);
    playRafId = 0;
  }
}

export function startPlayLoop() {
  if (!shouldRunPlayLoop()) {
    stopPlayLoop();
    return;
  }
  if (playRafId) return;
  lastTs = performance.now();
  nextRenderTargetTs = 0;
  playRafId = requestAnimationFrame(tick);
}

function tick(now) {
  playRafId = 0;
  const activeOpts = appState.mode === 'lab' ? appState.options : getActiveLiveOptions();
  if (!activeOpts.HighFpsMode) {
    if (nextRenderTargetTs > 0 && now + 2.5 < nextRenderTargetTs) {
      if (shouldRunPlayLoop()) {
        playRafId = requestAnimationFrame(tick);
      }
      return;
    }
    nextRenderTargetTs =
      nextRenderTargetTs > 0 && now - nextRenderTargetTs < FRAME_60_MS * 2
        ? nextRenderTargetTs + FRAME_60_MS
        : now + FRAME_60_MS;
  } else {
    nextRenderTargetTs = 0;
  }

  const rawDt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
  lastTs = now;
  appState.nowSec = now / 1000;

  if (appState.screen === 'play') {
    if (appState.countdownSec > 0) {
      appState.countdownSec -= rawDt;
      if (appState.countdownSec <= 0) {
        appState.countdownSec = 0;
        els.countdownOverlay.classList.add('hidden');
        if (els.pauseOverlay.classList.contains('hidden')) {
          appState.isPaused = false;
          if (sound.bgmBuffer) {
            const liveOpts = getActiveLiveOptions();
            const audioOffsetSec = getLiveEffectiveAudioOffsetSec(liveOpts);
            sound.startBgm(
              Math.max(0, appState.songTime - audioOffsetSec),
              appState.livePlaybackSpeed || liveOpts.Speed
            );
          }
        }
      } else {
        els.countdownNum.textContent = String(Math.ceil(appState.countdownSec));
      }
    }

    for (let i = appState.pillars.length - 1; i >= 0; i--) {
      const p = appState.pillars[i];
      p.age += rawDt;
      p.alpha = (p.maxAlpha ?? 1) * Math.max(0, 1 - p.age / p.duration);
      if (p.age >= p.duration) {
        if (p.isPress && appState.pressPillars && appState.pressPillars[p.laneStart] === p) {
          appState.pressPillars[p.laneStart] = null;
        }
        const last = appState.pillars.pop();
        if (i < appState.pillars.length) appState.pillars[i] = last;
      }
    }
    for (let i = appState.hitEffects.length - 1; i >= 0; i--) {
      const fx = appState.hitEffects[i];
      fx.age += rawDt;
      fx.effectiveAge = (fx.effectiveAge ?? 0) + rawDt * (fx.speedUp ? 3.0 : 1.0);
      fx.progress = Math.min(1, fx.effectiveAge / fx.duration);
      if (fx.age >= fx.duration || (!fx.isTick && fx.effectiveAge >= (fx.maxEffectLife ?? 0.6))) {
        const last = appState.hitEffects.pop();
        if (i < appState.hitEffects.length) appState.hitEffects[i] = last;
      }
    }
    if (appState.comboPopAge < 1) {
      appState.comboPopAge = Math.min(1, appState.comboPopAge + rawDt);
    }
    if (appState.comboFireAge < 1) {
      appState.comboFireAge = Math.min(1, appState.comboFireAge + rawDt);
    }
    if (appState.judgmentBanner) {
      appState.judgmentBanner.age += rawDt;
      appState.judgmentBanner.alpha = Math.max(
        0,
        1 - appState.judgmentBanner.age / appState.judgmentBanner.duration
      );
      if (appState.judgmentBanner.age >= appState.judgmentBanner.duration) {
        appState.judgmentBanner = null;
      }
    }

    const activeLanes = pointerTracker.getActiveLanes();
    if (!appState.pressPillars) appState.pressPillars = new Array(CONFIG.lanes).fill(null);
    for (const lane of activeLanes) {
      const existingPress = appState.pressPillars[lane];
      if (existingPress) {
        existingPress.age = 0;
        existingPress.alpha = 0.45;
      } else {
        const pressP = {
          laneStart: lane,
          laneEnd: lane + 1,
          color: [255, 136, 200],
          age: 0,
          duration: 0.035,
          maxAlpha: 0.45,
          alpha: 0.45,
          isPress: true,
        };
        appState.pressPillars[lane] = pressP;
        appState.pillars.push(pressP);
      }
    }

    if (appState.mode === 'lab') {
      renderer.render({
        options: appState.options,
        nowSec: appState.nowSec,
        scaledNow: appState.nowSec,
        chart: null,
        judgeEngine: null,
        backgroundImage: null,
        pressedLanes: activeLanes,
        pillars: appState.pillars,
        hitEffects: appState.hitEffects,
        judgmentBanner: null,
        snapshotNotes: appState.labSnapshotMode ? appState.labSnapshotNotes : null,
        showKeyHints: appState.cachedShowKeyHints ?? !isMobileTouchOnly(),
        laneKeyLabels: appState.cachedLaneKeyLabels || LANE_KEYS,
      });
      pointerTracker.endFrame();
    } else if (appState.compiledChart && appState.judgeEngine) {
      if (!appState.isPaused && appState.countdownSec <= 0) {
        appState.prevSongTime = appState.songTime;
        const liveOpts = getActiveLiveOptions();
        const audioOffsetSec = getLiveEffectiveAudioOffsetSec(liveOpts);
        const audioTime = sound.getBgmChartTime();
        if (audioTime !== null) {
          appState.songTime = Math.max(appState.songTime, audioTime + audioOffsetSec);
        } else {
          appState.songTime += rawDt;
        }

        const pointers = pointerTracker.getAll();
        appState.judgeEngine.update(appState.prevSongTime, appState.songTime, pointers);
        sound.setHoldLoopActive(appState.judgeEngine.activeHoldIds.size > 0);
        pointerTracker.endFrame();
        updateLiveHud();

        if (!appState.isFinishingLive && appState.songTime >= appState.compiledChart.duration) {
          sound.setHoldLoopActive(false);
          beginLiveFinishTransition();
        }
      } else {
        sound.setHoldLoopActive(false);
      }

      if (appState.screen === 'play') {
        renderLiveFrame(activeLanes);
      }
    }
  }

  if (shouldRunPlayLoop()) {
    playRafId = requestAnimationFrame(tick);
  }
}

export function initLiveController() {
  actions.startLiveSession = startLiveSession;
  actions.startCourseSession = startCourseSession;
  actions.pauseLive = pauseLive;
  actions.refreshCachedLaneKeyLabels = refreshCachedLaneKeyLabels;
  actions.resumeLiveWithCountdown = resumeLiveWithCountdown;
  actions.performExitToLobby = performExitToLobby;
  actions.renderLiveFrame = renderLiveFrame;
  actions.startPlayLoop = startPlayLoop;
  actions.stopPlayLoop = stopPlayLoop;
  actions.shouldRunPlayLoop = shouldRunPlayLoop;
  actions.syncLabButtons = syncLabButtons;
  actions.resetLiveHudCache = resetLiveHudCache;
}
