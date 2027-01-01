// Reading and checking the certificates of a report in the browser. WebCrypto
// checks signatures but reads no certificates, so the few fields needed are
// read here. Strict on purpose: what is not plain DER is refused.

import { DEVELOPMENT_ANCHORS, PRODUCTION_ANCHORS } from './anchors';

type Bytes = Uint8Array<ArrayBuffer>;

export interface Certificate {
    /** The signed part, byte for byte. */
    signed: Bytes;
    signature: Bytes;
    issuer: string;
    subject: string;
    notBefore: number;
    notAfter: number;
    /** SubjectPublicKeyInfo, DER. */
    publicKey: Bytes;
    /** Extension values by OID, hex. */
    extensions: ReadonlyMap<string, string>;
}

const SEQUENCE = 0x30;
const INTEGER = 0x02;
const BOOLEAN = 0x01;
const BIT_STRING = 0x03;
const OCTET_STRING = 0x04;
const OBJECT_ID = 0x06;
const UTC_TIME = 0x17;
const GENERALIZED_TIME = 0x18;

const ECDSA_WITH_SHA256 = '1.2.840.10045.4.3.2';
/** Basic constraints, key usage, extended key usage, alternative names. */
const KNOWN_CRITICAL = new Set(['2.5.29.19', '2.5.29.15', '2.5.29.37', '2.5.29.17']);
/** How far a visitor's clock may be off. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** Reads one DER element after another from a piece of a certificate. */
class Der {
    private at = 0;
    constructor(private readonly bytes: Bytes) {}

    get done(): boolean {
        return this.at === this.bytes.length;
    }

    peek(): number | undefined {
        return this.bytes[this.at];
    }

    /** The next element, which must have this tag: its content, and all of it. */
    next(tag: number): { content: Bytes; whole: Bytes } {
        const from = this.at;
        if (this.byte() !== tag) throw new Error('unexpected element');
        let length = this.byte();
        if (length >= 0x80) {
            const count = length - 0x80;
            if (count < 1 || count > 3) throw new Error('bad length');
            length = 0;
            for (let i = 0; i < count; i++) length = length * 256 + this.byte();
            if (length < 0x80 || length < 256 ** (count - 1)) throw new Error('length not minimal');
        }
        const start = this.at;
        if (start + length > this.bytes.length) throw new Error('element too long');
        this.at = start + length;
        return { content: this.bytes.slice(start, this.at), whole: this.bytes.slice(from, this.at) };
    }

    end(): void {
        if (!this.done) throw new Error('unexpected data');
    }

    private byte(): number {
        if (this.at >= this.bytes.length) throw new Error('data ends early');
        return this.bytes[this.at++];
    }
}

/** Reads a PEM text that holds exactly one certificate. Throws otherwise. */
export function readCertificate(pem: string): Certificate {
    const match = /^\s*-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=\s]+)-----END CERTIFICATE-----\s*$/.exec(pem);
    if (!match) throw new Error('not one PEM certificate');
    const binary = atob(match[1].replace(/\s/g, ''));
    const outer = new Der(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
    const certificate = new Der(outer.next(SEQUENCE).content);
    outer.end();

    const signed = certificate.next(SEQUENCE);
    const algorithm = hex(certificate.next(SEQUENCE).content);
    const signatureBits = certificate.next(BIT_STRING).content;
    certificate.end();

    const body = new Der(signed.content);
    const version = new Der(body.next(0xa0).content);
    if (hex(version.next(INTEGER).content) !== '02') throw new Error('not a version 3 certificate');
    version.end();
    body.next(INTEGER); // serial number
    const signedAlgorithm = body.next(SEQUENCE).content;
    if (hex(signedAlgorithm) !== algorithm) throw new Error('two signature algorithms');
    const names = new Der(signedAlgorithm);
    if (objectId(names.next(OBJECT_ID).content) !== ECDSA_WITH_SHA256) throw new Error('unsupported signature algorithm');
    names.end();
    const issuer = hex(body.next(SEQUENCE).whole);
    const validity = new Der(body.next(SEQUENCE).content);
    const notBefore = time(validity);
    const notAfter = time(validity);
    validity.end();
    const subject = hex(body.next(SEQUENCE).whole);
    const publicKey = body.next(SEQUENCE).whole;

    const extensions = new Map<string, string>();
    const list = new Der(body.next(0xa3).content);
    body.end();
    const entries = new Der(list.next(SEQUENCE).content);
    list.end();
    while (!entries.done) {
        const entry = new Der(entries.next(SEQUENCE).content);
        const oid = objectId(entry.next(OBJECT_ID).content);
        const critical = entry.peek() === BOOLEAN && hex(entry.next(BOOLEAN).content) !== '00';
        const value = entry.next(OCTET_STRING).content;
        entry.end();
        if (extensions.has(oid)) throw new Error('an extension appears twice');
        if (critical && !KNOWN_CRITICAL.has(oid)) throw new Error('unknown critical extension');
        extensions.set(oid, hex(value));
    }
    return {
        signed: signed.whole, signature: p256Signature(signatureBits),
        issuer, subject, notBefore, notAfter, publicKey, extensions
    };
}

