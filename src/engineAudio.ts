/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface EngineAudioUpdate {
  speedMps: number;
  topSpeedMps: number;
  pitchScale?: number;
  throttle: boolean;
  brake: boolean;
  nitroActive: boolean;
  isOffRoad: boolean;
  inTunnel?: boolean;
  isAirborne?: boolean;
  isCountdown: boolean;
  isRacing: boolean;
  isPaused: boolean;
  finished: boolean;
}

export interface EngineTelemetry {
  rpm: number;
  gear: number;
}

export interface EngineAudioController {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  setPaused: (paused: boolean) => void;
  update: (params: EngineAudioUpdate, dt: number) => EngineTelemetry;
  destroy: () => void;
}

const GEAR_SPEED_RANGES: Array<{ min: number; max: number }> = [
  { min: 0, max: 14 },   // Gear 1
  { min: 10, max: 25 },  // Gear 2
  { min: 20, max: 36 },  // Gear 3
  { min: 30, max: 47 },  // Gear 4
  { min: 41, max: 58 },  // Gear 5
  { min: 52, max: 74 },  // Gear 6
];

const IDLE_RPM = 1150;
const REDLINE_RPM = 8200;

function makeSoftClipCurve(amount = 28): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] =
      ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let lastOut = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Slight pink-ish smoothing for richer exhaust/wind texture
    data[i] = (lastOut + 0.08 * white) / 1.08;
    lastOut = data[i];
  }
  return buffer;
}

