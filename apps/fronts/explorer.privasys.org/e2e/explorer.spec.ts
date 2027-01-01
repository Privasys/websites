import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

// The explorer over answers this test gives in place of the management service
// and the attestation server, so that it needs no running enclave.

const sha = (kind: string, ...parts: Buffer[]) => createHash(kind).update(Buffer.concat(parts)).digest();
const KEY = sha('sha256', Buffer.from('key'));
const HCTX = Buffer.alloc(32, 7);

/** An SGX report over `challenge`, as the management service sends it. */
function report(challenge: string) {
    const context = Buffer.from(challenge, 'hex');
    const data = sha('sha512', KEY, context, HCTX);
    const raw = Buffer.alloc(700);
    raw.writeUInt16LE(3, 0);
    data.copy(raw, 368);
    return {
        challenge_mode: true,
        challenge,
        tls: { version: 'TLSv1.3', cipher_suite: 'TLS_AES_128_GCM_SHA256' },
        certificate: {
            subject: 'CN=test', issuer: 'CN=test', serial_number: '1',
            not_before: '2027-01-01T00:00:00Z', not_after: '2027-01-02T00:00:00Z',
            signature_algorithm: 'ECDSA-SHA256', public_key_sha256: KEY.toString('hex')
        },
        pem: '-----BEGIN CERTIFICATE-----\nAA==\n-----END CERTIFICATE-----\n',
        extensions: [],
        quote: {
            type: 'SGX Quote', is_mock: false, raw_base64: raw.toString('base64'), report_data: data.toString('hex'),
            attestation: 'challenge', context: challenge, hctx: HCTX.toString('base64')
        }
    };
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

/** Answers every request that leaves the page. `attest` may change the report
 *  or return null for an unreachable service. Returns the challenges asked. */
async function serve(page: Page, verify: { status: number; body?: unknown }, attest = (challenge: string, _n: number): unknown => report(challenge)) {
    const asked: string[] = [];
    await page.route((url) => url.hostname !== 'localhost', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        if (url.pathname.endsWith('/attest')) {
            const challenge = url.searchParams.get('challenge') ?? '';
            asked.push(challenge);
            const body = attest(challenge, asked.length);
            return body ? route.fulfill({ headers: cors, json: body }) : route.fulfill({ status: 502, headers: cors });
        }
        if (url.pathname.endsWith('/verify-quote')) return route.fulfill({ status: verify.status, headers: cors, json: verify.body ?? {} });
        return route.abort();
    });
    return asked;
}

const connect = async (page: Page, token: string) => {
    await page.goto('/');
    await page.locator('#app-name-input').fill('some-app');
    await page.locator('#attestation-token-input').fill(token);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Inspect Certificate' }).click();
};

test('shows the connect screen', async ({ page }) => {
    await serve(page, { status: 401 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'App Explorer' })).toBeVisible();
    await expect(page.locator('#app-name-input')).toBeVisible();
});

test('a link to an app inspects it at once, with a challenge of 32 bytes', async ({ page }) => {
    const asked = await serve(page, { status: 401 });
    await page.goto('/?app=some-app');
    await expect(page.getByText('connection binding verified')).toBeVisible();
    expect(asked[0]).toMatch(/^[0-9a-f]{64}$/);
    await expect(page.getByText('Challenge sent:')).toBeVisible();
});

// privasys.id does not answer here, as behind a filter: the page must not wait
// for it without end.
test('a visitor without a sign-in reads that the signature was not checked', async ({ page }) => {
    await serve(page, { status: 401 });
    await page.goto('/?app=some-app');
    await expect(page.getByText('Signature not checked.', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Get token & verify' })).toBeVisible();
    await expect(page.getByText('signature valid')).toHaveCount(0);
});

test('says verified when the attestation server does', async ({ page }) => {
    await serve(page, { status: 200, body: { success: true, status: 'OK', message: 'signature valid' } });
    await connect(page, 'a-token');
    await expect(page.getByText('Verified - signature valid')).toBeVisible();
    await expect(page.getByText('Signature not checked')).toHaveCount(0);
});

test('warns when the report names another challenge', async ({ page }) => {
    const other = 'cd'.repeat(32);
    await serve(page, { status: 401 }, () => report(other));
    await page.goto('/?app=some-app');
    await expect(page.getByText('Verification error').first()).toBeVisible();
    await expect(page.getByText('Challenge named by the service:')).toBeVisible();
    await expect(page.getByText('connection binding verified')).toHaveCount(0);
});

test('says so when a new check fails over an earlier report', async ({ page }) => {
    const asked = await serve(page, { status: 401 }, (challenge, n) => n === 1 ? report(challenge) : null);
    await page.goto('/?app=some-app');
    await expect(page.getByText('connection binding verified')).toBeVisible();
    await page.getByRole('button', { name: 'New Challenge' }).click();
    await expect(page.getByText('The last check failed.')).toBeVisible();
    expect(asked[1]).not.toBe(asked[0]);
});
