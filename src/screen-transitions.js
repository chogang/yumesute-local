/**
 * 화면 전환 오버레이 컴포넌트 2종
 * 1) StageStartTransition: 악곡 시작 → 플레이 화면 전환 (진홍색 극장 커튼 + 스포트라이트 인트로 + 점등/HUD 진입)
 * 2) MenuReturnTransition: 결과 화면 → 악곡 목록 복귀 전환 (화이트 크로스페이드 + 45° 파스텔 패턴 + 팁 카드)
 */

export const STAGE_START_TIMINGS = Object.freeze({
  curtainCloseMs: 1500,
  minLoadingMs: 400,
  curtainOpenMs: 1500,
  introOverlapMs: 450,
  introHoldMs: 2450,
  introFadeOutMs: 450,
  stageLightUpMs: 400,
});

export const MENU_RETURN_DEFAULTS = Object.freeze({
  fadeInMs: 260,
  minDurationMs: 2200,
  fadeOutMs: 260,
});

export const MENU_RETURN_TIPS = Object.freeze({
  ko: Object.freeze([
    Object.freeze({
      lines: ['플레이 중 레인을 더 넓게 보고 싶다면', '옵션에서 노트 두께와 원근 모델을 조절해보세요.'],
      author: 'TIP · STAGE',
    }),
    Object.freeze({
      lines: ['판정이 자꾸 빠르거나 느리다면', 'FAST/SLOW 오차 그래프를 보고 오프셋을 맞춰보세요.'],
      author: 'TIP · TIMING',
    }),
    Object.freeze({
      lines: ['OLIVIER 난이도에서는 별(★) 성장 조건과', '다지(4~6키) 패턴 태그를 미리 확인할 수 있습니다.'],
      author: 'TIP · OLIVIER',
    }),
    Object.freeze({
      lines: ['홀드 중 보라색 플릭 체크포인트는', '타이밍에 맞춰 어느 방향으로든 튕겨 처리할 수 있습니다.'],
      author: 'TIP · FLICK',
    }),
  ]),
  en: Object.freeze([
    Object.freeze({
      lines: ['Adjust Note Thickness and Projection Model', 'in Options to customize lane visibility.'],
      author: 'TIP · STAGE',
    }),
    Object.freeze({
      lines: ['Check the FAST/SLOW timing distribution', 'on the result screen to fine-tune your offset.'],
      author: 'TIP · TIMING',
    }),
    Object.freeze({
      lines: ['In OLIVIER charts, preview multi-key (4-6K)', 'pattern tags and Star requirements before playing.'],
      author: 'TIP · OLIVIER',
    }),
  ]),
  ja: Object.freeze([
    Object.freeze({
      lines: ['オプションでノーツの厚さや遠近モデルを調整すると', 'レーンの視認性を好みに合わせられます。'],
      author: 'TIP · STAGE',
    }),
    Object.freeze({
      lines: ['リザルト画面のFAST/SLOW分布を確認して', '判定タイミングを調整してみましょう。'],
      author: 'TIP · TIMING',
    }),
    Object.freeze({
      lines: ['OLIVIERでは星章条件や多指(4〜6鍵)', 'パターンタグを事前に確認できます。'],
      author: 'TIP · OLIVIER',
    }),
  ]),
});

export function getRandomMenuReturnTip(lang = 'ko') {
  const pool = MENU_RETURN_TIPS[lang] || MENU_RETURN_TIPS.ko;
  const idx = Math.floor(Math.random() * pool.length);
  return pool[idx] || pool[0];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function createJacketFallbackSvg() {
  const svg = createSvgEl('svg', { viewBox: '0 0 120 120', class: 'sst-jacket-fallback', 'aria-hidden': 'true' });
  svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: 120, height: 120, rx: 14, fill: '#1c1826' }));
  svg.appendChild(createSvgEl('circle', { cx: 60, cy: 60, r: 34, fill: 'none', stroke: 'rgba(255,255,255,0.28)', 'stroke-width': 2 }));
  svg.appendChild(createSvgEl('path', {
    d: 'M60 32 L67 52 L88 53 L71 65 L77 86 L60 74 L43 86 L49 65 L32 53 L53 52 Z',
    fill: 'rgba(255,255,255,0.72)',
  }));
  return svg;
}

