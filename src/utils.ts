/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function computeBearing(a: LatLngPoint, b: LatLngPoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function offsetLatLng(
  pt: LatLngPoint,
  bearingDeg: number,
  distanceMeters: number
): LatLngPoint {
  const R = 6378137;
  const brng = toRad(bearingDeg);
  const dLat = (distanceMeters * Math.cos(brng)) / R;
  const dLng =
    (distanceMeters * Math.sin(brng)) / (R * Math.cos(toRad(pt.lat)));
  return {
    lat: pt.lat + toDeg(dLat),
    lng: pt.lng + toDeg(dLng),
  };
}

export function signedAngleDiff(a: number, b: number): number {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

export function lerpAngle(a: number, b: number, t: number): number {
  const diff = signedAngleDiff(a, b);
  return (a + diff * t + 360) % 360;
}

export function formatRaceTime(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const hundredths = Math.floor((clamped % 1000) / 10);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(
    2,
    '0'
  )}.${String(hundredths).padStart(2, '0')}`;
}

export function notifyIfQuotaError(err: unknown): void {
  const msg = String(err || '');
  const status = (err as any)?.status || (err as any)?.code;
  if (
    status === 429 ||
    status === 'RESOURCE_EXHAUSTED' ||
    status === 'OVER_QUERY_LIMIT' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('OverQuotaMapError') ||
    msg.includes('QuotaExceededError') ||
    msg.includes('429')
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  }
}

let mapsLoadingPromise: Promise<any> | null = null;

/**
 * Dynamically loads the Google Maps JavaScript API (v=beta) with maps3d, elevation, and marker libraries.
 */
export function loadGoogleMapsScript(apiKey: string): Promise<any> {
  if ((window as any).google?.maps) {
    return Promise.resolve((window as any).google);
  }

  if (mapsLoadingPromise) {
    return mapsLoadingPromise;
  }

  const existingScript = document.getElementById(
    'google-maps-3d-script'
  ) as HTMLScriptElement | null;
  if (existingScript) {
    mapsLoadingPromise = new Promise((resolve, reject) => {
      const prevCallback = (window as any).__googleMaps3DLoaded;
      (window as any).__googleMaps3DLoaded = () => {
        if (typeof prevCallback === 'function') {
          try {
            prevCallback();
          } catch {}
        }
        resolve((window as any).google);
      };
      existingScript.addEventListener('load', () =>
        resolve((window as any).google)
      );
      existingScript.addEventListener('error', (err) => reject(err));
    });
    return mapsLoadingPromise;
  }

  mapsLoadingPromise = new Promise((resolve, reject) => {
    (window as any).__googleMaps3DLoaded = () => {
      resolve((window as any).google);
    };

    const script = document.createElement('script');
    script.id = 'google-maps-3d-script';
    const effectiveKey = apiKey && apiKey.trim() !== '' ? apiKey.trim() : '';
    const keyParam = effectiveKey
      ? `key=${encodeURIComponent(effectiveKey)}&`
      : '';
    script.src = `https://maps.googleapis.com/maps/api/js?${keyParam}v=beta&libraries=maps3d,elevation,marker&loading=async&solution_channel=gmp_mcp_codeassist_v1_aistudio&callback=__googleMaps3DLoaded`;
    script.async = true;
    script.defer = true;
    script.onerror = (err) => {
      console.error('Google Maps 3D Script failed to load', err);
      mapsLoadingPromise = null;
      reject(err);
    };
    document.head.appendChild(script);
  });

  return mapsLoadingPromise;
}
