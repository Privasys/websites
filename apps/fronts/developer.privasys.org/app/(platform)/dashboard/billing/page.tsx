'use client';

import { useAuth } from '~/lib/privasys-auth';
import { useEffect, useState, useCallback } from 'react';
import {
    getAccount,
    getBillingBalance,
    getBillingUsage,
    getBillingLedgerExport,
    getBillingLedgerPeriods,
    getBillingSubscription,
    listApps,
    startMembershipCheckout,
    startCreditsCheckout,
    openBillingPortal,
    redeemPromoCode
} from '~/lib/api';
import type {
    AccountRole,
    BillingBalance,
    BillingUsage,
    BillingUsageResource,
    BillingLedgerEntry,
    BillingLedgerPeriod,
    BillingLedgerPeriods,
    BillingPeriodUnit,
    BillingSubscription
} from '~/lib/api';
import { notifyBalanceChanged } from '~/lib/use-balance';
import { SpendChart } from '~/components/spend-chart';
import { csvText } from '~/lib/csv';

// 1 credit = £0.000001 (£1 = 1,000,000 credits). See pricing-plan.md §4.1.
const CREDITS_PER_GBP = 1_000_000;

function gbp(credits: number): string {
    return `£${(credits / CREDITS_PER_GBP).toLocaleString('en-GB', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
}

function fmtCredits(credits: number): string {
    return credits.toLocaleString('en-GB');
}

const RESOURCE_LABEL: Record<string, string> = {
    wasm_fuel: 'Compute (WASM fuel)',
    deploy: 'Deployments',
    ledger_read: 'Ledger reads',
    ledger_write: 'Ledger writes',
    crypto_digest: 'Crypto · digest',
    crypto_encrypt: 'Crypto · encrypt',
    crypto_decrypt: 'Crypto · decrypt',
    crypto_sign: 'Crypto · sign',
    crypto_verify: 'Crypto · verify',
    crypto_random: 'Crypto · random',
    https_plain: 'Outbound HTTPS',
    https_ratls: 'Outbound HTTPS (RA-TLS)',
    container_minute_micro: 'Container minutes (Confidential-Micro)',
    container_minute_small: 'Container minutes (Confidential-Small)',
    container_minute_medium: 'Container minutes (Confidential-Medium)',
    container_minute_large: 'Container minutes (Confidential-Large)',
    container_minute_xlarge: 'Container minutes (Confidential-XLarge)',
    storage_retained_gb_day: 'Retained storage (GB-days)',
    instance_hour_c3_standard_4: 'Dedicated instance hours (Medium · c3-standard-4)',
    instance_hour_c3_standard_8: 'Dedicated instance hours (Large · c3-standard-8)'
};

function resourceLabel(resource: string): string {
    if (Object.hasOwn(RESOURCE_LABEL, resource)) return RESOURCE_LABEL[resource];
    if (resource.startsWith('storage_gb_hour_')) return 'Volume storage (GB-hours)';
    if (resource.startsWith('backup_storage_gb_hour_')) return 'Backup storage (GB-hours)';
    return resource;
}

const KIND_LABEL: Record<string, string> = {
    grant: 'Included allowance',
    topup: 'Top-up',
    usage: 'Usage',
    adjustment: 'Adjustment'
};

const REASON_LABEL: Record<string, string> = {
    container_metering: 'Container hosting',
    instance_metering: 'Dedicated instance',
    volume_storage: 'Volume storage',
    backup_storage: 'Backup storage',
    metering: 'App calls',
    deploy: 'Deployment'
};

function reasonLabel(reason: string): string {
    return Object.hasOwn(REASON_LABEL, reason) ? REASON_LABEL[reason] : reason;
}

/** How many days, weeks or months the spend table shows. */
const PERIOD_COUNT = 5;

/** How a resource is counted: the unit shown and how many raw units make one. */
function resourceUnit(resource: string): { unit: string; per: number } {
    if (resource.startsWith('container_minute_')) return { unit: 'hours', per: 60 };
    if (resource.startsWith('instance_hour_')) return { unit: 'hours', per: 1 };
    if (resource.startsWith('storage_gb_hour_') || resource.startsWith('backup_storage_gb_hour_')) return { unit: 'GB-hours', per: 1 };
    if (resource === 'storage_retained_gb_day') return { unit: 'GB-days', per: 1 };
    if (resource === 'deploy') return { unit: 'deployments', per: 1 };
    if (resource.startsWith('ai_') && resource.includes('_tokens_')) return { unit: 'tokens', per: 1 };
    return { unit: 'units', per: 1 };
}

/** A usage line as quantity, unit price and total, in plain units. */
function usageRow(r: BillingUsageResource): { qty: string; price: string } {
    const { unit, per } = resourceUnit(r.resource);
    const raw = r.quantity > 0 ? r.quantity : r.calls;
    const qty = raw / per;
    if (qty <= 0) return { qty: '—', price: '—' };
    const unitPrice = r.credits / CREDITS_PER_GBP / qty;
    const price = unitPrice >= 0.01
        ? `£${unitPrice.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
        : `£${unitPrice.toLocaleString('en-GB', { maximumSignificantDigits: 3 })}`;
    const singular = unit === 'hours' ? 'hour' : unit === 'deployments' ? 'deployment' : unit === 'tokens' ? 'token' : unit === 'units' ? 'unit' : unit.replace(/s$/, '');
    return {
        qty: `${qty.toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${unit}`,
        price: `${price} per ${singular}`
    };
}

/** "-storage_gb_hour_gcp_europe_west9" → "Volumes"; an app id → its name. */
function spentOnLabel(key: string, apps: Record<string, string>): string {
    if (key.startsWith('-')) {
        const r = key.slice(1);
        if (r.startsWith('storage_gb_hour_')) return 'Volumes';
        if (r.startsWith('backup_storage_gb_hour_')) return 'Backups';
        if (r.startsWith('instance_hour_')) return 'Dedicated instances';
        return resourceLabel(r);
    }
    return Object.hasOwn(apps, key) ? apps[key] : `App ${key.slice(0, 8)}`;
}

function ledgerCsv(entries: BillingLedgerEntry[], apps: Record<string, string>): string {
    const head = ['Start', 'End', 'Type', 'Reason', 'App', 'Detail', 'Credits', 'Amount (GBP)'];
    const rows = entries.map((e) => [
        e.period_start ?? e.ts,
        e.period_end ?? e.ts,
        Object.hasOwn(KIND_LABEL, e.kind) ? KIND_LABEL[e.kind] : e.kind,
        e.reason ? reasonLabel(e.reason) : '',
        e.app_id ? spentOnLabel(e.app_id, apps) : '',
        fmtEntryDetail(e),
        e.credits,
        // A number, so a negative amount is never taken for a formula start.
        Math.round(e.credits) / CREDITS_PER_GBP
    ]);
    return csvText([head, ...rows]);
}

function fmtPeriod(p: BillingLedgerPeriod, unit: BillingPeriodUnit): string {
    const s = new Date(p.start);
    if (unit === 'month') return s.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    if (unit === 'week') return `Week of ${s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
    return s.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** What a growing row billed, such as "Container minutes (Confidential-Small) · 4,320". */
function fmtEntryDetail(e: BillingLedgerEntry): string {
    if (!e.lines || e.lines.length === 0) return '';
    return e.lines.map((l) => `${resourceLabel(l.resource)} · ${(l.quantity || l.calls).toLocaleString('en-GB')}`).join(', ');
}

export default function BillingPage() {
    const { session } = useAuth();
    const [role, setRole] = useState<AccountRole | ''>('');
    const [enabled, setEnabled] = useState(true);
    const [balance, setBalance] = useState<BillingBalance | null>(null);
    const [usage, setUsage] = useState<BillingUsage | null>(null);
    const [unit, setUnit] = useState<BillingPeriodUnit>('day');
    const [periods, setPeriods] = useState<BillingLedgerPeriods | null>(null);
    const [chartDays, setChartDays] = useState<BillingLedgerPeriod[] | null>(null);
    const [appNames, setAppNames] = useState<Record<string, string>>({});
    const [exportDays, setExportDays] = useState(90);
    const [exportBusy, setExportBusy] = useState(false);
    const [exportMsg, setExportMsg] = useState('');
    const [subscription, setSubscription] = useState<BillingSubscription | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [actionBusy, setActionBusy] = useState('');
    const [promoCode, setPromoCode] = useState('');
    const [promoBusy, setPromoBusy] = useState(false);
    const [promoMsg, setPromoMsg] = useState('');

    const canView = role === 'admin' || role === 'billing';

    const load = useCallback(async () => {
        if (!session?.accessToken) return;
        setLoading(true);
        setError('');
        try {
            const acc = await getAccount(session.accessToken);
            setRole(acc.role);
            if (acc.role !== 'admin' && acc.role !== 'billing') {
                setLoading(false);
                return;
            }
            const [bal, use, days, sub] = await Promise.all([
                getBillingBalance(session.accessToken),
                getBillingUsage(session.accessToken),
                getBillingLedgerPeriods(session.accessToken, 'day', 90),
                getBillingSubscription(session.accessToken)
            ]);
            setEnabled(bal.enabled);
            setBalance(bal.data);
            setUsage(use.data);
            setChartDays(days.data?.periods ?? null);
            setSubscription(sub);
            // App names for the spend breakdown; a billing member who cannot
            // list apps still sees short app ids.
            listApps(session.accessToken)
                .then((apps) => setAppNames(Object.fromEntries(apps.map((a) => [a.id, a.display_name || a.name]))))
                .catch(() => {});
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to load billing');
        }
        setLoading(false);
    }, [session?.accessToken]);

    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        if (!session?.accessToken || !canView) return;
        let stale = false;
        getBillingLedgerPeriods(session.accessToken, unit, PERIOD_COUNT)
            .then((r) => {
                if (!stale) setPeriods(r.data);
            })
            .catch(() => {
                if (!stale) setPeriods(null);
            });
        return () => {
            stale = true;
        };
    }, [session?.accessToken, canView, unit]);

    const downloadLedger = useCallback(async () => {
        if (!session?.accessToken) return;
        setExportBusy(true);
        setExportMsg('');
        try {
            const to = new Date();
            const from = new Date(to.getTime() - exportDays * 24 * 3600 * 1000);
            const r = await getBillingLedgerExport(session.accessToken, from, to);
            const entries = r.data?.entries ?? [];
            const blob = new Blob([ledgerCsv(entries, appNames)], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `privasys-ledger-${from.toISOString().slice(0, 10)}-to-${to.toISOString().slice(0, 10)}.csv`;
            a.click();
            URL.revokeObjectURL(url);
            setExportMsg(
                r.data?.truncated
                    ? `Downloaded the first ${entries.length.toLocaleString('en-GB')} rows; choose a shorter period for the rest.`
                    : `Downloaded ${entries.length.toLocaleString('en-GB')} rows.`
            );
        } catch (e) {
            setExportMsg(e instanceof Error ? e.message : 'The download failed.');
        }
        setExportBusy(false);
    }, [session?.accessToken, exportDays, appNames]);

    const redirectTo = useCallback(
        async (action: string, fn: (token: string) => Promise<string | null>) => {
            if (!session?.accessToken) return;
            setActionBusy(action);
            setError('');
            try {
                const url = await fn(session.accessToken);
                if (url) {
                    window.location.href = url;
                    return;
                }
                setError('Billing is not enabled for this environment.');
            } catch (e) {
                setError(e instanceof Error ? e.message : 'Action failed');
            }
            setActionBusy('');
        },
        [session?.accessToken]
    );

    const subscribe = useCallback(
        () => redirectTo('subscribe', startMembershipCheckout),
        [redirectTo]
    );
    const deposit = useCallback(
        () => redirectTo('deposit', startCreditsCheckout),
        [redirectTo]
    );
    const manage = useCallback(
        () => redirectTo('portal', openBillingPortal),
        [redirectTo]
    );

    const redeem = useCallback(async () => {
        if (!session?.accessToken || !promoCode.trim()) return;
        setPromoBusy(true);
        setPromoMsg('');
        setError('');
        try {
            const res = await redeemPromoCode(session.accessToken, promoCode.trim());
            let msg: string;
            if (res.already_redeemed) {
                msg = `You have already redeemed ${res.code}.`;
            } else if (res.pot) {
                const app = res.pot.app_name || res.pot.app_host || 'one app';
                const until = new Date(res.pot.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
                msg = `${res.code} redeemed: ${gbp(res.pot.credits)} for ${app}, usable until ${until}.`;
                if (res.platform_credits && res.platform_credits > 0) msg += ` Plus ${gbp(res.platform_credits)} of general credits.`;
            } else {
                msg = `${res.code} redeemed: ${fmtCredits(res.credits)} credits (${gbp(res.credits)}) added.`;
            }
            setPromoMsg(msg);
            setPromoCode('');
            await load();
            notifyBalanceChanged();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not redeem code');
        }
        setPromoBusy(false);
    }, [session?.accessToken, promoCode, load]);

    return (
        <div className="max-w-3xl">
            <h1 className="text-2xl font-semibold">Billing</h1>
            <p className="mt-2 text-sm text-black/60 dark:text-white/60">
                Credit balance and usage for your account. Every account includes a
                monthly allowance; usage is metered per resource. 1 credit = £0.000001.
            </p>
            <p className="mt-2 text-sm text-black/60 dark:text-white/60">
                Your personal spending, the apps allowed to spend your credits and their
                monthly caps live at{' '}
                <a href="https://privasys.id/account" className="underline">privasys.id/account</a>.
            </p>

            {error && (
                <div className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">
                    {error}
                </div>
            )}

            {loading ? (
                <div className="mt-8 text-sm text-black/40 dark:text-white/40">Loading…</div>
            ) : !canView ? (
                <div className="mt-8 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/60 dark:text-white/60">
                    Only account admins or billing-role members can view billing.
                </div>
            ) : !enabled ? (
                <div className="mt-8 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/60 dark:text-white/60">
                    Billing is not yet enabled for this environment.
                </div>
            ) : (
                <>
                    {/* Balance */}
                    <section className="mt-8">
                        <div className="p-5 rounded-xl border border-black/10 dark:border-white/10">
                            <div className="flex items-baseline justify-between">
                                <span className="text-xs font-medium uppercase tracking-wide text-black/50 dark:text-white/50">
                                    Current balance
                                </span>
                                {balance?.frozen ? (
                                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">
                                        Allowance exhausted
                                    </span>
                                ) : (
                                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
                                        Active
                                    </span>
                                )}
                            </div>
                            <div className="mt-2 text-3xl font-semibold tabular-nums">
                                {fmtCredits(balance?.balance ?? 0)}
                                <span className="ml-2 text-base font-normal text-black/40 dark:text-white/40">
                                    credits
                                </span>
                            </div>
                            <div className="mt-1 text-sm text-black/50 dark:text-white/50">
                                ≈ {gbp(balance?.balance ?? 0)} remaining
                            </div>
                            {(balance?.pots ?? []).length > 0 && (
                                <div className="mt-5 pt-4 border-t border-black/10 dark:border-white/10 space-y-3">
                                    <span className="text-xs font-medium uppercase tracking-wide text-black/50 dark:text-white/50">
                                        For one app only
                                    </span>
                                    {(balance?.pots ?? []).map((p) => (
                                        <div key={p.id} className="flex items-baseline justify-between gap-4 text-sm">
                                            <span>
                                                {gbp(p.balance)} of {gbp(p.granted)} for {p.app_name || p.app_host || p.scope_app_id.slice(0, 8)}
                                            </span>
                                            <span className="text-black/50 dark:text-white/50 whitespace-nowrap">
                                                until {new Date(p.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Membership & deposits (Stripe) */}
                    {subscription?.enabled && (
                        <section className="mt-8">
                            <div className="p-5 rounded-xl border border-black/10 dark:border-white/10">
                                <div className="flex items-baseline justify-between">
                                    <span className="text-xs font-medium uppercase tracking-wide text-black/50 dark:text-white/50">
                                        Membership
                                    </span>
                                    {subscription.active ? (
                                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300">
                                            Active
                                        </span>
                                    ) : (
                                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-black/60 dark:text-white/60">
                                            {subscription.subscription_status || 'Not subscribed'}
                                        </span>
                                    )}
                                </div>
                                {subscription.active ? (
                                    <p className="mt-2 text-sm text-black/60 dark:text-white/60">
                                        Your £100/year membership is active and includes a
                                        £10/month credit allowance.
                                        {subscription.current_period_end && (
                                            <>
                                                {' '}
                                                {subscription.cancel_at_period_end
                                                    ? 'Cancels on'
                                                    : 'Renews on'}{' '}
                                                {new Date(subscription.current_period_end).toLocaleDateString()}.
                                            </>
                                        )}
                                    </p>
                                ) : (
                                    <p className="mt-2 text-sm text-black/60 dark:text-white/60">
                                        Subscribe to the £100/year membership to receive a
                                        £10/month credit allowance. Top up pre-paid credits any
                                        time to cover overage.
                                    </p>
                                )}
                                <div className="mt-4 flex flex-wrap gap-3">
                                    {!subscription.active && (
                                        <button
                                            onClick={subscribe}
                                            disabled={actionBusy !== ''}
                                            className="px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-80 transition-opacity disabled:opacity-50"
                                        >
                                            {actionBusy === 'subscribe' ? 'Redirecting…' : 'Subscribe'}
                                        </button>
                                    )}
                                    <button
                                        onClick={deposit}
                                        disabled={actionBusy !== ''}
                                        className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
                                    >
                                        {actionBusy === 'deposit' ? 'Redirecting…' : 'Add credits'}
                                    </button>
                                    {subscription.active && (
                                        <button
                                            onClick={manage}
                                            disabled={actionBusy !== ''}
                                            className="px-4 py-2 text-sm font-medium rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-50"
                                        >
                                            {actionBusy === 'portal' ? 'Redirecting…' : 'Manage billing'}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </section>
                    )}

                    {/* Redeem a promo code */}
                    <section className="mt-8">
                        <div className="p-5 rounded-xl border border-black/10 dark:border-white/10">
                            <span className="text-xs font-medium uppercase tracking-wide text-black/50 dark:text-white/50">
                                Have a code?
                            </span>
                            <p className="mt-2 text-sm text-black/60 dark:text-white/60">
                                Redeem a promo code for free platform credits.
                            </p>
                            <form
                                onSubmit={(e) => { e.preventDefault(); redeem(); }}
                                className="mt-4 flex flex-wrap gap-3"
                            >
                                <input
                                    value={promoCode}
                                    onChange={(e) => setPromoCode(e.target.value)}
                                    placeholder="WELCOME-JUNE-2026"
                                    spellCheck={false}
                                    className="flex-1 min-w-[12rem] px-4 py-2 text-sm rounded-full border border-black/15 dark:border-white/15 bg-transparent uppercase placeholder:normal-case placeholder:text-black/30 dark:placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-black/10 dark:focus:ring-white/10"
                                />
                                <button
                                    type="submit"
                                    disabled={promoBusy || promoCode.trim() === ''}
                                    className="px-4 py-2 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-black hover:opacity-80 transition-opacity disabled:opacity-50"
                                >
                                    {promoBusy ? 'Redeeming…' : 'Redeem'}
                                </button>
                            </form>
                            {promoMsg && (
                                <p className="mt-3 text-sm text-emerald-600 dark:text-emerald-400">{promoMsg}</p>
                            )}
                        </div>
                    </section>

                    {/* Daily spend chart */}
                    <section className="mt-8">
                        <h2 className="text-lg font-medium">Daily spend</h2>
                        <p className="mt-1 text-sm text-black/50 dark:text-white/50">The last 90 days (UTC). Hover a day for its breakdown.</p>
                        {!chartDays || chartDays.every((d) => d.spent === 0) ? (
                            <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/40 dark:text-white/40">
                                No spend in the last 90 days.
                            </div>
                        ) : (
                            <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10">
                                <SpendChart periods={chartDays} />
                            </div>
                        )}
                    </section>

                    {/* Usage by resource */}
                    <section className="mt-8">
                        <h2 className="text-lg font-medium">Usage by resource</h2>
                        <p className="mt-1 text-sm text-black/50 dark:text-white/50">
                            {usage?.since
                                ? `Since ${new Date(usage.since).toLocaleDateString()}`
                                : 'Recent period'}
                        </p>
                        {!usage?.by_resource || usage.by_resource.length === 0 ? (
                            <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/40 dark:text-white/40">
                                No usage recorded yet.
                            </div>
                        ) : (
                            <div className="mt-4 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
                                <table className="w-full text-sm">
                                    <thead className="bg-black/3 dark:bg-white/5 text-black/50 dark:text-white/50">
                                        <tr>
                                            <th className="text-left font-medium px-4 py-2">Resource</th>
                                            <th className="text-right font-medium px-4 py-2">Quantity</th>
                                            <th className="text-right font-medium px-4 py-2">Unit price</th>
                                            <th className="text-right font-medium px-4 py-2">Total</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {usage.by_resource.map((r) => {
                                            const row = usageRow(r);
                                            return (
                                                <tr key={r.resource} className="border-t border-black/5 dark:border-white/5">
                                                    <td className="px-4 py-2">{resourceLabel(r.resource)}</td>
                                                    <td className="px-4 py-2 text-right tabular-nums">{row.qty}</td>
                                                    <td className="px-4 py-2 text-right tabular-nums text-black/60 dark:text-white/60">{row.price}</td>
                                                    <td className="px-4 py-2 text-right tabular-nums">{gbp(r.credits)}</td>
                                                </tr>
                                            );
                                        })}
                                        <tr className="border-t border-black/10 dark:border-white/10 font-medium">
                                            <td className="px-4 py-2">Total</td>
                                            <td className="px-4 py-2" />
                                            <td className="px-4 py-2" />
                                            <td className="px-4 py-2 text-right tabular-nums">{gbp(usage.total_credits)}</td>
                                        </tr>
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    {/* Spend over time */}
                    <section className="mt-8">
                        <div className="flex items-center justify-between gap-4">
                            <h2 className="text-lg font-medium">Spend over time</h2>
                            <div className="inline-flex rounded-lg border border-black/10 dark:border-white/10 p-0.5 text-sm" role="group" aria-label="Period">
                                {(['day', 'week', 'month'] as BillingPeriodUnit[]).map((u) => (
                                    <button
                                        key={u}
                                        type="button"
                                        onClick={() => setUnit(u)}
                                        aria-pressed={unit === u}
                                        className={`px-3 py-1 rounded-md ${unit === u ? 'bg-black/5 dark:bg-white/10 font-medium' : 'text-black/50 dark:text-white/50'}`}
                                    >
                                        {u === 'day' ? 'Day' : u === 'week' ? 'Week' : 'Month'}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <p className="mt-1 text-sm text-black/50 dark:text-white/50">
                            What each app cost, over the last {PERIOD_COUNT} {unit}s (UTC).
                        </p>
                        {!periods?.periods || periods.periods.length === 0 ? (
                            <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/40 dark:text-white/40">
                                Nothing to show yet.
                            </div>
                        ) : (
                            <div className="mt-4 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
                                <table className="w-full text-sm">
                                    <thead className="bg-black/3 dark:bg-white/5 text-black/50 dark:text-white/50">
                                        <tr>
                                            <th className="text-left font-medium px-4 py-2">Period</th>
                                            <th className="text-left font-medium px-4 py-2">Spent on</th>
                                            <th className="text-right font-medium px-4 py-2">Total</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {[...periods.periods].reverse().map((p) => {
                                            const items = Object.entries(p.by_app ?? {})
                                                .filter(([, c]) => c > 0)
                                                .sort((a, b) => b[1] - a[1]);
                                            return (
                                                <tr key={p.start} className="border-t border-black/5 dark:border-white/5 align-top">
                                                    <td className="px-4 py-2 whitespace-nowrap">{fmtPeriod(p, periods.unit)}</td>
                                                    <td className="px-4 py-2">
                                                        {items.length === 0 ? (
                                                            <span className="text-black/40 dark:text-white/40">—</span>
                                                        ) : (
                                                            <ul className="space-y-0.5">
                                                                {items.map(([k, c]) => (
                                                                    <li key={k} className="flex gap-4">
                                                                        <span className="text-black/70 dark:text-white/70">{spentOnLabel(k, appNames)}</span>
                                                                        <span className="ml-auto tabular-nums text-black/60 dark:text-white/60">{gbp(c)}</span>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-2 text-right tabular-nums font-medium">{p.spent > 0 ? gbp(p.spent) : '—'}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    {/* Ledger export */}
                    <section className="mt-8 mb-12">
                        <h2 className="text-lg font-medium">Ledger</h2>
                        <p className="mt-1 text-sm text-black/50 dark:text-white/50">
                            Every grant, top-up and charge as a CSV file, for your records or accounting. A running container or volume is one row for as long as it runs at the same size and price.
                        </p>
                        <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10 flex flex-wrap items-center gap-3">
                            <label className="text-sm text-black/60 dark:text-white/60" htmlFor="ledger-export-range">Period</label>
                            <select
                                id="ledger-export-range"
                                value={exportDays}
                                onChange={(e) => setExportDays(Number(e.target.value))}
                                className="rounded-lg border border-black/10 dark:border-white/10 bg-transparent px-3 py-1.5 text-sm"
                            >
                                <option value={30}>Last 30 days</option>
                                <option value={90}>Last 90 days</option>
                                <option value={365}>Last 12 months</option>
                            </select>
                            <button
                                type="button"
                                onClick={downloadLedger}
                                disabled={exportBusy}
                                className="rounded-lg bg-black dark:bg-white text-white dark:text-black px-4 py-1.5 text-sm font-medium disabled:opacity-50"
                            >
                                {exportBusy ? 'Preparing…' : 'Download CSV'}
                            </button>
                            {exportMsg && <span className="text-sm text-black/60 dark:text-white/60">{exportMsg}</span>}
                        </div>
                    </section>
                </>
            )}
        </div>
    );
}
