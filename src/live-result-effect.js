/**
 * 라이브 종료 후 결과 화면 전환 전에 표시되는 전체 화면 오버레이 컴포넌트
 * CSS + HTML5 Canvas 2D 프로시저럴 렌더링 (외부 이미지 에셋 없음)
 *
 * Props / Options:
 * - type: 'FINISH' | 'CLEAR' | 'FULL_COMBO' | 'ALL_PERFECT'
 * - onComplete?: () => void
 * - durationMs?: number
 */

const STAR_COLORS = ['#FF5CA8', '#38B6FF', '#FFD93D'];
const FIREWORK_COLORS = ['#FF4DB8', '#FFE066', '#5CFF8D', '#4DD2FF', '#E0A3FF', '#FFFFFF'];

export const LIVE_RESULT_EFFECT_CONFIG = Object.freeze({
  FINISH: Object.freeze({
    type: 'FINISH',
    label: 'FINISH',
    durationMs: 2250,
    spotlights: Object.freeze([
      Object.freeze({ left: '50%', angle: 0, color: '#CFE6FF', spread: '18deg', width: 'min(110vmax, 1000px)', opacity: 0.62, delay: '0.03s' }),
    ]),
    ringColor: '#66B2FF',
    starCount: 18,
    starSizeMin: 5,
    starSizeMax: 10,
    starSpeedScale: 0.82,
    outerStarCount: 6,
    outerStarScaleMin: 0.22,
    outerStarScaleMax: 0.34,
    sparkleCount: 10,
    sparkleSpread: 0.58,
    sparkleSizeMin: 5,
    sparkleSizeMax: 11,
    fireworks: false,
  }),
  CLEAR: Object.freeze({
    type: 'CLEAR',
    label: 'CLEAR',
    durationMs: 2250,
    spotlights: Object.freeze([
      Object.freeze({ left: '50%', angle: 0, color: '#FFD86B', spread: '28deg', width: 'min(135vmax, 1280px)', opacity: 0.72, delay: '0.03s' }),
    ]),
    ringColor: '#FFD24D',
    starCount: 28,
    starSizeMin: 7,
    starSizeMax: 13,
    starSpeedScale: 0.94,
    outerStarCount: 10,
    outerStarScaleMin: 0.85,
    outerStarScaleMax: 1.00,
    sparkleCount: 22,
    sparkleSpread: 0.76,
    sparkleSizeMin: 6,
    sparkleSizeMax: 14,
    fireworks: false,
  }),
  FULL_COMBO: Object.freeze({
    type: 'FULL_COMBO',
    label: 'FULL COMBO',
    durationMs: 2350,
    spotlights: Object.freeze([
      Object.freeze({ left: '16%', angle: -15, color: '#FF4DB8', spread: '19deg', width: 'min(112vmax, 1040px)', opacity: 0.66, delay: '0.02s' }),
      Object.freeze({ left: '50%', angle: 0, color: '#FF4DB8', spread: '21deg', width: 'min(116vmax, 1080px)', opacity: 0.70, delay: '0.05s' }),
      Object.freeze({ left: '84%', angle: 15, color: '#FF4DB8', spread: '19deg', width: 'min(112vmax, 1040px)', opacity: 0.66, delay: '0.08s' }),
    ]),
    ringColor: '#FF66CC',
    starCount: 40,
    starSizeMin: 9,
    starSizeMax: 16,
    starSpeedScale: 1.06,
    outerStarCount: 12,
    outerStarScaleMin: 1.10,
    outerStarScaleMax: 1.30,
    sparkleCount: 36,
    sparkleSpread: 0.90,
    sparkleSizeMin: 7,
    sparkleSizeMax: 17,
    fireworks: false,
  }),
  ALL_PERFECT: Object.freeze({
    type: 'ALL_PERFECT',
    label: 'ALL PERFECT',
    durationMs: 2850,
    spotlights: Object.freeze([
      Object.freeze({ left: '8%', angle: -24, color: '#FF3B5C', spread: '17deg', width: 'min(110vmax, 1000px)', opacity: 0.70, delay: '0.01s' }),
      Object.freeze({ left: '29%', angle: -10, color: '#FFE047', spread: '17.5deg', width: 'min(110vmax, 1000px)', opacity: 0.66, delay: '0.03s' }),
      Object.freeze({ left: '50%', angle: 0, color: '#4DFF73', spread: '18deg', width: 'min(112vmax, 1040px)', opacity: 0.66, delay: '0.05s' }),
      Object.freeze({ left: '71%', angle: 10, color: '#38D4FF', spread: '17.5deg', width: 'min(110vmax, 1000px)', opacity: 0.66, delay: '0.07s' }),
      Object.freeze({ left: '92%', angle: 24, color: '#9D4DFF', spread: '17deg', width: 'min(110vmax, 1000px)', opacity: 0.72, delay: '0.09s' }),
    ]),
    ringColor: '#E0A3FF',
    starCount: 55,
    starSizeMin: 10,
    starSizeMax: 19,
    starSpeedScale: 1.18,
    outerStarCount: 14,
    outerStarScaleMin: 0.85,
    outerStarScaleMax: 1.00,
    sparkleCount: 58,
    sparkleSpread: 1.0,
    sparkleSizeMin: 8,
    sparkleSizeMax: 21,
    fireworks: true,
  }),
});

