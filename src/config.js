/**
 * 유메스테(ユメステ / Sirius) 리듬게임 엔진 & 3대 소실점 실측 상수
 * 1) 이전 데모 검증: @Ya8328 실측 3대 소실점 원근 및 2겹 부양 투영 상수
 * 2) 기술 명세서: Sirius 엔진 채보 스키마, 판정 윈도우, 분할선, 플레이 옵션
 */

export const CONFIG = {
  lanes: 12,
  vpFloorRatio: -0.124,       // ① 바닥의 소실점 Y (-12.4% H)
  vpNoteRatio: -0.195,        // ② 노트 궤적의 소실점 Y (-19.5% H)
  judgeTopRatio: 0.716,       // 판정 프레임 상단 (71.6% H)
  judgeBotRatio: 0.770,       // 판정 프레임 하단 (77.0% H)
  judgeCenterRatio: 0.743,    // 판정 라인 중심 ((0.716 + 0.770) / 2)
  vpUpOffsetRatio: 1.57,      // ③ 바로 위 방향 소실점 (판정선 아래 1.57 H)
  floorWidthRatio: 0.80,      // 판정선 기준 12레인 전체 폭 (16:9 화면 폭의 80%)
  liftLanes: 0.095,           // 본체 고정 부양 높이 (0.095 레인)
  k: 6.0,                     // 바닥 원근 계수
  m: 3.8,                     // 노트 궤적 원근 계수
  speedConstant: 7.4,         // 표시 시간 상수 (appearTime = 7.4 / NoteSpeed)
  uMinRender: -0.14,          // 판정선 통과 후 연장 렌더링 하한 (1 + m * u > 0 보장)
};

/**
 * Sirius 엔진 공식 기하 및 애니메이션 상수 (명세서 Section 4.1)
 */
export const SIRIUS_CONSTANTS = {
  lanes: 12,
  targetAspectRatio: 1115.0 / 640.0, // ≈ 1.7421875
  highWidth: 0.1,                    // 스테이지 최상단 / 최하단 너비 비율
  judgelineMarginBottom: 0.25,       // 스테이지 하단 대비 판정선 높이 비율
  judgelineHeight: 0.133,            // 판정선 렌더링 높이 비율
  defaultAppearTime: 7.4 / 5.0,      // 기본 NoteSpeed=5.0 기준 1.48s
  maxSize: 2,                        // 확장 히트박스(fullHitbox) 추가 레인 여유 배수
  splitLineLength: 0.02,             // 분할선 선폭
  splitLineAnimationStart: 0.75,     // 분할선 등장 선행 시간(초)
  splitLineAnimationEnd: 0.10,       // 분할선 퇴장 시간(초)
  minSFXDistance: 0.02,              // 동일 효과음 최소 재생 간격(초)
  easeBase: 1.06,                    // ease(x) 지수 밑
  easePower: 45,                     // ease(x) 지수 계수
};

/**
 * 인게임 설정 '노트 두께(1~10)'별 실측 앵커 데이터
 */
export const THICKNESS_ANCHORS = {
  1:  { H0: 0.423, e: 1.303, tilt: 1.26, P: -0.50 },
  5:  { H0: 0.485, e: 0.680, tilt: 0.78, P: -0.48 },
  10: { H0: 0.578, e: 0.370, tilt: 0.50, P: -0.25 },
};

/**
 * NoteType 열거형 (명세서 Section 3.3)
 */
export const NOTE_TYPE = {
  HI_SPEED: -1,
  NONE: 0,
  NORMAL: 10,
  CRITICAL: 20,
  BLUE_TAP: 200,
  SOUND: 30,
  SCRATCH_SOUND: 31,
  SOUND_PURPLE: 40,
  FLICK: 50,
  HOLD_START: 80,
  CRITICAL_HOLD_START: 81,
  SCRATCH_HOLD_START: 82,
  SCRATCH_CRITICAL_HOLD_START: 83,
  HOLD: 100,
  CRITICAL_HOLD: 101,
  SCRATCH_HOLD: 110,
  SCRATCH_CRITICAL_HOLD: 111,
  NONTAIL_HOLD: 1100,
  NONTAIL_CRITICAL_HOLD: 1101,
  NONTAIL_SCRATCH_HOLD: 1110,
  NONTAIL_SCRATCH_CRITICAL_HOLD: 1111,
  HOLD_EIGHTH: 900,
};

