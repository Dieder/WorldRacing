/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

export interface RoadMaterialSet {
  asphalt: THREE.MeshStandardMaterial;
  shoulder: THREE.MeshStandardMaterial;
  skirt: THREE.MeshStandardMaterial;
  kerb: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  markings: THREE.MeshStandardMaterial;
  boostPad: THREE.MeshStandardMaterial;
  dispose: () => void;
}

// Fast deterministic periodic hash noise in [0, 1] that tiles seamlessly across [0, period)
function hash2D(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let n = px * 374761393 + py * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function periodicValueNoise(
  u: number,
  v: number,
  freq: number,
  seed: number
): number {
  const fx = u * freq;
  const fy = v * freq;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const n00 = hash2D(x0, y0, freq, seed);
  const n10 = hash2D(x0 + 1, y0, freq, seed);
  const n01 = hash2D(x0, y0 + 1, freq, seed);
  const n11 = hash2D(x0 + 1, y0 + 1, freq, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/**
 * Generates seamless 512x512 procedural weathered asphalt albedo & linear bump textures
 * with ~5m tile repeat, fine aggregate speckle, darker tar patches, and large-scale noise.
 */
function buildAsphaltTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);
  const aData = aImg.data;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);
  const bData = bImg.data;

  // Base #2b2b2e -> (43, 43, 46)
  const baseR = 43;
  const baseG = 43;
  const baseB = 46;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Large-scale mottled wear (4-cycle & 8-cycle periodic)
      const macro =
        periodicValueNoise(u, v, 4, 11) * 0.65 +
        periodicValueNoise(u, v, 8, 29) * 0.35;

      // Darker weathered tar / aggregate patches
      const patchNoise = periodicValueNoise(u, v, 12, 71);
      const darkPatch = patchNoise < 0.32 ? (0.32 - patchNoise) / 0.32 : 0;

      // Medium grit
      const grit = periodicValueNoise(u, v, 48, 103);

      // Fine mineral speckle per pixel
      const fine = hash2D(x, y, size, 313);
      const brightFleck = fine > 0.945 ? 16 : fine < 0.08 ? -9 : (fine - 0.5) * 14;

      const delta =
        (macro - 0.5) * 14 +
        (grit - 0.5) * 12 +
        brightFleck -
        darkPatch * 13;

      aData[idx] = Math.max(18, Math.min(92, Math.round(baseR + delta)));
      aData[idx + 1] = Math.max(18, Math.min(92, Math.round(baseG + delta)));
      aData[idx + 2] = Math.max(20, Math.min(96, Math.round(baseB + delta + 1)));
      aData[idx + 3] = 255;

      // Height / bump channel (linear grayscale)
      const bumpVal = Math.max(
        0,
        Math.min(
          255,
          Math.round(128 + (grit - 0.5) * 90 + (fine - 0.5) * 125 - darkPatch * 30)
        )
      );
      bData[idx] = bumpVal;
      bData[idx + 1] = bumpVal;
      bData[idx + 2] = bumpVal;
      bData[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = maxAnisotropy;
  bumpMap.needsUpdate = true;

  return { map, bumpMap };
}

/**
 * Generates a worn matte white paint texture for road edge lines and centerline dashes.
 */
function buildWornMarkingsTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const data = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const idx = (y * w + x) * 4;
      const wear = periodicValueNoise(u, v, 8, 509);
      const speck = hash2D(x, y, 256, 701);
      // Softly feather lateral edges and chip paint lightly for realistic street look
      const edgeDist = Math.abs(u - 0.5) * 2;
      const edgeFade = Math.max(0, Math.min(1, (1 - edgeDist) * 4.5));
      const alpha = Math.max(
        0.35,
        Math.min(0.92, (0.72 + (wear - 0.5) * 0.28 + (speck - 0.5) * 0.14) * edgeFade)
      );
      data[idx] = 228;
      data[idx + 1] = 231;
      data[idx + 2] = 235;
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export function createRoadMaterialSet(
  renderer: THREE.WebGLRenderer
): RoadMaterialSet {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 4);
  const { map: asphaltMap, bumpMap: asphaltBump } =
    buildAsphaltTextures(maxAniso);
  const markingsMap = buildWornMarkingsTexture(maxAniso);

  const asphalt = new THREE.MeshStandardMaterial({
    map: asphaltMap,
    bumpMap: asphaltBump,
    bumpScale: 0.045,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.32,
  });

  const shoulder = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#202226'),
    map: asphaltMap,
    bumpMap: asphaltBump,
    bumpScale: 0.08,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.2,
  });

  const skirt = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#17191e'),
    roughness: 0.98,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const kerb = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: asphaltBump,
    bumpScale: 0.03,
    roughness: 0.85,
    metalness: 0.0,
  });

  const wall = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#303642'),
    roughness: 0.86,
    metalness: 0.08,
  });

  const markings = new THREE.MeshStandardMaterial({
    map: markingsMap,
    transparent: true,
    depthWrite: false,
    roughness: 0.88,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const boostPad = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#f59e0b'),
    emissive: new THREE.Color('#d97706'),
    emissiveIntensity: 0.9,
    roughness: 0.4,
    metalness: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  return {
    asphalt,
    shoulder,
    skirt,
    kerb,
    wall,
    markings,
    boostPad,
    dispose: () => {
      asphaltMap.dispose();
      asphaltBump.dispose();
      markingsMap.dispose();
      asphalt.dispose();
      shoulder.dispose();
      skirt.dispose();
      kerb.dispose();
      wall.dispose();
      markings.dispose();
      boostPad.dispose();
    },
  };
}
