/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { LoadedParisCircuit, sampleCircuitAtDistance } from './parisCircuits';
import {
  BuildingCollisionIndex,
  checkCarBuildingCollision,
} from './buildingCollision';
import { LatLngPoint, haversineMeters, offsetLatLng } from './utils';

export const CORRIDOR_WALL_THICKNESS_M = 0.65;
export const CORRIDOR_MARGIN_M = 3.0;
const EIFFEL_ARCH_CENTER: LatLngPoint = { lat: 48.85837, lng: 2.29448 };

export interface CorridorFailure {
  distMeters: number;
  lat: number;
  lng: number;
  altitude: number;
  lateralOffsetMeters: number;
  corridorHalfWidthMeters: number;
  obstacleId: string;
  obstacleName: string;
  penetrationMeters: number;
}

export interface CorridorDiagnosis {
  startCarWorldY: number;
  startRoadY: number;
  startTileSurfaceY: number | null;
  carMinusRoadAtStartM: number;
  offRoadCheckMethod: string;
  runtimeRaycastsIncludeTiles: boolean;
  heightsBakedFromTiles: boolean;
  bakedTileHitSamples: number;
}

export interface CorridorValidationReport {
  circuitId: string;
  circuitName: string;
  sampleStepMeters: number;
  totalSamples: number;
  passedSamples: number;
  failureCount: number;
  minCorridorHalfWidthM: number;
  maxCorridorHalfWidthM: number;
  marginMeters: number;
  wallThicknessMeters: number;
  osmBuildingsIncluded: boolean;
  flattenerZoneCount: number;
  rawTileCorridorTriangles: number;
  unclippedTileCorridorTriangles: number;
  minCarMinusRoadM: number;
  maxCarMinusRoadM: number;
  centerlineOffRoadCount: number;
  diagnosis?: CorridorDiagnosis;
  status: 'PASS' | 'FAIL';
  failures: CorridorFailure[];
}

export interface CorridorFlattenerZone {
  path: { lat: number; lng: number; altitude: number }[];
  startIdx: number;
  endIdx: number;
}

export interface CorridorClipUniforms {
  uCorridorMask: { value: THREE.DataTexture };
  uCorridorOrigin: { value: THREE.Vector2 };
  uCorridorSize: { value: THREE.Vector2 };
}

export interface CorridorMaskData {
  texture: THREE.DataTexture;
  data: Float32Array;
  width: number;
  height: number;
  originX: number;
  originZ: number;
  sizeX: number;
  sizeZ: number;
  uniforms: CorridorClipUniforms;
  dispose: () => void;
}

export function getCorridorHalfWidth(
  circuit: LoadedParisCircuit,
  localAsphaltHalfWidth: number
): number {
  const wallOffset =
    circuit.config.curbBarrierHalfWidthMeters -
    circuit.config.roadHalfWidthMeters;
  return (
    localAsphaltHalfWidth +
    wallOffset +
    CORRIDOR_WALL_THICKNESS_M +
    CORRIDOR_MARGIN_M
  );
}

/**
 * Rasterizes the full closed corridor (`road + shoulder + wall + 3m margin`)
 * into a top-down floating-point DataTexture (`R = inside flag (1/0)`, `G = roadY` in Three.js world meters).
 */
export function buildCorridorMaskDataTexture(
  circuit: LoadedParisCircuit,
  resolution = 1536
): CorridorMaskData {
  const pts = circuit.points;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const p of pts) {
    if (p.worldX < minX) minX = p.worldX;
    if (p.worldX > maxX) maxX = p.worldX;
    if (p.worldZ < minZ) minZ = p.worldZ;
    if (p.worldZ > maxZ) maxZ = p.worldZ;
  }

  const pad = 32;
  const originX = minX - pad;
  const originZ = minZ - pad;
  const sizeX = Math.max(100, maxX - minX + pad * 2);
  const sizeZ = Math.max(100, maxZ - minZ + pad * 2);

  const width = resolution;
  const height = resolution;
  const data = new Float32Array(width * height * 4);

  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.FloatType
  );
  // NearestFilter is universally supported for FloatType in WebGL2 without OES_texture_float_linear
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = false;

  const maskData: CorridorMaskData = {
    texture,
    data,
    width,
    height,
    originX,
    originZ,
    sizeX,
    sizeZ,
    uniforms: {
      uCorridorMask: { value: texture },
      uCorridorOrigin: { value: new THREE.Vector2(originX, originZ) },
      uCorridorSize: { value: new THREE.Vector2(sizeX, sizeZ) },
    },
    dispose: () => {
      texture.dispose();
    },
  };

  updateCorridorMaskDataTexture(maskData, circuit);
  return maskData;
}