export type Issuer = 'production' | 'development' | 'expired' | 'unknown';

/** Which Privasys authority signed a certificate that is valid now, as
 *  ra-tls-clients checks it. Host names are not part of it there either. */
export async function issuerOf(certificate: Certificate): Promise<Issuer> {
    for (const [fleet, anchors] of [['production', PRODUCTION_ANCHORS], ['development', DEVELOPMENT_ANCHORS]] as const) {
        for (const pem of anchors) {
            const anchor = readCertificate(pem);
            if (anchor.subject !== certificate.issuer || !(await signedBy(certificate, anchor))) continue;
            return validNow(certificate) && validNow(anchor) ? fleet : 'expired';
        }
    }
    return 'unknown';
}

async function signedBy(certificate: Certificate, anchor: Certificate): Promise<boolean> {
    const key = await crypto.subtle.importKey('spki', anchor.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, certificate.signature, certificate.signed);
}

function validNow({ notBefore, notAfter }: Certificate): boolean {
    const now = Date.now();
    return now >= notBefore - CLOCK_SKEW_MS && now <= notAfter + CLOCK_SKEW_MS;
}

/** The two numbers of an ECDSA signature as WebCrypto takes them. */
function p256Signature(bits: Bytes): Bytes {
    if (bits[0] !== 0) throw new Error('bad signature');
    const outer = new Der(bits.slice(1));
    const pair = new Der(outer.next(SEQUENCE).content);
    outer.end();
    const out = new Uint8Array(64);
    for (const end of [32, 64]) {
        let number = pair.next(INTEGER).content;
        if (number[0] === 0) number = number.slice(1);
        if (number.length > 32) throw new Error('bad signature');
        out.set(number, end - number.length);
    }
    pair.end();
    return out;
}

function time(from: Der): number {
    const long = from.peek() === GENERALIZED_TIME;
    const text = String.fromCharCode(...from.next(long ? GENERALIZED_TIME : UTC_TIME).content);
    const match = (long ? /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/).exec(text);
    if (!match) throw new Error('bad time');
    const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
    return Date.UTC(long ? year : year < 50 ? 2000 + year : 1900 + year, month - 1, day, hour, minute, second);
}

function objectId(bytes: Bytes): string {
    const arcs: number[] = [];
    let value = 0;
    let fresh = true;
    for (const byte of bytes) {
        if ((fresh && byte === 0x80) || value > 2 ** 40) throw new Error('bad object id');
        value = value * 128 + (byte & 0x7f);
        fresh = byte < 0x80;
        if (fresh) {
            arcs.push(value);
            value = 0;
        }
    }
    if (!fresh || arcs.length === 0) throw new Error('bad object id');
    const first = Math.min(Math.floor(arcs[0] / 40), 2);
    return [first, arcs[0] - first * 40, ...arcs.slice(1)].join('.');
}

function hex(bytes: Uint8Array): string {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