function createPastelPatternSvg() {
  const svg = createSvgEl('svg', { class: 'mrt-pattern-svg', width: '100%', height: '100%', 'aria-hidden': 'true' });
  const defs = createSvgEl('defs');
  const pattern = createSvgEl('pattern', {
    id: 'mrtPastelPattern',
    width: 120,
    height: 120,
    patternUnits: 'userSpaceOnUse',
    patternTransform: 'rotate(45)',
  });

  // 핑크 4각 별
  pattern.appendChild(createSvgEl('path', {
    d: 'M24 10 L27 21 L38 24 L27 27 L24 38 L21 27 L10 24 L21 21 Z',
    fill: '#FF7AA2',
  }));
  // 시안 음표
  pattern.appendChild(createSvgEl('circle', { cx: 78, cy: 36, r: 6.5, fill: '#4CC9F0' }));
  pattern.appendChild(createSvgEl('path', {
    d: 'M83 36 V16 L96 20 V26 L86 23 V36 Z',
    fill: '#4CC9F0',
  }));
  // 노랑 별
  pattern.appendChild(createSvgEl('path', {
    d: 'M30 72 L33.5 81 L43 81.5 L35.5 87 L38 96 L30 90.5 L22 96 L24.5 87 L17 81.5 L26.5 81 Z',
    fill: '#FFD166',
  }));
  // 민트 다이아몬드
  pattern.appendChild(createSvgEl('polygon', {
    points: '88,72 98,84 88,96 78,84',
    fill: '#5CE1B8',
  }));

  defs.appendChild(pattern);
  svg.appendChild(defs);
  svg.appendChild(createSvgEl('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: 'url(#mrtPastelPattern)' }));
  return svg;
}

function createTipDefaultIconSvg() {
  const svg = createSvgEl('svg', { viewBox: '0 0 40 40', class: 'mrt-tip-default-svg', 'aria-hidden': 'true' });
  svg.appendChild(createSvgEl('circle', { cx: 20, cy: 20, r: 18, fill: '#FFF3F6', stroke: '#FF4F79', 'stroke-width': 2 }));
  svg.appendChild(createSvgEl('path', {
    d: 'M20 9 L22.8 16.4 L30.6 17 L24.5 22 L26.5 29.8 L20 25.4 L13.5 29.8 L15.5 22 L9.4 17 L17.2 16.4 Z',
    fill: '#FF4F79',
  }));
  return svg;
}

function createLoadingBounceIconSvg() {
  const svg = createSvgEl('svg', { viewBox: '0 0 24 24', class: 'mrt-loading-svg', 'aria-hidden': 'true' });
  svg.appendChild(createSvgEl('path', {
    d: 'M12 2.5 L14.4 9.1 L21.4 9.6 L16 14.1 L17.8 21 L12 17 L6.2 21 L8 14.1 L2.6 9.6 L9.6 9.1 Z',
    fill: '#FF4F79',
  }));
  return svg;
}

/**
 * 1. 악곡 시작 → 플레이 화면 전환 (StageStartTransition)
 */
export class StageStartTransition {
  constructor(containerEl, { playViewEl = null } = {}) {
    this.container = containerEl;
    this.playViewEl = playViewEl;
    this.timers = new Set();
    this.active = false;
    this.phase = 'idle';
    this.isLoading = true;
    this.phase2MinReached = false;
    this.onCurtainClosed = null;
    this.onReadyToPlay = null;
    this.stageDimEl = null;
    this.curtainsEl = null;
    this.introLayerEl = null;
    this.onBlockEventBound = (e) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
  }

  start({ isLoading = true, songInfo = {}, onCurtainClosed = null, onReadyToPlay = null } = {}) {
    if (!this.container) {
      onCurtainClosed?.();
      onReadyToPlay?.();
      return;
    }
    this.abort();

    this.active = true;
    this.phase = 'curtain-close';
    this.isLoading = Boolean(isLoading);
    this.phase2MinReached = false;
    this.onCurtainClosed = typeof onCurtainClosed === 'function' ? onCurtainClosed : null;
    this.onReadyToPlay = typeof onReadyToPlay === 'function' ? onReadyToPlay : null;

    const diffColor = songInfo.difficultyColor || '#f472b6';
    this.container.style.setProperty('--sst-diff-color', diffColor);
    this._buildDom(songInfo);
    this._bindInputBlock();

    this.container.classList.remove('hidden', 'is-intro-active', 'is-intro-fading');
    this.container.setAttribute('aria-hidden', 'false');
    void this.container.offsetWidth;

    // Phase 1: 진홍색 극장 커튼 닫힘 (0.75s)
    this.curtainsEl?.classList.add('is-closing');

    this._schedule(() => {
      if (!this.active) return;
      this.curtainsEl?.classList.remove('is-closing');
      this.curtainsEl?.classList.add('is-closed');
      this.stageDimEl?.classList.add('is-dim-visible');
      this._setPlayViewState('pre-enter');

      const closedCb = this.onCurtainClosed;
      this.onCurtainClosed = null;
      closedCb?.();

      // Phase 2: 로딩 대기 (최소 0.4s & !isLoading)
      this.phase = 'loading-wait';
      this._schedule(() => {
        if (!this.active) return;
        this.phase2MinReached = true;
        this._maybeAdvanceToPhase3();
      }, STAGE_START_TIMINGS.minLoadingMs);
    }, STAGE_START_TIMINGS.curtainCloseMs);
  }

  setLoading(loading) {
    this.isLoading = Boolean(loading);
    if (this.active && this.phase === 'loading-wait' && !this.isLoading) {
      this._maybeAdvanceToPhase3();
    }
  }

  abort() {
    this.active = false;
    this.phase = 'idle';
    this._clearTimers();
    this._unbindInputBlock();
    this._setPlayViewState('clear');
    this.onCurtainClosed = null;
    this.onReadyToPlay = null;
    this.stageDimEl = null;
    this.curtainsEl = null;
    this.introLayerEl = null;

    if (this.container) {
      this.container.classList.add('hidden');
      this.container.classList.remove('is-intro-active', 'is-intro-fading');
      this.container.setAttribute('aria-hidden', 'true');
      this.container.style.removeProperty('--sst-diff-color');
      this.container.replaceChildren();
    }
  }

  destroy() {
    this.abort();
  }

  _maybeAdvanceToPhase3() {
    if (!this.active || this.phase !== 'loading-wait') return;
    if (!this.phase2MinReached || this.isLoading) return;

    // Phase 3: 커튼 열림 & 암전 무대 노출 (1.0s)
    this.phase = 'curtain-open';
    this.curtainsEl?.classList.remove('is-closed');
    this.curtainsEl?.classList.add('is-opening');

    // Phase 4: 커튼 열리는 막바지부터 중앙 악곡 인트로 스포트라이트 시작
    const introStartDelay = Math.max(0, STAGE_START_TIMINGS.curtainOpenMs - STAGE_START_TIMINGS.introOverlapMs);
    this._schedule(() => {
      if (!this.active) return;
      this.phase = 'intro-spotlight';
      this.container?.classList.add('is-intro-active');

      this._schedule(() => {
        if (!this.active) return;
        this.phase = 'intro-fadeout';
        this.container?.classList.add('is-intro-fading');

        // Phase 5: 무대 점등 & HUD 진입 (0.4s)
        this._schedule(() => {
          if (!this.active) return;
          this.phase = 'stage-lightup';
          this._setPlayViewState('lighting');

          this._schedule(() => {
            if (!this.active) return;
            const readyCb = this.onReadyToPlay;
            this.abort();
            readyCb?.();
          }, STAGE_START_TIMINGS.stageLightUpMs);
        }, STAGE_START_TIMINGS.introFadeOutMs);
      }, STAGE_START_TIMINGS.introHoldMs);
    }, introStartDelay);
  }

  _setPlayViewState(mode) {
    if (!this.playViewEl) return;
    this.playViewEl.classList.remove('is-stage-dimmed', 'is-stage-lighting', 'is-hud-pre-enter', 'is-hud-entering');
    if (mode === 'pre-enter') {
      this.playViewEl.classList.add('is-stage-dimmed', 'is-hud-pre-enter');
    } else if (mode === 'lighting') {
      this.playViewEl.classList.add('is-stage-lighting', 'is-hud-entering');
    }
  }

  _buildDom(songInfo) {
    const frag = document.createDocumentFragment();

    // 암전 오버레이 (z-index: 90)
    const stageDim = document.createElement('div');
    stageDim.className = 'sst-stage-dim';
    stageDim.setAttribute('aria-hidden', 'true');
    this.stageDimEl = stageDim;
    frag.appendChild(stageDim);

    // 중앙 인트로 스포트라이트 레이어 (z-index: 95)
    const introLayer = document.createElement('div');
    introLayer.className = 'sst-intro-layer';
    introLayer.setAttribute('aria-hidden', 'true');

    const spotlight = document.createElement('div');
    spotlight.className = 'sst-spotlight';
    introLayer.appendChild(spotlight);

    const card = document.createElement('div');
    card.className = 'sst-intro-card';

    const diffName = document.createElement('div');
    diffName.className = 'sst-diff-name';
    diffName.textContent = songInfo.difficultyName || 'EXTRA';
    card.appendChild(diffName);

    const jacketFrame = document.createElement('div');
    jacketFrame.className = 'sst-jacket-frame';
    if (songInfo.jacketUrl) {
      const img = document.createElement('img');
      img.className = 'sst-jacket-img';
      img.alt = songInfo.title || 'Song Jacket';
      img.src = songInfo.jacketUrl;
      img.addEventListener('error', () => {
        jacketFrame.replaceChildren(createJacketFallbackSvg());
      }, { once: true });
      jacketFrame.appendChild(img);
    } else {
      jacketFrame.appendChild(createJacketFallbackSvg());
    }
    card.appendChild(jacketFrame);

    const metaBlock = document.createElement('div');
    metaBlock.className = 'sst-meta-block';

    const titleRow = document.createElement('div');
    titleRow.className = 'sst-title-row';

    if (songInfo.levelBadge) {
      const lvBadge = document.createElement('span');
      lvBadge.className = 'sst-level-badge';
      lvBadge.textContent = songInfo.levelBadge;
      titleRow.appendChild(lvBadge);
    }

    const titleEl = document.createElement('h2');
    titleEl.className = 'sst-song-title';
    titleEl.textContent = songInfo.title || '';
    titleRow.appendChild(titleEl);
    metaBlock.appendChild(titleRow);

    if (songInfo.credits) {
      const creditsEl = document.createElement('p');
      creditsEl.className = 'sst-credits';
      creditsEl.textContent = songInfo.credits;
      metaBlock.appendChild(creditsEl);
    }

    card.appendChild(metaBlock);
    introLayer.appendChild(card);
    this.introLayerEl = introLayer;
    frag.appendChild(introLayer);

    // 진홍색 극장 커튼 좌/우 2분할 (z-index: 100)
    const curtains = document.createElement('div');
    curtains.className = 'sst-curtains';
    curtains.setAttribute('aria-hidden', 'true');

    const leftCurtain = document.createElement('div');
    leftCurtain.className = 'sst-curtain sst-curtain-left';
    const rightCurtain = document.createElement('div');
    rightCurtain.className = 'sst-curtain sst-curtain-right';

    curtains.appendChild(leftCurtain);
    curtains.appendChild(rightCurtain);
    this.curtainsEl = curtains;
    frag.appendChild(curtains);

    this.container.replaceChildren(frag);
  }

  _bindInputBlock() {
    if (!this.container) return;
    const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
    for (const evt of evts) {
      this.container.addEventListener(evt, this.onBlockEventBound, { passive: false });
    }
  }

  _unbindInputBlock() {
    if (!this.container) return;
    const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
    for (const evt of evts) {
      this.container.removeEventListener(evt, this.onBlockEventBound);
    }
  }

  _schedule(fn, delayMs) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, delayMs);
    this.timers.add(id);
    return id;
  }

  _clearTimers() {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers.clear();
  }
}

/**
 * 2. 결과 화면 → 악곡 목록 복귀 전환 (MenuReturnTransition)
 */
export class MenuReturnTransition {
  constructor(containerEl) {
    this.container = containerEl;
    this.timers = new Set();
    this.active = false;
    this.phase = 'idle';
    this.isLoading = false;
    this.minDurationReached = false;
    this.onCovered = null;
    this.onComplete = null;
    this.onBlockEventBound = (e) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
  }

  show({
    isVisible = true,
    isLoading = false,
    tip = null,
    minDurationMs = MENU_RETURN_DEFAULTS.minDurationMs,
    onCovered = null,
    onComplete = null,
  } = {}) {
    if (!isVisible || !this.container) {
      this.hide();
      if (!isVisible) return;
      onCovered?.();
      onComplete?.();
      return;
    }

    this.hide();

    this.active = true;
    this.phase = 'fade-in';
    this.isLoading = Boolean(isLoading);
    this.minDurationReached = false;
    this.onCovered = typeof onCovered === 'function' ? onCovered : null;
    this.onComplete = typeof onComplete === 'function' ? onComplete : null;

    this._buildDom(tip);
    this._bindInputBlock();

    this.container.classList.remove('hidden', 'is-fading-out');
    this.container.setAttribute('aria-hidden', 'false');
    void this.container.offsetWidth;
    this.container.classList.add('is-visible');

    const safeMinMs = Math.max(0, Number(minDurationMs ?? MENU_RETURN_DEFAULTS.minDurationMs));

    // Phase 1 완료 (260ms): 완전히 덮인 시점에 onCovered() 호출
    this._schedule(() => {
      if (!this.active) return;
      const coveredCb = this.onCovered;
      this.onCovered = null;
      coveredCb?.();

      // Phase 2: minDurationMs 및 isLoading === false 대기
      this.phase = 'hold';
      this._schedule(() => {
        if (!this.active) return;
        this.minDurationReached = true;
        this._maybeAdvanceToFadeOut();
      }, safeMinMs);
    }, MENU_RETURN_DEFAULTS.fadeInMs);
  }

  setLoading(loading) {
    this.isLoading = Boolean(loading);
    if (this.active && this.phase === 'hold' && !this.isLoading) {
      this._maybeAdvanceToFadeOut();
    }
  }

  hide() {
    this.active = false;
    this.phase = 'idle';
    this._clearTimers();
    this._unbindInputBlock();
    this.onCovered = null;
    this.onComplete = null;

    if (this.container) {
      this.container.classList.add('hidden');
      this.container.classList.remove('is-visible', 'is-fading-out');
      this.container.setAttribute('aria-hidden', 'true');
      this.container.replaceChildren();
    }
  }

  destroy() {
    this.hide();
  }

  _maybeAdvanceToFadeOut() {
    if (!this.active || this.phase !== 'hold') return;
    if (!this.minDurationReached || this.isLoading) return;

    // Phase 3: 악곡 목록 크로스페이드 복귀 (260ms)
    this.phase = 'fade-out';
    this.container?.classList.remove('is-visible');
    this.container?.classList.add('is-fading-out');

    this._schedule(() => {
      if (!this.active) return;
      const completeCb = this.onComplete;
      this.hide();
      completeCb?.();
    }, MENU_RETURN_DEFAULTS.fadeOutMs);
  }

  _buildDom(tip) {
    const frag = document.createDocumentFragment();

    const bg = document.createElement('div');
    bg.className = 'mrt-bg';
    bg.setAttribute('aria-hidden', 'true');

    const patternLayer = document.createElement('div');
    patternLayer.className = 'mrt-pattern-layer';
    patternLayer.appendChild(createPastelPatternSvg());
    bg.appendChild(patternLayer);
    frag.appendChild(bg);

    const center = document.createElement('div');
    center.className = 'mrt-center';

    if (tip && Array.isArray(tip.lines) && tip.lines.length > 0) {
      const card = document.createElement('div');
      card.className = 'mrt-tip-card';

      // 좌측 스프링 노트 바인더 링 장식
      const rings = document.createElement('div');
      rings.className = 'mrt-binder-rings';
      rings.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < 6; i++) {
        const ring = document.createElement('span');
        ring.className = 'mrt-binder-ring';
        rings.appendChild(ring);
      }
      card.appendChild(rings);

      // 우측 상단 2색 리본 북마크 탭 (#FF4F79 / #38B6FF)
      const ribbons = document.createElement('div');
      ribbons.className = 'mrt-ribbons';
      ribbons.setAttribute('aria-hidden', 'true');
      const rPink = document.createElement('span');
      rPink.className = 'mrt-ribbon mrt-ribbon-pink';
      const rCyan = document.createElement('span');
      rCyan.className = 'mrt-ribbon mrt-ribbon-cyan';
      ribbons.appendChild(rPink);
      ribbons.appendChild(rCyan);
      card.appendChild(ribbons);

      // 상단 원형 아이콘
      const iconWrap = document.createElement('div');
      iconWrap.className = 'mrt-tip-icon';
      if (tip.iconUrl) {
        const img = document.createElement('img');
        img.src = tip.iconUrl;
        img.alt = '';
        img.addEventListener('error', () => {
          iconWrap.replaceChildren(createTipDefaultIconSvg());
        }, { once: true });
        iconWrap.appendChild(img);
      } else {
        iconWrap.appendChild(createTipDefaultIconSvg());
      }
      card.appendChild(iconWrap);

      // 얇은 가로 밑줄(#EAEAEA) 위의 2~3줄 팁 텍스트(#333)
      const linesWrap = document.createElement('div');
      linesWrap.className = 'mrt-tip-lines';
      for (const lineText of tip.lines) {
        const line = document.createElement('p');
        line.className = 'mrt-tip-line';
        line.textContent = String(lineText);
        linesWrap.appendChild(line);
      }
      card.appendChild(linesWrap);

      if (tip.author) {
        const author = document.createElement('div');
        author.className = 'mrt-tip-author';
        author.textContent = String(tip.author);
        card.appendChild(author);
      }

      center.appendChild(card);
    }

    frag.appendChild(center);

    // 우측 하단 NOW LOADING... + 바운스 아이콘
    const loadingBox = document.createElement('div');
    loadingBox.className = 'mrt-loading-indicator';
    loadingBox.setAttribute('role', 'status');

    const bounceIcon = document.createElement('span');
    bounceIcon.className = 'mrt-loading-icon';
    bounceIcon.appendChild(createLoadingBounceIconSvg());
    loadingBox.appendChild(bounceIcon);

    const loadingText = document.createElement('span');
    loadingText.className = 'mrt-loading-text';
    loadingText.textContent = 'NOW LOADING...';
    loadingBox.appendChild(loadingText);

    frag.appendChild(loadingBox);

    this.container.replaceChildren(frag);
  }

  _bindInputBlock() {
    if (!this.container) return;
    const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
    for (const evt of evts) {
      this.container.addEventListener(evt, this.onBlockEventBound, { passive: false });
    }
  }

  _unbindInputBlock() {
    if (!this.container) return;
    const evts = ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'click'];
    for (const evt of evts) {
      this.container.removeEventListener(evt, this.onBlockEventBound);
    }
  }

  _schedule(fn, delayMs) {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, delayMs);
    this.timers.add(id);
    return id;
  }

  _clearTimers() {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers.clear();
  }
}

export function mountStageStartTransition(containerEl, opts) {
  const inst = new StageStartTransition(containerEl, opts);
  inst.start(opts);
  return () => inst.destroy();
}

export function mountMenuReturnTransition(containerEl, props) {
  const inst = new MenuReturnTransition(containerEl);
  inst.show(props);
  return () => inst.destroy();
}