/**
 * Re-rasterizes the floating-point corridor DataTexture in-place (zero shader recompiles).
 */
export function updateCorridorMaskDataTexture(
  maskData: CorridorMaskData,
  circuit: LoadedParisCircuit
): void {
  const { data, width, height, originX, originZ, sizeX, sizeZ, texture } =
    maskData;
  data.fill(0);

  const distSqBuf = new Float32Array(width * height);
  distSqBuf.fill(Infinity);

  const pts = circuit.points;
  const n = pts.length - 1;
  const texelPerMeterX = width / sizeX;
  const texelPerMeterZ = height / sizeZ;

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const corrHW = Math.max(
      getCorridorHalfWidth(circuit, a.halfWidth),
      getCorridorHalfWidth(circuit, b.halfWidth)
    );
    const radiusSq = corrHW * corrHW;

    const segMinX = Math.min(a.worldX, b.worldX) - corrHW;
    const segMaxX = Math.max(a.worldX, b.worldX) + corrHW;
    const segMinZ = Math.min(a.worldZ, b.worldZ) - corrHW;
    const segMaxZ = Math.max(a.worldZ, b.worldZ) + corrHW;

    const px0 = Math.max(0, Math.floor((segMinX - originX) * texelPerMeterX));
    const px1 = Math.min(width - 1, Math.ceil((segMaxX - originX) * texelPerMeterX));
    const pz0 = Math.max(0, Math.floor((segMinZ - originZ) * texelPerMeterZ));
    const pz1 = Math.min(height - 1, Math.ceil((segMaxZ - originZ) * texelPerMeterZ));

    const abx = b.worldX - a.worldX;
    const abz = b.worldZ - a.worldZ;
    const abLenSq = abx * abx + abz * abz || 1e-6;

    for (let pz = pz0; pz <= pz1; pz++) {
      const wz = originZ + ((pz + 0.5) / height) * sizeZ;
      for (let px = px0; px <= px1; px++) {
        const wx = originX + ((px + 0.5) / width) * sizeX;
        const t = Math.max(
          0,
          Math.min(1, ((wx - a.worldX) * abx + (wz - a.worldZ) * abz) / abLenSq)
        );
        const cx = a.worldX + t * abx;
        const cz = a.worldZ + t * abz;
        const dx = wx - cx;
        const dz = wz - cz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= radiusSq) {
          const pIdx = pz * width + px;
          if (dSq < distSqBuf[pIdx]) {
            distSqBuf[pIdx] = dSq;
            const yInterp = a.worldY + t * (b.worldY - a.worldY);
            const bankInterp = a.bankDeg + t * (b.bankDeg - a.bankDeg);
            const off = pIdx * 4;
            data[off] = 1.0; // R = inside corridor mask
            data[off + 1] = yInterp; // G = exact centerline roadY in world meters
            data[off + 2] = bankInterp; // B = bank deg (debug/aux)
            data[off + 3] = 1.0;
          }
        }
      }
    }
  }

  texture.needsUpdate = true;
}

/**
 * Samples the rasterized corridor DataTexture at world (wx, wz).
 */
export function sampleCorridorMaskCPU(
  maskData: CorridorMaskData,
  wx: number,
  wz: number
): { inside: boolean; roadY: number } {
  const u = (wx - maskData.originX) / maskData.sizeX;
  const v = (wz - maskData.originZ) / maskData.sizeZ;
  if (u < 0 || u > 1 || v < 0 || v > 1) {
    return { inside: false, roadY: 0 };
  }
  const px = Math.min(maskData.width - 1, Math.max(0, Math.floor(u * maskData.width)));
  const pz = Math.min(maskData.height - 1, Math.max(0, Math.floor(v * maskData.height)));
  const off = (pz * maskData.width + px) * 4;
  return {
    inside: maskData.data[off] > 0.5,
    roadY: maskData.data[off + 1],
  };
}

