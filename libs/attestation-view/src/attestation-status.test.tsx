import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AttestationResultView } from './components/attestation-result-view';
import { attestationStatusOf } from './components/badge';
import { computeAttestationSummary } from './components/composite-attestation-view';
import type { AttestationResult, QuoteVerifyResult } from './types';
import { useAttestation, type AttestationActions, type AttestationState } from './use-attestation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let roots: Root[] = [];
const byBox = new Map<HTMLElement, Root>();
const rootOf = (box: HTMLElement) => byBox.get(box)!;
const render = (element: ReactElement): HTMLElement => {
    const box = document.createElement('div');
    const root = createRoot(box);
    roots.push(root);
    byBox.set(box, root);
    act(() => root.render(element));
    return box;
};

const report = (raw?: string, mock = false) => ({
    challenge_mode: false,
    tls: { version: 'TLS 1.3', cipher_suite: 'x' },
    certificate: {},
    extensions: [],
    quote: raw === undefined ? undefined : { type: 'TDX Quote', raw_base64: raw, is_mock: mock }
} as unknown as AttestationResult);
const yes: QuoteVerifyResult = { success: true, status: 'OK' };
const no: QuoteVerifyResult = { success: false, status: 'ERROR' };

const idle: AttestationState = {
    result: null, quoteVerify: null, challenge: '', loading: false, verifying: false,
    error: null, quoteVerifyError: null, quoteCheckable: true
};
const statusOf = (s: Partial<AttestationState>, expectations?: { appId: string }) =>
    attestationStatusOf(computeAttestationSummary({ ...idle, ...s }, expectations), true);

describe('the badge', () => {
    it('says verified when the server answered success for the report', () => {
        expect(statusOf({ result: report('q'), quoteVerify: yes }).status).toBe('verified');
    });

    const failed: Array<[string, Partial<AttestationState>, string]> = [
        ['the report has no quote', { result: report() }, 'No quote'],
        ['the quote is empty', { result: report('') }, 'No quote'],
        ['the quote is a mock', { result: report('q', true) }, 'Mock quote'],
        ['a mock comes with a success', { result: report('q', true), quoteVerify: yes }, 'Mock quote'],
        ['a new check failed over an earlier report', { result: report('q'), error: 'down' }, 'Attestation error'],
        ['the first check failed', { error: 'down' }, 'Attestation error'],
        ['the server refused the check', { result: report('q'), quoteVerifyError: 'sign in' }, 'Signature not checked'],
        ['no server is configured', { result: report('q'), quoteCheckable: false }, 'Signature not checked'],
        ['the server says no', { result: report('q'), quoteVerify: no }, 'Quote failed'],
        ['the answer names no success', { result: report('q'), quoteVerify: {} as QuoteVerifyResult }, 'Quote failed']
    ];
    it.each(failed)('fails with a reason when %s', (_name, state, reason) => {
        expect(statusOf(state)).toEqual({ status: 'failed', reason });
    });

    const waiting: Array<[string, Partial<AttestationState>]> = [
        ['nothing has run yet', {}],
        ['the report arrived and its quote check has not started', { result: report('q') }],
        ['the quote check runs', { result: report('q'), verifying: true }],
        ['a new check runs over a verified report', { result: report('q'), quoteVerify: yes, loading: true }]
    ];
    it.each(waiting)('is verifying while %s', (_name, state) => {
        expect(statusOf(state).status).toBe('verifying');
    });

    it('fails on a digest that does not match', () => {
        expect(statusOf({ result: report('q'), quoteVerify: yes }, { appId: 'aa' }))
            .toEqual({ status: 'failed', reason: 'Digest mismatch' });
    });
});

// A server whose answers the test gives one by one.
type Call = { url: string; body: string; headers: Record<string, string>; answer: (_status: number, _json?: unknown) => Promise<void> };
let calls: Call[];
const realFetch = globalThis.fetch;
beforeEach(() => {
    calls = [];
    globalThis.fetch = ((url: string, init?: { body?: string; headers?: Record<string, string> }) => new Promise((resolve) => {
        calls.push({
            url, body: init?.body ?? '', headers: init?.headers ?? {},
            answer: (status, json) => act(async () => {
                resolve({ ok: status === 200, status, statusText: '', json: async () => json } as Response);
            })
        });
    })) as typeof fetch;
});
afterEach(() => {
    act(() => roots.forEach((root) => root.unmount()));
    roots = [];
    globalThis.fetch = realFetch;
});

