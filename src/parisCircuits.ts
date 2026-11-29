/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import {
  LatLngPoint,
  haversineMeters,
  computeBearing,
  signedAngleDiff,
  lerpAngle,
} from './utils';
import { latLngAltToWorld, mslToEllipsoidAlt, worldToLatLngAlt } from './geoFrame';

export type CarArchetype =
  | 'Balanced'
  | 'Speedster'
  | 'Grip Racer'
  | 'Drifter'
  | 'Rally'
  | 'Heavy';

export type DriveLayout = 'FWD' | 'RWD' | 'AWD';

export interface CarStats {
  archetype: CarArchetype;
  layoutLabel: string;
  tagline: string;
  drive: DriveLayout;
  wheelBase: number; // meters between front & rear axles
  trackWidth: number; // meters between left & right wheels (sets 4-wheel probes)
  frontWeight: number; // 0.3..0.7 static front axle weight share (0.62 = front-heavy, 0.42 = mid-engine)
  comHeight: number; // meters (<= 0.60, drives longitudinal weight transfer & dive/squat/roll)
  frontGrip: number; // front axle tire/aero grip multiplier
  rearGrip: number; // rear axle tire/aero grip multiplier
  awdFrontSplit: number; // AWD only: share of drive torque sent to front axle (0..1)
  maxSpeedMps: number;
  nitroTopSpeedMps: number;
  acceleration: number;
  brakeDecel: number;
  maxSteerDeg: number;
  minSteerDeg: number;
  steerSmoothing: number;
  steerAssist: number; // 0..1 small yaw-stabilizing forgiveness torque
  grip: number; // baseline chassis grip scalar
  driftGrip: number; // legacy reference (handbrake reduces rearGrip to 0.35x)
  downforce: number; // aero hold over crests & banked corners
  boostPerSec: number; // drift boost charge rate
  boostImpulse: number; // m/s burst on drift release
  mass: number; // kg
  offRoadPenalty: number; // 0..1 (1 = normal grass penalty, 0.48 = rally)
  enginePitchMul: number; // per-car engine note pitch factor
  impactShakeMul: number; // heavy cars shake camera harder on impact
}

export interface CarUpgrades {
  engine: number; // 0..1
  tires: number; // 0..1
  handling: number; // 0..1
}

export interface CarSpec {
  id: string;
  name: string;
  team: string;
  accentHex: string;
  modelUrl: string;
  stats: CarStats;
  nitroBonus: number;
}

/**
 * Returns -1 (strong understeer) .. 0 (neutral) .. +1 (strong oversteer)
 * derived directly from weight balance, drive layout, and front/rear axle grip.
 */
export function computeCarBalanceScore(stats: CarStats): number {
  const gripBias = (stats.frontGrip - stats.rearGrip) * 2.2;
  const weightBias = (0.52 - stats.frontWeight) * 2.4;
  const driveBias =
    stats.drive === 'FWD' ? -0.32 : stats.drive === 'RWD' ? 0.22 : -0.06;
  const wbBias = (2.65 - stats.wheelBase) * 0.28;
  return Math.max(-1, Math.min(1, gripBias + weightBias + driveBias + wbBias));
}

export function resolveCarStats(
  stats: CarStats,
  upgrades?: CarUpgrades
): CarStats {
  const eng = Math.max(0, Math.min(1, upgrades?.engine ?? 0));
  const tir = Math.max(0, Math.min(1, upgrades?.tires ?? 0));
  const hnd = Math.max(0, Math.min(1, upgrades?.handling ?? 0));
  return {
    ...stats,
    maxSpeedMps: stats.maxSpeedMps * (1 + 0.08 * eng),
    nitroTopSpeedMps: stats.nitroTopSpeedMps * (1 + 0.07 * eng),
    acceleration: stats.acceleration * (1 + 0.25 * eng),
    grip: stats.grip * (1 + 0.2 * tir),
    frontGrip: stats.frontGrip * (1 + 0.14 * tir),
    rearGrip: stats.rearGrip * (1 + 0.14 * tir),
    driftGrip: stats.driftGrip * (1 + 0.1 * tir),
    downforce: stats.downforce * (1 + 0.14 * hnd + 0.08 * tir),
    offRoadPenalty: Math.max(0.22, stats.offRoadPenalty * (1 - 0.24 * tir)),
    maxSteerDeg: stats.maxSteerDeg * (1 + 0.14 * hnd),
    minSteerDeg: stats.minSteerDeg * (1 + 0.1 * hnd),
    steerSmoothing: stats.steerSmoothing * (1 + 0.18 * hnd),
    steerAssist: Math.min(0.95, stats.steerAssist + 0.12 * hnd),
  };
}

