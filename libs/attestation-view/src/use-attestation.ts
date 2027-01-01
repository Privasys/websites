// React hook for fetching an attestation
// from a Privasys-platform endpoint and (optionally) verifying its TDX
// quote signature against an attestation server.
//
// Intentionally minimal: the host app provides the URLs and bearer token.
// This keeps the lib agnostic to the consumer's auth/session strategy
// (developer.privasys.org uses next-auth, chat.privasys.org uses the
// Privasys ID SDK directly).

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { issuerOf, readCertificate, type Certificate } from './internal/certificate';
import { PRIVASYS_OID, type AttestationExtension, type AttestationMode, type AttestationQuote, type AttestationResult, type QuoteVerifyResult } from './types';

/** The longest wait for a token, for a report and for the quote check, each. */
const ANSWER_LIMIT_MS = 20_000;

/** Generate a 32-byte hex challenge using the Web Crypto API. */
export function generateChallenge(): string {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface AttestationTarget {
    /** Full URL to the attestation endpoint (e.g. .../api/v1/apps/{id}/attest). */
    attestUrl: string;
    /** Optional URL to POST the raw quote to for signature verification. */
    verifyQuoteUrl?: string;
    /** Bearer token for the attest endpoint. Omit for public endpoints.
     *  Pass a function to mint the token lazily — useful when the token
     *  has a short lifetime and may need to be refreshed per call. */
    token?: string | (() => Promise<string>);
    /** Bearer token for the verify-quote endpoint. When omitted falls
     *  back to {@link token}. Used by the chat security view to mint a
     *  per-call `aud=attestation-server` JWT (challenge mode requires
     *  an audience-bound token). */
    verifyQuoteToken?: string | (() => Promise<string>);
    /** When true, automatically call inspect() once on mount (and again
     *  whenever attestUrl changes). The chat UI uses this to skip the
     *  pre-connect screen and go straight to the result view. */
    autoInspect?: boolean;
    /** When true, automatically call verifyQuoteSignature() once a result
     *  with a raw quote arrives. Mirrors the developer-portal pattern. */
    autoVerifyQuote?: boolean;
    /** Accept machines of the Privasys test platform as well. Off: production
     *  only, and a report from the test platform fails. */
    acceptDevelopmentFleet?: boolean;
}

export interface AttestationState {
    result: AttestationResult | null;
    /** The attestation server's answer for the report: a success only when it
     *  accepted every quote in it, the app's own included. */
    quoteVerify: QuoteVerifyResult | null;
    challenge: string;
    loading: boolean;
    verifying: boolean;
    error: string | null;
    /** The last report request got no answer in time. */
    unanswered?: boolean;
    quoteVerifyError: string | null;
    /** False when no attestation server is configured, so that no answer on
     *  the quote signature will ever come. */
    quoteCheckable?: boolean;
    /** The challenge this browser sent for the report shown, '' for none. */
    sentChallenge: string;
    /** What this browser found out about the report shown by itself. Null while
     *  that is not known yet. */
    quoteBinding: QuoteBinding | null;
}

export interface AttestationActions {
    /** Attest with the current challenge (or an explicit override). */
    inspect: (_overrideChallenge?: string) => Promise<void>;
    verifyQuoteSignature: () => Promise<void>;
    regenerateChallenge: () => void;
    /** Generate a fresh challenge AND attest with it in one step, so the
     *  editable challenge field and the "challenge sent" the enclave echoes
     *  never desync (which they would if you regenerated then inspected
     *  separately: inspect would still read the pre-update challenge). */
    newChallenge: () => Promise<void>;
    setChallenge: (next: string) => void;
    reset: () => void;
}

const CHALLENGE_RE = /^[0-9a-fA-F]{32,128}$/;

/** Resolve a token spec to a string, calling a thunk if provided.
 *  Returns undefined when no token is configured so callers can omit
 *  the Authorization header entirely. */
async function resolveToken(
    spec: string | (() => Promise<string>) | undefined
): Promise<string | undefined> {
    if (!spec) return undefined;
    if (typeof spec === 'string') return spec || undefined;
    const v = await spec();
    return v || undefined;
}

class NoAnswer extends Error {}

/** Runs `work` for at most the time limit. What it returns later is dropped. */
async function inTime<T>(who: string, work: (_signal: AbortSignal) => Promise<T>): Promise<T> {
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            reject(new NoAnswer(`Not checked: no answer from ${who} within ${ANSWER_LIMIT_MS / 1000} seconds.`));
            stop.abort();
        }, ANSWER_LIMIT_MS);
    });
    try {
        return await Promise.race([work(stop.signal), limit]);
    } finally {
        clearTimeout(timer);
    }
}

