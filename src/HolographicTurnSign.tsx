/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ChevronLeft, ChevronRight, RotateCw, CornerUpLeft } from 'lucide-react';
import { UpcomingTurnInfo } from './raceEngine';

interface HolographicTurnSignProps {
  upcomingTurn: UpcomingTurnInfo | null;
}

export const HolographicTurnSign: React.FC<HolographicTurnSignProps> = ({
  upcomingTurn,
}) => {
  if (
    !upcomingTurn ||
    upcomingTurn.direction === 'STRAIGHT' ||
    upcomingTurn.distanceMeters > 260
  ) {
    return null;
  }

  const { direction, sharpness, distanceMeters, instruction } = upcomingTurn;
  const isUrgent = distanceMeters <= 90;
  const isLeft = direction === 'LEFT';
  const isRight = direction === 'RIGHT';
  const isRoundabout = direction === 'ROUNDABOUT';
  const isUTurn = direction === 'UTURN';

  const progressRatio = Math.max(
    0.06,
    Math.min(1, 1 - distanceMeters / 260)
  );

  const actionText = isRoundabout
    ? 'Roundabout Ahead'
    : isUTurn
      ? 'Hairpin Turn Ahead'
      : isLeft
        ? isUrgent
          ? 'Steer Left Now'
          : sharpness === 'SHARP'
            ? 'Sharp Left Ahead'
            : 'Turn Left Ahead'
        : isUrgent
          ? 'Steer Right Now'
          : sharpness === 'SHARP'
            ? 'Sharp Right Ahead'
            : 'Turn Right Ahead';

  return (
    <div className="pointer-events-none fixed top-18 sm:top-20 left-1/2 -translate-x-1/2 z-[15] flex flex-col items-center">
      <div
        className={`relative overflow-hidden rounded-2xl px-4 sm:px-5 py-2.5 backdrop-blur-md border transition-colors duration-200 shadow-2xl ${
          isUrgent
            ? 'bg-amber-950/60 border-amber-300/75 shadow-[0_0_28px_rgba(251,191,36,0.35)]'
            : 'bg-cyan-950/55 border-cyan-300/65 shadow-[0_0_24px_rgba(34,211,238,0.28)]'
        }`}
      >
        {/* Subtle holographic scan-line sweep */}
        <div
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'repeating-linear-gradient(0deg, transparent, transparent 3px, rgba(255,255,255,0.18) 3px, rgba(255,255,255,0.18) 4px)',
          }}
        />

        <div className="relative flex items-center gap-3 sm:gap-4">
          {/* Left-pointing holographic chevrons */}
          {isLeft && (
            <div
              className={`flex items-center -space-x-2 ${
                isUrgent ? 'text-amber-300' : 'text-cyan-300'
              }`}
            >
              <ChevronLeft className="w-6 h-6 animate-pulse" />
              <ChevronLeft className="w-7 h-7" />
              <ChevronLeft className="w-6 h-6 opacity-70" />
            </div>
          )}

          {/* Roundabout / U-Turn icon */}
          {(isRoundabout || isUTurn) && (
            <div
              className={`p-1.5 rounded-xl border ${
                isUrgent
                  ? 'bg-amber-400/20 border-amber-300/60 text-amber-300'
                  : 'bg-cyan-400/20 border-cyan-300/60 text-cyan-300'
              }`}
            >
              {isRoundabout ? (
                <RotateCw className="w-6 h-6" />
              ) : (
                <CornerUpLeft className="w-6 h-6" />
              )}
            </div>
          )}

          {/* Center Hologram Text + Distance */}
          <div className="flex flex-col items-center text-center min-w-[132px]">
            <div className="flex items-baseline gap-2">
              <span
                className={`font-display text-sm sm:text-base font-bold tracking-wide whitespace-nowrap ${
                  isUrgent ? 'text-amber-200' : 'text-cyan-100'
                }`}
              >
                {actionText}
              </span>
              <span
                className={`font-mono text-sm font-bold tabular-nums ${
                  isUrgent ? 'text-amber-300' : 'text-cyan-300'
                }`}
              >
                {distanceMeters}m
              </span>
            </div>
            <span className="text-[11px] text-slate-200/85 truncate max-w-[230px]">
              {instruction}
            </span>
          </div>

          {/* Right-pointing holographic chevrons */}
          {isRight && (
            <div
              className={`flex items-center -space-x-2 ${
                isUrgent ? 'text-amber-300' : 'text-cyan-300'
              }`}
            >
              <ChevronRight className="w-6 h-6 opacity-70" />
              <ChevronRight className="w-7 h-7" />
              <ChevronRight className="w-6 h-6 animate-pulse" />
            </div>
          )}
        </div>

        {/* Bottom holographic proximity bar */}
        <div className="relative mt-2 h-1 w-full rounded-full bg-white/15 overflow-hidden">
          <div
            className={`h-full transition-all duration-100 ${
              isUrgent ? 'bg-amber-300' : 'bg-cyan-300'
            }`}
            style={{ width: `${Math.round(progressRatio * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
};