export const PARIS_CARS: CarSpec[] = [
  {
    id: 'crimson',
    name: 'Scuderia Rouge',
    team: 'Écurie Étoile',
    accentHex: '#EF4444',
    modelUrl: '/models/car_crimson.glb',
    nitroBonus: 1.0,
    stats: {
      archetype: 'Balanced',
      layoutLabel: 'RWD Coupe',
      tagline: 'Neutral 52/48 RWD coupe — poised corners, clean power oversteer',
      drive: 'RWD',
      wheelBase: 2.6,
      trackWidth: 1.68,
      frontWeight: 0.52,
      comHeight: 0.48,
      frontGrip: 1.02,
      rearGrip: 1.0,
      awdFrontSplit: 0.0,
      maxSpeedMps: 54.0,
      nitroTopSpeedMps: 69.5,
      acceleration: 29.0,
      brakeDecel: 44.0,
      maxSteerDeg: 22.5,
      minSteerDeg: 2.1,
      steerSmoothing: 7.4,
      steerAssist: 0.62,
      grip: 12.2,
      driftGrip: 3.1,
      downforce: 0.62,
      boostPerSec: 0.6,
      boostImpulse: 7.8,
      mass: 1250,
      offRoadPenalty: 1.0,
      enginePitchMul: 1.0,
      impactShakeMul: 1.0,
    },
  },
  {
    id: 'orange',
    name: 'Soleil GT',
    team: 'Bastille Racing',
    accentHex: '#F97316',
    modelUrl: '/models/car_orange.glb',
    nitroBonus: 1.03,
    stats: {
      archetype: 'Speedster',
      layoutLabel: 'Mid-Engine RWD',
      tagline: '42% light-nose mid-engine missile — razor turn-in, rotates on lift',
      drive: 'RWD',
      wheelBase: 2.5,
      trackWidth: 1.76,
      frontWeight: 0.42,
      comHeight: 0.4,
      frontGrip: 1.12,
      rearGrip: 1.05,
      awdFrontSplit: 0.0,
      maxSpeedMps: 58.2,
      nitroTopSpeedMps: 74.0,
      acceleration: 26.8,
      brakeDecel: 41.5,
      maxSteerDeg: 21.5,
      minSteerDeg: 1.95,
      steerSmoothing: 7.6,
      steerAssist: 0.46,
      grip: 11.4,
      driftGrip: 2.6,
      downforce: 0.68,
      boostPerSec: 0.56,
      boostImpulse: 7.4,
      mass: 1280,
      offRoadPenalty: 1.0,
      enginePitchMul: 1.12,
      impactShakeMul: 0.96,
    },
  },
  {
    id: 'cobalt',
    name: 'Bleu de France',
    team: 'Alpine Atelier',
    accentHex: '#3B82F6',
    modelUrl: '/models/car_cobalt.glb',
    nitroBonus: 1.01,
    stats: {
      archetype: 'Grip Racer',
      layoutLabel: 'FWD Hot Hatch',
      tagline: '62/38 front-drive hatch — rock-steady brakes, tightens off-throttle',
      drive: 'FWD',
      wheelBase: 2.5,
      trackWidth: 1.6,
      frontWeight: 0.62,
      comHeight: 0.52,
      frontGrip: 1.04,
      rearGrip: 0.94,
      awdFrontSplit: 1.0,
      maxSpeedMps: 52.8,
      nitroTopSpeedMps: 68.0,
      acceleration: 29.2,
      brakeDecel: 47.0,
      maxSteerDeg: 24.5,
      minSteerDeg: 2.35,
      steerSmoothing: 8.4,
      steerAssist: 0.72,
      grip: 13.8,
      driftGrip: 3.6,
      downforce: 0.78,
      boostPerSec: 0.52,
      boostImpulse: 6.8,
      mass: 1100,
      offRoadPenalty: 0.95,
      enginePitchMul: 1.06,
      impactShakeMul: 0.92,
    },
  },
  {
    id: 'emerald',
    name: 'Vert Concorde',
    team: 'Seine Motorsport',
    accentHex: '#10B981',
    modelUrl: '/models/car_emerald.glb',
    nitroBonus: 1.07,
    stats: {
      archetype: 'Drifter',
      layoutLabel: 'Drift-Spec RWD',
      tagline: 'Low rear bias & crisp front bite — breaks tail loose on demand',
      drive: 'RWD',
      wheelBase: 2.6,
      trackWidth: 1.66,
      frontWeight: 0.54,
      comHeight: 0.5,
      frontGrip: 1.06,
      rearGrip: 0.87,
      awdFrontSplit: 0.0,
      maxSpeedMps: 54.0,
      nitroTopSpeedMps: 70.0,
      acceleration: 29.6,
      brakeDecel: 42.5,
      maxSteerDeg: 25.5,
      minSteerDeg: 2.3,
      steerSmoothing: 8.0,
      steerAssist: 0.36,
      grip: 11.2,
      driftGrip: 1.85,
      downforce: 0.5,
      boostPerSec: 0.88,
      boostImpulse: 10.2,
      mass: 1160,
      offRoadPenalty: 0.9,
      enginePitchMul: 1.04,
      impactShakeMul: 0.95,
    },
  },
  {
    id: 'taxi',
    name: 'Parisien Taxi',
    team: 'Rive Gauche',
    accentHex: '#FACC15',
    modelUrl: '/models/car_taxi.glb',
    nitroBonus: 1.02,
    stats: {
      archetype: 'Rally',
      layoutLabel: 'AWD Rally (40/60)',
      tagline: 'All-wheel 40/60 split — planted corner exits, shrugs off grass',
      drive: 'AWD',
      wheelBase: 2.62,
      trackWidth: 1.68,
      frontWeight: 0.55,
      comHeight: 0.58,
      frontGrip: 1.02,
      rearGrip: 1.02,
      awdFrontSplit: 0.4,
      maxSpeedMps: 51.0,
      nitroTopSpeedMps: 66.5,
      acceleration: 33.4,
      brakeDecel: 45.0,
      maxSteerDeg: 23.5,
      minSteerDeg: 2.2,
      steerSmoothing: 7.8,
      steerAssist: 0.68,
      grip: 12.0,
      driftGrip: 2.9,
      downforce: 0.58,
      boostPerSec: 0.64,
      boostImpulse: 8.0,
      mass: 1300,
      offRoadPenalty: 0.48,
      enginePitchMul: 0.93,
      impactShakeMul: 1.08,
    },
  },
  {
    id: 'pearl',
    name: 'Blanc Nacré',
    team: 'Vendôme Club',
    accentHex: '#E2E8F0',
    modelUrl: '/models/car_pearl.glb',
    nitroBonus: 0.99,
    stats: {
      archetype: 'Heavy',
      layoutLabel: 'Muscle RWD (3.0m)',
      tagline: 'Long 3.0m wheelbase muscle cruiser — massive weight, easy burnouts',
      drive: 'RWD',
      wheelBase: 3.0,
      trackWidth: 1.82,
      frontWeight: 0.56,
      comHeight: 0.55,
      frontGrip: 0.95,
      rearGrip: 0.85,
      awdFrontSplit: 0.0,
      maxSpeedMps: 53.5,
      nitroTopSpeedMps: 68.5,
      acceleration: 27.6,
      brakeDecel: 42.0,
      maxSteerDeg: 19.8,
      minSteerDeg: 1.85,
      steerSmoothing: 6.5,
      steerAssist: 0.74,
      grip: 12.6,
      driftGrip: 3.0,
      downforce: 0.74,
      boostPerSec: 0.56,
      boostImpulse: 7.2,
      mass: 1700,
      offRoadPenalty: 0.82,
      enginePitchMul: 0.84,
      impactShakeMul: 1.38,
    },
  },
];

export interface BotDriverProfile {
  id: string;
  name: string;
  shortName: string;
  basePace: number;
  aggression: number;
  cornerDiscipline: number;
}

export const BOT_DRIVERS: BotDriverProfile[] = [
  {
    id: 'bot-1',
    name: 'Julien Moreau',
    shortName: 'J. Moreau',
    basePace: 0.99,
    aggression: 0.9,
    cornerDiscipline: 0.92,
  },
  {
    id: 'bot-2',
    name: 'Camille Laurent',
    shortName: 'C. Laurent',
    basePace: 0.97,
    aggression: 0.72,
    cornerDiscipline: 0.98,
  },
  {
    id: 'bot-3',
    name: 'Lucas Vasseur',
    shortName: 'L. Vasseur',
    basePace: 0.955,
    aggression: 0.85,
    cornerDiscipline: 0.86,
  },
  {
    id: 'bot-4',
    name: 'Chloé Dubois',
    shortName: 'C. Dubois',
    basePace: 0.935,
    aggression: 0.55,
    cornerDiscipline: 0.94,
  },
  {
    id: 'bot-5',
    name: 'Marcel Petit',
    shortName: 'M. Petit',
    basePace: 0.915,
    aggression: 0.65,
    cornerDiscipline: 0.88,
  },
];

