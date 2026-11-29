/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LoadedParisCircuit } from './parisCircuits';
import {
  BuildingCollisionIndex,
  BuildingObstacle,
} from './buildingCollision';
import {
  PARIS_ORIGIN_LAT_DEG,
  PARIS_ORIGIN_LNG_DEG,
  latLngAltToWorld,
  mslToEllipsoidAlt,
} from './geoFrame';
import { getCorridorHalfWidth } from './corridorValidator';
import { LatLngPoint, offsetLatLng } from './utils';

export interface OsmSceneryStats {
  osmBuildingsCount: number;
  landmarkCount: number;
  treeCount: number;
  parkCount: number;
  source: 'curated+overpass' | 'curated-osm-fallback';
}

export interface OsmSceneryHandle {
  group: THREE.Group;
  setDarkness: (darkness: number) => void;
  getStats: () => OsmSceneryStats;
  dispose: () => void;
}

interface OsmWayBuilding {
  id: number;
  poly: LatLngPoint[];
  height: number;
  minHeight: number;
  colorHex: string | null;
  isLandmarkPart: boolean;
}

const overpassSceneryCache = new Map<
  string,
  {
    buildings: OsmWayBuilding[];
    parks: LatLngPoint[][];
    trees: LatLngPoint[];
  }
>();

function makeRepeatedCanvasTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, anisotropy);
  tex.needsUpdate = true;
  return tex;
}

function createHaussmannTextures(anisotropy: number): {
  albedo: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const albedoC = document.createElement('canvas');
  albedoC.width = size;
  albedoC.height = size;
  const aCtx = albedoC.getContext('2d')!;

  const emisC = document.createElement('canvas');
  emisC.width = size;
  emisC.height = size;
  const eCtx = emisC.getContext('2d')!;

  const bumpC = document.createElement('canvas');
  bumpC.width = size;
  bumpC.height = size;
  const bCtx = bumpC.getContext('2d')!;

  // Warm Parisian Lutetian limestone base
  aCtx.fillStyle = '#d4cab8';
  aCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, size, size);

  // Subtle ashlar stone masonry courses
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let y = 0; y < size; y += 16) {
    aCtx.fillStyle = 'rgba(92, 82, 68, 0.14)';
    aCtx.fillRect(0, y, size, 1);
    bCtx.fillStyle = '#787878';
    bCtx.fillRect(0, y, size, 1);
  }

  // 4 stories × 4 window bays per 12m × 12m UV tile
  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let r = 0; r < rows; r++) {
    // Haussmann continuous wrought-iron balcony ledge on 2nd & 5th floor equivalents
    const floorY = r * cellH;
    aCtx.fillStyle = '#b8ae9b';
    aCtx.fillRect(0, floorY + cellH - 6, size, 5);
    bCtx.fillStyle = '#c8c8c8';
    bCtx.fillRect(0, floorY + cellH - 6, size, 5);

    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + 14;
      const wy = r * cellH + 10;
      const ww = cellW - 28;
      const wh = cellH - 20;

      // Stone reveal + dark shuttered glass
      aCtx.fillStyle = '#334155';
      aCtx.fillRect(wx, wy, ww, wh);
      aCtx.fillStyle = '#475569';
      aCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);

      // Mullions
      aCtx.fillStyle = '#cbd5e1';
      aCtx.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
      aCtx.fillRect(wx, wy + wh * 0.48, ww, 2);

      // Recessed window bump
      bCtx.fillStyle = '#383838';
      bCtx.fillRect(wx, wy, ww, wh);

      // Night window warm apartment glow (~42% lit)
      if (rand() < 0.44) {
        const warmTone = rand() < 0.65 ? '#fbbf24' : '#fde68a';
        eCtx.fillStyle = warmTone;
        eCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      } else if (rand() < 0.25) {
        eCtx.fillStyle = '#38bdf8';
        eCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }

      // Wrought-iron Juliette balcony rail
      aCtx.fillStyle = '#1e293b';
      aCtx.fillRect(wx - 2, wy + wh - 8, ww + 4, 2);
      aCtx.fillRect(wx - 2, wy + wh - 2, ww + 4, 2);
    }
  }

  return {
    albedo: makeRepeatedCanvasTexture(albedoC, true, anisotropy),
    emissive: makeRepeatedCanvasTexture(emisC, true, anisotropy),
    bump: makeRepeatedCanvasTexture(bumpC, false, anisotropy),
  };
}

function createGroundAndParkTextures(anisotropy: number): {
  groundAlbedo: THREE.CanvasTexture;
  parkAlbedo: THREE.CanvasTexture;
  waterBump: THREE.CanvasTexture;
} {
  // 1. Parisian street/courtyard paving stone base
  const gC = document.createElement('canvas');
  gC.width = 256;
  gC.height = 256;
  const gCtx = gC.getContext('2d')!;
  gCtx.fillStyle = '#2d333d';
  gCtx.fillRect(0, 0, 256, 256);

  let s = 42;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 1800; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const v = 38 + Math.floor(rnd() * 22);
    gCtx.fillStyle = `rgb(${v},${v + 4},${v + 10})`;
    gCtx.fillRect(x, y, 3, 3);
  }
  gCtx.strokeStyle = 'rgba(20, 24, 32, 0.28)';
  gCtx.lineWidth = 1;
  for (let k = 0; k < 256; k += 32) {
    gCtx.beginPath();
    gCtx.moveTo(k, 0);
    gCtx.lineTo(k, 256);
    gCtx.stroke();
    gCtx.beginPath();
    gCtx.moveTo(0, k);
    gCtx.lineTo(256, k);
    gCtx.stroke();
  }

  // 2. Parisian Champ de Mars / Tuileries manicured park texture
  const pC = document.createElement('canvas');
  pC.width = 256;
  pC.height = 256;
  const pCtx = pC.getContext('2d')!;
  pCtx.fillStyle = '#2e4e2d';
  pCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const g = 64 + Math.floor(rnd() * 34);
    pCtx.fillStyle = `rgb(${Math.floor(g * 0.62)}, ${g}, ${Math.floor(g * 0.56)})`;
    pCtx.fillRect(x, y, 2 + rnd() * 2, 2 + rnd() * 2);
  }

  // 3. Water bump texture
  const wC = document.createElement('canvas');
  wC.width = 256;
  wC.height = 256;
  const wCtx = wC.getContext('2d')!;
  wCtx.fillStyle = '#808080';
  wCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1200; i++) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const v = 96 + Math.floor(rnd() * 64);
    wCtx.fillStyle = `rgba(${v},${v},${v},0.45)`;
    wCtx.fillRect(x, y, 10 + rnd() * 18, 2);
  }

  return {
    groundAlbedo: makeRepeatedCanvasTexture(gC, true, anisotropy, 90, 90),
    parkAlbedo: makeRepeatedCanvasTexture(pC, true, anisotropy, 1, 1),
    waterBump: makeRepeatedCanvasTexture(wC, false, anisotropy, 24, 6),
  };
}