/**
 * GimmickType 상수 (명세서 Section 3.3)
 */
export const GIMMICK_TYPE = {
  NONE: 0,
  JUMP_SCRATCH: 1,
  ONE_DIRECTION: 2,
};

/**
 * 레인 분할선(1~6분할) 구간별 (leftLane, laneLength) 매핑 (1-based, 명세서 Section 7.2)
 */
export const SPLIT_LAYOUTS = {
  1: [[1, 12]],
  2: [[1, 6], [7, 6]],
  3: [[1, 4], [5, 4], [9, 4]],
  4: [[1, 3], [4, 3], [7, 3], [10, 3]],
  5: [[1, 3], [4, 2], [6, 2], [8, 2], [10, 3]],
  6: [[1, 2], [3, 2], [5, 2], [7, 2], [9, 2], [11, 2]],
};

/**
 * 판정 윈도우 및 101% 정확도 가중치 / 라이프 규칙 (명세서 Section 6.1)
 */
export const JUDGMENT_WINDOWS = {
  perfectPlus: 0.025, // ±25ms (res=1, res2=1)
  perfect: 0.040,     // ±40ms (res=2, res2=1)
  great: 0.070,       // ±70ms (res=3, res2=2)
  good: 0.100,        // ±100ms (res=4, res2=3)
  bad: 0.125,         // ±125ms (res=5, res2=3)
};

export const DIFF_COLORS = {
  1: '#38bdf8', // NORMAL: 하늘색
  2: '#f5b025', // HARD: 노란빛에 가까운 주황색
  3: '#f43f7e', // EXTRA: 살짝 빨간빛에 가까운 분홍색
  4: '#a855f7', // STELLA: 보라색
  5: '#111827', // OLIVIER: 검은색
};

export const JUDGMENT_META = {
  perfectPlus: {
    key: 'perfectPlus',
    label: 'PERFECT+',
    res: 1,
    res2: 1,
    weight: 1.01,
    combo: true,
    lifeDelta: 10,
    color: '#ffffff',
    gradStops: ['#7dd3fc', '#ffffff', '#f472b6'],
    glow: 'rgba(244, 114, 182, 0.85)',
  },
  perfect: {
    key: 'perfect',
    label: 'PERFECT',
    res: 2,
    res2: 1,
    weight: 1.00,
    combo: true,
    lifeDelta: 6,
    color: '#d8b4fe',
    gradStops: ['#a855f7', '#d8b4fe', '#7dd3fc'],
    glow: 'rgba(168, 85, 247, 0.82)',
  },
  great: {
    key: 'great',
    label: 'GREAT',
    res: 3,
    res2: 2,
    weight: 0.80,
    combo: true,
    lifeDelta: 2,
    color: '#fde047',
    gradStops: ['#fef08a', '#facc15', '#b45309'],
    glow: 'rgba(250, 204, 21, 0.80)',
  },
  good: {
    key: 'good',
    label: 'GOOD',
    res: 4,
    res2: 3,
    weight: 0.50,
    combo: false,
    lifeDelta: -20,
    color: '#38bdf8',
    gradStops: ['#bae6fd', '#38bdf8', '#0284c7'],
    glow: 'rgba(56, 189, 248, 0.78)',
  },
  bad: {
    key: 'bad',
    label: 'BAD',
    res: 5,
    res2: 3,
    weight: 0.00,
    combo: false,
    lifeDelta: -50,
    color: '#a78bfa',
    gradStops: ['#ddd6fe', '#a78bfa', '#7c3aed'],
    glow: 'rgba(167, 139, 250, 0.72)',
  },
  miss: {
    key: 'miss',
    label: 'MISS',
    res: 0,
    res2: 0,
    weight: 0.00,
    combo: false,
    lifeDelta: -80,
    color: '#cbd5e1',
    gradStops: ['#f1f5f9', '#cbd5e1', '#94a3b8'],
    glow: 'rgba(203, 213, 225, 0.55)',
  },
};