/**
 * 판정 요약 객체로부터 LiveResultEffect 등급 결정
 */
export function resolveLiveResultEffectType(summary) {
  if (!summary) return 'CLEAR';
  const cleared = summary.cleared !== undefined
    ? Boolean(summary.cleared)
    : (!summary.failed && Number(summary.life ?? 0) > 0);
  if (!cleared) return 'FINISH';
  if (summary.isAllPerfectPlus || summary.isAllPerfect) return 'ALL_PERFECT';
  if (summary.isFullCombo) return 'FULL_COMBO';
  return 'CLEAR';
}

function drawFivePointStar(ctx, cx, cy, outerR, innerR, rot) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawFourPointSparkle(ctx, cx, cy, outerR, innerR, rot) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i * Math.PI) / 4;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export class LiveResultEffect {
  constructor(containerEl) {
    this.container = containerEl;
    this.canvas = null;
    this.ctx = null;
    this.cssWidth = 1280;
    this.cssHeight = 720;
    this.dpr = 1;

    this.rafId = 0;
    this.fadeTimer = null;
    this.completeTimer = null;
    this.resizeObserver = null;
    this.onResizeBound = () => this._syncCanvasSize();
    this.onBlockEventBound = (e) => this._handleContainerEvent(e);

    this.active = false;
    this.isCompleting = false;
    this.onComplete = null;
    this.config = LIVE_RESULT_EFFECT_CONFIG.CLEAR;
    this.startTime = 0;
    this.lastTime = 0;
    this.skipUnlockedAt = 0;

    this.starsSpawned = false;
    this.stars = [];
    this.outerStars = [];
    this.sparkles = [];
    this.fireworks = [];
    this.titleEl = null;
    this.nextFireworkAt = 0.90;
    this.fireworkZoneCursor = 0;
  }

  /**
   * 오버레이 표시 및 프로시저럴 연출 시작
   */
  show({ type = 'CLEAR', onComplete = null, durationMs } = {}) {
    if (!this.container) return;
    this.hide();

    const cfg = LIVE_RESULT_EFFECT_CONFIG[type] || LIVE_RESULT_EFFECT_CONFIG.CLEAR;
    const totalMs = Math.max(1200, Number(durationMs || cfg.durationMs));
    this.config = cfg;
    this.onComplete = typeof onComplete === 'function' ? onComplete : null;
    this.active = true;
    this.isCompleting = false;
    this.starsSpawned = false;
    this.stars = [];
    this.outerStars = [];
    this.sparkles = [];
    this.fireworks = [];
    this.nextFireworkAt = 0.90;
    this.fireworkZoneCursor = Math.floor(Math.random() * 3);

    this._buildDom(cfg);
    this._bindEvents();
    this._syncCanvasSize();
    this._initSparkles(cfg);

    this.container.dataset.resultType = cfg.type;
    this.container.classList.remove('is-fading-out', 'hidden');
    this.container.setAttribute('aria-hidden', 'false');
    void this.container.offsetWidth;

    const now = performance.now();
    this.startTime = now;
    this.lastTime = now;
    this.skipUnlockedAt = now + 750;

    this.fadeTimer = setTimeout(() => {
      if (this.active && this.container) {
        this.container.classList.add('is-fading-out');
      }
    }, Math.max(400, totalMs - 350));

    this.completeTimer = setTimeout(() => {
      this._finish();
    }, totalMs);

    this.rafId = requestAnimationFrame((ts) => this._tick(ts));
  }

  /**
   * 오버레이 숨김 및 rAF/타이머/리스너 정리
   */
  hide() {
    this.active = false;
    this.isCompleting = false;

    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
    if (this.completeTimer) {
      clearTimeout(this.completeTimer);
      this.completeTimer = null;
    }

    this._unbindEvents();

    if (this.ctx && this.canvas) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    if (this.container) {
      this.container.classList.add('hidden');
      this.container.classList.remove('is-fading-out');
      this.container.setAttribute('aria-hidden', 'true');
      delete this.container.dataset.resultType;
      this.container.replaceChildren();
    }

    this.canvas = null;
    this.ctx = null;
    this.titleEl = null;
    this.stars = [];
    this.outerStars = [];
    this.sparkles = [];
    this.fireworks = [];
    this.onComplete = null;
  }

  destroy() {
    this.hide();
  }

  _buildDom(cfg) {
    const frag = document.createDocumentFragment();

    // 1. 배경 암전 (z-index: 1)
    const backdrop = document.createElement('div');
    backdrop.className = 'lre-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    frag.appendChild(backdrop);

    // 2. 상단 스포트라이트 (z-index: 2)
    const spotlightsWrap = document.createElement('div');
    spotlightsWrap.className = 'lre-spotlights';
    spotlightsWrap.setAttribute('aria-hidden', 'true');
    for (const spot of cfg.spotlights) {
      const beam = document.createElement('div');
      beam.className = 'lre-spotlight';
      beam.style.setProperty('--spot-left', spot.left || '50%');
      beam.style.setProperty('--spot-angle', `${spot.angle}deg`);
      beam.style.setProperty('--spot-color', spot.color);
      beam.style.setProperty('--spot-spread', spot.spread || '14deg');
      beam.style.setProperty('--spot-width', spot.width);
      beam.style.setProperty('--spot-opacity', String(spot.opacity));
      beam.style.setProperty('--spot-delay', spot.delay || '0.03s');
      spotlightsWrap.appendChild(beam);
    }
    frag.appendChild(spotlightsWrap);

    // 3. Canvas 2D 파티클 레이어 (z-index: 3)
    const canvas = document.createElement('canvas');
    canvas.className = 'lre-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    frag.appendChild(canvas);
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    // 4. 메인 타이포그래피 (z-index: 4)
    const typoWrap = document.createElement('div');
    typoWrap.className = 'lre-typo-wrap';
    typoWrap.setAttribute('aria-hidden', 'true');

    const title = document.createElement('div');
    title.className = 'lre-title';
    title.setAttribute('role', 'status');
    title.setAttribute('aria-label', cfg.label);
    this.titleEl = title;

    const chars = Array.from(cfg.label);
    const visibleCount = chars.filter((c) => c !== ' ').length;
    let visibleIdx = 0;

    for (const ch of chars) {
      if (ch === ' ') {
        const space = document.createElement('span');
        space.className = 'lre-space';
        space.innerHTML = '&nbsp;';
        title.appendChild(space);
      } else {
        const span = document.createElement('span');
        span.className = 'lre-char';
        span.textContent = ch;
        const ratio = visibleCount > 1 ? visibleIdx / (visibleCount - 1) : 0;
        span.style.setProperty('--char-idx', String(visibleIdx));
        span.style.setProperty('--char-ratio', ratio.toFixed(4));
        title.appendChild(span);
        visibleIdx += 1;
      }
    }

    typoWrap.appendChild(title);
    frag.appendChild(typoWrap);

    this.container.replaceChildren(frag);
  }

  _bindEvents() {
    if (!this.container) return;
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.onResizeBound);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this._syncCanvasSize());
      this.resizeObserver.observe(this.container);
    }
    const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
    for (const evt of evts) {
      this.container.addEventListener(evt, this.onBlockEventBound, { passive: false });
    }
  }

  _unbindEvents() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onResizeBound);
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.container) {
      const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
      for (const evt of evts) {
        this.container.removeEventListener(evt, this.onBlockEventBound);
      }
    }
  }

  _handleContainerEvent(e) {
    e.stopPropagation();
    if (e.cancelable) {
      e.preventDefault();
    }
    if (e.type === 'click' || e.type === 'pointerup' || e.type === 'touchend') {
      if (this.active && !this.isCompleting && performance.now() >= this.skipUnlockedAt) {
        this._finish();
      }
    }
  }

  _syncCanvasSize() {
    if (!this.container || !this.canvas) return;
    const rect = this.container.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || window.innerWidth || 1280);
    const cssH = Math.max(1, rect.height || window.innerHeight || 720);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.cssWidth = cssW;
    this.cssHeight = cssH;
    this.dpr = dpr;

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  _spawnStars() {
    const cfg = this.config;
    const minDim = Math.min(this.cssWidth, this.cssHeight);
    const halfDiag = Math.hypot(this.cssWidth, this.cssHeight) * 0.5;
    const baseSpeed = Math.max(520, halfDiag * 1.95) * cfg.starSpeedScale;

    for (let i = 0; i < cfg.starCount; i++) {
      const baseAngle = (Math.PI * 2 * i) / cfg.starCount;
      const angle = baseAngle + (Math.random() - 0.5) * 0.42;
      const speed = baseSpeed * (0.58 + Math.random() * 0.70);
      const size = cfg.starSizeMin + Math.random() * (cfg.starSizeMax - cfg.starSizeMin);
      const scaleAdapt = Math.max(0.82, Math.min(1.35, minDim / 520));
      this.stars.push({
        x: this.cssWidth * 0.5 + (Math.random() - 0.5) * 18,
        y: this.cssHeight * 0.5 + (Math.random() - 0.5) * 14,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: size * scaleAdapt,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 6.5,
        color: STAR_COLORS[i % STAR_COLORS.length],
        bornAt: 0.10 + Math.random() * 0.04,
        lifeEnd: 1.45 + Math.random() * 0.25,
      });
    }
  }

  _getResultTextHeightPx() {
    if (this.titleEl && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const fs = parseFloat(window.getComputedStyle(this.titleEl).fontSize);
      if (Number.isFinite(fs) && fs > 0) return fs;
    }
    return Math.max(28, Math.min(72, this.cssWidth * 0.072));
  }

  _spawnOuterStars() {
    const cfg = this.config;
    const count = cfg.outerStarCount || 0;
    if (count <= 0) return;

    const minDim = Math.min(this.cssWidth, this.cssHeight);
    const textHeightPx = this._getResultTextHeightPx();
    const cx = this.cssWidth * 0.5;
    const cy = this.cssHeight * 0.5;
    // 중앙 동심원 파동 링(maxR = minDim * 0.46) 외곽 경계선 부근에서 생성
    const baseSpawnR = minDim * 0.40;
    const baseOuterSpeed = Math.max(105, minDim * 0.22);

    for (let i = 0; i < count; i++) {
      const baseAngle = (Math.PI * 2 * i) / count;
      const angle = baseAngle + (Math.random() - 0.5) * 0.36;
      const spawnR = baseSpawnR + minDim * (Math.random() * 0.10);
      const speed = baseOuterSpeed * (0.76 + Math.random() * 0.48);
      const scale = cfg.outerStarScaleMin + Math.random() * (cfg.outerStarScaleMax - cfg.outerStarScaleMin);
      const diameter = textHeightPx * scale;

      this.outerStars.push({
        x: cx + Math.cos(angle) * spawnR,
        y: cy + Math.sin(angle) * spawnR,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: diameter * 0.5,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 2.4,
        color: STAR_COLORS[i % STAR_COLORS.length],
        bornAt: 0.16 + Math.random() * 0.08,
        lifeEnd: 1.80 + Math.random() * 0.35,
      });
    }
  }

  _randomSparklePos(spread) {
    const halfSpanX = 0.46 * spread;
    const halfSpanY = 0.44 * spread;
    return {
      xRatio: 0.5 + (Math.random() * 2 - 1) * halfSpanX,
      yRatio: 0.5 + (Math.random() * 2 - 1) * halfSpanY,
    };
  }

  _initSparkles(cfg) {
    for (let i = 0; i < cfg.sparkleCount; i++) {
      const pos = this._randomSparklePos(cfg.sparkleSpread);
      const period = 0.85 + Math.random() * 0.85;
      this.sparkles.push({
        xRatio: pos.xRatio,
        yRatio: pos.yRatio,
        size: cfg.sparkleSizeMin + Math.random() * (cfg.sparkleSizeMax - cfg.sparkleSizeMin),
        period,
        phase: Math.random() * period,
        rot: (Math.random() - 0.5) * 0.35,
        tint: i % 3 === 0 ? '#FFFFFF' : cfg.ringColor,
      });
    }
  }

  _spawnFireworkBurst() {
    const zone = this.fireworkZoneCursor % 3;
    this.fireworkZoneCursor += 1;
    let cxRatio = 0.5;
    let cyRatio = 0.32;
    if (zone === 0) {
      // 좌상단
      cxRatio = 0.14 + Math.random() * 0.20;
      cyRatio = 0.16 + Math.random() * 0.18;
    } else if (zone === 1) {
      // 중앙 상/하 (텍스트 뒤쪽)
      cxRatio = 0.38 + Math.random() * 0.24;
      cyRatio = Math.random() < 0.5 ? (0.20 + Math.random() * 0.16) : (0.60 + Math.random() * 0.14);
    } else {
      // 우하단
      cxRatio = 0.66 + Math.random() * 0.20;
      cyRatio = 0.58 + Math.random() * 0.20;
    }

    const cx = this.cssWidth * cxRatio;
    const cy = this.cssHeight * cyRatio;
    const count = 25 + Math.floor(Math.random() * 11); // 25~35개
    const baseHueColor = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
    const minDim = Math.min(this.cssWidth, this.cssHeight);
    const maxSpeed = Math.max(190, minDim * 0.44);

    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.28;
      const spd = maxSpeed * (0.35 + Math.random() * 0.72);
      this.fireworks.push({
        x: cx,
        y: cy,
        prevX: cx,
        prevY: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        age: 0,
        duration: 0.80 + Math.random() * 0.38,
        radius: 1.5 + Math.random() * 1.9,
        color: i % 4 === 0 ? '#FFFFFF' : baseHueColor,
      });
    }
  }

  _tick(now) {
    if (!this.active || !this.ctx || !this.canvas) return;

    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const elapsed = (now - this.startTime) / 1000;

    if (!this.starsSpawned && elapsed >= 0.10) {
      this.starsSpawned = true;
      this._spawnStars();
      this._spawnOuterStars();
    }

    if (this.config.fireworks && elapsed >= this.nextFireworkAt) {
      this._spawnFireworkBurst();
      this.nextFireworkAt += 0.85;
    }

    this._renderFrame(elapsed, dt);

    if (this.active) {
      this.rafId = requestAnimationFrame((ts) => this._tick(ts));
    }
  }

  _renderFrame(elapsed, dt) {
    const ctx = this.ctx;
    const w = this.cssWidth;
    const h = this.cssHeight;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';

    // 1) 동심원 파동 링 (0.00s ~ 0.40s)
    if (elapsed <= 0.42) {
      const rings = [
        { start: 0.0, dur: 0.40, maxR: minDim * 0.46, baseW: 8 },
        { start: 0.06, dur: 0.34, maxR: minDim * 0.32, baseW: 5 },
      ];
      for (const ring of rings) {
        if (elapsed < ring.start) continue;
        const p = Math.min(1, (elapsed - ring.start) / ring.dur);
        const ease = 1 - Math.pow(1 - p, 3);
        const r = Math.max(4, ring.maxR * ease);
        const alpha = Math.max(0, Math.pow(1 - p, 1.45));
        if (alpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = this.config.ringColor;
        ctx.lineWidth = Math.max(1.2, ring.baseW * (1 - p * 0.78));
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = alpha * 0.45;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(0.8, ring.baseW * 0.4 * (1 - p * 0.75));
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2) 별 모양(★) 컨페티 (0.10s ~ 1.75s, drag 0.97)
    if (this.stars.length > 0 && elapsed <= 1.75) {
      const drag = Math.pow(0.97, dt * 60);
      for (const star of this.stars) {
        if (elapsed < star.bornAt || elapsed > star.lifeEnd) continue;
        star.x += star.vx * dt;
        star.y += star.vy * dt;
        star.vx *= drag;
        star.vy *= drag;
        star.rot += star.vRot * dt;

        const lifeSpan = star.lifeEnd - star.bornAt;
        const ageRatio = (elapsed - star.bornAt) / lifeSpan;
        const fadeIn = Math.min(1, (elapsed - star.bornAt) / 0.06);
        const fadeOut = ageRatio > 0.65 ? Math.max(0, 1 - (ageRatio - 0.65) / 0.35) : 1;
        const alpha = fadeIn * fadeOut * 0.92;
        if (alpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = star.color;
        drawFivePointStar(ctx, star.x, star.y, star.size, star.size * 0.46, star.rot);
        ctx.fill();

        ctx.globalAlpha = alpha * 0.45;
        ctx.fillStyle = '#FFFFFF';
        drawFivePointStar(ctx, star.x, star.y, star.size * 0.55, star.size * 0.25, star.rot);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2-b) 외곽용 대형 별(★) 그룹 (동심원 외곽 경계선 생성, 느리고 여유로운 확산)
    if (this.outerStars.length > 0 && elapsed <= 2.25) {
      const outerDrag = Math.pow(0.985, dt * 60);
      for (const star of this.outerStars) {
        if (elapsed < star.bornAt || elapsed > star.lifeEnd) continue;
        star.x += star.vx * dt;
        star.y += star.vy * dt;
        star.vx *= outerDrag;
        star.vy *= outerDrag;
        star.rot += star.vRot * dt;

        const age = elapsed - star.bornAt;
        const lifeSpan = star.lifeEnd - star.bornAt;
        const ageRatio = age / lifeSpan;
        const fadeIn = Math.min(1, age / 0.18);
        const fadeOut = ageRatio > 0.55 ? Math.max(0, 1 - (ageRatio - 0.55) / 0.45) : 1;
        const alpha = fadeIn * fadeOut * 0.72;
        if (alpha <= 0.01) continue;

        const popScale = 0.55 + 0.45 * Math.min(1, age / 0.22);
        const outerR = star.size * popScale;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = star.color;
        drawFivePointStar(ctx, star.x, star.y, outerR, outerR * 0.46, star.rot);
        ctx.fill();

        ctx.globalAlpha = alpha * 0.48;
        ctx.fillStyle = '#FFFFFF';
        drawFivePointStar(ctx, star.x, star.y, outerR * 0.52, outerR * 0.24, star.rot);
        ctx.fill();
        ctx.restore();
      }
    }

    // 3) 십자 반짝이(✦) 루프 (0.30s ~ 유지)
    if (elapsed >= 0.30 && this.sparkles.length > 0) {
      const globalFadeIn = Math.min(1, (elapsed - 0.30) / 0.25);
      for (const sp of this.sparkles) {
        sp.phase += dt;
        if (sp.phase >= sp.period) {
          sp.phase -= sp.period;
          const nextPos = this._randomSparklePos(this.config.sparkleSpread);
          sp.xRatio = nextPos.xRatio;
          sp.yRatio = nextPos.yRatio;
        }
        const t = sp.phase / sp.period;
        const pulse = Math.pow(Math.sin(t * Math.PI), 1.6);
        const scale = 0.2 + 0.85 * pulse;
        const alpha = globalFadeIn * pulse * 0.88;
        if (alpha <= 0.02) continue;

        const sx = sp.xRatio * w;
        const sy = sp.yRatio * h;
        const outer = sp.size * scale;
        const inner = outer * 0.24;

        ctx.save();
        ctx.globalAlpha = alpha * 0.55;
        ctx.fillStyle = sp.tint;
        drawFourPointSparkle(ctx, sx, sy, outer * 1.18, inner * 1.15, sp.rot);
        ctx.fill();

        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#FFFFFF';
        drawFourPointSparkle(ctx, sx, sy, outer * 0.82, inner * 0.8, sp.rot);
        ctx.fill();
        ctx.restore();
      }
    }

    // 4) 지속 폭죽 파티클 (ALL_PERFECT 전용, 0.90s ~ 유지)
    if (this.fireworks.length > 0) {
      const fwDrag = Math.pow(0.89, dt * 60);
      const gravity = 195;
      for (let i = this.fireworks.length - 1; i >= 0; i--) {
        const p = this.fireworks[i];
        p.age += dt;
        if (p.age >= p.duration) {
          this.fireworks.splice(i, 1);
          continue;
        }
        p.prevX = p.x;
        p.prevY = p.y;
        p.vx *= fwDrag;
        p.vy = p.vy * fwDrag + gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;

        const lifeRatio = p.age / p.duration;
        const alpha = Math.max(0, 1 - Math.pow(lifeRatio, 1.35));
        if (alpha <= 0.01) continue;

        ctx.save();
        ctx.globalAlpha = alpha * 0.72;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.radius * 0.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(p.prevX, p.prevY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _finish() {
    if (!this.active || this.isCompleting) return;
    this.isCompleting = true;
    const cb = this.onComplete;
    this.hide();
    cb?.();
  }
}

export function mountLiveResultEffect(containerEl, props) {
  const effect = new LiveResultEffect(containerEl);
  effect.show(props);
  return () => effect.destroy();
}
