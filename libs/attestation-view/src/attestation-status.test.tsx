import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, type ReactElement } from 'react';
import { createHash, webcrypto, X509Certificate } from 'node:crypto';
import { createRoot, type Root } from 'react-dom/client';
import { AttestationResultView } from './components/attestation-result-view';
import { AttestationStatusBadge, attestationStatusOf } from './components/badge';
import { computeAppSummary, computeAttestationSummary } from './components/composite-attestation-view';
import type { AttestationExpectations, AttestationResult, QuoteVerifyResult } from './types';
import * as privasysAnchors from './internal/anchors';
import { checkQuoteBinding, useAttestation, type AttestationActions, type AttestationState } from './use-attestation';
import { DEVELOPMENT, IMPOSTOR, PRODUCTION, certificate, keySha256, newKey, type Authority } from '../test/certificates';

Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle });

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

const sha = (kind: string, ...parts: Uint8Array[]) => createHash(kind).update(Buffer.concat(parts)).digest();
const MACHINE = newKey();
const APP = newKey();
const KEY = Buffer.from(keySha256(MACHINE), 'hex');
const ARC = '1.3.6.1.4.1.65230.';
const OS = { [ARC + '1.1']: '11'.repeat(32), [ARC + '2.1']: '21'.repeat(32) };
const IDENTITY = { [ARC + '4.1']: 'a1'.repeat(16), [ARC + '4.2']: 'c0'.repeat(32), [ARC + '5.4.5']: 'd0'.repeat(32) };
const listOf = (values: Record<string, string>) => Object.entries(values).map(([oid, value_hex]) => ({ oid, label: oid, value_hex }));
const HCTX = Buffer.alloc(32, 7);
const SENT = 'ab'.repeat(32);

/** A report as the service sends it, bound to the challenge and honest unless
 *  `change` says otherwise. `tag` tells one quote from another. The machine's
 *  certificate names the app itself; with `app` the app has its own quote
 *  (tagged 'app'), certificate and list, like every app on the platform. */
type Shape = {
    challenge?: string; sgx?: boolean; gpu?: Buffer; quote?: Record<string, unknown>; over?: Record<string, unknown>;
    app?: boolean | { quote?: Record<string, unknown>; measured?: number; rtmr3?: number; hctx?: number; by?: Authority; values?: Record<string, string>; listed?: Record<string, string> };
};
const report = (tag?: string, mock = false, { challenge = SENT, sgx = false, gpu, quote = {}, over = {}, app }: Shape = {}) => {
    const time = '2027-01-01T10:00Z';
    const context = challenge.length === 64 ? Buffer.from(challenge, 'hex') : Buffer.alloc(32, 9);
    const quoteOf = (key: Buffer, label: string, hctx = HCTX, measured = 0, rtmr3 = 0) => {
        const bound = challenge ? [context, hctx] : [Buffer.from(time)];
        const data = sha('sha512', key, ...bound, ...(gpu ? [sha('sha256', gpu)] : []));
        const raw = Buffer.alloc(700);
        raw.writeUInt16LE(sgx ? 3 : 4, 0);
        raw.writeUInt32LE(sgx ? 0 : 0x81, 4);
        raw[sgx ? 112 : 184] = measured;
        if (!sgx) raw[520] = rtmr3;
        data.copy(raw, sgx ? 368 : 568);
        raw.write(label, 650);
        return {
            type: sgx ? 'SGX Quote' : 'TDX Quote',
            raw_base64: label && raw.toString('base64'),
            is_mock: mock,
            report_data: data.toString('hex'),
            attestation: challenge ? 'challenge' : 'deterministic',
            quote_time: time,
            ...(challenge ? { context: context.toString('hex'), hctx: hctx.toString('base64') } : {}),
            ...(gpu ? { gpu_evidence_base64: gpu.toString('base64') } : {})
        };
    };
    const main = app ? OS : { ...OS, ...IDENTITY };
    const own = typeof app === 'object' ? app : {};
    const values = own.values ?? IDENTITY;
    return {
        challenge_mode: Boolean(challenge),
        challenge: challenge || undefined,
        tls: { version: 'TLS 1.3', cipher_suite: 'x' },
        certificate: { public_key_sha256: KEY.toString('hex') },
        pem: certificate(PRODUCTION, MACHINE, main),
        extensions: listOf(main),
        quote: tag === undefined ? undefined : { ...quoteOf(KEY, tag), ...quote },
        ...(app ? {
            app_pem: certificate(own.by ?? PRODUCTION, APP, { ...values, [ARC + '1.3']: '13' }),
            app_extensions: listOf(own.listed ?? values),
            app_quote: {
                ...quoteOf(Buffer.from(keySha256(APP), 'hex'), 'app', Buffer.alloc(32, own.hctx ?? 8), own.measured, own.rtmr3),
                ...own.quote
            }
        } : {}),
        ...over
    } as unknown as AttestationResult;
};
const tagOf = (raw?: string) => Buffer.from(raw ?? '', 'base64').toString('latin1').slice(650).replace(/\0/g, '');
const yes: QuoteVerifyResult = { success: true, status: 'OK', mrtd: '00'.repeat(48) };
const no: QuoteVerifyResult = { success: false, status: 'ERROR' };