export interface CircuitCheckpointDef {
  name: string;
  lat: number;
  lng: number;
}

export interface ParisCircuitConfig {
  id: string;
  name: string;
  subtitle: string;
  defaultLaps: number;
  roadHalfWidthMeters: number; // 12m road -> 6.0m half-width
  kerbWidthMeters: number; // striped red/white kerb width outside asphalt
  shoulderWidthMeters: number; // drivable off-road grass/gravel verge outside kerb
  wallOffsetMeters: number; // gap between shoulder outer edge and track wall
  curbBarrierHalfWidthMeters: number; // inner face of track wall
  controlPoints: LatLngPoint[]; // Flat closed Catmull-Rom spline control points
  checkpoints: CircuitCheckpointDef[];
}

export const PARIS_CIRCUITS: ParisCircuitConfig[] = [
  {
    id: 'champs-elysees-gp',
    name: 'Concorde & Eiffel GP',
    subtitle: 'Champs-Élysées · Place de l’Alma · Under Eiffel Tower · Invalides · Concorde',
    defaultLaps: 2,
    roadHalfWidthMeters: 6.0,
    kerbWidthMeters: 0.75,
    shoulderWidthMeters: 1.35,
    wallOffsetMeters: 0.25,
    curbBarrierHalfWidthMeters: 8.35,
    controlPoints: [
      { lat: 48.86638, lng: 2.31829 }, // 0: Champs-Élysées Start/Finish (Concorde end)
      { lat: 48.86744, lng: 2.31497 }, // 1: Champs-Élysées / Grand Palais
      { lat: 48.86832, lng: 2.31220 }, // 2: Champs-Élysées Mid
      { lat: 48.86922, lng: 2.30913 }, // 3: Rond-Point des Champs-Élysées
      { lat: 48.86843, lng: 2.30905 }, // 4: Avenue Montaigne North
      { lat: 48.86710, lng: 2.30648 }, // 5: Avenue Montaigne Mid
      { lat: 48.86588, lng: 2.30414 }, // 6: Avenue Montaigne South
      { lat: 48.86433, lng: 2.30097 }, // 7: Place de l'Alma
      { lat: 48.86361, lng: 2.29744 }, // 8: Avenue de New York East
      { lat: 48.86255, lng: 2.29386 }, // 9: Avenue de New York Mid
      { lat: 48.86065, lng: 2.29182 }, // 10: Pont d'Iéna North Approach
      { lat: 48.85995, lng: 2.29268 }, // 11: Pont d'Iéna Bridge
      { lat: 48.85915, lng: 2.29356 }, // 12: Pont d'Iéna South
      { lat: 48.85837, lng: 2.29448 }, // 13: Under Eiffel Tower Center Archway
      { lat: 48.85735, lng: 2.29568 }, // 14: Champ de Mars North
      { lat: 48.85610, lng: 2.29715 }, // 15: Champ de Mars Center
      { lat: 48.85485, lng: 2.29862 }, // 16: Champ de Mars South
      { lat: 48.85355, lng: 2.29995 }, // 17: Place Jacques Rueff
      { lat: 48.85248, lng: 2.30167 }, // 18: Place de l'École Militaire
      { lat: 48.85373, lng: 2.30465 }, // 19: Avenue de Tourville West
      { lat: 48.85412, lng: 2.30845 }, // 20: Avenue de Tourville Mid
      { lat: 48.85380, lng: 2.31267 }, // 21: Invalides South
      { lat: 48.85598, lng: 2.31300 }, // 22: Avenue du Maréchal Gallieni
      { lat: 48.85879, lng: 2.31314 }, // 23: Esplanade des Invalides Mid
      { lat: 48.86160, lng: 2.31330 }, // 24: Esplanade des Invalides North
      { lat: 48.86270, lng: 2.31340 }, // 25: Quai d'Orsay Corner
      { lat: 48.86290, lng: 2.31690 }, // 26: Quai d'Orsay East
      { lat: 48.86340, lng: 2.31961 }, // 27: Pont de la Concorde South
      { lat: 48.86425, lng: 2.32041 }, // 28: Pont de la Concorde North
      { lat: 48.86571, lng: 2.32061 }, // 29: Place de la Concorde (clear of Obelisk)
    ],
    checkpoints: [
      { name: 'Champs-Élysées', lat: 48.86638, lng: 2.31829 },
      { name: 'Place de l’Alma', lat: 48.86433, lng: 2.30097 },
      { name: 'Tour Eiffel · Archway', lat: 48.85837, lng: 2.29448 },
      { name: 'École Militaire', lat: 48.85248, lng: 2.30167 },
      { name: 'Esplanade des Invalides', lat: 48.85879, lng: 2.31314 },
      { name: 'Pont de la Concorde', lat: 48.86340, lng: 2.31961 },
    ],
  },
  {
    id: 'louvre-seine-sprint',
    name: 'Louvre & Tuileries Seine GP',
    subtitle: 'Quai du Louvre · Île Saint-Louis · Musée d’Orsay · Concorde · Rivoli',
    defaultLaps: 2,
    roadHalfWidthMeters: 5.8,
    kerbWidthMeters: 0.75,
    shoulderWidthMeters: 1.3,
    wallOffsetMeters: 0.25,
    curbBarrierHalfWidthMeters: 8.1,
    controlPoints: [
      { lat: 48.86003, lng: 2.33373 }, // 0: Quai François Mitterrand / Louvre Start
      { lat: 48.85918, lng: 2.33847 }, // 1: Quai du Louvre / Pont Neuf
      { lat: 48.85796, lng: 2.34438 }, // 2: Quai de la Mégisserie
      { lat: 48.85678, lng: 2.34873 }, // 3: Quai de Gesvres / Châtelet
      { lat: 48.85551, lng: 2.35219 }, // 4: Quai de l'Hôtel de Ville
      { lat: 48.85442, lng: 2.35485 }, // 5: Quai des Célestins
      { lat: 48.85295, lng: 2.35960 }, // 6: Pont de Sully North
      { lat: 48.85130, lng: 2.35860 }, // 7: Pont de Sully Center Span
      { lat: 48.84925, lng: 2.35760 }, // 8: Quai Saint-Bernard / Sully South
      { lat: 48.85057, lng: 2.35304 }, // 9: Quai de la Tournelle
      { lat: 48.85230, lng: 2.34836 }, // 10: Quai de Montebello
      { lat: 48.85370, lng: 2.34456 }, // 11: Quai Saint-Michel
      { lat: 48.85522, lng: 2.34165 }, // 12: Quai des Grands Augustins
      { lat: 48.85716, lng: 2.33862 }, // 13: Quai de Conti
      { lat: 48.85817, lng: 2.33367 }, // 14: Quai Malaquais
      { lat: 48.85955, lng: 2.32820 }, // 15: Quai Anatole France / Musée d'Orsay
      { lat: 48.86107, lng: 2.32433 }, // 16: Quai Anatole France West
      { lat: 48.86233, lng: 2.32011 }, // 17: Pont de la Concorde Approach
      { lat: 48.86340, lng: 2.31961 }, // 18: Pont de la Concorde Mid
      { lat: 48.86425, lng: 2.32041 }, // 19: Place de la Concorde South
      { lat: 48.86522, lng: 2.32048 }, // 20: Place de la Concorde North
      { lat: 48.86581, lng: 2.32589 }, // 21: Rue de Rivoli West
      { lat: 48.86455, lng: 2.32980 }, // 22: Rue de Rivoli / Tuileries
      { lat: 48.86301, lng: 2.33155 }, // 23: Avenue du Général Lemonnier
      { lat: 48.86162, lng: 2.33055 }, // 24: Quai des Tuileries Entry
    ],
    checkpoints: [
      { name: 'Quai du Louvre', lat: 48.86003, lng: 2.33373 },
      { name: 'Place du Châtelet', lat: 48.85678, lng: 2.34873 },
      { name: 'Pont de Sully', lat: 48.85130, lng: 2.35860 },
      { name: 'Quai de Conti', lat: 48.85716, lng: 2.33862 },
      { name: 'Musée d’Orsay', lat: 48.85955, lng: 2.32820 },
    ],
  },
  {
    id: 'eiffel-trocadero-gp',
    name: 'Eiffel Tower & Trocadéro GP',
    subtitle: 'Pont d’Iéna · Under Eiffel Tower · Suffren Hills · Bir-Hakeim · Trocadéro',
    defaultLaps: 3,
    roadHalfWidthMeters: 6.2, // Clean 12.4m avenues narrowing to 10.8m on bridges & Suffren
    kerbWidthMeters: 0.75,
    shoulderWidthMeters: 1.25,
    wallOffsetMeters: 0.25,
    curbBarrierHalfWidthMeters: 8.45,
    controlPoints: [
      { lat: 48.85995, lng: 2.29268 }, // 0: Pont d'Iéna NW Start/Finish (facing straight at Eiffel Tower)
      { lat: 48.85915, lng: 2.29356 }, // 1: Pont d'Iéna SE
      { lat: 48.85837, lng: 2.29448 }, // 2: Under Eiffel Tower Center Archway (low ground level!)
      { lat: 48.85735, lng: 2.29568 }, // 3: Champ de Mars North Promenade
      { lat: 48.85610, lng: 2.29715 }, // 4: Champ de Mars Center Promenade
      { lat: 48.85485, lng: 2.29862 }, // 5: Champ de Mars South Promenade
      { lat: 48.85355, lng: 2.29995 }, // 6: Place Jacques Rueff
      { lat: 48.85264, lng: 2.29863 }, // 7: Avenue de la Motte-Picquet / Suffren
      { lat: 48.85369, lng: 2.29695 }, // 8: Avenue de Suffren South
      { lat: 48.85485, lng: 2.29515 }, // 9: Avenue de Suffren Mid
      { lat: 48.85609, lng: 2.29321 }, // 10: Avenue de Suffren North
      { lat: 48.85742, lng: 2.29111 }, // 11: Quai Jacques Chirac / Suffren
      { lat: 48.85650, lng: 2.28960 }, // 12: Quai Jacques Chirac SW
      { lat: 48.85552, lng: 2.28800 }, // 13: Pont de Bir-Hakeim Approach
      { lat: 48.85663, lng: 2.28677 }, // 14: Pont de Bir-Hakeim South Span
      { lat: 48.85779, lng: 2.28561 }, // 15: Pont de Bir-Hakeim North / Square Alboni
      { lat: 48.85859, lng: 2.28453 }, // 16: Passy / Avenue du Président Kennedy
      { lat: 48.85924, lng: 2.28502 }, // 17: Boulevard Delessert
      { lat: 48.86037, lng: 2.28587 }, // 18: Rue Benjamin Franklin
      { lat: 48.86133, lng: 2.28659 }, // 19: Avenue Paul Doumer South
      { lat: 48.86219, lng: 2.28693 }, // 20: Avenue Paul Doumer North
      { lat: 48.86282, lng: 2.28760 }, // 21: Place du Trocadéro West
      { lat: 48.86310, lng: 2.28811 }, // 22: Place du Trocadéro North
      { lat: 48.86374, lng: 2.29052 }, // 23: Avenue du Président Wilson West
      { lat: 48.86336, lng: 2.29127 }, // 24: Avenue du Président Wilson Mid
      { lat: 48.86263, lng: 2.29241 }, // 25: Avenue du Président Wilson East
      { lat: 48.86221, lng: 2.29304 }, // 26: Avenue Albert de Mun North
      { lat: 48.86142, lng: 2.29219 }, // 27: Avenue Albert de Mun Mid
      { lat: 48.86095, lng: 2.29161 }, // 28: Avenue de New York / Pont d'Iéna Approach
    ],
    checkpoints: [
      { name: 'Pont d’Iéna', lat: 48.85995, lng: 2.29268 },
      { name: 'Tour Eiffel · Archway', lat: 48.85837, lng: 2.29448 },
      { name: 'Avenue de Suffren', lat: 48.85485, lng: 2.29515 },
      { name: 'Pont de Bir-Hakeim', lat: 48.85663, lng: 2.28677 },
      { name: 'Place du Trocadéro', lat: 48.86310, lng: 2.28811 },
    ],
  },
];

