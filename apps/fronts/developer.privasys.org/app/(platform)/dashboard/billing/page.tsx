'use client';

import { useAuth } from '~/lib/privasys-auth';
import { useEffect, useState, useCallback } from 'react';
import {
    getAccount,
    getBillingBalance,
    getBillingUsage,
    getBillingLedger,
    getBillingLedgerPeriods,
    getBillingSubscription,
    startMembershipCheckout,
    startCreditsCheckout,
    openBillingPortal,
    redeemPromoCode
} from '~/lib/api';
import type {
    AccountRole,
    BillingBalance,
    BillingUsage,
    BillingLedger,
    BillingLedgerEntry,
    BillingLedgerPeriod,
    BillingLedgerPeriods,
    BillingPeriodUnit,
    BillingSubscription
} from '~/lib/api';
import { notifyBalanceChanged } from '~/lib/use-balance';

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

const UNIT_COUNT: Record<BillingPeriodUnit, number> = { day: 14, week: 12, month: 12 };

function fmtDateTime(iso: string): string {
    return new Date(iso).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function fmtPeriod(p: BillingLedgerPeriod, unit: BillingPeriodUnit): string {
    const s = new Date(p.start);
    if (unit === 'month') return s.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    if (unit === 'week') return `Week of ${s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
    return s.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** A row that grows over time: "13 Dec 2026, 17:00 to 14 Dec 2026, 09:00". */
function fmtEntryWhen(e: BillingLedgerEntry): string {
    if (e.period_start && e.period_end && e.period_end !== e.period_start) {
        return `${fmtDateTime(e.period_start)} to ${fmtDateTime(e.period_end)}`;
    }
    return fmtDateTime(e.period_end ?? e.ts);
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
    const [ledger, setLedger] = useState<BillingLedger | null>(null);
    const [unit, setUnit] = useState<BillingPeriodUnit>('day');
    const [periods, setPeriods] = useState<BillingLedgerPeriods | null>(null);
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
            const [bal, use, led, sub] = await Promise.all([
                getBillingBalance(session.accessToken),
                getBillingUsage(session.accessToken),
                getBillingLedger(session.accessToken, 50),
                getBillingSubscription(session.accessToken)
            ]);
            setEnabled(bal.enabled);
            setBalance(bal.data);
            setUsage(use.data);
            setLedger(led.data);
            setSubscription(sub);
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
        getBillingLedgerPeriods(session.accessToken, unit, UNIT_COUNT[unit])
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
                                            <th className="text-right font-medium px-4 py-2">Calls</th>
                                            <th className="text-right font-medium px-4 py-2">Credits</th>
                                            <th className="text-right font-medium px-4 py-2">Cost</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {usage.by_resource.map((r) => (
                                            <tr key={r.resource} className="border-t border-black/5 dark:border-white/5">
                                                <td className="px-4 py-2">{resourceLabel(r.resource)}</td>
                                                <td className="px-4 py-2 text-right tabular-nums">{r.calls.toLocaleString('en-GB')}</td>
                                                <td className="px-4 py-2 text-right tabular-nums">{fmtCredits(r.credits)}</td>
                                                <td className="px-4 py-2 text-right tabular-nums text-black/60 dark:text-white/60">{gbp(r.credits)}</td>
                                            </tr>
                                        ))}
                                        <tr className="border-t border-black/10 dark:border-white/10 font-medium">
                                            <td className="px-4 py-2">Total</td>
                                            <td className="px-4 py-2" />
                                            <td className="px-4 py-2 text-right tabular-nums">{fmtCredits(usage.total_credits)}</td>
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
                            What you spent and what was added, per {unit} (UTC).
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
                                            <th className="text-right font-medium px-4 py-2">Spent</th>
                                            <th className="text-right font-medium px-4 py-2">Added</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {[...periods.periods].reverse().map((p) => (
                                            <tr key={p.start} className="border-t border-black/5 dark:border-white/5">
                                                <td className="px-4 py-2 whitespace-nowrap">{fmtPeriod(p, periods.unit)}</td>
                                                <td className="px-4 py-2 text-black/60 dark:text-white/60">
                                                    {Object.entries(p.by_reason)
                                                        .filter(([, c]) => c > 0)
                                                        .sort((a, b) => b[1] - a[1])
                                                        .map(([r, c]) => `${reasonLabel(r)} ${gbp(c)}`)
                                                        .join(' · ') || '—'}
                                                </td>
                                                <td className="px-4 py-2 text-right tabular-nums">{p.spent > 0 ? gbp(p.spent) : '—'}</td>
                                                <td className="px-4 py-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                                                    {p.added > 0 ? `+${gbp(p.added)}` : '—'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>

                    {/* Ledger history */}
                    <section className="mt-8 mb-12">
                        <h2 className="text-lg font-medium">Ledger history</h2>
                        <p className="mt-1 text-sm text-black/50 dark:text-white/50">
                            Grants, top-ups and charges in credit units. A running container or volume is one row for as long as it runs at the same size and price.
                        </p>
                        {!ledger?.entries || ledger.entries.length === 0 ? (
                            <div className="mt-4 p-4 rounded-xl border border-black/10 dark:border-white/10 text-sm text-black/40 dark:text-white/40">
                                No ledger entries yet.
                            </div>
                        ) : (
                            <div className="mt-4 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
                                <table className="w-full text-sm">
                                    <thead className="bg-black/3 dark:bg-white/5 text-black/50 dark:text-white/50">
                                        <tr>
                                            <th className="text-left font-medium px-4 py-2">Date</th>
                                            <th className="text-left font-medium px-4 py-2">Type</th>
                                            <th className="text-left font-medium px-4 py-2">Reason</th>
                                            <th className="text-right font-medium px-4 py-2">Credits</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {ledger.entries.map((e) => (
                                            <tr key={e.id} className="border-t border-black/5 dark:border-white/5">
                                                <td className="px-4 py-2 text-black/60 dark:text-white/60">{fmtEntryWhen(e)}</td>
                                                <td className="px-4 py-2">{KIND_LABEL[e.kind] ?? e.kind}</td>
                                                <td className="px-4 py-2 text-black/60 dark:text-white/60">
                                                    <div>{e.reason ? reasonLabel(e.reason) : '—'}</div>
                                                    {fmtEntryDetail(e) && <div className="text-xs text-black/40 dark:text-white/40">{fmtEntryDetail(e)}</div>}
                                                </td>
                                                <td className={`px-4 py-2 text-right tabular-nums ${e.credits < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                                    {e.credits > 0 ? '+' : ''}{fmtCredits(e.credits)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