type Shown = { state: AttestationState; actions: AttestationActions; badge: ReturnType<typeof attestationStatusOf> };
const start = (verifyQuoteUrl = 'https://as/verify', token?: () => (() => Promise<string>) | undefined) => {
    const seen: string[] = [];
    let shown: Shown | undefined;
    const Probe = () => {
        const [state, actions] = useAttestation({
            attestUrl: 'https://app/attest', verifyQuoteUrl, verifyQuoteToken: token?.(), autoInspect: true, autoVerifyQuote: true
        });
        const badge = attestationStatusOf(computeAttestationSummary(state, undefined), true);
        seen.push(badge.status);
        shown = { state, actions, badge };
        return null;
    };
    const box = render(<Probe />);
    return { now: () => shown!, seen, again: () => { act(() => rootOf(box).render(<Probe />)); } };
};
const call = async (n: number) => {
    await act(async () => { await Promise.resolve(); });
    expect(calls.length).toBeGreaterThan(n);
    return calls[n];
};

describe('the badge over real requests', () => {
    it('is verified only once the quote check answered', async () => {
        const { now, seen } = start();
        await (await call(0)).answer(200, report('a'));
        const check = await call(1);
        expect(now().badge.status).toBe('verifying');
        expect(seen).not.toContain('verified');
        await check.answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it('fails after a failed re-check, with the earlier report still there', async () => {
        const { now } = start();
        await (await call(0)).answer(200, report('a'));
        await (await call(1)).answer(200, yes);
        act(() => void now().actions.inspect());
        expect(now().badge.status).toBe('verifying');
        await (await call(2)).answer(502);
        expect(now().state.result).not.toBeNull();
        expect(now().badge).toEqual({ status: 'failed', reason: 'Attestation error' });
    });

    it('never puts a late answer on another report', async () => {
        const { now } = start();
        await (await call(0)).answer(200, report('a'));
        const late = await call(1);
        act(() => void now().actions.inspect());
        await (await call(2)).answer(200, report('b'));
        const own = await call(3);
        expect(JSON.parse(own.body).quote).toBe('b');
        await late.answer(200, yes);
        expect(now().state.quoteVerify).toBeNull();
        expect(now().state.verifying).toBe(true);
        expect(now().badge.status).toBe('verifying');
        await own.answer(200, no);
        expect(now().badge.reason).toBe('Quote failed');
    });

    it('keeps the newest report when an older request answers last', async () => {
        const { now } = start();
        const old = await call(0);
        act(() => void now().actions.inspect());
        await (await call(1)).answer(200, report('b'));
        await old.answer(200, report('a'));
        expect(now().state.result?.quote?.raw_base64).toBe('b');
    });

    it('says to a visitor without a sign-in that the signature was not checked', async () => {
        const { now } = start();
        await (await call(0)).answer(200, report('a'));
        const check = await call(1);
        expect(check.headers.Authorization).toBeUndefined();
        await check.answer(401);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Signature not checked' });
        expect(now().state.quoteVerifyError).toMatch(/^Signature not checked: .*signed-in/);
    });

    it('asks once per report when the page passes new token functions on every render', async () => {
        const { now, again } = start('https://as/verify', () => async () => 'token');
        await (await call(0)).answer(200, report('a'));
        const check = await call(1);
        expect(check.headers.Authorization).toBe('Bearer token');
        again();
        await check.answer(200, yes);
        again();
        expect(calls).toHaveLength(2);
        expect(now().badge.status).toBe('verified');
    });

    it('asks again when a token source arrives', async () => {
        let source: (() => Promise<string>) | undefined;
        const { now, again } = start('https://as/verify', () => source);
        await (await call(0)).answer(200, report('a'));
        await (await call(1)).answer(401);
        source = async () => 'token';
        again();
        const check = await call(2);
        expect(check.headers.Authorization).toBe('Bearer token');
        await check.answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it('never asks about a mock quote and never says verified', async () => {
        const { now, seen } = start();
        await (await call(0)).answer(200, report('a', true));
        expect(calls).toHaveLength(1);
        expect(now().badge.reason).toBe('Mock quote');
        expect(seen).not.toContain('verified');
    });

    it('does not wait for an answer when no server is configured', async () => {
        const { now } = start('');
        await (await call(0)).answer(200, report('a'));
        expect(now().badge.reason).toBe('Signature not checked');
    });
});

describe('the full report', () => {
    const text = (props: Partial<Parameters<typeof AttestationResultView>[0]>) =>
        render(<AttestationResultView result={report('q')} {...props} />).textContent ?? '';

    it('says when the signature was not checked', () => {
        expect(text({})).toContain('Signature not checked');
        expect(text({ quoteVerifying: true })).not.toContain('Signature not checked');
        const verified = text({ quoteVerify: yes });
        expect(verified).toContain('✓ Verified');
        expect(verified).not.toContain('Signature not checked');
    });

    it('says when the last check failed and the report is an earlier one', () => {
        expect(text({ error: 'down' })).toContain('The report below is from an earlier check');
        expect(text({})).not.toContain('earlier check');
    });
});
