/**
 * Layer 5: Judge & Scoring Engine (명세서 Section 6)
 * - 5단계 판정 윈도우 (±25ms / ±40ms / ±70ms / ±100ms / ±125ms)
 * - 101.00% 정확도 스케일 (totalAccuracy = judgedNoteCount * 1.01)
 * - 라이프(1000 시작, 일반/플릭/홀드끝 Miss -80, 사운드/8분틱 Miss -40)
 * - 노트 유형별 상태 머신: FlatNote, FlickNote, HoldEnd, NontailHoldEnd, ScratchHoldEnd, Sound, HoldEighth
 * - FAST/SLOW 표시 기준(JudgeType), AutoPlay, AutoSFX 지원
 */

import {
  GIMMICK_TYPE,
  JUDGMENT_META,
  JUDGMENT_WINDOWS,
  LIFE_CONFIG,
  NOTE_PALETTES,
} from './config.js';
import { ClaimManager, findHoldTouch, findScratchMotion } from './input.js';

/**
 * 시간 오차(dt = touchTime - noteTime)에 따른 5단계 판정 등급 계산
 */
export function evaluateTimingDelta(dt) {
  const absDt = Math.abs(dt);
  if (absDt <= JUDGMENT_WINDOWS.perfectPlus) return JUDGMENT_META.perfectPlus;
  if (absDt <= JUDGMENT_WINDOWS.perfect) return JUDGMENT_META.perfect;
  if (absDt <= JUDGMENT_WINDOWS.great) return JUDGMENT_META.great;
  if (absDt <= JUDGMENT_WINDOWS.good) return JUDGMENT_META.good;
  if (absDt <= JUDGMENT_WINDOWS.bad) return JUDGMENT_META.bad;
  return JUDGMENT_META.miss;
}

/**
 * HoldEighth (type=900) 완화 판정 규칙 (명세서 Section 6.2):
 * Abs(t - beat) <= judgment.great -> Perfect+
 * Abs(t - beat) <= judgment.bad -> Good
 * 초과 -> Miss
 */
export function evaluateHoldEighthDelta(dt) {
  const absDt = Math.abs(dt);
  if (absDt <= JUDGMENT_WINDOWS.great) return JUDGMENT_META.perfectPlus;
  if (absDt <= JUDGMENT_WINDOWS.bad) return JUDGMENT_META.good;
  return JUDGMENT_META.miss;
}

function createEmptyNoteTypeStat() {
  return {
    counts: { perfectPlus: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0 },
    fast: { perfectPlus: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0 },
    slow: { perfectPlus: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0 },
  };
}

function classifyNoteTypeForStats(note) {
  if (!note) return 'tap';
  if (
    note.category === 'flick' ||
    note.category === 'soundPurple' ||
    (note.category === 'hold' && note.isScratch)
  ) {
    return 'flick';
  }
  if (
    note.category === 'hold' ||
    note.category === 'sound' ||
    note.category === 'holdEighth' ||
    note.isHoldStart
  ) {
    return 'hold';
  }
  if (note.isCritical) return 'critical';
  return 'tap';
}

export class JudgeEngine {
  constructor(compiledChart, options = {}, callbacks = {}) {
    this.chart = compiledChart;
    this.options = options;
    this.callbacks = callbacks; // { onJudge, onSFX, onPillar, onHitRing }
    this.claimManager = new ClaimManager();

    this.reset();
  }