const idle: AttestationState = {
    result: null, quoteVerify: null, challenge: '', loading: false, verifying: false,
    error: null, quoteVerifyError: null, quoteCheckable: true,
    sentChallenge: SENT, quoteBinding: { status: 'match', ownContext: true, appValues: new Map(Object.entries(IDENTITY)) }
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
        ['a check got no answer', { error: 'Not checked: no answer', unanswered: true }, 'Not checked'],
        ['a check in the browser failed', { result: report('q'), quoteVerify: yes, quoteBinding: { status: 'error', reason: 'App not checked' } }, 'App not checked'],
        ['the service says the app\'s quote is not bound', { result: report('q', false, { app: { quote: { report_data_verified: false } } }), quoteVerify: yes }, 'Quote not bound'],
        ['the server refused the check', { result: report('q'), quoteVerifyError: 'sign in' }, 'Signature not checked'],
        ['no server is configured', { result: report('q'), quoteCheckable: false }, 'Signature not checked'],
        ['the quote does not match', { result: report('q'), quoteVerify: yes, quoteBinding: { status: 'mismatch', ownContext: true } }, 'Quote not bound'],
        ['the binding cannot be calculated', { result: report('q'), quoteVerify: yes, quoteBinding: { status: 'error' } }, 'Quote not bound'],
        ['the context is not the challenge sent', { result: report('q'), quoteVerify: yes, quoteBinding: { status: 'match', ownContext: false } }, 'Quote not bound'],
        ...['report_data_verified', 'challenge_verified', 'deterministic_verified'].map((field): [string, Partial<AttestationState>, string] =>
            [`the service says ${field} is false`, { result: report('q', false, { quote: { [field]: false } }), quoteVerify: yes }, 'Quote not bound']),
        ['the server says no', { result: report('q'), quoteVerify: no }, 'Quote failed'],
        ['the answer names no success', { result: report('q'), quoteVerify: {} as QuoteVerifyResult }, 'Quote failed']
    ];
    it.each(failed)('fails with a reason when %s', (_name, state, reason) => {
        expect(statusOf(state)).toEqual({ status: 'failed', reason });
    });

    const waiting: Array<[string, Partial<AttestationState>]> = [
        ['nothing has run yet', {}],
        ['the report arrived and its quote check has not started', { result: report('q') }],
        ['the binding is being calculated', { result: report('q'), quoteVerify: yes, quoteBinding: null }],
        ['the quote check runs', { result: report('q'), verifying: true }],
        ['a new check runs over a verified report', { result: report('q'), quoteVerify: yes, loading: true }]
    ];
    it.each(waiting)('is verifying while %s', (_name, state) => {
        expect(statusOf(state).status).toBe('verifying');
    });

    it('fails on a digest that does not match', () => {
        expect(statusOf({ result: report('q'), quoteVerify: yes }, { appId: 'aa' }))
            .toEqual({ status: 'failed', reason: 'Digest mismatch' });
        expect(statusOf({ result: report('q'), quoteVerify: yes }, { appId: IDENTITY[ARC + '4.1'] }).status).toBe('verified');
    });

    it('compares the values of the certificate, never the lists beside it', () => {
        const other = 'bb'.repeat(16);
        const result = report('q', false, { app: { listed: { [ARC + '4.1']: other } }, over: { extensions: listOf({ [ARC + '4.1']: other }) } });
        expect(statusOf({ result, quoteVerify: yes }, { appId: other }).reason).toBe('Digest mismatch');
    });
});

