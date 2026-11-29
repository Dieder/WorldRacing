/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';

// Center of the Eiffel Tower / Paris circuit world frame
export const PARIS_ORIGIN_LAT_DEG = 48.85837;
export const PARIS_ORIGIN_LNG_DEG = 2.29448;

// EGM96 / IGN69 geoid undulation in Paris (~44.5m):
// Reference frame sits on WGS84 ellipsoid height (~79.5m local Y when origin height=0),
// whereas orthometric MSL ground in Paris is ~35m.
export const PARIS_GEOID_OFFSET_M = 44.5;

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;

const ORIGIN_LAT_RAD = (PARIS_ORIGIN_LAT_DEG * Math.PI) / 180;
const ORIGIN_LNG_RAD = (PARIS_ORIGIN_LNG_DEG * Math.PI) / 180;

function geodeticToEcef(
  latRad: number,
  lngRad: number,
  altM: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinLng = Math.sin(lngRad);
  const cosLng = Math.cos(lngRad);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return out.set(
    (N + altM) * cosLat * cosLng,
    (N + altM) * cosLat * sinLng,
    (N * (1 - WGS84_E2) + altM) * sinLat
  );
}

function ecefToGeodetic(ecef: THREE.Vector3): {
  lat: number;
  lon: number;
  height: number;
} {
  const p = Math.hypot(ecef.x, ecef.y);
  const lon = Math.atan2(ecef.y, ecef.x);
  let lat = Math.atan2(ecef.z, p * (1 - WGS84_E2));
  let N = WGS84_A;
  for (let i = 0; i < 4; i++) {
    const sinLat = Math.sin(lat);
    N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
    lat = Math.atan2(ecef.z + WGS84_E2 * N * sinLat, p);
  }
  const cosLat = Math.cos(lat);
  const height =
    Math.abs(cosLat) > 1e-6
      ? p / cosLat - N
      : Math.abs(ecef.z) / Math.abs(Math.sin(lat)) - N * (1 - WGS84_E2);
  return { lat, lon, height };
}

const _originEcef = geodeticToEcef(
  ORIGIN_LAT_RAD,
  ORIGIN_LNG_RAD,
  0,
  new THREE.Vector3()
);
const _up = new THREE.Vector3(
  Math.cos(ORIGIN_LAT_RAD) * Math.cos(ORIGIN_LNG_RAD),
  Math.cos(ORIGIN_LAT_RAD) * Math.sin(ORIGIN_LNG_RAD),
  Math.sin(ORIGIN_LAT_RAD)
);
const _west = new THREE.Vector3(
  Math.sin(ORIGIN_LNG_RAD),
  -Math.cos(ORIGIN_LNG_RAD),
  0
);
const _north = new THREE.Vector3(
  -Math.sin(ORIGIN_LAT_RAD) * Math.cos(ORIGIN_LNG_RAD),
  -Math.sin(ORIGIN_LAT_RAD) * Math.sin(ORIGIN_LNG_RAD),
  Math.cos(ORIGIN_LAT_RAD)
);

const _ecefFromWorld = new THREE.Matrix4()
  .makeBasis(_west, _up, _north)
  .setPosition(_originEcef);
const _worldFromEcef = _ecefFromWorld.clone().invert();
const _tmpEcef = new THREE.Vector3();

/**
 * Converts geodetic WGS84 coordinates `(latDeg, lngDeg, ellipsoidAltM)` into
 * Three.js local world coordinates: +Y = Up, +Z = North, -X = East.
 */
export function latLngAltToWorld(
  latDeg: number,
  lngDeg: number,
  ellipsoidAltM: number,
  out = new THREE.Vector3()
): THREE.Vector3 {
  const latRad = (latDeg * Math.PI) / 180;
  const lngRad = (lngDeg * Math.PI) / 180;
  geodeticToEcef(latRad, lngRad, ellipsoidAltM, _tmpEcef);
  return out.copy(_tmpEcef).applyMatrix4(_worldFromEcef);
}

/**
 * Converts Three.js local world coordinates back to `{ lat, lng, ellipsoidAlt }`.
 */
export function worldToLatLngAlt(worldPos: THREE.Vector3): {
  lat: number;
  lng: number;
  ellipsoidAlt: number;
} {
  _tmpEcef.copy(worldPos).applyMatrix4(_ecefFromWorld);
  const cart = ecefToGeodetic(_tmpEcef);
  return {
    lat: (cart.lat * 180) / Math.PI,
    lng: (cart.lon * 180) / Math.PI,
    ellipsoidAlt: cart.height,
  };
}

/**
 * Converts orthometric (MSL) elevation in Paris to WGS84 ellipsoid altitude.
 */
export function mslToEllipsoidAlt(mslMeters: number): number {
  return mslMeters + PARIS_GEOID_OFFSET_M;
}

/**
 * Computes orthonormal local car/track basis vectors in Three.js world space:
 * +Y = Up, +Z = North, -X = East, bearing 0 = North (+Z), 90 = East (-X).
 * When bankRad > 0, right edge lifts (+Y) and left edge drops (-Y).
 */
export function computeTrackBasis(
  bearingDeg: number,
  slopeRad: number,
  bankRad: number,
  outFwd: THREE.Vector3,
  outRight: THREE.Vector3,
  outUp: THREE.Vector3
): void {
  const bRad = (bearingDeg * Math.PI) / 180;
  const cosS = Math.cos(slopeRad);
  const sinS = Math.sin(slopeRad);

  // Horizontal forward unit vector: North = (0,0,1), East = (-1,0,0)
  const hx = -Math.sin(bRad);
  const hz = Math.cos(bRad);

  outFwd.set(hx * cosS, sinS, hz * cosS).normalize();

  // Horizontal right unit vector perpendicular to forward: bearing + 90 deg -> (-cosB, 0, -sinB)
  const rx = -Math.cos(bRad);
  const rz = -Math.sin(bRad);

  const cosB = Math.cos(bankRad);
  const sinB = Math.sin(bankRad);

  // Rotate horizontal right vector toward world Up by bankRad
  outRight.set(rx * cosB, sinB, rz * cosB).normalize();

  // Right-handed up vector: outRight x outFwd? Check:
  // If fwd = (0,0,1) and right = (-1,0,0), right x fwd = (-1,0,0) x (0,0,1) = (0, +1, 0) = +Y!
  outUp.crossVectors(outRight, outFwd).normalize();
}