  reset() {
    this.states = new Map();
    this._autoSfxNotes = [];
    this._tapOrFlickNotes = [];
    this._flickLikeNotes = [];
    this._tickNotes = [];
    this._holdNotes = [];
    this._autoPlayNotes = [];
    for (const note of this.chart.notes) {
      this.states.set(note.id, {
        judged: false,
        result: null,
        holding: false,
        holdBroken: false,
        holdStarted: false,
        flickActivated: false,
        flickTapPointerId: null,
        flickTapTime: null,
        flickSwiped: false,
        flickSwipeDir: 0,
        flickSwipeDt: 0,
        flickOriginLanes: new Map(),
        autoSfxFired: false,
      });
      this._autoPlayNotes.push(note);
      if (note.isJudged && note.category !== 'holdEighth') this._autoSfxNotes.push(note);
      if (note.category === 'flat' || note.category === 'flick') this._tapOrFlickNotes.push(note);
      if (note.category === 'flick' || note.category === 'soundPurple') this._flickLikeNotes.push(note);
      if (note.category === 'sound' || note.category === 'holdEighth') this._tickNotes.push(note);
      if (note.category === 'hold') this._holdNotes.push(note);
    }

    const byTime = (a, b) => a.time - b.time;
    const byStart = (a, b) =>
      (a.category === 'hold' ? a.stTime : a.time) - (b.category === 'hold' ? b.stTime : b.time);
    this._autoSfxNotes.sort(byTime);
    this._tapOrFlickNotes.sort(byTime);
    this._flickLikeNotes.sort(byTime);
    this._tickNotes.sort(byTime);
    this._holdNotes.sort((a, b) => a.stTime - b.stTime);
    this._autoPlayNotes.sort(byStart);

    this._autoSfxCursor = 0;
    this._autoPlayCursor = 0;
    this._tapCursor = 0;
    this._flickCursor = 0;
    this._tickCursor = 0;
    this._holdCursor = 0;
    this._lastNowSec = -Infinity;
    this._lastEvalSec = -Infinity;
    this._tapCandidates = [];
    this._tapCandidateById = new Map();

    this.counts = {
      perfectPlus: 0,
      perfect: 0,
      great: 0,
      good: 0,
      bad: 0,
      miss: 0,
    };
    this.fastCount = 0;
    this.slowCount = 0;
    this.fastSlowByJudge = {
      perfectPlus: { fast: 0, slow: 0 },
      perfect: { fast: 0, slow: 0 },
      great: { fast: 0, slow: 0 },
      good: { fast: 0, slow: 0 },
      bad: { fast: 0, slow: 0 },
    };
    this.noteTypeBreakdown = {
      tap: createEmptyNoteTypeStat(),
      critical: createEmptyNoteTypeStat(),
      hold: createEmptyNoteTypeStat(),
      flick: createEmptyNoteTypeStat(),
    };
    this.timingOffsetsMs = [];
    this.combo = 0;
    this.maxCombo = 0;
    this.earnedAccuracy = 0;
    this.judgedCount = 0;
    const courseLife = this.options?.CourseLifeRules || null;
    this.maxLife = Math.max(1, Math.round(Number(courseLife?.maxLife) || LIFE_CONFIG.max));
    const initLifeRaw =
      courseLife && Number.isFinite(Number(courseLife.initialLife))
        ? Math.round(Number(courseLife.initialLife))
        : LIFE_CONFIG.initial;
    this.life = Math.max(0, Math.min(this.maxLife, initLifeRaw));
    this.failed = this.life <= 0;
    this.lastBanner = null;
    this.activeHoldIds = new Set();
  }

  getAccuracyPercent() {
    if (this.chart.judgedNoteCount <= 0) return 101.0;
    if (this.judgedCount === 0) return 101.0;
    return (this.earnedAccuracy / this.judgedCount) * 100;
  }

  /**
   * 실시간 표시용 정확도 (AccuracyMode: 'up'=0%부터 가산 / 'down'=101%부터 감산)
   */
  getDisplayAccuracyPercent() {
    const total = this.chart.judgedNoteCount;
    if (total <= 0) return this.options.AccuracyMode === 'up' ? 0.0 : 101.0;
    if (this.options.AccuracyMode === 'up') {
      return (this.earnedAccuracy / total) * 100;
    }
    const lostWeight = this.judgedCount * 1.01 - this.earnedAccuracy;
    return Math.max(0, 101.0 - (lostWeight / total) * 100);
  }

  /**
   * 판정 인디케이터 상태 ('apPlus' | 'ap' | 'fc' | 'normal')
   */
  getIndicatorState() {
    if (this.options.JudgeIndicator === false) return 'normal';
    if (
      this.counts.perfect === 0 &&
      this.counts.great === 0 &&
      this.counts.good === 0 &&
      this.counts.bad === 0 &&
      this.counts.miss === 0
    ) {
      return 'apPlus';
    }
    if (
      this.counts.great === 0 &&
      this.counts.good === 0 &&
      this.counts.bad === 0 &&
      this.counts.miss === 0
    ) {
      return 'ap';
    }
    if (this.counts.good === 0 && this.counts.bad === 0 && this.counts.miss === 0) {
      return 'fc';
    }
    return 'normal';
  }

  getFinalAccuracyPercent() {
    if (this.chart.judgedNoteCount <= 0) return 101.0;
    return (this.earnedAccuracy / this.chart.judgedNoteCount) * 100;
  }