export function createEngineAudio(): EngineAudioController {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let engineFilter: BiquadFilterNode | null = null;
  let engineGain: GainNode | null = null;
  let oscPrimary: OscillatorNode | null = null;
  let oscSub: OscillatorNode | null = null;
  let oscHarmonic: OscillatorNode | null = null;

  let noiseSource: AudioBufferSourceNode | null = null;
  let turboFilter: BiquadFilterNode | null = null;
  let turboGain: GainNode | null = null;
  let rumbleFilter: BiquadFilterNode | null = null;
  let rumbleGain: GainNode | null = null;

  let initialized = false;
  let destroyed = false;
  let muted = false;
  let paused = false;

  let currentGear = 1;
  let smoothedRpm = IDLE_RPM;
  let launchRev = 0;

  const ensureGraph = () => {
    if (initialized || destroyed || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();

      masterGain = ctx.createGain();
      masterGain.gain.value = muted || paused ? 0 : 0.28;
      masterGain.connect(ctx.destination);

      // Warm exhaust saturation + dynamic resonant lowpass
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeSoftClipCurve(24);
      shaper.oversample = '2x';

      engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 260;
      engineFilter.Q.value = 2.6;

      engineGain = ctx.createGain();
      engineGain.gain.value = 0.22;

      shaper.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(masterGain);

      // 3-oscillator GT engine bank
      oscPrimary = ctx.createOscillator();
      oscPrimary.type = 'sawtooth';
      oscPrimary.frequency.value = 48;

      const subGain = ctx.createGain();
      subGain.gain.value = 0.65;
      oscSub = ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.value = 24;

      const harmonicGain = ctx.createGain();
      harmonicGain.gain.value = 0.36;
      oscHarmonic = ctx.createOscillator();
      oscHarmonic.type = 'sawtooth';
      oscHarmonic.frequency.value = 96;
      oscHarmonic.detune.value = 4;

      oscPrimary.connect(shaper);
      oscSub.connect(subGain);
      subGain.connect(shaper);
      oscHarmonic.connect(harmonicGain);
      harmonicGain.connect(shaper);

      oscPrimary.start();
      oscSub.start();
      oscHarmonic.start();

      // Looped noise source for Nitro turbine & off-road rumble
      const noiseBuf = createNoiseBuffer(ctx);
      noiseSource = ctx.createBufferSource();
      noiseSource.buffer = noiseBuf;
      noiseSource.loop = true;

      turboFilter = ctx.createBiquadFilter();
      turboFilter.type = 'bandpass';
      turboFilter.frequency.value = 900;
      turboFilter.Q.value = 1.8;

      turboGain = ctx.createGain();
      turboGain.gain.value = 0;

      noiseSource.connect(turboFilter);
      turboFilter.connect(turboGain);
      turboGain.connect(masterGain);

      rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.value = 130;
      rumbleFilter.Q.value = 1.2;

      rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0;

      noiseSource.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(masterGain);

      noiseSource.start();
      initialized = true;
    } catch (err) {
      console.warn('Web Audio engine synthesizer unavailable:', err);
    }
  };

  const syncMasterLevel = () => {
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    const target = muted || paused ? 0 : 0.28;
    masterGain.gain.setTargetAtTime(target, now, 0.05);
  };

  const unlock = () => {
    if (destroyed) return;
    ensureGraph();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    syncMasterLevel();
  };

  const setMuted = (nextMuted: boolean) => {
    muted = nextMuted;
    syncMasterLevel();
  };

  const setPaused = (nextPaused: boolean) => {
    paused = nextPaused;
    syncMasterLevel();
  };

  const update = (params: EngineAudioUpdate, dt: number): EngineTelemetry => {
    const absSpeed = Math.max(0, Math.abs(params.speedMps));

    // 1. Sequential 6-speed gearbox with hysteresis
    const gearRange = GEAR_SPEED_RANGES[currentGear - 1];
    if (currentGear < GEAR_SPEED_RANGES.length && absSpeed > gearRange.max) {
      currentGear++;
    } else if (currentGear > 1 && absSpeed < gearRange.min) {
      currentGear--;
    }

    const activeRange = GEAR_SPEED_RANGES[currentGear - 1];
    const span = Math.max(1, activeRange.max - activeRange.min);
    const gearFrac = Math.max(
      0,
      Math.min(1.08, (absSpeed - activeRange.min) / span)
    );

    // 2. Compute target RPM from speed, gear ratio, throttle load, and countdown launch revs
    let targetRpm = IDLE_RPM;
    if (params.isCountdown) {
      const targetRev = params.throttle ? 1 : 0;
      launchRev += (targetRev - launchRev) * Math.min(1, dt * (params.throttle ? 4.5 : 3.2));
      targetRpm = IDLE_RPM + launchRev * 5300;
    } else if (params.isRacing && !params.finished) {
      const baseGearRpm =
        currentGear === 1
          ? IDLE_RPM + gearFrac * (REDLINE_RPM - IDLE_RPM)
          : 4400 + gearFrac * (REDLINE_RPM - 4400);
      const loadBoost = params.throttle
        ? params.isAirborne
          ? 760
          : 360
        : params.brake
          ? -450
          : -220;
      const nitroBoost = params.nitroActive ? 450 : 0;
      const speedBlend = Math.min(
        1,
        absSpeed / Math.max(1, params.topSpeedMps)
      );
      targetRpm = Math.max(
        IDLE_RPM,
        Math.min(REDLINE_RPM, baseGearRpm + loadBoost + nitroBoost + speedBlend * 220)
      );
    } else if (params.finished) {
      targetRpm = IDLE_RPM + Math.min(1, absSpeed / 40) * 2600;
    }

    const rpmLerpRate = targetRpm > smoothedRpm ? 9.5 : 6.2;
    smoothedRpm += (targetRpm - smoothedRpm) * Math.min(1, dt * rpmLerpRate);

    // 3. Drive Web Audio oscillators & filters if unlocked and active
    if (
      initialized &&
      ctx &&
      ctx.state === 'running' &&
      oscPrimary &&
      oscSub &&
      oscHarmonic &&
      engineFilter &&
      engineGain &&
      turboFilter &&
      turboGain &&
      rumbleGain
    ) {
      const now = ctx.currentTime;
      const rpmNorm = Math.max(
        0,
        Math.min(1, (smoothedRpm - IDLE_RPM) / (REDLINE_RPM - IDLE_RPM))
      );
      const speedNorm = Math.min(1, absSpeed / Math.max(1, params.topSpeedMps));

      // Fundamental engine firing frequency (~46 Hz idle -> ~335 Hz redline) scaled by car's engine note
      const pitchScale = Math.max(0.7, Math.min(1.3, params.pitchScale ?? 1.0));
      const fundamentalHz = (46 + rpmNorm * 265 + speedNorm * 24) * pitchScale;

      oscPrimary.frequency.setTargetAtTime(fundamentalHz, now, 0.03);
      oscSub.frequency.setTargetAtTime(fundamentalHz * 0.5, now, 0.03);
      oscHarmonic.frequency.setTargetAtTime(fundamentalHz * 2.0, now, 0.03);

      // Open exhaust filter dynamically with RPM, throttle load, and tunnel resonance
      const throttleOpen =
        params.throttle ||
        params.nitroActive ||
        (params.isCountdown && launchRev > 0.2)
          ? 1
          : 0;
      const tunnelRes = params.inTunnel ? 1 : 0;
      const cutoffHz =
        (240 + rpmNorm * 1650 + speedNorm * 450 + throttleOpen * 520 + tunnelRes * 340) *
        (0.85 + 0.15 * pitchScale);
      engineFilter.frequency.setTargetAtTime(cutoffHz, now, 0.04);
      engineFilter.Q.setTargetAtTime(tunnelRes ? 5.2 : 2.6, now, 0.06);

      const activeVolume =
        !params.isRacing && !params.isCountdown
          ? 0.08
          : (0.19 + rpmNorm * 0.14 + throttleOpen * 0.07) *
            (tunnelRes ? 1.32 : 1.0);
      engineGain.gain.setTargetAtTime(activeVolume, now, 0.04);

      // Nitro turbine + high-speed aero rush
      const turboTarget = params.nitroActive
        ? 0.24
        : params.isRacing
          ? speedNorm * (tunnelRes ? 0.085 : 0.055)
          : 0;
      turboFilter.frequency.setTargetAtTime(
        650 + speedNorm * 1600 + (params.nitroActive ? 650 : 0),
        now,
        0.05
      );
      turboGain.gain.setTargetAtTime(turboTarget, now, 0.05);

      // Off-road gravel / shoulder rumble
      const rumbleTarget =
        params.isRacing && params.isOffRoad && absSpeed > 3
          ? Math.min(0.32, 0.08 + speedNorm * 0.24)
          : 0;
      rumbleGain.gain.setTargetAtTime(rumbleTarget, now, 0.04);
    }

    return {
      rpm: Math.round(smoothedRpm),
      gear: currentGear,
    };
  };

  const destroy = () => {
    destroyed = true;
    try {
      oscPrimary?.stop();
      oscSub?.stop();
      oscHarmonic?.stop();
      noiseSource?.stop();
      oscPrimary?.disconnect();
      oscSub?.disconnect();
      oscHarmonic?.disconnect();
      noiseSource?.disconnect();
      masterGain?.disconnect();
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    } catch {}
    ctx = null;
    initialized = false;
  };

  return {
    unlock,
    setMuted,
    setPaused,
    update,
    destroy,
  };
}