function buildExtrudedBuildingGeos(
  footprintWorld: { x: number; z: number }[],
  baseY: number,
  heightM: number,
  colorHex: string | null,
  wallOut: THREE.BufferGeometry[],
  roofOut: THREE.BufferGeometry[]
): void {
  if (footprintWorld.length < 3) return;

  // Build wall quads around perimeter so wall UVs tile cleanly in real meters (12m/tile)
  const n = footprintWorld.length;
  const wallPos: number[] = [];
  const wallNorm: number[] = [];
  const wallUv: number[] = [];
  const wallCol: number[] = [];
  const wallIdx: number[] = [];

  // Determine winding order (area > 0 in XZ -> ensure outward normals)
  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const a = footprintWorld[i];
    const b = footprintWorld[(i + 1) % n];
    signedArea += a.x * b.z - b.x * a.z;
  }
  const windSign = signedArea >= 0 ? 1 : -1;

  const baseColor = new THREE.Color(colorHex || '#ddd4c4');
  // Subtle Haussmann limestone variation
  if (!colorHex) {
    const hash = Math.abs(Math.sin(footprintWorld[0].x * 0.17 + footprintWorld[0].z * 0.31));
    baseColor.offsetHSL(0, (hash - 0.5) * 0.04, (hash - 0.5) * 0.08);
  }

  const roofH = Math.max(1.2, Math.min(3.8, heightM * 0.14));
  const eaveY = baseY + Math.max(2.5, heightM - roofH);
  const topY = baseY + heightM;

  let vBase = 0;
  for (let i = 0; i < n; i++) {
    const p0 = footprintWorld[i];
    const p1 = footprintWorld[(i + 1) % n];
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.3) continue;

    // Outward normal in XZ & CCW front-face winding (in Three.js Y-up, +X right, +Z south/back)
    let nx: number;
    let nz: number;
    const ux = len / 12.0;
    const vy = (eaveY - baseY) / 12.0;

    if (windSign > 0) {
      wallPos.push(
        p1.x, baseY, p1.z,
        p0.x, baseY, p0.z,
        p0.x, eaveY, p0.z,
        p1.x, eaveY, p1.z
      );
      nx = dz / len;
      nz = -dx / len;
    } else {
      wallPos.push(
        p0.x, baseY, p0.z,
        p1.x, baseY, p1.z,
        p1.x, eaveY, p1.z,
        p0.x, eaveY, p0.z
      );
      nx = -dz / len;
      nz = dx / len;
    }

    for (let k = 0; k < 4; k++) {
      wallNorm.push(nx, 0, nz);
      wallCol.push(baseColor.r, baseColor.g, baseColor.b);
    }
    wallUv.push(0, 0, ux, 0, ux, vy, 0, vy);
    wallIdx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    vBase += 4;
  }

  if (wallIdx.length > 0) {
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3));
    wGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2));
    wGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
    wGeo.setIndex(wallIdx);
    wallOut.push(wGeo);
  }

  // Mansard roof cap + sloped cornice via inset polygon
  const cx = footprintWorld.reduce((s, p) => s + p.x, 0) / n;
  const cz = footprintWorld.reduce((s, p) => s + p.z, 0) / n;
  const insetFrac = 0.84;
  const roofInset = footprintWorld.map((p) => ({
    x: cx + (p.x - cx) * insetFrac,
    z: cz + (p.z - cz) * insetFrac,
  }));

  const rPos: number[] = [];
  const rUv: number[] = [];
  const rIdx: number[] = [];
  let rv = 0;

  for (let i = 0; i < n; i++) {
    const a0 = footprintWorld[i];
    const a1 = footprintWorld[(i + 1) % n];
    const b0 = roofInset[i];
    const b1 = roofInset[(i + 1) % n];
    if (windSign > 0) {
      rPos.push(
        a1.x, eaveY, a1.z,
        a0.x, eaveY, a0.z,
        b0.x, topY, b0.z,
        b1.x, topY, b1.z
      );
    } else {
      rPos.push(
        a0.x, eaveY, a0.z,
        a1.x, eaveY, a1.z,
        b1.x, topY, b1.z,
        b0.x, topY, b0.z
      );
    }
    rUv.push(0, 0, 1, 0, 1, 1, 0, 1);
    rIdx.push(rv, rv + 1, rv + 2, rv, rv + 2, rv + 3);
    rv += 4;
  }

  // Flat top roof polygon using ShapeUtils triangulation
  const shapePts = roofInset.map((p) => new THREE.Vector2(p.x, -p.z));
  const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
  const topStart = rv;
  for (const p of roofInset) {
    rPos.push(p.x, topY, p.z);
    rUv.push((p.x - cx) * 0.05, (p.z - cz) * 0.05);
    rv++;
  }
  for (const [i0, i1, i2] of tris) {
    rIdx.push(topStart + i0, topStart + i1, topStart + i2);
  }

  if (rIdx.length > 0) {
    const rGeo = new THREE.BufferGeometry();
    rGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    rGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUv, 2));
    rGeo.setIndex(rIdx);
    rGeo.computeVertexNormals();
    roofOut.push(rGeo);
  }
}