  getSummary() {
    const total = this.chart.judgedNoteCount;
    const finalAcc = this.getFinalAccuracyPercent();
    const isAllPerfectPlus = total > 0 && this.counts.perfectPlus === total;
    const isAllPerfect =
      total > 0 && this.counts.perfectPlus + this.counts.perfect === total;
    const isFullCombo =
      total > 0 &&
      this.counts.good === 0 &&
      this.counts.bad === 0 &&
      this.counts.miss === 0 &&
      this.judgedCount === total;

    let rank = 'D';
    if (finalAcc >= 100.95) rank = 'SSS';
    else if (finalAcc >= 100.75) rank = 'SS+';
    else if (finalAcc >= 100.50) rank = 'SS';
    else if (finalAcc >= 100.25) rank = 'S+';
    else if (finalAcc >= 100.00) rank = 'S';
    else if (finalAcc >= 98.00) rank = 'A+';
    else if (finalAcc >= 95.00) rank = 'A';
    else if (finalAcc >= 90.00) rank = 'B';
    else if (finalAcc >= 80.00) rank = 'C';

    const nonPerfectPlusCount =
      this.counts.perfect +
      this.counts.great +
      this.counts.good +
      this.counts.bad +
      this.counts.miss;

    const cleared = !this.failed && this.life > 0;
    const nOff = this.timingOffsetsMs.length;
    const meanOffsetMs =
      nOff > 0 ? this.timingOffsetsMs.reduce((s, v) => s + v, 0) / nOff : 0;

    const cloneTypeStat = (s) => ({
      counts: { ...s.counts },
      fast: { ...s.fast },
      slow: { ...s.slow },
    });

    return {
      accuracy: finalAcc,
      liveAccuracy: this.getAccuracyPercent(),
      displayAccuracy: this.getDisplayAccuracyPercent(),
      indicatorState: this.getIndicatorState(),
      timingOffsetsMs: [...this.timingOffsetsMs],
      meanOffsetMs,
      combo: this.combo,
      maxCombo: this.maxCombo,
      life: this.life,
      maxLife: this.maxLife,
      cleared,
      failed: this.failed,
      counts: { ...this.counts },
      nonPerfectPlusCount,
      fastCount: this.fastCount,
      slowCount: this.slowCount,
      fastSlowByJudge: {
        perfectPlus: { ...this.fastSlowByJudge.perfectPlus },
        perfect: { ...this.fastSlowByJudge.perfect },
        great: { ...this.fastSlowByJudge.great },
        good: { ...this.fastSlowByJudge.good },
        bad: { ...this.fastSlowByJudge.bad },
      },
      noteTypeBreakdown: {
        tap: cloneTypeStat(this.noteTypeBreakdown.tap),
        critical: cloneTypeStat(this.noteTypeBreakdown.critical),
        hold: cloneTypeStat(this.noteTypeBreakdown.hold),
        flick: cloneTypeStat(this.noteTypeBreakdown.flick),
      },
      totalNotes: total,
      judgedCount: this.judgedCount,
      isAllPerfectPlus: cleared && isAllPerfectPlus,
      isAllPerfect: cleared && isAllPerfect,
      isFullCombo: cleared && isFullCombo,
      rank,
    };
  }

  _getFastSlowTag(judgeMeta, dt) {
    const mode = this.options.FastSlowDisplayMode || 'text';
    if (mode === 'none') return '';
    const jt = Number(this.options.JudgeType ?? 1);
    if (jt === 2) return ''; // OFF
    if (judgeMeta.key === 'perfectPlus' || judgeMeta.key === 'miss') return '';
    if (jt === 1 && judgeMeta.key === 'perfect') return ''; // GREAT and below
    if (Math.abs(dt) <= 0.001) return '';

    const dir = dt < 0 ? 'FAST' : 'SLOW';
    const msVal = Math.round(dt * 1000);
    const msText = `${msVal > 0 ? '+' : ''}${msVal}ms`;
    if (mode === 'ms') return msText;
    if (mode === 'both') return `${dir} ${msText}`;
    return dir;
  }

