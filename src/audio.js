/**
 * Web Audio API 기반 저지연 오디오 엔진
 * - 실제 유메스테 타격음 7종(perfect / good / critical / scratch / sound / hold / stage) 사전 디코딩 재생
 * - 음원(BGM) / 타격음(SFX) 개별 음량 조절
 * - 홀드 유지 중 실제 hold.mp3 루프 재생
 * - 내장 신스 BGM 및 실제 게임 음원(music.mp3 / musicpreview.mp3 / 업로드 오디오) 재생
 * - minSFXDistance(0.02s) 중복 재생 제한 (명세서 Section 4.1)
 */

import { SIRIUS_CONSTANTS } from './config.js';
import { fetchWithTimeout, LruCache } from './utils.js';
import { getAssetFromIdb, putAssetToIdb } from './storage-db.js';

const SFX_FILES = {
  perfect: './assets/sfx/perfect.mp3',
  good: './assets/sfx/good.mp3',
  critical: './assets/sfx/critical.mp3',
  scratch: './assets/sfx/scratch.mp3',
  sound: './assets/sfx/sound.mp3',
  hold: './assets/sfx/hold.mp3',
  stage: './assets/sfx/stage.mp3',
};

/**
 * 클립별 출력 음량 밸런스 보정
 * - critical.mp3가 기본 perfect.mp3 대비 과도하게 크게 출력되는 현상 보정
 */
const SFX_CLIP_GAINS = {
  perfect: 0.92,
  good: 0.88,
  critical: 0.44,
  scratch: 0.68,
  sound: 0.76,
  hold: 0.48,
  stage: 0.38,
};

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * BPM과 곡 스타일에 맞춰 비트 정확한 스테레오 BGM AudioBuffer를 빠르게 생성
 */