export const LIFE_CONFIG = {
  initial: 1000,
  max: 1000,
  missNormal: -80,
  missTick: -40,
};

/**
 * 플레이 옵션 기본값 (명세서 Section 8 + 이전 데모 3-VP 실측 파라미터)
 */
export const DEFAULT_OPTIONS = {
  // 명세서 Section 8 전체 14종 옵션
  NoteSpeed: 6.0,         // 1.0 ~ 25.0 (step 0.1) — 명세서 기본 5.0, 모바일 쾌적 플레이용 6.0
  Speed: 1.0,             // 0.5 ~ 2.0 (step 0.05)
  Mirror: false,          // 좌우 반전
  Hidden: 0.0,            // 0.0 ~ 1.0 (step 0.05)
  AutoSFX: false,         // beat 시각 자동 효과음
  SplitRandom: false,     // 분할 랜덤 (활성 시 SyncLine 자동 비활성)
  SplitLine: 1.0,         // 0.0 ~ 1.0 (step 0.05) 분할선 투명도
  SyncLine: true,         // 동시치기 연결선
  LockAspectRatio: true,  // 1115/640 화면비 고정
  ExtraWidth: 1.0,        // 0.5 ~ 3.0 (step 0.05)
  StageOpacity: 0.85,     // 0.0 ~ 1.0 (step 0.05)
  JudgeType: 1,           // 0: PERFECT and below, 1: GREAT and below, 2: OFF
  FastSlowDisplayMode: 'text', // 'none' | 'text' | 'ms' | 'both'
  FastSlowPosY: 43,       // -15 ~ 100 (% 화면 높이, 기본 판정 텍스트 위)
  FastSlowScale: 1.5,     // 0.1 ~ 3.0 (기본 1.5배)
  FastSlowRotation: 0,    // -180 ~ 180 (deg)
  JudgeTextPosY: 49,      // -15 ~ 100 (% 화면 높이)
  JudgeTextScale: 1.0,    // 0.1 ~ 3.0 (기본 1.0배)
  JudgeTextRotation: 0,   // -180 ~ 180 (deg)
  VisibleJudgments: {
    perfectPlus: true,
    perfect: true,
    great: true,
    good: true,
    bad: true,
    miss: true,
  },
  ShowCombo: true,        // 콤보 표시 ON/OFF
  Accuracy: true,         // 정확도 표시 ON/OFF
  AccuracyMode: 'down',   // 'up': 0%부터 가산(+) | 'down': 101%부터 감산(-)
  JudgeIndicator: true,   // 판정 인디케이터 (AP+/AP/FC/일반)
  KeyBeamLength: 0.40,    // 0.0 ~ 1.0 (기본 40% 길이)
  KeyBeamOpacity: 0.85,   // 0.0 ~ 1.0 (기본 85% 투명도)
  Lightweight: false,     // 경량 파티클 모드
  RenderResolution: 'auto', // 'auto' | 'low' (1.0x) | 'medium' (1.5x) | 'high' (2.0x)
  RenderScale: 'auto',      // RenderResolution 별칭('auto' | 1.0 | 1.5 | 2.0)
  HighFpsMode: false,     // false: 60 FPS 고정(발열·배터리 절약) | true: 120 FPS 모드

  // 오디오 음량 및 싱크 / 판정 타이밍 보정
  MasterVolume: 1.0,      // 마스터 음량 (0.0 ~ 1.0)
  BgmVolume: 0.75,        // 음원 음량 (0.0 ~ 1.0)
  SfxVolume: 0.85,        // 타격음 음량 (0.0 ~ 1.0)
  SfxEnabled: {
    tap: true,
    critical: true,
    flick: true,
    hold: true,
    sound: true,
    stage: true,
  },
  AudioOffsetMs: 0,       // 오디오 오프셋 (-300 ~ +300ms, +면 FAST 보정 / -면 SLOW 보정)
  AutoOutputLatency: true, // 브라우저 outputLatency 자동 차감 보정 (기본 ON)
  VideoOffsetMs: 0,       // 비디오 오프셋 (-300 ~ +300ms, 시각적 노트 출력 위치 보정)
  JudgeOffsetMs: 0,       // 판정 타이밍 보정 (-150 ~ +150ms, +면 FAST 보정 / -면 SLOW 보정)
  LifeRecovery: false,    // 라이프 회복 ON/OFF (기본 OFF)
  LifeRecoveryMultiplier: 1.0, // 라이프 회복 배율 (0.5 ~ 5.0)

  // 이전 데모 검증 연동 옵션
  NoteThickness: 5.0,     // 1 ~ 10 실측 두께 보간
  ProjectionModel: '3vp', // '3vp' (실측 m=3.8) | 'sirius' (1.06^45 Easing)
  EnableLift: true,       // 0.095 레인 2겹 부양 투영
  AutoPlay: false,        // 오토 플레이 모드
  ShowGuides: false,      // 3대 소실점 가이드선
  CompareTrajectory: false, // k=6.0 vs m=3.8 비교 고스트
  ShowPivot: false,       // 축의 행(P) 표시
  ZoomOut: false,         // 3대 소실점 전체 뷰
  DebugStatsOverride: false, // 3-VP 테스트용 레이팅·성장 수치 오버라이드
  DebugPlayerRate: 0,     // 테스트용 플레이어 레이트 (0 ~ 1500)
  DebugSeishouPercent: 0, // 테스트용 성장 획득률 (0 ~ 100%)
  LobbyPreviewWidget: 'chart', // 'chart' | 'rating' (선곡 화면 보조 표시)
  Theme: 'dark',          // 'dark' | 'light'
  Language: 'ko',         // 'ko' | 'en' | 'ja'
  UiWindowScale: 'md',    // 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  UiTextScale: 'md',      // 'xs' | 'sm' | 'md' | 'lg' | 'xl'
  LaneKeys: ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', 'l', ';'],
  Shortcuts: {
    play: 'Enter',
    pause: 'Escape',
    preview: ' ',
    random: 'r',
    filter: 'f',
    options: 'o',
    speedDown: '[',
    speedUp: ']',
  },
};

