'use client';

import { useCallback, useEffect, useState } from 'react';
import { AttestationResultView } from './attestation-result-view';
import { AttestationStatusBadge, attestationStatusOf } from './badge';
import { useAttestation, type AttestationState } from '../use-attestation';
import { PRIVASYS_OID, type AttestationExpectations } from '../types';

// One target the composite view should attest. Mirrors the inputs to
// useAttestation, plus a human label and an optional kind hint used for
// the summary line ("AI container", "Tool: lightpanda", etc.).
export interface AttestationTargetConfig {
    /** Stable id for React keys. Typically the server name or "ai". */
    id: string;
    /** Display label, e.g. "AI container" or "Tool: lightpanda". */
    label: string;
    /** Optional one-line description shown under the label. */
    description?: string;
    /** mgmt-service /attest proxy URL for this enclave. */
    attestUrl: string;
    /** Attestation server /verify-quote URL. */
    verifyQuoteUrl?: string;
    /** Expected digests for green-badge stamping. */
    expectations?: AttestationExpectations;
}

export type AggregateAttestationStatus = 'verifying' | 'verified' | 'failed';

export interface CompositeAttestationViewProps {
    targets: AttestationTargetConfig[];
    /** When true, every row auto-inspects on mount. */
    autoInspect?: boolean;
    /** Bearer token used when calling each row's attest URL. Forwarded
     *  unchanged — use a thunk for short-lived tokens. */
    attestToken?: string | (() => Promise<string>);
    /** Bearer-token thunk used when calling each row's verify-quote URL.
     *  Distinct from attestToken because verify-quote (challenge mode)
     *  requires a token whose `aud` claim equals the attestation server
     *  identifier, while the attest URL takes the user's main session
     *  token. */
    verifyQuoteAuth?: () => Promise<string>;
    /** Accept the Privasys test platform as well (see useAttestation). */
    acceptDevelopmentFleet?: boolean;
    /** Called whenever the aggregate verification status changes.
     *  'verifying' while any row is still in flight; 'verified' when
     *  every row's quote AND digest checks pass; 'failed' otherwise. */

    onAggregateStatus?: (_status: AggregateAttestationStatus) => void;
}

/**
 * Per-target attestation verdict: the canonical roll-up of quote + digest
 * checks for a single enclave. Exported so consumers can render their own
 * status affordance (e.g. an inline badge co-located with a tool row)
 * against exactly the same logic the composite view uses.
 */
export interface AttestationSummary {
    ready: boolean;     // there is a verdict: no request runs and no answer is awaited
    quoteOk: boolean;   // the server answered success for the report shown, and the quote is bound
    digestsOk: boolean; // every supplied expectation matched its OID
    error?: string;
    /** Why quoteOk is false, short enough for a badge. */
    reason?: string;
    /** The report is about a machine of the Privasys test platform. */
    testPlatform?: boolean;
}

// Back-compat internal alias.
type RowSummary = AttestationSummary;

export function CompositeAttestationView({ targets, autoInspect = true, attestToken, verifyQuoteAuth, acceptDevelopmentFleet, onAggregateStatus }: CompositeAttestationViewProps) {
    const [rows, setRows] = useState<Record<string, RowSummary>>({});

    const onRowSummary = useCallback((id: string, summary: RowSummary) => {
        setRows(prev => {
            const cur = prev[id];
            if (cur && cur.ready === summary.ready
                && cur.quoteOk === summary.quoteOk
                && cur.digestsOk === summary.digestsOk
                && cur.error === summary.error
                && cur.reason === summary.reason
                && cur.testPlatform === summary.testPlatform) {
                return prev;
            }
            return { ...prev, [id]: summary };
        });
    }, []);

    const total = targets.length;
    const ready = targets.filter(t => rows[t.id]?.ready).length;
    const allReady = ready === total && total > 0;
    const allOk = allReady && targets.every(t => {
        const r = rows[t.id];
        return r && r.quoteOk && r.digestsOk;
    });

    // Push aggregate status up to consumers (e.g. the sidebar pill).
    // 'verifying' covers the zero-target bootstrap case too so the
    // sidebar doesn't flash green before any row has reported.
    useEffect(() => {
        if (!onAggregateStatus) return;
        if (total === 0 || !allReady) {
            onAggregateStatus('verifying');
        } else if (allOk) {
            onAggregateStatus('verified');
        } else {
            onAggregateStatus('failed');
        }
    }, [onAggregateStatus, total, allReady, allOk]);

    return (
        <div className='flex flex-col gap-6'>
            <SummaryBanner total={total} ready={ready} allOk={allOk} />
            {targets.map(t => (
                <AttestationRow
                    key={t.id}
                    target={t}
                    autoInspect={autoInspect}
                    attestToken={attestToken}
                    verifyQuoteAuth={verifyQuoteAuth}
                    acceptDevelopmentFleet={acceptDevelopmentFleet}
                    onSummary={s => onRowSummary(t.id, s)}
                />
            ))}
        </div>
    );
}