/** The quotes of a report: the machine's, and the app's own when it has one. */
function quotesOf(result: AttestationResult | null): string[] {
    return [result?.quote?.raw_base64, result?.app_quote?.raw_base64].filter((raw): raw is string => Boolean(raw));
}

/**
 * useAttestation manages a single attestation handshake against a target
 * URL plus optional quote-signature verification via an attestation server.
 *
 * Returns the current state plus action callbacks. The hook does not
 * auto-fetch on mount; the consumer decides when to call inspect().
 */
export function useAttestation(target: AttestationTarget): [AttestationState, AttestationActions] {
    const [result, setResultState] = useState<AttestationResult | null>(null);
    const [quoteVerify, setQuoteVerify] = useState<QuoteVerifyResult | null>(null);
    const [sentChallenge, setSentChallenge] = useState('');
    const [binding, setBinding] = useState<{ report: AttestationResult; value: QuoteBinding } | null>(null);
    const [challenge, setChallenge] = useState<string>(() =>
        typeof window === 'undefined' ? '' : generateChallenge()
    );
    const [loading, setLoading] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [unanswered, setUnanswered] = useState(false);
    const [quoteVerifyError, setQuoteVerifyError] = useState<string | null>(null);

    // The token sources of the last render. A page may pass new functions on
    // every render; that must not start another request.
    const tokens = useRef({ attest: target.token, verify: target.verifyQuoteToken ?? target.token });
    useEffect(() => {
        tokens.current = { attest: target.token, verify: target.verifyQuoteToken ?? target.token };
    });

    // The report shown, and the newest request of each kind. An answer is
    // kept only when it comes from the newest request and belongs to the
    // report shown: a late answer never lands on another report.
    const resultRef = useRef<AttestationResult | null>(null);
    const inspectRun = useRef(0);
    const verifyRun = useRef(0);

    const dropQuoteCheck = useCallback(() => {
        verifyRun.current++;
        setVerifying(false);
        setQuoteVerify(null);
        setQuoteVerifyError(null);
    }, []);

    const inspect = useCallback(async (overrideChallenge?: string) => {
        const run = ++inspectRun.current;
        setLoading(true);
        setError(null);
        setUnanswered(false);
        dropQuoteCheck();
        try {
            // An explicit override lets a caller attest with a just-generated
            // challenge WITHOUT waiting for the setChallenge state update to
            // flush (see newChallenge), so the request and the field agree.
            const trimmed = (overrideChallenge ?? challenge).trim();
            if (trimmed && !CHALLENGE_RE.test(trimmed)) {
                throw new Error('Challenge must be 32-128 hex characters (16-64 bytes)');
            }
            const url = trimmed
                ? `${target.attestUrl}${target.attestUrl.includes('?') ? '&' : '?'}challenge=${encodeURIComponent(trimmed)}`
                : target.attestUrl;
            const headers: Record<string, string> = { Accept: 'application/json' };
            const tokenValue = await inTime('the sign-in', () => resolveToken(tokens.current.attest));
            if (tokenValue) headers.Authorization = `Bearer ${tokenValue}`;
            const data = await inTime('the attestation service', async (signal): Promise<AttestationResult> => {
                const res = await fetch(url, { headers, signal });
                if (res.status === 409) {
                    throw new Error('Attest request failed: 409. The app is not running, so there is nothing to check.');
                }
                if (!res.ok) {
                    throw new Error(`Attest request failed: ${res.status} ${res.statusText}`);
                }
                return res.json();
            });
            if (run !== inspectRun.current) return;
            dropQuoteCheck();
            resultRef.current = data;
            setSentChallenge(trimmed);
            setResultState(data);
        } catch (e) {
            if (run !== inspectRun.current) return;
            setUnanswered(e instanceof NoAnswer);
            setError(e instanceof Error ? e.message : 'Attestation failed');
        } finally {
            if (run === inspectRun.current) setLoading(false);
        }
    }, [challenge, target.attestUrl, dropQuoteCheck]);

    const verifyQuoteSignature = useCallback(async () => {
        const url = target.verifyQuoteUrl;
        const quotes = quotesOf(resultRef.current);
        if (!resultRef.current?.quote?.raw_base64 || !url) return;
        dropQuoteCheck();
        const run = verifyRun.current;
        setVerifying(true);
        try {
            const headers: Record<string, string> = {
                'Accept': 'application/json',
                'Content-Type': 'application/json'
            };
            const tokenValue = await inTime('the sign-in', () => resolveToken(tokens.current.verify));
            if (tokenValue) headers.Authorization = `Bearer ${tokenValue}`;
            const ask = async (raw: string, signal: AbortSignal): Promise<QuoteVerifyResult> => {
                const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ quote: raw }), signal });
                if (res.status === 401 || res.status === 403) {
                    // Distinguish "you are not signed in" from "your token broke":
                    // the attestation viewer is public, and an anonymous visitor
                    // never had a token to lose — telling them theirs is invalid
                    // reads as an error they caused.
                    throw new Error(tokenValue
                        ? 'The attestation server rejected the request: token missing or invalid.'
                        : 'Signature not checked: the attestation server requires a signed-in session. Your browser only checks that the quote belongs to this report; its measurements are proven once the signature is checked. Sign in to run that check.');
                }
                if (!res.ok) {
                    throw new Error(`Verify request failed: ${res.status} ${res.statusText}`);
                }
                return answerFor(raw, await res.json());
            };
            const answers = await inTime('the attestation server', (signal) => Promise.all(quotes.map((raw) => ask(raw, signal))));
            if (run !== verifyRun.current) return;
            const refused = answers.findIndex((answer) => answer.success !== true);
            setQuoteVerify(refused === 1
                ? { ...answers[1], error: `The app's own quote: ${answers[1].error || 'verification failed'}` }
                : answers[0]);
        } catch (e) {
            if (run !== verifyRun.current) return;
            setQuoteVerifyError(e instanceof Error ? e.message : 'Quote verification failed');
        } finally {
            if (run === verifyRun.current) setVerifying(false);
        }
    }, [target.verifyQuoteUrl, dropQuoteCheck]);

    const regenerateChallenge = useCallback(() => {
        setChallenge(generateChallenge());
    }, []);

    // Fresh challenge + attest atomically: set the field to `next` AND
    // inspect with `next` in the same call, so the "challenge sent" the
    // enclave uses as its context matches the value shown in the field.
    const newChallenge = useCallback(async () => {
        const next = generateChallenge();
        setChallenge(next);
        await inspect(next);
    }, [inspect]);

    // Manual challenge override. We accept any string, strip non-hex and
    // lowercase it, but otherwise let the user paste / edit freely. The
    // 32-128 hex validation runs at inspect() time so an in-progress edit
    // is not flagged mid-typing.
    const setChallengeAction = useCallback((next: string) => {
        const cleaned = next.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
        setChallenge(cleaned.slice(0, 128));
    }, []);

    const reset = useCallback(() => {
        inspectRun.current++;
        dropQuoteCheck();
        resultRef.current = null;
        setSentChallenge('');
        setResultState(null);
        setError(null);
        setUnanswered(false);
        setLoading(false);
    }, [dropQuoteCheck]);

    // Auto-inspect on mount / whenever the attest URL changes. We track
    // the last URL we fired against so a re-render with the same URL
    // doesn't loop. Consumers that toggle autoInspect on/off should also
    // change attestUrl to re-trigger.
    const lastAutoUrlRef = useRef<string | null>(null);
    useEffect(() => {
        if (!target.autoInspect || !target.attestUrl) return;
        if (lastAutoUrlRef.current === target.attestUrl) return;
        lastAutoUrlRef.current = target.attestUrl;
        void inspect();
    }, [target.autoInspect, target.attestUrl, inspect]);

    // Auto-verify the quote signature once a fresh result with a real
    // quote arrives (mock quotes are skipped, matching the previous
    // inline implementation in the developer portal). Once per report; again
    // only for another server or when a token source or a fixed token arrives.
    const verifySource = target.verifyQuoteToken ?? target.token;
    const verifyTokenKey = typeof verifySource === 'string' ? verifySource : Boolean(verifySource);
    useEffect(() => {
        if (!target.autoVerifyQuote) return;
        if (!result?.quote?.raw_base64 || result.quote.is_mock) return;
        if (!target.verifyQuoteUrl) return;
        void verifyQuoteSignature();
    }, [target.autoVerifyQuote, target.verifyQuoteUrl, verifyTokenKey, result, verifyQuoteSignature]);

    // Check every report in the browser. The answer is kept with its
    // report, so a late one never counts for another.
    const acceptDevelopmentFleet = target.acceptDevelopmentFleet === true;
    useEffect(() => {
        if (!result) return;
        let current = true;
        void checkQuoteBinding(result, sentChallenge, acceptDevelopmentFleet).then((value) => {
            if (current) setBinding({ report: result, value });
        });
        return () => {
            current = false;
        };
    }, [result, sentChallenge, acceptDevelopmentFleet]);

    return [
        {
            result, quoteVerify, challenge, loading, verifying, error, unanswered, quoteVerifyError,
            quoteCheckable: Boolean(target.verifyQuoteUrl),
            sentChallenge,
            quoteBinding: binding && binding.report === result ? binding.value : null
        },
        { inspect, verifyQuoteSignature, regenerateChallenge, newChallenge, setChallenge: setChallengeAction, reset }
    ];
}