/**
 * 데스크톱 겸용 12레인 키보드 바인딩
 */
export const LANE_KEYS = ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', 'l', ';'];
export const LANE_KEY_LABELS = ['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', 'L', ';'];

export const DEFAULT_SHORTCUTS = {
  play: 'Enter',
  pause: 'Escape',
  preview: ' ',
  random: 'r',
  filter: 'f',
  options: 'o',
  speedDown: '[',
  speedUp: ']',
};

export const UI_SCALE_PRESETS = {
  window: { xs: 0.84, sm: 0.92, md: 1.0, lg: 1.08, xl: 1.16 },
  text:   { xs: 0.85, sm: 0.92, md: 1.0, lg: 1.10, xl: 1.20 },
};

export function formatKeyLabel(key) {
  if (!key) return '-';
  const k = String(key);
  if (k === ' ') return 'SPACE';
  if (k === 'Escape') return 'ESC';
  if (k === 'Enter') return 'ENTER';
  if (k === 'Tab') return 'TAB';
  if (k === 'Backspace') return 'BS';
  if (k === 'ArrowUp') return '↑';
  if (k === 'ArrowDown') return '↓';
  if (k === 'ArrowLeft') return '←';
  if (k === 'ArrowRight') return '→';
  if (k.length === 1) return k.toUpperCase();
  return k.toUpperCase();
}

/**
 * 노트 타입별 2겹(바탕판 + 본체) 색상 팔레트
 */