export interface RouteVertex {
  lat: number;
  lng: number;
  elevation: number; // orthometric / MSL ground reference (m)
  bridgeLift: number; // deck offset above ground reference (m)
  worldX: number; // Three.js local world X (ReorientationPlugin frame)
  worldY: number; // Three.js local world Y (road centerline Y)
  worldZ: number; // Three.js local world Z
  tileGroundY: number | null; // Raw/smoothed baked tile surface Y in Three.js world space
  halfWidth: number; // local asphalt half-width
  bankDeg: number; // road roll banking in degrees
  isTunnel: boolean;
  isJumpZone: boolean;
  smoothedBearing: number;
  curvature: number; // degrees per meter ahead
}

export interface TurnCallout {
  distMeters: number;
  instruction: string;
  maneuver: string;
}

export interface BoostPad {
  id: string;
  distMeters: number;
  laneOffset: number;
  pos: LatLngPoint;
  elevation: number;
  bearing: number;
}

export interface CheckpointLocation {
  index: number;
  name: string;
  distMeters: number;
  pos: LatLngPoint;
  elevation: number;
  bearing: number;
}

export interface LoadedParisCircuit {
  config: ParisCircuitConfig;
  points: RouteVertex[];
  cumDist: number[];
  totalDist: number;
  heightsBaked: boolean;
  heightsBakedFromTiles: boolean;
  bakedTileHitCount: number;
  turnCallouts: TurnCallout[];
  boostPads: BoostPad[];
  checkpoints: CheckpointLocation[];
  minimapSvgPath: string;
  minimapBounds: {
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  };
}

