/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

interface CockpitOverlayProps {
  accentHex: string;
  steerAngle: number; // -1..+1
  rpm: number;
  gear: number;
  speedKmh: number;
  isNight: boolean;
  isOffRoad?: boolean;
}

export const CockpitOverlay: React.FC<CockpitOverlayProps> = ({
  accentHex,
  steerAngle,
  rpm,
  gear,
  speedKmh,
  isNight,
  isOffRoad = false,
}) => {
  const wheelDegrees = Math.max(-52, Math.min(52, steerAngle * 46));
  const rpmRatio = Math.max(0, Math.min(1, (rpm - 1200) / 6800));
  const ledCount = Math.round(rpmRatio * 7);
  const cabinShiftX = -steerAngle * 6;
  const cabinTilt = -steerAngle * 0.75;

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-[8] overflow-hidden select-none transition-transform duration-75 ${
        isOffRoad && speedKmh > 20 ? 'translate-y-[1px]' : ''
      }`}
      style={{
        transform: `translate3d(${cabinShiftX.toFixed(1)}px, 0, 0) rotate(${cabinTilt.toFixed(2)}deg) scale(1.02)`,
      }}
    >
      {/* Top windshield roof headliner + subtle sun-visor tint */}
      <div
        className="absolute inset-x-0 top-0 h-16"
        style={{
          background:
            'linear-gradient(to bottom, rgba(6, 8, 13, 0.94) 0%, rgba(10, 14, 22, 0.55) 45%, transparent 100%)',
        }}
      />

      {/* Sculpted Supercar Interior: Roof Frame, A-Pillars, Side Mirrors, Painted Hood & Dashboard Cowl */}
      <svg
        viewBox="0 0 1000 600"
        preserveAspectRatio="none"
        className="absolute inset-0 w-full h-full"
      >
        <defs>
          <linearGradient id="pillarLeft" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#05070c" stopOpacity="0.98" />
            <stop offset="68%" stopColor="#0f1520" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#1e293b" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="pillarRight" x1="100%" y1="0%" x2="0%" y2="0%">
            <stop offset="0%" stopColor="#05070c" stopOpacity="0.98" />
            <stop offset="68%" stopColor="#0f1520" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#1e293b" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="hoodPaint" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={accentHex} stopOpacity="0.92" />
            <stop offset="55%" stopColor={accentHex} stopOpacity="0.72" />
            <stop offset="100%" stopColor="#090d14" stopOpacity="0.95" />
          </linearGradient>
          <linearGradient id="hoodSheen" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
            <stop offset="50%" stopColor="rgba(255,255,255,0.04)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.35)" />
          </linearGradient>
          <linearGradient id="dashCowl" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#1b2434" stopOpacity="0.96" />
            <stop offset="16%" stopColor="#0b0f17" stopOpacity="0.99" />
            <stop offset="100%" stopColor="#04060a" stopOpacity="1" />
          </linearGradient>
        </defs>

        {/* Visible Car Bonnet / Front Hood through Lower Windshield */}
        <path
          d="M 155,478 Q 315,436 500,432 Q 685,436 845,478 L 895,515 L 105,515 Z"
          fill="url(#hoodPaint)"
        />
        <path
          d="M 155,478 Q 315,436 500,432 Q 685,436 845,478 L 895,515 L 105,515 Z"
          fill="url(#hoodSheen)"
        />
        {/* Sculpted Hood Aero Creases & Center Carbon Vent */}
        <path
          d="M 275,495 L 330,446 M 725,495 L 670,446"
          stroke="rgba(255,255,255,0.26)"
          strokeWidth="1.6"
          fill="none"
        />
        <path
          d="M 455,456 L 545,456 L 560,478 L 440,478 Z"
          fill="#090d14"
          fillOpacity="0.88"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="1"
        />

        {/* Subtle Windshield Wiper Pair along Cowl Base */}
        <path
          d="M 210,494 Q 355,484 480,488"
          stroke="#070a10"
          strokeWidth="3.5"
          strokeLinecap="round"
          fill="none"
        />
        <path
          d="M 520,492 Q 665,484 795,494"
          stroke="#070a10"
          strokeWidth="3.5"
          strokeLinecap="round"
          fill="none"
        />

        {/* Upper Cabin Roof Rail & Compact Center Mirror Stalk */}
        <path d="M 0,0 L 1000,0 L 940,18 L 60,18 Z" fill="#070a11" fillOpacity="0.94" />
        <rect
          x="456"
          y="10"
          width="88"
          height="20"
          rx="6"
          fill="#0a0e16"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="1.2"
        />

        {/* Left & Right Angled A-Pillars */}
        <polygon points="0,0 82,0 34,475 0,492" fill="url(#pillarLeft)" />
        <polygon points="1000,0 918,0 966,475 1000,492" fill="url(#pillarRight)" />

        {/* Sculpted Left & Right Side Mirrors */}
        <path
          d="M 0,418 L 84,428 Q 98,434 92,466 Q 82,490 0,494 Z"
          fill="#090d14"
          fillOpacity="0.96"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="1.5"
        />
        <path
          d="M 10,428 L 76,436 Q 84,440 80,462 Q 72,478 10,482 Z"
          fill="#1e293b"
          fillOpacity="0.52"
        />
        <path
          d="M 1000,418 L 916,428 Q 902,434 908,466 Q 918,490 1000,494 Z"
          fill="#090d14"
          fillOpacity="0.96"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="1.5"
        />
        <path
          d="M 990,428 L 924,436 Q 916,440 920,462 Q 928,478 990,482 Z"
          fill="#1e293b"
          fillOpacity="0.52"
        />

        {/* Deep Alcantara / Carbon Lower Dashboard Cowl */}
        <path
          d="M 0,508 Q 250,476 500,474 Q 750,476 1000,508 L 1000,600 L 0,600 Z"
          fill="url(#dashCowl)"
        />
        <path
          d="M 0,508 Q 250,476 500,474 Q 750,476 1000,508"
          fill="none"
          stroke={isNight ? accentHex : 'rgba(255,255,255,0.2)'}
          strokeOpacity={isNight ? 0.65 : 1}
          strokeWidth="2.2"
        />
      </svg>

      {/* Center GT Steering Wheel & Digital Telemetry Cluster */}
      <div className="absolute inset-x-0 bottom-0 flex justify-center items-end">
        <div
          className="relative w-72 h-40 sm:w-80 sm:h-44 flex items-center justify-center transition-transform duration-75 ease-out origin-[50%_78%]"
          style={{ transform: `rotate(${wheelDegrees}deg)` }}
        >
          <svg viewBox="0 0 260 155" className="w-full h-full drop-shadow-2xl">
            {/* Outer GT Wheel Rim */}
            <path
              d="M 24,142 A 108,108 0 0,1 236,142"
              fill="none"
              stroke="#090d16"
              strokeWidth="23"
              strokeLinecap="round"
            />
            <path
              d="M 24,142 A 108,108 0 0,1 236,142"
              fill="none"
              stroke="#1e293b"
              strokeWidth="16"
              strokeLinecap="round"
            />

            {/* Top Center Steering Marker Stripe */}
            <rect
              x="125"
              y="18"
              width="10"
              height="18"
              rx="2"
              fill={accentHex}
            />

            {/* Left & Right Paddle Shifters + Spokes */}
            <path
              d="M 30,115 L 94,120 L 94,140 L 24,136 Z"
              fill="#111827"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1"
            />
            <path
              d="M 230,115 L 166,120 L 166,140 L 236,136 Z"
              fill="#111827"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1"
            />

            {/* Wheel Center Hub */}
            <rect
              x="86"
              y="98"
              width="88"
              height="52"
              rx="14"
              fill="#090d14"
              stroke="rgba(255,255,255,0.18)"
              strokeWidth="1.5"
            />

            {/* Live Shift Light LEDs along top of wheel hub */}
            {Array.from({ length: 7 }, (_, i) => {
              const active = i < ledCount;
              const ledColor =
                i >= 5 ? '#EF4444' : i >= 3 ? '#F59E0B' : '#22D3EE';
              return (
                <circle
                  key={i}
                  cx={102 + i * 9.3}
                  cy={109}
                  r={2.5}
                  fill={active ? ledColor : '#1e293b'}
                />
              );
            })}
          </svg>

          {/* Digital Gear & Speed inside steering wheel hub */}
          <div className="absolute bottom-3.5 flex items-baseline gap-2 font-mono text-white">
            <span className="text-xs font-bold text-cyan-300">G{gear}</span>
            <span className="text-sm font-bold tabular-nums">{speedKmh}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