function SummaryBanner({ total, ready, allOk }: { total: number; ready: number; allOk: boolean }) {
    if (total === 0) {
        return (
            <div className='rounded-xl border border-black/10 p-4 text-sm text-black/60 dark:border-white/10 dark:text-white/60'>
                Nothing to attest yet.
            </div>
        );
    }
    if (ready < total) {
        return (
            <div className='rounded-xl border border-black/10 p-4 text-sm text-black/60 dark:border-white/10 dark:text-white/60'>
                Verifying {ready}/{total} components...
            </div>
        );
    }
    if (allOk) {
        return (
            <div className='rounded-xl border border-emerald-500/30 bg-emerald-50/50 p-4 text-sm text-emerald-800 dark:border-emerald-400/20 dark:bg-emerald-900/10 dark:text-emerald-200'>
                <strong>All {total} components verified.</strong> Hardware quotes valid; every
                expected workload, model and tool-set digest matches.
            </div>
        );
    }
    return (
        <div className='rounded-xl border border-red-300/40 bg-red-50/40 p-4 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-900/10 dark:text-red-300'>
            <strong>One or more components are not verified.</strong> See the per-row details
            below for which quotes did not verify or were not checked, and which digests did
            not match.
        </div>
    );
}

function AttestationRow({
    target,
    autoInspect,
    attestToken,
    verifyQuoteAuth,
    acceptDevelopmentFleet,
    onSummary
}: {
    target: AttestationTargetConfig;
    autoInspect: boolean;
    attestToken?: string | (() => Promise<string>);
    verifyQuoteAuth?: () => Promise<string>;
    acceptDevelopmentFleet?: boolean;
    onSummary: (_summary: RowSummary) => void;
}) {
    const [state, actions] = useAttestation({
        attestUrl: target.attestUrl,
        verifyQuoteUrl: target.verifyQuoteUrl,
        token: attestToken,
        verifyQuoteToken: verifyQuoteAuth,
        acceptDevelopmentFleet,
        autoInspect: autoInspect && Boolean(target.attestUrl),
        autoVerifyQuote: autoInspect && Boolean(target.verifyQuoteUrl)
    });

    // Collapsed by default — each row is long, the user opens what they
    // care about. Background attestation still runs (autoInspect above),
    // so the header status pill is accurate without expanding.
    const [open, setOpen] = useState(false);

    // Compute the per-row summary on every render and notify the parent.
    // useAttestation already debounces network work; this is cheap.
    const summary = computeAttestationSummary(state, target.expectations);
    useEffect(() => {
        onSummary(summary);
    }, [onSummary, summary.ready, summary.quoteOk, summary.digestsOk, summary.error, summary.reason, summary.testPlatform]);

    const panelId = `attest-row-${target.id}`;
    return (
        <section className='rounded-xl border border-black/10 dark:border-white/10'>
            <button
                type='button'
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                aria-controls={panelId}
                className={`flex w-full items-center justify-between gap-3 p-4 text-left transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02] ${open ? 'border-b border-black/10 dark:border-white/10' : ''}`}
            >
                <div className='flex min-w-0 items-center gap-2'>
                    <ChevronIcon open={open} />
                    <div className='min-w-0'>
                        <div className='truncate text-sm font-semibold text-[var(--color-text-primary)]'>
                            {target.label}
                        </div>
                        {target.description && (
                            <div className='truncate text-xs text-[var(--color-text-secondary)]'>
                                {target.description}
                            </div>
                        )}
                    </div>
                </div>
                <RowStatus summary={summary} />
            </button>
            {open && (
                <div id={panelId} className='p-4'>
                    {!target.attestUrl ? (
                        <div className='text-sm text-black/60 dark:text-white/60'>
                            No attest URL configured for this component.
                        </div>
                    ) : state.error && !state.result ? (
                        <div className='space-y-3 text-sm text-red-700 dark:text-red-300'>
                            <div>{state.error}</div>
                            <button
                                type='button'
                                onClick={() => void actions.inspect()}
                                className='rounded-lg border border-black/10 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/5'
                            >
                                Retry
                            </button>
                        </div>
                    ) : !state.result ? (
                        <div className='text-sm text-black/60 dark:text-white/60'>Inspecting...</div>
                    ) : (
                        <AttestationResultView
                            result={state.result}
                            quoteVerify={state.quoteVerify}
                            quoteVerifying={state.verifying}
                            quoteVerifyError={state.quoteVerifyError}
                            sentChallenge={state.sentChallenge}
                            acceptDevelopmentFleet={acceptDevelopmentFleet}
                            expectations={target.expectations}
                            loading={state.loading}
                            error={state.error}
                            challenge={state.challenge}
                            onChallengeChange={actions.setChallenge}
                            onRegenerateChallenge={actions.regenerateChallenge}
                            onRefresh={() => void actions.inspect()}
                            onReset={() => void actions.newChallenge()}
                            verifyQuoteUrl={target.verifyQuoteUrl}
                        />
                    )}
                </div>
            )}
        </section>
    );
}