const circuitCache = new globalThis.Map<string, LoadedParisCircuit>();
const pendingCircuitLoads = new globalThis.Map<
  string,
  Promise<LoadedParisCircuit | null>
>();

function catmullRom1D(a: number, b: number, c: number, d: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * b +
      (-a + c) * t +
      (2 * a - 5 * b + 4 * c - d) * t2 +
      (-a + 3 * b - 3 * c + d) * t3)
  );
}

/**
 * Generates a closed, uniform-arc-length Catmull-Rom spline on the flat XZ plane (y = 0)
 * anchored in Paris GPS coordinates.
 */
function buildFlatSplineVertices(
  controlPoints: LatLngPoint[],
  samplesPerSegment = 16,
  targetStepMeters = 9.0
): LatLngPoint[] {
  const n = controlPoints.length;
  let refLat = 0;
  let refLng = 0;
  for (const cp of controlPoints) {
    refLat += cp.lat;
    refLng += cp.lng;
  }
  refLat /= n;
  refLng /= n;

  const metersPerLat = 111320;
  const metersPerLng = 111320 * Math.cos((refLat * Math.PI) / 180);

  const flatPts = controlPoints.map((cp) => ({
    x: (cp.lng - refLng) * metersPerLng,
    z: (cp.lat - refLat) * metersPerLat,
  }));

  // Dense Catmull-Rom sampling on XZ plane
  const dense: { x: number; z: number }[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = flatPts[(i - 1 + n) % n];
    const p1 = flatPts[i];
    const p2 = flatPts[(i + 1) % n];
    const p3 = flatPts[(i + 2) % n];
    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      dense.push({
        x: catmullRom1D(p0.x, p1.x, p2.x, p3.x, t),
        z: catmullRom1D(p0.z, p1.z, p2.z, p3.z, t),
      });
    }
  }

  // Compute cumulative arc length around closed spline
  const m = dense.length;
  const arc: number[] = [0];
  let total = 0;
  for (let i = 1; i <= m; i++) {
    const prev = dense[i - 1];
    const curr = dense[i % m];
    total += Math.hypot(curr.x - prev.x, curr.z - prev.z);
    arc.push(total);
  }

  // Uniform arc-length resampling for clean road quads, kerbs, and walls
  const numUniform = Math.max(48, Math.round(total / targetStepMeters));
  const uniform: LatLngPoint[] = [];
  let cursor = 0;
  for (let k = 0; k < numUniform; k++) {
    const targetD = (k / numUniform) * total;
    while (cursor < m - 1 && arc[cursor + 1] < targetD) {
      cursor++;
    }
    const segLen = Math.max(0.001, arc[cursor + 1] - arc[cursor]);
    const alpha = Math.max(0, Math.min(1, (targetD - arc[cursor]) / segLen));
    const pA = dense[cursor];
    const pB = dense[(cursor + 1) % m];
    const ux = pA.x + (pB.x - pA.x) * alpha;
    const uz = pA.z + (pB.z - pA.z) * alpha;
    uniform.push({
      lat: refLat + uz / metersPerLat,
      lng: refLng + ux / metersPerLng,
    });
  }

  return uniform;
}

function sampleCircuitBaseAtDistance(
  circuit: LoadedParisCircuit,
  distMeters: number
): {
  lat: number;
  lng: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  tileGroundY: number | null;
  elevation: number;
  bridgeLift: number;
  altitude: number;
  halfWidth: number;
  bankDeg: number;
  isTunnel: boolean;
  isJumpZone: boolean;
  bearing: number;
  curvature: number;
} {
  const { points, cumDist, totalDist } = circuit;
  const d = ((distMeters % totalDist) + totalDist) % totalDist;

  let lo = 0;
  let hi = cumDist.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumDist[mid] <= d) lo = mid;
    else hi = mid - 1;
  }

  const segStart = cumDist[lo];
  const segEnd = cumDist[lo + 1];
  const segLen = Math.max(0.001, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (d - segStart) / segLen));
  const p0 = points[lo];
  const p1 = points[lo + 1];
  const elevation = p0.elevation + (p1.elevation - p0.elevation) * t;
  const bridgeLift = p0.bridgeLift + (p1.bridgeLift - p0.bridgeLift) * t;
  const halfWidth = p0.halfWidth + (p1.halfWidth - p0.halfWidth) * t;
  const bankDeg = p0.bankDeg + (p1.bankDeg - p0.bankDeg) * t;
  const worldX = p0.worldX + (p1.worldX - p0.worldX) * t;
  const worldY = p0.worldY + (p1.worldY - p0.worldY) * t;
  const worldZ = p0.worldZ + (p1.worldZ - p0.worldZ) * t;
  const tileGroundY =
    p0.tileGroundY !== null && p1.tileGroundY !== null
      ? p0.tileGroundY + (p1.tileGroundY - p0.tileGroundY) * t
      : p0.tileGroundY ?? p1.tileGroundY;

  return {
    lat: p0.lat + (p1.lat - p0.lat) * t,
    lng: p0.lng + (p1.lng - p0.lng) * t,
    worldX,
    worldY,
    worldZ,
    tileGroundY,
    elevation,
    bridgeLift,
    altitude: worldY,
    halfWidth,
    bankDeg,
    isTunnel: p0.isTunnel || p1.isTunnel,
    isJumpZone: p0.isJumpZone || p1.isJumpZone,
    bearing: lerpAngle(p0.smoothedBearing, p1.smoothedBearing, t),
    curvature: p0.curvature + (p1.curvature - p0.curvature) * t,
  };
}