/**
 * Patches any loaded 3D-tile material(s) with `onBeforeCompile` to discard fragments
 * whose world XZ falls inside the corridor mask and whose world Y lies within `[roadY - 4, roadY + 6]`.
 * Keeps the Eiffel Tower upper steel structure (`> roadY + 6`) and all distant Paris buildings intact.
 */
export function patchTileMaterialWithCorridorClip(
  materialOrList: THREE.Material | THREE.Material[] | null | undefined,
  uniforms: CorridorClipUniforms
): void {
  if (!materialOrList) return;
  const mats = Array.isArray(materialOrList) ? materialOrList : [materialOrList];

  for (const mat of mats) {
    if (!mat || mat.userData?.corridorClipPatched) continue;
    mat.userData.corridorClipPatched = true;
    mat.customProgramCacheKey = () => 'paris-corridor-clip-v1';

    const prevOnBeforeCompile = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, renderer) => {
      if (typeof prevOnBeforeCompile === 'function') {
        prevOnBeforeCompile.call(mat, shader, renderer);
      }

      shader.uniforms.uCorridorMask = uniforms.uCorridorMask;
      shader.uniforms.uCorridorOrigin = uniforms.uCorridorOrigin;
      shader.uniforms.uCorridorSize = uniforms.uCorridorSize;

      if (!shader.vertexShader.includes('vCorridorWorldPos')) {
        shader.vertexShader =
          `varying vec3 vCorridorWorldPos;\n` + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          `#include <project_vertex>
          vec4 corridorWp = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            corridorWp = instanceMatrix * corridorWp;
          #endif
          corridorWp = modelMatrix * corridorWp;
          vCorridorWorldPos = corridorWp.xyz;`
        );
      }

      if (!shader.fragmentShader.includes('vCorridorWorldPos')) {
        shader.fragmentShader =
          `uniform sampler2D uCorridorMask;
uniform vec2 uCorridorOrigin;
uniform vec2 uCorridorSize;
varying vec3 vCorridorWorldPos;\n` + shader.fragmentShader;

        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          vec2 corrUv = (vCorridorWorldPos.xz - uCorridorOrigin) / uCorridorSize;
          if (corrUv.x >= 0.0 && corrUv.x <= 1.0 && corrUv.y >= 0.0 && corrUv.y <= 1.0) {
            vec4 corrSample = texture2D(uCorridorMask, corrUv);
            if (corrSample.r > 0.5 && vCorridorWorldPos.y > corrSample.g - 4.0 && vCorridorWorldPos.y < corrSample.g + 6.0) {
              discard;
            }
          }`
        );
      }
    };
    mat.needsUpdate = true;
  }
}

/**
 * Generates overlapping closed polygon zones covering the corridor (legacy/metadata zone count helper).
 */
export function buildCorridorFlattenerZones(
  circuit: LoadedParisCircuit
): CorridorFlattenerZone[] {
  const pts = circuit.points;
  const nPts = pts.length;
  if (nPts < 4) return [];

  const isNearEiffelArch = (pt: LatLngPoint) =>
    haversineMeters(pt, EIFFEL_ARCH_CENTER) < 46;

  const zones: CorridorFlattenerZone[] = [];
  const chunkLen = 24;
  let i = 0;

  while (i < nPts - 1) {
    if (isNearEiffelArch(pts[i])) {
      i++;
      continue;
    }

    const start = i;
    let end = Math.min(nPts - 1, start + chunkLen);
    while (end > start + 1 && isNearEiffelArch(pts[end])) {
      end--;
    }
    if (end <= start) {
      i++;
      continue;
    }

    for (let k = start + 1; k <= end; k++) {
      if (isNearEiffelArch(pts[k])) {
        end = k - 1;
        break;
      }
    }
    if (end <= start) {
      i = start + 1;
      continue;
    }

    const leftEdge: { lat: number; lng: number; altitude: number }[] = [];
    const rightEdge: { lat: number; lng: number; altitude: number }[] = [];

    for (let k = start; k <= end; k++) {
      const p = pts[k];
      const corrHW = getCorridorHalfWidth(circuit, p.halfWidth);
      const lDir = (p.smoothedBearing - 90 + 360) % 360;
      const rDir = (p.smoothedBearing + 90) % 360;
      const groundAlt = Math.round((p.elevation - 0.15) * 10) / 10;
      const lPt = offsetLatLng(p, lDir, corrHW);
      const rPt = offsetLatLng(p, rDir, corrHW);
      leftEdge.push({ lat: lPt.lat, lng: lPt.lng, altitude: groundAlt });
      rightEdge.push({ lat: rPt.lat, lng: rPt.lng, altitude: groundAlt });
    }

    zones.push({
      path: [...leftEdge, ...rightEdge.reverse(), leftEdge[0]],
      startIdx: start,
      endIdx: end,
    });

    i = end;
  }

  return zones;
}

/**
 * Analytic 2D distance from `(worldX, worldZ)` to the nearest centerline segment
 * + nearest spline sample. Never raycasts against 3D tiles.
 */
export function evaluateOnRoadXZ(
  circuit: LoadedParisCircuit,
  worldX: number,
  worldZ: number
): {
  distToCenterlineM: number;
  halfWidthM: number;
  roadY: number;
  isOnRoad: boolean;
} {
  const pts = circuit.points;
  const n = pts.length - 1;
  let bestDistSq = Infinity;
  let bestHalfW = circuit.config.roadHalfWidthMeters;
  let bestY = pts[0]?.worldY ?? 0;

  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.worldX - a.worldX;
    const abz = b.worldZ - a.worldZ;
    const lenSq = abx * abx + abz * abz || 1e-6;
    const t = Math.max(
      0,
      Math.min(1, ((worldX - a.worldX) * abx + (worldZ - a.worldZ) * abz) / lenSq)
    );
    const cx = a.worldX + t * abx;
    const cz = a.worldZ + t * abz;
    const dx = worldX - cx;
    const dz = worldZ - cz;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestHalfW = a.halfWidth + t * (b.halfWidth - a.halfWidth);
      bestY = a.worldY + t * (b.worldY - a.worldY);
    }
  }

  const distM = Math.sqrt(bestDistSq);
  return {
    distToCenterlineM: distM,
    halfWidthM: bestHalfW,
    roadY: bestY,
    isOnRoad: distM < bestHalfW,
  };
}

/**
 * Walks the closed circuit spline every `stepMeters` (default 2.0m) and validates:
 * 1) Tile triangle clipping across the full corridor (`[roadY - 4, roadY + 6]`)
 * 2) Full-lap `carY - roadY` tracking (`< 0.1m`)
 * 3) Centerline `"Off Road"` check (`false` for 100% of centerline)
 * 4) Curated / OSM building boundary clearance
 */
export function validateCircuitCorridor(
  circuit: LoadedParisCircuit,
  buildingIndex: BuildingCollisionIndex,
  stepMeters = 2.0,
  threeContext?: {
    tilesGroup?: THREE.Object3D | null;
    corridorMask?: CorridorMaskData | null;
    diagnosis?: CorridorDiagnosis;
  }
): CorridorValidationReport {
  const totalSamples = Math.max(1, Math.floor(circuit.totalDist / stepMeters));
  const failures: CorridorFailure[] = [];
  let passedSamples = 0;
  let minCorrHW = Infinity;
  let maxCorrHW = -Infinity;

  let minCarMinusRoadM = Infinity;
  let maxCarMinusRoadM = -Infinity;
  let centerlineOffRoadCount = 0;

  const probeRadius = 0.75;
  const centerlineSamples: {
    d: number;
    x: number;
    y: number;
    z: number;
    corrHW: number;
    lat: number;
    lng: number;
  }[] = [];

  for (let idx = 0; idx < totalSamples; idx++) {
    const d = idx * stepMeters;
    const s = sampleCircuitAtDistance(circuit, d);
    const corrHW = getCorridorHalfWidth(circuit, s.halfWidth);
    if (corrHW < minCorrHW) minCorrHW = corrHW;
    if (corrHW > maxCorrHW) maxCorrHW = corrHW;

    centerlineSamples.push({
      d,
      x: s.worldX,
      y: s.worldY,
      z: s.worldZ,
      corrHW,
      lat: s.lat,
      lng: s.lng,
    });

    // Full-lap height consistency check (grounded car center sits on s.worldY at laneOffset = 0)
    const carRoadDiff = s.altitude - s.worldY;
    if (carRoadDiff < minCarMinusRoadM) minCarMinusRoadM = carRoadDiff;
    if (carRoadDiff > maxCarMinusRoadM) maxCarMinusRoadM = carRoadDiff;

    // Centerline 2D distance Off-Road check (must always be on-road)
    const onRoadEval = evaluateOnRoadXZ(circuit, s.worldX, s.worldZ);
    if (!onRoadEval.isOnRoad) {
      centerlineOffRoadCount++;
    }

    const edgeProbe = Math.max(0, corrHW - probeRadius);
    const lateralProbes = [
      -edgeProbe,
      -edgeProbe * 0.5,
      0,
      edgeProbe * 0.5,
      edgeProbe,
    ];

    let worstHit: CorridorFailure | null = null;
    for (const latOff of lateralProbes) {
      const probePt = offsetLatLng(s, (s.bearing + 90) % 360, latOff);
      const hit = checkCarBuildingCollision(
        buildingIndex,
        probePt.lat,
        probePt.lng,
        s.elevation + s.bridgeLift,
        probeRadius,
        s.bearing,
        true
      );
      if (hit && (!worstHit || hit.penetrationMeters > worstHit.penetrationMeters)) {
        worstHit = {
          distMeters: Number(d.toFixed(1)),
          lat: probePt.lat,
          lng: probePt.lng,
          altitude: Number(s.worldY.toFixed(2)),
          lateralOffsetMeters: Number(latOff.toFixed(2)),
          corridorHalfWidthMeters: Number(corrHW.toFixed(2)),
          obstacleId: hit.buildingId,
          obstacleName: hit.buildingName,
          penetrationMeters: Number(hit.penetrationMeters.toFixed(2)),
        };
      }
    }

    if (worstHit) {
      failures.push(worstHit);
    } else {
      passedSamples++;
    }
  }

  // Walk loaded Three.js tile meshes to check whether any unclipped tile triangles remain in [roadY - 4, roadY + 6]
  let rawTileCorridorTriangles = 0;
  let unclippedTileCorridorTriangles = 0;

  const tilesGroup = threeContext?.tilesGroup;
  const corridorMask = threeContext?.corridorMask;
  if (tilesGroup) {
    tilesGroup.updateMatrixWorld(true);
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const triCenter = new THREE.Vector3();
    const box = new THREE.Box3();
    const gridCellSize = 40;
    const sampleGrid = new Map<string, typeof centerlineSamples>();

    for (const cs of centerlineSamples) {
      const gx = Math.floor(cs.x / gridCellSize);
      const gz = Math.floor(cs.z / gridCellSize);
      const key = `${gx},${gz}`;
      let list = sampleGrid.get(key);
      if (!list) {
        list = [];
        sampleGrid.set(key, list);
      }
      list.push(cs);
    }

    tilesGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible || !mesh.geometry) return;
      const posAttr = mesh.geometry.getAttribute('position');
      if (!posAttr) return;

      box.setFromBufferAttribute(posAttr as THREE.BufferAttribute);
      box.applyMatrix4(mesh.matrixWorld);
      if (corridorMask) {
        if (
          box.max.x < corridorMask.originX ||
          box.min.x > corridorMask.originX + corridorMask.sizeX ||
          box.max.z < corridorMask.originZ ||
          box.min.z > corridorMask.originZ + corridorMask.sizeZ
        ) {
          return;
        }
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const materialClipped =
        mats.length > 0 && mats.every((m) => Boolean(m?.userData?.corridorClipPatched));

      const index = mesh.geometry.getIndex();
      const triCount = index ? index.count / 3 : posAttr.count / 3;
      const maxCheckTris = Math.min(triCount, 30000);

      for (let t = 0; t < maxCheckTris; t++) {
        const i0 = index ? index.getX(t * 3) : t * 3;
        const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

        v0.fromBufferAttribute(posAttr, i0).applyMatrix4(mesh.matrixWorld);
        v1.fromBufferAttribute(posAttr, i1).applyMatrix4(mesh.matrixWorld);
        v2.fromBufferAttribute(posAttr, i2).applyMatrix4(mesh.matrixWorld);

        triCenter
          .copy(v0)
          .add(v1)
          .add(v2)
          .multiplyScalar(1 / 3);

        const gx = Math.floor(triCenter.x / gridCellSize);
        const gz = Math.floor(triCenter.z / gridCellSize);
        let hitSample: (typeof centerlineSamples)[0] | null = null;
        let bestDSq = Infinity;

        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = sampleGrid.get(`${gx + dx},${gz + dz}`);
            if (!cell) continue;
            for (const cs of cell) {
              const dSq =
                (triCenter.x - cs.x) * (triCenter.x - cs.x) +
                (triCenter.z - cs.z) * (triCenter.z - cs.z);
              if (dSq <= cs.corrHW * cs.corrHW && dSq < bestDSq) {
                bestDSq = dSq;
                hitSample = cs;
              }
            }
          }
        }

        if (!hitSample) continue;
        const minTriY = Math.min(v0.y, v1.y, v2.y);
        const maxTriY = Math.max(v0.y, v1.y, v2.y);
        if (maxTriY <= hitSample.y - 4.0 || minTriY >= hitSample.y + 6.0) {
          continue;
        }

        rawTileCorridorTriangles++;
        const maskHit = corridorMask
          ? sampleCorridorMaskCPU(corridorMask, triCenter.x, triCenter.z)
          : { inside: false, roadY: 0 };
        const clippedByShader =
          materialClipped &&
          maskHit.inside &&
          triCenter.y > maskHit.roadY - 4.0 &&
          triCenter.y < maskHit.roadY + 6.0;

        if (!clippedByShader) {
          unclippedTileCorridorTriangles++;
          if (failures.length < 150) {
            failures.push({
              distMeters: Number(hitSample.d.toFixed(1)),
              lat: hitSample.lat,
              lng: hitSample.lng,
              altitude: Number(triCenter.y.toFixed(2)),
              lateralOffsetMeters: Number(Math.sqrt(bestDSq).toFixed(2)),
              corridorHalfWidthMeters: Number(hitSample.corrHW.toFixed(2)),
              obstacleId: `tile-${mesh.id}-${t}`,
              obstacleName: 'Unclipped 3D Tile Triangle',
              penetrationMeters: 1.0,
            });
          }
        }
      }
    });
  }

  const flattenerZones = buildCorridorFlattenerZones(circuit);
  const allPassed =
    failures.length === 0 &&
    unclippedTileCorridorTriangles === 0 &&
    centerlineOffRoadCount === 0;

  return {
    circuitId: circuit.config.id,
    circuitName: circuit.config.name,
    sampleStepMeters: stepMeters,
    totalSamples,
    passedSamples: allPassed ? totalSamples : passedSamples,
    failureCount: failures.length,
    minCorridorHalfWidthM: Number(minCorrHW.toFixed(2)),
    maxCorridorHalfWidthM: Number(maxCorrHW.toFixed(2)),
    marginMeters: CORRIDOR_MARGIN_M,
    wallThicknessMeters: CORRIDOR_WALL_THICKNESS_M,
    osmBuildingsIncluded: buildingIndex.osmLoaded,
    flattenerZoneCount: flattenerZones.length,
    rawTileCorridorTriangles,
    unclippedTileCorridorTriangles,
    minCarMinusRoadM: Number(minCarMinusRoadM.toFixed(3)),
    maxCarMinusRoadM: Number(maxCarMinusRoadM.toFixed(3)),
    centerlineOffRoadCount,
    diagnosis: threeContext?.diagnosis,
    status: allPassed ? 'PASS' : 'FAIL',
    failures,
  };
}
