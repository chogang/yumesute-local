/**
 * 플레이·결과 화면 런타임 지연 로드 엔트리포인트
 * - 초기 로비 부팅 번들에서 StageRenderer / PointerTracker / LiveController / ResultUI를 분리한다.
 */
import { NOTE_PALETTES } from './config.js';
import { PointerTracker } from './input.js';
import { StageRenderer } from './renderer.js';
import { actions, appState, setLiveRuntimeInstances, sound, stageCanvas } from './state.js';
import {
  getCurrentLiveSongTime,
  initLiveController,
  isPlayLoopRunning,
  processLiveInputImmediate,
  spawnPillar,
  startLiveSession,
} from './live-controller.js';
import {
  drawResultTimingChart,
  initResultUI,
  renderResultNoteTable,
  renderResultRatingBox,
} from './result-ui.js';

let initialized = false;
let currentPointerTracker = null;
let currentRenderer = null;

export function ensureInitialized() {
  if (initialized) {
    return {
      startLiveSession,
      drawResultTimingChart,
      renderResultNoteTable,
      renderResultRatingBox,
      getCurrentLiveSongTime,
      isPlayLoopRunning,
      processLiveInputImmediate,
      spawnPillar,
    };
  }
  initialized = true;
  currentPointerTracker = new PointerTracker();
  currentRenderer = new StageRenderer(stageCanvas);
  setLiveRuntimeInstances(currentPointerTracker, currentRenderer);

  initLiveController();
  initResultUI();

  actions.invalidateRendererRect = () => currentRenderer.invalidateRect();
  actions.isPlayLoopRunning = isPlayLoopRunning;
  actions.drawResultTimingChart = drawResultTimingChart;
  actions.renderResultNoteTable = renderResultNoteTable;
  actions.renderResultRatingBox = renderResultRatingBox;
  actions.handleLiveLaneKeyDown = (idx) => {
    const liveNow = appState.mode === 'live' ? getCurrentLiveSongTime() : appState.songTime;
    currentPointerTracker.down(`key-${idx}`, idx + 0.5, 0, 0, liveNow);
    spawnPillar(idx, idx + 1, NOTE_PALETTES.tap.pillarColor, 0.22);
    processLiveInputImmediate(`key-${idx}`);
    if (appState.mode === 'lab') sound.playHit('tap');
  };
  actions.handleLiveLaneKeyUp = (idx) => {
    const liveNow = appState.mode === 'live' ? getCurrentLiveSongTime() : appState.songTime;
    currentPointerTracker.up(`key-${idx}`, liveNow);
  };

  return {
    startLiveSession,
    drawResultTimingChart,
    renderResultNoteTable,
    renderResultRatingBox,
    getCurrentLiveSongTime,
    isPlayLoopRunning,
    processLiveInputImmediate,
    spawnPillar,
  };
}

ensureInitialized();

export {
  startLiveSession,
  drawResultTimingChart,
  renderResultNoteTable,
  renderResultRatingBox,
  getCurrentLiveSongTime,
  isPlayLoopRunning,
  processLiveInputImmediate,
  spawnPillar,
};