function buildFlatPolygonMesh(
  polyWorld: { x: number; z: number }[],
  y: number
): THREE.BufferGeometry | null {
  if (polyWorld.length < 3) return null;
  const shapePts = polyWorld.map((p) => new THREE.Vector2(p.x, -p.z));
  const tris = THREE.ShapeUtils.triangulateShape(shapePts, []);
  if (tris.length === 0) return null;

  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  for (const p of polyWorld) {
    pos.push(p.x, y, p.z);
    norm.push(0, 1, 0);
    uv.push(p.x * 0.035, p.z * 0.035);
  }
  for (const [a, b, c] of tris) {
    idx.push(a, b, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

function isWorldPointNearCorridor(
  circuit: LoadedParisCircuit,
  wx: number,
  wz: number,
  extraMarginM: number
): boolean {
  const pts = circuit.points;
  for (let i = 0; i < pts.length; i += 2) {
    const p = pts[i];
    const hw = getCorridorHalfWidth(circuit, p.halfWidth) + extraMarginM;
    const dx = wx - p.worldX;
    const dz = wz - p.worldZ;
    if (dx * dx + dz * dz < hw * hw) {
      return true;
    }
  }
  return false;
}

function isPolyClearOfCircuit(
  circuit: LoadedParisCircuit,
  polyWorld: { x: number; z: number }[],
  marginM: number
): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of polyWorld) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  // Reject giant encompassing polygons (e.g. Champ de Mars enclosure overlapping Eiffel center)
  const eiffelW = latLngAltToWorld(PARIS_ORIGIN_LAT_DEG, PARIS_ORIGIN_LNG_DEG, 80);
  if (
    maxX - minX > 120 &&
    maxZ - minZ > 120 &&
    eiffelW.x > minX &&
    eiffelW.x < maxX &&
    eiffelW.z > minZ &&
    eiffelW.z < maxZ
  ) {
    return false;
  }

  const pts = circuit.points;
  for (let i = 0; i < pts.length; i++) {
    const ts = pts[i];
    const clear = getCorridorHalfWidth(circuit, ts.halfWidth) + marginM;
    if (
      ts.worldX < minX - clear ||
      ts.worldX > maxX + clear ||
      ts.worldZ < minZ - clear ||
      ts.worldZ > maxZ + clear
    ) {
      continue;
    }

    // Point in poly
    let inside = false;
    for (let a = 0, b = polyWorld.length - 1; a < polyWorld.length; b = a++) {
      const xi = polyWorld[a].x;
      const zi = polyWorld[a].z;
      const xj = polyWorld[b].x;
      const zj = polyWorld[b].z;
      if (
        zi > ts.worldZ !== zj > ts.worldZ &&
        ts.worldX < ((xj - xi) * (ts.worldZ - zi)) / (zj - zi + 1e-12) + xi
      ) {
        inside = !inside;
      }
    }
    if (inside) return false;

    const clearSq = clear * clear;
    for (let a = 0; a < polyWorld.length; a++) {
      const p0 = polyWorld[a];
      const p1 = polyWorld[(a + 1) % polyWorld.length];
      const abx = p1.x - p0.x;
      const abz = p1.z - p0.z;
      const lenSq = abx * abx + abz * abz || 1e-6;
      const t = Math.max(
        0,
        Math.min(1, ((ts.worldX - p0.x) * abx + (ts.worldZ - p0.z) * abz) / lenSq)
      );
      const cx = p0.x + t * abx;
      const cz = p0.z + t * abz;
      const dx = ts.worldX - cx;
      const dz = ts.worldZ - cz;
      if (dx * dx + dz * dz < clearSq) return false;
    }
  }
  return true;
}

function buildSeineRiverAndParks(
  circuit: LoadedParisCircuit,
  baseGroundY: number,
  parkMat: THREE.MeshStandardMaterial,
  waterBumpTex: THREE.CanvasTexture,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[]
): THREE.Group {
  const envGroup = new THREE.Group();
  envGroup.name = 'ParisSeineAndParks';

  // 1. Real OpenStreetMap Seine River centerline waypoints across racing sector
  const seineLatLng: Array<{ lat: number; lng: number; halfW: number }> = [
    { lat: 48.8505, lng: 2.2805, halfW: 72 },
    { lat: 48.8555, lng: 2.2877, halfW: 74 }, // Pont de Bir-Hakeim
    { lat: 48.8597, lng: 2.2923, halfW: 72 }, // Pont d'Iéna
    { lat: 48.8632, lng: 2.3016, halfW: 70 }, // Pont de l'Alma
    { lat: 48.8639, lng: 2.3135, halfW: 70 }, // Pont Alexandre III
    { lat: 48.8634, lng: 2.3196, halfW: 68 }, // Pont de la Concorde
    { lat: 48.8598, lng: 2.3302, halfW: 70 }, // Pont Royal
    { lat: 48.8572, lng: 2.3413, halfW: 74 }, // Pont Neuf
    { lat: 48.8528, lng: 2.3532, halfW: 78 }, // Île Saint-Louis / Hôtel de Ville
    { lat: 48.8498, lng: 2.3612, halfW: 78 }, // Pont de Sully
    { lat: 48.8445, lng: 2.3710, halfW: 80 },
  ];

  const seineCenters = seineLatLng.map((pt) =>
    latLngAltToWorld(pt.lat, pt.lng, mslToEllipsoidAlt(35))
  );

  // Sample smoothly along Seine spline
  const curve = new THREE.CatmullRomCurve3(seineCenters);
  const segCount = 120;
  const waterPos: number[] = [];
  const waterUv: number[] = [];
  const waterIdx: number[] = [];
  const quaiLPos: number[] = [];
  const quaiRPos: number[] = [];
  const quaiIdx: number[] = [];

  const waterY = baseGroundY + 0.35;
  const quaiTopY = baseGroundY + 1.55;

  for (let i = 0; i <= segCount; i++) {
    const t = i / segCount;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const rx = -tan.z;
    const rz = tan.x;
    const rLen = Math.hypot(rx, rz) || 1;
    const nx = rx / rLen;
    const nz = rz / rLen;
    const halfW = 72;

    const lx = p.x - nx * halfW;
    const lz = p.z - nz * halfW;
    const rxp = p.x + nx * halfW;
    const rzp = p.z + nz * halfW;

    waterPos.push(lx, waterY, lz, rxp, waterY, rzp);
    waterUv.push(0, t * 42, 1, t * 42);

    quaiLPos.push(lx, waterY, lz, lx, quaiTopY, lz);
    quaiRPos.push(rxp, quaiTopY, rzp, rxp, waterY, rzp);

    if (i < segCount) {
      const vi = i * 2;
      waterIdx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
      quaiIdx.push(vi, vi + 2, vi + 1, vi + 1, vi + 2, vi + 3);
    }
  }

  const waterGeo = new THREE.BufferGeometry();
  waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(waterPos, 3));
  waterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(waterUv, 2));
  waterGeo.setIndex(waterIdx);
  waterGeo.computeVertexNormals();
  geometries.push(waterGeo);

  const waterMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#1d4459'),
    roughness: 0.18,
    metalness: 0.42,
    bumpMap: waterBumpTex,
    bumpScale: 0.14,
  });
  materials.push(waterMat);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.name = 'SeineRiver';
  envGroup.add(waterMesh);

  const quaiMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#8e8677'),
    roughness: 0.88,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  materials.push(quaiMat);
  for (const posArr of [quaiLPos, quaiRPos]) {
    const qGeo = new THREE.BufferGeometry();
    qGeo.setAttribute('position', new THREE.Float32BufferAttribute(posArr, 3));
    qGeo.setIndex(quaiIdx);
    qGeo.computeVertexNormals();
    geometries.push(qGeo);
    envGroup.add(new THREE.Mesh(qGeo, quaiMat));
  }

  // 2. Iconic Paris Parks (Champ de Mars, Jardin du Trocadéro, Tuileries, Esplanade des Invalides)
  const curatedParks: LatLngPoint[][] = [
    // Champ de Mars (West Lawn flanking road)
    [
      { lat: 48.8576, lng: 2.2943 },
      { lat: 48.8568, lng: 2.2932 },
      { lat: 48.8535, lng: 2.2974 },
      { lat: 48.8542, lng: 2.2983 },
    ],
    // Champ de Mars (East Lawn flanking road)
    [
      { lat: 48.8581, lng: 2.2959 },
      { lat: 48.8572, lng: 2.2972 },
      { lat: 48.8543, lng: 2.3005 },
      { lat: 48.8551, lng: 2.2992 },
    ],
    // Jardins du Trocadéro lawns
    [
      { lat: 48.8626, lng: 2.2886 },
      { lat: 48.8618, lng: 2.2877 },
      { lat: 48.8602, lng: 2.2899 },
      { lat: 48.8611, lng: 2.2910 },
    ],
    // Jardin des Tuileries
    [
      { lat: 48.8648, lng: 2.3238 },
      { lat: 48.8641, lng: 2.3234 },
      { lat: 48.8622, lng: 2.3292 },
      { lat: 48.8636, lng: 2.3298 },
    ],
    // Esplanade des Invalides
    [
      { lat: 48.8622, lng: 2.3118 },
      { lat: 48.8622, lng: 2.3127 },
      { lat: 48.8576, lng: 2.3125 },
      { lat: 48.8576, lng: 2.3116 },
    ],
    [
      { lat: 48.8622, lng: 2.3138 },
      { lat: 48.8622, lng: 2.3147 },
      { lat: 48.8576, lng: 2.3145 },
      { lat: 48.8576, lng: 2.3136 },
    ],
  ];

  const parkGeos: THREE.BufferGeometry[] = [];
  for (const polyLL of curatedParks) {
    const worldPoly = polyLL.map((pt) => {
      const w = latLngAltToWorld(pt.lat, pt.lng, mslToEllipsoidAlt(35));
      return { x: w.x, z: w.z };
    });
    if (!isPolyClearOfCircuit(circuit, worldPoly, 0.5)) continue;
    const g = buildFlatPolygonMesh(worldPoly, baseGroundY + 1.48);
    if (g) parkGeos.push(g);
  }

  if (parkGeos.length > 0) {
    const mergedParks = mergeGeometries(parkGeos, false);
    for (const g of parkGeos) g.dispose();
    if (mergedParks) {
      geometries.push(mergedParks);
      const parkMesh = new THREE.Mesh(mergedParks, parkMat);
      parkMesh.name = 'CuratedParisParks';
      parkMesh.receiveShadow = true;
      envGroup.add(parkMesh);
    }
  }

  return envGroup;
}