export function sampleCircuitAtDistance(
  circuit: LoadedParisCircuit,
  distMeters: number
): {
  lat: number;
  lng: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  tileGroundY: number | null;
  elevation: number;
  bridgeLift: number;
  altitude: number;
  halfWidth: number;
  bankDeg: number;
  isTunnel: boolean;
  isJumpZone: boolean;
  slopeDeg: number;
  vertCurvature: number; // rad/m (+ = dip compression, - = crest launch)
  bearing: number;
  curvature: number;
} {
  const base = sampleCircuitBaseAtDistance(circuit, distMeters);
  const spanHalf = 4.5;
  const prev = sampleCircuitBaseAtDistance(circuit, distMeters - spanHalf);
  const next = sampleCircuitBaseAtDistance(circuit, distMeters + spanHalf);
  const slopeRad = Math.atan2(next.worldY - prev.worldY, spanHalf * 2);
  const slopeDeg = Math.max(-16, Math.min(16, slopeRad * (180 / Math.PI)));

  const sPrev = Math.atan2(base.worldY - prev.worldY, spanHalf);
  const sNext = Math.atan2(next.worldY - base.worldY, spanHalf);
  const vertCurvature = (sNext - sPrev) / spanHalf;

  return {
    ...base,
    slopeDeg,
    vertCurvature,
  };
}

export function projectToMinimap(
  pt: LatLngPoint,
  bounds: LoadedParisCircuit['minimapBounds']
): { x: number; y: number } {
  const spanLat = Math.max(0.001, bounds.maxLat - bounds.minLat);
  const spanLng = Math.max(0.001, bounds.maxLng - bounds.minLng);
  const pad = 8;
  const scale = 100 - pad * 2;
  const x = pad + ((pt.lng - bounds.minLng) / spanLng) * scale;
  const y = pad + (1 - (pt.lat - bounds.minLat) / spanLat) * scale;
  return { x, y };
}

function findClosestDistanceOnPath(
  points: LatLngPoint[],
  cumDist: number[],
  target: LatLngPoint
): number {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < points.length; i++) {
    const d = haversineMeters(points[i], target);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return cumDist[bestIdx] ?? 0;
}

