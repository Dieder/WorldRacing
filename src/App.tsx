/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Flag,
  Trophy,
  Zap,
  Camera,
  Pause,
  Play,
  RotateCcw,
  Layers,
  Navigation2,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  Loader2,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Sun,
  CloudRain,
  CloudLightning,
  CloudFog,
  Eye,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import {
  PARIS_CIRCUITS,
  PARIS_CARS,
  CarSpec,
  CarUpgrades,
  resolveCarStats,
  computeCarBalanceScore,
  LoadedParisCircuit,
  loadParisCircuitData,
} from './parisCircuits';
import {
  CameraViewMode,
  TimeOfDayMode,
  WeatherCondition,
  ParisRaceController,
  RaceHudSnapshot,
  createParisRaceSession,
} from './raceEngine';
import { CorridorValidationReport } from './corridorValidator';
import { OsmSceneryStats } from './osmScenery';
import { formatRaceTime } from './utils';
import { CarModelPreview } from './CarModelPreview';
import { FinishCelebration } from './FinishCelebration';
import { AtmosphereOverlay } from './AtmosphereOverlay';
import { CockpitOverlay } from './CockpitOverlay';
import { HolographicTurnSign } from './HolographicTurnSign';
import { LapTimesBoard } from './LapTimesBoard';
import { motion } from 'motion/react';

type GamePhase = 'lobby' | 'countdown' | 'racing' | 'paused' | 'finished';

const CAMERA_VIEW_LABELS: Record<CameraViewMode, string> = {
  chase: 'Chase',
  front: 'Front',
  cockpit: '1st Person',
  rear: 'Rear',
};

const CAMERA_ORDER: CameraViewMode[] = ['cockpit', 'front', 'chase', 'rear'];

const WEATHER_LABELS: Record<WeatherCondition, string> = {
  clear: 'Clear',
  rain: 'Rain',
  fog: 'Mist',
  storm: 'Storm',
};

const WEATHER_ORDER: WeatherCondition[] = ['clear', 'rain', 'fog', 'storm'];

function ordinalSuffix(pos: number): string {
  if (pos === 1) return '1st';
  if (pos === 2) return '2nd';
  if (pos === 3) return '3rd';
  return `${pos}th`;
}

const TIME_OF_DAY_LABELS: Record<TimeOfDayMode, string> = {
  night: 'Night',
  evening: 'Dusk',
  day: 'Day',
  auto: 'Auto',
};

const TIME_OF_DAY_ORDER: TimeOfDayMode[] = ['night', 'evening', 'day', 'auto'];