/** Length of the RA-TLS v2 quote_time string, "YYYY-MM-DDTHH:MMZ". */
const QUOTE_TIME_LEN = 17;
/** Byte length of the challenge context and of the TLS exporter value. */
const CONTEXT_LEN = 32;
const HCTX_LEN = 32;

export interface VerifyReportDataArgs {
    /** SHA-256 of the certificate's SubjectPublicKeyInfo DER, hex
     *  (`certificate.public_key_sha256` in the attest result). */
    pubKeySha256Hex: string;
    /** The quote's report_data, hex (64 bytes). */
    reportDataHex: string;
    /** The attestation mode the verifying service used (`quote.attestation`). */
    mode: 'deterministic' | 'challenge';
    /** Deterministic mode: the exact `quote.quote_time` string,
     *  "YYYY-MM-DDTHH:MMZ". Its ASCII bytes are the binding value. */
    quoteTime?: string;
    /** Challenge mode: hex of the 32-byte challenge context (`quote.context`). */
    contextHex?: string;
    /** Challenge mode: base64 of the 32-byte TLS exporter value of the
     *  verifying service's connection for that context (`quote.hctx`). */
    hctxB64?: string;
    /** Base64 GPU evidence envelope (`quote.gpu_evidence_base64`). GPU
     *  enclaves append SHA-256(gpu_evidence) to the binding in both modes;
     *  omitting it makes GPU quotes falsely report a mismatch. */
    gpuEvidenceB64?: string;
}