export async function loadParisCircuitData(
  circuitId: string,
  onQuotaDetected?: (err: unknown) => void,
  _onErrorDetail?: (msg: string) => void
): Promise<LoadedParisCircuit | null> {
  const cached = circuitCache.get(circuitId);
  if (cached) return cached;

  const existingPending = pendingCircuitLoads.get(circuitId);
  if (existingPending) return existingPending;

  const config =
    PARIS_CIRCUITS.find((c) => c.id === circuitId) || PARIS_CIRCUITS[0];

  const loadPromise = (async (): Promise<LoadedParisCircuit | null> => {
    try {
      // Build uniform closed Catmull-Rom spline vertices every ~2.8m for crisp road ribbons & height baking
      const loopPts = buildFlatSplineVertices(config.controlPoints, 32, 2.8);
      const closedPts: LatLngPoint[] = [...loopPts, loopPts[0]];

      const cumDist: number[] = [0];
      let totalDist = 0;
      for (let i = 1; i < closedPts.length; i++) {
        totalDist += haversineMeters(closedPts[i - 1], closedPts[i]);
        cumDist.push(totalDist);
      }

      // Query Google Elevation once to keep camera altitude synced cleanly to Paris ground level
      // (while smoothing heavily so the circuit track itself remains flat and kink-free)
      let elevations: number[] = new Array(closedPts.length).fill(35);
      try {
        if ((window as any).google?.maps) {
          const elevLib = await (window as any).google.maps.importLibrary(
            'elevation'
          );
          const ElevationService =
            elevLib?.ElevationService ||
            (window as any).google.maps.ElevationService;
          if (ElevationService) {
            const elevService = new ElevationService();
            const stride = Math.max(1, Math.floor(closedPts.length / 48));
            const pathSample: LatLngPoint[] = [];
            for (let i = 0; i < closedPts.length; i += stride) {
              pathSample.push(closedPts[i]);
            }
            pathSample.push(closedPts[0]);

            const elevRes = await elevService.getElevationAlongPath({
              path: pathSample,
              samples: 64,
            });
            const results = elevRes?.results;
            if (Array.isArray(results) && results.length >= 2) {
              elevations = closedPts.map((_, idx) => {
                const frac = cumDist[idx] / totalDist;
                const fIdx = frac * (results.length - 1);
                const i0 = Math.floor(fIdx);
                const i1 = Math.min(results.length - 1, i0 + 1);
                const alpha = fIdx - i0;
                const e0 = Number(results[i0]?.elevation ?? 35);
                const e1 = Number(results[i1]?.elevation ?? 35);
                return e0 + (e1 - e0) * alpha;
              });
            }
          }
        }
      } catch (elevErr) {
        onQuotaDetected?.(elevErr);
      }

      // Smooth ground elevation gently across wide window (zero bumps on flat track)
      const elevCount = elevations.length;
      const smoothedElev = elevations.map((_, i) => {
        let sum = 0;
        for (let k = -8; k <= 8; k++) {
          sum += elevations[(i + k + elevCount) % elevCount] ?? 35;
        }
        return sum / 17;
      });

      // Compute smooth bearings, curvature, banking, and ground-referenced ellipsoid heights
      const n = closedPts.length;
      const periodicBump = (frac: number, center: number, width: number) => {
        let df = Math.abs(frac - center);
        if (df > 0.5) df = 1 - df;
        if (df >= width) return 0;
        return 0.5 * (1 + Math.cos((Math.PI * df) / width));
      };

      const isEiffelLoop = config.id === 'eiffel-trocadero-gp';
      const rawSignedCurvs: number[] = new Array(n).fill(0);
      const rawAbsCurvs: number[] = new Array(n).fill(0);
      const rawBearings: number[] = new Array(n).fill(0);

      for (let i = 0; i < n; i++) {
        const prevIdx = (i - 5 + n) % n;
        const nextIdx = (i + 5) % n;
        const b1 = computeBearing(closedPts[prevIdx], closedPts[i]);
        const b2 = computeBearing(closedPts[i], closedPts[nextIdx]);
        rawBearings[i] = computeBearing(
          closedPts[(i - 2 + n) % n],
          closedPts[(i + 2) % n]
        );
        const span = Math.max(
          8,
          haversineMeters(closedPts[prevIdx], closedPts[nextIdx])
        );
        const signed = signedAngleDiff(b1, b2) / span;
        rawSignedCurvs[i] = signed;
        rawAbsCurvs[i] = Math.abs(signed);
      }

      // Compute progressive corner banking (-11°..+11°) outside start grid
      const rawBanks = rawSignedCurvs.map((signed, i) => {
        const frac = (cumDist[i] ?? 0) / Math.max(1, totalDist);
        if (frac < 0.025 || frac > 0.975) {
          return 0;
        }
        const absC = Math.abs(signed);
        if (absC < 0.06) return 0;
        const mag = Math.min(11, (absC - 0.06) * 26);
        return -Math.sign(signed) * mag;
      });
      const smoothedBanks = rawBanks.map((_, i) => {
        let sum = 0;
        for (let k = -10; k <= 10; k++) {
          sum += rawBanks[(i + k + n) % n] ?? 0;
        }
        return sum / 21;
      });

      const tunnelStartFrac = isEiffelLoop ? 0.56 : 0.72;
      const tunnelEndFrac = isEiffelLoop ? 0.625 : 0.795;

      const tmpWorld = new THREE.Vector3();
      const points: RouteVertex[] = closedPts.map((pt, i) => {
        const frac = (cumDist[i] ?? 0) / Math.max(1, totalDist);

        const periodicPlateau = (
          f: number,
          center: number,
          flatHalf: number,
          rampWidth: number
        ) => {
          let df = Math.abs(f - center);
          if (df > 0.5) df = 1 - df;
          if (df <= flatHalf) return 1;
          if (df >= flatHalf + rampWidth) return 0;
          const u = (df - flatHalf) / rampWidth;
          return 0.5 * (1 + Math.cos(Math.PI * u));
        };

        let halfWidth = config.roadHalfWidthMeters;
        if (isEiffelLoop) {
          const ienaNarrow = periodicBump(frac, 0.0, 0.04);
          const suffrenAndBridgeNarrow = periodicPlateau(frac, 0.44, 0.14, 0.05);
          const narrowBlend = Math.min(1, ienaNarrow + suffrenAndBridgeNarrow);
          const plazaWide = periodicBump(frac, 0.1, 0.08);
          halfWidth = config.roadHalfWidthMeters - 0.8 * narrowBlend + 0.6 * plazaWide;
        }

        const isTunnel = frac >= tunnelStartFrac && frac <= tunnelEndFrac;
        const baseMslElev = smoothedElev[i] ?? 35;
        // Ground-hugging deck offset (+0.15m above terrain so road sits flush with 3D tiles, never floating)
        const bridgeLift = 0.15;
        const ellipsoidAlt = mslToEllipsoidAlt(baseMslElev + bridgeLift);
        latLngAltToWorld(pt.lat, pt.lng, ellipsoidAlt, tmpWorld);

        return {
          lat: pt.lat,
          lng: pt.lng,
          elevation: baseMslElev,
          bridgeLift,
          worldX: tmpWorld.x,
          worldY: tmpWorld.y,
          worldZ: tmpWorld.z,
          tileGroundY: null,
          halfWidth,
          bankDeg: smoothedBanks[i] ?? 0,
          isTunnel,
          isJumpZone: false,
          smoothedBearing: rawBearings[i] ?? 0,
          curvature: rawAbsCurvs[i] ?? 0,
        };
      });

      // Extract geometric turn callouts along the spline for the holographic turn sign
      const turnCallouts: TurnCallout[] = [];
      let lastTurnDist = -180;
      for (let i = 10; i < points.length - 10; i++) {
        if (points[i].curvature > 0.72 && cumDist[i] - lastTurnDist > 150) {
          const b1 = computeBearing(closedPts[i - 8], closedPts[i]);
          const b2 = computeBearing(closedPts[i], closedPts[i + 8]);
          const delta = signedAngleDiff(b1, b2);
          if (Math.abs(delta) > 22) {
            lastTurnDist = cumDist[i];
            const dir = delta > 0 ? 'Right' : 'Left';
            const sharp = Math.abs(delta) > 55 ? 'Sharp ' : '';
            turnCallouts.push({
              distMeters: cumDist[i],
              instruction: `${sharp}Corner ${dir}`,
              maneuver: delta > 0 ? 'TURN_RIGHT' : 'TURN_LEFT',
            });
          }
        }
      }

      // Compute minimap bounds & SVG path
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const p of points) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
      }
      const minimapBounds = { minLat, maxLat, minLng, maxLng };
      const stepStride = Math.max(1, Math.floor(points.length / 180));
      const svgCoords: string[] = [];
      for (let i = 0; i < points.length; i += stepStride) {
        const xy = projectToMinimap(points[i], minimapBounds);
        svgCoords.push(`${xy.x.toFixed(1)},${xy.y.toFixed(1)}`);
      }
      const firstXY = projectToMinimap(points[0], minimapBounds);
      svgCoords.push(`${firstXY.x.toFixed(1)},${firstXY.y.toFixed(1)}`);
      const minimapSvgPath = `M ${svgCoords.join(' L ')} Z`;

      const baseCircuit: LoadedParisCircuit = {
        config,
        points,
        cumDist,
        totalDist,
        heightsBaked: true,
        heightsBakedFromTiles: false,
        bakedTileHitCount: 0,
        turnCallouts,
        boostPads: [],
        checkpoints: [],
        minimapSvgPath,
        minimapBounds,
      };

      // Place boost pads cleanly inside the 12m asphalt lanes
      const padPattern = [-2.5, 0, 2.5, -1.8, 1.8];
      const numPads = Math.max(5, Math.floor(totalDist / 480));
      for (let p = 0; p < numPads; p++) {
        const d = ((p + 0.5) / numPads) * totalDist;
        const sample = sampleCircuitAtDistance(baseCircuit, d);
        if (sample.curvature < 0.75) {
          const laneOffset = padPattern[p % padPattern.length];
          const cosB = Math.cos(((sample.bearing + 90) * Math.PI) / 180);
          const sinB = Math.sin(((sample.bearing + 90) * Math.PI) / 180);
          const padPos = {
            lat: sample.lat + (laneOffset * cosB) / 111320,
            lng:
              sample.lng +
              (laneOffset * sinB) /
                (111320 * Math.cos((sample.lat * Math.PI) / 180)),
          };
          baseCircuit.boostPads.push({
            id: `boost-${p}`,
            distMeters: d,
            laneOffset,
            pos: padPos,
            elevation: sample.elevation,
            bearing: sample.bearing,
          });
        }
      }

      // Ordered Checkpoints (index 0 = Start/Finish line) sorted along circuit distance
      const rawCheckpoints = config.checkpoints.map((cp, idx) => {
        const distMeters =
          idx === 0 ? 0 : findClosestDistanceOnPath(closedPts, cumDist, cp);
        const s = sampleCircuitAtDistance(baseCircuit, distMeters);
        return {
          name: cp.name,
          distMeters,
          pos: { lat: s.lat, lng: s.lng },
          elevation: s.elevation,
          bearing: s.bearing,
        };
      });
      rawCheckpoints.sort((a, b) => a.distMeters - b.distMeters);
      baseCircuit.checkpoints = rawCheckpoints.map((cp, idx) => ({
        index: idx,
        ...cp,
      }));

      circuitCache.set(circuitId, baseCircuit);
      return baseCircuit;
    } finally {
      pendingCircuitLoads.delete(circuitId);
    }
  })();

  pendingCircuitLoads.set(circuitId, loadPromise);
  return loadPromise;
}