describe('a page that names an app', () => {
    const genuine = { ...idle, result: report('q'), quoteVerify: yes };
    const badge = (expected: AttestationExpectations) => attestationStatusOf(computeAppSummary(genuine, expected), true);

    it('is not verified when nothing about the app is known', () => {
        for (const expected of [{}, { appId: '', workloadImageDigest: '' }, { toolsDigest: undefined }]) {
            expect(badge(expected)).toEqual({ status: 'failed', reason: 'App not known' });
        }
        expect(badge({ appId: IDENTITY[ARC + '4.1'] }).status).toBe('verified');
        expect(badge({ workloadImageDigest: IDENTITY[ARC + '4.2'] }).status).toBe('verified');
        expect(badge({ modelDigest: IDENTITY[ARC + '5.4.5'] }).status).toBe('verified');
        expect(badge({ modelDigest: '00'.repeat(32) }).reason).toBe('Digest mismatch');
    });

    it('does not hide another reason', () => {
        expect(attestationStatusOf(computeAppSummary({ ...genuine, quoteVerify: no }, {}), true).reason).toBe('Quote failed');
        expect(computeAppSummary({ ...genuine, verifying: true }, {}).ready).toBe(false);
    });
});

describe('the binding', () => {
    const of = async (shape: Shape, sent: string) => {
        const { status, ownContext } = await checkQuoteBinding(report('q', false, shape), sent);
        return status === 'match' && !ownContext ? 'not own context' : status;
    };
    const gpu = Buffer.from('gpu evidence');

    const cases: Array<[string, string, Shape, string?]> = [
        ['a TDX report over the challenge sent', 'match', {}],
        ['an SGX report, on which the service gives no verdict', 'match', { sgx: true }],
        ['a report without a challenge, by its quote time', 'match', { challenge: '' }],
        ['a report with GPU evidence', 'match', { gpu }],
        ['GPU evidence the quote does not cover', 'mismatch', { quote: { gpu_evidence_base64: gpu.toString('base64') } }],
        ['GPU evidence left out', 'mismatch', { gpu, quote: { gpu_evidence_base64: undefined } }],
        ['another key', 'mismatch', { over: { certificate: { public_key_sha256: '00'.repeat(32) } } }],
        ['another exporter value', 'mismatch', { quote: { hctx: Buffer.alloc(32, 8).toString('base64') } }],
        ['a report for another challenge that names it', 'error', { challenge: 'cd'.repeat(32) }, SENT],
        ['a report for another challenge that names the one sent', 'mismatch', { challenge: 'cd'.repeat(32), over: { challenge: SENT } }, SENT],
        ['a report that names no challenge', 'error', { over: { challenge: undefined } }],
        ['a report without a challenge when one was sent', 'error', { challenge: '' }, SENT],
        ['a challenge report when none was sent', 'error', {}, ''],
        ['a missing exporter value', 'error', { quote: { hctx: undefined } }],
        ['a missing key', 'error', { over: { certificate: {} } }],
        ['report data that is not the quote\'s own', 'error', { quote: { report_data: '00'.repeat(64) } }],
        ['a quote that cannot be read', 'error', { quote: { raw_base64: 'AAAA' } }],
        ['a challenge that is not 32 bytes', 'not own context', { challenge: 'ab'.repeat(16) }]
    ];
    it.each(cases.map(([name, want, shape, sent]) => [name, want, shape, sent ?? shape.challenge ?? SENT] as const))('%s: %s', async (_name, want, shape, sent) => {
        expect(await of(shape, sent)).toBe(want);
    });
});