/**
 * Verifies that the quote's report_data equals the RA-TLS v2 recipe for
 * the given mode (ra-tls-clients docs/ratls-v2.md section 3.5):
 *
 *   deterministic: SHA-512( SHA-256(SPKI_DER) || quote_time )
 *   challenge:     SHA-512( SHA-256(SPKI_DER) || context || hctx )
 *
 * with SHA-256(gpu_evidence) appended to the bound value when GPU evidence
 * is present. SHA-256(SPKI_DER) is the certificate's public_key_sha256.
 *
 * A match shows the quote commits to the certificate key the verifying
 * service saw and, in deterministic mode, to the quote minute; in challenge
 * mode, to the context the browser chose and to the exporter value of the
 * verifying service's connection, which no other connection can produce.
 *
 * Returns 'match' | 'mismatch' | 'error'. Computed and actual values
 * are also returned so the UI can surface the diff.
 */
export async function verifyReportData(
    args: VerifyReportDataArgs
): Promise<{ status: 'match' | 'mismatch' | 'error'; computed?: string; actual?: string }> {
    try {
        const pub = hexToBytes(args.pubKeySha256Hex);
        if (pub.length !== 32) throw new Error('public_key_sha256 must be 32 bytes');
        let binding: Uint8Array<ArrayBuffer>;
        if (args.mode === 'deterministic') {
            if (!args.quoteTime || args.quoteTime.length !== QUOTE_TIME_LEN) {
                throw new Error('deterministic evidence needs a quote_time');
            }
            binding = asciiToBytes(args.quoteTime);
        } else if (args.mode === 'challenge') {
            const context = args.contextHex ? hexToBytes(args.contextHex) : new Uint8Array(0);
            const hctx = args.hctxB64 ? base64ToBytes(args.hctxB64) : new Uint8Array(0);
            if (context.length !== CONTEXT_LEN || hctx.length !== HCTX_LEN) {
                throw new Error('challenge evidence needs a 32-byte context and a 32-byte exporter value');
            }
            binding = concat(context, hctx);
        } else {
            throw new Error(`unknown attestation mode ${String(args.mode)}`);
        }
        if (args.gpuEvidenceB64) {
            const gpuFold = new Uint8Array(
                await crypto.subtle.digest('SHA-256', base64ToBytes(args.gpuEvidenceB64))
            );
            binding = concat(binding, gpuFold);
        }
        const hash = await crypto.subtle.digest('SHA-512', concat(pub, binding));
        const computed = bytesToHex(new Uint8Array(hash));
        const actual = args.reportDataHex.toLowerCase();
        return {
            status: computed === actual ? 'match' : 'mismatch',
            computed,
            actual
        };
    } catch {
        return { status: 'error' };
    }
}

