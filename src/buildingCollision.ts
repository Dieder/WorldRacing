/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { LoadedParisCircuit, sampleCircuitAtDistance } from './parisCircuits';
import { LatLngPoint, haversineMeters, offsetLatLng } from './utils';

export interface LocalPoint2D {
  x: number; // meters East of circuit origin
  z: number; // meters North of circuit origin
}

export interface BuildingObstacle {
  id: string;
  name: string;
  source: 'osm' | 'landmark';
  footprint: LocalPoint2D[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  baseAlt: number;
  heightMeters: number;
  topAlt: number;
  distToTrackCenterM: number;
}

export interface BuildingCollisionHit {
  hit: true;
  buildingId: string;
  buildingName: string;
  buildingHeight: number;
  penetrationMeters: number;
  pushEastM: number;
  pushNorthM: number;
  normalEast: number;
  normalNorth: number;
}

export interface BuildingCollisionIndex {
  circuitId: string;
  originLat: number;
  originLng: number;
  metersPerLat: number;
  metersPerLng: number;
  cellSizeM: number;
  buildings: BuildingObstacle[];
  grid: globalThis.Map<string, BuildingObstacle[]>;
  trackSamples: { x: number; z: number; halfWidth: number; groundElev: number }[];
  osmLoaded: boolean;
  addObstacle: (obs: BuildingObstacle) => void;
}

const EIFFEL_CENTER: LatLngPoint = { lat: 48.85837, lng: 2.29448 };
const overpassCache = new globalThis.Map<string, BuildingObstacle[]>();

function toLocalXY(
  lat: number,
  lng: number,
  originLat: number,
  originLng: number,
  metersPerLat: number,
  metersPerLng: number
): LocalPoint2D {
  return {
    x: (lng - originLng) * metersPerLng,
    z: (lat - originLat) * metersPerLat,
  };
}

function pointInPolygon2D(px: number, pz: number, poly: LocalPoint2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > pz !== zj > pz &&
      px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): { cx: number; cz: number; distSq: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-9) {
    const dx = px - ax;
    const dz = pz - az;
    return { cx: ax, cz: az, distSq: dx * dx + dz * dz };
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq)
  );
  const cx = ax + t * abx;
  const cz = az + t * abz;
  const dx = px - cx;
  const dz = pz - cz;
  return { cx, cz, distSq: dx * dx + dz * dz };
}

function makeRotatedRectLatLng(
  center: LatLngPoint,
  bearingDeg: number,
  lengthM: number,
  widthM: number
): LatLngPoint[] {
  const hl = lengthM * 0.5;
  const hw = widthM * 0.5;
  const cornersLocal: [number, number][] = [
    [hl, -hw],
    [hl, hw],
    [-hl, hw],
    [-hl, -hw],
  ];
  return cornersLocal.map(([fwd, right]) => {
    const step1 = offsetLatLng(center, bearingDeg, fwd);
    return offsetLatLng(step1, (bearingDeg + 90) % 360, right);
  });
}

function parseOsmBuildingHeight(tags: Record<string, string> | undefined): number {
  if (!tags) return 24;
  const rawHeight = tags['height'] || tags['building:height'];
  if (rawHeight) {
    const parsed = parseFloat(rawHeight.replace(/[^\d.]/g, ''));
    if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 340) {
      return parsed;
    }
  }
  const rawLevels = tags['building:levels'];
  if (rawLevels) {
    const levels = parseFloat(rawLevels);
    if (Number.isFinite(levels) && levels >= 1 && levels <= 60) {
      return levels * 3.5 + 3.0; // Include Paris mansard roof pitch
    }
  }
  if (tags['building'] === 'cathedral' || tags['building'] === 'church') {
    return 44;
  }
  if (tags['man_made'] === 'tower') {
    return 58;
  }
  return 24; // Typical 6-story Haussmann building height
}

