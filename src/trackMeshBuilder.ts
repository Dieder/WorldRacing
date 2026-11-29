/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { LoadedParisCircuit, sampleCircuitAtDistance } from './parisCircuits';
import { RoadMaterialSet } from './asphaltMaterials';
import { getCorridorHalfWidth } from './corridorValidator';
import { PARIS_ORIGIN_LAT_DEG, PARIS_ORIGIN_LNG_DEG, latLngAltToWorld } from './geoFrame';

export interface StreetLampAnchor {
  lightPos: THREE.Vector3;
}

export interface BuiltTrackVisuals {
  root: THREE.Group;
  roadMesh: THREE.Mesh;
  lampAnchors: StreetLampAnchor[];
  lampBulbMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function buildStripGeometry(
  ringCount: number,
  leftPts: THREE.Vector3[],
  rightPts: THREE.Vector3[],
  uScale: number,
  cumDist: number[],
  vRepeatMeters: number,
  colors?: Float32Array
): THREE.BufferGeometry {
  const vertCount = ringCount * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < ringCount; i++) {
    const l = leftPts[i];
    const r = rightPts[i];
    const vi = i * 2;
    positions[vi * 3] = l.x;
    positions[vi * 3 + 1] = l.y;
    positions[vi * 3 + 2] = l.z;

    positions[(vi + 1) * 3] = r.x;
    positions[(vi + 1) * 3 + 1] = r.y;
    positions[(vi + 1) * 3 + 2] = r.z;

    const vCoord = (cumDist[i] ?? 0) / vRepeatMeters;
    uvs[vi * 2] = 0;
    uvs[vi * 2 + 1] = vCoord;
    uvs[(vi + 1) * 2] = uScale;
    uvs[(vi + 1) * 2 + 1] = vCoord;

    if (i < ringCount - 1) {
      const a = vi;
      const b = vi + 1;
      const c = vi + 2;
      const d = vi + 3;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (colors) {
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function buildTrackVisuals(
  circuit: LoadedParisCircuit,
  materials: RoadMaterialSet
): BuiltTrackVisuals {
  const root = new THREE.Group();
  root.name = 'ParisTrackRoot';

  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const extraMaterialsToDispose: THREE.Material[] = [];

  const pts = circuit.points;
  const n = pts.length;
  const cumDist = circuit.cumDist;
  const wallOffset =
    circuit.config.curbBarrierHalfWidthMeters -
    circuit.config.roadHalfWidthMeters;
  const kerbW = circuit.config.kerbWidthMeters;

  const asphaltL: THREE.Vector3[] = [];
  const asphaltR: THREE.Vector3[] = [];
  const shoulderLL: THREE.Vector3[] = [];
  const shoulderLR: THREE.Vector3[] = [];
  const shoulderRL: THREE.Vector3[] = [];
  const shoulderRR: THREE.Vector3[] = [];
  const skirtLLTop: THREE.Vector3[] = [];
  const skirtLLBot: THREE.Vector3[] = [];
  const skirtRRTop: THREE.Vector3[] = [];
  const skirtRRBot: THREE.Vector3[] = [];
  const kerbLL: THREE.Vector3[] = [];
  const kerbLR: THREE.Vector3[] = [];
  const kerbRL: THREE.Vector3[] = [];
  const kerbRR: THREE.Vector3[] = [];
  const wallLIn: THREE.Vector3[] = [];
  const wallLOut: THREE.Vector3[] = [];
  const wallRIn: THREE.Vector3[] = [];
  const wallROut: THREE.Vector3[] = [];

  const edgeLIn: THREE.Vector3[] = [];
  const edgeLOut: THREE.Vector3[] = [];
  const edgeRIn: THREE.Vector3[] = [];
  const edgeROut: THREE.Vector3[] = [];

  const kerbColorsL = new Float32Array(n * 2 * 3);
  const kerbColorsR = new Float32Array(n * 2 * 3);

  const ringRights: THREE.Vector3[] = [];
  const ringCenters: THREE.Vector3[] = [];

  for (let i = 0; i < n; i++) {
    const pPrev = pts[(i - 1 + (n - 1)) % (n - 1)];
    const pNext = pts[(i + 1) % (n - 1)];
    let fx = pNext.worldX - pPrev.worldX;
    let fz = pNext.worldZ - pPrev.worldZ;
    const fLen = Math.hypot(fx, fz) || 1;
    fx /= fLen;
    fz /= fLen;

    // Right vector in Three.js world frame (North=+Z, East=-X): right = (-fz, 0, fx)
    const rx = -fz;
    const rz = fx;
    const bankRad = (pts[i].bankDeg * Math.PI) / 180;
    const cosB = Math.cos(bankRad);
    const sinB = Math.sin(bankRad);
    const rightVec = new THREE.Vector3(rx * cosB, sinB, rz * cosB);
    const center = new THREE.Vector3(pts[i].worldX, pts[i].worldY, pts[i].worldZ);

    ringRights.push(rightVec);
    ringCenters.push(center);

    const hw = pts[i].halfWidth;
    const corrHW = getCorridorHalfWidth(circuit, hw);
    const barrierInW = hw + wallOffset;
    const barrierOutW = barrierInW + 0.45;

    const ptAt = (latOff: number, yOff = 0) =>
      new THREE.Vector3(
        center.x + rightVec.x * latOff,
        center.y + rightVec.y * latOff + yOff,
        center.z + rightVec.z * latOff
      );

    asphaltL.push(ptAt(-hw, 0));
    asphaltR.push(ptAt(hw, 0));

    // Shoulders cover from road edge all the way to corridor edge (corrHW) so zero black void shows
    shoulderLL.push(ptAt(-corrHW, -0.03));
    shoulderLR.push(ptAt(-hw, -0.005));
    shoulderRL.push(ptAt(hw, -0.005));
    shoulderRR.push(ptAt(corrHW, -0.03));

    // >= 3.5m downward outer skirt on both edges
    skirtLLTop.push(ptAt(-corrHW, -0.03));
    skirtLLBot.push(ptAt(-corrHW, -3.65));
    skirtRRTop.push(ptAt(corrHW, -0.03));
    skirtRRBot.push(ptAt(corrHW, -3.65));

    // Kerbs (+0.018m)
    kerbLL.push(ptAt(-(hw + kerbW), 0.018));
    kerbLR.push(ptAt(-hw, 0.018));
    kerbRL.push(ptAt(hw, 0.018));
    kerbRR.push(ptAt(hw + kerbW, 0.018));

    const isRed = Math.floor((cumDist[i] ?? 0) / 5.5) % 2 === 0;
    const cr = isRed ? 0.78 : 0.88;
    const cg = isRed ? 0.16 : 0.89;
    const cb = isRed ? 0.16 : 0.91;
    const cOff = i * 6;
    kerbColorsL[cOff] = cr;
    kerbColorsL[cOff + 1] = cg;
    kerbColorsL[cOff + 2] = cb;
    kerbColorsL[cOff + 3] = cr;
    kerbColorsL[cOff + 4] = cg;
    kerbColorsL[cOff + 5] = cb;
    kerbColorsR.set(kerbColorsL.subarray(cOff, cOff + 6), cOff);

    // Track containment walls (+1.02m parapet)
    wallLOut.push(ptAt(-barrierOutW, 1.02));
    wallLIn.push(ptAt(-barrierInW, 1.02));
    wallRIn.push(ptAt(barrierInW, 1.02));
    wallROut.push(ptAt(barrierOutW, 1.02));

    // Worn edge lines (0.15m wide, centered 0.30m inside road edge, +0.025m above asphalt)
    const edgeCenter = Math.max(1.0, hw - 0.3);
    edgeLOut.push(ptAt(-(edgeCenter + 0.075), 0.025));
    edgeLIn.push(ptAt(-(edgeCenter - 0.075), 0.025));
    edgeRIn.push(ptAt(edgeCenter - 0.075, 0.025));
    edgeROut.push(ptAt(edgeCenter + 0.075, 0.025));
  }

  // 1. Main Drivable Asphalt Ribbon (tile repeat ~5m square across ~12m width -> uScale ~ 2.4)
  const asphaltGeo = buildStripGeometry(n, asphaltL, asphaltR, 2.4, cumDist, 5.0);
  geometriesToDispose.push(asphaltGeo);
  const roadMesh = new THREE.Mesh(asphaltGeo, materials.asphalt);
  roadMesh.name = 'RoadAsphaltRibbon';
  roadMesh.receiveShadow = true;
  root.add(roadMesh);

  // 2. Darker, Rougher Outer Shoulders covering full clipped corridor
  for (const [lPts, rPts, name] of [
    [shoulderLL, shoulderLR, 'LeftShoulder'],
    [shoulderRL, shoulderRR, 'RightShoulder'],
  ] as const) {
    const geo = buildStripGeometry(n, lPts, rPts, 1.2, cumDist, 5.0);
    geometriesToDispose.push(geo);
    const mesh = new THREE.Mesh(geo, materials.shoulder);
    mesh.name = name;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // 3. Downward >= 3.5m Outer Skirts sealing edges against terrain
  for (const [topPts, botPts, name] of [
    [skirtLLTop, skirtLLBot, 'LeftOuterSkirt'],
    [skirtRRBot, skirtRRTop, 'RightOuterSkirt'],
  ] as const) {
    const geo = buildStripGeometry(n, topPts, botPts, 1.0, cumDist, 5.0);
    geometriesToDispose.push(geo);
    const mesh = new THREE.Mesh(geo, materials.skirt);
    mesh.name = name;
    root.add(mesh);
  }

  // 4. Alternating Red/White Kerbs
  const kerbLGeo = buildStripGeometry(n, kerbLL, kerbLR, 1.0, cumDist, 5.0, kerbColorsL);
  const kerbRGeo = buildStripGeometry(n, kerbRL, kerbRR, 1.0, cumDist, 5.0, kerbColorsR);
  geometriesToDispose.push(kerbLGeo, kerbRGeo);
  root.add(new THREE.Mesh(kerbLGeo, materials.kerb));
  root.add(new THREE.Mesh(kerbRGeo, materials.kerb));

  // 5. Containment Parapet Walls (top + inner face + outer face)
  const addWallStrip = (topIn: THREE.Vector3[], topOut: THREE.Vector3[]) => {
    const botIn = topIn.map((p) => new THREE.Vector3(p.x, p.y - 1.25, p.z));
    const botOut = topOut.map((p) => new THREE.Vector3(p.x, p.y - 1.25, p.z));
    for (const [a, b] of [
      [topOut, topIn],
      [topIn, botIn],
      [botOut, topOut],
    ]) {
      const g = buildStripGeometry(n, a, b, 1.0, cumDist, 5.0);
      geometriesToDispose.push(g);
      const m = new THREE.Mesh(g, materials.wall);
      m.receiveShadow = true;
      root.add(m);
    }
  };
  addWallStrip(wallLIn, wallLOut);
  addWallStrip(wallROut, wallRIn);

  // 6. Worn White Edge Lines (0.15m wide, 0.3m inside edge)
  const edgeLGeo = buildStripGeometry(n, edgeLOut, edgeLIn, 1.0, cumDist, 6.0);
  const edgeRGeo = buildStripGeometry(n, edgeRIn, edgeROut, 1.0, cumDist, 6.0);
  geometriesToDispose.push(edgeLGeo, edgeRGeo);
  root.add(new THREE.Mesh(edgeLGeo, materials.markings));
  root.add(new THREE.Mesh(edgeRGeo, materials.markings));

  // 7. Dashed Centerline (separate overlay mesh, 0.14m wide, 4m dash / 5m gap)
  {
    const dashPos: number[] = [];
    const dashUvs: number[] = [];
    const dashIdx: number[] = [];
    let vCount = 0;
    for (let i = 0; i < n - 1; i++) {
      const cycle = (cumDist[i] ?? 0) % 9.0;
      if (cycle > 4.0) continue;
      const c0 = ringCenters[i];
      const c1 = ringCenters[i + 1];
      const r0 = ringRights[i];
      const r1 = ringRights[i + 1];
      const hwDash = 0.07;
      dashPos.push(
        c0.x - r0.x * hwDash, c0.y - r0.y * hwDash + 0.025, c0.z - r0.z * hwDash,
        c0.x + r0.x * hwDash, c0.y + r0.y * hwDash + 0.025, c0.z + r0.z * hwDash,
        c1.x - r1.x * hwDash, c1.y - r1.y * hwDash + 0.025, c1.z - r1.z * hwDash,
        c1.x + r1.x * hwDash, c1.y + r1.y * hwDash + 0.025, c1.z + r1.z * hwDash
      );
      dashUvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      dashIdx.push(vCount, vCount + 2, vCount + 1, vCount + 1, vCount + 2, vCount + 3);
      vCount += 4;
    }
    if (dashIdx.length > 0) {
      const dashGeo = new THREE.BufferGeometry();
      dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashPos, 3));
      dashGeo.setAttribute('uv', new THREE.Float32BufferAttribute(dashUvs, 2));
      dashGeo.setIndex(dashIdx);
      dashGeo.computeVertexNormals();
      geometriesToDispose.push(dashGeo);
      root.add(new THREE.Mesh(dashGeo, materials.markings));
    }
  }

  // 8. Start/Finish Checkered Line & Boost Pads
  {
    const s0 = sampleCircuitAtDistance(circuit, -0.9);
    const s1 = sampleCircuitAtDistance(circuit, 0.9);
    const hw = s0.halfWidth;
    const b0 = ((s0.bearing * Math.PI) / 180);
    const rVec = new THREE.Vector3(-Math.cos(b0), 0, -Math.sin(b0));
    const finishGeo = new THREE.BufferGeometry();
    const p0L = new THREE.Vector3(s0.worldX - rVec.x * hw, s0.worldY + 0.032, s0.worldZ - rVec.z * hw);
    const p0R = new THREE.Vector3(s0.worldX + rVec.x * hw, s0.worldY + 0.032, s0.worldZ + rVec.z * hw);
    const p1L = new THREE.Vector3(s1.worldX - rVec.x * hw, s1.worldY + 0.032, s1.worldZ - rVec.z * hw);
    const p1R = new THREE.Vector3(s1.worldX + rVec.x * hw, s1.worldY + 0.032, s1.worldZ + rVec.z * hw);
    finishGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          p0L.x, p0L.y, p0L.z,
          p0R.x, p0R.y, p0R.z,
          p1L.x, p1L.y, p1L.z,
          p1R.x, p1R.y, p1R.z,
        ],
        3
      )
    );
    finishGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
    finishGeo.setIndex([0, 2, 1, 1, 2, 3]);
    finishGeo.computeVertexNormals();
    const finishMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#facc15'),
      emissive: new THREE.Color('#ca8a04'),
      emissiveIntensity: 0.45,
      roughness: 0.6,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    geometriesToDispose.push(finishGeo);
    extraMaterialsToDispose.push(finishMat);
    root.add(new THREE.Mesh(finishGeo, finishMat));

    for (const pad of circuit.boostPads) {
      const sb = sampleCircuitAtDistance(circuit, pad.distMeters - 3.5);
      const sf = sampleCircuitAtDistance(circuit, pad.distMeters + 3.5);
      const radB = (sb.bearing * Math.PI) / 180;
      const radF = (sf.bearing * Math.PI) / 180;
      const rB = new THREE.Vector3(-Math.cos(radB), Math.sin((sb.bankDeg * Math.PI) / 180), -Math.sin(radB));
      const rF = new THREE.Vector3(-Math.cos(radF), Math.sin((sf.bankDeg * Math.PI) / 180), -Math.sin(radF));
      const pw = 1.05;
      const padGeo = new THREE.BufferGeometry();
      const verts = [
        sb.worldX + rB.x * (pad.laneOffset - pw), sb.worldY + rB.y * (pad.laneOffset - pw) + 0.032, sb.worldZ + rB.z * (pad.laneOffset - pw),
        sb.worldX + rB.x * (pad.laneOffset + pw), sb.worldY + rB.y * (pad.laneOffset + pw) + 0.032, sb.worldZ + rB.z * (pad.laneOffset + pw),
        sf.worldX + rF.x * (pad.laneOffset - pw), sf.worldY + rF.y * (pad.laneOffset - pw) + 0.032, sf.worldZ + rF.z * (pad.laneOffset - pw),
        sf.worldX + rF.x * (pad.laneOffset + pw), sf.worldY + rF.y * (pad.laneOffset + pw) + 0.032, sf.worldZ + rF.z * (pad.laneOffset + pw),
      ];
      padGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      padGeo.setIndex([0, 2, 1, 1, 2, 3]);
      padGeo.computeVertexNormals();
      geometriesToDispose.push(padGeo);
      root.add(new THREE.Mesh(padGeo, materials.boostPad));
    }
  }