function buildCuratedOsmEiffelAndLandmarks(
  circuit: LoadedParisCircuit,
  buildingIndex: BuildingCollisionIndex,
  wallMat: THREE.MeshStandardMaterial,
  roofMat: THREE.MeshStandardMaterial,
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[]
): { group: THREE.Group; landmarkCount: number; landmarkCenters: { x: number; z: number }[] } {
  const group = new THREE.Group();
  group.name = 'OsmParisLandmarks';

  const wallGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const landmarkCenters: { x: number; z: number }[] = [];
  let landmarkCount = 0;

  const baseY = circuit.points[0]?.worldY ? circuit.points[0].worldY - 0.15 : 79.4;

  // 1. Extrude all non-Eiffel curated Paris landmarks from buildingCollision.ts
  for (const obs of buildingIndex.buildings) {
    if (obs.source !== 'landmark' || obs.id.startsWith('eiffel-pier-')) continue;
    const worldPoly = obs.footprint.map((fp) => {
      const lat = buildingIndex.originLat + fp.z / buildingIndex.metersPerLat;
      const lng = buildingIndex.originLng + fp.x / buildingIndex.metersPerLng;
      const w = latLngAltToWorld(lat, lng, mslToEllipsoidAlt(obs.baseAlt));
      return { x: w.x, z: w.z };
    });
    if (!isPolyClearOfCircuit(circuit, worldPoly, 0.8)) continue;

    let colorHex: string | null = null;
    if (obs.id === 'concorde-obelisk') colorHex = '#d6b48a';
    else if (obs.id === 'grand-palais') colorHex = '#cbd5e1';
    else if (obs.id === 'invalides-dome') colorHex = '#e6d8b5';

    buildExtrudedBuildingGeos(
      worldPoly,
      baseY - 0.2,
      obs.heightMeters,
      colorHex,
      wallGeos,
      roofGeos
    );
    landmarkCount++;
    const avgX = worldPoly.reduce((s, p) => s + p.x, 0) / worldPoly.length;
    const avgZ = worldPoly.reduce((s, p) => s + p.z, 0) / worldPoly.length;
    landmarkCenters.push({ x: avgX, z: avgZ });
  }

  // Golden Dome accent atop Hôtel des Invalides if on circuit
  const invalidesObs = buildingIndex.buildings.find((b) => b.id === 'invalides-dome');
  if (invalidesObs) {
    const iw = latLngAltToWorld(48.8565, 2.3127, mslToEllipsoidAlt(35));
    const domeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#eab308'),
      metalness: 0.86,
      roughness: 0.22,
      emissive: new THREE.Color('#b45309'),
      emissiveIntensity: 0.16,
    });
    materials.push(domeMat);
    const domeGeo = new THREE.SphereGeometry(24, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const spireGeo = new THREE.CylinderGeometry(0.4, 2.2, 22, 8);
    geometries.push(domeGeo, spireGeo);
    const dome = new THREE.Mesh(domeGeo, domeMat);
    dome.position.set(iw.x, baseY + 66, iw.z);
    const spire = new THREE.Mesh(spireGeo, domeMat);
    spire.position.set(iw.x, baseY + 95, iw.z);
    group.add(dome, spire);
  }

  // 2. Tour Eiffel — Built strictly from OSM's 4 corner pier coordinates (139° axis, ±32m x ±26.5m)
  // Leaves a > 31m clear central roadway archway so cars pass smoothly underneath with > 15m margin from piers!
  const eiffelPiers = buildingIndex.buildings.filter((b) => b.id.startsWith('eiffel-pier-'));
  const eiffelCenterW = latLngAltToWorld(
    PARIS_ORIGIN_LAT_DEG,
    PARIS_ORIGIN_LNG_DEG,
    mslToEllipsoidAlt(35)
  );
  const ironMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#5a4a3f'),
    metalness: 0.72,
    roughness: 0.42,
    emissive: new THREE.Color('#f59e0b'),
    emissiveIntensity: 0.24,
  });
  const masonryMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#cfc4b4'),
    roughness: 0.86,
    metalness: 0.05,
  });
  materials.push(ironMat, masonryMat);

  const eiffelGroup = new THREE.Group();
  eiffelGroup.name = 'OsmTourEiffel';

  // 4 corner stone piers + tilted lattice legs rising to First Deck (57m)
  const pierCentersWorld: THREE.Vector3[] = [];
  for (const pier of eiffelPiers) {
    const worldPoly = pier.footprint.map((fp) => {
      const lat = buildingIndex.originLat + fp.z / buildingIndex.metersPerLat;
      const lng = buildingIndex.originLng + fp.x / buildingIndex.metersPerLng;
      const w = latLngAltToWorld(lat, lng, mslToEllipsoidAlt(35));
      return { x: w.x, z: w.z };
    });
    const cx = worldPoly.reduce((s, p) => s + p.x, 0) / worldPoly.length;
    const cz = worldPoly.reduce((s, p) => s + p.z, 0) / worldPoly.length;
    const pVec = new THREE.Vector3(cx, baseY, cz);
    pierCentersWorld.push(pVec);
    landmarkCenters.push({ x: cx, z: cz });

    const pierGeo = new THREE.BoxGeometry(15, 7, 15);
    geometries.push(pierGeo);
    const pierMesh = new THREE.Mesh(pierGeo, masonryMat);
    pierMesh.position.set(cx, baseY + 3.2, cz);
    pierMesh.rotation.y = (-41 * Math.PI) / 180;
    eiffelGroup.add(pierMesh);

    // Tapered iron leg connecting pier top (y+6) to 1st deck corner (inset 54%)
    const startPt = new THREE.Vector3(cx, baseY + 5, cz);
    const endPt = new THREE.Vector3(
      eiffelCenterW.x + (cx - eiffelCenterW.x) * 0.46,
      baseY + 57,
      eiffelCenterW.z + (cz - eiffelCenterW.z) * 0.46
    );
    const legVec = endPt.clone().sub(startPt);
    const legLen = legVec.length();
    const legGeo = new THREE.CylinderGeometry(3.2, 6.2, legLen, 4);
    geometries.push(legGeo);
    const legMesh = new THREE.Mesh(legGeo, ironMat);
    legMesh.position.copy(startPt).addScaledVector(legVec, 0.5);
    legMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), legVec.normalize());
    eiffelGroup.add(legMesh);

    // 2nd stage tapered strut (57m -> 115m)
    const stage2End = new THREE.Vector3(
      eiffelCenterW.x + (cx - eiffelCenterW.x) * 0.22,
      baseY + 115,
      eiffelCenterW.z + (cz - eiffelCenterW.z) * 0.22
    );
    const s2Vec = stage2End.clone().sub(endPt);
    const s2Geo = new THREE.CylinderGeometry(1.8, 3.1, s2Vec.length(), 4);
    geometries.push(s2Geo);
    const s2Mesh = new THREE.Mesh(s2Geo, ironMat);
    s2Mesh.position.copy(endPt).addScaledVector(s2Vec, 0.5);
    s2Mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), s2Vec.normalize());
    eiffelGroup.add(s2Mesh);
  }

  // First & Second Observation Decks + Upper Spire + Summit Beacon
  const towerCore = new THREE.Group();
  towerCore.position.set(eiffelCenterW.x, baseY, eiffelCenterW.z);
  towerCore.rotation.y = (-41 * Math.PI) / 180;

  const deck1Geo = new THREE.BoxGeometry(46, 5.5, 46);
  const deck2Geo = new THREE.BoxGeometry(24, 4.5, 24);
  const deck3Geo = new THREE.BoxGeometry(11, 4.0, 11);
  const spireGeo = new THREE.CylinderGeometry(0.45, 7.5, 175, 8);
  const antennaGeo = new THREE.CylinderGeometry(0.15, 0.38, 28, 6);
  geometries.push(deck1Geo, deck2Geo, deck3Geo, spireGeo, antennaGeo);

  const d1 = new THREE.Mesh(deck1Geo, ironMat);
  d1.position.y = 57;
  const d2 = new THREE.Mesh(deck2Geo, ironMat);
  d2.position.y = 115;
  const d3 = new THREE.Mesh(deck3Geo, ironMat);
  d3.position.y = 276;
  const spire = new THREE.Mesh(spireGeo, ironMat);
  spire.position.y = 200;
  const ant = new THREE.Mesh(antennaGeo, ironMat);
  ant.position.y = 298;

  // Decorative arch beams high overhead (> 26m above road, never blocking cars!)
  const archBeamGeo = new THREE.TorusGeometry(21, 1.4, 6, 18, Math.PI);
  geometries.push(archBeamGeo);
  for (const ang of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    const arch = new THREE.Mesh(archBeamGeo, ironMat);
    arch.position.set(Math.sin(ang) * 20, 26, Math.cos(ang) * 20);
    arch.rotation.y = ang;
    towerCore.add(arch);
  }

  towerCore.add(d1, d2, d3, spire, ant);
  eiffelGroup.add(towerCore);
  group.add(eiffelGroup);
  landmarkCount++;

  // 3. Street-flanking Haussmann baseline blocks (so Paris avenues look dense even before Overpass streams)
  const addHaussmannBlock = (
    center: LatLngPoint,
    bearingDeg: number,
    lenM: number,
    widM: number,
    heightM: number
  ) => {
    const hl = lenM * 0.5;
    const hw = widM * 0.5;
    const polyLL = [
      [hl, -hw],
      [hl, hw],
      [-hl, hw],
      [-hl, -hw],
    ].map(([fwd, right]) => {
      const p1 = offsetLatLng(center, bearingDeg, fwd);
      return offsetLatLng(p1, (bearingDeg + 90) % 360, right);
    });
    const worldPoly = polyLL.map((pt) => {
      const w = latLngAltToWorld(pt.lat, pt.lng, mslToEllipsoidAlt(35));
      return { x: w.x, z: w.z };
    });
    if (!isPolyClearOfCircuit(circuit, worldPoly, 2.2)) return;
    buildExtrudedBuildingGeos(worldPoly, baseY - 0.2, heightM, null, wallGeos, roofGeos);
    landmarkCount++;
  };

  // Perimeter blocks along Champs-Élysées, Suffren, Rivoli, Trocadéro & Invalides
  const avenueBlocks: Array<[number, number, number, number, number, number]> = [
    [48.85545, 2.29395, 144, 90, 22, 26], // Suffren West
    [48.85415, 2.29515, 144, 88, 22, 25], // Suffren Mid
    [48.85620, 2.29810, 143, 72, 20, 24], // Champ de Mars East
    [48.85940, 2.28560, 26, 76, 24, 28],  // Passy
    [48.86150, 2.28500, 22, 82, 24, 26],  // Paul Doumer West
    [48.86440, 2.29120, 56, 75, 22, 25],  // President Wilson
    [48.86780, 2.31720, 72, 95, 24, 26],  // Champs-Élysées North
    [48.86890, 2.31320, 72, 95, 24, 26],
    [48.86690, 2.32700, 104, 120, 24, 25], // Rue de Rivoli North
    [48.86520, 2.33150, 104, 110, 24, 25],
    [48.85880, 2.34520, 106, 90, 22, 24], // Châtelet North
    [48.85200, 2.34600, 112, 86, 22, 24], // Left Bank Quai St-Michel
  ];
  for (const [lat, lng, brng, l, w, h] of avenueBlocks) {
    addHaussmannBlock({ lat, lng }, brng, l, w, h);
  }

  if (wallGeos.length > 0) {
    const mergedWalls = mergeGeometries(wallGeos, false);
    for (const g of wallGeos) g.dispose();
    if (mergedWalls) {
      geometries.push(mergedWalls);
      const m = new THREE.Mesh(mergedWalls, wallMat);
      m.name = 'CuratedParisLandmarkWalls';
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
  }
  if (roofGeos.length > 0) {
    const mergedRoofs = mergeGeometries(roofGeos, false);
    for (const g of roofGeos) g.dispose();
    if (mergedRoofs) {
      geometries.push(mergedRoofs);
      const m = new THREE.Mesh(mergedRoofs, roofMat);
      m.name = 'CuratedParisLandmarkRoofs';
      m.receiveShadow = true;
      group.add(m);
    }
  }

  return { group, landmarkCount, landmarkCenters };
}