  _recordJudgment(note, meta, dt = 0, isTick = false, extra = null) {
    const st = this.states.get(note.id);
    if (!st || st.judged) return;
    st.judged = true;
    st.result = meta.key;
    st.holding = false;
    this.activeHoldIds.delete(note.id);

    if (!note.isJudged) return;

    this.counts[meta.key] += 1;
    this.judgedCount += 1;
    this.earnedAccuracy += meta.weight;

    if (meta.combo) {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    } else {
      this.combo = 0;
    }

    // FAST / SLOW 집계 및 5ms 히스토그램용 타이밍 오차 기록
    if (meta.key !== 'miss') {
      const clampedMs = Math.max(-125, Math.min(125, dt * 1000));
      this.timingOffsetsMs.push(Math.round(clampedMs * 10) / 10);
    }
    if (meta.key !== 'perfectPlus' && meta.key !== 'miss') {
      if (dt < 0) this.fastCount += 1;
      else if (dt > 0) this.slowCount += 1;
    }
    if (meta.key !== 'miss' && this.fastSlowByJudge[meta.key]) {
      if (dt < 0) this.fastSlowByJudge[meta.key].fast += 1;
      else if (dt > 0) this.fastSlowByJudge[meta.key].slow += 1;
    }
    const typeStat = this.noteTypeBreakdown[classifyNoteTypeForStats(note)];
    if (typeStat) {
      typeStat.counts[meta.key] += 1;
      if (meta.key === 'miss') {
        if (dt < 0) typeStat.fast.miss += 1;
        else typeStat.slow.miss += 1;
      } else {
        if (dt < 0) typeStat.fast[meta.key] += 1;
        else if (dt > 0) typeStat.slow[meta.key] += 1;
      }
    }

    // 라이프 계산:
    // - CourseLifeRules가 있으면 코스 전용 대미지/회복 규칙 우선 적용
    // - LifeRecovery 옵션이 OFF(기본값)면 회복 없음, ON일 때만 양수 회복 적용
    // - 한 번이라도 라이프가 0에 도달하면 실패(failed=true)로 확정되며 이후 회복 불가
    const courseLife = this.options?.CourseLifeRules || null;
    const courseDmg = courseLife?.damage || null;
    let lifeDelta = meta.lifeDelta;
    if (courseLife) {
      if (meta.key === 'miss') {
        lifeDelta = isTick
          ? Number(courseDmg?.missTick ?? courseDmg?.miss ?? -3)
          : Number(courseDmg?.miss ?? -3);
      } else if (courseDmg && Number.isFinite(Number(courseDmg[meta.key]))) {
        lifeDelta = Number(courseDmg[meta.key]);
      } else {
        lifeDelta = 0;
      }
    } else if (meta.key === 'miss') {
      lifeDelta = isTick ? LIFE_CONFIG.missTick : LIFE_CONFIG.missNormal;
    } else if (lifeDelta > 0) {
      const recoveryEnabled = Boolean(this.options.LifeRecovery);
      const recMult = Math.max(0.1, Number(this.options.LifeRecoveryMultiplier ?? 1.0) || 1.0);
      lifeDelta = recoveryEnabled && !this.failed ? Math.round(lifeDelta * recMult) : 0;
    }

    if (!this.failed) {
      const cap = this.maxLife || LIFE_CONFIG.max;
      this.life = Math.max(0, Math.min(cap, this.life + lifeDelta));
      if (this.life <= 0) {
        this.life = 0;
        this.failed = true;
      }
    }

    const isAutoPlay = Boolean(this.options.AutoPlay);
    const fastSlow = isAutoPlay ? '' : this._getFastSlowTag(meta, dt);
    const fastSlowDir = isAutoPlay ? '' : dt < -0.001 ? 'FAST' : dt > 0.001 ? 'SLOW' : '';
    const visMap = this.options.VisibleJudgments;
    const showBanner = isAutoPlay || !visMap || visMap[meta.key] !== false;
    const bannerObj = showBanner
      ? {
          key: meta.key,
          text: isAutoPlay ? 'AUTO' : meta.label,
          fastSlow,
          fastSlowDir,
          dtMs: isAutoPlay ? 0 : Math.round(dt * 1000),
          color: isAutoPlay ? '#86efac' : meta.color,
          gradStops: isAutoPlay
            ? ['#f7fee7', '#bef264', '#4ade80']
            : meta.gradStops || [meta.color, meta.color],
          glow: isAutoPlay ? 'rgba(134, 239, 172, 0.82)' : meta.glow,
          combo: this.combo,
          age: 0,
          duration: 0.42,
          alpha: 1,
        }
      : null;

    if (bannerObj) {
      this.lastBanner = bannerObj;
    }

    const palette = NOTE_PALETTES[note.palette] || NOTE_PALETTES.tap;
    if (meta.key !== 'miss') {
      // HoldEighth(900) 홀드 중간 틱은 무음 처리 (타격음 재생 안 함)
      if (!this.options.AutoSFX && this.callbacks.onSFX && note.category !== 'holdEighth') {
        let sfxType = 'perfect';
        if (note.category === 'flick' || note.category === 'soundPurple' || note.isScratch) {
          sfxType = 'scratch';
        } else if (note.category === 'sound') {
          sfxType = 'sound';
        } else if (note.isCritical) {
          sfxType = 'critical';
        } else if (meta.key === 'good' || meta.key === 'bad') {
          sfxType = 'good';
        }
        this.callbacks.onSFX(sfxType, note.time);
      }
      const isHoldTick = Boolean(isTick) && !extra?.isFlick;
      const isHoldEighth = note.category === 'holdEighth';
      const isScratchNote = Boolean(
        note.isScratch ||
          note.category === 'flick' ||
          note.category === 'soundPurple' ||
          note.palette === 'scratchHold' ||
          note.palette === 'scratchCriticalHold'
      );
      const hitExtra = {
        ...(extra || {}),
        isCritical: Boolean(note.isCritical),
        isScratch: isScratchNote,
        isHoldEnd: note.category === 'hold',
        keyMs: Math.round((Number(note.time) || 0) * 1000),
        ...(isHoldTick ? { isTick: true, isHoldEighth } : {}),
      };
      if (this.callbacks.onPillar) {
        this.callbacks.onPillar(
          note.lane,
          note.lane + note.width,
          palette.pillarColor,
          isHoldTick ? 0.16 : 0.28,
          isHoldTick ? { isTick: true, isHoldEighth } : null
        );
      }
      if (this.callbacks.onHitRing) {
        this.callbacks.onHitRing(
          note.lane,
          note.lane + note.width,
          palette.pillarColor,
          hitExtra
        );
      }
    }

    if (this.callbacks.onJudge) {
      this.callbacks.onJudge(note, meta, fastSlow, bannerObj);
    }
  }