function ChevronIcon({ open }: { open: boolean }) {
    return (
        <svg
            aria-hidden='true'
            className={`h-4 w-4 shrink-0 text-[var(--color-text-secondary)] transition-transform ${open ? 'rotate-90' : ''}`}
            viewBox='0 0 20 20'
            fill='currentColor'
        >
            <path d='M7.05 4.55a1 1 0 0 1 1.4 0l4 4a1 1 0 0 1 0 1.4l-4 4a1 1 0 1 1-1.4-1.4L10.3 9.25 7.05 6a1 1 0 0 1 0-1.45z' />
        </svg>
    );
}

function RowStatus({ summary }: { summary: RowSummary }) {
    return (
        <span className='flex shrink-0 items-center gap-1.5'>
            <AttestationStatusBadge {...attestationStatusOf(summary, true)} />
        </span>
    );
}

/**
 * Roll up a {@link useAttestation} state into an {@link AttestationSummary}:
 * quote-signature validity AND every supplied expected digest matching its
 * OID extension. Exported for consumers that render their own status UI.
 *
 * quoteOk needs the attestation server's own answer for the report shown, and
 * every check of checkQuoteBinding passed in this browser. A
 * binding the service itself reports as false fails whatever the calculation
 * says; one it does not report changes nothing. A missing answer is never a
 * success: it is awaited (not ready) or it is a failure with a reason.
 *
 * Without expectations the summary says that the report is genuine, not which
 * app it is about: a page that names an app uses {@link computeAppSummary}.
 */
export function computeAttestationSummary(
    state: AttestationState,
    expectations: AttestationExpectations | undefined
): AttestationSummary {
    const pending = { ready: false, quoteOk: false, digestsOk: false };
    if (state.loading || state.verifying) return pending;
    // Also with an earlier report still shown: that report is not the answer
    // to the check that just failed.
    if (state.error) return { ...pending, ready: true, error: state.error, reason: state.unanswered ? 'Not checked' : undefined };
    if (!state.result) return pending;

    const quote = state.result.quote;
    let reason: string | undefined;
    if (!quote?.raw_base64) {
        reason = 'No quote';
    } else if (quote.is_mock) {
        reason = 'Mock quote';
    } else if (
        [quote, state.result.app_quote].some((q) => q?.report_data_verified === false
            || q?.challenge_verified === false
            || q?.deterministic_verified === false)
    ) {
        reason = 'Quote not bound';
    } else if (state.quoteBinding && !(state.quoteBinding.status === 'match' && state.quoteBinding.ownContext)) {
        reason = state.quoteBinding.reason ?? 'Quote not bound';
    } else if (state.quoteVerifyError || state.quoteCheckable === false) {
        reason = 'Signature not checked';
    } else if (!state.quoteVerify) {
        return pending;
    } else if (state.quoteVerify.success !== true) {
        reason = 'Quote failed';
    } else if (!state.quoteBinding) {
        return pending;
    }
    const quoteOk = !reason;

    let digestsOk = true;
    if (expectations) {
        // The values of the app's own certificate, as this browser read and
        // checked it. Never the lists beside it in the report, and never the
        // machine's values in place of the app's.
        const values = state.quoteBinding?.appValues;
        const norm = (v?: string) => (v || '').toLowerCase().replace(/^(0x|sha256:)/, '');
        // RA-TLS v2 OID scheme: app code hash 4.2, app id 4.1, and the
        // app-registered AI model / tools digests under the 5.4.* arc.
        const checks: Array<[string, string | undefined]> = [
            [PRIVASYS_OID.APP_CODE_HASH, expectations.workloadImageDigest],
            [PRIVASYS_OID.MODEL_DIGEST, expectations.modelDigest],
            [PRIVASYS_OID.APP_ID, expectations.appId],
            [PRIVASYS_OID.TOOLS_DIGEST, expectations.toolsDigest]
        ];
        digestsOk = checks.every(([oid, want]) => !want || values?.get(oid) === norm(want));
    }
    return { ready: true, quoteOk, digestsOk, reason, testPlatform: state.quoteBinding?.platform === 'development' };
}

/**
 * {@link computeAttestationSummary} for a page that says which app the report is
 * about. With neither its app id nor its image nor its model known, a genuine
 * report could be another app's: the result is then "App not known".
 */
export function computeAppSummary(state: AttestationState, expected: AttestationExpectations): AttestationSummary {
    const summary = computeAttestationSummary(state, expected);
    if (!summary.quoteOk || expected.appId || expected.workloadImageDigest || expected.modelDigest) return summary;
    return { ...summary, quoteOk: false, reason: 'App not known' };
}