export const NOTE_PALETTES = {
  tap: {
    baseFill: '#ffc224',
    baseTop: '#ffe474',
    baseStroke: '#f5b016',
    outerColor: '#ff58ac',
    bodyTop: '#ff69b4',
    bodyMid: '#ff459d',
    bodyBot: '#e82480',
    bodyStroke: '#ffd956',
    bodyGloss: 'rgba(255, 255, 255, 0.24)',
    endCapColor: '#ffea75',
    pillarColor: [255, 92, 176],
  },
  critical: {
    baseFill: '#ffc224',
    baseTop: '#ffe878',
    baseStroke: '#f5b016',
    outerColor: '#ffad1a',
    bodyTop: '#ffb82e',
    bodyMid: '#ff9800',
    bodyBot: '#eb7a00',
    bodyStroke: '#ffea78',
    bodyGloss: 'rgba(255, 255, 255, 0.28)',
    endCapColor: '#fff08a',
    pillarColor: [255, 206, 86],
  },
  blue: {
    baseFill: '#ffc224',
    baseTop: '#ffe474',
    baseStroke: '#f5b016',
    outerColor: '#15aeff',
    bodyTop: '#33bfff',
    bodyMid: '#0e8eff',
    bodyBot: '#056ee8',
    bodyStroke: '#ffd956',
    bodyGloss: 'rgba(255, 255, 255, 0.26)',
    endCapColor: '#ffea75',
    pillarColor: [72, 214, 255],
  },
  flick: {
    baseFill: '#ffc224',
    baseTop: '#ffe474',
    baseStroke: '#f5b016',
    outerColor: '#9846ff',
    bodyTop: '#9c52ff',
    bodyMid: '#7d2cf5',
    bodyBot: '#5c1bd4',
    bodyStroke: '#ffd956',
    bodyGloss: 'rgba(255, 255, 255, 0.24)',
    endCapColor: '#ffea75',
    hasStripes: false,
    pillarColor: [192, 132, 252],
  },
  hold: {
    baseFill: '#ffc224',
    baseTop: '#ffe474',
    baseStroke: '#f5b016',
    outerColor: '#15aeff',
    bodyTop: '#33bfff',
    bodyMid: '#0e8eff',
    bodyBot: '#056ee8',
    bodyStroke: '#ffd956',
    bodyGloss: 'rgba(255, 255, 255, 0.26)',
    endCapColor: '#ffea75',
    ribbonBaseRgb: [68, 212, 243],
    ribbonHighRgb: [158, 255, 231],
    ribbonTop: 'rgba(68, 212, 243, 0.62)',
    ribbonBot: 'rgba(68, 212, 243, 0.88)',
    ribbonStroke: 'rgba(182, 248, 255, 0.92)',
    pillarColor: [72, 214, 255],
  },
  criticalHold: {
    // 001stl.htm & note_skin_mapping.hpp: 노란 크리티컬 시작 캡 + 시안 홀드 리본 + 블루 종점 캡
    baseFill: '#ffc224',
    baseTop: '#ffe878',
    baseStroke: '#f5b016',
    outerColor: '#ffad1a',
    bodyTop: '#ffb82e',
    bodyMid: '#ff9800',
    bodyBot: '#eb7a00',
    bodyStroke: '#ffea78',
    bodyGloss: 'rgba(255, 255, 255, 0.28)',
    endCapColor: '#fff08a',
    ribbonBaseRgb: [68, 212, 243],
    ribbonHighRgb: [158, 255, 231],
    ribbonTop: 'rgba(68, 212, 243, 0.62)',
    ribbonBot: 'rgba(68, 212, 243, 0.88)',
    ribbonStroke: 'rgba(182, 248, 255, 0.92)',
    endPalette: 'hold',
    pillarColor: [251, 191, 36],
  },
  scratchHold: {
    // note_skin_mapping.hpp: ScratchHoldStart는 분홍(RedTop) 시작 캡 + 보라 홀드 리본 + 보라 종점 캡
    baseFill: '#ffc224',
    baseTop: '#ffe474',
    baseStroke: '#f5b016',
    outerColor: '#ff58ac',
    bodyTop: '#ff69b4',
    bodyMid: '#ff459d',
    bodyBot: '#e82480',
    bodyStroke: '#ffd956',
    bodyGloss: 'rgba(255, 255, 255, 0.24)',
    endCapColor: '#ffea75',
    ribbonBaseRgb: [180, 68, 243],
    ribbonHighRgb: [238, 158, 255],
    ribbonTop: 'rgba(180, 68, 243, 0.56)',
    ribbonBot: 'rgba(180, 68, 243, 0.84)',
    ribbonStroke: 'rgba(238, 185, 255, 0.92)',
    endPalette: 'flick',
    pillarColor: [217, 70, 239],
  },
  scratchCriticalHold: {
    // note_skin_mapping.hpp: ScratchCriticalHoldStart는 노랑(YellowTop) 시작 캡 + 보라 홀드 리본 + 보라 종점 캡
    baseFill: '#ffc224',
    baseTop: '#ffe878',
    baseStroke: '#f5b016',
    outerColor: '#ffad1a',
    bodyTop: '#ffb82e',
    bodyMid: '#ff9800',
    bodyBot: '#eb7a00',
    bodyStroke: '#ffea78',
    bodyGloss: 'rgba(255, 255, 255, 0.28)',
    endCapColor: '#fff08a',
    ribbonBaseRgb: [180, 68, 243],
    ribbonHighRgb: [238, 158, 255],
    ribbonTop: 'rgba(180, 68, 243, 0.56)',
    ribbonBot: 'rgba(180, 68, 243, 0.84)',
    ribbonStroke: 'rgba(238, 185, 255, 0.92)',
    endPalette: 'flick',
    pillarColor: [251, 191, 36],
  },
  sound: {
    baseFill: '#0e7490',
    baseTop: '#cffafe',
    baseStroke: '#ffffff',
    bodyTop: '#ffffff',
    bodyMid: '#67e8f9',
    bodyBot: '#22d3ee',
    bodyStroke: '#ffffff',
    bodyGloss: 'rgba(255, 255, 255, 0.8)',
    pillarColor: [103, 232, 249],
  },
  soundPurple: {
    // 001stl.htm 9마디: 보라 홀드 내부 빗금 플릭 체크포인트
    baseFill: '#581c87',
    baseTop: '#d8b4fe',
    baseStroke: '#f5d0fe',
    bodyTop: '#e879f9',
    bodyMid: '#9333ea',
    bodyBot: '#581c87',
    bodyStroke: '#fae8ff',
    bodyGloss: 'rgba(255, 255, 255, 0.5)',
    hasStripes: true,
    pillarColor: [192, 132, 252],
  },
};