function buildObstacleFromLatLng(
  id: string,
  name: string,
  source: 'osm' | 'landmark',
  latLngPoly: LatLngPoint[],
  heightMeters: number,
  index: BuildingCollisionIndex
): BuildingObstacle | null {
  if (latLngPoly.length < 3) return null;
  const footprint: LocalPoint2D[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sumX = 0;
  let sumZ = 0;

  for (let i = 0; i < latLngPoly.length; i++) {
    const pt = latLngPoly[i];
    // Skip duplicate closing vertex if present
    if (
      i === latLngPoly.length - 1 &&
      latLngPoly.length > 3 &&
      Math.abs(pt.lat - latLngPoly[0].lat) < 1e-7 &&
      Math.abs(pt.lng - latLngPoly[0].lng) < 1e-7
    ) {
      continue;
    }
    const xy = toLocalXY(
      pt.lat,
      pt.lng,
      index.originLat,
      index.originLng,
      index.metersPerLat,
      index.metersPerLng
    );
    footprint.push(xy);
    if (xy.x < minX) minX = xy.x;
    if (xy.x > maxX) maxX = xy.x;
    if (xy.z < minZ) minZ = xy.z;
    if (xy.z > maxZ) maxZ = xy.z;
    sumX += xy.x;
    sumZ += xy.z;
  }

  if (footprint.length < 3) return null;
  const centerX = sumX / footprint.length;
  const centerZ = sumZ / footprint.length;

  // Estimate nearest circuit vertex ground elevation & distance to road centerline
  let nearestGroundElev = 35;
  let minTrackDist = Infinity;

  for (const ts of index.trackSamples) {
    const dc = Math.hypot(ts.x - centerX, ts.z - centerZ);
    if (dc < minTrackDist) {
      minTrackDist = dc;
      nearestGroundElev = ts.groundElev;
    }
  }

  // Only keep buildings within 180m of the circuit corridor
  if (source === 'osm' && minTrackDist > 180) {
    return null;
  }

  // CRITICAL: Filter out any OSM polygon that blocks the Eiffel Tower center archway
  const eiffelXY = toLocalXY(
    EIFFEL_CENTER.lat,
    EIFFEL_CENTER.lng,
    index.originLat,
    index.originLng,
    index.metersPerLat,
    index.metersPerLng
  );
  if (
    source === 'osm' &&
    Math.hypot(centerX - eiffelXY.x, centerZ - eiffelXY.z) < 95 &&
    (pointInPolygon2D(eiffelXY.x, eiffelXY.z, footprint) ||
      (maxX - minX > 70 && maxZ - minZ > 70))
  ) {
    return null;
  }

  // CRITICAL: Reject any building polygon whose footprint overlaps the drivable asphalt road
  for (const ts of index.trackSamples) {
    if (
      ts.x < minX - ts.halfWidth - 0.8 ||
      ts.x > maxX + ts.halfWidth + 0.8 ||
      ts.z < minZ - ts.halfWidth - 0.8 ||
      ts.z > maxZ + ts.halfWidth + 0.8
    ) {
      continue;
    }
    if (pointInPolygon2D(ts.x, ts.z, footprint)) {
      return null;
    }
    const clearance = ts.halfWidth + 0.75;
    const clearanceSq = clearance * clearance;
    for (let i = 0; i < footprint.length; i++) {
      const a = footprint[i];
      const b = footprint[(i + 1) % footprint.length];
      const seg = closestPointOnSegment2D(ts.x, ts.z, a.x, a.z, b.x, b.z);
      if (seg.distSq < clearanceSq) {
        return null;
      }
    }
  }

  return {
    id,
    name,
    source,
    footprint,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX,
    centerZ,
    baseAlt: nearestGroundElev,
    heightMeters,
    topAlt: nearestGroundElev + heightMeters,
    distToTrackCenterM: minTrackDist,
  };
}

function buildCuratedParisLandmarks(index: BuildingCollisionIndex): void {
  const addRect = (
    id: string,
    name: string,
    center: LatLngPoint,
    bearingDeg: number,
    lengthM: number,
    widthM: number,
    heightMeters: number
  ) => {
    const poly = makeRotatedRectLatLng(center, bearingDeg, lengthM, widthM);
    const obs = buildObstacleFromLatLng(
      id,
      name,
      'landmark',
      poly,
      heightMeters,
      index
    );
    if (obs) index.addObstacle(obs);
  };

  // 1. Tour Eiffel — 4 individual corner masonry piers (center archway ~31m wide stays 100% clear of full +3m corridor!)
  const eiffelAxisBearing = 139.0;
  const eiffelPierOffsets: { id: string; name: string; fwd: number; right: number }[] = [
    { id: 'eiffel-pier-n', name: 'Tour Eiffel · North Pier', fwd: -32, right: -26.5 },
    { id: 'eiffel-pier-e', name: 'Tour Eiffel · East Pier', fwd: -32, right: 26.5 },
    { id: 'eiffel-pier-w', name: 'Tour Eiffel · West Pier', fwd: 32, right: -26.5 },
    { id: 'eiffel-pier-s', name: 'Tour Eiffel · South Pier', fwd: 32, right: 26.5 },
  ];
  for (const pier of eiffelPierOffsets) {
    const p1 = offsetLatLng(EIFFEL_CENTER, eiffelAxisBearing, pier.fwd);
    const pCenter = offsetLatLng(p1, (eiffelAxisBearing + 90) % 360, pier.right);
    addRect(pier.id, pier.name, pCenter, eiffelAxisBearing, 22, 22, 300);
  }

  // 2. Palais de Chaillot Wings (Place du Trocadéro — North & South curved wings framing the terrace)
  addRect(
    'chaillot-north',
    'Palais de Chaillot · North Wing',
    { lat: 48.86345, lng: 2.28895 },
    44,
    130,
    24,
    38
  );
  addRect(
    'chaillot-south',
    'Palais de Chaillot · South Wing',
    { lat: 48.86205, lng: 2.2873 },
    44,
    130,
    24,
    38
  );

  // 3. Avenue de Suffren & Passy Tall Haussmann Perimeter Blocks (flanking outside curb barriers)
  addRect(
    'suffren-west-1',
    'Avenue de Suffren Facade',
    { lat: 48.85545, lng: 2.29395 },
    144,
    95,
    18,
    34
  );
  addRect(
    'suffren-east-1',
    'Champ de Mars Pavilion',
    { lat: 48.8562, lng: 2.2979 },
    143,
    70,
    16,
    30
  );
  addRect(
    'ecole-militaire',
    'École Militaire',
    { lat: 48.8520, lng: 2.3033 },
    52,
    180,
    44,
    42
  );
  addRect(
    'passy-tower-n',
    'Passy Riverside Block',
    { lat: 48.8594, lng: 2.2856 },
    26,
    78,
    22,
    44
  );

  // 4. Concorde, Champs-Élysées, Grand Palais & Assemblée Nationale
  addRect(
    'grand-palais',
    'Grand Palais',
    { lat: 48.8661, lng: 2.3125 },
    72,
    190,
    58,
    46
  );
  addRect(
    'petit-palais',
    'Petit Palais',
    { lat: 48.8660, lng: 2.3147 },
    72,
    92,
    48,
    38
  );
  addRect(
    'hotel-de-la-marine',
    'Hôtel de la Marine',
    { lat: 48.86695, lng: 2.3231 },
    76,
    82,
    26,
    36
  );
  addRect(
    'concorde-obelisk',
    'Obélisque de Louxor',
    { lat: 48.86563, lng: 2.32124 },
    0,
    9,
    9,
    26
  );
  addRect(
    'assemblee-nationale',
    'Palais Bourbon · Assemblée Nationale',
    { lat: 48.8619, lng: 2.3186 },
    78,
    94,
    48,
    36
  );
  addRect(
    'invalides-dome',
    'Hôtel des Invalides',
    { lat: 48.8565, lng: 2.3127 },
    0,
    140,
    110,
    95
  );

  // 5. Louvre, Musée d'Orsay, Notre-Dame & Hôtel de Ville
  addRect(
    'louvre-denon',
    'Palais du Louvre · Aile Denon',
    { lat: 48.8603, lng: 2.3338 },
    104,
    210,
    24,
    38
  );
  addRect(
    'louvre-richelieu',
    'Palais du Louvre · Aile Richelieu',
    { lat: 48.8624, lng: 2.3346 },
    104,
    180,
    24,
    38
  );
  addRect(
    'musee-orsay',
    'Musée d’Orsay',
    { lat: 48.8593, lng: 2.3257 },
    106,
    155,
    36,
    38
  );
  addRect(
    'notre-dame',
    'Cathédrale Notre-Dame de Paris',
    { lat: 48.8530, lng: 2.3499 },
    112,
    125,
    46,
    69
  );
  addRect(
    'hotel-de-ville',
    'Hôtel de Ville de Paris',
    { lat: 48.8566, lng: 2.3522 },
    104,
    115,
    56,
    45
  );
}

async function fetchOsmBuildingsForCircuit(
  circuit: LoadedParisCircuit,
  index: BuildingCollisionIndex
): Promise<void> {
  const cached = overpassCache.get(circuit.config.id);
  if (cached) {
    for (const obs of cached) {
      index.addObstacle(obs);
    }
    index.osmLoaded = true;
    return;
  }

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

  const pad = 0.0018; // ~180m corridor margin around track
  const bbox = `${(minLat - pad).toFixed(5)},${(minLng - pad).toFixed(5)},${(maxLat + pad).toFixed(5)},${(maxLng + pad).toFixed(5)}`;
  const query = `[out:json][timeout:6];(way["building"](${bbox});way["building:part"](${bbox}););out body;>;out skel qt;`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4500);

  try {
    const resp = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!resp.ok) return;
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
    if (!Array.isArray(elements) || elements.length === 0) return;

    const nodeMap = new globalThis.Map<number, LatLngPoint>();
    for (const el of elements) {
      if (
        el.type === 'node' &&
        typeof el.lat === 'number' &&
        typeof el.lon === 'number'
      ) {
        nodeMap.set(el.id, { lat: el.lat, lng: el.lon });
      }
    }

    const parsedBuildings: BuildingObstacle[] = [];
    for (const el of elements) {
      if (el.type !== 'way' || !Array.isArray(el.nodes) || el.nodes.length < 3) {
        continue;
      }
      const poly: LatLngPoint[] = [];
      for (const nid of el.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) poly.push(pt);
      }
      if (poly.length < 3) continue;

      const tags = el.tags || {};
      const bName =
        tags['name'] ||
        tags['addr:street'] ||
        (tags['building'] && tags['building'] !== 'yes'
          ? `Paris ${tags['building']}`
          : 'Paris Building');
      const bHeight = parseOsmBuildingHeight(tags);

      const obs = buildObstacleFromLatLng(
        `osm-${el.id}`,
        bName,
        'osm',
        poly,
        bHeight,
        index
      );
      if (obs) {
        parsedBuildings.push(obs);
        index.addObstacle(obs);
      }
    }

    overpassCache.set(circuit.config.id, parsedBuildings);
    index.osmLoaded = true;
  } catch {
    // Graceful fallback: curated Paris architectural landmarks already protect the circuit
  } finally {
    clearTimeout(timeoutId);
  }
}

