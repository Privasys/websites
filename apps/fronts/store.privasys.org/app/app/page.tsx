'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
    AttestationConnect,
    AttestationResultView,
    useAttestation
} from '@privasys/attestation-view';
import {
    IS_TEST_PLATFORM,
    attestUrlFor,
    getPublicStatus,
    getStoreApp,
    resolveAsset,
    type PublicStatus,
    type StatusIndicator,
    type StoreAppDetail
} from '~/lib/store-api';

const STATUS_LABEL: Record<StatusIndicator, string> = {
    none: 'Operational',
    minor: 'Degraded performance',
    major: 'Partial outage',
    critical: 'Major outage',
    maintenance: 'Under maintenance'
};

const STATUS_DOT: Record<StatusIndicator, string> = {
    none: 'bg-emerald-500',
    minor: 'bg-amber-500',
    major: 'bg-orange-500',
    critical: 'bg-red-500',
    maintenance: 'bg-sky-500'
};

// The app's live status, from the platform monitor, when its team publishes a
// status page. Nothing is shown for an app that does not.
function LiveStatus({ app }: { app: StoreAppDetail }) {
    const [status, setStatus] = useState<PublicStatus | null>(null);
    useEffect(() => {
        let live = true;
        getPublicStatus(app.id).then(s => { if (live) setStatus(s); });
        return () => { live = false; };
    }, [app.id]);
    if (!status) return null;
    return (
        <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10 flex items-center gap-3 flex-wrap'>
            <span className={`inline-block w-2.5 h-2.5 rounded-full ${STATUS_DOT[status.indicator] ?? STATUS_DOT.none}`} aria-hidden='true' />
            <div className='min-w-0'>
                <div className='text-sm font-semibold'>{STATUS_LABEL[status.indicator] ?? 'Status'}</div>
                {status.headline && <div className='text-xs text-black/50 dark:text-white/50'>{status.headline}</div>}
            </div>
            <a href={status.pageUrl} target='_blank' rel='noreferrer' className='ml-auto text-sm text-blue-600 dark:text-blue-400 hover:underline'>Status page &rarr;</a>
        </section>
    );
}

function ReproRow({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className='py-2 border-b border-black/5 dark:border-white/5 last:border-0'>
            <div className='text-xs text-black/45 dark:text-white/45'>{label}</div>
            <div className='mt-0.5 text-sm break-all'>{children}</div>
        </div>
    );
}

// What the app declared it serves in the clear: the routes the platform gateway
// reads with its public certificate. Everything else reaches the enclave sealed
// end to end. The declaration is part of the measured image, so it is covered
// by the attestation below, and a user sees it before trusting the app.
function ServedInTheClear({ app }: { app: StoreAppDetail }) {
    if (app.target !== 'container') return null;
    const statics = app.surfaces?.static ?? [];
    const publics = app.surfaces?.public ?? [];
    const declared = statics.length > 0 || publics.length > 0;
    return (
        <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10'>
            <h2 className='text-sm font-semibold mb-1'>Served in the clear</h2>
            <p className='text-xs text-black/45 dark:text-white/45 mb-3'>
                Routes the platform gateway can read because the app declared them public. Every other route is sealed between you and the enclave.
            </p>
            {!declared ? (
                <p className='text-sm text-black/60 dark:text-white/60'>No public route is declared. Everything the app's manifest covers reaches the enclave sealed end to end.</p>
            ) : (
                <>
                    {statics.length > 0 && (
                        <ReproRow label='Static shell (the page and its scripts, GET only)'>
                            <code className='text-xs'>{statics.join('  ')}</code>
                        </ReproRow>
                    )}
                    {publics.length > 0 && (
                        <ReproRow label={`Public routes${app.surfaces?.cors === '*' ? ' (open to any origin)' : ''}`}>
                            <ul className='space-y-0.5'>
                                {publics.map(r => <li key={r.method + r.path}><code className='text-xs'>{r.method.toUpperCase()} {r.path}</code></li>)}
                            </ul>
                        </ReproRow>
                    )}
                    <p className='mt-2 text-xs text-black/45 dark:text-white/45'>Public routes are served anonymously: the enclave accepts no credential on them, so nothing you are signed in as can leak through them.</p>
                </>
            )}
        </section>
    );
}

