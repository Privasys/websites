'use client';

import { useMemo, useState } from 'react';
import type { BillingLedgerPeriod } from '~/lib/api';

// 1 credit = £0.000001.
const CREDITS_PER_GBP = 1_000_000;

/** Spend categories, in fixed order (the order never changes with the data). */
const SERIES = [
    { key: 'hosting', label: 'Container hosting', fill: 'fill-[#257de0] dark:fill-[#338ced]', swatch: 'bg-[#257de0] dark:bg-[#338ced]' },
    { key: 'storage', label: 'Storage', fill: 'fill-[#f47230] dark:fill-[#e76624]', swatch: 'bg-[#f47230] dark:bg-[#e76624]' },
    { key: 'deploy', label: 'Deployments', fill: 'fill-[#00b894] dark:fill-[#00a888]', swatch: 'bg-[#00b894] dark:bg-[#00a888]' },
    { key: 'other', label: 'Other', fill: 'fill-[#f2a600] dark:fill-[#d28e05]', swatch: 'bg-[#f2a600] dark:bg-[#d28e05]' }
] as const;

type SeriesKey = (typeof SERIES)[number]['key'];

function seriesOf(reason: string): SeriesKey {
    if (reason === 'container_metering' || reason === 'instance_metering') return 'hosting';
    if (reason === 'volume_storage' || reason === 'backup_storage') return 'storage';
    if (reason === 'deploy') return 'deploy';
    return 'other';
}

function gbp(credits: number): string {
    return `£${(credits / CREDITS_PER_GBP).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function niceMax(v: number): number {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 2.5, 5, 10]) {
        if (m * p >= v) return m * p;
    }
    return 10 * p;
}

const W = 960;
const H = 220;
const PAD = { top: 8, right: 8, bottom: 24, left: 48 };

/** Daily spend as stacked bars by category, with a hover tooltip per day. */
export function SpendChart({ periods }: { periods: BillingLedgerPeriod[] }) {
    const [hover, setHover] = useState<number | null>(null);

    const days = useMemo(
        () =>
            periods.map((p) => {
                const v: Record<SeriesKey, number> = { hosting: 0, storage: 0, deploy: 0, other: 0 };
                for (const [reason, c] of Object.entries(p.by_reason)) {
                    if (c > 0) v[seriesOf(reason)] += c;
                }
                return { start: p.start, v, total: v.hosting + v.storage + v.deploy + v.other };
            }),
        [periods]
    );

    const max = niceMax(Math.max(0, ...days.map((d) => d.total)));
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;
    const slot = plotW / Math.max(1, days.length);
    const barW = Math.max(1, slot - 2);
    const y = (c: number) => (c / max) * plotH;
    const ticks = [0, max / 2, max];
    const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const hovered = hover !== null ? days[hover] : null;
    const total = days.reduce((s, d) => s + d.total, 0);

    return (
        <div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-black/60 dark:text-white/60">
                {SERIES.map((s) => (
                    <span key={s.key} className="inline-flex items-center gap-1.5">
                        <span className={`inline-block h-2.5 w-2.5 rounded-sm ${s.swatch}`} aria-hidden />
                        {s.label}
                    </span>
                ))}
                <span className="ml-auto tabular-nums">Total {gbp(total)}</span>
            </div>
            <div className="relative mt-2">
                <svg
                    viewBox={`0 0 ${W} ${H}`}
                    className="w-full h-auto"
                    role="img"
                    aria-label={`Daily spend over the last ${days.length} days, ${gbp(total)} in total`}
                    onMouseLeave={() => setHover(null)}
                >
                    {ticks.map((t) => (
                        <g key={t}>
                            <line
                                x1={PAD.left}
                                x2={W - PAD.right}
                                y1={PAD.top + plotH - y(t)}
                                y2={PAD.top + plotH - y(t)}
                                className={t === 0 ? 'stroke-[#c2c2c2] dark:stroke-[#474747]' : 'stroke-[#e7e7e7] dark:stroke-[#303030]'}
                                strokeWidth={1}
                            />
                            <text
                                x={PAD.left - 6}
                                y={PAD.top + plotH - y(t) + 4}
                                textAnchor="end"
                                className="fill-[#666666] dark:fill-[#9c9c9c] text-[11px]"
                            >
                                {gbp(t)}
                            </text>
                        </g>
                    ))}
                    {days.map((d, i) => {
                        const x = PAD.left + i * slot + (slot - barW) / 2;
                        let base = PAD.top + plotH;
                        return (
                            <g key={d.start}>
                                {SERIES.map((s) => {
                                    const h = y(d.v[s.key]);
                                    if (h <= 0) return null;
                                    // A 1px surface gap between stacked segments.
                                    const top = base - h;
                                    const rect = (
                                        <rect
                                            key={s.key}
                                            x={x}
                                            y={top + 1}
                                            width={barW}
                                            height={Math.max(0, h - 1)}
                                            className={`${s.fill} ${hover !== null && hover !== i ? 'opacity-40' : ''}`}
                                        />
                                    );
                                    base = top;
                                    return rect;
                                })}
                                {i % 15 === 0 && (
                                    <text
                                        x={x + barW / 2}
                                        y={H - 6}
                                        textAnchor="middle"
                                        className="fill-[#666666] dark:fill-[#9c9c9c] text-[11px]"
                                    >
                                        {fmtDay(d.start)}
                                    </text>
                                )}
                                {/* Hit target: the whole day's column. */}
                                <rect
                                    x={PAD.left + i * slot}
                                    y={PAD.top}
                                    width={slot}
                                    height={plotH}
                                    fill="transparent"
                                    onMouseEnter={() => setHover(i)}
                                />
                            </g>
                        );
                    })}
                </svg>
                {hovered && hover !== null && (
                    <div
                        className="pointer-events-none absolute top-0 z-10 rounded-lg border border-black/10 dark:border-white/10 bg-white dark:bg-[#191919] px-3 py-2 text-xs shadow-sm"
                        style={{
                            left: `${((PAD.left + (hover + 0.5) * slot) / W) * 100}%`,
                            transform: hover > days.length / 2 ? 'translateX(calc(-100% - 8px))' : 'translateX(8px)'
                        }}
                    >
                        <div className="font-medium">
                            {new Date(hovered.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}
                        </div>
                        {SERIES.filter((s) => hovered.v[s.key] > 0).map((s) => (
                            <div key={s.key} className="mt-1 flex items-center gap-2">
                                <span className={`inline-block h-2 w-2 rounded-sm ${s.swatch}`} aria-hidden />
                                <span className="text-black/60 dark:text-white/60">{s.label}</span>
                                <span className="ml-auto pl-3 tabular-nums">{gbp(hovered.v[s.key])}</span>
                            </div>
                        ))}
                        <div className="mt-1 flex border-t border-black/10 dark:border-white/10 pt-1 font-medium">
                            <span>Total</span>
                            <span className="ml-auto pl-3 tabular-nums">{gbp(hovered.total)}</span>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
