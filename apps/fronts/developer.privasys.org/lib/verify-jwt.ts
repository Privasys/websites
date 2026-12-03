import type { NextRequest } from 'next/server';
import { platformAudience } from './api-base-url';

const IDP_ISSUER = process.env.AUTH_PRIVASYS_ISSUER || 'https://privasys.id';

type Jwk = JsonWebKey & { kid?: string };

// The key set is kept for an hour. A token signed by a key it does not hold
// reloads it, at most once every 10 seconds, so a new key works at once and a
// made-up kid cannot make the portal flood the identity provider.
const JWKS_TTL_MS = 3600_000;
const JWKS_RELOAD_MS = 10_000;
let jwksCache: { keys: Jwk[]; fetchedAt: number } | null = null;
let jwksTriedAt = 0;
let jwksLoading: Promise<Jwk[]> | null = null;

interface JwtClaims {
    sub: string;
    iss: string;
    aud: string | string[];
    exp: number;
    typ: string;
    roles?: string[];
    email?: string;
    name?: string;
}

function loadJwks(): Promise<Jwk[]> {
    jwksLoading ??= (async () => {
        jwksTriedAt = Date.now();
        const res = await fetch(`${IDP_ISSUER}/jwks`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
        const { keys } = await res.json() as { keys: Jwk[] };
        jwksCache = { keys, fetchedAt: Date.now() };
        return keys;
    })().finally(() => { jwksLoading = null; });
    return jwksLoading;
}

async function findKey(kid: string): Promise<Jwk | undefined> {
    const fresh = jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS;
    const held = (fresh && jwksCache ? jwksCache.keys : await loadJwks()).find((k) => k.kid === kid);
    if (held || (!jwksLoading && Date.now() - jwksTriedAt < JWKS_RELOAD_MS)) return held;
    return (await loadJwks()).find((k) => k.kid === kid);
}

async function importKey(jwk: JsonWebKey): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify']
    );
}

function base64urlDecode(str: string): Uint8Array {
    const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

/**
 * Verify the platform access token in the Authorization header: signed by the
 * identity provider, for this environment's platform audience, and not
 * expired. The identity provider signs other statements with the same key;
 * they carry another JOSE `typ` or no "at+jwt" claim, and are refused.
 * Returns the claims, or null when anything does not hold.
 */
export async function verifyJwt(req: NextRequest): Promise<JwtClaims | null> {
    const authHeader = req.headers.get('authorization');
    if (!authHeader?.startsWith('Bearer ')) return null;

    const token = authHeader.slice(7);
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    try {
        const header = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[0])));
        if (header.alg !== 'ES256') return null;
        if (header.typ !== undefined && header.typ !== 'JWT') return null;
        if (typeof header.kid !== 'string' || !header.kid) return null;
        const jwk = await findKey(header.kid);
        if (!jwk) return null;

        // Verify ES256 signature.
        const key = await importKey(jwk);
        const data = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
        const signature = base64urlDecode(parts[2]);

        // ES256 signature is r||s (64 bytes) — Web Crypto expects this format.
        const valid = await crypto.subtle.verify(
            { name: 'ECDSA', hash: 'SHA-256' },
            key,
            signature.buffer as ArrayBuffer,
            data.buffer as ArrayBuffer
        );
        if (!valid) return null;

        const claims: JwtClaims = JSON.parse(new TextDecoder().decode(base64urlDecode(parts[1])));
        if (claims.iss !== IDP_ISSUER || claims.typ !== 'at+jwt') return null;
        if (![claims.aud].flat().includes(platformAudience())) return null;
        if (typeof claims.exp !== 'number' || claims.exp <= Date.now() / 1000) return null;

        return claims;
    } catch {
        return null;
    }
}