describe('the certificates and the app\'s own quote', () => {
    const reasonOf = async (shape: Shape, acceptTest = false) => {
        const checked = await checkQuoteBinding(report('q', false, shape), shape.challenge ?? SENT, acceptTest);
        return checked.status === 'match' ? 'match' : checked.reason;
    };
    const identity = (change: Record<string, string>) => ({ ...IDENTITY, ...change });
    const without = (oid: string) => Object.fromEntries(Object.entries(IDENTITY).filter(([own]) => own !== ARC + oid));
    const main = { ...OS, ...IDENTITY };
    const pem = (by: Authority, key = MACHINE, options = {}) => ({ over: { pem: certificate(by, key, main, options) } });

    const cases: Array<[string, string, Shape]> = [
        ['an app with its own quote and certificate', 'match', { app: true }],
        ['the same on SGX', 'match', { app: true, sgx: true }],
        ['the same with GPU evidence', 'match', { app: true, gpu: Buffer.from('gpu') }],
        ['the same without a challenge', 'match', { app: true, challenge: '' }],
        ['an app that started in between, on the same machine', 'match', { app: { rtmr3: 1 } }],
        ['no quote of the app', 'App not checked', { app: { quote: { raw_base64: undefined } } }],
        ['no certificate of the app', 'App not checked', { app: true, over: { app_pem: undefined } }],
        ['only a list of the app', 'App not checked', { app: true, over: { app_pem: undefined, app_quote: undefined } }],
        ['no app at all', 'App not checked', { app: true, over: { app_pem: undefined, app_quote: undefined, app_extensions: undefined } }],
        ['an app certificate without the app id', 'App not checked', { app: { values: without('4.1') } }],
        ['an app certificate without the code hash', 'App not checked', { app: { values: without('4.2') } }],
        ['the machine\'s quote in place of the app\'s', 'Quote not bound', { app: true, over: { app_quote: report('q').quote } }],
        ['the exporter value of the other connection', 'Quote not bound', { app: { quote: { hctx: HCTX.toString('base64') } } }],
        ['a mock quote of the app', 'Mock quote', { app: { quote: { is_mock: true } } }],
        ['the app on another kind of machine', 'Another machine', { app: { measured: 1 } }],
        ['another app id in the list', 'Certificate differs', { app: { listed: identity({ [ARC + '4.1']: 'b1'.repeat(16) }) } }],
        ['another code hash in the list', 'Certificate differs', { app: { listed: identity({ [ARC + '4.2']: 'b1'.repeat(32) }) } }],
        ['a value added to the list', 'Certificate differs', { app: { listed: identity({ [ARC + '5.4.7']: '00' }) } }],
        ['a value left out of the list', 'Certificate differs', { app: { listed: without('4.1') } }],
        ['another value in the machine\'s list', 'Certificate differs', { over: { extensions: listOf({ ...main, [ARC + '1.1']: '00' }) } }],
        ['another key in the certificate than the one named', 'Certificate differs', pem(PRODUCTION, APP)],
        ['a certificate by somebody else with the same name', 'Certificate not valid', pem(IMPOSTOR)],
        ['an app certificate by somebody else around the same key', 'Certificate not valid', { app: { by: IMPOSTOR } }],
        ['a certificate that ended', 'Certificate not valid', pem(PRODUCTION, MACHINE, { to: -600_000 })],
        ['a certificate that has not begun', 'Certificate not valid', pem(PRODUCTION, MACHINE, { from: 600_000 })],
        ['a certificate with an unknown critical value', 'Certificate not valid', pem(PRODUCTION, MACHINE, { critical: true })],
        ['a certificate with a value twice', 'Certificate not valid', pem(PRODUCTION, MACHINE, { twice: true })],
        ['two certificates', 'Certificate not valid', { over: { pem: certificate(PRODUCTION, MACHINE, main).repeat(2) } }],
        ['a text that is no certificate', 'Certificate not valid', { over: { pem: 'x' } }],
        ['no certificate', 'No certificate', { over: { certificate: undefined } }],
        ['a machine of the test platform', 'Test platform', pem(DEVELOPMENT)],
        ['an app of the test platform', 'Test platform', { app: { by: DEVELOPMENT } }]
    ];
    it.each(cases)('%s: %s', async (_name, want, shape) => {
        expect(await reasonOf(shape)).toBe(want);
    });

    it('trusts the Privasys authorities, by key', () => {
        const fingerprint = (pem: string) => createHash('sha256').update(new X509Certificate(pem).raw).digest('hex');
        expect(privasysAnchors.PRODUCTION_ANCHORS.map(fingerprint)).toEqual(['d716dee7cf4b779c2cc8d4ee3496f40edb4ace1bc114dc304f6152333fb372a4']);
        expect(privasysAnchors.DEVELOPMENT_ANCHORS.map(fingerprint)).toEqual(['cd86514f1aeade29d1121f44bcf21650c6a9a9d1e203606f69865b1e2149009b']);
    });

    it('refuses a certificate whose content was changed after it was signed', async () => {
        const honest = certificate(PRODUCTION, MACHINE, main);
        const bytes = Buffer.from(honest.replace(/-----[A-Z ]+-----/g, ''), 'base64');
        const at = bytes.indexOf(Buffer.from(IDENTITY[ARC + '4.1'], 'hex'));
        bytes[at] ^= 1;
        const changed = '-----BEGIN CERTIFICATE-----\n' + bytes.toString('base64') + '\n-----END CERTIFICATE-----';
        const listed = listOf({ ...main, [ARC + '4.1']: 'a0' + 'a1'.repeat(15) });
        expect(await reasonOf({ over: { pem: changed, extensions: listed } })).toBe('Certificate not valid');
    });

    it('refuses a report with one certificate of each platform', async () => {
        for (const shape of [{ app: { by: DEVELOPMENT } }, { app: true, over: { pem: certificate(DEVELOPMENT, MACHINE, OS) } }]) {
            const checked = await checkQuoteBinding(report('q', false, shape), SENT, true);
            expect(checked).toMatchObject({ status: 'error', reason: 'Certificate not valid', problem: expect.stringContaining('the other one is from production') });
        }
    });

    it('names the platform, and the badge and the report show the test one', async () => {
        const test = { app: { by: DEVELOPMENT }, over: { pem: certificate(DEVELOPMENT, MACHINE, OS) } };
        const show = async (shape: Shape) => {
            const result = report('q', false, shape);
            const quoteBinding = await checkQuoteBinding(result, SENT, true);
            const status = attestationStatusOf(computeAttestationSummary({ ...idle, result, quoteVerify: yes, quoteBinding }, undefined), true);
            const box = render(<AttestationResultView result={result} sentChallenge={SENT} acceptDevelopmentFleet />);
            await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
            return [quoteBinding.platform, status.status, render(<AttestationStatusBadge {...status} />).textContent, box.textContent!.includes('belongs to the Privasys test platform')];
        };
        expect(await show(test)).toEqual(['development', 'verified', '✓ VerifiedTest platform', true]);
        expect(await show({ app: true })).toEqual(['production', 'verified', '✓ Verified', false]);
    });

    it('accepts the test platform, and still production, only when asked to', async () => {
        expect(await reasonOf(pem(DEVELOPMENT), true)).toBe('match');
        expect(await reasonOf({}, true)).toBe('match');
        expect(await reasonOf(pem(IMPOSTOR), true)).toBe('Certificate not valid');
    });

    it('hands out the values of the app\'s certificate, and only on a match', async () => {
        expect((await checkQuoteBinding(report('q', false, { app: true }), SENT)).appValues?.get(ARC + '4.1')).toBe(IDENTITY[ARC + '4.1']);
        expect((await checkQuoteBinding(report('q', false, { app: { measured: 1 } }), SENT)).appValues).toBeUndefined();
    });

    it.each(['mr_td', 'rtmr1', 'report_data'])('refuses a report that names another %s than its quote', async (field) => {
        expect((await checkQuoteBinding(report('q', false, { quote: { [field]: 'ff' } }), SENT)).status).toBe('error');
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
                // Time for the digests of the binding, which run outside React.
                await new Promise((done) => setTimeout(done, 20));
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

/** Answers attest request n with an honest report for the challenge it sent. */
const attest = async (n: number, tag: string, mock = false, shape: Shape = {}) => {
    const request = await call(n);
    const challenge = new URL(request.url).searchParams.get('challenge') ?? '';
    await request.answer(200, report(tag, mock, { challenge, ...shape }));
};

describe('the badge over real requests', () => {
    it('is verified only once the quote check answered', async () => {
        const { now, seen } = start();
        await attest(0, 'a');
        const check = await call(1);
        expect(now().badge.status).toBe('verifying');
        expect(seen).not.toContain('verified');
        await check.answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it('says that the app is not running', async () => {
        const { now } = start();
        await (await call(0)).answer(409);
        expect(now().state.error).toBe('Attest request failed: 409. The app is not running, so there is nothing to check.');
        expect(now().badge).toEqual({ status: 'failed', reason: 'Attestation error' });
    });

    it('fails after a failed re-check, with the earlier report still there', async () => {
        const { now } = start();
        await attest(0, 'a');
        await (await call(1)).answer(200, yes);
        act(() => void now().actions.inspect());
        expect(now().badge.status).toBe('verifying');
        await (await call(2)).answer(502);
        expect(now().state.result).not.toBeNull();
        expect(now().badge).toEqual({ status: 'failed', reason: 'Attestation error' });
    });

    it('never puts a late answer on another report', async () => {
        const { now } = start();
        await attest(0, 'a');
        const late = await call(1);
        act(() => void now().actions.inspect());
        await attest(2, 'b');
        const own = await call(3);
        expect(tagOf(JSON.parse(own.body).quote)).toBe('b');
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
        await attest(1, 'b');
        await old.answer(200, report('a'));
        expect(tagOf(now().state.result?.quote?.raw_base64)).toBe('b');
    });

    it('says to a visitor without a sign-in that the signature was not checked', async () => {
        const { now } = start();
        await attest(0, 'a');
        const check = await call(1);
        expect(check.headers.Authorization).toBeUndefined();
        await check.answer(401);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Signature not checked' });
        expect(now().state.quoteVerifyError).toMatch(/^Signature not checked: .*signed-in/);
    });

    it('asks once per report when the page passes new token functions on every render', async () => {
        const { now, again } = start('https://as/verify', () => async () => 'token');
        await attest(0, 'a');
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
        await attest(0, 'a');
        await (await call(1)).answer(401);
        source = async () => 'token';
        again();
        const check = await call(2);
        expect(check.headers.Authorization).toBe('Bearer token');
        await check.answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it('fails when the report answers another challenge than the one sent', async () => {
        const { now } = start();
        await attest(0, 'a', false, { challenge: SENT });
        await (await call(1)).answer(200, yes);
        expect(now().state.sentChallenge).not.toBe(SENT);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Quote not bound' });
    });

    it('never counts the binding of one report for another', async () => {
        const { now } = start();
        await attest(0, 'a');
        await (await call(1)).answer(200, yes);
        expect(now().badge.status).toBe('verified');
        act(() => void now().actions.newChallenge());
        const shownBefore = now().state.quoteBinding;
        expect(shownBefore?.status).toBe('match');
        await attest(2, 'b', false, { challenge: SENT });
        await (await call(3)).answer(200, yes);
        expect(now().badge.reason).toBe('Quote not bound');
    });

    it('never asks about a mock quote and never says verified', async () => {
        const { now, seen } = start();
        await attest(0, 'a', true);
        expect(calls).toHaveLength(1);
        expect(now().badge.reason).toBe('Mock quote');
        expect(seen).not.toContain('verified');
    });

    it('does not wait for an answer when no server is configured', async () => {
        const { now } = start('');
        await attest(0, 'a');
        expect(now().badge.reason).toBe('Signature not checked');
    });
});

describe('the app\'s own quote over real requests', () => {
    it('is verified only when the server accepted both quotes', async () => {
        const { now } = start();
        await attest(0, 'a', false, { app: true });
        const [machine, app] = [await call(1), await call(2)];
        expect([machine, app].map((c) => tagOf(JSON.parse(c.body).quote))).toEqual(['a', 'app']);
        await machine.answer(200, yes);
        expect(now().badge.status).toBe('verifying');
        await app.answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it.each([['the machine\'s', 1], ['the app\'s', 2]])('fails when the server refuses %s quote', async (_name, refused) => {
        const { now } = start();
        await attest(0, 'a', false, { app: true });
        for (const n of [1, 2]) await (await call(n)).answer(200, n === refused ? no : yes);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Quote failed' });
    });
});

describe('the server\'s answer', () => {
    const answers: Array<[string, unknown]> = [
        ['names another measurement', { ...yes, mrtd: '11'.repeat(48) }],
        ['names no measurement', { success: true, status: 'OK' }],
        ['names the one of the other kind of machine', { success: true, status: 'OK', mrenclave: '00'.repeat(48) }],
        ['has no status', { ...yes, status: undefined }],
        ['has another status', { ...yes, status: 'PARTIAL' }],
        ['is empty', null]
    ];
    it.each(answers)('does not count when it %s', async (_name, answer) => {
        const { now } = start();
        await attest(0, 'a');
        await (await call(1)).answer(200, answer);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Quote failed' });
    });

    it('counts for an SGX quote by its own measurement', async () => {
        const { now } = start();
        await attest(0, 'a', false, { sgx: true });
        await (await call(1)).answer(200, { success: true, status: 'OK', mrenclave: '00'.repeat(32) });
        expect(now().badge.status).toBe('verified');
    });
});

describe('without an answer', () => {
    const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });

    it('says after 20 seconds that the report was not checked, and a refresh works', async () => {
        const { now } = start();
        await wait(19_000);
        expect(now().badge.status).toBe('verifying');
        await wait(1_000);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Not checked' });
        expect(now().state.error).toContain('no answer from the attestation service');
        const late = calls[0];
        jest.useRealTimers();
        await late.answer(200, report('late'));
        expect(now().state.result).toBeNull();
        act(() => void now().actions.inspect());
        await attest(1, 'b');
        await (await call(2)).answer(200, yes);
        expect(now().badge.status).toBe('verified');
    });

    it('says after 20 seconds that the signature was not checked, and a late answer does not count', async () => {
        const { now } = start();
        const first = await call(0);
        const challenge = new URL(first.url).searchParams.get('challenge')!;
        const answered = first.answer(200, report('a', false, { challenge }));
        await wait(20);
        await answered;
        expect(calls).toHaveLength(2);
        await wait(20_000);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Signature not checked' });
        expect(now().state.quoteVerifyError).toContain('no answer from the attestation server');
        jest.useRealTimers();
        await calls[1].answer(200, yes);
        expect(now().badge.status).toBe('failed');
    });

    it('does not wait longer for a token', async () => {
        const { now } = start('https://as/verify', () => () => new Promise<string>(() => {}));
        const first = await call(0);
        const challenge = new URL(first.url).searchParams.get('challenge')!;
        const answered = first.answer(200, report('a', false, { challenge }));
        await wait(20);
        await answered;
        await wait(20_000);
        expect(calls).toHaveLength(1);
        expect(now().badge).toEqual({ status: 'failed', reason: 'Signature not checked' });
        expect(now().state.quoteVerifyError).toContain('no answer from the sign-in');
    });
});

describe('the full report', () => {
    const text = (props: Partial<Parameters<typeof AttestationResultView>[0]>) =>
        render(<AttestationResultView result={report('q')} sentChallenge={SENT} {...props} />).textContent ?? '';

    it('says when the signature was not checked', () => {
        expect(text({})).toContain('Signature not checked');
        expect(text({ quoteVerifying: true })).not.toContain('Signature not checked');
        const verified = text({ quoteVerify: yes });
        expect(verified).toContain('✓ Verified');
        expect(verified).not.toContain('Signature not checked');
    });

    const settled = async (sent: string, shape: Shape) => {
        const box = render(<AttestationResultView result={report('q', false, shape)} sentChallenge={sent} />);
        await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
        return box;
    };

    it('shows the challenge this browser sent, and another one as the service\'s', async () => {
        const other = 'cd'.repeat(32);
        const same = (await settled(SENT, {})).textContent;
        expect(same).toContain(`Challenge sent:${SENT}`);
        expect(same).not.toContain('Challenge named by the service');
        const wrong = (await settled(SENT, { challenge: other })).textContent;
        expect(wrong).toContain(`Challenge sent:${SENT}`);
        expect(wrong).toContain(`Challenge named by the service:${other}`);
    });

    it('is amber and says who chose the context when the challenge is not 32 bytes', async () => {
        const banner = (box: HTMLElement) => box.querySelector('section')!;
        const own = banner(await settled(SENT, {}));
        expect(own.className).toContain('emerald');
        expect(own.textContent).toContain('connection binding verified');
        const short = 'ab'.repeat(16);
        const box = banner(await settled(short, { challenge: short }));
        expect(box.className).toContain('amber');
        expect(box.className).not.toContain('emerald');
        expect(box.textContent).toContain('The service chose the context');
        expect(box.textContent).not.toMatch(/binding verified|you chose|using your challenge/);
    });

    it('shows what there is, and the reason, when the certificate is missing', async () => {
        const shown = (await settled(SENT, { over: { certificate: undefined, tls: undefined } })).textContent;
        expect(shown).toContain('This report is not verified. The report has no certificate');
        expect(shown).toContain('TDX Quote');
    });

    it('marks nothing as matching once a check in the browser failed', async () => {
        const show = async (shape: Shape) => {
            const box = render(<AttestationResultView
                result={report('q', false, shape)} sentChallenge={SENT} expectations={{ appId: IDENTITY[ARC + '4.1'] }}
                extra={<p>event log verified</p>}
            />);
            expect(box.textContent).not.toMatch(/matches expected|Measurements match|event log verified|genuine NVIDIA|matched \(RIM\)/);
            await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
            return box.textContent;
        };
        const os_release = { url: 'https://x', tag: 'v1', status: 'verified' };
        const gpu_attestation = { verified: true, measurements_verified: true };
        const quote = { mr_td: '00'.repeat(48), rtmr1: '00'.repeat(48) };
        const good = await show({ app: true, quote, over: { os_release, gpu_attestation } });
        expect(good).toContain('matches expected app identity');
        expect(good).toContain('Measurements match');
        expect(good).toContain('Workload TDX Quote');
        expect(good).toContain('event log verified');
        expect(good).toContain('genuine NVIDIA');
        expect(good).not.toContain('not verified');
        const bad = await show({ app: { measured: 1 }, quote, over: { os_release, gpu_attestation } });
        expect(bad).toContain('This report is not verified. The app\'s own quote comes from a machine with other measurements');
        expect(bad).not.toMatch(/matches expected|Measurements match|binding verified|event log verified|genuine NVIDIA|matched \(RIM\)/);
        const other = await show({ app: true, quote: { ...quote, report_data: '00'.repeat(64) }, over: { os_release, gpu_attestation } });
        expect(other).toContain('This report is not verified.');
        expect(other).not.toMatch(/matches expected|Measurements match|binding verified|event log verified|genuine NVIDIA|matched \(RIM\)/);
    });

    it('has no green badge on a refused report, whatever the servers say', async () => {
        const gpu_attestation = { verified: true, measurements_verified: true };
        const os_release = { url: 'https://x', tag: 'v1', status: 'verified' };
        const show = async (shape: Shape, quoteVerify: QuoteVerifyResult) => {
            const box = render(<AttestationResultView
                result={report('q', false, { ...shape, over: { gpu_attestation, os_release } })} sentChallenge={SENT}
                quoteVerify={quoteVerify} expectations={{ appId: IDENTITY[ARC + '4.1'] }}
            />);
            await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
            const badges = [...box.querySelectorAll('span.rounded-full')];
            return {
                green: badges.filter((b) => b.className.includes('emerald')).map((b) => b.textContent),
                red: badges.filter((b) => b.className.includes('bg-red')).map((b) => b.textContent),
                neutral: badges.filter((b) => b.className.includes('bg-black/5')).map((b) => b.textContent)
            };
        };
        const upToDate = { ...yes, tcbStatus: 'UpToDate' };
        const good = await show({ app: true }, upToDate);
        expect(good.green).toEqual(expect.arrayContaining(['TCB: UpToDate', expect.stringContaining('✓ Verified')]));
        for (const broken of [{ app: { measured: 1 } }, { app: true, quote: { report_data: '00'.repeat(64) } }]) {
            const bad = await show(broken, upToDate);
            expect(bad.green).toEqual([]);
            expect(bad.red.length).toBeGreaterThan(0);
            // The machine's quote and the app's own one.
            expect(bad.neutral.filter((b) => b === 'Signature valid')).toHaveLength(2);
            expect(bad.neutral.filter((b) => b === 'TCB: UpToDate')).toHaveLength(2);
            const revoked = await show(broken, { ...no, tcbStatus: 'Revoked' });
            expect(revoked.green).toEqual([]);
            expect(revoked.red).toEqual(expect.arrayContaining(['TCB: Revoked', '✗ Verification failed']));
            expect(revoked.neutral).not.toContain('Signature valid');
        }
    });

    it('says when the last check failed and the report is an earlier one', () => {
        expect(text({ error: 'down' })).toContain('The report below is from an earlier check');
        expect(text({})).not.toContain('earlier check');
    });
});