export default function App() {
  const [mapReady, setMapReady] = useState<boolean>(true);
  const [sceneryStats, setSceneryStats] = useState<OsmSceneryStats | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedCircuitId, setSelectedCircuitId] = useState<string>(
    'eiffel-trocadero-gp'
  );
  const [selectedCarId, setSelectedCarId] = useState<string>(PARIS_CARS[0].id);
  const [upgrades, setUpgrades] = useState<CarUpgrades>(() => {
    try {
      const saved =
        typeof window !== 'undefined'
          ? localStorage.getItem('paris_gp_upgrades')
          : null;
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          engine: Math.max(0, Math.min(1, Number(parsed.engine) || 0)),
          tires: Math.max(0, Math.min(1, Number(parsed.tires) || 0)),
          handling: Math.max(0, Math.min(1, Number(parsed.handling) || 0)),
        };
      }
    } catch {}
    return { engine: 0, tires: 0, handling: 0 };
  });
  const [selectedLaps, setSelectedLaps] = useState<number>(2);
  const [cameraView, setCameraView] = useState<CameraViewMode>('chase');
  const [weather, setWeather] = useState<WeatherCondition>('clear');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDayMode>('day');

  const [circuitData, setCircuitData] = useState<LoadedParisCircuit | null>(
    null
  );
  const [loadingCircuit, setLoadingCircuit] = useState<boolean>(true);
  const [circuitRetryCount, setCircuitRetryCount] = useState<number>(0);
  const [sessionReady, setSessionReady] = useState<boolean>(false);
  const [soundMuted, setSoundMuted] = useState<boolean>(false);
  const [phase, setPhase] = useState<GamePhase>('lobby');
  const [countdownNum, setCountdownNum] = useState<number>(3);
  const [hud, setHud] = useState<RaceHudSnapshot | null>(null);
  const [finalResults, setFinalResults] = useState<RaceHudSnapshot | null>(
    null
  );
  const [raceRunId, setRaceRunId] = useState<number>(0);
  const [corridorReport, setCorridorReport] =
    useState<CorridorValidationReport | null>(null);
  const [showCorridorGizmos, setShowCorridorGizmos] = useState<boolean>(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const raceControllerRef = useRef<ParisRaceController | null>(null);
  const phaseRef = useRef<GamePhase>(phase);
  phaseRef.current = phase;

  const selectedCar: CarSpec =
    PARIS_CARS.find((c) => c.id === selectedCarId) || PARIS_CARS[0];
  const effectiveCarStats = resolveCarStats(selectedCar.stats, upgrades);
  const carBalanceScore = computeCarBalanceScore(effectiveCarStats);
  const carBalanceLabel =
    carBalanceScore <= -0.22
      ? 'Understeer Bias'
      : carBalanceScore >= 0.28
        ? 'Oversteer Bias'
        : 'Neutral Balance';
  const selectedCircuitConfig =
    PARIS_CIRCUITS.find((c) => c.id === selectedCircuitId) ||
    PARIS_CIRCUITS[0];

  useEffect(() => {
    try {
      localStorage.setItem('paris_gp_upgrades', JSON.stringify(upgrades));
    } catch {}
  }, [upgrades]);

  // Load selected Paris street route
  useEffect(() => {
    let cancelled = false;
    let detailedError: string | null = null;
    setLoadingCircuit(true);
    setLoadError(null);

    loadParisCircuitData(
      selectedCircuitId,
      undefined,
      (msg) => {
        detailedError = msg;
      }
    ).then((loaded) => {
      if (cancelled) return;
      setLoadingCircuit(false);
      if (!loaded) {
        setLoadError(
          detailedError ||
            'Could not build the Paris spline circuit. Please try reloading the track.'
        );
        return;
      }
      setCircuitData(loaded);
      setCorridorReport(null);
      setShowCorridorGizmos(false);
    });

    return () => {
      cancelled = true;
    };
  }, [selectedCircuitId, circuitRetryCount]);

  // Mount Three.js + OpenStreetMap 3D Paris scenery 6-car race session
  useEffect(() => {
    if (!mapContainerRef.current || !circuitData) {
      setSessionReady(false);
      return;
    }

    let cancelled = false;
    setSessionReady(false);
    setMapReady(true);
    setSceneryStats(null);
    if (raceControllerRef.current) {
      raceControllerRef.current.destroy();
      raceControllerRef.current = null;
    }

    createParisRaceSession({
      container: mapContainerRef.current,
      circuit: circuitData,
      playerCar: selectedCar,
      playerUpgrades: upgrades,
      totalLaps: selectedLaps,
      initialCameraView: cameraView,
      initialWeather: weather,
      initialTimeOfDay: timeOfDay,
      onHudUpdate: (snapshot) => {
        if (!cancelled) setHud(snapshot);
      },
      onRaceFinish: (snapshot) => {
        if (!cancelled) {
          setFinalResults(snapshot);
          setPhase('finished');
        }
      },
      onSceneryLoaded: (stats) => {
        if (!cancelled) setSceneryStats(stats);
      },
    }).then((controller) => {
      if (cancelled) {
        controller?.destroy();
        return;
      }
      raceControllerRef.current = controller;
      setSessionReady(Boolean(controller));
      if (controller) {
        setCorridorReport(controller.validateCorridor());
      }
    });

    return () => {
      cancelled = true;
      setSessionReady(false);
      if (raceControllerRef.current) {
        raceControllerRef.current.destroy();
        raceControllerRef.current = null;
      }
    };
  }, [circuitData, selectedCarId, selectedLaps, upgrades, raceRunId]);

  // Sync camera, lighting, and weather live without rebuilding session
  const handleSelectCameraView = useCallback((view: CameraViewMode) => {
    setCameraView(view);
    raceControllerRef.current?.setCameraView(view);
  }, []);

  const cycleCameraView = useCallback(() => {
    setCameraView((prev) => {
      const next = CAMERA_ORDER[(CAMERA_ORDER.indexOf(prev) + 1) % CAMERA_ORDER.length];
      raceControllerRef.current?.setCameraView(next);
      return next;
    });
  }, []);

  const handleSelectWeather = useCallback((nextWeather: WeatherCondition) => {
    setWeather(nextWeather);
    raceControllerRef.current?.setWeather(nextWeather);
  }, []);

  const cycleWeather = useCallback(() => {
    setWeather((prev) => {
      const next = WEATHER_ORDER[(WEATHER_ORDER.indexOf(prev) + 1) % WEATHER_ORDER.length];
      raceControllerRef.current?.setWeather(next);
      return next;
    });
  }, []);

  const handleSelectTimeOfDay = useCallback((nextMode: TimeOfDayMode) => {
    setTimeOfDay(nextMode);
    raceControllerRef.current?.setTimeOfDay(nextMode);
  }, []);

  const cycleTimeOfDay = useCallback(() => {
    setTimeOfDay((prev) => {
      const next =
        TIME_OF_DAY_ORDER[(TIME_OF_DAY_ORDER.indexOf(prev) + 1) % TIME_OF_DAY_ORDER.length];
      raceControllerRef.current?.setTimeOfDay(next);
      return next;
    });
  }, []);

  useEffect(() => {
    raceControllerRef.current?.setWeather(weather);
  }, [weather, sessionReady]);

  useEffect(() => {
    raceControllerRef.current?.setTimeOfDay(timeOfDay);
  }, [timeOfDay, sessionReady]);

  // Countdown sequence -> GO!
  useEffect(() => {
    if (phase !== 'countdown') return;
    raceControllerRef.current?.startCountdownState();
    setCountdownNum(3);

    const t1 = window.setTimeout(() => setCountdownNum(2), 950);
    const t2 = window.setTimeout(() => setCountdownNum(1), 1900);
    const t3 = window.setTimeout(() => {
      setCountdownNum(0);
      setPhase('racing');
      raceControllerRef.current?.startRace();
    }, 2850);

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [phase]);

  // Sync mute state with active race session audio
  useEffect(() => {
    raceControllerRef.current?.setMuted(soundMuted);
  }, [soundMuted, sessionReady]);

  const handleToggleSound = useCallback(() => {
    raceControllerRef.current?.unlockAudio();
    setSoundMuted((prev) => !prev);
  }, []);

  const handleStartRace = useCallback(() => {
    if (!circuitData || !raceControllerRef.current) return;
    if (showCorridorGizmos) {
      raceControllerRef.current.setShowValidationGizmos(false);
      setShowCorridorGizmos(false);
    }
    raceControllerRef.current.unlockAudio();
    raceControllerRef.current.setMuted(soundMuted);
    setFinalResults(null);
    setPhase('countdown');
  }, [circuitData, soundMuted, showCorridorGizmos]);

  const handleValidateCorridor = useCallback(() => {
    const ctrl = raceControllerRef.current;
    if (!ctrl) return;
    const nextShow = !showCorridorGizmos;
    const report = ctrl.setShowValidationGizmos(nextShow);
    setCorridorReport(report);
    setShowCorridorGizmos(nextShow);
  }, [showCorridorGizmos]);

  const handleRestartRace = useCallback(() => {
    raceControllerRef.current?.unlockAudio();
    setFinalResults(null);
    setRaceRunId((n) => n + 1);
    setPhase('countdown');
  }, []);

  const handleBackToLobby = useCallback(() => {
    setFinalResults(null);
    setPhase('lobby');
    setRaceRunId((n) => n + 1);
  }, []);

  const handleTogglePause = useCallback(() => {
    setPhase((prev) => {
      if (prev === 'racing') {
        raceControllerRef.current?.setPaused(true);
        return 'paused';
      }
      if (prev === 'paused') {
        raceControllerRef.current?.setPaused(false);
        return 'racing';
      }
      return prev;
    });
  }, []);

  // Keyboard Controls (WASD / Arrow Keys / Space Nitro / C Cam / P Pause)
  useEffect(() => {
    const updateKey = (code: string, pressed: boolean) => {
      const ctrl = raceControllerRef.current;
      if (!ctrl) return;
      if (code === 'ArrowUp' || code === 'KeyW') {
        ctrl.setInput({ throttle: pressed });
      } else if (code === 'ArrowDown' || code === 'KeyS') {
        ctrl.setInput({ brake: pressed });
      } else if (code === 'ArrowLeft' || code === 'KeyA') {
        ctrl.setInput({ left: pressed });
      } else if (code === 'ArrowRight' || code === 'KeyD') {
        ctrl.setInput({ right: pressed });
      } else if (code === 'Space') {
        ctrl.setInput({ nitro: pressed });
      } else if (
        code === 'ShiftLeft' ||
        code === 'ShiftRight' ||
        code === 'KeyE'
      ) {
        ctrl.setInput({ handbrake: pressed });
      } else if (code === 'KeyB') {
        ctrl.setInput({ lookBehind: pressed });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        [
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
          'Space',
        ].includes(e.code)
      ) {
        e.preventDefault();
      }
      if (e.repeat) return;

      if (e.code === 'KeyC') {
        cycleCameraView();
        return;
      }
      if (e.code === 'KeyV') {
        cycleWeather();
        return;
      }
      if (e.code === 'KeyP' || e.code === 'Escape') {
        if (phaseRef.current === 'racing' || phaseRef.current === 'paused') {
          handleTogglePause();
        }
        return;
      }
      if (e.code === 'KeyM') {
        handleToggleSound();
        return;
      }
      if (e.code === 'KeyR') {
        if (phaseRef.current === 'paused' || phaseRef.current === 'finished') {
          handleRestartRace();
        }
        return;
      }

      updateKey(e.code, true);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      updateKey(e.code, false);
    };

    const onBlur = () => {
      raceControllerRef.current?.setInput({
        throttle: false,
        brake: false,
        left: false,
        right: false,
        nitro: false,
        handbrake: false,
        lookBehind: false,
      });
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    cycleCameraView,
    cycleWeather,
    handleTogglePause,
    handleRestartRace,
    handleToggleSound,
  ]);

  const activeStandings = hud?.standings || [];
  const effectiveDarkness = hud?.timeDarkness ?? 0.92;
  const autoTimeOfDay: 'day' | 'evening' | 'night' =
    effectiveDarkness < 0.12
      ? 'day'
      : effectiveDarkness < 0.78
        ? 'evening'
        : 'night';
  const isLookingBehind = Boolean(hud?.isLookingBehind);
  const showCockpitFrame =
    cameraView === 'cockpit' && !isLookingBehind && phase !== 'lobby';

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#070b14] text-white font-sans">
      {/* Full-Viewport Three.js + OpenStreetMap 3D Paris Scenery Canvas */}
      <div
        ref={mapContainerRef}
        className={`absolute inset-0 w-full h-full ${
          phase === 'racing' ? 'pointer-events-none' : 'pointer-events-auto'
        }`}
      />

      {/* Dynamic Sky, Moon, Headlights & Weather Overlay */}
      <AtmosphereOverlay
        timeOfDay={autoTimeOfDay}
        darkness={effectiveDarkness}
        weather={weather}
        cameraView={cameraView}
        isLookingBehind={isLookingBehind}
        speedKmh={hud?.speedKmh ?? 0}
        steerAngle={hud?.steerAngle ?? 0}
        isRacing={phase === 'racing'}
      />

      {/* First-Person Cockpit Interior Overlay */}
      {showCockpitFrame && (
        <CockpitOverlay
          accentHex={selectedCar.accentHex}
          steerAngle={hud?.steerAngle ?? 0}
          rpm={hud?.rpm ?? 1150}
          gear={hud?.gear ?? 1}
          speedKmh={hud?.speedKmh ?? 0}
          isNight={effectiveDarkness > 0.45}
          isOffRoad={Boolean(hud?.isOnCurb)}
        />
      )}

      {/* Holographic Left/Right Steer Sign projected ahead on street */}
      {(phase === 'racing' || phase === 'countdown') && hud && (
        <HolographicTurnSign upcomingTurn={hud.upcomingTurn} />
      )}

      {/* Subtle top/bottom vignette scrims for high HUD contrast */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-28 bg-gradient-to-b from-black/55 to-transparent z-10" />
      <div className="pointer-events-none fixed inset-x-0 bottom-0 h-32 bg-gradient-to-t from-black/65 to-transparent z-10" />

      {/* Error / Loading Fallback (only blocks non-lobby phases so Start button stays visible) */}
      {phase !== 'lobby' && (!mapReady || loadingCircuit) && !loadError && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#090b10]/70 backdrop-blur-sm pointer-events-auto">
          <div className="flex flex-col items-center gap-3 px-6 py-5 rounded-xl bg-slate-950/90 border border-white/10 shadow-2xl">
            <Loader2 className="w-7 h-7 text-cyan-400 animate-spin" />
            <p className="font-display text-base font-semibold tracking-wide text-white">
              Preparing Paris Street Circuit
            </p>
            <p className="text-xs text-slate-400">
              Loading 3D streets, elevation & starting grid
            </p>
          </div>
        </div>
      )}

      {loadError && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-40 px-4 py-3 rounded-xl bg-rose-950/90 border border-rose-500/40 text-rose-100 text-xs sm:text-sm shadow-xl flex items-center gap-3">
          <span>{loadError}</span>
          <button
            onClick={() => setCircuitRetryCount((c) => c + 1)}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white font-semibold cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* ACTIVE RACING / COUNTDOWN HUD */}
      {(phase === 'racing' || phase === 'countdown' || phase === 'paused') &&
        hud && (
          <>
            {/* Top-Left: Position, Lap, Timer, Upcoming Street Turn */}
            <div className="fixed top-4 left-4 z-20 flex flex-col gap-2.5 pointer-events-none max-w-[300px]">
              <div className="flex items-stretch gap-3 px-4 py-3 rounded-xl bg-black/55 backdrop-blur-md border border-white/10 shadow-xl">
                <div className="flex flex-col justify-center pr-3 border-r border-white/10">
                  <span className="text-[11px] font-medium text-slate-400">
                    Position
                  </span>
                  <div className="font-display text-3xl font-bold leading-none tabular-nums text-amber-400">
                    {ordinalSuffix(hud.playerPosition)}
                    <span className="text-sm font-medium text-slate-400 ml-1">
                      / 6
                    </span>
                  </div>
                </div>

                <div className="flex flex-col justify-center pr-3 border-r border-white/10">
                  <span className="text-[11px] font-medium text-slate-400">
                    Lap
                  </span>
                  <div className="font-display text-2xl font-bold leading-none tabular-nums text-white">
                    {hud.playerLap}
                    <span className="text-sm font-medium text-slate-400 ml-0.5">
                      /{hud.totalLaps}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col justify-center">
                  <span className="text-[11px] font-medium text-slate-400">
                    Race Time
                  </span>
                  <div className="font-mono text-base font-semibold tabular-nums text-cyan-300">
                    {formatRaceTime(hud.elapsedMs)}
                  </div>
                  {hud.bestLapMs !== null && (
                    <div className="font-mono text-[11px] tabular-nums text-slate-400">
                      Best {formatRaceTime(hud.bestLapMs)}
                    </div>
                  )}
                  {hud.wallHits > 0 && (
                    <div className="font-mono text-[11px] tabular-nums text-rose-400 font-semibold">
                      +{(hud.wallHitPenaltyMs / 1000).toFixed(1)}s Penalty ({hud.wallHits})
                    </div>
                  )}
                </div>
              </div>

              {/* Upcoming Street Turn / Landmark Callout */}
              <div className="px-3.5 py-2.5 rounded-xl bg-black/50 backdrop-blur-md border border-white/10 flex items-center gap-2.5">
                <Navigation2 className="w-4 h-4 text-cyan-400 shrink-0" />
                <div className="min-w-0">
                  {hud.upcomingTurn ? (
                    <div className="text-xs text-white font-medium truncate">
                      <span className="font-mono text-amber-400 mr-1.5 tabular-nums">
                        {hud.upcomingTurn.distanceMeters}m
                      </span>
                      {hud.upcomingTurn.instruction}
                    </div>
                  ) : (
                    <div className="text-xs text-slate-200 truncate">
                      Next Sector: {hud.nextCheckpointName}
                    </div>
                  )}
                </div>
              </div>

              {hud.wallHitFlash && (
                <div className="px-3.5 py-2 rounded-xl bg-rose-950/90 backdrop-blur-md border border-rose-400/60 shadow-lg flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-display text-xs font-bold tracking-wide text-rose-200">
                      WALL HIT · +2.0s PENALTY
                    </div>
                    {hud.wallHitBuilding && (
                      <div className="text-[11px] text-rose-300/90 truncate">
                        {hud.wallHitBuilding}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Top-Right: 6-Player Live Standings + Utility Controls */}
            <div className="fixed top-4 right-4 z-20 flex flex-col items-end gap-2.5">
              <div className="flex flex-wrap items-center justify-end gap-2 pointer-events-auto">
                {/* Direct Camera Mode Switcher (Chase · Front · 1st Person · Rear) */}
                <div className="hidden md:flex items-center gap-0.5 p-1 rounded-xl bg-black/60 backdrop-blur-md border border-white/10">
                  {CAMERA_ORDER.map((mode) => (
                    <button
                      key={mode}
                      onClick={() => handleSelectCameraView(mode)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        cameraView === mode && !isLookingBehind
                          ? 'bg-cyan-400 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                      title="Switch Camera View (C)"
                    >
                      {CAMERA_VIEW_LABELS[mode]}
                    </button>
                  ))}
                </div>

                {/* Compact Cycle Camera button for smaller viewports */}
                <button
                  onClick={cycleCameraView}
                  className="flex md:hidden px-3 py-2 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-xs font-medium text-white items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  title="Switch Street Camera (C)"
                >
                  <Camera className="w-3.5 h-3.5 text-cyan-400" />
                  <span>{CAMERA_VIEW_LABELS[cameraView]}</span>
                </button>

                {/* Hold to Look Behind */}
                <button
                  onPointerDown={() =>
                    raceControllerRef.current?.setInput({ lookBehind: true })
                  }
                  onPointerUp={() =>
                    raceControllerRef.current?.setInput({ lookBehind: false })
                  }
                  onPointerLeave={() =>
                    raceControllerRef.current?.setInput({ lookBehind: false })
                  }
                  onPointerCancel={() =>
                    raceControllerRef.current?.setInput({ lookBehind: false })
                  }
                  className={`px-2.5 py-2 rounded-xl backdrop-blur-md border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isLookingBehind
                      ? 'bg-amber-400 border-amber-300 text-slate-950 font-semibold'
                      : 'bg-black/55 hover:bg-black/75 border-white/10 text-white'
                  }`}
                  title="Hold to Look Behind Car (B)"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Look Back</span>
                </button>

                {/* Weather Condition Switcher */}
                <button
                  onClick={cycleWeather}
                  className="px-3 py-2 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="Switch Weather (V): Clear · Rain · Mist · Storm"
                >
                  {weather === 'clear' ? (
                    <Sun className="w-3.5 h-3.5 text-cyan-300" />
                  ) : weather === 'rain' ? (
                    <CloudRain className="w-3.5 h-3.5 text-sky-400" />
                  ) : weather === 'fog' ? (
                    <CloudFog className="w-3.5 h-3.5 text-slate-300" />
                  ) : (
                    <CloudLightning className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>{WEATHER_LABELS[weather]}</span>
                </button>

                <button
                  onClick={cycleTimeOfDay}
                  className="px-3 py-2 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-xs font-medium text-white flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  title="Cycle Lighting: Night · Dusk · Day · Auto"
                >
                  <Layers className="w-3.5 h-3.5 text-amber-300" />
                  <span className="hidden lg:inline">
                    {TIME_OF_DAY_LABELS[timeOfDay]}
                  </span>
                </button>

                <button
                  onClick={handleToggleSound}
                  className="p-2 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-slate-200 hover:text-white transition-colors cursor-pointer"
                  title={soundMuted ? 'Unmute Engine Sound (M)' : 'Mute Engine Sound (M)'}
                  aria-label={soundMuted ? 'Unmute Engine Sound' : 'Mute Engine Sound'}
                >
                  {soundMuted ? (
                    <VolumeX className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Volume2 className="w-4 h-4 text-cyan-400" />
                  )}
                </button>

                <button
                  onClick={handleTogglePause}
                  className="p-2 rounded-xl bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/10 text-white transition-colors cursor-pointer"
                  title="Pause Race (P)"
                  aria-label="Pause Race"
                >
                  {phase === 'paused' ? (
                    <Play className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Pause className="w-4 h-4" />
                  )}
                </button>
              </div>

              {/* Live 6-Car Standings Table */}
              <div className="hidden sm:flex flex-col w-56 px-3 py-2.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/10 pointer-events-none gap-1">
                <div className="flex items-center justify-between text-[11px] text-slate-400 pb-1 border-b border-white/10">
                  <span>Paris Race Order</span>
                  <span>Gap</span>
                </div>
                {activeStandings.map((r) => (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between text-xs py-0.5 px-1.5 rounded-md ${
                      r.isPlayer
                        ? 'bg-cyan-500/20 text-white font-semibold'
                        : 'text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] w-3 text-slate-400 tabular-nums">
                        {r.position}
                      </span>
                      <span
                        className="w-2 h-2 rounded-sm shrink-0"
                        style={{ backgroundColor: r.accentHex }}
                      />
                      <span className="truncate">{r.shortName}</span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400 ml-2 shrink-0">
                      {r.position === 1 ? 'Lead' : `+${r.gapMeters}m`}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom-Right: Minimap + Speedometer + Nitro */}
            <div className="fixed bottom-4 right-4 z-20 flex items-end gap-3 pointer-events-none">
              {/* Circuit Minimap SVG */}
              {circuitData && (
                <div className="hidden md:flex flex-col items-center p-2.5 rounded-xl bg-black/55 backdrop-blur-md border border-white/10 w-36 h-36">
                  <svg
                    viewBox="0 0 100 100"
                    className="w-full h-full overflow-visible"
                  >
                    <path
                      d={circuitData.minimapSvgPath}
                      fill="none"
                      stroke="rgba(255,255,255,0.22)"
                      strokeWidth="4.5"
                      strokeLinejoin="round"
                    />
                    <path
                      d={circuitData.minimapSvgPath}
                      fill="none"
                      stroke="rgba(34,211,238,0.6)"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    {activeStandings.map((r) => (
                      <circle
                        key={r.id}
                        cx={r.minimapX}
                        cy={r.minimapY}
                        r={r.isPlayer ? 4.2 : 2.8}
                        fill={r.accentHex}
                        stroke={r.isPlayer ? '#FFFFFF' : '#090b10'}
                        strokeWidth={r.isPlayer ? 1.6 : 0.8}
                      />
                    ))}
                  </svg>
                </div>
              )}

              {/* Digital Speedometer & Nitro */}
              <div className="flex flex-col gap-2 px-4 py-3 rounded-xl bg-black/60 backdrop-blur-md border border-white/10 min-w-[176px]">
                {/* Active Driving State Callouts */}
                {(hud.isNitroActive ||
                  hud.isDrifting ||
                  hud.isDrafting ||
                  hud.boostFlash ||
                  hud.isOnCurb ||
                  hud.airtimeSec >= 0.15 ||
                  hud.inTunnel ||
                  Math.abs(hud.bankDeg) >= 6) && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-display font-bold tracking-wide">
                    {hud.airtimeSec >= 0.15 && (
                      <span className="text-sky-300 tabular-nums">
                        Air {hud.airtimeSec.toFixed(1)}s
                      </span>
                    )}
                    {hud.boostFlash && (
                      <span className="text-amber-400">Boost</span>
                    )}
                    {hud.isDrifting && (
                      <span className="text-fuchsia-300">
                        Drift {hud.driftCharge > 28 ? `${hud.driftCharge}%` : ''}
                      </span>
                    )}
                    {hud.isNitroActive && !hud.boostFlash && (
                      <span className="text-cyan-400">Nitro</span>
                    )}
                    {hud.isDrafting && (
                      <span className="text-emerald-400">Slipstream</span>
                    )}
                    {hud.inTunnel && (
                      <span className="text-amber-300">Tunnel</span>
                    )}
                    {Math.abs(hud.bankDeg) >= 6 && hud.airtimeSec < 0.15 && (
                      <span className="text-sky-400 tabular-nums">
                        Bank {Math.round(Math.abs(hud.bankDeg))}°
                      </span>
                    )}
                    {hud.isOnCurb && (
                      <span className="text-rose-400">Off Road · Auto Slow</span>
                    )}
                  </div>
                )}

                <div className="flex items-baseline justify-between gap-3">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-4xl font-bold tabular-nums leading-none text-white">
                      {hud.speedKmh}
                    </span>
                    <span className="text-xs font-medium text-slate-400">
                      km/h
                    </span>
                  </div>
                  <div className="flex flex-col items-end">
                    <span className="font-display text-sm font-bold text-cyan-300 tabular-nums leading-none">
                      G{hud.gear}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums mt-0.5">
                      {hud.rpm} rpm
                    </span>
                  </div>
                </div>

                {/* Nitro Reserve Bar */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <Zap className="w-3 h-3 text-amber-400" />
                      Nitro
                    </span>
                    <span className="font-mono tabular-nums">
                      {hud.nitroPercent}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-sm bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-75 ${
                        hud.isNitroActive
                          ? 'bg-amber-400'
                          : 'bg-cyan-400'
                      }`}
                      style={{ width: `${hud.nitroPercent}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom-Left: Desktop Key Guide + Touch Controls */}
            <div className="fixed bottom-4 left-4 z-20 flex flex-col gap-2">
              <div className="hidden lg:flex items-center gap-3 px-3.5 py-2 rounded-xl bg-black/50 backdrop-blur-md border border-white/10 text-xs text-slate-300 pointer-events-none">
                <span>W / ↑ Drive</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>A / D Steer</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>S / ↓ Brake</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>Space Nitro</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>Shift Drift</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>C Cam</span>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>B Look Back</span>
              </div>

              {/* Touch / On-Screen Driving Pad for Mobile & Tablet */}
              <div className="flex lg:hidden items-center gap-2 pointer-events-auto">
                <button
                  onPointerDown={() =>
                    raceControllerRef.current?.setInput({ left: true })
                  }
                  onPointerUp={() =>
                    raceControllerRef.current?.setInput({ left: false })
                  }
                  onPointerLeave={() =>
                    raceControllerRef.current?.setInput({ left: false })
                  }
                  onPointerCancel={() =>
                    raceControllerRef.current?.setInput({ left: false })
                  }
                  className="w-14 h-14 rounded-xl bg-black/65 active:bg-cyan-500/40 backdrop-blur-md border border-white/15 flex items-center justify-center text-white"
                  aria-label="Steer Left"
                >
                  <ChevronLeft className="w-7 h-7" />
                </button>
                <button
                  onPointerDown={() =>
                    raceControllerRef.current?.setInput({ right: true })
                  }
                  onPointerUp={() =>
                    raceControllerRef.current?.setInput({ right: false })
                  }
                  onPointerLeave={() =>
                    raceControllerRef.current?.setInput({ right: false })
                  }
                  onPointerCancel={() =>
                    raceControllerRef.current?.setInput({ right: false })
                  }
                  className="w-14 h-14 rounded-xl bg-black/65 active:bg-cyan-500/40 backdrop-blur-md border border-white/15 flex items-center justify-center text-white"
                  aria-label="Steer Right"
                >
                  <ChevronRight className="w-7 h-7" />
                </button>
              </div>
            </div>

            {/* Mobile Gas / Brake / Nitro Pedals */}
            <div className="fixed bottom-28 right-4 z-20 flex lg:hidden items-center gap-2 pointer-events-auto">
              <button
                onPointerDown={() =>
                  raceControllerRef.current?.setInput({ brake: true })
                }
                onPointerUp={() =>
                  raceControllerRef.current?.setInput({ brake: false })
                }
                onPointerLeave={() =>
                  raceControllerRef.current?.setInput({ brake: false })
                }
                onPointerCancel={() =>
                  raceControllerRef.current?.setInput({ brake: false })
                }
                className="w-12 h-14 rounded-xl bg-black/65 active:bg-rose-500/40 backdrop-blur-md border border-white/15 flex items-center justify-center text-white"
                aria-label="Brake"
              >
                <ArrowDown className="w-5 h-5" />
              </button>
              <button
                onPointerDown={() =>
                  raceControllerRef.current?.setInput({ nitro: true })
                }
                onPointerUp={() =>
                  raceControllerRef.current?.setInput({ nitro: false })
                }
                onPointerLeave={() =>
                  raceControllerRef.current?.setInput({ nitro: false })
                }
                onPointerCancel={() =>
                  raceControllerRef.current?.setInput({ nitro: false })
                }
                className="w-12 h-14 rounded-xl bg-amber-500/80 active:bg-amber-400 backdrop-blur-md border border-amber-300/40 flex items-center justify-center text-slate-950 font-bold"
                aria-label="Nitro Boost"
              >
                <Zap className="w-5 h-5" />
              </button>
              <button
                onPointerDown={() =>
                  raceControllerRef.current?.setInput({ throttle: true })
                }
                onPointerUp={() =>
                  raceControllerRef.current?.setInput({ throttle: false })
                }
                onPointerLeave={() =>
                  raceControllerRef.current?.setInput({ throttle: false })
                }
                onPointerCancel={() =>
                  raceControllerRef.current?.setInput({ throttle: false })
                }
                className="w-14 h-14 rounded-xl bg-emerald-500/85 active:bg-emerald-400 backdrop-blur-md border border-emerald-300/40 flex items-center justify-center text-slate-950 font-bold"
                aria-label="Accelerate"
              >
                <ArrowUp className="w-6 h-6" />
              </button>
            </div>
          </>
        )}

      {/* COUNTDOWN LIGHTS */}
      {phase === 'countdown' && (
        <div className="fixed inset-0 z-30 flex items-center justify-center pointer-events-none">
          <div className="flex flex-col items-center gap-3 px-10 py-6 rounded-2xl bg-black/60 backdrop-blur-md border border-white/15 shadow-2xl">
            <div className="flex items-center gap-3">
              {[3, 2, 1].map((light) => (
                <div
                  key={light}
                  className={`w-5 h-5 rounded-full border transition-colors ${
                    countdownNum <= light && countdownNum > 0
                      ? 'bg-rose-500 border-rose-300 shadow-lg shadow-rose-500/60'
                      : countdownNum === 0
                        ? 'bg-emerald-400 border-emerald-200 shadow-lg shadow-emerald-400/60'
                        : 'bg-slate-800 border-white/15'
                  }`}
                />
              ))}
            </div>
            <div className="font-display text-6xl font-bold tracking-tight tabular-nums text-white">
              {countdownNum > 0 ? countdownNum : 'GO!'}
            </div>
            <p className="text-xs text-slate-300">
              Hold W or Up Arrow to launch off the Paris grid
            </p>
          </div>
        </div>
      )}

      {/* PRE-RACE GARAGE & STARTING GRID OVERLAY */}
      {phase === 'lobby' && (
        <div className="fixed inset-0 z-30 flex items-center justify-end p-3 sm:p-6 pointer-events-none">
          <div className="w-full max-w-[460px] max-h-[94vh] rounded-2xl bg-[#0b0e14]/96 border border-white/15 shadow-2xl pointer-events-auto flex flex-col overflow-hidden">
            {/* Pinned Header */}
            <div className="shrink-0 px-5 pt-4 pb-3 border-b border-white/10 flex items-start justify-between gap-4">
              <div>
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Paris Street Grand Prix
                </h1>
                <p className="text-xs text-slate-400 mt-0.5">
                  Street-level 3D race · 6 cars · OpenStreetMap 3D Paris
                </p>
              </div>
              {sceneryStats && (
                <span className="font-mono text-[10px] text-cyan-300/80 shrink-0 mt-1">
                  {sceneryStats.landmarkCount + sceneryStats.osmBuildingsCount} 3D buildings
                </span>
              )}
            </div>

            {/* Scrollable Garage & Circuit Body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 flex flex-col gap-4">
              {/* Circuit Selection */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-300">
                  <span>Paris Street Route</span>
                  {circuitData && (
                    <span className="font-mono text-slate-400 tabular-nums">
                      {(circuitData.totalDist / 1000).toFixed(1)} km / lap
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {PARIS_CIRCUITS.map((c) => {
                    const active = c.id === selectedCircuitId;
                    return (
                      <button
                        key={c.id}
                        onClick={() => setSelectedCircuitId(c.id)}
                        className={`text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'bg-cyan-500/15 border-cyan-400/70 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        <div className="font-display text-sm font-semibold">
                          {c.name}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {c.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={!sessionReady}
                    onClick={handleValidateCorridor}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                      showCorridorGizmos
                        ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-300'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
                    <span>
                      {showCorridorGizmos ? 'Hide Corridor Gizmos' : 'Validate Corridor'}
                    </span>
                  </button>
                  {corridorReport && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        corridorReport.status === 'PASS'
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {corridorReport.status} · {corridorReport.failureCount} hits /{' '}
                      {corridorReport.totalSamples} pts
                    </span>
                  )}
                </div>
                {corridorReport && showCorridorGizmos && (
                  <div className="px-3 py-2 rounded-lg bg-black/55 border border-white/10 text-[11px] text-slate-300 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                      <span>
                        Corridor ±{corridorReport.minCorridorHalfWidthM}–
                        {corridorReport.maxCorridorHalfWidthM}m (+
                        {corridorReport.marginMeters}m margin)
                      </span>
                      <span>
                        OSM Scenery: {sceneryStats?.osmBuildingsCount ?? 0} live +{' '}
                        {sceneryStats?.landmarkCount ?? 0} landmarks
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 font-mono text-[10px] text-cyan-200/90">
                      <span>
                        carY-roadY: [{corridorReport.minCarMinusRoadM}m,{' '}
                        {corridorReport.maxCarMinusRoadM}m]
                      </span>
                      <span>
                        Off-Road Centerline: {corridorReport.centerlineOffRoadCount} pts
                      </span>
                    </div>
                    {corridorReport.diagnosis && (
                      <div className="text-[10px] font-mono text-slate-400 border-t border-white/10 pt-1">
                        <div>
                          Start Y: car {corridorReport.diagnosis.startCarWorldY}m · road{' '}
                          {corridorReport.diagnosis.startRoadY}m
                        </div>
                        <div>
                          Off-road check: analytic 2D centerline · OpenStreetMap 3D scenery
                        </div>
                      </div>
                    )}
                    {corridorReport.failures.length > 0 ? (
                      <div className="text-rose-300 text-[10px] max-h-20 overflow-y-auto">
                        {corridorReport.failures.slice(0, 6).map((f, idx) => (
                          <div key={idx}>
                            {f.distMeters}m · {f.obstacleName} (pen{' '}
                            {f.penetrationMeters}m)
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-emerald-300 text-[10px]">
                        All {corridorReport.totalSamples} samples (2m step) clear of
                        OpenStreetMap 3D buildings & obstacles.
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Lap Count Selector */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-slate-300">
                  Race Distance
                </span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 border border-white/10">
                  {[1, 2, 3].map((laps) => (
                    <button
                      key={laps}
                      onClick={() => setSelectedLaps(laps)}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        selectedLaps === laps
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {laps} {laps === 1 ? 'Lap' : 'Laps'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Camera Perspective Selector */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-300 shrink-0">
                  Camera
                </span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 border border-white/10">
                  {CAMERA_ORDER.map((mode) => (
                    <button
                      key={mode}
                      onClick={() => handleSelectCameraView(mode)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        cameraView === mode
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {CAMERA_VIEW_LABELS[mode]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lighting / Time-of-Day Selector */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-300 shrink-0">
                  Lighting
                </span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 border border-white/10">
                  {TIME_OF_DAY_ORDER.map((tMode) => (
                    <button
                      key={tMode}
                      onClick={() => handleSelectTimeOfDay(tMode)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        timeOfDay === tMode
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {TIME_OF_DAY_LABELS[tMode]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Weather Conditions Selector */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-300 shrink-0">
                  Weather
                </span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white/5 border border-white/10">
                  {WEATHER_ORDER.map((wMode) => (
                    <button
                      key={wMode}
                      onClick={() => handleSelectWeather(wMode)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        weather === wMode
                          ? 'bg-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {WEATHER_LABELS[wMode]}
                    </button>
                  ))}
                </div>
              </div>

              {/* Car Selection with Live 3D Car Model Preview */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs font-medium text-slate-300">
                  <span>Choose Your Car</span>
                  <span className="text-slate-400">5 rivals on grid</span>
                </div>

                <CarModelPreview
                  modelUrl={selectedCar.modelUrl}
                  accentHex={selectedCar.accentHex}
                  carName={selectedCar.name}
                />

                <div className="flex flex-col gap-2 px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: selectedCar.accentHex }}
                        />
                        <span className="font-display font-semibold text-white truncate">
                          {selectedCar.name}
                        </span>
                        <span className="text-[11px] font-medium text-cyan-300 shrink-0">
                          {selectedCar.stats.layoutLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                        {selectedCar.stats.tagline}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                      {selectedCar.stats.mass} kg
                    </span>
                  </div>

                  {/* Physical Layout Specs + Understeer / Oversteer Balance Meter */}
                  <div className="flex flex-col gap-1.5 pt-1 border-t border-white/8">
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-300 tabular-nums">
                      <span>
                        {selectedCar.stats.drive} ·{' '}
                        {Math.round(selectedCar.stats.frontWeight * 100)}/
                        {Math.round((1 - selectedCar.stats.frontWeight) * 100)} F/R
                      </span>
                      <span>
                        {selectedCar.stats.wheelBase.toFixed(2)}m WB ·{' '}
                        {selectedCar.stats.trackWidth.toFixed(2)}m Trk
                      </span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-slate-500">Understeer</span>
                        <span className="text-slate-300 font-medium">
                          {carBalanceLabel}
                        </span>
                        <span className="text-slate-500">Oversteer</span>
                      </div>
                      <div className="relative h-1.5 rounded-full bg-white/10">
                        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/25" />
                        <div
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-cyan-400 border border-slate-950 shadow transition-all duration-200"
                          style={{
                            left: `${Math.round(((carBalanceScore + 1) / 2) * 86 + 7)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Live Archetype + Upgrade Stat Bars */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1 border-t border-white/8">
                    {[
                      {
                        label: 'Top Speed',
                        val: `${Math.round(effectiveCarStats.maxSpeedMps * 3.6)} km/h`,
                        pct: Math.min(100, Math.round((effectiveCarStats.maxSpeedMps / 66) * 100)),
                        boosted: upgrades.engine > 0,
                      },
                      {
                        label: 'Accel',
                        val: `${Math.round(effectiveCarStats.acceleration * 10) / 10}`,
                        pct: Math.min(100, Math.round((effectiveCarStats.acceleration / 42) * 100)),
                        boosted: upgrades.engine > 0,
                      },
                      {
                        label: 'Axle Grip F/R',
                        val: `${effectiveCarStats.frontGrip.toFixed(2)} / ${effectiveCarStats.rearGrip.toFixed(2)}`,
                        pct: Math.min(
                          100,
                          Math.round(
                            (((effectiveCarStats.frontGrip + effectiveCarStats.rearGrip) * 0.5) / 1.3) *
                              100
                          )
                        ),
                        boosted: upgrades.tires > 0,
                      },
                      {
                        label: 'Handling',
                        val: `${Math.round(effectiveCarStats.maxSteerDeg)}°`,
                        pct: Math.min(100, Math.round((effectiveCarStats.maxSteerDeg / 30) * 100)),
                        boosted: upgrades.handling > 0,
                      },
                      {
                        label: 'Drift Boost',
                        val: `+${Math.round(effectiveCarStats.boostImpulse * 3.6)} km/h`,
                        pct: Math.min(100, Math.round((effectiveCarStats.boostImpulse / 11) * 100)),
                        boosted: false,
                      },
                      {
                        label: 'Off-Road',
                        val: `${Math.round((1 - effectiveCarStats.offRoadPenalty) * 100)}%`,
                        pct: Math.min(100, Math.round((1 - effectiveCarStats.offRoadPenalty * 0.72) * 100)),
                        boosted: upgrades.tires > 0,
                      },
                    ].map((stat) => (
                      <div key={stat.label} className="flex flex-col gap-0.5">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="text-slate-400">{stat.label}</span>
                          <span
                            className={`font-mono tabular-nums ${
                              stat.boosted ? 'text-cyan-300' : 'text-slate-200'
                            }`}
                          >
                            {stat.val}
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${
                              stat.boosted ? 'bg-cyan-400' : 'bg-slate-300/80'
                            }`}
                            style={{ width: `${stat.pct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {PARIS_CARS.map((car) => {
                    const active = car.id === selectedCarId;
                    return (
                      <button
                        key={car.id}
                        onClick={() => setSelectedCarId(car.id)}
                        className={`text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                          active
                            ? 'bg-white/12 border-cyan-400 text-white'
                            : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/8'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-3 h-3 rounded-sm shrink-0"
                              style={{ backgroundColor: car.accentHex }}
                            />
                            <span className="font-display text-xs font-semibold truncate">
                              {car.name}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-cyan-300/90 shrink-0">
                            {car.stats.drive}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {car.stats.layoutLabel}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Garage Tuning & Upgrades */}
                <div className="flex flex-col gap-1.5 px-3 py-2.5 rounded-xl bg-white/5 border border-white/10">
                  <div className="flex items-center justify-between text-[11px] font-medium text-slate-300">
                    <span>Garage Tuning</span>
                    <button
                      type="button"
                      onClick={() => setUpgrades({ engine: 0, tires: 0, handling: 0 })}
                      className="text-[10px] text-slate-400 hover:text-white transition-colors cursor-pointer"
                    >
                      Reset Stock
                    </button>
                  </div>
                  {(
                    [
                      { key: 'engine', label: 'Engine', hint: 'Speed & Launch' },
                      { key: 'tires', label: 'Tires', hint: 'Grip & Off-Road' },
                      { key: 'handling', label: 'Handling', hint: 'Turn & Stability' },
                    ] as const
                  ).map((item) => {
                    const currentVal = upgrades[item.key];
                    const currentStep = Math.round(currentVal * 4);
                    return (
                      <div
                        key={item.key}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="text-slate-200 font-medium">
                            {item.label}
                          </span>
                          <span className="text-slate-500 ml-1.5 text-[10px]">
                            {item.hint}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {[0, 1, 2, 3, 4].map((step) => {
                            const active = currentStep === step;
                            return (
                              <button
                                key={step}
                                type="button"
                                onClick={() =>
                                  setUpgrades((prev) => ({
                                    ...prev,
                                    [item.key]: step * 0.25,
                                  }))
                                }
                                className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                                  active
                                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                                    : 'bg-white/6 text-slate-400 hover:text-white hover:bg-white/12'
                                }`}
                              >
                                {step === 0 ? 'Std' : `+${step}`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Pinned Sticky Footer: Controls + Always-Visible Start Race Button */}
            <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-[#0b0e14] flex flex-col gap-2.5">
              <div className="text-[11px] text-slate-400 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5">
                <span>W/↑ Throttle</span>
                <span className="text-slate-600">·</span>
                <span>A/D Steer</span>
                <span className="text-slate-600">·</span>
                <span>Space Nitro</span>
                <span className="text-slate-600">·</span>
                <span>Shift Drift</span>
                <span className="text-slate-600">·</span>
                <span>C Camera</span>
                <span className="text-slate-600">·</span>
                <span>B Look Back</span>
              </div>

              {loadError && !circuitData ? (
                <button
                  onClick={() => setCircuitRetryCount((c) => c + 1)}
                  className="w-full py-3 px-5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-display text-base font-bold tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Retry Street Route</span>
                </button>
              ) : (
                <button
                  onClick={handleStartRace}
                  disabled={loadingCircuit || !circuitData || !sessionReady}
                  className="w-full py-3 px-5 rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:bg-slate-800 disabled:text-slate-400 text-slate-950 font-display text-base font-bold tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg shadow-cyan-500/20"
                >
                  {loadingCircuit || !circuitData || !sessionReady ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {loadingCircuit
                          ? 'Loading Paris Street Route...'
                          : !mapReady
                            ? 'Loading 3D Paris Map...'
                            : 'Preparing Starting Grid...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Flag className="w-4 h-4" />
                      <span>Start Race</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PAUSED MODAL */}
      {phase === 'paused' && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-[#0b0e14]/95 border border-white/12 p-6 shadow-2xl flex flex-col gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-white">
                Race Paused
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {selectedCircuitConfig.name}
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                onClick={handleTogglePause}
                className="w-full py-2.5 px-4 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>Resume Race</span>
              </button>
              <button
                onClick={handleRestartRace}
                className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-medium text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Restart Race</span>
              </button>
              <button
                onClick={handleBackToLobby}
                className="w-full py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 font-medium text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>Change Car or Circuit</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FINISH / PODIUM RESULTS MODAL + CELEBRATION OVERLAY */}
      {phase === 'finished' && finalResults && (
        <>
          <FinishCelebration
            position={finalResults.playerPosition}
            accentHex={selectedCar.accentHex}
          />
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[#0b0e14]/95 border border-white/15 p-6 shadow-2xl flex flex-col gap-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-amber-400 text-xs font-medium">
                    <Trophy className="w-4 h-4" />
                    <span>Checkered Flag · {selectedCircuitConfig.name}</span>
                  </div>
                  <h2 className="font-display text-3xl font-bold text-white mt-1">
                    {finalResults.playerPosition === 1
                      ? '1st Place Victory!'
                      : finalResults.playerPosition === 2
                        ? '2nd Place Podium!'
                        : finalResults.playerPosition === 3
                          ? '3rd Place Podium!'
                          : `Finished ${ordinalSuffix(finalResults.playerPosition)} of 6`}
                  </h2>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] text-slate-400">Total Time</div>
                  <div className="font-mono text-lg font-bold tabular-nums text-cyan-300">
                    {formatRaceTime(finalResults.totalTimeWithPenaltyMs)}
                  </div>
                  {finalResults.wallHitPenaltyMs > 0 && (
                    <div className="font-mono text-[11px] tabular-nums text-rose-400">
                      {formatRaceTime(finalResults.elapsedMs)} +{' '}
                      {(finalResults.wallHitPenaltyMs / 1000).toFixed(1)}s
                    </div>
                  )}
                </div>
              </div>

              {/* Key Metrics Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-white/10">
                <div>
                  <div className="text-[11px] text-slate-400">Position</div>
                  <div className="font-display text-xl font-bold tabular-nums text-white">
                    {ordinalSuffix(finalResults.playerPosition)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Best Lap</div>
                  <div className="font-mono text-base font-semibold tabular-nums text-white">
                    {finalResults.bestLapMs !== null
                      ? formatRaceTime(finalResults.bestLapMs)
                      : formatRaceTime(finalResults.elapsedMs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Top Speed</div>
                  <div className="font-mono text-base font-semibold tabular-nums text-white">
                    {finalResults.topSpeedKmh} km/h
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Wall Hits</div>
                  <div
                    className={`font-mono text-base font-semibold tabular-nums ${
                      finalResults.wallHits > 0
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {finalResults.wallHits > 0
                      ? `${finalResults.wallHits} (+${(finalResults.wallHitPenaltyMs / 1000).toFixed(1)}s)`
                      : 'Clean'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                {/* 6-Car Final Classification */}
                <section
                  aria-label="Race Standings"
                  className="md:col-span-5 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-display text-sm font-semibold text-white">
                      Final Standings
                    </h3>
                    <span className="text-[11px] text-slate-400">6 Cars</span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {finalResults.standings.map((r) => (
                      <div
                        key={r.id}
                        className={`flex items-center justify-between px-3 py-2 rounded-lg text-xs ${
                          r.isPlayer
                            ? 'bg-cyan-500/20 border border-cyan-400/40 text-white font-semibold'
                            : 'bg-white/5 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono w-5 text-slate-400 tabular-nums">
                            P{r.position}
                          </span>
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: r.accentHex }}
                          />
                          <span className="truncate">{r.name}</span>
                        </div>
                        <span className="font-mono tabular-nums text-slate-300 ml-2 shrink-0">
                          {r.finishTimeMs !== null
                            ? formatRaceTime(r.finishTimeMs)
                            : `+${r.gapMeters}m`}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Post-Race Lap Times & Sector Splits Board */}
                <div className="md:col-span-7">
                  <LapTimesBoard
                    lapSplits={finalResults.lapSplits}
                    bestLapMs={finalResults.bestLapMs}
                    totalElapsedMs={finalResults.elapsedMs}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  onClick={handleBackToLobby}
                  className="py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-medium text-sm cursor-pointer whitespace-nowrap"
                >
                  Garage & Route
                </button>
                <button
                  onClick={handleRestartRace}
                  className="py-2.5 px-4 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Race Again</span>
                </button>
              </div>
            </motion.div>
          </div>
        </>
      )}

      {/* OpenStreetMap 3D Data Attribution */}
      <div className="pointer-events-none fixed bottom-1.5 left-1/2 -translate-x-1/2 z-20 px-2.5 py-0.5 rounded bg-black/55 text-[10px] text-slate-300/85 max-w-[90vw] truncate">
        © OpenStreetMap contributors
      </div>
    </div>
  );
}