/** The attestation mode of a report. `quote.attestation` is authoritative;
 *  older payloads without it are inferred from challenge_mode. */
export function attestationModeOf(result: AttestationResult): AttestationMode | undefined {
    const q = result.quote;
    if (!q) return undefined;
    if (q.attestation === 'challenge' || q.attestation === 'deterministic') return q.attestation;
    if (result.challenge_mode) return q.context && q.hctx ? 'challenge' : undefined;
    return q.quote_time ? 'deterministic' : undefined;
}

export interface QuoteBinding {
    /** 'match' only when every check below passed. */
    status: 'match' | 'mismatch' | 'error';
    computed?: string;
    actual?: string;
    /** False when the quote matches, but over a context the service chose: a
     *  challenge that is not 32 bytes long cannot be the context itself. */
    ownContext?: boolean;
    /** Why it is not a match: short for a badge, and as a sentence. */
    reason?: string;
    problem?: string;
    /** The app's own quote against its own certificate, when it has one. */
    app?: { status: 'match' | 'mismatch' | 'error'; computed?: string; actual?: string };
    /** The values of the certificate that carries the app's identity, by OID,
     *  hex. Only set on a match: compare these, never the lists of the report. */
    appValues?: ReadonlyMap<string, string>;
    /** Whose authority issued the certificates. Only set on a match. */
    platform?: 'production' | 'development';
}

/** A check that failed: short for a badge, and as a sentence. */
class Refused extends Error {
    constructor(readonly reason: string, problem: string) {
        super(problem);
    }
}

/**
 * Checks a report in the browser, as far as that needs no attestation server:
 *
 * - each quote is bound to the key in its own certificate, to the connection it
 *   was taken on and to the challenge this browser sent ('' when it sent none);
 * - each certificate was signed by a Privasys authority fixed in this code, all
 *   of a report by the same one.
 *   A quote covers only the key: the other values in a certificate count
 *   because of that signature;
 * - the values the report lists are the ones in the certificates;
 * - the app's own quote and certificate are there, and both quotes come from
 *   the same kind of machine.
 *
 * What the service says about the challenge it used is compared, never used.
 * The exporter value comes from the service that made the connection. A match
 * therefore shows that the quotes belong to the connections the service made,
 * not to the visitor's own.
 */
