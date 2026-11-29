/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';

export type AtmosphereTimeMode = 'day' | 'evening' | 'night';
export type AtmosphereWeather = 'clear' | 'rain' | 'fog' | 'storm';
export type AtmosphereCameraView = 'chase' | 'front' | 'cockpit' | 'rear';

interface AtmosphereOverlayProps {
  timeOfDay: AtmosphereTimeMode;
  darkness: number; // 0 (full daylight) .. 1 (deep night)
  weather: AtmosphereWeather;
  cameraView: AtmosphereCameraView;
  isLookingBehind: boolean;
  speedKmh: number;
  steerAngle: number; // -1..1
  isRacing: boolean;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  width: number;
}

interface FogWisp {
  x: number;
  y: number;
  r: number;
  vx: number;
  alpha: number;
}

interface GlassDroplet {
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
}

const STARS: Array<{ xPct: number; yPct: number; size: number; phase: number }> =
  Array.from({ length: 42 }, (_, i) => ({
    xPct: ((i * 37 + 13) % 97) + 1.5,
    yPct: ((i * 23 + 7) % 24) + 2,
    size: i % 5 === 0 ? 2.2 : 1.3,
    phase: i * 0.9,
  }));

export const AtmosphereOverlay: React.FC<AtmosphereOverlayProps> = ({
  timeOfDay,
  darkness,
  weather,
  cameraView,
  isLookingBehind,
  speedKmh,
  steerAngle,
  isRacing,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    timeOfDay,
    darkness,
    weather,
    cameraView,
    isLookingBehind,
    speedKmh,
    steerAngle,
    isRacing,
  });
  stateRef.current = {
    timeOfDay,
    darkness,
    weather,
    cameraView,
    isLookingBehind,
    speedKmh,
    steerAngle,
    isRacing,
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const drops: RainDrop[] = Array.from({ length: 190 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      len: 14 + Math.random() * 26,
      speed: 750 + Math.random() * 600,
      alpha: 0.16 + Math.random() * 0.34,
      width: 0.9 + Math.random() * 0.9,
    }));

    const fogWisps: FogWisp[] = Array.from({ length: 16 }, (_, idx) => ({
      x: Math.random() * window.innerWidth,
      y: window.innerHeight * (0.14 + (idx / 16) * 0.55),
      r: 160 + Math.random() * 220,
      vx: (Math.random() - 0.5) * 26,
      alpha: 0.08 + Math.random() * 0.08,
    }));

    const glassDroplets: GlassDroplet[] = [];
    let lightningAlpha = 0;
    let nextLightningIn = 3.5 + Math.random() * 5;
    let lastTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const s = stateRef.current;
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      // 1. Storm lightning logic (subtle, safe flash)
      if (s.weather === 'storm' && !prefersReducedMotion) {
        nextLightningIn -= dt;
        if (nextLightningIn <= 0) {
          lightningAlpha = 0.28 + Math.random() * 0.16;
          nextLightningIn = 4.2 + Math.random() * 7.5;
        }
        if (lightningAlpha > 0.005) {
          ctx.fillStyle = `rgba(219, 234, 254, ${lightningAlpha})`;
          ctx.fillRect(0, 0, w, h);
          lightningAlpha *= Math.pow(0.06, dt);
        } else {
          lightningAlpha = 0;
        }
      } else {
        lightningAlpha = 0;
      }

      // 2. Fog / Seine Mist layer
      if (s.weather === 'fog') {
        const isDark = s.darkness > 0.45;
        const fogBase = isDark ? '148, 163, 184' : '226, 232, 240';
        const horizonGrad = ctx.createLinearGradient(0, 0, 0, h);
        horizonGrad.addColorStop(0, `rgba(${fogBase}, ${isDark ? 0.42 : 0.62})`);
        horizonGrad.addColorStop(0.45, `rgba(${fogBase}, ${isDark ? 0.34 : 0.46})`);
        horizonGrad.addColorStop(0.75, `rgba(${fogBase}, ${isDark ? 0.14 : 0.18})`);
        horizonGrad.addColorStop(1, `rgba(${fogBase}, 0.04)`);
        ctx.fillStyle = horizonGrad;
        ctx.fillRect(0, 0, w, h);

        if (!prefersReducedMotion) {
          for (const wisp of fogWisps) {
            wisp.x += (wisp.vx - s.steerAngle * (s.speedKmh * 0.4)) * dt;
            if (wisp.x < -wisp.r) wisp.x = w + wisp.r;
            if (wisp.x > w + wisp.r) wisp.x = -wisp.r;

            const rg = ctx.createRadialGradient(
              wisp.x,
              wisp.y,
              wisp.r * 0.15,
              wisp.x,
              wisp.y,
              wisp.r
            );
            rg.addColorStop(0, `rgba(${fogBase}, ${wisp.alpha})`);
            rg.addColorStop(1, `rgba(${fogBase}, 0)`);
            ctx.fillStyle = rg;
            ctx.beginPath();
            ctx.arc(wisp.x, wisp.y, wisp.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // 3. Rain & Storm streaks + windshield droplets + wet reflection sheen
      if (s.weather === 'rain' || s.weather === 'storm') {
        const isHeavy = s.weather === 'storm';
        const activeCount = isHeavy ? drops.length : Math.floor(drops.length * 0.58);
        const speedMult = 1 + (s.speedKmh / 140) * 0.85;
        const windTilt = (isHeavy ? -165 : -85) - s.steerAngle * 95;

        // Subtle wet-tarmac sheen at bottom
        const wetGrad = ctx.createLinearGradient(0, h * 0.66, 0, h);
        wetGrad.addColorStop(0, 'rgba(15, 23, 42, 0)');
        wetGrad.addColorStop(
          1,
          s.darkness > 0.4
            ? 'rgba(251, 191, 36, 0.08)'
            : 'rgba(148, 163, 184, 0.10)'
        );
        ctx.fillStyle = wetGrad;
        ctx.fillRect(0, h * 0.66, w, h * 0.34);

        ctx.lineCap = 'round';
        for (let i = 0; i < activeCount; i++) {
          const d = drops[i];
          if (!prefersReducedMotion) {
            d.y += d.speed * speedMult * dt;
            d.x += windTilt * dt;
            if (d.y > h + 30) {
              d.y = -30 - Math.random() * 60;
              d.x = Math.random() * (w + 180) - 90;
            }
            if (d.x < -120) d.x += w + 200;
            if (d.x > w + 120) d.x -= w + 200;
          }

          const len = d.len * (1 + s.speedKmh / 240);
          const dx = (windTilt / (d.speed * speedMult)) * len;
          ctx.strokeStyle = isHeavy
            ? `rgba(203, 213, 225, ${d.alpha * 1.15})`
            : `rgba(226, 232, 240, ${d.alpha})`;
          ctx.lineWidth = d.width;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + dx, d.y + len);
          ctx.stroke();
        }

        // Windshield droplets in first-person / front camera
        if (
          (s.cameraView === 'cockpit' || s.cameraView === 'front') &&
          !s.isLookingBehind &&
          !prefersReducedMotion
        ) {
          const spawnChance = isHeavy ? 0.45 : 0.22;
          if (glassDroplets.length < 36 && Math.random() < spawnChance) {
            glassDroplets.push({
              x: Math.random() * w,
              y: Math.random() * (h * 0.72),
              r: 1.5 + Math.random() * 2.5,
              life: 0,
              maxLife: 1.2 + Math.random() * 1.4,
            });
          }
          for (let i = glassDroplets.length - 1; i >= 0; i--) {
            const gd = glassDroplets[i];
            gd.life += dt;
            gd.y += (12 + s.speedKmh * 0.28) * dt;
            gd.x -= s.steerAngle * 18 * dt;
            if (gd.life >= gd.maxLife || gd.y > h) {
              glassDroplets.splice(i, 1);
              continue;
            }
            const fade = Math.sin((gd.life / gd.maxLife) * Math.PI);
            ctx.fillStyle = `rgba(226, 232, 240, ${0.28 * fade})`;
            ctx.beginPath();
            ctx.arc(gd.x, gd.y, gd.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const showEveningOrNight = timeOfDay !== 'day' || darkness > 0.05;
  const moonOpacity = Math.max(0, Math.min(1, (darkness - 0.12) / 0.68));
  const starOpacity = Math.max(0, Math.min(0.85, (darkness - 0.35) / 0.6));
  const headlightOpacity = Math.max(0, Math.min(0.95, (darkness - 0.2) / 0.6));
  const effectiveView = isLookingBehind ? 'rear' : cameraView;

  // Sunset warmth fades from warm orange-violet in early evening to deep midnight indigo in night
  const sunsetWarmth =
    timeOfDay === 'evening' ? Math.max(0, 1 - Math.abs(darkness - 0.42) * 2.1) : 0;

  return (
    <div className="pointer-events-none fixed inset-0 z-[5] overflow-hidden">
      {/* Subtle Aerial Perspective Horizon Haze so 3D Paris skyline sits cleanly in the background */}
      <div
        className="absolute inset-x-0 top-[14vh] h-[42vh] transition-opacity duration-500"
        style={{
          opacity: Math.max(0.18, 0.52 - darkness * 0.28),
          background:
            sunsetWarmth > 0.15
              ? 'linear-gradient(to bottom, transparent 0%, rgba(251, 146, 60, 0.16) 45%, rgba(226, 232, 240, 0.12) 72%, transparent 100%)'
              : 'linear-gradient(to bottom, transparent 0%, rgba(186, 210, 236, 0.22) 48%, rgba(203, 213, 225, 0.10) 76%, transparent 100%)',
        }}
      />

      {/* Upper Sky Dome for Evening (Going Dark) & Night */}
      {showEveningOrNight && (
        <div
          className="absolute inset-x-0 top-0 h-[44vh] transition-opacity duration-500"
          style={{
            opacity: Math.min(1, 0.25 + darkness * 0.75),
            background:
              sunsetWarmth > 0.15
                ? `linear-gradient(to bottom, rgba(11, 15, 32, ${0.78 + darkness * 0.16}) 0%, rgba(49, 28, 62, ${0.38 * sunsetWarmth + 0.15}) 52%, rgba(234, 88, 12, ${0.22 * sunsetWarmth}) 80%, transparent 100%)`
                : `linear-gradient(to bottom, rgba(6, 9, 20, ${0.86 * darkness}) 0%, rgba(15, 23, 42, ${0.52 * darkness}) 56%, transparent 100%)`,
          }}
        />
      )}

      {/* Overcast Storm Cloud Sky Dimming */}
      {(weather === 'storm' || weather === 'rain') && (
        <div
          className="absolute inset-x-0 top-0 h-[40vh] transition-opacity duration-500"
          style={{
            background:
              weather === 'storm'
                ? 'linear-gradient(to bottom, rgba(15, 23, 42, 0.62) 0%, rgba(30, 41, 59, 0.25) 60%, transparent 100%)'
                : 'linear-gradient(to bottom, rgba(30, 41, 59, 0.36) 0%, transparent 70%)',
          }}
        />
      )}

      {/* Subtle Night Stars */}
      {starOpacity > 0.04 && weather !== 'fog' && weather !== 'storm' && (
        <div
          className="absolute inset-x-0 top-0 h-[30vh]"
          style={{ opacity: starOpacity }}
        >
          {STARS.map((st, idx) => (
            <span
              key={idx}
              className="absolute rounded-full bg-slate-100"
              style={{
                left: `${st.xPct}%`,
                top: `${st.yPct}%`,
                width: `${st.size}px`,
                height: `${st.size}px`,
                opacity: 0.45 + ((idx % 3) * 0.2),
              }}
            />
          ))}
        </div>
      )}

      {/* Glowing Moon during Evening Going Dark & Night */}
      {moonOpacity > 0.02 && weather !== 'storm' && (
        <div
          className="absolute transition-all duration-700"
          style={{
            right: '24%',
            top: `${Math.round(18 - moonOpacity * 8)}%`,
            opacity: weather === 'fog' ? moonOpacity * 0.45 : moonOpacity,
          }}
        >
          {/* Soft lunar halo */}
          <div
            className="absolute -inset-8 rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(254, 249, 195, 0.35) 0%, rgba(186, 230, 253, 0.12) 45%, transparent 72%)',
            }}
          />
          {/* Moon disc with subtle crater texture */}
          <div
            className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-full shadow-[0_0_28px_rgba(254,249,195,0.65)]"
            style={{
              background:
                'radial-gradient(circle at 36% 32%, #FEFCE8 0%, #FEF08A 48%, #CBD5E1 100%)',
            }}
          >
            <div className="absolute top-2.5 left-3 w-2.5 h-2.5 rounded-full bg-slate-400/20" />
            <div className="absolute bottom-3 right-3.5 w-3 h-3 rounded-full bg-slate-400/20" />
            <div className="absolute top-6 right-2.5 w-1.5 h-1.5 rounded-full bg-slate-400/15" />
          </div>
        </div>
      )}

      {/* Forward Headlight Beam Cones on Road at Dusk / Night */}
      {headlightOpacity > 0.05 && effectiveView !== 'rear' && (
        <div
          className="absolute inset-x-0 bottom-0 h-[55vh] transition-opacity duration-500"
          style={{
            opacity: headlightOpacity * (effectiveView === 'chase' ? 0.72 : 0.88),
            background:
              effectiveView === 'chase'
                ? 'radial-gradient(ellipse 30% 48% at 50% 62%, rgba(254, 249, 195, 0.22) 0%, rgba(253, 224, 71, 0.08) 45%, transparent 76%)'
                : 'radial-gradient(ellipse 42% 62% at 50% 88%, rgba(254, 249, 195, 0.28) 0%, rgba(186, 230, 253, 0.10) 48%, transparent 78%)',
          }}
        />
      )}

      {/* Rear Taillight Glow when Looking Behind at Night */}
      {headlightOpacity > 0.05 && effectiveView === 'rear' && (
        <div
          className="absolute inset-x-0 bottom-0 h-[42vh]"
          style={{
            opacity: headlightOpacity * 0.7,
            background:
              'radial-gradient(ellipse 26% 38% at 50% 72%, rgba(239, 68, 68, 0.20) 0%, transparent 72%)',
          }}
        />
      )}

      {/* Dynamic Weather Canvas */}
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