  // 9. Roadside Parisian Streetlamps (dense near Eiffel Tower section + regular spacing along circuit)
  const eiffelCenter = latLngAltToWorld(PARIS_ORIGIN_LAT_DEG, PARIS_ORIGIN_LNG_DEG, 80);
  const lampPlacements: { basePos: THREE.Vector3; lightPos: THREE.Vector3; armDirX: number; armDirZ: number }[] = [];
  let nextLampDist = 18;
  let lampSide = -1;

  for (let i = 0; i < n - 1; i++) {
    const d = cumDist[i] ?? 0;
    const p = pts[i];
    const distToEiffel = Math.hypot(p.worldX - eiffelCenter.x, p.worldZ - eiffelCenter.z);
    const spacing = distToEiffel < 190 ? 22 : 48;
    if (d < nextLampDist) continue;
    nextLampDist = d + spacing;
    lampSide = distToEiffel < 190 ? (lampSide === -1 ? 1 : -1) : -lampSide;

    const right = ringRights[i];
    const hw = p.halfWidth;
    const poleOff = lampSide * (hw + wallOffset + 0.55);
    const basePos = new THREE.Vector3(
      p.worldX + right.x * poleOff,
      p.worldY + right.y * poleOff,
      p.worldZ + right.z * poleOff
    );
    const lightPos = new THREE.Vector3(
      basePos.x - right.x * lampSide * 1.15,
      basePos.y + 5.6,
      basePos.z - right.z * lampSide * 1.15
    );
    lampPlacements.push({
      basePos,
      lightPos,
      armDirX: -right.x * lampSide,
      armDirZ: -right.z * lampSide,
    });
  }

  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#fef3c7'),
    emissive: new THREE.Color('#fbbf24'),
    emissiveIntensity: 1.8,
    roughness: 0.3,
  });
  extraMaterialsToDispose.push(lampBulbMat);

  if (lampPlacements.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 5.8, 8);
    const poleMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1f2937'),
      roughness: 0.5,
      metalness: 0.75,
    });
    const bulbGeo = new THREE.SphereGeometry(0.24, 10, 8);
    geometriesToDispose.push(poleGeo, bulbGeo);
    extraMaterialsToDispose.push(poleMat);

    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampPlacements.length);
    const bulbInst = new THREE.InstancedMesh(bulbGeo, lampBulbMat, lampPlacements.length);
    const dummy = new THREE.Object3D();

    lampPlacements.forEach((lp, idx) => {
      dummy.position.set(lp.basePos.x, lp.basePos.y + 2.9, lp.basePos.z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      poleInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.copy(lp.lightPos);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(idx, dummy.matrix);
    });
    poleInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    root.add(poleInst, bulbInst);
  }

  return {
    root,
    roadMesh,
    lampAnchors: lampPlacements.map((lp) => ({ lightPos: lp.lightPos })),
    lampBulbMat,
    dispose: () => {
      for (const g of geometriesToDispose) g.dispose();
      for (const m of extraMaterialsToDispose) m.dispose();
    },
  };
}