export async function checkQuoteBinding(
    result: AttestationResult,
    sentChallenge: string,
    acceptDevelopmentFleet = false
): Promise<QuoteBinding> {
    let machine: QuoteBinding = { status: 'error' };
    let app: QuoteBinding['app'];
    try {
        const keySha256 = result.certificate?.public_key_sha256;
        if (!keySha256) throw new Refused('No certificate', 'The report has no certificate, so nothing says whose quote it is.');
        machine = await bindingOf(result, result.quote, keySha256, sentChallenge);
        if (machine.status !== 'match') return machine;
        const { certificate, platform } = await checkedCertificate('The certificate', result.pem, result.extensions, acceptDevelopmentFleet);
        if (await sha256Hex(certificate.publicKey) !== keySha256.toLowerCase()) {
            throw new Refused('Certificate differs', 'The report names another key than the one in its certificate.');
        }

        let identity = certificate;
        if (result.app_pem || result.app_quote || result.app_extensions?.length) {
            if (!result.app_pem || !result.app_quote?.raw_base64) {
                throw new Refused('App not checked', 'The app itself was not checked: its own quote or its certificate is missing.');
            }
            if (result.app_quote.is_mock) throw new Refused('Mock quote', 'The app\'s own quote is a mock.');
            const own = await checkedCertificate(APP_CERTIFICATE, result.app_pem, result.app_extensions, acceptDevelopmentFleet);
            if (own.platform !== platform) {
                throw new Refused('Certificate not valid', 'One certificate is from the Privasys test platform and the other one is from production.');
            }
            identity = own.certificate;
            app = await bindingOf(result, result.app_quote, await sha256Hex(identity.publicKey), sentChallenge);
            if (app.status !== 'match') {
                throw new Refused('Quote not bound', 'The app\'s own quote does not belong to the app\'s certificate and this request.');
            }
            if (machineOf(result.quote) !== machineOf(result.app_quote)) {
                throw new Refused('Another machine', 'The app\'s own quote comes from a machine with other measurements than the one in this report.');
            }
        }
        if (!identity.extensions.has(PRIVASYS_OID.APP_ID) || !identity.extensions.has(PRIVASYS_OID.APP_CODE_HASH)) {
            throw new Refused('App not checked', 'The app itself was not checked: the certificate names no app.');
        }
        return { ...machine, app, appValues: identity.extensions, platform };
    } catch (e) {
        const { reason, message } = e instanceof Refused ? e : new Refused('Not checked', 'This browser could not check the report.');
        return { ...machine, status: 'error', reason, problem: message, app };
    }
}

/** Whether one quote of a report is bound to this key and to the challenge. */
async function bindingOf(
    result: AttestationResult,
    quote: AttestationQuote | null | undefined,
    keySha256: string,
    sentChallenge: string
): Promise<QuoteBinding> {
    const mode = quote ? attestationModeOf({ ...result, quote }) : undefined;
    const sent = sentChallenge.toLowerCase();
    const own = quote?.raw_base64 ? readQuote(quote.raw_base64) : undefined;
    if (!quote || !mode || !own) return { status: 'error' };
    // A value the report names beside the quote is the one in the quote.
    for (const name of QUOTE_VALUES) {
        if (quote[name] && quote[name].toLowerCase() !== own[name]) return { status: 'error' };
    }
    if (sent && (mode !== 'challenge' || result.challenge?.toLowerCase() !== sent)) return { status: 'error' };
    if (!sent && mode !== 'deterministic') return { status: 'error' };
    const ownContext = !sent || sent.length === CONTEXT_LEN * 2;
    const checked = await verifyReportData({
        pubKeySha256Hex: keySha256,
        reportDataHex: own.report_data!,
        mode,
        quoteTime: quote.quote_time,
        contextHex: ownContext ? sent : quote.context,
        hctxB64: quote.hctx,
        gpuEvidenceB64: quote.gpu_evidence_base64
    });
    return { ...checked, ownContext };
}

/** Reads a certificate, requires a Privasys authority behind it, and compares
 *  the values the report lists for it. */