  /**
   * pointermove 시 전체 판정 대신 활성 플릭/스크래치 모션만 경량 처리
   */
  updateFlicksOnly(nowSec, pointers) {
    if (this.options.AutoPlay || !pointers || pointers.length === 0) return;
    const maxWin = JUDGMENT_WINDOWS.bad;
    const judgeOffsetSec = (Number(this.options.JudgeOffsetMs) || 0) / 1000;
    const evalSec = nowSec + judgeOffsetSec;

    for (let i = this._flickCursor; i < this._flickLikeNotes.length; i++) {
      const note = this._flickLikeNotes[i];
      if (note.time > evalSec + maxWin) break;
      const st = this.states.get(note.id);
      if (!st || st.judged) continue;
      const dt = evalSec - note.time;
      if (dt < -maxWin || dt > maxWin) continue;
      const oneDir = note.gimmickCode === GIMMICK_TYPE.ONE_DIRECTION;

      if (note.category === 'flick') {
        if (st.flickTapPointerId !== null) {
          const motion = findScratchMotion(
            note.lane,
            note.lane + note.width,
            note.scratchLength,
            pointers,
            0.20,
            oneDir,
            st.flickOriginLanes,
            st.flickTapPointerId
          );
          if (motion.swiped) {
            const tapDt = st.flickTapTime !== null ? st.flickTapTime - note.time : dt;
            this._recordJudgment(note, JUDGMENT_META.perfectPlus, tapDt, false, {
              isFlick: true,
              dir: motion.dir,
            });
          }
        }
      } else if (!st.flickSwiped) {
        const motion = findScratchMotion(
          note.lane,
          note.lane + note.width,
          note.scratchLength,
          pointers,
          0.18,
          oneDir,
          st.flickOriginLanes,
          null
        );
        if (motion.swiped) {
          st.flickSwiped = true;
          st.flickSwipeDir = motion.dir;
          st.flickSwipeDt = dt < 0 ? 0 : dt;
          st.flickActivated = true;
        } else if (motion.touched) {
          st.flickActivated = true;
        }
      }
    }

    for (let i = this._holdCursor; i < this._holdNotes.length; i++) {
      const note = this._holdNotes[i];
      if (note.stTime > evalSec + maxWin) break;
      if (!note.isScratch || note.isNontail) continue;
      const st = this.states.get(note.id);
      if (!st || st.judged || st.flickSwiped) continue;
      const dtEnd = evalSec - note.endTime;
      if (dtEnd < -maxWin || dtEnd > maxWin) continue;
      const [sL, sR] = note.scratchLaneRange || [note.lane, note.lane + note.width];
      const motion = findScratchMotion(
        sL,
        sR,
        note.scratchLength,
        pointers,
        0.18,
        false,
        st.flickOriginLanes,
        null
      );
      if (motion.swiped) {
        st.flickSwiped = true;
        st.flickSwipeDir = motion.dir;
        st.flickSwipeDt = dtEnd < 0 ? 0 : dtEnd;
        st.flickActivated = true;
        st.holding = true;
        this.activeHoldIds.add(note.id);
      }
    }
  }