const _bakeRayOrigin = new THREE.Vector3();
const _bakeRayDir = new THREE.Vector3(0, -1, 0);
const _bakeRaycaster = new THREE.Raycaster();

/**
 * Bakes road heights ONCE at build time by raycasting down against loaded 3D tiles
 * at every centerline sample (~2.8m step). Per sample, selects the hit closest to
 * the previous sample's height (ignoring roofs, trees, and upper Eiffel Tower steelwork),
 * applies a circular moving average, clamps slope grade <= 8%, and stores frozen heights.
 */
export function bakeRoadHeightsFromTiles(
  circuit: LoadedParisCircuit,
  tilesGroup: THREE.Object3D,
  maxGrade = 0.08
): { hitSamples: number; totalSamples: number; changed: boolean } {
  const pts = circuit.points;
  const n = pts.length - 1; // last vertex repeats index 0
  if (n < 8 || circuit.heightsBakedFromTiles) {
    return {
      hitSamples: circuit.bakedTileHitCount,
      totalSamples: Math.max(0, n),
      changed: false,
    };
  }

  tilesGroup.updateMatrixWorld(true);
  _bakeRaycaster.far = 600;

  const rawTileY: Array<number | null> = new Array(n).fill(null);
  let prevGroundY = pts[0].worldY - pts[0].bridgeLift;
  let hitCount = 0;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    _bakeRayOrigin.set(p.worldX, prevGroundY + 260, p.worldZ);
    _bakeRaycaster.set(_bakeRayOrigin, _bakeRayDir);
    const hits = _bakeRaycaster.intersectObject(tilesGroup, true);
    if (hits.length > 0) {
      // Pick the hit closest to the previous sample's street height
      // (filters out Eiffel Tower upper arches, trees, and nearby rooftops)
      let bestY = hits[0].point.y;
      let bestDiff = Math.abs(bestY - prevGroundY);
      for (let h = 1; h < hits.length; h++) {
        const hy = hits[h].point.y;
        const diff = Math.abs(hy - prevGroundY);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestY = hy;
        }
      }
      // Reject extreme vertical outliers (> 25m single-step jump)
      if (hitCount === 0 || bestDiff <= 25) {
        rawTileY[i] = bestY;
        prevGroundY = bestY;
        hitCount++;
      }
    }
  }

  if (hitCount < Math.max(12, Math.floor(n * 0.15))) {
    return { hitSamples: hitCount, totalSamples: n, changed: false };
  }

  // Fill any unhit gaps smoothly by circular linear interpolation
  const filledY: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (rawTileY[i] !== null) {
      filledY[i] = rawTileY[i]!;
      continue;
    }
    let backSteps = 1;
    while (backSteps < n && rawTileY[(i - backSteps + n) % n] === null) {
      backSteps++;
    }
    let fwdSteps = 1;
    while (fwdSteps < n && rawTileY[(i + fwdSteps) % n] === null) {
      fwdSteps++;
    }
    const yBack = rawTileY[(i - backSteps + n) % n] ?? pts[i].worldY - pts[i].bridgeLift;
    const yFwd = rawTileY[(i + fwdSteps) % n] ?? yBack;
    const alpha = backSteps / Math.max(1, backSteps + fwdSteps);
    filledY[i] = yBack + (yFwd - yBack) * alpha;
  }

  // Circular moving average smoothing (window radius 5 -> ~30m smooth street profile)
  const smoothRadius = 5;
  const smoothedY: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -smoothRadius; k <= smoothRadius; k++) {
      sum += filledY[(i + k + n) % n];
    }
    smoothedY[i] = sum / (smoothRadius * 2 + 1);
  }

  // Enforce max grade (~8%) across the closed loop via forward & backward passes
  const segDist = (i0: number, i1: number) => {
    const a = pts[i0];
    const b = pts[i1];
    return Math.max(0.5, Math.hypot(b.worldX - a.worldX, b.worldZ - a.worldZ));
  };
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      const maxDelta = segDist(i, next) * maxGrade;
      const diff = smoothedY[next] - smoothedY[i];
      if (Math.abs(diff) > maxDelta) {
        const mid = 0.5 * (smoothedY[i] + smoothedY[next]);
        const sign = Math.sign(diff);
        smoothedY[i] = mid - sign * maxDelta * 0.5;
        smoothedY[next] = mid + sign * maxDelta * 0.5;
      }
    }
    for (let i = n - 1; i >= 0; i--) {
      const prev = (i - 1 + n) % n;
      const maxDelta = segDist(prev, i) * maxGrade;
      const diff = smoothedY[i] - smoothedY[prev];
      if (Math.abs(diff) > maxDelta) {
        const mid = 0.5 * (smoothedY[prev] + smoothedY[i]);
        const sign = Math.sign(diff);
        smoothedY[prev] = mid - sign * maxDelta * 0.5;
        smoothedY[i] = mid + sign * maxDelta * 0.5;
      }
    }
  }

  // Commit frozen baked ground & deck (+0.12m anti-z-fighting) heights into track vertices
  const tmpPos = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const gY = smoothedY[i];
    p.tileGroundY = gY;
    p.bridgeLift = 0.12;
    p.worldY = gY + p.bridgeLift;
    tmpPos.set(p.worldX, gY, p.worldZ);
    const cart = worldToLatLngAlt(tmpPos);
    p.elevation = cart.ellipsoidAlt - 44.5;
  }

  // Keep closing vertex synced with index 0
  if (pts.length > n) {
    pts[n].tileGroundY = pts[0].tileGroundY;
    pts[n].bridgeLift = pts[0].bridgeLift;
    pts[n].worldY = pts[0].worldY;
    pts[n].elevation = pts[0].elevation;
  }

  circuit.heightsBaked = true;
  circuit.heightsBakedFromTiles = true;
  circuit.bakedTileHitCount = hitCount;
  return { hitSamples: hitCount, totalSamples: n, changed: true };
}