async function checkedCertificate(
    name: string,
    pem: string | undefined,
    listed: AttestationExtension[] | undefined,
    acceptDevelopmentFleet: boolean
): Promise<{ certificate: Certificate; platform: 'production' | 'development' }> {
    let certificate: Certificate;
    try {
        certificate = readCertificate(pem ?? '');
    } catch {
        throw new Refused('Certificate not valid', `${name} is missing or cannot be read.`);
    }
    const issuer = await issuerOf(certificate);
    if (issuer === 'development' && !acceptDevelopmentFleet) {
        throw new Refused('Test platform', `${name} belongs to the Privasys test platform, and this page accepts production only.`);
    }
    if (issuer === 'expired') throw new Refused('Certificate not valid', `${name} is not valid at this time. Check the clock of this device too.`);
    if (issuer === 'unknown') throw new Refused('Certificate not valid', `${name} was not issued by Privasys.`);
    const own = [...certificate.extensions].filter(([oid]) => oid.startsWith(PRIVASYS_ARC));
    const values = new Map((listed ?? []).map((ext) => [ext.oid, ext.value_hex?.toLowerCase()]));
    // The list of an app leaves out the values about its machine.
    const required = name === APP_CERTIFICATE ? own.filter(([oid]) => /^[4-7]\./.test(oid.slice(PRIVASYS_ARC.length))) : own;
    if (values.size !== (listed ?? []).length
        || [...values].some(([oid, value]) => certificate.extensions.get(oid) !== value)
        || required.some(([oid]) => !values.has(oid))) {
        throw new Refused('Certificate differs', `The values listed in the report are not the ones in ${name.toLowerCase()}.`);
    }
    return { certificate, platform: issuer };
}

const PRIVASYS_ARC = '1.3.6.1.4.1.65230.';
const APP_CERTIFICATE = 'The app\'s certificate';

const QUOTE_VALUES = ['report_data', 'mr_td', 'rtmr0', 'rtmr1', 'rtmr2', 'rtmr3', 'mr_enclave', 'mr_signer'] as const;
type QuoteValues = Partial<Record<(typeof QUOTE_VALUES)[number], string>>;

/** The values in the quote itself (hex): the bytes whose signature the
 *  attestation server checks. SGX quotes v3 and TDX quotes v4. */
function readQuote(rawBase64: string): QuoteValues | undefined {
    try {
        const raw = base64ToBytes(rawBase64);
        const head = new DataView(raw.buffer);
        const version = head.getUint16(0, true);
        const tee = head.getUint32(4, true);
        const at = (from: number, length: number) => bytesToHex(raw.slice(from, from + length));
        if (version === 3 && tee === 0 && raw.length >= 432) {
            return { mr_enclave: at(112, 32), mr_signer: at(176, 32), report_data: at(368, 64) };
        }
        if (version === 4 && tee === 0x81 && raw.length >= 632) {
            return {
                mr_td: at(184, 48), rtmr0: at(376, 48), rtmr1: at(424, 48), rtmr2: at(472, 48), rtmr3: at(520, 48),
                report_data: at(568, 64)
            };
        }
        return undefined;
    } catch {
        return undefined;
    }
}

/** What tells one kind of machine from another. RTMR3 is left out: it changes
 *  whenever an app starts on the machine. */
function machineOf(quote: AttestationQuote | null | undefined): string {
    const own = readQuote(quote?.raw_base64 ?? '');
    return JSON.stringify([own?.mr_td, own?.rtmr0, own?.rtmr1, own?.rtmr2, own?.mr_enclave, own?.mr_signer]);
}

/** The server's answer, if it is one for this quote: a success must say OK and
 *  name the measurement in the quote. */
function answerFor(raw: string, answer: QuoteVerifyResult): QuoteVerifyResult {
    if (answer?.success !== true) return { ...answer, success: false };
    const own = readQuote(raw);
    const named = own?.mr_td ? answer.mrtd : answer.mrenclave;
    const measured = own?.mr_td ?? own?.mr_enclave;
    if (answer.status === 'OK' && measured && named?.toLowerCase() === measured) return answer;
    return { success: false, status: answer.status, error: 'The attestation server\'s answer does not belong to this quote.' };
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
}

function asciiToBytes(s: string): Uint8Array<ArrayBuffer> {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c > 0x7f) throw new Error('non-ASCII quote_time');
        out[i] = c;
    }
    return out;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
    if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) throw new Error('invalid hex');
    const m = hex.match(/.{2}/g);
    if (!m) throw new Error('invalid hex');
    return new Uint8Array(m.map((b) => parseInt(b, 16)));
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

function bytesToHex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
