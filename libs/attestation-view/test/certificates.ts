// Certificates for the tests, made on every run. The two authorities stand in
// for the Privasys ones: jest.config.cjs puts this file in their place.

import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

const der = (tag: number, ...parts: Buffer[]): Buffer => {
    const content = Buffer.concat(parts);
    const size = content.length;
    const length = size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
    return Buffer.concat([Buffer.from([tag, ...length]), content]);
};
const sequence = (...parts: Buffer[]) => der(0x30, ...parts);
const oid = (text: string): Buffer => {
    const [first, second, ...rest] = text.split('.').map(Number);
    const bytes = [first * 40 + second, ...rest].flatMap((arc) => {
        const out = [arc & 0x7f];
        for (let left = Math.floor(arc / 128); left > 0; left = Math.floor(left / 128)) out.unshift((left & 0x7f) | 0x80);
        return out;
    });
    return der(0x06, Buffer.from(bytes));
};
const name = (text: string) => sequence(der(0x31, sequence(oid('2.5.4.3'), der(0x0c, Buffer.from(text)))));
const time = (at: number) => der(0x18, Buffer.from(new Date(at).toISOString().replace(/[-:T]|\.\d+/g, '')));

type Key = { privateKey: KeyObject; publicKey: KeyObject };
export const newKey = (): Key => generateKeyPairSync('ec', { namedCurve: 'P-256' });
export const keySha256 = (key: Key): string =>
    createHash('sha256').update(key.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');

export type Authority = { name: string; key: Key };
const DAY = 86_400_000;

export const certificate = (
    by: Authority,
    key: Key,
    values: Record<string, string>,
    { from = -DAY, to = DAY, critical = false, subject = 'leaf', twice = false } = {}
): string => {
    const algorithm = sequence(oid('1.2.840.10045.4.3.2'));
    const list = Object.entries(values).map(([id, hex]) => sequence(
        oid(id), ...(critical ? [der(0x01, Buffer.from([0xff]))] : []), der(0x04, Buffer.from(hex, 'hex'))
    ));
    const signed = sequence(
        der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1])), algorithm, name(by.name),
        sequence(time(Date.now() + from), time(Date.now() + to)), name(subject),
        key.publicKey.export({ type: 'spki', format: 'der' }),
        der(0xa3, sequence(...list, ...(twice ? [list[0]] : [])))
    );
    const signature = sign('sha256', signed, by.key.privateKey);
    const bytes = sequence(signed, algorithm, der(0x03, Buffer.from([0]), signature));
    return `-----BEGIN CERTIFICATE-----\n${bytes.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`;
};

const authority = (text: string): Authority => ({ name: text, key: newKey() });
const own = (of: Authority) => certificate(of, of.key, { '2.5.29.19': '30030101ff' }, { subject: of.name });
export const PRODUCTION = authority('production');
export const DEVELOPMENT = authority('development');
/** The same name as the production one, another key. */
export const IMPOSTOR: Authority = { name: 'production', key: newKey() };
export const PRODUCTION_ANCHORS = [own(PRODUCTION)];
export const DEVELOPMENT_ANCHORS = [own(DEVELOPMENT)];