  /**
   * 프레임별 판정 업데이트 (JudgeOffsetMs 반영: +ms는 FAST 보정, -ms는 SLOW 보정)
   */
  update(prevSec, nowSec, pointers) {
    const autoPlay = Boolean(this.options.AutoPlay);
    const autoSFX = Boolean(this.options.AutoSFX);
    const maxWin = JUDGMENT_WINDOWS.bad;
    const judgeOffsetSec = (Number(this.options.JudgeOffsetMs) || 0) / 1000;
    const evalSec = nowSec + judgeOffsetSec;

    if (nowSec < this._lastNowSec - 1e-6 || evalSec < this._lastEvalSec - 1e-6) {
      this._autoSfxCursor = 0;
      this._autoPlayCursor = 0;
      this._tapCursor = 0;
      this._flickCursor = 0;
      this._tickCursor = 0;
      this._holdCursor = 0;
    }
    this._lastNowSec = nowSec;
    this._lastEvalSec = evalSec;

    // 0. AutoSFX: 80ms look-ahead 스케줄링으로 프레임 지터 제거 (HoldEighth 중간 틱은 무음)
    if (autoSFX && this.callbacks.onSFX) {
      const LOOKAHEAD_SEC = 0.08;
      const horizonSec = nowSec + LOOKAHEAD_SEC;
      let canAdvance = true;
      for (let i = this._autoSfxCursor; i < this._autoSfxNotes.length; i++) {
        const note = this._autoSfxNotes[i];
        if (note.time > horizonSec) break;
        const st = this.states.get(note.id);
        if (!st || st.autoSfxFired) {
          if (canAdvance) this._autoSfxCursor = i + 1;
          continue;
        }
        if (note.time >= prevSec - 0.02 && note.time <= horizonSec) {
          st.autoSfxFired = true;
          if (canAdvance) this._autoSfxCursor = i + 1;
          const sfxType = note.category === 'flick' || note.category === 'soundPurple' || note.isScratch
            ? 'scratch'
            : note.category === 'sound'
            ? 'sound'
            : note.isCritical
            ? 'critical'
            : 'perfect';
          const delaySec = Math.max(0, note.time - nowSec);
          this.callbacks.onSFX(sfxType, note.time, delaySec);
        } else if (nowSec >= prevSec && note.time < prevSec - 0.02) {
          if (canAdvance) this._autoSfxCursor = i + 1;
        } else {
          canAdvance = false;
        }
      }
    }

    // 1. AutoPlay 모드: 모든 노트를 정확한 시각에 PERFECT+ 판정
    if (autoPlay) {
      let canAdvance = true;
      for (let i = this._autoPlayCursor; i < this._autoPlayNotes.length; i++) {
        const note = this._autoPlayNotes[i];
        const startT = note.category === 'hold' ? note.stTime : note.time;
        if (startT > nowSec) break;

        const st = this.states.get(note.id);
        if (!st || st.judged) {
          if (canAdvance) this._autoPlayCursor = i + 1;
          continue;
        }

        if (note.category === 'hold') {
          if (nowSec >= note.stTime && nowSec < note.endTime) {
            st.holding = true;
            st.holdStarted = true;
            this.activeHoldIds.add(note.id);
          }
          if (nowSec >= note.endTime) {
            if (note.isNontail) {
              st.judged = true;
              st.holding = false;
              this.activeHoldIds.delete(note.id);
            } else {
              const extra = note.isScratch
                ? {
                    isFlick: true,
                    dir: note.scratchLength > 0 ? 1 : note.scratchLength < 0 ? -1 : 0,
                  }
                : null;
              this._recordJudgment(note, JUDGMENT_META.perfectPlus, 0, false, extra);
            }
            if (canAdvance) this._autoPlayCursor = i + 1;
          } else {
            canAdvance = false;
          }
        } else {
          const isTick = note.category === 'sound' || note.category === 'holdEighth';
          const isFlickLike = note.category === 'flick' || note.category === 'soundPurple';
          const extra = isFlickLike
            ? {
                isFlick: true,
                dir: note.scratchLength > 0 ? 1 : note.scratchLength < 0 ? -1 : 0,
              }
            : null;
          this._recordJudgment(note, JUDGMENT_META.perfectPlus, 0, isTick, extra);
          if (canAdvance) this._autoPlayCursor = i + 1;
        }
      }
      return;
    }

    // 2. FlatNote 및 단일 FlickNote(type=50)의 선행 탭을 ClaimManager로 매칭
    const tapCandidates = this._tapCandidates;
    const tapCandidateById = this._tapCandidateById;
    tapCandidates.length = 0;
    tapCandidateById.clear();

    let canAdvanceTap = true;
    for (let i = this._tapCursor; i < this._tapOrFlickNotes.length; i++) {
      const note = this._tapOrFlickNotes[i];
      if (note.time > evalSec + maxWin) break;

      const st = this.states.get(note.id);
      if (!st || st.judged) {
        if (canAdvanceTap) this._tapCursor = i + 1;
        continue;
      }
      if (note.category === 'flat') {
        if (evalSec - note.time > maxWin) {
          this._recordJudgment(note, JUDGMENT_META.miss, evalSec - note.time, false);
          if (canAdvanceTap) this._tapCursor = i + 1;
        } else {
          canAdvanceTap = false;
          tapCandidates.push(note);
          tapCandidateById.set(note.id, note);
        }
      } else if (st.flickTapPointerId === null && evalSec - note.time <= maxWin) {
        canAdvanceTap = false;
        tapCandidates.push(note);
        tapCandidateById.set(note.id, note);
      } else {
        canAdvanceTap = false;
      }
    }

    if (tapCandidates.length > 0) {
      const claims = this.claimManager.resolveClaims(tapCandidates, pointers, evalSec, judgeOffsetSec);
      for (const [noteId, claim] of claims.entries()) {
        const note = tapCandidateById.get(noteId);
        if (!note) continue;
        if (note.category === 'flick') {
          // 단일 플릭 노트: 탭 선행 입력 확보 후 해당 포인터의 플릭 동작을 추적
          const st = this.states.get(note.id);
          if (st && st.flickTapPointerId === null) {
            st.flickTapPointerId = claim.pointer.id;
            st.flickTapTime = claim.touchTime;
            st.flickActivated = true;
            st.flickOriginLanes.set(claim.pointer.id, {
              lane: claim.pointer.laneFloat,
              y: claim.pointer.y ?? 0,
            });
          }
        } else {
          const dt = claim.touchTime - note.time;
          const meta = evaluateTimingDelta(dt);
          this._recordJudgment(note, meta, dt, false);
        }
      }
    }

    // 3. FlickNote (type=50: 탭 선행 후 플릭 필수) 및 SoundPurple (type=40: 플릭 롱노트 내 플릭, 미처리 시 GREAT)
    let canAdvanceFlick = true;
    for (let i = this._flickCursor; i < this._flickLikeNotes.length; i++) {
      const note = this._flickLikeNotes[i];
      if (note.time > evalSec + maxWin) break;

      const st = this.states.get(note.id);
      if (!st || st.judged) {
        if (canAdvanceFlick) this._flickCursor = i + 1;
        continue;
      }

      const dt = evalSec - note.time;
      const oneDir = note.gimmickCode === GIMMICK_TYPE.ONE_DIRECTION;

      if (note.category === 'flick') {
        if (st.flickTapPointerId !== null) {
          const motion = findScratchMotion(
            note.lane,
            note.lane + note.width,
            note.scratchLength,
            pointers,
            0.20,
            oneDir,
            st.flickOriginLanes,
            st.flickTapPointerId
          );
          if (motion.swiped) {
            const tapDt = st.flickTapTime !== null ? st.flickTapTime - note.time : dt;
            this._recordJudgment(note, JUDGMENT_META.perfectPlus, tapDt, false, {
              isFlick: true,
              dir: motion.dir,
            });
            if (canAdvanceFlick) this._flickCursor = i + 1;
            continue;
          }
          // 선행 탭 포인터가 플릭 없이 이미 떼어졌거나 윈도우를 초과하면 GREAT
          const tapPtr = pointers.find((p) => p.id === st.flickTapPointerId);
          if (!tapPtr || tapPtr.ended || dt > maxWin) {
            this._recordJudgment(note, JUDGMENT_META.great, dt, false);
            if (canAdvanceFlick) this._flickCursor = i + 1;
            continue;
          }
        } else if (dt > maxWin) {
          this._recordJudgment(note, JUDGMENT_META.miss, dt, false);
          if (canAdvanceFlick) this._flickCursor = i + 1;
          continue;
        }
      } else {
        // SoundPurple (type=40): 플릭 롱노트 내부 플릭 체크포인트
        // - 조기 플릭 성공 시 미리 사라지지 않고 노트 타이밍(evalSec >= note.time)에 PERFECT+ 처리
        // - 홀드만 유지하고 플릭을 수행하지 않은 채 윈도우 종료 시 GREAT
        // - 아예 터치하지 않은 경우 MISS
        if (!st.flickSwiped && dt >= -maxWin && dt <= maxWin) {
          const motion = findScratchMotion(
            note.lane,
            note.lane + note.width,
            note.scratchLength,
            pointers,
            0.18,
            oneDir,
            st.flickOriginLanes,
            null
          );
          if (motion.swiped) {
            st.flickSwiped = true;
            st.flickSwipeDir = motion.dir;
            st.flickSwipeDt = dt < 0 ? 0 : dt;
            st.flickActivated = true;
          } else if (motion.touched) {
            st.flickActivated = true;
          }
        }
        if (st.flickSwiped && evalSec >= note.time) {
          this._recordJudgment(note, JUDGMENT_META.perfectPlus, st.flickSwipeDt ?? 0, false, {
            isFlick: true,
            dir: st.flickSwipeDir,
          });
          if (canAdvanceFlick) this._flickCursor = i + 1;
          continue;
        }
        if (dt > maxWin) {
          if (st.flickActivated) {
            this._recordJudgment(note, JUDGMENT_META.great, dt, false);
          } else {
            this._recordJudgment(note, JUDGMENT_META.miss, dt, false);
          }
          if (canAdvanceFlick) this._flickCursor = i + 1;
          continue;
        }
      }
      canAdvanceFlick = false;
    }

    // 4. Sound (30, 31) 및 HoldEighth (900) 유지 중계 틱 판정
    let canAdvanceTick = true;
    for (let i = this._tickCursor; i < this._tickNotes.length; i++) {
      const note = this._tickNotes[i];
      if (note.time > evalSec + maxWin) break;

      const st = this.states.get(note.id);
      if (!st || st.judged) {
        if (canAdvanceTick) this._tickCursor = i + 1;
        continue;
      }

      const dt = evalSec - note.time;
      if (dt >= -maxWin && dt <= maxWin) {
        const held = findHoldTouch(note.lane, note.width, pointers);
        if (held && evalSec >= note.time - JUDGMENT_WINDOWS.perfectPlus) {
          const judgeDt = Math.max(0, evalSec - note.time);
          const meta =
            note.category === 'holdEighth'
              ? evaluateHoldEighthDelta(judgeDt)
              : evaluateTimingDelta(judgeDt);
          this._recordJudgment(note, meta, judgeDt, true);
          if (canAdvanceTick) this._tickCursor = i + 1;
          continue;
        }
      } else if (dt > maxWin) {
        this._recordJudgment(note, JUDGMENT_META.miss, dt, true);
        if (canAdvanceTick) this._tickCursor = i + 1;
        continue;
      }
      canAdvanceTick = false;
    }

    // 5. Hold 본체 및 종점 (HoldEnd / NontailHoldEnd / ScratchHoldEnd)
    let canAdvanceHold = true;
    for (let i = this._holdCursor; i < this._holdNotes.length; i++) {
      const note = this._holdNotes[i];
      if (note.stTime > evalSec + maxWin) break;

      const st = this.states.get(note.id);
      if (!st || st.judged) {
        if (canAdvanceHold) this._holdCursor = i + 1;
        continue;
      }

      const heldPointer = findHoldTouch(note.lane, note.width, pointers);

      if (evalSec >= note.stTime && evalSec <= note.endTime + maxWin) {
        if (heldPointer) {
          st.holding = true;
          st.holdStarted = true;
          this.activeHoldIds.add(note.id);
        } else {
          const dtEnd = evalSec - note.endTime;
          if (note.isNontail) {
            st.holding = false;
            this.activeHoldIds.delete(note.id);
          } else if (note.isScratch && st.flickSwiped) {
            st.holding = true;
          } else if (st.holdStarted && Math.abs(dtEnd) <= maxWin && !note.isScratch) {
            const meta = evaluateTimingDelta(dtEnd);
            this._recordJudgment(note, meta, dtEnd, false);
            if (canAdvanceHold) this._holdCursor = i + 1;
            continue;
          } else {
            st.holding = false;
            this.activeHoldIds.delete(note.id);
          }
        }
      }

      if (note.isScratch && !note.isNontail) {
        const dtEnd = evalSec - note.endTime;
        if (!st.flickSwiped && dtEnd >= -maxWin && dtEnd <= maxWin) {
          const [sL, sR] = note.scratchLaneRange || [note.lane, note.lane + note.width];
          const motion = findScratchMotion(
            sL,
            sR,
            note.scratchLength,
            pointers,
            0.18,
            false,
            st.flickOriginLanes,
            null
          );
          if (motion.swiped) {
            st.flickSwiped = true;
            st.flickSwipeDir = motion.dir;
            st.flickSwipeDt = dtEnd < 0 ? 0 : dtEnd;
            st.flickActivated = true;
            st.holding = true;
            this.activeHoldIds.add(note.id);
          } else if (motion.touched || st.holding) {
            st.flickActivated = true;
          }
        }
        if (st.flickSwiped && evalSec >= note.endTime) {
          this._recordJudgment(note, JUDGMENT_META.perfectPlus, st.flickSwipeDt ?? 0, false, {
            isFlick: true,
            dir: st.flickSwipeDir,
          });
          if (canAdvanceHold) this._holdCursor = i + 1;
          continue;
        }
      }

      if (note.isNontail && evalSec >= note.endTime) {
        st.judged = true;
        st.holding = false;
        this.activeHoldIds.delete(note.id);
        if (canAdvanceHold) this._holdCursor = i + 1;
        continue;
      }

      // 일반 HoldEnd: 끝 지점(endTime) 도달 시 유지 중이면 지연 없이 즉시 PERFECT+ & 타격음 재생
      if (!note.isNontail && !note.isScratch && evalSec >= note.endTime) {
        if (st.holding || heldPointer) {
          this._recordJudgment(note, JUDGMENT_META.perfectPlus, 0, false);
          if (canAdvanceHold) this._holdCursor = i + 1;
          continue;
        } else if (evalSec > note.endTime + maxWin) {
          this._recordJudgment(note, JUDGMENT_META.miss, evalSec - note.endTime, false);
          if (canAdvanceHold) this._holdCursor = i + 1;
          continue;
        }
      } else if (!note.isNontail && note.isScratch && evalSec > note.endTime + maxWin) {
        if (st.flickActivated || st.holding) {
          this._recordJudgment(note, JUDGMENT_META.great, evalSec - note.endTime, false);
        } else {
          this._recordJudgment(note, JUDGMENT_META.miss, evalSec - note.endTime, false);
        }
        if (canAdvanceHold) this._holdCursor = i + 1;
        continue;
      }

      canAdvanceHold = false;
    }
  }
}