export function createCircuitBuildingIndex(
  circuit: LoadedParisCircuit,
  enableRemoteOverpass = true
): BuildingCollisionIndex {
  const originLat = circuit.points[0]?.lat ?? 48.85837;
  const originLng = circuit.points[0]?.lng ?? 2.29448;
  const metersPerLat = 111320;
  const metersPerLng = 111320 * Math.cos((originLat * Math.PI) / 180);
  const cellSizeM = 50;

  const trackSamples = circuit.points.map((pt) => {
    const xy = toLocalXY(
      pt.lat,
      pt.lng,
      originLat,
      originLng,
      metersPerLat,
      metersPerLng
    );
    return {
      x: xy.x,
      z: xy.z,
      halfWidth: pt.halfWidth,
      groundElev: pt.elevation,
    };
  });

  const buildings: BuildingObstacle[] = [];
  const grid = new globalThis.Map<string, BuildingObstacle[]>();
  const seenIds = new Set<string>();

  const index: BuildingCollisionIndex = {
    circuitId: circuit.config.id,
    originLat,
    originLng,
    metersPerLat,
    metersPerLng,
    cellSizeM,
    buildings,
    grid,
    trackSamples,
    osmLoaded: false,
    addObstacle(obs: BuildingObstacle) {
      if (seenIds.has(obs.id)) return;
      seenIds.add(obs.id);
      buildings.push(obs);
      const minCX = Math.floor(obs.minX / cellSizeM);
      const maxCX = Math.floor(obs.maxX / cellSizeM);
      const minCZ = Math.floor(obs.minZ / cellSizeM);
      const maxCZ = Math.floor(obs.maxZ / cellSizeM);
      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const key = `${cx},${cz}`;
          let bucket = grid.get(key);
          if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push(obs);
        }
      }
    },
  };

  buildCuratedParisLandmarks(index);

  if (enableRemoteOverpass && typeof fetch === 'function') {
    void fetchOsmBuildingsForCircuit(circuit, index);
  }

  return index;
}