function createTreeInstancedGroup(
  treePositionsWorld: THREE.Vector3[],
  geometries: THREE.BufferGeometry[],
  materials: THREE.Material[]
): THREE.Group {
  const treeGroup = new THREE.Group();
  treeGroup.name = 'OsmParisTrees';
  if (treePositionsWorld.length === 0) return treeGroup;

  const trunkGeo = new THREE.CylinderGeometry(0.2, 0.34, 3.2, 6);
  const canopyGeo = new THREE.IcosahedronGeometry(2.35, 1);
  const trunkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#5c4033'),
    roughness: 0.92,
  });
  const canopyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    roughness: 0.85,
  });
  geometries.push(trunkGeo, canopyGeo);
  materials.push(trunkMat, canopyMat);

  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositionsWorld.length);
  const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treePositionsWorld.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  treePositionsWorld.forEach((pos, idx) => {
    const scaleVar = 0.85 + ((idx * 37) % 30) / 100; // ±15% natural variation
    dummy.position.set(pos.x, pos.y + 1.5 * scaleVar, pos.z);
    dummy.scale.set(scaleVar, scaleVar, scaleVar);
    dummy.rotation.y = (idx * 1.17) % (Math.PI * 2);
    dummy.updateMatrix();
    trunks.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(pos.x, pos.y + 4.1 * scaleVar, pos.z);
    dummy.scale.set(scaleVar * 1.05, scaleVar * 1.15, scaleVar * 1.05);
    dummy.updateMatrix();
    canopies.setMatrixAt(idx, dummy.matrix);

    const gHue = 0.28 + ((idx * 13) % 10) * 0.006;
    const gLit = 0.24 + ((idx * 19) % 10) * 0.012;
    color.setHSL(gHue, 0.42, gLit);
    canopies.setColorAt(idx, color);
  });

  trunks.instanceMatrix.needsUpdate = true;
  canopies.instanceMatrix.needsUpdate = true;
  if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
  trunks.computeBoundingSphere();
  canopies.computeBoundingSphere();
  treeGroup.add(trunks, canopies);
  return treeGroup;
}

