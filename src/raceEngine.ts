/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  LoadedParisCircuit,
  CarSpec,
  CarStats,
  CarUpgrades,
  resolveCarStats,
  PARIS_CARS,
  BOT_DRIVERS,
  sampleCircuitAtDistance,
  projectToMinimap,
} from './parisCircuits';
import {
  LatLngPoint,
  offsetLatLng,
  lerpAngle,
  signedAngleDiff,
} from './utils';
import { createEngineAudio } from './engineAudio';
import {
  createCircuitBuildingIndex,
  checkCarBuildingCollision,
} from './buildingCollision';
import {
  CorridorDiagnosis,
  CorridorMaskData,
  CorridorValidationReport,
  buildCorridorMaskDataTexture,
  evaluateOnRoadXZ,
  getCorridorHalfWidth,
  validateCircuitCorridor,
} from './corridorValidator';
import { computeTrackBasis } from './geoFrame';
import { createRoadMaterialSet } from './asphaltMaterials';
import { BuiltTrackVisuals, buildTrackVisuals } from './trackMeshBuilder';
import {
  createOsmParisScenery,
  OsmSceneryStats,
} from './osmScenery';

export type CameraViewMode = 'chase' | 'front' | 'cockpit' | 'rear';
export type TimeOfDayMode = 'auto' | 'day' | 'evening' | 'night';
export type WeatherCondition = 'clear' | 'rain' | 'fog' | 'storm';

export interface RaceInputState {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  nitro: boolean;
  handbrake: boolean;
  lookBehind: boolean;
}

export interface RacerStanding {
  id: string;
  name: string;
  shortName: string;
  carName: string;
  accentHex: string;
  isPlayer: boolean;
  position: number;
  lap: number;
  finished: boolean;
  finishTimeMs: number | null;
  raceProgress: number;
  speedKmh: number;
  gapMeters: number;
  minimapX: number;
  minimapY: number;
}

export interface UpcomingTurnInfo {
  instruction: string;
  maneuver: string;
  direction: 'LEFT' | 'RIGHT' | 'ROUNDABOUT' | 'UTURN' | 'STRAIGHT';
  sharpness: 'SLIGHT' | 'NORMAL' | 'SHARP';
  distanceMeters: number;
}

export interface SectorSplitRecord {
  name: string;
  durationMs: number;
}

export interface LapSplitRecord {
  lap: number;
  lapTimeMs: number;
  cumulativeMs: number;
  topSpeedKmh: number;
  avgSpeedKmh: number;
  sectors: SectorSplitRecord[];
}

export interface RaceHudSnapshot {
  elapsedMs: number;
  currentLapStartMs: number;
  bestLapMs: number | null;
  lapSplits: LapSplitRecord[];
  playerPosition: number;
  playerLap: number;
  totalLaps: number;
  speedKmh: number;
  topSpeedKmh: number;
  rpm: number;
  gear: number;
  steerAngle: number;
  timeDarkness: number;
  isLookingBehind: boolean;
  nitroPercent: number;
  isNitroActive: boolean;
  isDrifting: boolean;
  driftCharge: number;
  isDrafting: boolean;
  isOnCurb: boolean;
  boostFlash: boolean;
  airtimeSec: number;
  inTunnel: boolean;
  bankDeg: number;
  slopeDeg: number;
  wallHits: number;
  wallHitPenaltyMs: number;
  wallHitFlash: boolean;
  wallHitBuilding: string | null;
  totalTimeWithPenaltyMs: number;
  standings: RacerStanding[];
  upcomingTurn: UpcomingTurnInfo | null;
  nextCheckpointName: string;
  progressPercent: number;
  finished: boolean;
}

interface SurfaceProfile {
  gripMul: number;
  accelMul: number;
  maxSpeedMul: number;
  rollingDrag: number;
  steerMul: number;
  bumpiness: number;
}

const SURFACE_ASPHALT: SurfaceProfile = {
  gripMul: 1.0,
  accelMul: 1.0,
  maxSpeedMul: 1.0,
  rollingDrag: 0.0,
  steerMul: 1.0,
  bumpiness: 0.0,
};

const SURFACE_CURB: SurfaceProfile = {
  gripMul: 0.72,
  accelMul: 0.84,
  maxSpeedMul: 0.76,
  rollingDrag: 0.25,
  steerMul: 0.88,
  bumpiness: 0.35,
};

const SURFACE_OFFROAD: SurfaceProfile = {
  gripMul: 0.52,
  accelMul: 0.68,
  maxSpeedMul: 0.58,
  rollingDrag: 0.48,
  steerMul: 0.78,
  bumpiness: 0.8,
};

const LOCKOUT_TIME = 0.35;

interface RacerEntity {
  id: string;
  name: string;
  shortName: string;
  car: CarSpec;
  effStats: CarStats;
  isPlayer: boolean;
  root: THREE.Group;
  taillightMats: THREE.MeshStandardMaterial[];
  headlightMats: THREE.MeshStandardMaterial[];
  raceProgress: number;
  laneOffset: number;
  lateralVel: number;
  carYawRad: number;
  yawVel: number;
  speedMps: number;
  lastSpeedMps: number;
  smoothedLongAccel: number;
  pitchTransferDeg: number;
  steerAngle: number;
  steerYaw: number;
  bodyRoll: number;
  nitro: number;
  nitroActive: boolean;
  isDrifting: boolean;
  driftCharge: number;
  boostTimer: number;
  surfGripMul: number;
  frontSurfGripMul: number;
  rearSurfGripMul: number;
  surfAccelMul: number;
  surfMaxSpeedMul: number;
  surfRollDrag: number;
  surfSteerMul: number;
  surfBumpiness: number;
  altitude: number; // Three.js world Y of car ground contact point
  verticalVel: number;
  airTime: number;
  airPitchDeg: number;
  dipCompression: number;
  lockoutTimer: number;
  stuckTimer: number;
  nextCheckpointIdx: number;
  lastCheckpointDist: number;
  lap: number;
  finished: boolean;
  finishTimeMs: number | null;
  lastSamplePos: LatLngPoint;
  worldX: number;
  worldZ: number;
  visualHeading: number;
  basePace: number;
  aggression: number;
  cornerDiscipline: number;
  targetLaneOffset: number;
  aiLaneTimer: number;
  aiNitroCooldown: number;
}

export interface ParisRaceController {
  destroy: () => void;
  startCountdownState: () => void;
  startRace: () => void;
  setPaused: (paused: boolean) => void;
  setMuted: (muted: boolean) => void;
  unlockAudio: () => void;
  setCameraView: (view: CameraViewMode) => void;
  setWeather: (weather: WeatherCondition) => void;
  setTimeOfDay: (mode: TimeOfDayMode) => void;
  setInput: (partial: Partial<RaceInputState>) => void;
  snapCameraToGrid: () => void;
  validateCorridor: () => CorridorValidationReport;
  setShowValidationGizmos: (show: boolean) => CorridorValidationReport;
}

const CAMERA_PRESETS: Record<
  CameraViewMode,
  { backDist: number; height: number; lookAhead: number; fov: number }
> = {
  cockpit: { backDist: -0.25, height: 1.28, lookAhead: 32, fov: 66 },
  front: { backDist: -1.15, height: 1.05, lookAhead: 34, fov: 64 },
  chase: { backDist: 7.4, height: 2.55, lookAhead: 24, fov: 60 },
  rear: { backDist: -7.8, height: 2.45, lookAhead: -24, fov: 60 },
};

const carGlbCache = new Map<string, THREE.Group>();
const sharedGltfLoader = new GLTFLoader();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function loadCarModelClone(
  url: string,
  wheelBase: number,
  accentHex: string
): Promise<{
  model: THREE.Group;
  taillightMats: THREE.MeshStandardMaterial[];
  headlightMats: THREE.MeshStandardMaterial[];
}> {
  const loadTemplate = (): Promise<THREE.Group> => {
    const cached = carGlbCache.get(url);
    if (cached) return Promise.resolve(cached.clone(true));
    return new Promise((resolve, reject) => {
      sharedGltfLoader.load(
        url,
        (gltf) => {
          const raw = gltf.scene;
          const box = new THREE.Box3().setFromObject(raw);
          const center = box.getCenter(new THREE.Vector3());
          const size = box.getSize(new THREE.Vector3());
          const lengthZ = Math.max(size.z, 0.1);
          // Scale cleanly to ~4.4m street GT footprint
          const targetLen = 4.35 * (0.95 + 0.05 * (wheelBase / 2.65));
          const scale = targetLen / lengthZ;

          const wrapper = new THREE.Group();
          raw.position.set(-center.x, -box.min.y, -center.z);
          wrapper.add(raw);
          wrapper.scale.setScalar(scale);
          carGlbCache.set(url, wrapper);
          resolve(wrapper.clone(true));
        },
        undefined,
        reject
      );
    });
  };

  return loadTemplate()
    .then((model) => {
      const taillightMats: THREE.MeshStandardMaterial[] = [];
      const headlightMats: THREE.MeshStandardMaterial[] = [];
      model.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const srcMat = mesh.material as THREE.MeshStandardMaterial | undefined;
        if (!srcMat) return;
        const cloned = srcMat.clone();
        if (cloned.name === 'HeadlightLED') {
          cloned.color.set('#fffbeb');
          cloned.emissive.set('#fef08a');
          cloned.emissiveIntensity = 3.2;
          headlightMats.push(cloned);
        } else if (cloned.name === 'TaillightLED') {
          cloned.color.set('#ef4444');
          cloned.emissive.set('#ff1e1e');
          cloned.emissiveIntensity = 2.6;
          taillightMats.push(cloned);
        } else if (cloned.name === 'CarPaint') {
          cloned.metalness = 0.72;
          cloned.roughness = 0.22;
        }
        mesh.material = cloned;
      });
      return { model, taillightMats, headlightMats };
    })
    .catch(() => {
      // Procedural geometric fallback if GLB fails
      const fallback = new THREE.Group();
      const bodyGeo = new THREE.BoxGeometry(1.85, 0.68, 4.2);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(accentHex),
        metalness: 0.65,
        roughness: 0.25,
      });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = 0.56;
      const lensGeo = new THREE.BoxGeometry(0.32, 0.12, 0.08);
      const headMat = new THREE.MeshStandardMaterial({
        color: '#fffbeb',
        emissive: '#fef08a',
        emissiveIntensity: 3.0,
      });
      const tailMat = new THREE.MeshStandardMaterial({
        color: '#ef4444',
        emissive: '#ff1e1e',
        emissiveIntensity: 2.5,
      });
      const hlL = new THREE.Mesh(lensGeo, headMat);
      hlL.position.set(-0.62, 0.52, -2.08);
      const hlR = new THREE.Mesh(lensGeo, headMat);
      hlR.position.set(0.62, 0.52, -2.08);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.08), tailMat);
      tl.position.set(0, 0.58, 2.08);
      fallback.add(body, hlL, hlR, tl);
      return { model: fallback, taillightMats: [tailMat], headlightMats: [headMat] };
    });
}

