/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';

interface FinishCelebrationProps {
  position: number;
  accentHex: string;
}

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  color: string;
  rotation: number;
  vRot: number;
  tiltPhase: number;
  tiltSpeed: number;
  opacity: number;
}

export const FinishCelebration: React.FC<FinishCelebrationProps> = ({
  position,
  accentHex,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isVictory = position === 1;
  const isPodium = position <= 3;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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

    const palette = isVictory
      ? ['#FACC15', '#FDE047', '#22D3EE', '#F8FAFC', accentHex, '#38BDF8']
      : isPodium
        ? ['#E2E8F0', '#22D3EE', '#F59E0B', '#F8FAFC', accentHex]
        : ['#F8FAFC', '#0F172A', '#22D3EE', accentHex];

    const pieces: ConfettiPiece[] = [];
    const totalCount = isVictory ? 160 : isPodium ? 110 : 55;

    const spawnBurst = (
      originX: number,
      originY: number,
      count: number,
      spreadAngleMin: number,
      spreadAngleMax: number,
      speedMin: number,
      speedMax: number
    ) => {
      for (let i = 0; i < count; i++) {
        const angle =
          spreadAngleMin + Math.random() * (spreadAngleMax - spreadAngleMin);
        const speed = speedMin + Math.random() * (speedMax - speedMin);
        pieces.push({
          x: originX,
          y: originY,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          w: 6 + Math.random() * 6,
          h: 4 + Math.random() * 5,
          color: palette[Math.floor(Math.random() * palette.length)],
          rotation: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 9,
          tiltPhase: Math.random() * Math.PI * 2,
          tiltSpeed: 4 + Math.random() * 6,
          opacity: 1,
        });
      }
    };

    const w = window.innerWidth;
    const h = window.innerHeight;

    // Initial side cannons + top shower
    spawnBurst(w * 0.12, h * 0.78, Math.floor(totalCount * 0.32), -1.35, -0.55, 340, 740);
    spawnBurst(w * 0.88, h * 0.78, Math.floor(totalCount * 0.32), -2.59, -1.79, 340, 740);

    for (let i = 0; i < Math.floor(totalCount * 0.36); i++) {
      pieces.push({
        x: Math.random() * w,
        y: -20 - Math.random() * 140,
        vx: (Math.random() - 0.5) * 110,
        vy: 120 + Math.random() * 210,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        color: palette[Math.floor(Math.random() * palette.length)],
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 8,
        tiltPhase: Math.random() * Math.PI * 2,
        tiltSpeed: 4 + Math.random() * 6,
        opacity: 1,
      });
    }

    // Second celebratory salvo for 1st place victory
    const secondBurstTimer = isVictory
      ? window.setTimeout(() => {
          const curW = window.innerWidth;
          const curH = window.innerHeight;
          spawnBurst(curW * 0.2, curH * 0.85, 36, -1.45, -0.65, 380, 760);
          spawnBurst(curW * 0.8, curH * 0.85, 36, -2.49, -1.69, 380, 760);
        }, 650)
      : null;

    let rafId = 0;
    let lastTime = performance.now();
    const startTime = lastTime;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      const elapsed = (now - startTime) / 1000;

      const curW = window.innerWidth;
      const curH = window.innerHeight;
      ctx.clearRect(0, 0, curW, curH);

      let alive = false;
      for (const p of pieces) {
        p.vy += 420 * dt; // gravity
        p.vx *= 1 - 1.15 * dt; // air drag
        p.vy *= 1 - 0.55 * dt;
        p.vx += Math.sin(elapsed * 2.4 + p.tiltPhase) * 28 * dt;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rotation += p.vRot * dt;
        p.tiltPhase += p.tiltSpeed * dt;

        if (elapsed > 3.8) {
          p.opacity = Math.max(0, p.opacity - dt * 0.75);
        }

        if (p.y < curH + 40 && p.opacity > 0.02) {
          alive = true;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rotation);
          ctx.scale(1, Math.cos(p.tiltPhase));
          ctx.globalAlpha = p.opacity;
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
      }

      if (alive && elapsed < 6.5) {
        rafId = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, curW, curH);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      if (secondBurstTimer !== null) clearTimeout(secondBurstTimer);
      window.removeEventListener('resize', resize);
    };
  }, [position, accentHex, isVictory, isPodium]);

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      {/* Subtle victory / podium radial glow sweep */}
      <div
        className={`absolute inset-0 transition-opacity duration-700 ${
          isVictory
            ? 'bg-[radial-gradient(circle_at_50%_38%,rgba(250,204,21,0.22),transparent_62%)]'
            : isPodium
              ? 'bg-[radial-gradient(circle_at_50%_38%,rgba(34,211,238,0.16),transparent_62%)]'
              : 'bg-[radial-gradient(circle_at_50%_38%,rgba(248,250,252,0.08),transparent_60%)]'
        }`}
      />
      <canvas ref={canvasRef} className="block w-full h-full" />
    </div>
  );
};