/**
 * Checks whether a car at `(lat, lng, carAlt)` overlaps any 3D map building boundary.
 * Tests both the car center circle and forward bumper point so angled impacts stop cleanly
 * at the building face and return an exact outward minimum-translation push vector.
 */
export function checkCarBuildingCollision(
  index: BuildingCollisionIndex,
  lat: number,
  lng: number,
  carAlt: number,
  carRadiusMeters = 1.6,
  carHeadingDeg?: number,
  isOffAsphaltShoulder = false
): BuildingCollisionHit | null {
  const centerXY = toLocalXY(
    lat,
    lng,
    index.originLat,
    index.originLng,
    index.metersPerLat,
    index.metersPerLng
  );

  const probes: { x: number; z: number; r: number }[] = [
    { x: centerXY.x, z: centerXY.z, r: carRadiusMeters },
  ];
  if (typeof carHeadingDeg === 'number') {
    const hRad = (carHeadingDeg * Math.PI) / 180;
    probes.push({
      x: centerXY.x + Math.sin(hRad) * 1.45,
      z: centerXY.z + Math.cos(hRad) * 1.45,
      r: carRadiusMeters * 0.72,
    });
  }

  let bestHit: BuildingCollisionHit | null = null;
  const checkedIds = new Set<string>();

  for (const probe of probes) {
    const cX = Math.floor(probe.x / index.cellSizeM);
    const cZ = Math.floor(probe.z / index.cellSizeM);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = index.grid.get(`${cX + dx},${cZ + dz}`);
        if (!bucket) continue;

        for (const b of bucket) {
          if (checkedIds.has(b.id)) continue;
          checkedIds.add(b.id);

          // 3D height check: skybridges drive cleanly over lower buildings unless building reaches car altitude
          // (multi-story buildings >= 20m flanking off-asphalt street boundaries still act as urban street facades)
          const clearsRoof =
            carAlt > b.topAlt + 1.5 &&
            !(isOffAsphaltShoulder && b.heightMeters >= 22);
          if (clearsRoof || carAlt < b.baseAlt - 2.0) {
            continue;
          }

          if (
            probe.x < b.minX - probe.r ||
            probe.x > b.maxX + probe.r ||
            probe.z < b.minZ - probe.r ||
            probe.z > b.maxZ + probe.r
          ) {
            continue;
          }

          const poly = b.footprint;
          const inside = pointInPolygon2D(probe.x, probe.z, poly);
          let bestDistSq = Infinity;
          let bestCx = probe.x;
          let bestCz = probe.z;

          for (let i = 0; i < poly.length; i++) {
            const p0 = poly[i];
            const p1 = poly[(i + 1) % poly.length];
            const seg = closestPointOnSegment2D(
              probe.x,
              probe.z,
              p0.x,
              p0.z,
              p1.x,
              p1.z
            );
            if (seg.distSq < bestDistSq) {
              bestDistSq = seg.distSq;
              bestCx = seg.cx;
              bestCz = seg.cz;
            }
          }

          const dist = Math.sqrt(bestDistSq);
          if (!inside && dist >= probe.r) {
            continue;
          }

          let nx = 0;
          let nz = 0;
          let penetration = 0;

          if (inside) {
            // Push outward from interior back across closest building edge
            const vx = bestCx - probe.x;
            const vz = bestCz - probe.z;
            const vLen = Math.hypot(vx, vz);
            if (vLen > 1e-5) {
              nx = vx / vLen;
              nz = vz / vLen;
            } else {
              const cx = probe.x - b.centerX;
              const cz = probe.z - b.centerZ;
              const cLen = Math.hypot(cx, cz) || 1;
              nx = cx / cLen;
              nz = cz / cLen;
            }
            penetration = dist + probe.r;
          } else {
            const vx = probe.x - bestCx;
            const vz = probe.z - bestCz;
            const vLen = Math.hypot(vx, vz);
            if (vLen > 1e-5) {
              nx = vx / vLen;
              nz = vz / vLen;
            } else {
              const cx = probe.x - b.centerX;
              const cz = probe.z - b.centerZ;
              const cLen = Math.hypot(cx, cz) || 1;
              nx = cx / cLen;
              nz = cz / cLen;
            }
            penetration = probe.r - dist;
          }

          if (!bestHit || penetration > bestHit.penetrationMeters) {
            bestHit = {
              hit: true,
              buildingId: b.id,
              buildingName: b.name,
              buildingHeight: b.heightMeters,
              penetrationMeters: penetration,
              pushEastM: nx * (penetration + 0.25),
              pushNorthM: nz * (penetration + 0.25),
              normalEast: nx,
              normalNorth: nz,
            };
          }
        }
      }
    }
  }

  return bestHit;
}

/**
 * Helper verifying whether a world lat/lng coordinate sits on the circuit roadway corridor.
 */
export function distanceToCircuitCenterline(
  circuit: LoadedParisCircuit,
  pt: LatLngPoint
): number {
  let minDist = Infinity;
  for (let i = 0; i < circuit.points.length; i += 2) {
    const d = haversineMeters(pt, circuit.points[i]);
    if (d < minDist) minDist = d;
  }
  const approxSample = sampleCircuitAtDistance(circuit, 0);
  void approxSample;
  return minDist;
}