async function renderSynthBgmBuffer(bpm, durationSec, delaySeconds = 1.5, style = 'overture') {
  const sampleRate = 22050;
  const totalSec = Math.max(10, durationSec + 2.0);
  const length = Math.ceil(totalSec * sampleRate);
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineCtx) return null;

  const off = new OfflineCtx(2, length, sampleRate);
  const master = off.createGain();
  master.gain.value = 0.42;
  master.connect(off.destination);

  const beatSec = 60 / bpm;
  const totalBeats = Math.floor((totalSec - delaySeconds) / beatSec);

  const progressions =
    style === 'prism'
      ? [
          { root: 45, chord: [57, 60, 64, 67], arp: [69, 72, 76, 79, 76, 72, 74, 76] },
          { root: 41, chord: [53, 57, 60, 64], arp: [65, 69, 72, 76, 72, 69, 72, 74] },
          { root: 43, chord: [55, 59, 62, 67], arp: [67, 71, 74, 79, 74, 71, 74, 76] },
          { root: 40, chord: [52, 56, 59, 64], arp: [64, 68, 71, 76, 79, 76, 74, 71] },
        ]
      : [
          { root: 48, chord: [60, 64, 67, 71], arp: [72, 76, 79, 84, 79, 76, 74, 76] },
          { root: 43, chord: [55, 59, 62, 67], arp: [71, 74, 79, 83, 79, 74, 71, 74] },
          { root: 45, chord: [57, 60, 64, 67], arp: [72, 76, 79, 81, 79, 76, 72, 76] },
          { root: 41, chord: [53, 57, 60, 64], arp: [69, 72, 76, 79, 77, 76, 74, 72] },
        ];

  const noiseBuf = off.createBuffer(1, Math.floor(sampleRate * 0.2), sampleRate);
  const noiseData = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseData.length; i++) {
    noiseData[i] = Math.random() * 2 - 1;
  }

  for (let b = 0; b < totalBeats; b++) {
    const t = delaySeconds + b * beatSec;
    if (t >= totalSec - 0.5) break;

    const bar = Math.floor(b / 4);
    const beatInBar = b % 4;
    const prog = progressions[bar % progressions.length];
    const intensity = bar >= 2 ? 1.0 : 0.72;

    {
      const osc = off.createOscillator();
      const gain = off.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(145, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
      gain.gain.setValueAtTime(0.65 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + 0.17);
    }

    if (beatInBar === 1 || beatInBar === 3) {
      const src = off.createBufferSource();
      src.buffer = noiseBuf;
      const filter = off.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 1100;
      const gain = off.createGain();
      gain.gain.setValueAtTime(0.24 * intensity, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t);
      src.stop(t + 0.13);
    }

    for (let sub = 0; sub < 2; sub++) {
      const ht = t + sub * (beatSec * 0.5);
      const src = off.createBufferSource();
      src.buffer = noiseBuf;
      const filter = off.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = 5500;
      const gain = off.createGain();
      gain.gain.setValueAtTime((sub === 1 ? 0.11 : 0.05) * intensity, ht);
      gain.gain.exponentialRampToValueAtTime(0.001, ht + 0.04);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(ht);
      src.stop(ht + 0.045);
    }

    for (let sub = 0; sub < 2; sub++) {
      const bt = t + sub * (beatSec * 0.5);
      const osc = off.createOscillator();
      const filter = off.createBiquadFilter();
      const gain = off.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(midiToFreq(prog.root + (sub === 1 ? 12 : 0)), bt);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620, bt);
      gain.gain.setValueAtTime(0.18 * intensity, bt);
      gain.gain.exponentialRampToValueAtTime(0.001, bt + beatSec * 0.45);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      osc.start(bt);
      osc.stop(bt + beatSec * 0.48);
    }

    if (beatInBar === 0) {
      for (const note of prog.chord) {
        const osc = off.createOscillator();
        const gain = off.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(midiToFreq(note), t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.055, t + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, t + beatSec * 3.9);
        osc.connect(gain);
        gain.connect(master);
        osc.start(t);
        osc.stop(t + beatSec * 4.0);
      }
    }

    for (let sub = 0; sub < 2; sub++) {
      const at = t + sub * (beatSec * 0.5);
      const arpIdx = (beatInBar * 2 + sub) % prog.arp.length;
      const osc = off.createOscillator();
      const gain = off.createGain();
      osc.type = style === 'prism' ? 'square' : 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(prog.arp[arpIdx]), at);
      gain.gain.setValueAtTime(0.085 * intensity, at);
      gain.gain.exponentialRampToValueAtTime(0.001, at + beatSec * 0.44);
      osc.connect(gain);
      gain.connect(master);
      osc.start(at);
      osc.stop(at + beatSec * 0.46);
    }
  }

  return off.startRendering();
}

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.masterVolume = 1.0;
    this.sfxVolume = 0.85;
    this.bgmVolume = 0.75;
    this.sfxEnabled = {
      tap: true,
      critical: true,
      flick: true,
      hold: true,
      sound: true,
      stage: true,
    };
    this.lastSfxTime = new Map();

    // 실제 타격음 AudioBuffer 맵 & 클립별 고정 GainNode 풀
    this.sfxBuffers = new Map();
    this.sfxClipGains = new Map();
    this._scheduledSfxSources = new Set();
    this.sfxLoadPromise = null;
    this.sfxMasterGain = null;

    // 홀드 유지 루프 소스
    this.holdLoopSource = null;
    this.holdLoopGain = null;

    // BGM 재생 상태 (디코딩 PCM 메모리 상한 3곡 LRU)
    this.bgmBuffer = null;
    this.bgmSource = null;
    this.bgmGain = null;
    this.bgmCache = new LruCache(3, (buf) => buf === this.bgmBuffer);
    this.playbackRate = 1.0;
    this.isPlayingBgm = false;
    this.bgmStartCtxTime = 0;
    this.bgmStartOffset = 0;
    this._bgmStartSeq = 0;
    this.previewCache = new LruCache(2);
    this.previewAbortController = null;
    this.previewSource = null;
    this.previewGainNode = null;
    this._previewSeq = 0;
    this.previewAudio = null;
    this.previewLoopTimeout = null;
    this.autoOutputLatency = true;
  }

  ensureContext() {
    if (this.ctx && this.ctx.state === 'closed') {
      this.ctx = null;
      this.sfxMasterGain = null;
      this.sfxClipGains.clear();
      this._scheduledSfxSources.clear();
      this.sfxLoadPromise = null;
      this.bgmSource = null;
      this.bgmGain = null;
      this.holdLoopSource = null;
      this.holdLoopGain = null;
      this.previewSource = null;
      this.previewGainNode = null;
      this.isPlayingBgm = false;
    }
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx({ latencyHint: 'interactive' });
        this.sfxMasterGain = this.ctx.createGain();
        this.sfxMasterGain.gain.value = this.getEffectiveSfxVolume();
        this.sfxMasterGain.connect(this.ctx.destination);
        for (const key of Object.keys(SFX_FILES)) {
          const cg = this.ctx.createGain();
          cg.gain.value = SFX_CLIP_GAINS[key] ?? 0.85;
          cg.connect(this.sfxMasterGain);
          this.sfxClipGains.set(key, cg);
        }
      }
    }
    if (this.ctx && this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.sfxLoadPromise) {
      this.preloadRealSfx();
    }
    return this.ctx;
  }

  unlockOnGesture() {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
      try {
        const buf = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // ignore
      }
    }
    return ctx;
  }

  _clearScheduledSfx() {
    for (const src of this._scheduledSfxSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this._scheduledSfxSources.clear();
  }

  suspendContext() {
    this.setHoldLoopActive(false);
    this._clearScheduledSfx();
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  /**
   * 실제 유메스테 타격음 7종 비동기 사전 로드 & 디코딩
   */
  preloadRealSfx() {
    if (this.sfxLoadPromise) return this.sfxLoadPromise;
    const ctx = this.ctx;
    if (!ctx || typeof fetch === 'undefined') return Promise.resolve();

    this.sfxLoadPromise = Promise.all(
      Object.entries(SFX_FILES).map(async ([key, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(arr);
          this.sfxBuffers.set(key, buf);
        } catch {
          // 디코딩 실패 시 내장 폴백 신스 사용
        }
      })
    );
    return this.sfxLoadPromise;
  }

  getEffectiveBgmVolume() {
    return this.enabled ? this.masterVolume * this.bgmVolume : 0;
  }

  getEffectiveSfxVolume() {
    return this.enabled ? this.masterVolume * this.sfxVolume : 0;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    this._syncGainNodes();
  }

  setMasterVolume(vol01) {
    this.masterVolume = Math.max(0, Math.min(1, Number(vol01) || 0));
    this._syncGainNodes();
  }

  setBgmVolume(vol01) {
    this.bgmVolume = Math.max(0, Math.min(1, Number(vol01) || 0));
    this._syncGainNodes();
  }

  setSfxVolume(vol01) {
    this.sfxVolume = Math.max(0, Math.min(1, Number(vol01) || 0));
    this._syncGainNodes();
  }

  setSfxEnabledMap(map) {
    if (!map || typeof map !== 'object') return;
    this.sfxEnabled = {
      ...this.sfxEnabled,
      ...Object.fromEntries(
        Object.keys(this.sfxEnabled).map((k) => [k, map[k] !== false])
      ),
    };
    if (!this.sfxEnabled.hold) {
      this.setHoldLoopActive(false);
    }
  }

  _syncGainNodes() {
    const bgmEff = this.getEffectiveBgmVolume();
    const sfxEff = this.getEffectiveSfxVolume();
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setValueAtTime(bgmEff, this.ctx.currentTime);
    }
    if (this.sfxMasterGain && this.ctx) {
      this.sfxMasterGain.gain.setValueAtTime(sfxEff, this.ctx.currentTime);
    }
    if (this.previewGainNode && this.ctx) {
      this.previewGainNode.gain.setTargetAtTime(bgmEff * 0.85, this.ctx.currentTime, 0.02);
    }
    if (this.previewAudio) {
      this.previewAudio.volume = bgmEff * 0.85;
    }
  }

  stopPreview() {
    this._previewSeq += 1;
    if (this.previewAbortController) {
      try {
        this.previewAbortController.abort();
      } catch {
        // ignore
      }
      this.previewAbortController = null;
    }
    if (this.previewLoopTimeout) {
      clearTimeout(this.previewLoopTimeout);
      this.previewLoopTimeout = null;
    }
    if (this.previewSource) {
      const src = this.previewSource;
      this.previewSource = null;
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    if (this.previewAudio) {
      const prevAudio = this.previewAudio;
      this.previewAudio = null;
      try {
        prevAudio.pause();
        prevAudio.currentTime = 0;
        prevAudio.removeAttribute?.('src');
        prevAudio.load?.();
      } catch {
        // ignore
      }
    }
  }

  async startPreview(url, onEnd, loop = true) {
    this.stopPreview();
    if (!url) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;

    const seq = this._previewSeq;
    const FADE_OUT_SEC = 0.65;
    const FADE_IN_SEC = 0.28;
    const LOOP_GAP_MS = 450;
    const getBaseVol = () => Math.max(0.0001, this.getEffectiveBgmVolume() * 0.85);

    const ctx = this.ensureContext();
    if (ctx && ctx.state !== 'running') {
      if (typeof ctx.resume === 'function') {
        await Promise.race([
          ctx.resume().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 150)),
        ]);
      }
      if (seq !== this._previewSeq || ctx.state !== 'running') {
        return false;
      }
    }
    if (ctx && typeof fetch !== 'undefined') {
      try {
        let buf = this.previewCache.get(url);
        if (!buf) {
          const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
          this.previewAbortController = ac;
          const res = await fetchWithTimeout(url, ac ? { signal: ac.signal } : {}, 12000);
          if (seq !== this._previewSeq) return false;
          if (!res.ok) throw new Error(`Preview fetch failed (${res.status})`);
          const arr = await res.arrayBuffer();
          if (seq !== this._previewSeq) return false;
          buf = await ctx.decodeAudioData(arr);
          if (seq !== this._previewSeq) return false;
          this.previewCache.set(url, buf);
        }

        if (!this.previewGainNode) {
          this.previewGainNode = ctx.createGain();
          this.previewGainNode.connect(ctx.destination);
        }

        const launchBuffer = () => {
          if (seq !== this._previewSeq || !this.ctx || this.ctx.state !== 'running') return false;
          if (typeof document !== 'undefined' && document.hidden) {
            this.stopPreview();
            if (onEnd) onEnd();
            return false;
          }
          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          src.connect(this.previewGainNode);

          const t0 = this.ctx.currentTime;
          const dur = Math.max(0.1, buf.duration);
          const base = this.getEffectiveBgmVolume() * 0.85;
          const g = this.previewGainNode.gain;
          g.cancelScheduledValues(t0);
          if (base <= 0.0001) {
            g.setValueAtTime(0, t0);
          } else {
            g.setValueAtTime(base * 0.45, t0);
            g.linearRampToValueAtTime(base, t0 + Math.min(FADE_IN_SEC, dur * 0.35));
            if (dur > 1.2) {
              g.setValueAtTime(base, t0 + dur - FADE_OUT_SEC);
              g.linearRampToValueAtTime(0.0001, t0 + dur);
            }
          }

          src.onended = () => {
            if (this.previewSource !== src || seq !== this._previewSeq) return;
            this.previewSource = null;
            if (typeof document !== 'undefined' && document.hidden) {
              this.stopPreview();
              if (onEnd) onEnd();
              return;
            }
            if (loop) {
              this.previewLoopTimeout = setTimeout(() => {
                if (seq === this._previewSeq) launchBuffer();
              }, LOOP_GAP_MS);
            } else {
              this.stopPreview();
              if (onEnd) onEnd();
            }
          };

          this.previewSource = src;
          src.start(t0);
          return true;
        };

        return launchBuffer();
      } catch (err) {
        if (err?.name === 'AbortError' || seq !== this._previewSeq) return false;
        // CORS/디코딩 실패 시 HTMLAudioElement 폴백으로 진행
      }
    }

    if (typeof Audio === 'undefined' || seq !== this._previewSeq) return false;
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.loop = false;
    audio.volume = Math.max(0, Math.min(1, getBaseVol()));

    audio.addEventListener('ended', () => {
      if (this.previewAudio !== audio || seq !== this._previewSeq) return;
      if (typeof document !== 'undefined' && document.hidden) {
        this.stopPreview();
        if (onEnd) onEnd();
        return;
      }
      if (loop) {
        this.previewLoopTimeout = setTimeout(() => {
          if (this.previewAudio !== audio || seq !== this._previewSeq) return;
          try {
            audio.currentTime = 0;
            audio.volume = Math.max(0, Math.min(1, this.getEffectiveBgmVolume() * 0.85));
            audio.play().catch(() => {});
          } catch {
            // ignore
          }
        }, LOOP_GAP_MS);
      } else {
        this.stopPreview();
        if (onEnd) onEnd();
      }
    });
    audio.addEventListener('error', () => {
      if (this.previewAudio === audio) {
        this.stopPreview();
        if (onEnd) onEnd();
      }
    });
    this.previewAudio = audio;

    try {
      await audio.play();
      return true;
    } catch {
      this.stopPreview();
      return false;
    }
  }

  async prepareSynthSong(cacheKey, bpm, durationSec, delaySeconds, style) {
    this.ensureContext();
    if (this.bgmCache.has(cacheKey)) {
      await this.preloadRealSfx();
      this.bgmBuffer = this.bgmCache.get(cacheKey);
      return this.bgmBuffer;
    }
    const [, buf] = await Promise.all([
      this.preloadRealSfx(),
      renderSynthBgmBuffer(bpm, durationSec, delaySeconds, style),
    ]);
    if (buf) {
      this.bgmCache.set(cacheKey, buf);
      this.bgmBuffer = buf;
    }
    return buf;
  }

  async loadAudioFromUrl(url, { timeoutMs = 25000, signal = null } = {}) {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (this.bgmCache.has(url)) {
      await this.preloadRealSfx();
      this.bgmBuffer = this.bgmCache.get(url);
      return this.bgmBuffer;
    }
    const idbKey = `audio:${url}`;
    const loadOrFetchAndDecode = async () => {
      try {
        const cached = await getAssetFromIdb(idbKey);
        if (cached?.data instanceof ArrayBuffer && cached.data.byteLength > 0) {
          return await ctx.decodeAudioData(cached.data.slice(0));
        }
      } catch {
        // fallback to network
      }
      let res;
      try {
        res = await fetchWithTimeout(url, signal ? { signal } : {}, timeoutMs);
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err?.name === 'AbortError' || String(err?.message || '').includes('timeout')) {
          throw new Error(`음원 로드 시간 초과 (${Math.round(timeoutMs / 1000)}s): ${url}`);
        }
        throw err;
      }
      if (!res.ok) {
        throw new Error(`음원 로드 실패 (${res.status}): ${url}`);
      }
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr.slice(0));
      putAssetToIdb(
        { key: idbKey, kind: 'audio', data: arr, byteLength: arr.byteLength },
        [idbKey]
      ).catch(() => {});
      return decoded;
    };
    const [, decoded] = await Promise.all([this.preloadRealSfx(), loadOrFetchAndDecode()]);
    this.bgmCache.set(url, decoded);
    this.bgmBuffer = decoded;
    return decoded;
  }

  async loadCustomAudioFile(arrayBuffer) {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    this.bgmBuffer = decoded;
    return decoded;
  }

  clearBgmBuffer() {
    this.stopBgm();
    this.bgmBuffer = null;
  }

  startBgm(offsetChartSec = 0, playbackRate = 1.0) {
    this.stopBgm();
    const ctx = this.ensureContext();
    if (!ctx || !this.bgmBuffer) return false;

    const rate = Math.max(0.5, Math.min(2.0, Number(playbackRate) || 1.0));
    this.playbackRate = rate;
    const seq = ++this._bgmStartSeq;

    const launchSource = (effectiveOffsetSec) => {
      if (!this.ctx || !this.bgmBuffer || this._bgmStartSeq !== seq) return false;
      const rawOffset = Math.max(0, effectiveOffsetSec * rate);
      if (rawOffset >= this.bgmBuffer.duration) return false;

      const src = this.ctx.createBufferSource();
      src.buffer = this.bgmBuffer;
      src.playbackRate.value = rate;

      const gain = this.ctx.createGain();
      gain.gain.value = this.getEffectiveBgmVolume();

      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.onended = () => {
        if (this.bgmSource === src) {
          this.bgmSource = null;
          this.isPlayingBgm = false;
        }
      };

      src.start(0, rawOffset);
      this.bgmSource = src;
      this.bgmGain = gain;
      this.bgmStartCtxTime = this.ctx.currentTime;
      this.bgmStartOffset = effectiveOffsetSec;
      this.isPlayingBgm = true;
      return true;
    };

    if (ctx.state === 'running') {
      return launchSource(offsetChartSec);
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    ctx
      .resume()
      .then(() => {
        if (this._bgmStartSeq !== seq || !this.ctx || this.ctx.state !== 'running' || !this.bgmBuffer) {
          return;
        }
        const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const waitedSec = Math.max(0, (t1 - t0) / 1000);
        launchSource(offsetChartSec + waitedSec);
      })
      .catch(() => {});
    return true;
  }

  setAutoOutputLatency(enabled) {
    this.autoOutputLatency = enabled !== false;
  }

  getRawOutputLatencySec() {
    if (!this.ctx) return 0;
    const lat = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    return Number.isFinite(lat) && lat > 0 ? Math.min(0.35, Math.max(0, lat)) : 0;
  }

  getOutputLatencySec() {
    if (!this.autoOutputLatency) return 0;
    return this.getRawOutputLatencySec();
  }

  getBgmChartTime() {
    if (!this.isPlayingBgm || !this.ctx || this.ctx.state !== 'running') return null;
    return this.bgmStartOffset + Math.max(0, this.ctx.currentTime - this.getOutputLatencySec() - this.bgmStartCtxTime);
  }

  stopBgm() {
    this._bgmStartSeq += 1;
    this.setHoldLoopActive(false);
    this._clearScheduledSfx();
    if (this.bgmSource) {
      try {
        this.bgmSource.stop();
        this.bgmSource.disconnect();
      } catch {
        // ignore
      }
      this.bgmSource = null;
    }
    this.isPlayingBgm = false;
  }

  /**
   * 홀드 유지 중 실제 hold.mp3 루프 재생/정지
   */
  setHoldLoopActive(active) {
    const shouldPlay =
      Boolean(active) &&
      this.getEffectiveSfxVolume() > 0.001 &&
      this.sfxEnabled.hold !== false;
    if (!shouldPlay) {
      if (this.holdLoopSource) {
        try {
          this.holdLoopSource.stop();
          this.holdLoopSource.disconnect();
        } catch {
          // ignore
        }
        this.holdLoopSource = null;
      }
      return;
    }

    if (this.holdLoopSource) return;
    const ctx = this.ensureContext();
    const buf = this.sfxBuffers.get('hold');
    if (!ctx || !buf || !this.sfxMasterGain) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const g = ctx.createGain();
    g.gain.value = SFX_CLIP_GAINS.hold;
    src.connect(g);
    g.connect(this.sfxMasterGain);
    src.start(0);
    this.holdLoopSource = src;
    this.holdLoopGain = g;
  }

  /**
   * 실제 유메스테 타격음 재생 (minSFXDistance = 0.02s 간격 제한 및 클립별 음량 밸런싱 적용)
   * type: 'tap' | 'perfect' | 'good' | 'critical' | 'flick' | 'scratch' | 'sound' | 'stage'
   */
  playHit(type = 'tap', opts = null) {
    if (this.getEffectiveSfxVolume() <= 0.001) return;

    const whenCtxTime = typeof opts === 'number' ? opts : opts?.whenCtxTime;
    const force = typeof opts === 'object' && opts !== null ? Boolean(opts.force) : false;

    const mapKey =
      type === 'tap' || type === 'perfect'
        ? 'perfect'
        : type === 'flick' || type === 'scratch'
        ? 'scratch'
        : type === 'good' || type === 'bad'
        ? 'good'
        : type === 'critical'
        ? 'critical'
        : type === 'sound'
        ? 'sound'
        : type === 'hold'
        ? 'hold'
        : type === 'stage'
        ? 'stage'
        : 'perfect';

    const toggleKey =
      mapKey === 'perfect' || mapKey === 'good'
        ? 'tap'
        : mapKey === 'scratch'
        ? 'flick'
        : mapKey;
    if (!force && this.sfxEnabled[toggleKey] === false) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const startAt = Number.isFinite(whenCtxTime) ? Math.max(now, whenCtxTime) : now;
    const prev = this.lastSfxTime.get(mapKey) ?? -1;
    if (!force && startAt - prev < SIRIUS_CONSTANTS.minSFXDistance) return;
    this.lastSfxTime.set(mapKey, startAt);

    const realBuf = this.sfxBuffers.get(mapKey) || this.sfxBuffers.get('perfect');
    const clipGain = this.sfxClipGains.get(mapKey) || this.sfxMasterGain;
    if (realBuf && clipGain) {
      const src = ctx.createBufferSource();
      src.buffer = realBuf;
      src.connect(clipGain);
      if (startAt > now + 0.001) {
        this._scheduledSfxSources.add(src);
        src.onended = () => {
          this._scheduledSfxSources.delete(src);
        };
      }
      src.start(startAt);
      if (mapKey === 'hold') {
        src.stop(startAt + 0.35);
      }
      return;
    }

    // 실제 mp3 디코딩 직전 폴백 신스
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const vol = this.getEffectiveSfxVolume();
    osc.type = mapKey === 'critical' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(mapKey === 'critical' ? 1200 : mapKey === 'scratch' ? 880 : 940, startAt);
    osc.frequency.exponentialRampToValueAtTime(mapKey === 'scratch' ? 1680 : 380, startAt + 0.07);
    gain.gain.setValueAtTime(0.16 * vol, startAt);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.085);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + 0.09);
  }
}