function Reproducibility({ app }: { app: StoreAppDetail }) {
    const r = app.reproducibility;
    return (
        <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10'>
            <h2 className='text-sm font-semibold mb-1'>Reproducibility</h2>
            <p className='text-xs text-black/45 dark:text-white/45 mb-3'>
                What runs inside the enclave, and how to reproduce or verify it yourself.
            </p>
            <ReproRow label='Runtime'>{r.tee} · {r.target === 'container' ? 'Container' : 'WASM'}</ReproRow>
            <ReproRow label='Enclave OS'>
                <a href={r.enclave_os_release_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>Official releases &amp; predicted measurements ↗</a>
            </ReproRow>
            {r.container_image && <ReproRow label='Container image'><code className='text-xs'>{r.container_image}</code></ReproRow>}
            {r.cwasm_hash && <ReproRow label='WASM module SHA-256'><code className='text-xs'>{r.cwasm_hash}</code></ReproRow>}
            {r.cwasm_url && <ReproRow label='Reproducible build artifact'><a href={r.cwasm_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>Download .cwasm ↗</a></ReproRow>}
            {r.commit_url && <ReproRow label='Source commit'><a href={r.commit_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>{r.commit_url.replace('https://github.com/', '')} ↗</a></ReproRow>}
            {r.build_run_url && <ReproRow label='Build run'><a href={r.build_run_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>GitHub Actions run ↗</a></ReproRow>}
        </section>
    );
}

function LiveAttestation({ app }: { app: StoreAppDetail }) {
    const [state, actions] = useAttestation({
        attestUrl: attestUrlFor(app.id),
        autoInspect: true,
        acceptDevelopmentFleet: IS_TEST_PLATFORM
    });
    return (
        <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10'>
            <h2 className='text-sm font-semibold mb-3'>Live attestation</h2>
            {!state.result ? (
                <AttestationConnect
                    state={state}
                    actions={actions}
                    title='Remote attestation'
                    description='Connect to the running enclave over RA-TLS and inspect its certificate, quote and measurements.'
                />
            ) : (
                <AttestationResultView
                    result={state.result}
                    quoteVerify={state.quoteVerify}
                    sentChallenge={state.sentChallenge}
                    acceptDevelopmentFleet={IS_TEST_PLATFORM}
                    expectations={{ appId: app.id.replace(/-/g, '') }}
                    loading={state.loading}
                    error={state.error}
                    onRefresh={() => void actions.inspect()}
                />
            )}
        </section>
    );
}

// The canonical public URL is /apps/<slug> (what the portal hands the developer
// on publish, and what people paste). This is a static export, so nginx serves
// this same page for any /apps/* path and we take the slug from the path.
// ?slug= is the older form and still works.
function slugFromLocation(search: URLSearchParams): string {
    const q = search.get('slug');
    if (q) return q;
    if (typeof window === 'undefined') return '';
    const m = /\/apps\/([^/?#]+)/.exec(window.location.pathname);
    return m ? decodeURIComponent(m[1]) : '';
}

function AppDetail() {
    const slug = slugFromLocation(useSearchParams());
    const [app, setApp] = useState<StoreAppDetail | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!slug) { setError('No app specified.'); return; }
        getStoreApp(slug).then(setApp).catch((e) => setError(e.message === 'not found' ? 'This app is not on the store.' : 'Could not load this app.'));
    }, [slug]);

    if (error) {
        return (
            <div>
                <p className='text-sm text-black/50 dark:text-white/50'>{error}</p>
                <Link href='/' className='text-sm text-blue-600 dark:text-blue-400 hover:underline'>&larr; Back to the store</Link>
            </div>
        );
    }
    if (!app) return <p className='text-sm text-black/40 dark:text-white/40'>Loading…</p>;

    return (
        <div className='space-y-6'>
            <Link href='/' className='text-sm text-black/50 dark:text-white/50 hover:underline'>&larr; All apps</Link>

            <header className='flex gap-5 items-start'>
                <img src={resolveAsset(app.icon_url)} alt='' className='w-20 h-20 rounded-3xl object-cover border border-black/10 dark:border-white/10 bg-white dark:bg-white/5' />
                <div className='min-w-0 flex-1'>
                    <div className='flex items-center gap-2 flex-wrap'>
                        <h1 className='text-2xl font-semibold'>{app.name}</h1>
                        <span className='px-2 py-0.5 text-[11px] font-medium rounded-full border border-black/10 dark:border-white/15'>{app.tee}</span>
                        <span className='px-2 py-0.5 text-[11px] font-medium rounded-full border border-black/10 dark:border-white/15'>{app.target === 'wasm' ? 'WASM' : 'Container'}</span>
                    </div>
                    <p className='text-sm text-black/50 dark:text-white/50 mt-1'>{app.developer}{app.category ? ` · ${app.category}` : ''}</p>
                    {app.tagline && <p className='mt-2 text-black/75 dark:text-white/70'>{app.tagline}</p>}
                </div>
            </header>

            <LiveStatus app={app} />

            {app.screenshots.length > 0 && (
                <div className='flex gap-4 overflow-x-auto pb-2'>
                    {app.screenshots.map((s, i) => (
                        <img key={i} src={resolveAsset(s)} alt={`Screenshot ${i + 1}`} className='shrink-0 h-60 rounded-xl border border-black/10 dark:border-white/10 object-cover' />
                    ))}
                </div>
            )}

            {app.description && (
                <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10'>
                    <h2 className='text-sm font-semibold mb-2'>About</h2>
                    <p className='text-sm text-black/75 dark:text-white/70 whitespace-pre-line'>{app.description}</p>
                </section>
            )}

            <Reproducibility app={app} />

            <ServedInTheClear app={app} />

            <LiveAttestation app={app} />

            {(app.website_url || app.support_email || app.privacy_url || app.tos_url) && (
                <section className='p-5 rounded-2xl border border-black/10 dark:border-white/10'>
                    <h2 className='text-sm font-semibold mb-2'>Links &amp; support</h2>
                    <div className='flex flex-wrap gap-x-6 gap-y-1.5 text-sm'>
                        {app.website_url && <a href={app.website_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>Website</a>}
                        {app.support_email && <a href={`mailto:${app.support_email}`} className='text-blue-600 dark:text-blue-400 hover:underline'>Support</a>}
                        {app.privacy_url && <a href={app.privacy_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>Privacy</a>}
                        {app.tos_url && <a href={app.tos_url} target='_blank' rel='noreferrer' className='text-blue-600 dark:text-blue-400 hover:underline'>Terms</a>}
                    </div>
                </section>
            )}
        </div>
    );
}

export default function AppDetailPage() {
    return (
        <Suspense fallback={<p className='text-sm text-black/40 dark:text-white/40'>Loading…</p>}>
            <AppDetail />
        </Suspense>
    );
}