function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) m?.dispose();
    }
  });
}

export async function createParisRaceSession(options: {
  container: HTMLElement;
  circuit: LoadedParisCircuit;
  playerCar: CarSpec;
  playerUpgrades?: CarUpgrades;
  totalLaps: number;
  initialCameraView: CameraViewMode;
  initialWeather?: WeatherCondition;
  initialTimeOfDay?: TimeOfDayMode;
  onHudUpdate: (snapshot: RaceHudSnapshot) => void;
  onRaceFinish: (snapshot: RaceHudSnapshot) => void;
  onSceneryLoaded?: (stats: OsmSceneryStats) => void;
}): Promise<ParisRaceController | null> {
  const {
    container,
    circuit,
    playerCar,
    playerUpgrades,
    totalLaps,
    initialCameraView,
    initialWeather = 'clear',
    initialTimeOfDay = 'day',
    onHudUpdate,
    onRaceFinish,
    onSceneryLoaded,
  } = options;

  let destroyed = false;
  let rafId = 0;
  let isRacing = false;
  let isCountdown = false;
  let isPaused = false;
  let cameraView: CameraViewMode = initialCameraView;
  let weather: WeatherCondition = initialWeather;
  let timeOfDayMode: TimeOfDayMode = initialTimeOfDay;
  let elapsedMs = 0;
  let currentLapStartMs = 0;
  let currentSectorStartMs = 0;
  let currentLapPeakSpeedKmh = 0;
  let currentLapSectors: SectorSplitRecord[] = [];
  const playerLapSplits: LapSplitRecord[] = [];
  let bestLapMs: number | null = null;
  let topSpeedKmh = 0;
  let currentRpm = 1150;
  let currentGear = 1;
  let playerFinishedTriggered = false;
  let lastHudEmitTime = 0;
  let boostFlashTimer = 0;
  let impactShakeTimer = 0;
  let impactShakeAmp = 0;
  let wallHits = 0;
  let wallHitPenaltyMs = 0;
  let wallHitFlashTimer = 0;
  let wallHitCooldown = 0;
  let lastWallHitBuilding: string | null = null;

  const buildingIndex = createCircuitBuildingIndex(circuit, true);
  const engineAudio = createEngineAudio();

  const input: RaceInputState = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    nitro: false,
    handbrake: false,
    lookBehind: false,
  };

  // Pre-allocated math temporaries (zero per-frame allocations)
  const _basisFwd = new THREE.Vector3();
  const _basisRight = new THREE.Vector3();
  const _basisUp = new THREE.Vector3();
  const _basisBack = new THREE.Vector3();
  const _carMat = new THREE.Matrix4();
  const _carQuat = new THREE.Quaternion();
  const _camTarget = new THREE.Vector3();
  const _camPos = new THREE.Vector3();

  // 1. Initialize Three.js Renderer, Scene & RoomEnvironment PMREM
  const isSoftwareGl = detectSoftwareGl();
  const initW = Math.max(320, container.clientWidth || window.innerWidth);
  const initH = Math.max(240, container.clientHeight || window.innerHeight);

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(
    isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
  );
  renderer.setSize(initW, initH);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';

  container.innerHTML = '';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const nightSkyColor = new THREE.Color('#070b14');
  const duskSkyColor = new THREE.Color('#1d243b');
  const daySkyColor = new THREE.Color('#7ca8d4');
  scene.background = nightSkyColor.clone();
  const sceneFog = new THREE.FogExp2(0x070b14, 0.00055);
  scene.fog = sceneFog;

  const pmremGen = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTarget = pmremGen.fromScene(roomEnv, 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.34;
  roomEnv.dispose();
  pmremGen.dispose();

  const camera = new THREE.PerspectiveCamera(62, initW / initH, 0.35, 6500);
  scene.add(camera);

  // 2. Weak Hemisphere / Ambient Night Fill + Directional Moon/Sun
  const hemiLight = new THREE.HemisphereLight(0x8fa8c8, 0x1e293b, 0.48);
  scene.add(hemiLight);

  const ambientLight = new THREE.AmbientLight(0x94a3b8, 0.22);
  scene.add(ambientLight);

  const dirLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
  dirLight.position.set(-140, 260, 120);
  if (!isSoftwareGl) {
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 20;
    dirLight.shadow.camera.far = 550;
    dirLight.shadow.camera.left = -80;
    dirLight.shadow.camera.right = 80;
    dirLight.shadow.camera.top = 80;
    dirLight.shadow.camera.bottom = -80;
    dirLight.shadow.bias = -0.0006;
  }
  scene.add(dirLight);
  scene.add(dirLight.target);

  // 3. Corridor Mask DataTexture + Asphalt Materials + Road Ribbon
  const corridorMask: CorridorMaskData = buildCorridorMaskDataTexture(circuit, 1536);
  const roadMaterials = createRoadMaterialSet(renderer);
  let trackVisuals: BuiltTrackVisuals = buildTrackVisuals(circuit, roadMaterials);
  scene.add(trackVisuals.root);

  // Pool of 6 roadside PointLights dynamically snapped to nearest streetlamps
  const streetLampPool: THREE.PointLight[] = Array.from({ length: 6 }, () => {
    const pl = new THREE.PointLight(0xfbbf24, 16, 46, 1.55);
    scene.add(pl);
    return pl;
  });

  // 4. OpenStreetMap 3D Scenery (curated OSM Paris landmarks, Seine River, parks & Overpass 3D buildings)
  const osmScenery = createOsmParisScenery({
    circuit,
    buildingIndex,
    renderer,
    onLoaded: (stats) => {
      if (!destroyed) onSceneryLoaded?.(stats);
    },
  });
  scene.add(osmScenery.group);

  // 5. Build 6 Racers + Player Headlights
  const racers: RacerEntity[] = [];
  const botCars = PARIS_CARS.filter((c) => c.id !== playerCar.id).slice(0, 5);

  const roster = botCars.map((car, idx) => {
    const profile = BOT_DRIVERS[idx % BOT_DRIVERS.length];
    return {
      id: profile.id,
      name: profile.name,
      shortName: profile.shortName,
      car,
      isPlayer: false,
      basePace: profile.basePace,
      aggression: profile.aggression,
      cornerDiscipline: profile.cornerDiscipline,
    };
  });

  roster.push({
    id: 'player',
    name: 'You',
    shortName: 'YOU',
    car: playerCar,
    isPlayer: true,
    basePace: 1,
    aggression: 1,
    cornerDiscipline: 1,
  });

  const playerHeadlightL = new THREE.SpotLight(0xfffbeb, 34, 98, 0.44, 0.58, 1.4);
  const playerHeadlightR = new THREE.SpotLight(0xfffbeb, 34, 98, 0.44, 0.58, 1.4);
  const headlightTargetL = new THREE.Object3D();
  const headlightTargetR = new THREE.Object3D();
  playerHeadlightL.position.set(-0.62, 0.62, -1.85);
  playerHeadlightR.position.set(0.62, 0.62, -1.85);
  headlightTargetL.position.set(-1.1, -0.7, -24);
  headlightTargetR.position.set(1.1, -0.7, -24);
  playerHeadlightL.target = headlightTargetL;
  playerHeadlightR.target = headlightTargetR;

  const updateRacerWorldPose = (r: RacerEntity) => {
    const s = sampleCircuitAtDistance(circuit, r.raceProgress);
    const bRad = (s.bearing * Math.PI) / 180;
    const rightX = -Math.cos(bRad);
    const rightZ = -Math.sin(bRad);

    r.worldX = s.worldX + rightX * r.laneOffset;
    r.worldZ = s.worldZ + rightZ * r.laneOffset;
    const posLatLng = offsetLatLng(s, (s.bearing + 90) % 360, r.laneOffset);
    r.lastSamplePos = posLatLng;
    r.visualHeading = (s.bearing + r.steerYaw + 360) % 360;

    const activePitchDeg =
      (r.airTime >= 0.1 ? r.airPitchDeg : s.slopeDeg) +
      (r.isPlayer ? r.pitchTransferDeg : 0);
    const activeRollDeg =
      r.airTime >= 0.1 ? 0 : s.bankDeg + r.bodyRoll;

    computeTrackBasis(
      r.visualHeading,
      (activePitchDeg * Math.PI) / 180,
      (activeRollDeg * Math.PI) / 180,
      _basisFwd,
      _basisRight,
      _basisUp
    );
    _basisBack.copy(_basisFwd).negate();

    r.root.position.set(r.worldX, r.altitude, r.worldZ);
    // Car GLBs have -Z as nose, +Y as up, +X as right
    _carMat.makeBasis(_basisRight, _basisUp, _basisBack);
    _carQuat.setFromRotationMatrix(_carMat);
    r.root.quaternion.copy(_carQuat);
  };

  roster.forEach((entry, gridIdx) => {
    const startProgress = -8 - gridIdx * 8.0;
    const laneOffset = gridIdx % 2 === 0 ? -2.25 : 2.25;
    const sample = sampleCircuitAtDistance(circuit, startProgress);
    const effStats = resolveCarStats(
      entry.car.stats,
      entry.isPlayer ? playerUpgrades : undefined
    );

    const root = new THREE.Group();
    root.name = `Racer_${entry.id}`;
    scene.add(root);

    if (entry.isPlayer) {
      root.add(playerHeadlightL, playerHeadlightR, headlightTargetL, headlightTargetR);
    }

    const racer: RacerEntity = {
      id: entry.id,
      name: entry.name,
      shortName: entry.shortName,
      car: entry.car,
      effStats,
      isPlayer: entry.isPlayer,
      root,
      taillightMats: [],
      headlightMats: [],
      raceProgress: startProgress,
      laneOffset,
      lateralVel: 0,
      carYawRad: 0,
      yawVel: 0,
      speedMps: 0,
      lastSpeedMps: 0,
      smoothedLongAccel: 0,
      pitchTransferDeg: 0,
      steerAngle: 0,
      steerYaw: 0,
      bodyRoll: 0,
      nitro: 100,
      nitroActive: false,
      isDrifting: false,
      driftCharge: 0,
      boostTimer: 0,
      surfGripMul: 1,
      frontSurfGripMul: 1,
      rearSurfGripMul: 1,
      surfAccelMul: 1,
      surfMaxSpeedMul: 1,
      surfRollDrag: 0,
      surfSteerMul: 1,
      surfBumpiness: 0,
      altitude:
        sample.worldY +
        laneOffset * Math.sin((sample.bankDeg * Math.PI) / 180),
      verticalVel: 0,
      airTime: 0,
      airPitchDeg: sample.slopeDeg,
      dipCompression: 1,
      lockoutTimer: 0,
      stuckTimer: 0,
      nextCheckpointIdx: Math.min(1, circuit.checkpoints.length - 1),
      lastCheckpointDist: 0,
      lap: 1,
      finished: false,
      finishTimeMs: null,
      lastSamplePos: { lat: sample.lat, lng: sample.lng },
      worldX: sample.worldX,
      worldZ: sample.worldZ,
      visualHeading: sample.bearing,
      basePace: entry.basePace,
      aggression: entry.aggression,
      cornerDiscipline: entry.cornerDiscipline,
      targetLaneOffset: laneOffset,
      aiLaneTimer: 1.5 + gridIdx * 0.4,
      aiNitroCooldown: 2 + gridIdx * 1.1,
    };

    updateRacerWorldPose(racer);
    racers.push(racer);

    void loadCarModelClone(entry.car.modelUrl, effStats.wheelBase, entry.car.accentHex).then(
      ({ model, taillightMats, headlightMats }) => {
        if (destroyed) {
          disposeObjectTree(model);
          return;
        }
        root.add(model);
        racer.taillightMats = taillightMats;
        racer.headlightMats = headlightMats;
      }
    );
  });

  const player = racers.find((r) => r.isPlayer)!;

  // 6. Diagnostic Logger (analytic spline road height & 2D centerline on-road verification)
  const computeDiagnosis = (): CorridorDiagnosis => {
    const playerStartRoad = sampleCircuitAtDistance(circuit, player.raceProgress);
    const roadYAtPlayer =
      playerStartRoad.worldY +
      player.laneOffset * Math.sin((playerStartRoad.bankDeg * Math.PI) / 180);

    const diag: CorridorDiagnosis = {
      startCarWorldY: Number(player.altitude.toFixed(3)),
      startRoadY: Number(roadYAtPlayer.toFixed(3)),
      startTileSurfaceY: null,
      carMinusRoadAtStartM: Number((player.altitude - roadYAtPlayer).toFixed(4)),
      offRoadCheckMethod:
        'Analytic 2D XZ distance to spline centerline (Math.abs(laneOffset) > halfWidth) — OSM 3D scenery only',
      runtimeRaycastsIncludeTiles: false,
      heightsBakedFromTiles: circuit.heightsBakedFromTiles,
      bakedTileHitSamples: circuit.bakedTileHitCount,
    };

    console.info('[Paris GP Diagnosis]', diag);
    return diag;
  };

  computeDiagnosis();

  const finalizePlayerLapSplit = (completedLapNum: number) => {
    if (playerLapSplits.some((s) => s.lap === completedLapNum)) return;
    const lapDuration = Math.max(100, elapsedMs - currentLapStartMs);
    if (bestLapMs === null || lapDuration < bestLapMs) {
      bestLapMs = lapDuration;
    }
    const avgSpeedKmh = Math.max(
      1,
      Math.round((circuit.totalDist / (lapDuration / 1000)) * 3.6)
    );
    playerLapSplits.push({
      lap: completedLapNum,
      lapTimeMs: lapDuration,
      cumulativeMs: elapsedMs,
      topSpeedKmh: Math.max(currentLapPeakSpeedKmh, avgSpeedKmh),
      avgSpeedKmh,
      sectors: [...currentLapSectors],
    });
    currentLapStartMs = elapsedMs;
    currentSectorStartMs = elapsedMs;
    currentLapPeakSpeedKmh = 0;
    currentLapSectors = [];
  };

  const getTimeDarkness = (): number => {
    if (timeOfDayMode === 'night') return 0.92;
    if (timeOfDayMode === 'evening') return 0.52;
    if (timeOfDayMode === 'day') return 0.0;
    if (!isRacing) return 0.55;
    const totalDist = Math.max(1, circuit.totalDist * totalLaps);
    const raceFrac = Math.max(
      0,
      Math.min(1, Math.max(player.raceProgress / totalDist, elapsedMs / 95000))
    );
    if (raceFrac <= 0.18) return 0;
    if (raceFrac <= 0.72) {
      return ((raceFrac - 0.18) / (0.72 - 0.18)) * 0.78;
    }
    return Math.min(1, 0.78 + ((raceFrac - 0.72) / 0.28) * 0.22);
  };

  // Sync Scene Lighting (headlights, weak HemisphereLight, RoomEnvironment, streetlamps, OSM windows, weather fog)
  const syncSceneAtmosphere = (darkness: number) => {
    osmScenery.setDarkness(darkness);
    const isNightish = darkness > 0.25;
    const lightBlend = Math.max(0, Math.min(1, darkness));

    if (lightBlend < 0.5) {
      const t = lightBlend * 2;
      (scene.background as THREE.Color).lerpColors(daySkyColor, duskSkyColor, t);
    } else {
      const t = (lightBlend - 0.5) * 2;
      (scene.background as THREE.Color).lerpColors(duskSkyColor, nightSkyColor, t);
    }
    sceneFog.color.copy(scene.background as THREE.Color);

    const weatherFogDens =
      weather === 'fog'
        ? 0.0042
        : weather === 'storm'
          ? 0.0022
          : weather === 'rain'
            ? 0.0012
            : 0.00055;
    sceneFog.density = weatherFogDens;

    // Keep weak HemisphereLight & AmbientLight active at night so asphalt is never pitch black
    hemiLight.intensity = 1.15 - lightBlend * 0.68;
    ambientLight.intensity = 0.24 - lightBlend * 0.06;
    scene.environmentIntensity = 0.85 - lightBlend * 0.52;

    if (lightBlend < 0.45) {
      dirLight.color.set('#fff7ed');
      dirLight.intensity = 1.75 - lightBlend * 1.4;
    } else {
      dirLight.color.set('#93c5fd');
      dirLight.intensity = 0.65;
    }

    // Center shadow frustum near player car (only used if hardware GL shadows enabled)
    dirLight.position.set(player.worldX - 80, player.altitude + 140, player.worldZ + 70);
    dirLight.target.position.set(player.worldX, player.altitude, player.worldZ);

    // Two player headlight SpotLights + emissive headlight/taillight lenses
    const headIntensity = isNightish ? 12 + lightBlend * 28 : 0;
    playerHeadlightL.intensity = headIntensity;
    playerHeadlightR.intensity = headIntensity;

    const brakeGlow = input.brake ? 4.8 : isNightish ? 2.8 : 1.4;
    for (const r of racers) {
      for (const hm of r.headlightMats) {
        hm.emissiveIntensity = isNightish ? 3.5 : 0.8;
      }
      for (const tm of r.taillightMats) {
        tm.emissiveIntensity = r.isPlayer ? brakeGlow : isNightish ? 2.6 : 1.2;
      }
    }

    trackVisuals.lampBulbMat.emissiveIntensity = isNightish ? 2.2 : 0.25;

    // Assign the 6 dynamic streetlamp PointLights to the 6 nearest lamp anchors around player
    const lampIntensity = isNightish ? 18 * lightBlend : 0;
    if (lampIntensity <= 0.1 || trackVisuals.lampAnchors.length === 0) {
      for (const pl of streetLampPool) pl.intensity = 0;
    } else {
      const anchors = trackVisuals.lampAnchors;
      const topIndices: { idx: number; dSq: number }[] = [];
      for (let i = 0; i < anchors.length; i++) {
        const lp = anchors[i].lightPos;
        const dSq =
          (lp.x - player.worldX) * (lp.x - player.worldX) +
          (lp.z - player.worldZ) * (lp.z - player.worldZ);
        if (topIndices.length < streetLampPool.length) {
          topIndices.push({ idx: i, dSq });
          topIndices.sort((a, b) => a.dSq - b.dSq);
        } else if (dSq < topIndices[topIndices.length - 1].dSq) {
          topIndices[topIndices.length - 1] = { idx: i, dSq };
          topIndices.sort((a, b) => a.dSq - b.dSq);
        }
      }
      for (let k = 0; k < streetLampPool.length; k++) {
        const match = topIndices[k];
        if (match && match.dSq < 120 * 120) {
          streetLampPool[k].position.copy(anchors[match.idx].lightPos);
          streetLampPool[k].intensity = lampIntensity;
        } else {
          streetLampPool[k].intensity = 0;
        }
      }
    }
  };

  // 7. Street-Level Camera Rig (uses road spline only — zero tile raycasts!)
  let camHeading = player.visualHeading;
  let camFov = CAMERA_PRESETS[cameraView].fov;
  let camY = player.altitude + CAMERA_PRESETS[cameraView].height;
  let camLookY = player.altitude + 1.0;
  let wasRearMode = cameraView === 'rear';

  const applyStreetCamera = (dt: number, immediate = false) => {
    const effectiveView: CameraViewMode = input.lookBehind ? 'rear' : cameraView;
    const isRearNow = effectiveView === 'rear';
    const flippedDir = isRearNow !== wasRearMode;
    wasRearMode = isRearNow;

    const preset = CAMERA_PRESETS[effectiveView];
    const pSample = sampleCircuitAtDistance(circuit, player.raceProgress);
    const lookSample = sampleCircuitAtDistance(
      circuit,
      player.raceProgress + preset.lookAhead
    );

    const targetHeading = isRearNow
      ? (pSample.bearing + 180) % 360
      : (lerpAngle(pSample.bearing, lookSample.bearing, 0.35) +
          player.steerYaw * 0.25 +
          360) %
        360;

    if (immediate || flippedDir) {
      camHeading = targetHeading;
      camFov = preset.fov;
      camY = player.altitude + preset.height;
      camLookY = lookSample.worldY + 1.1;
    } else {
      camHeading = lerpAngle(camHeading, targetHeading, Math.min(1, dt * 8.2));
      const speedRatio = Math.min(1, Math.abs(player.speedMps) / 65);
      const targetFov =
        preset.fov +
        speedRatio * 4.5 +
        (player.nitroActive || player.boostTimer > 0 ? 5.0 : 0);
      camFov += (targetFov - camFov) * Math.min(1, dt * 6);
      const vertRate = player.airTime >= 0.1 ? 8.0 : 5.5;
      camY +=
        (player.altitude + preset.height - camY) * (1 - Math.exp(-vertRate * dt));
      camLookY +=
        (lookSample.worldY + 1.1 - camLookY) * (1 - Math.exp(-6.0 * dt));
    }

    const hRad = (camHeading * Math.PI) / 180;
    const fx = -Math.sin(hRad);
    const fz = Math.cos(hRad);

    const shake =
      impactShakeTimer > 0
        ? Math.sin(performance.now() * 0.065) *
          impactShakeAmp *
          0.18 *
          (impactShakeTimer / 0.3)
        : 0;

    _camPos.set(
      player.worldX - fx * preset.backDist + shake,
      camY + shake * 0.5,
      player.worldZ - fz * preset.backDist
    );

    const lookDist = Math.abs(preset.lookAhead);
    const lookDirSign = preset.lookAhead >= 0 ? 1 : -1;
    _camTarget.set(
      player.worldX + fx * lookDist * lookDirSign,
      camLookY,
      player.worldZ + fz * lookDist * lookDirSign
    );

    camera.position.copy(_camPos);
    camera.lookAt(_camTarget);
    if (Math.abs(camera.fov - camFov) > 0.05) {
      camera.fov = camFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  };

  const checkDrafting = (car: RacerEntity): RacerEntity | null => {
    for (const other of racers) {
      if (other.id === car.id) continue;
      const ahead = other.raceProgress - car.raceProgress;
      if (ahead > 5 && ahead < 34 && Math.abs(other.laneOffset - car.laneOffset) < 2.2) {
        return other;
      }
    }
    return null;
  };

  const buildSnapshot = (): RaceHudSnapshot => {
    const sorted = [...racers].sort((a, b) => {
      if (a.finished && b.finished) {
        return (a.finishTimeMs ?? 0) - (b.finishTimeMs ?? 0);
      }
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.raceProgress - a.raceProgress;
    });

    const leaderProgress = sorted[0]?.raceProgress ?? 0;

    const standings: RacerStanding[] = sorted.map((r, idx) => {
      const xy = projectToMinimap(r.lastSamplePos, circuit.minimapBounds);
      return {
        id: r.id,
        name: r.name,
        shortName: r.shortName,
        carName: r.car.name,
        accentHex: r.car.accentHex,
        isPlayer: r.isPlayer,
        position: idx + 1,
        lap: Math.min(totalLaps, Math.max(1, r.lap)),
        finished: r.finished,
        finishTimeMs: r.finishTimeMs,
        raceProgress: r.raceProgress,
        speedKmh: Math.round(r.speedMps * 3.6),
        gapMeters: Math.max(0, Math.round(leaderProgress - r.raceProgress)),
        minimapX: xy.x,
        minimapY: xy.y,
      };
    });

    const playerStanding = standings.find((s) => s.isPlayer)!;
    const distOnTrack =
      ((player.raceProgress % circuit.totalDist) + circuit.totalDist) %
      circuit.totalDist;

    let upcomingTurn: UpcomingTurnInfo | null = null;
    const baseBearing = sampleCircuitAtDistance(circuit, player.raceProgress).bearing;
    for (let lookDist = 24; lookDist <= 190; lookDist += 18) {
      const sAhead = sampleCircuitAtDistance(circuit, player.raceProgress + lookDist);
      const sFurther = sampleCircuitAtDistance(
        circuit,
        player.raceProgress + lookDist + 24
      );
      const bendAngle = signedAngleDiff(baseBearing, sFurther.bearing);
      const localAngle = signedAngleDiff(sAhead.bearing, sFurther.bearing);
      const effectiveAngle =
        Math.abs(bendAngle) > Math.abs(localAngle) ? bendAngle : localAngle;
      if (Math.abs(effectiveAngle) >= 24) {
        const isRightTurn = effectiveAngle > 0;
        const sharpness: UpcomingTurnInfo['sharpness'] =
          Math.abs(effectiveAngle) > 58
            ? 'SHARP'
            : Math.abs(effectiveAngle) > 34
              ? 'NORMAL'
              : 'SLIGHT';
        upcomingTurn = {
          instruction: `${sharpness === 'SHARP' ? 'Sharp ' : ''}Curve ${isRightTurn ? 'Right' : 'Left'}`,
          maneuver: isRightTurn ? 'TURN_RIGHT' : 'TURN_LEFT',
          direction: isRightTurn ? 'RIGHT' : 'LEFT',
          sharpness,
          distanceMeters: lookDist,
        };
        break;
      }
    }

    let nextCheckpointName = circuit.checkpoints[0]?.name || 'Finish';
    let bestCpDelta = Infinity;
    for (const cp of circuit.checkpoints) {
      let delta = cp.distMeters - distOnTrack;
      if (delta <= 15) delta += circuit.totalDist;
      if (delta < bestCpDelta) {
        bestCpDelta = delta;
        nextCheckpointName = cp.name;
      }
    }

    const speedKmh = Math.round(player.speedMps * 3.6);
    if (speedKmh > topSpeedKmh) topSpeedKmh = speedKmh;

    const totalRaceDist = circuit.totalDist * totalLaps;
    const clampedProg = Math.max(0, Math.min(totalRaceDist, player.raceProgress));

    const playerCurveSample = sampleCircuitAtDistance(circuit, player.raceProgress);
    // Analytic 2D distance to centerline check (never raycasts tiles!)
    const onRoadEval = evaluateOnRoadXZ(circuit, player.worldX, player.worldZ);

    return {
      elapsedMs,
      currentLapStartMs,
      bestLapMs,
      lapSplits: playerLapSplits.map((s) => ({
        ...s,
        sectors: [...s.sectors],
      })),
      playerPosition: playerStanding.position,
      playerLap: playerStanding.lap,
      totalLaps,
      speedKmh,
      topSpeedKmh,
      rpm: currentRpm,
      gear: currentGear,
      steerAngle: player.steerAngle,
      timeDarkness: getTimeDarkness(),
      isLookingBehind: input.lookBehind,
      nitroPercent: Math.round(player.nitro),
      isNitroActive: player.nitroActive || player.boostTimer > 0,
      isDrifting: player.isDrifting,
      driftCharge: Math.round(player.driftCharge * 100),
      isDrafting: isRacing && checkDrafting(player) !== null,
      isOnCurb: player.airTime < 0.1 && !onRoadEval.isOnRoad,
      boostFlash: boostFlashTimer > 0,
      airtimeSec: player.airTime >= 0.1 ? Number(player.airTime.toFixed(1)) : 0,
      inTunnel: playerCurveSample.isTunnel,
      bankDeg: playerCurveSample.bankDeg,
      slopeDeg: playerCurveSample.slopeDeg,
      wallHits,
      wallHitPenaltyMs,
      wallHitFlash: wallHitFlashTimer > 0,
      wallHitBuilding: wallHitFlashTimer > 0 ? lastWallHitBuilding : null,
      totalTimeWithPenaltyMs: elapsedMs + wallHitPenaltyMs,
      standings,
      upcomingTurn,
      nextCheckpointName,
      progressPercent: Math.round((clampedProg / totalRaceDist) * 100),
      finished: player.finished,
    };
  };

  // 8. Validation Gizmos Group in Three.js
  const gizmosGroup = new THREE.Group();
  gizmosGroup.name = 'ValidationGizmos';
  gizmosGroup.visible = false;
  scene.add(gizmosGroup);

  const clearValidationGizmos = () => {
    while (gizmosGroup.children.length > 0) {
      const child = gizmosGroup.children[0];
      gizmosGroup.remove(child);
      disposeObjectTree(child);
    }
  };

  const runCorridorValidation = (): CorridorValidationReport => {
    const diag = computeDiagnosis();
    return validateCircuitCorridor(circuit, buildingIndex, 2.0, {
      tilesGroup: null,
      corridorMask,
      diagnosis: diag,
    });
  };

  const renderValidationGizmos = (show: boolean): CorridorValidationReport => {
    const report = runCorridorValidation();
    clearValidationGizmos();
    gizmosGroup.visible = show;
    if (!show) return report;

    const pts = circuit.points;
    const nPts = pts.length;
    const lineColor = report.status === 'PASS' ? 0x10b981 : 0xf59e0b;
    const lineMat = new THREE.LineBasicMaterial({ color: lineColor });

    for (const sideSign of [-1, 1]) {
      const lineVerts: THREE.Vector3[] = [];
      for (let i = 0; i < nPts; i++) {
        const p = pts[i];
        const corrHW = getCorridorHalfWidth(circuit, p.halfWidth);
        const bRad = (p.smoothedBearing * Math.PI) / 180;
        const rx = -Math.cos(bRad);
        const rz = -Math.sin(bRad);
        lineVerts.push(
          new THREE.Vector3(
            p.worldX + rx * sideSign * corrHW,
            p.worldY + 0.35,
            p.worldZ + rz * sideSign * corrHW
          )
        );
      }
      const lineGeo = new THREE.BufferGeometry().setFromPoints(lineVerts);
      gizmosGroup.add(new THREE.Line(lineGeo, lineMat));
    }

    if (report.failures.length > 0) {
      const spikeGeo = new THREE.CylinderGeometry(0.25, 0.25, 14, 6);
      const boxGeo = new THREE.BoxGeometry(2.4, 2.4, 2.4);
      const redMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.78,
      });

      for (const fail of report.failures.slice(0, 120)) {
        const s = sampleCircuitAtDistance(circuit, fail.distMeters);
        const bRad = (s.bearing * Math.PI) / 180;
        const fx = s.worldX - Math.cos(bRad) * fail.lateralOffsetMeters;
        const fz = s.worldZ - Math.sin(bRad) * fail.lateralOffsetMeters;
        const spike = new THREE.Mesh(spikeGeo, redMat);
        spike.position.set(fx, s.worldY + 7, fz);
        const box = new THREE.Mesh(boxGeo, redMat);
        box.position.set(fx, s.worldY + 1.2, fz);
        gizmosGroup.add(spike, box);
      }
    }

    return report;
  };

  // Resize listener
  const handleResize = () => {
    if (destroyed || !container) return;
    const w = Math.max(320, container.clientWidth || window.innerWidth);
    const h = Math.max(240, container.clientHeight || window.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  window.addEventListener('resize', handleResize);

  // Snap camera immediately on load
  applyStreetCamera(0.016, true);
  syncSceneAtmosphere(getTimeDarkness());
  onHudUpdate(buildSnapshot());

  // Software GL pacing helper (per Three.js skill)
  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      rafId = window.setTimeout(cb, 32);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (destroyed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        rafId = window.setTimeout(poll, 4);
      } else {
        if (sync) gl.deleteSync(sync);
        rafId = window.setTimeout(cb, 16);
      }
    };
    rafId = window.setTimeout(poll, 4);
  }

  let lastTime = performance.now();

  const tick = () => {
    if (destroyed) return;
    const now = performance.now();
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    // Engine audio
    const playerSnapSample = sampleCircuitAtDistance(circuit, player.raceProgress);
    const playerOnRoadNow = evaluateOnRoadXZ(circuit, player.worldX, player.worldZ);
    const playerTelemetry = engineAudio.update(
      {
        speedMps: player.speedMps,
        topSpeedMps: player.effStats.nitroTopSpeedMps,
        pitchScale: player.effStats.enginePitchMul,
        throttle: input.throttle,
        brake: input.brake,
        nitroActive: player.nitroActive || player.boostTimer > 0,
        isOffRoad: !playerOnRoadNow.isOnRoad,
        inTunnel: playerSnapSample.isTunnel,
        isAirborne: player.airTime >= 0.1,
        isCountdown,
        isRacing,
        isPaused,
        finished: player.finished,
      },
      dt
    );
    currentRpm = playerTelemetry.rpm;
    currentGear = playerTelemetry.gear;

    if (isRacing && !isPaused) {
      elapsedMs += dt * 1000;
      if (boostFlashTimer > 0) boostFlashTimer = Math.max(0, boostFlashTimer - dt);
      if (impactShakeTimer > 0) impactShakeTimer = Math.max(0, impactShakeTimer - dt);
      if (wallHitFlashTimer > 0) wallHitFlashTimer = Math.max(0, wallHitFlashTimer - dt);
      if (wallHitCooldown > 0) wallHitCooldown = Math.max(0, wallHitCooldown - dt);

      const totalRaceDist = circuit.totalDist * totalLaps;
      const shoulderWallOffset =
        circuit.config.curbBarrierHalfWidthMeters -
        circuit.config.roadHalfWidthMeters;

      for (const r of racers) {
        const sampleNow = sampleCircuitAtDistance(circuit, r.raceProgress);
        const localRoadHalfW = sampleNow.halfWidth;
        const localGoodEdge = localRoadHalfW - 0.15;
        const localCurbBarrierHalfW = localRoadHalfW + shoulderWallOffset;
        const sampleAhead = sampleCircuitAtDistance(circuit, r.raceProgress + 28);
        const aheadCurvature = Math.max(
          sampleNow.curvature,
          sampleAhead.curvature
        );

        if (r.boostTimer > 0) r.boostTimer = Math.max(0, r.boostTimer - dt);

        const draftingTarget = checkDrafting(r);
        const draftBonus = draftingTarget ? 1.12 : 1.0;
        const prevProgress = r.raceProgress;

        if (r.isPlayer && !r.finished) {
          const pKmh = Math.round(r.speedMps * 3.6);
          if (pKmh > currentLapPeakSpeedKmh) currentLapPeakSpeedKmh = pKmh;

          const s = r.effStats;
          const baseTop = s.maxSpeedMps * draftBonus;
          const nitroTop = s.nitroTopSpeedMps * draftBonus;

          // 4-Wheel Surface Probe Sampling (analytic distance to centerline — zero tile raycasts!)
          const cosY = Math.cos(r.carYawRad);
          const sinY = Math.sin(r.carYawRad);
          const wheelHalfL = s.wheelBase * 0.5;
          const wheelHalfW = s.trackWidth * 0.5;
          const wheelOffsets: [number, number][] = [
            [wheelHalfL, -wheelHalfW],
            [wheelHalfL, wheelHalfW],
            [-wheelHalfL, -wheelHalfW],
            [-wheelHalfL, wheelHalfW],
          ];
          let sumGrip = 0;
          let frontGripSum = 0;
          let rearGripSum = 0;
          let sumAccel = 0;
          let sumMaxSpd = 0;
          let sumRollDrag = 0;
          let sumSteer = 0;
          let sumBump = 0;
          let offWheels = 0;
          for (let wi = 0; wi < wheelOffsets.length; wi++) {
            const [lx, lz] = wheelOffsets[wi];
            const wheelLane = r.laneOffset + lx * sinY + lz * cosY;
            const absW = Math.abs(wheelLane);
            const prof =
              absW <= localGoodEdge
                ? SURFACE_ASPHALT
                : absW <= localRoadHalfW + circuit.config.kerbWidthMeters
                  ? SURFACE_CURB
                  : SURFACE_OFFROAD;
            if (absW > localGoodEdge) offWheels++;
            sumGrip += prof.gripMul;
            if (wi < 2) frontGripSum += prof.gripMul;
            else rearGripSum += prof.gripMul;
            sumAccel += prof.accelMul;
            sumMaxSpd += prof.maxSpeedMul;
            sumRollDrag += prof.rollingDrag;
            sumSteer += prof.steerMul;
            sumBump += prof.bumpiness;
          }
          const pen = s.offRoadPenalty;
          const surfT = 1 - Math.exp(-8.0 * dt);
          r.surfGripMul += (1 + (sumGrip / 4 - 1) * pen - r.surfGripMul) * surfT;
          r.frontSurfGripMul += (1 + (frontGripSum / 2 - 1) * pen - r.frontSurfGripMul) * surfT;
          r.rearSurfGripMul += (1 + (rearGripSum / 2 - 1) * pen - r.rearSurfGripMul) * surfT;
          r.surfAccelMul += (1 + (sumAccel / 4 - 1) * pen - r.surfAccelMul) * surfT;
          r.surfMaxSpeedMul += (1 + (sumMaxSpd / 4 - 1) * pen - r.surfMaxSpeedMul) * surfT;
          r.surfRollDrag += ((sumRollDrag / 4) * pen - r.surfRollDrag) * surfT;
          r.surfSteerMul += (1 + (sumSteer / 4 - 1) * pen - r.surfSteerMul) * surfT;
          r.surfBumpiness += ((sumBump / 4) * pen - r.surfBumpiness) * surfT;

          const canNitro =
            input.nitro && r.nitro > 3 && r.speedMps > 8 && offWheels < 3;
          r.nitroActive = canNitro;
          if (canNitro) {
            r.nitro = Math.max(0, r.nitro - (27 / r.car.nitroBonus) * dt);
          } else {
            const rechargeRate = draftingTarget ? 11.5 : 4.8;
            r.nitro = Math.min(100, r.nitro + rechargeRate * r.car.nitroBonus * dt);
          }

          const activeTop =
            (r.nitroActive || r.boostTimer > 0 ? nitroTop : baseTop) *
            r.surfMaxSpeedMul;

          const weatherBrake =
            weather === 'storm'
              ? 0.82
              : weather === 'rain'
                ? 0.88
                : weather === 'fog'
                  ? 0.96
                  : 1.0;
          const weatherGrip =
            weather === 'storm'
              ? 0.84
              : weather === 'rain'
                ? 0.9
                : weather === 'fog'
                  ? 0.97
                  : 1.0;

          // Road height strictly from spline road ribbon (never raycasts 3D tiles!)
          const bankRad = sampleNow.bankDeg * (Math.PI / 180);
          const bankSin = Math.sin(bankRad);
          const slopeRad = sampleNow.slopeDeg * (Math.PI / 180);
          const deckY = sampleNow.worldY + r.laneOffset * bankSin;
          const roadVelY = r.speedMps * Math.sin(slopeRad);

          if (r.altitude > deckY + 0.08) {
            r.verticalVel -= 9.81 * dt;
            r.altitude += r.verticalVel * dt;
            r.airTime += dt;
            if (r.altitude <= deckY) {
              const impactVy = Math.abs(r.verticalVel - roadVelY);
              if (r.airTime > 0.15 && impactVy > 2.2) {
                impactShakeTimer = Math.max(impactShakeTimer, 0.18);
                impactShakeAmp = Math.max(
                  impactShakeAmp,
                  Math.min(0.65, (impactVy / 14) * s.impactShakeMul)
                );
              }
              r.altitude = deckY;
              r.verticalVel = roadVelY;
              r.airTime = 0;
            }
          } else {
            const centripetalLift = -sampleNow.vertCurvature * r.speedMps * r.speedMps;
            const holdDown = 9.81 + s.downforce * Math.abs(r.speedMps);
            if (r.speedMps > 24 && centripetalLift > holdDown * 1.04) {
              r.altitude = deckY + 0.12;
              r.verticalVel = roadVelY;
              r.airTime = 0.001;
            } else {
              r.altitude = deckY;
              r.verticalVel = roadVelY;
              r.airTime = 0;
            }
          }

          const effectivelyGrounded = r.airTime < 0.1;
          const dipAccel = effectivelyGrounded
            ? Math.max(-4, sampleNow.vertCurvature * r.speedMps * r.speedMps)
            : 0;
          const targetCompression = effectivelyGrounded
            ? Math.max(0.85, Math.min(1.42, 1 + dipAccel / 26))
            : 1.0;
          r.dipCompression +=
            (targetCompression - r.dipCompression) * Math.min(1, dt * 10);

          r.lockoutTimer = Math.max(0, r.lockoutTimer - dt);
          const control =
            1 - Math.max(0, Math.min(1, r.lockoutTimer / LOCKOUT_TIME));
          const gripLockout = 0.3 + 0.7 * control;

          const rawSteerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
          const steerRate =
            rawSteerInput === 0 ? s.steerSmoothing * 1.5 : s.steerSmoothing;
          const steerStep = steerRate * dt;
          if (Math.abs(rawSteerInput - r.steerAngle) <= steerStep) {
            r.steerAngle = rawSteerInput;
          } else {
            r.steerAngle += Math.sign(rawSteerInput - r.steerAngle) * steerStep;
          }

          const handbrakeActive =
            input.handbrake && offWheels < 3 && effectivelyGrounded;
          const L = s.wheelBase;
          const speed01 = Math.max(
            0,
            Math.min(1, Math.abs(r.speedMps) / Math.max(12, baseTop))
          );
          let steerDeg =
            (s.minSteerDeg +
              (s.maxSteerDeg - s.minSteerDeg) * Math.pow(1 - speed01, 1.8)) *
            r.surfSteerMul;
          if (handbrakeActive) steerDeg *= 1.32;
          const steerRad = r.steerAngle * steerDeg * (Math.PI / 180);

          const rawLongAccel = Math.max(
            -24,
            Math.min(24, (r.speedMps - r.lastSpeedMps) / Math.max(0.008, dt))
          );
          r.lastSpeedMps = r.speedMps;
          r.smoothedLongAccel +=
            (rawLongAccel - r.smoothedLongAccel) * Math.min(1, dt * 14);
          const transfer = effectivelyGrounded
            ? Math.max(
                -0.09,
                Math.min(0.09, (r.smoothedLongAccel * s.comHeight) / (9.81 * L))
              )
            : 0;
          const frontLoad = Math.max(0.3, Math.min(0.7, s.frontWeight - transfer));
          const rearLoad = 1.0 - frontLoad;

          const targetPitchTransfer = !effectivelyGrounded
            ? 0
            : Math.max(-3.6, Math.min(3.6, transfer * 22.0));
          r.pitchTransferDeg +=
            (targetPitchTransfer - r.pitchTransferDeg) * Math.min(1, dt * 10);

          const effSpeedRatio = Math.max(
            0,
            Math.min(1, Math.abs(r.speedMps) / Math.max(12, activeTop))
          );
          const accelBySpeed = 1.0 - 0.78 * Math.pow(effSpeedRatio, 0.85);
          let totalDriveForce = 0;
          if (effectivelyGrounded && input.throttle) {
            const baseAccel =
              (r.nitroActive || r.boostTimer > 0
                ? s.acceleration * 1.52
                : s.acceleration) *
              draftBonus *
              r.surfAccelMul;
            const accel =
              baseAccel *
              (r.nitroActive ? Math.max(0.45, accelBySpeed) : accelBySpeed);
            totalDriveForce = accel * s.mass;
          }

          const frontDrive =
            s.drive === 'FWD'
              ? totalDriveForce
              : s.drive === 'AWD'
                ? totalDriveForce * s.awdFrontSplit
                : 0;
          const rearDrive = totalDriveForce - frontDrive;

          if (effectivelyGrounded) {
            const zCoM = L * (s.frontWeight - 0.5);
            const Iz = s.mass * (L * L + s.trackWidth * s.trackWidth) * 0.16;

            const computeAxle = (
              zOffset: number,
              isFront: boolean,
              steerAxleRad: number,
              load: number,
              driveForce: number,
              axleSurfGrip: number,
              u: number,
              v: number,
              w: number
            ) => {
              const hbMul = !isFront && handbrakeActive ? 0.35 : 1.0;
              const axleGrip =
                (isFront ? s.frontGrip : s.rearGrip) *
                axleSurfGrip *
                weatherGrip *
                r.dipCompression *
                gripLockout *
                hbMul;
              const curSpd01 = Math.min(1, Math.abs(u) / Math.max(12, baseTop));
              const aeroBonus = 1 + s.downforce * curSpd01 * 0.65;
              const tireLoad = 0.62 * load + 0.19;
              const budget = Math.max(
                200,
                axleGrip * tireLoad * s.mass * 9.81 * 3.7 * aeroBonus
              );
              const longUse = Math.min(1, Math.abs(driveForce) / budget);
              const latBudget =
                budget * Math.sqrt(Math.max(0.22, 1 - longUse * longUse * 0.7));
              const effDrive =
                Math.sign(driveForce) * Math.min(Math.abs(driveForce), budget);

              const lever = zOffset - zCoM;
              const velFwd = u;
              const velRight = v + w * lever;
              const cosS = Math.cos(steerAxleRad);
              const sinS = Math.sin(steerAxleRad);
              const vLat = -velFwd * sinS + velRight * cosS;
              const lowSpeedFade = Math.min(
                1,
                Math.hypot(velFwd, velRight) / 1.4
              );
              const latForce = Math.max(
                -latBudget,
                Math.min(latBudget, -vLat * s.mass * tireLoad * 16.0 * lowSpeedFade)
              );

              const fx = effDrive * cosS - latForce * sinS;
              const fy = effDrive * sinS + latForce * cosS;
              return { fx, fy, tz: lever * fy };
            };

            const subSteps = dt > 0.02 ? 3 : 2;
            const subDt = dt / subSteps;
            let u = r.speedMps;
            let v = r.lateralVel;
            let w = r.yawVel;

            for (let step = 0; step < subSteps; step++) {
              const frontF = computeAxle(
                +L * 0.5,
                true,
                steerRad,
                frontLoad,
                frontDrive,
                r.frontSurfGripMul,
                u,
                v,
                w
              );
              const rearF = computeAxle(
                -L * 0.5,
                false,
                0,
                rearLoad,
                rearDrive,
                r.rearSurfGripMul,
                u,
                v,
                w
              );

              let fxTotal = frontF.fx + rearF.fx;
              let fyTotal = frontF.fy + rearF.fy;
              let tzTotal = frontF.tz + rearF.tz;

              if (!input.throttle) {
                if (input.brake) {
                  if (u > 1) {
                    fxTotal -=
                      s.brakeDecel *
                      weatherBrake *
                      r.surfGripMul *
                      r.dipCompression *
                      s.mass;
                  } else if (u > -10) {
                    fxTotal -= 15 * s.mass;
                  }
                } else {
                  fxTotal -= u * 0.15 * s.mass;
                }
              }
              const overspeed = Math.max(0, Math.abs(u) - activeTop);
              if (overspeed > 0) {
                fxTotal -= Math.sign(u) * overspeed * 3.0 * s.mass;
              }
              if (Math.abs(u) > 2) {
                fxTotal -= 5.2 * Math.sin(slopeRad) * s.mass;
              }
              if (r.surfRollDrag > 0) {
                fxTotal -= u * r.surfRollDrag * s.mass;
              }
              fyTotal += -9.81 * bankSin * 0.85 * s.mass;

              const targetYawAssist = (u / L) * Math.tan(steerRad);
              const assistScale = handbrakeActive ? 0.18 : 1.0;
              tzTotal +=
                (targetYawAssist - w) *
                (4.4 + s.steerAssist * 5.0) *
                assistScale *
                control *
                Iz;

              u += (fxTotal / s.mass) * subDt;
              v += (fyTotal / s.mass) * subDt;
              w += (tzTotal / Iz) * subDt;
              w = Math.max(-2.8, Math.min(2.8, w));

              const dYaw = w * subDt;
              const prevU = u;
              const cosD = Math.cos(dYaw);
              const sinD = Math.sin(dYaw);
              u = prevU * cosD + v * sinD;
              v = -prevU * sinD + v * cosD;
              r.carYawRad += dYaw;
            }

            if (!input.throttle && !input.brake && Math.abs(u) < 0.25) u = 0;
            if (Math.abs(u) < 0.5 && Math.abs(v) < 0.2 && rawSteerInput === 0) {
              v *= 0.8;
              w *= 0.7;
            }

            r.speedMps = u;
            r.lateralVel = v;
            r.yawVel = w;
          } else {
            r.speedMps -= r.speedMps * 0.08 * dt;
            r.yawVel *= Math.exp(-2.8 * dt);
            r.carYawRad += r.yawVel * dt;
          }

          const targetAirPitch = !effectivelyGrounded
            ? Math.max(
                -18,
                Math.min(
                  18,
                  Math.atan2(r.verticalVel, Math.max(10, r.speedMps)) *
                    (180 / Math.PI)
                )
              )
            : sampleNow.slopeDeg;
          r.airPitchDeg +=
            (targetAirPitch - r.airPitchDeg) * Math.min(1, dt * 6.5);

          const naturalSlide =
            effectivelyGrounded &&
            Math.abs(r.lateralVel) > 4.2 &&
            Math.abs(r.speedMps) > 16;
          const isDriftingNow =
            (handbrakeActive &&
              Math.abs(r.speedMps) > 13 &&
              Math.abs(r.steerAngle) > 0.25) ||
            naturalSlide;
          r.isDrifting = isDriftingNow;
          if (isDriftingNow) {
            r.driftCharge = Math.min(1, r.driftCharge + s.boostPerSec * dt);
          } else if (r.driftCharge > 0.28) {
            const boostGain = s.boostImpulse * r.driftCharge;
            r.speedMps = Math.min(nitroTop, r.speedMps + boostGain);
            r.boostTimer = Math.max(r.boostTimer, 0.55 * r.driftCharge);
            boostFlashTimer = Math.max(boostFlashTimer, 0.55);
            r.driftCharge = 0;
          } else {
            r.driftCharge = 0;
          }

          const vProg =
            r.speedMps * Math.cos(r.carYawRad) -
            r.lateralVel * Math.sin(r.carYawRad);
          const vLane =
            r.speedMps * Math.sin(r.carYawRad) +
            r.lateralVel * Math.cos(r.carYawRad);
          r.raceProgress += vProg * dt;
          r.laneOffset += vLane * dt;

          const sampleAfterMove = sampleCircuitAtDistance(circuit, r.raceProgress);
          const roadBendRad =
            signedAngleDiff(sampleNow.bearing, sampleAfterMove.bearing) *
            (Math.PI / 180);
          r.carYawRad -= roadBendRad * (rawSteerInput === 0 ? 0.55 : 0.72);
          r.carYawRad = Math.max(-0.95, Math.min(0.95, r.carYawRad));

          r.stuckTimer =
            input.throttle && Math.abs(r.speedMps) < 0.6
              ? r.stuckTimer + dt
              : 0;
          if (r.stuckTimer > 2.5) {
            const currentLapBase = Math.max(0, r.lap - 1) * circuit.totalDist;
            r.raceProgress = currentLapBase + r.lastCheckpointDist;
            const resetSample = sampleCircuitAtDistance(circuit, r.raceProgress);
            r.laneOffset = 0;
            r.carYawRad = 0;
            r.yawVel = 0;
            r.lateralVel = 0;
            r.lastSpeedMps = 0;
            r.smoothedLongAccel = 0;
            r.pitchTransferDeg = 0;
            r.altitude = resetSample.worldY;
            r.verticalVel = 0;
            r.airTime = 0;
            r.lockoutTimer = 0;
            r.stuckTimer = 0;
          }

          const yawDeg = r.carYawRad * (180 / Math.PI);
          r.steerYaw += (yawDeg - r.steerYaw) * Math.min(1, dt * 14);
          const bumpRoll =
            effectivelyGrounded &&
            r.surfBumpiness > 0.05 &&
            Math.abs(r.speedMps) > 4
              ? Math.sin(elapsedMs * 0.045) * r.surfBumpiness * 1.4
              : 0;
          const layoutRollScale = (s.comHeight / 0.5) * (1.68 / s.trackWidth);
          const targetRoll = !effectivelyGrounded
            ? 0
            : Math.max(
                -7.0,
                Math.min(
                  7.0,
                  -r.yawVel * Math.abs(r.speedMps) * 0.11 * layoutRollScale +
                    bumpRoll
                )
              );
          r.bodyRoll += (targetRoll - r.bodyRoll) * Math.min(1, dt * 8.5);

          const distOnTrack =
            ((r.raceProgress % circuit.totalDist) + circuit.totalDist) %
            circuit.totalDist;
          for (const pad of circuit.boostPads) {
            if (
              effectivelyGrounded &&
              Math.abs(distOnTrack - pad.distMeters) < 9.5 &&
              Math.abs(r.laneOffset - pad.laneOffset) < 2.6
            ) {
              if (r.boostTimer < 0.8) {
                r.nitro = Math.min(100, r.nitro + 26);
                r.boostTimer = 1.15;
                boostFlashTimer = 0.85;
              }
            }
          }
        } else {
          // Bot AI racers
          const finishedMultiplier = r.finished ? 0.55 : 1.0;
          const deltaToPlayer = player.raceProgress - r.raceProgress;
          const rubberBand = r.isPlayer
            ? 1
            : Math.max(0.92, Math.min(1.07, 1 + deltaToPlayer / 950));
          const aiBankBonus = 1 + Math.min(0.2, Math.abs(sampleNow.bankDeg) * 0.012);
          const aiAxleGripAvg = (r.effStats.frontGrip + r.effStats.rearGrip) * 0.5;
          const aiDriveCaution =
            r.effStats.drive === 'FWD'
              ? 0.94
              : r.effStats.drive === 'AWD'
                ? 1.03
                : 1.0;
          const cornerLimit = Math.max(
            22,
            52 * aiAxleGripAvg * aiDriveCaution * aiBankBonus * r.cornerDiscipline -
              aheadCurvature * 22
          );
          let targetSpeed =
            r.effStats.maxSpeedMps *
            0.96 *
            r.basePace *
            rubberBand *
            finishedMultiplier;
          if (targetSpeed > cornerLimit) targetSpeed = cornerLimit;

          r.aiNitroCooldown -= dt;
          if (
            !r.finished &&
            !r.isPlayer &&
            aheadCurvature < 0.25 &&
            r.aiNitroCooldown <= 0 &&
            r.nitro > 35
          ) {
            r.nitroActive = true;
            r.nitro = Math.max(0, r.nitro - 25 * dt);
            targetSpeed *= 1.18;
            if (r.nitro <= 10) {
              r.nitroActive = false;
              r.aiNitroCooldown = 4 + Math.random() * 4;
            }
          } else {
            r.nitroActive = false;
            r.nitro = Math.min(100, r.nitro + 5.5 * dt);
          }

          if (r.speedMps < targetSpeed) {
            r.speedMps += r.effStats.acceleration * 0.72 * dt;
          } else {
            r.speedMps -= (r.speedMps - targetSpeed) * 2.5 * dt;
          }

          const aiMaxLane = localRoadHalfW - 1.2;
          r.aiLaneTimer -= dt;
          if (r.aiLaneTimer <= 0) {
            r.aiLaneTimer = 1.2 + Math.random() * 1.8;
            let blocked = false;
            for (const other of racers) {
              if (other.id === r.id) continue;
              const ahead = other.raceProgress - r.raceProgress;
              if (
                ahead > 0 &&
                ahead < 28 &&
                Math.abs(other.laneOffset - r.laneOffset) < 2.2
              ) {
                blocked = true;
                r.targetLaneOffset =
                  other.laneOffset > 0
                    ? Math.max(-aiMaxLane, other.laneOffset - 2.6)
                    : Math.min(aiMaxLane, other.laneOffset + 2.6);
                break;
              }
            }
            if (!blocked) {
              r.targetLaneOffset = (Math.random() - 0.5) * (aiMaxLane * 1.6);
            }
          }

          const laneDiff = r.targetLaneOffset - r.laneOffset;
          const aiLatVel = Math.max(-5.5, Math.min(5.5, laneDiff * 2.2));
          r.laneOffset += aiLatVel * dt;
          r.raceProgress += r.speedMps * dt;
          r.steerYaw += (aiLatVel * 1.6 - r.steerYaw) * Math.min(1, dt * 6);
          r.bodyRoll += (-aiLatVel * 0.45 - r.bodyRoll) * Math.min(1, dt * 6);

          const botDeckY =
            sampleNow.worldY +
            r.laneOffset * Math.sin((sampleNow.bankDeg * Math.PI) / 180);
          r.altitude = botDeckY;
          r.verticalVel = r.speedMps * Math.sin((sampleNow.slopeDeg * Math.PI) / 180);
          r.airTime = 0;
          r.airPitchDeg = sampleNow.slopeDeg;
        }

        // Guardrail Containment (analytic boundary, never tile raycasts)
        if (Math.abs(r.laneOffset) >= localCurbBarrierHalfW) {
          const wallSign = Math.sign(r.laneOffset);
          const inwardNormal = -wallSign;
          r.laneOffset = wallSign * localCurbBarrierHalfW;

          if (r.isPlayer) {
            const vIntoWall = Math.max(
              0,
              wallSign *
                (r.speedMps * Math.sin(r.carYawRad) +
                  r.lateralVel * Math.cos(r.carYawRad))
            );
            if (vIntoWall > 2.2 && r.lockoutTimer <= 0.05) {
              const headOn = Math.min(1, Math.abs(Math.sin(r.carYawRad)));
              const keepFrac = 0.94 + (0.52 - 0.94) * headOn;
              r.speedMps *= keepFrac;
              r.lateralVel = inwardNormal * Math.min(4.5, vIntoWall * 0.22);
              r.yawVel += inwardNormal * Math.min(2.1, vIntoWall * 0.14);
              r.lockoutTimer = LOCKOUT_TIME * Math.min(1, vIntoWall / 14);
              impactShakeTimer = 0.28;
              impactShakeAmp = Math.min(
                1.15,
                (vIntoWall / 12) * r.effStats.impactShakeMul
              );
            } else {
              r.laneOffset += inwardNormal * 4.0 * dt;
              r.speedMps = Math.max(0, r.speedMps - 3.0 * dt);
              if (Math.sign(r.carYawRad) === wallSign) {
                r.carYawRad *= Math.exp(-7.0 * dt);
              }
              if (Math.sign(r.lateralVel) === wallSign) {
                r.lateralVel *= 0.25;
              }
            }
          } else {
            r.lateralVel = 0;
            r.speedMps *= 1 - 0.45 * dt;
          }
        }

        // Curated / OSM Building Boundary Collision (strictly geometric footprints — no tile raycasts!)
        if (!r.finished) {
          const bSample = sampleCircuitAtDistance(circuit, r.raceProgress);
          const bCarPos = offsetLatLng(
            bSample,
            (bSample.bearing + 90) % 360,
            r.laneOffset
          );
          const bHeadingDeg = (bSample.bearing + r.steerYaw + 360) % 360;
          const isOffAsphalt = Math.abs(r.laneOffset) > bSample.halfWidth + 0.15;
          const bHit = checkCarBuildingCollision(
            buildingIndex,
            bCarPos.lat,
            bCarPos.lng,
            bSample.elevation + bSample.bridgeLift,
            1.65,
            bHeadingDeg,
            isOffAsphalt
          );
          if (bHit) {
            const bRad = (bSample.bearing * Math.PI) / 180;
            r.raceProgress +=
              bHit.pushEastM * Math.sin(bRad) + bHit.pushNorthM * Math.cos(bRad);
            r.laneOffset = Math.max(
              -localCurbBarrierHalfW,
              Math.min(
                localCurbBarrierHalfW,
                r.laneOffset +
                  bHit.pushEastM * Math.cos(bRad) -
                  bHit.pushNorthM * Math.sin(bRad)
              )
            );
            r.speedMps = 0;
            r.lateralVel = 0;
            r.yawVel *= 0.15;
            r.lastSpeedMps = 0;
            r.smoothedLongAccel = 0;
            r.boostTimer = 0;
            r.nitroActive = false;
            r.driftCharge = 0;
            r.lockoutTimer = LOCKOUT_TIME;
            if (r.isPlayer) {
              impactShakeTimer = 0.36;
              impactShakeAmp = Math.min(1.35, 1.15 * r.effStats.impactShakeMul);
              if (wallHitCooldown <= 0) {
                wallHits += 1;
                wallHitPenaltyMs += 2000;
                wallHitCooldown = 0.9;
                wallHitFlashTimer = 1.8;
                lastWallHitBuilding = bHit.buildingName;
              }
            }
          }
        }

        // Ordered Checkpoint & Lap Tracking
        if (r.raceProgress >= 0 && circuit.checkpoints.length > 0) {
          const distOnLap =
            ((r.raceProgress % circuit.totalDist) + circuit.totalDist) %
            circuit.totalDist;
          const prevOnLap =
            ((prevProgress % circuit.totalDist) + circuit.totalDist) %
            circuit.totalDist;
          const targetCp = circuit.checkpoints[r.nextCheckpointIdx];
          if (targetCp) {
            const cpDist = targetCp.distMeters;
            const crossedCp =
              targetCp.index === 0
                ? prevProgress > circuit.totalDist * 0.5 &&
                  (prevOnLap > distOnLap ||
                    (cpDist > 0 && prevOnLap < cpDist && distOnLap >= cpDist))
                : prevOnLap < cpDist && distOnLap >= cpDist;
            if (crossedCp) {
              r.lastCheckpointDist = cpDist;
              const nextIdx = (r.nextCheckpointIdx + 1) % circuit.checkpoints.length;
              if (r.isPlayer && !r.finished) {
                const sectorLabel =
                  targetCp.index === 0 ? 'Final Sector' : targetCp.name;
                currentLapSectors.push({
                  name: sectorLabel,
                  durationMs: Math.max(100, elapsedMs - currentSectorStartMs),
                });
                currentSectorStartMs = elapsedMs;
              }
              if (targetCp.index === 0 && !r.finished) {
                if (r.isPlayer && r.lap >= 1) {
                  finalizePlayerLapSplit(r.lap);
                }
                r.lap += 1;
              }
              r.nextCheckpointIdx = nextIdx;
            }
          }
        }

        if (!r.finished && r.raceProgress >= totalRaceDist) {
          r.finished = true;
          r.finishTimeMs = r.isPlayer ? elapsedMs + wallHitPenaltyMs : elapsedMs;
          if (r.isPlayer && !playerFinishedTriggered) {
            if (playerLapSplits.length < totalLaps) {
              if (
                circuit.checkpoints.length > 0 &&
                currentLapSectors.length < circuit.checkpoints.length
              ) {
                currentLapSectors.push({
                  name: 'Final Sector',
                  durationMs: Math.max(100, elapsedMs - currentSectorStartMs),
                });
                currentSectorStartMs = elapsedMs;
              }
              finalizePlayerLapSplit(Math.min(totalLaps, Math.max(1, r.lap)));
            }
            playerFinishedTriggered = true;
            onRaceFinish(buildSnapshot());
          }
        }
      }

      // Car-to-car collisions
      for (let i = 0; i < racers.length; i++) {
        for (let j = i + 1; j < racers.length; j++) {
          const a = racers[i];
          const b = racers[j];
          const dp = a.raceProgress - b.raceProgress;
          const dl = a.laneOffset - b.laneOffset;
          if (Math.abs(dp) < 4.5 && Math.abs(dl) < 2.2) {
            const pushSign = dl >= 0 ? 1 : -1;
            const overlap = 2.2 - Math.abs(dl);
            const ratioA = Math.min(1.5, Math.max(0.65, b.effStats.mass / a.effStats.mass));
            const ratioB = Math.min(1.5, Math.max(0.65, a.effStats.mass / b.effStats.mass));
            const totalShare = ratioA + ratioB;
            const aMaxWall =
              sampleCircuitAtDistance(circuit, a.raceProgress).halfWidth +
              shoulderWallOffset;
            const bMaxWall =
              sampleCircuitAtDistance(circuit, b.raceProgress).halfWidth +
              shoulderWallOffset;
            a.laneOffset = Math.max(
              -aMaxWall,
              Math.min(aMaxWall, a.laneOffset + pushSign * overlap * (ratioA / totalShare))
            );
            b.laneOffset = Math.max(
              -bMaxWall,
              Math.min(bMaxWall, b.laneOffset - pushSign * overlap * (ratioB / totalShare))
            );

            const relSpeed = Math.abs(a.speedMps - b.speedMps);
            const impactStrength = Math.max(relSpeed, overlap * 6);

            if (a.isPlayer && a.lockoutTimer <= 0.05) {
              a.lateralVel += pushSign * Math.min(4.8, impactStrength * 0.25 * ratioA);
              a.yawVel += pushSign * Math.min(1.6, impactStrength * 0.09 * ratioA);
              a.lockoutTimer =
                LOCKOUT_TIME * 0.7 * Math.min(1.2, (impactStrength / 14) * ratioA);
              impactShakeTimer = 0.22;
              impactShakeAmp = Math.min(
                1.1,
                (impactStrength / 14) * a.effStats.impactShakeMul
              );
            }
            if (b.isPlayer && b.lockoutTimer <= 0.05) {
              b.lateralVel -= pushSign * Math.min(4.8, impactStrength * 0.25 * ratioB);
              b.yawVel -= pushSign * Math.min(1.6, impactStrength * 0.09 * ratioB);
              b.lockoutTimer =
                LOCKOUT_TIME * 0.7 * Math.min(1.2, (impactStrength / 14) * ratioB);
              impactShakeTimer = 0.22;
              impactShakeAmp = Math.min(
                1.1,
                (impactStrength / 14) * b.effStats.impactShakeMul
              );
            }

            if (dp < 0 && a.speedMps > b.speedMps) {
              const totalMass = a.effStats.mass + b.effStats.mass;
              const avg =
                (a.speedMps * a.effStats.mass + b.speedMps * b.effStats.mass) /
                totalMass;
              a.speedMps = Math.max(avg, a.speedMps * (1 - 0.09 * ratioA));
              b.speedMps = Math.min(
                Math.max(68, b.effStats.nitroTopSpeedMps),
                b.speedMps + (a.speedMps - b.speedMps) * 0.22 * ratioB
              );
            } else if (dp > 0 && b.speedMps > a.speedMps) {
              const totalMass = a.effStats.mass + b.effStats.mass;
              const avg =
                (a.speedMps * a.effStats.mass + b.speedMps * b.effStats.mass) /
                totalMass;
              b.speedMps = Math.max(avg, b.speedMps * (1 - 0.09 * ratioB));
              a.speedMps = Math.min(
                Math.max(68, a.effStats.nitroTopSpeedMps),
                a.speedMps + (b.speedMps - a.speedMps) * 0.22 * ratioA
              );
            }
          }
        }
      }

      // Sync 3D car poses
      for (const r of racers) {
        updateRacerWorldPose(r);
      }

      applyStreetCamera(dt, false);

      if (now - lastHudEmitTime > 50) {
        lastHudEmitTime = now;
        onHudUpdate(buildSnapshot());
      }
    } else {
      // Gentle lobby idle camera / atmosphere update
      applyStreetCamera(dt, false);
    }

    syncSceneAtmosphere(getTimeDarkness());

    renderer.render(scene, camera);

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      rafId = requestAnimationFrame(tick);
    }
  };

  rafId = requestAnimationFrame(tick);

  return {
    destroy: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(rafId);
      window.removeEventListener('resize', handleResize);
      engineAudio.destroy();
      clearValidationGizmos();
      for (const r of racers) {
        scene.remove(r.root);
        disposeObjectTree(r.root);
      }
      racers.length = 0;

      scene.remove(osmScenery.group);
      osmScenery.dispose();

      scene.remove(trackVisuals.root);
      trackVisuals.dispose();
      roadMaterials.dispose();
      corridorMask.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
    startCountdownState: () => {
      isRacing = false;
      isCountdown = true;
      isPaused = false;
      engineAudio.unlock();
      engineAudio.setPaused(false);
      applyStreetCamera(0.016, true);
      onHudUpdate(buildSnapshot());
    },
    startRace: () => {
      isRacing = true;
      isCountdown = false;
      isPaused = false;
      elapsedMs = 0;
      currentLapStartMs = 0;
      currentSectorStartMs = 0;
      currentLapPeakSpeedKmh = 0;
      currentLapSectors = [];
      playerLapSplits.length = 0;
      bestLapMs = null;
      wallHits = 0;
      wallHitPenaltyMs = 0;
      wallHitFlashTimer = 0;
      wallHitCooldown = 0;
      lastWallHitBuilding = null;
      engineAudio.unlock();
      engineAudio.setPaused(false);
      onHudUpdate(buildSnapshot());
    },
    setPaused: (paused: boolean) => {
      isPaused = paused;
      engineAudio.setPaused(paused);
    },
    setMuted: (muted: boolean) => {
      engineAudio.setMuted(muted);
    },
    unlockAudio: () => {
      engineAudio.unlock();
    },
    setCameraView: (view: CameraViewMode) => {
      cameraView = view;
      applyStreetCamera(0.016, true);
      onHudUpdate(buildSnapshot());
    },
    setWeather: (nextWeather: WeatherCondition) => {
      weather = nextWeather;
      onHudUpdate(buildSnapshot());
    },
    setTimeOfDay: (mode: TimeOfDayMode) => {
      timeOfDayMode = mode;
      syncSceneAtmosphere(getTimeDarkness());
      onHudUpdate(buildSnapshot());
    },
    setInput: (partial: Partial<RaceInputState>) => {
      const hadLookBehind = input.lookBehind;
      Object.assign(input, partial);
      if (partial.lookBehind !== undefined && partial.lookBehind !== hadLookBehind) {
        applyStreetCamera(0.016, true);
        onHudUpdate(buildSnapshot());
      }
      if (
        partial.throttle ||
        partial.brake ||
        partial.left ||
        partial.right ||
        partial.nitro
      ) {
        engineAudio.unlock();
      }
    },
    snapCameraToGrid: () => {
      applyStreetCamera(0.016, true);
    },
    validateCorridor: () => runCorridorValidation(),
    setShowValidationGizmos: (show: boolean) => renderValidationGizmos(show),
  };
}