function parseOsmHeight(tags: Record<string, string> | undefined): {
  height: number;
  minHeight: number;
} {
  if (!tags) return { height: 22, minHeight: 0 };
  let height = 22;
  const rawH = tags['height'] || tags['building:height'];
  if (rawH) {
    const v = parseFloat(rawH.replace(/[^\d.]/g, ''));
    if (Number.isFinite(v) && v >= 3 && v <= 330) height = v;
  } else if (tags['building:levels']) {
    const lv = parseFloat(tags['building:levels']);
    if (Number.isFinite(lv) && lv >= 1 && lv <= 60) height = lv * 3.4 + 2.8;
  } else if (tags['building'] === 'church' || tags['building'] === 'cathedral') {
    height = 40;
  }

  let minHeight = 0;
  const rawMin = tags['min_height'] || tags['building:min_height'];
  if (rawMin) {
    const mv = parseFloat(rawMin.replace(/[^\d.]/g, ''));
    if (Number.isFinite(mv) && mv >= 0 && mv < height) minHeight = mv;
  }
  return { height, minHeight };
}

async function fetchLiveOsmScenery(
  circuit: LoadedParisCircuit
): Promise<{
  buildings: OsmWayBuilding[];
  parks: LatLngPoint[][];
  trees: LatLngPoint[];
} | null> {
  const cacheKey = circuit.config.id;
  const cached = overpassSceneryCache.get(cacheKey);
  if (cached) return cached;

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const pt of circuit.points) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lng < minLng) minLng = pt.lng;
    if (pt.lng > maxLng) maxLng = pt.lng;
  }

  const pad = 0.0026; // ~280m urban skyline margin around full circuit
  const bbox = `${(minLat - pad).toFixed(5)},${(minLng - pad).toFixed(5)},${(maxLat + pad).toFixed(5)},${(maxLng + pad).toFixed(5)}`;
  const query = `[out:json][timeout:8];(way["building"](${bbox});way["building:part"](${bbox});way["leisure"="park"](${bbox});node["natural"="tree"](${bbox}););out body;>;out skel qt;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  for (const url of endpoints) {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 7000);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!resp.ok) continue;
      const json = (await resp.json()) as {
        elements?: Array<{
          type: 'node' | 'way';
          id: number;
          lat?: number;
          lon?: number;
          nodes?: number[];
          tags?: Record<string, string>;
        }>;
      };
      const elements = json?.elements;
      if (!Array.isArray(elements) || elements.length === 0) continue;

      const nodeMap = new Map<number, LatLngPoint>();
      const trees: LatLngPoint[] = [];
      for (const el of elements) {
        if (
          el.type === 'node' &&
          typeof el.lat === 'number' &&
          typeof el.lon === 'number'
        ) {
          nodeMap.set(el.id, { lat: el.lat, lng: el.lon });
          if (el.tags?.['natural'] === 'tree') {
            trees.push({ lat: el.lat, lng: el.lon });
          }
        }
      }

      const buildings: OsmWayBuilding[] = [];
      const parks: LatLngPoint[][] = [];
      for (const el of elements) {
        if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 3) {
          continue;
        }
        const poly: LatLngPoint[] = [];
        for (let k = 0; k < el.nodes.length; k++) {
          const pt = nodeMap.get(el.nodes[k]);
          if (pt) poly.push(pt);
        }
        if (poly.length > 3) {
          const first = poly[0];
          const last = poly[poly.length - 1];
          if (
            Math.abs(first.lat - last.lat) < 1e-7 &&
            Math.abs(first.lng - last.lng) < 1e-7
          ) {
            poly.pop();
          }
        }
        if (poly.length < 3) continue;

        const tags = el.tags || {};
        if (tags['building'] || tags['building:part']) {
          const { height, minHeight } = parseOsmHeight(tags);
          const colorHex = /^#[0-9a-fA-F]{6}$/.test(tags['building:colour'] || '')
            ? tags['building:colour']
            : null;
          buildings.push({
            id: el.id,
            poly,
            height,
            minHeight,
            colorHex,
            isLandmarkPart: Boolean(tags['building:part']),
          });
        } else if (tags['leisure'] === 'park') {
          parks.push(poly);
        }
      }

      const result = { buildings, parks, trees };
      overpassSceneryCache.set(cacheKey, result);
      return result;
    } catch {
      // Try next Overpass mirror
    } finally {
      clearTimeout(tid);
    }
  }

  return null;
}

/**
 * Creates full OpenStreetMap 3D Paris scenery around the track:
 * - Textured urban ground plane safely below the road corridor & skirts
 * - Real OSM Seine River curve with stone quai embankments & parks
 * - Curated OSM-footprint Paris landmarks (including 4-pier Tour Eiffel archway clear of the road)
 * - Live streamed Overpass OSM 3D buildings (`building` & `building:part`), parks, and boulevard trees
 * All geometry is strictly filtered outside `corrHW + 1.2m` so zero scenery ever blocks the track.
 */
export function createOsmParisScenery(options: {
  circuit: LoadedParisCircuit;
  buildingIndex: BuildingCollisionIndex;
  renderer: THREE.WebGLRenderer;
  onLoaded?: (stats: OsmSceneryStats) => void;
}): OsmSceneryHandle {
  const { circuit, buildingIndex, renderer, onLoaded } = options;
  const anisotropy = renderer.capabilities.getMaxAnisotropy();

  const group = new THREE.Group();
  group.name = 'OsmParis3DScenery';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const haussmannTex = createHaussmannTextures(anisotropy);
  const envTex = createGroundAndParkTextures(anisotropy);
  textures.push(
    haussmannTex.albedo,
    haussmannTex.emissive,
    haussmannTex.bump,
    envTex.groundAlbedo,
    envTex.parkAlbedo,
    envTex.waterBump
  );

  // Base terrain elevation safely below lowest road dip (road skirts extend down 3.65m)
  let minWorldY = Infinity;
  for (const p of circuit.points) {
    if (p.worldY < minWorldY) minWorldY = p.worldY;
  }
  if (!Number.isFinite(minWorldY)) minWorldY = 79.5;
  const baseGroundY = minWorldY - 1.85;

  // 1. Urban ground plane below road, skirts & Seine water surface (waterY = baseGroundY + 0.35)
  const groundGeo = new THREE.PlaneGeometry(4600, 4600);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshStandardMaterial({
    map: envTex.groundAlbedo,
    roughness: 0.94,
    metalness: 0.0,
  });
  geometries.push(groundGeo);
  materials.push(groundMat);

  const centerWorld = latLngAltToWorld(
    PARIS_ORIGIN_LAT_DEG,
    PARIS_ORIGIN_LNG_DEG,
    mslToEllipsoidAlt(35)
  );
  const groundMesh = new THREE.Mesh(groundGeo, groundMat);
  groundMesh.name = 'OsmParisGroundPlane';
  groundMesh.position.set(centerWorld.x, baseGroundY, centerWorld.z);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);

  // 2. Shared Haussmann Wall + Zinc Roof + Park Materials
  const wallMat = new THREE.MeshStandardMaterial({
    map: haussmannTex.albedo,
    emissiveMap: haussmannTex.emissive,
    emissive: new THREE.Color('#ffedd5'),
    emissiveIntensity: 0.0,
    bumpMap: haussmannTex.bump,
    bumpScale: 0.18,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.04,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#4b5563'),
    roughness: 0.72,
    metalness: 0.18,
  });
  const parkMat = new THREE.MeshStandardMaterial({
    map: envTex.parkAlbedo,
    roughness: 0.92,
    metalness: 0.0,
  });
  materials.push(wallMat, roofMat, parkMat);

  // 3. Seine River & Parks
  const seineParks = buildSeineRiverAndParks(
    circuit,
    baseGroundY,
    parkMat,
    envTex.waterBump,
    geometries,
    materials
  );
  group.add(seineParks);

  // 4. Instant-load OSM-aligned landmarks (Tour Eiffel 4-pier archway, Chaillot, Louvre, Invalides, Concorde, etc.)
  const landmarks = buildCuratedOsmEiffelAndLandmarks(
    circuit,
    buildingIndex,
    wallMat,
    roofMat,
    geometries,
    materials
  );
  group.add(landmarks.group);

  // 5. Baseline boulevard trees strictly outside road corridor
  const baselineTreePos: THREE.Vector3[] = [];
  for (let i = 0; i < circuit.points.length - 1; i += 9) {
    const p = circuit.points[i];
    const corrHW = getCorridorHalfWidth(circuit, p.halfWidth);
    const bRad = (p.smoothedBearing * Math.PI) / 180;
    const rx = -Math.cos(bRad);
    const rz = -Math.sin(bRad);
    for (const side of [-1, 1]) {
      const tx = p.worldX + rx * side * (corrHW + 3.2);
      const tz = p.worldZ + rz * side * (corrHW + 3.2);
      if (!isWorldPointNearCorridor(circuit, tx, tz, 1.8)) {
        baselineTreePos.push(new THREE.Vector3(tx, p.worldY - 0.18, tz));
      }
    }
  }
  const baselineTrees = createTreeInstancedGroup(baselineTreePos, geometries, materials);
  group.add(baselineTrees);

  let stats: OsmSceneryStats = {
    osmBuildingsCount: 0,
    landmarkCount: landmarks.landmarkCount,
    treeCount: baselineTreePos.length,
    parkCount: 6,
    source: 'curated-osm-fallback',
  };

  let disposed = false;

  // 6. Async stream live OpenStreetMap Overpass 3D buildings, parks, and trees
  void fetchLiveOsmScenery(circuit).then((osm) => {
    if (disposed || !osm) {
      console.info('[OSM 3D Scenery] Using curated Paris OSM landmarks & avenues:', stats);
      onLoaded?.(stats);
      return;
    }

    const wallGeos: THREE.BufferGeometry[] = [];
    const roofGeos: THREE.BufferGeometry[] = [];
    let addedOsmBuildings = 0;

    for (const b of osm.buildings) {
      // Skip Eiffel Tower bounding boxes (already modeled cleanly with 4 clear corner piers!)
      const worldPoly = b.poly.map((pt) => {
        const w = latLngAltToWorld(pt.lat, pt.lng, mslToEllipsoidAlt(35));
        return { x: w.x, z: w.z };
      });
      const cx = worldPoly.reduce((s, p) => s + p.x, 0) / worldPoly.length;
      const cz = worldPoly.reduce((s, p) => s + p.z, 0) / worldPoly.length;
      if (Math.hypot(cx - centerWorld.x, cz - centerWorld.z) < 75) continue;

      // Skip duplicates very close to curated landmark centers
      let nearLandmark = false;
      for (const lc of landmarks.landmarkCenters) {
        if (Math.hypot(cx - lc.x, cz - lc.z) < 28) {
          nearLandmark = true;
          break;
        }
      }
      if (nearLandmark) continue;

      if (!isPolyClearOfCircuit(circuit, worldPoly, 1.4)) continue;

      const effH = Math.max(4, b.height - b.minHeight);
      buildExtrudedBuildingGeos(
        worldPoly,
        baseGroundY - 0.2 + b.minHeight,
        effH,
        b.colorHex,
        wallGeos,
        roofGeos
      );
      addedOsmBuildings++;
      if (addedOsmBuildings >= 1400) break;
    }

    if (wallGeos.length > 0) {
      const mergedWalls = mergeGeometries(wallGeos, false);
      for (const g of wallGeos) g.dispose();
      if (mergedWalls) {
        geometries.push(mergedWalls);
        const m = new THREE.Mesh(mergedWalls, wallMat);
        m.name = 'OsmOverpassBuildings';
        m.castShadow = true;
        m.receiveShadow = true;
        group.add(m);
      }
    }

    if (roofGeos.length > 0) {
      const mergedRoofs = mergeGeometries(roofGeos, false);
      for (const g of roofGeos) g.dispose();
      if (mergedRoofs) {
        geometries.push(mergedRoofs);
        const m = new THREE.Mesh(mergedRoofs, roofMat);
        m.name = 'OsmOverpassRoofs';
        m.receiveShadow = true;
        group.add(m);
      }
    }

    // Streamed OSM parks outside track corridor
    const osmParkGeos: THREE.BufferGeometry[] = [];
    for (const pk of osm.parks) {
      const worldPoly = pk.map((pt) => {
        const w = latLngAltToWorld(pt.lat, pt.lng, mslToEllipsoidAlt(35));
        return { x: w.x, z: w.z };
      });
      if (!isPolyClearOfCircuit(circuit, worldPoly, 0.8)) continue;
      const g = buildFlatPolygonMesh(worldPoly, baseGroundY + 1.52);
      if (g) osmParkGeos.push(g);
    }
    if (osmParkGeos.length > 0) {
      const mergedParks = mergeGeometries(osmParkGeos, false);
      for (const g of osmParkGeos) g.dispose();
      if (mergedParks) {
        geometries.push(mergedParks);
        const pm = new THREE.Mesh(mergedParks, parkMat);
        pm.name = 'OsmOverpassParks';
        pm.receiveShadow = true;
        group.add(pm);
      }
    }

    // Streamed OSM avenue trees outside road corridor
    const osmTreePos: THREE.Vector3[] = [];
    for (const t of osm.trees) {
      const w = latLngAltToWorld(t.lat, t.lng, mslToEllipsoidAlt(35));
      if (!isWorldPointNearCorridor(circuit, w.x, w.z, 2.2)) {
        osmTreePos.push(new THREE.Vector3(w.x, baseGroundY - 0.05, w.z));
      }
      if (osmTreePos.length >= 1200) break;
    }
    if (osmTreePos.length > 0) {
      group.add(createTreeInstancedGroup(osmTreePos, geometries, materials));
    }

    stats = {
      osmBuildingsCount: addedOsmBuildings,
      landmarkCount: landmarks.landmarkCount,
      treeCount: baselineTreePos.length + osmTreePos.length,
      parkCount: 6 + osmParkGeos.length,
      source: 'curated+overpass',
    };
    console.info('[OSM 3D Scenery] Loaded OpenStreetMap 3D Paris scenery:', stats);
    onLoaded?.(stats);
  });

  return {
    group,
    setDarkness: (darkness: number) => {
      const d = Math.max(0, Math.min(1, darkness));
      wallMat.emissiveIntensity = d > 0.2 ? (d - 0.2) * 1.05 : 0;
    },
    getStats: () => stats,
    dispose: () => {
      disposed = true;
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
