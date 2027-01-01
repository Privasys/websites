import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { PRODUCTION, PRODUCTION_ANCHORS, certificate, keySha256, newKey } from '../../../../libs/attestation-view/test/certificates';

// The explorer over answers this test gives in place of the management service
// and the attestation server, so that it needs no running enclave. The page
// accepts only certificates of the Privasys authority; the test replaces that
// one certificate in the scripts it loads by its own.

const sha = (kind: string, ...parts: Buffer[]) => createHash(kind).update(Buffer.concat(parts)).digest();
const MACHINE = newKey();
const APP = newKey();
const ARC = '1.3.6.1.4.1.65230.';
const OS = { [ARC + '1.1']: '11'.repeat(32) };
const IDENTITY = { [ARC + '4.1']: 'a1'.repeat(16), [ARC + '4.2']: 'c0'.repeat(32) };
const listOf = (values: Record<string, string>) => Object.entries(values).map(([oid, value_hex]) => ({ oid, label: oid, value_hex }));
const HCTX = Buffer.alloc(32, 7);

/** An SGX report over `challenge`, as the management service sends it. */
function report(challenge: string) {
    const context = Buffer.from(challenge, 'hex');
    const quote = (key: string) => {
        const data = sha('sha512', Buffer.from(key, 'hex'), context, HCTX);
        const raw = Buffer.alloc(700);
        raw.writeUInt16LE(3, 0);
        data.copy(raw, 368);
        return {
            type: 'SGX Quote', is_mock: false, raw_base64: raw.toString('base64'), report_data: data.toString('hex'),
            attestation: 'challenge', context: challenge, hctx: HCTX.toString('base64')
        };
    };
    return {
        challenge_mode: true,
        challenge,
        tls: { version: 'TLSv1.3', cipher_suite: 'TLS_AES_128_GCM_SHA256' },
        certificate: {
            subject: 'CN=test', issuer: 'CN=test', serial_number: '1',
            not_before: '2027-01-01T00:00:00Z', not_after: '2027-01-02T00:00:00Z',
            signature_algorithm: 'ECDSA-SHA256', public_key_sha256: keySha256(MACHINE)
        },
        pem: certificate(PRODUCTION, MACHINE, OS),
        extensions: listOf(OS),
        quote: quote(keySha256(MACHINE)),
        app_pem: certificate(PRODUCTION, APP, IDENTITY),
        app_extensions: listOf(IDENTITY),
        app_quote: quote(keySha256(APP))
    };
}

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

/** Answers every request that leaves the page. `attest` may change the report
 *  or return null for an unreachable service. Returns the challenges asked. */
async function serve(page: Page, verify: { status: number; body?: unknown }, attest = (challenge: string, _n: number): unknown => report(challenge)) {
    const asked: string[] = [];
    await page.route(/localhost.*\.js/, async (route) => {
        const response = await route.fetch();
        const own = PRODUCTION_ANCHORS[0].replace(/-----[A-Z ]+-----|\s/g, '');
        await route.fulfill({ response, body: (await response.text()).replace(/MIICXTCCAgSg[\w+/\\\s]+?zPOqMxgB/g, own) });
    });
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
    await serve(page, { status: 200, body: { success: true, status: 'OK', mrenclave: '00'.repeat(32), message: 'signature valid' } });
    await connect(page, 'a-token');
    await expect(page.getByText('Verified - signature valid').first()).toBeVisible();
    await expect(page.getByText('This report is not verified.')).toHaveCount(0);
    await expect(page.getByText('Signature not checked')).toHaveCount(0);
});

test('says so when the app\'s own quote is missing', async ({ page }) => {
    await serve(page, { status: 401 }, (challenge) => ({ ...report(challenge), app_quote: undefined }));
    await page.goto('/?app=some-app');
    await expect(page.getByText('The app itself was not checked')).toBeVisible();
    await expect(page.getByText('connection binding verified')).toHaveCount(0);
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
