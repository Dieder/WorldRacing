/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Timer } from 'lucide-react';
import { LapSplitRecord } from './raceEngine';
import { formatRaceTime } from './utils';

interface LapTimesBoardProps {
  lapSplits: LapSplitRecord[];
  bestLapMs: number | null;
  totalElapsedMs: number;
}

function formatDeltaSeconds(deltaMs: number): string {
  if (Math.abs(deltaMs) < 5) return '0.00s';
  const sign = deltaMs > 0 ? '+' : '-';
  return `${sign}${(Math.abs(deltaMs) / 1000).toFixed(2)}s`;
}

export const LapTimesBoard: React.FC<LapTimesBoardProps> = ({
  lapSplits,
  bestLapMs,
  totalElapsedMs,
}) => {
  const { fastestMs, avgMs, spreadMs, bestSectorMsByIdx, defaultExpandedLap } =
    useMemo(() => {
      if (lapSplits.length === 0) {
        return {
          fastestMs: bestLapMs ?? totalElapsedMs,
          avgMs: totalElapsedMs,
          spreadMs: 0,
          bestSectorMsByIdx: [] as number[],
          defaultExpandedLap: null as number | null,
        };
      }

      let minLap = Infinity;
      let maxLap = -Infinity;
      let sumLap = 0;
      let minLapNum = lapSplits[0].lap;
      const sectorMins: number[] = [];

      for (const split of lapSplits) {
        if (split.lapTimeMs < minLap) {
          minLap = split.lapTimeMs;
          minLapNum = split.lap;
        }
        if (split.lapTimeMs > maxLap) {
          maxLap = split.lapTimeMs;
        }
        sumLap += split.lapTimeMs;

        split.sectors.forEach((sec, idx) => {
          if (sectorMins[idx] === undefined || sec.durationMs < sectorMins[idx]) {
            sectorMins[idx] = sec.durationMs;
          }
        });
      }

      return {
        fastestMs: bestLapMs !== null ? Math.min(bestLapMs, minLap) : minLap,
        avgMs: Math.round(sumLap / lapSplits.length),
        spreadMs: Math.max(0, maxLap - minLap),
        bestSectorMsByIdx: sectorMins,
        defaultExpandedLap: minLapNum,
      };
    }, [lapSplits, bestLapMs, totalElapsedMs]);

  const [expandedLap, setExpandedLap] = useState<number | null>(
    defaultExpandedLap
  );

  const toggleLap = (lapNum: number) => {
    setExpandedLap((prev) => (prev === lapNum ? null : lapNum));
  };

  return (
    <section aria-label="Lap Times Board" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <Timer className="w-4 h-4 text-cyan-300 shrink-0" />
          <h3 className="font-display text-sm font-semibold text-white whitespace-nowrap">
            Lap Times
          </h3>
        </div>
        {lapSplits.length > 0 && (
          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono tabular-nums">
            <span>Avg {formatRaceTime(avgMs)}</span>
            {lapSplits.length > 1 && (
              <>
                <span aria-hidden="true">·</span>
                <span>Spread {formatDeltaSeconds(spreadMs)}</span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden">
        {lapSplits.length === 0 ? (
          <div className="px-3.5 py-5 text-xs text-slate-400 text-center">
            No individual lap splits recorded for this session.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-12 items-center px-3 py-2 border-b border-white/10 text-[11px] font-medium text-slate-400">
              <div className="col-span-3">Lap</div>
              <div className="col-span-3 text-right">Split</div>
              <div className="col-span-3 text-right">Diff</div>
              <div className="col-span-3 text-right">Avg / Top</div>
            </div>

            <div className="divide-y divide-white/10">
              {lapSplits.map((split) => {
                const isBest =
                  lapSplits.length > 1 && Math.abs(split.lapTimeMs - fastestMs) < 5;
                const deltaMs = split.lapTimeMs - fastestMs;
                const isExpanded = expandedLap === split.lap;
                const hasSectors = split.sectors.length > 0;

                return (
                  <div key={split.lap} className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => hasSectors && toggleLap(split.lap)}
                      aria-expanded={hasSectors ? isExpanded : undefined}
                      className={`grid grid-cols-12 items-center px-3 py-2.5 text-left text-xs transition-colors ${
                        hasSectors
                          ? 'hover:bg-white/[0.05] cursor-pointer'
                          : 'cursor-default'
                      } ${isBest ? 'bg-emerald-500/[0.08]' : ''}`}
                    >
                      <div className="col-span-3 flex items-center gap-1.5 min-w-0">
                        {hasSectors &&
                          (isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          ))}
                        <span className="font-medium text-white whitespace-nowrap">
                          Lap {split.lap}
                        </span>
                        {isBest && (
                          <span className="text-[11px] font-medium text-emerald-300 whitespace-nowrap">
                            Best
                          </span>
                        )}
                      </div>

                      <div
                        className={`col-span-3 text-right font-mono tabular-nums font-semibold ${
                          isBest ? 'text-emerald-300' : 'text-white'
                        }`}
                      >
                        {formatRaceTime(split.lapTimeMs)}
                      </div>

                      <div
                        className={`col-span-3 text-right font-mono tabular-nums text-[11px] ${
                          deltaMs < 5
                            ? 'text-emerald-300'
                            : 'text-amber-300/90'
                        }`}
                      >
                        {deltaMs < 5 ? 'Fastest' : formatDeltaSeconds(deltaMs)}
                      </div>

                      <div className="col-span-3 text-right font-mono tabular-nums text-[11px] text-slate-300 whitespace-nowrap">
                        {split.avgSpeedKmh} / {split.topSpeedKmh}
                      </div>
                    </button>

                    {isExpanded && hasSectors && (
                      <div className="bg-black/35 border-t border-white/10 px-3 py-2.5 flex flex-col gap-2">
                        <div className="flex items-center justify-between text-[11px] text-slate-400">
                          <span>Sector Splits (Lap {split.lap})</span>
                          <span className="font-mono tabular-nums">
                            Total {formatRaceTime(split.cumulativeMs)}
                          </span>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          {split.sectors.map((sec, secIdx) => {
                            const bestSecMs = bestSectorMsByIdx[secIdx];
                            const secDelta =
                              bestSecMs !== undefined
                                ? sec.durationMs - bestSecMs
                                : 0;
                            const isBestSector =
                              lapSplits.length > 1 &&
                              bestSecMs !== undefined &&
                              secDelta < 5;
                            const sharePct = Math.min(
                              100,
                              Math.max(
                                6,
                                Math.round(
                                  (sec.durationMs / Math.max(1, split.lapTimeMs)) *
                                    100
                                )
                              )
                            );

                            return (
                              <div
                                key={`${split.lap}-sec-${secIdx}`}
                                className="flex flex-col gap-1"
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="text-slate-300 truncate">
                                    S{secIdx + 1} · {sec.name}
                                  </span>
                                  <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                                    {lapSplits.length > 1 && (
                                      <span
                                        className={
                                          isBestSector
                                            ? 'text-emerald-300'
                                            : 'text-slate-400'
                                        }
                                      >
                                        {isBestSector
                                          ? 'Best'
                                          : formatDeltaSeconds(secDelta)}
                                      </span>
                                    )}
                                    <span
                                      className={
                                        isBestSector
                                          ? 'text-emerald-300 font-semibold'
                                          : 'text-white'
                                      }
                                    >
                                      {formatRaceTime(sec.durationMs)}
                                    </span>
                                  </div>
                                </div>
                                <div className="h-1 w-full rounded-sm bg-white/10 overflow-hidden">
                                  <div
                                    className={`h-full ${
                                      isBestSector
                                        ? 'bg-emerald-400'
                                        : 'bg-cyan-400/75'
                                    }`}
                                    style={{ width: `${sharePct}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