/**
 * 실제 Sirius 분할선(SplitLine) 색상 ID 매핑 (001stl.htm 18~20마디 실측 기반)
 * - 1050: 시안(18마디), 1060: 골드(19마디), 10170: 화이트/실버(20마디)
 */
export const SPLIT_LINE_COLOR_MAP = {
  1010: '#fb7185', // 레드/로즈
  1020: '#f472b6', // 핑크
  1030: '#fb923c', // 오렌지
  1040: '#4ade80', // 그린
  1050: '#38bdf8', // 시안 (001stl.htm 18마디)
  1060: '#fde047', // 골드 (001stl.htm 19마디)
  1070: '#c084fc', // 퍼플
  10170: '#f1f5f9', // 화이트/실버 (001stl.htm 20마디)
};

export const SPLIT_COLORS = [
  '#38bdf8',
  '#f472b6',
  '#fde047',
  '#c084fc',
  '#4ade80',
  '#f1f5f9',
];

export const RESOLUTION_DPR_MAP = {
  auto: null,
  low: 1.0,
  medium: 1.5,
  high: 2.0,
};

export function getResolutionMaxDpr(resolution = 'auto', { lightweight = false, autoDpr = null } = {}) {
  if (resolution === 'auto' || resolution == null) {
    if (Number.isFinite(autoDpr) && autoDpr > 0) return autoDpr;
    return lightweight ? 1.25 : 1.75;
  }
  const num = Number(resolution);
  if (Number.isFinite(num) && num > 0) return num;
  return RESOLUTION_DPR_MAP[resolution] ?? 1.5;
}
