import type { App, CreateAppRequest, DeploymentLog, BuildJob, Enclave, EnclaveApp, CreateEnclaveRequest, EnclaveMeasurements, AppVersion, AppDeployment, AttestationResult, TeeType, CachedImage, CloudProvider, CloudRegion, CloudRegionsMeta, Place, StorageRate } from './types';
import { getApiBaseUrl } from './api-base-url';
import { ACCOUNT_HEADER, accountHeaders } from './current-account';
import { callApp, AppCallError, isConfigureCall, type AppManifest } from '@privasys/app-call';
import { enclaveChannel } from './enclave-session';

const API_URL = getApiBaseUrl();

class ApiError extends Error {
    status: number;
    code?: string;
    // The error response's JSON, for errors that carry more than a message.
    body?: unknown;
    constructor(message: string, status: number, code?: string, body?: unknown) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
        this.body = body;
    }
}

export function isApiStatus(error: unknown, status: number): boolean {
    return error instanceof ApiError && error.status === status;
}

// apiErrorCode returns the machine-readable `code` a management-service error
// response may carry (e.g. "cwasm_version_mismatch"), or undefined otherwise.
export function apiErrorCode(error: unknown): string | undefined {
    return error instanceof ApiError ? error.code : undefined;
}

// proxied: the endpoint forwards an app/enclave HTTP status (e.g. /rpc, /schema
// proxy to the container). A 401 from there means the APP rejected the call, not
// that the developer's portal session lapsed, so it must not fire auth:expired
// (which logs the developer out). Surface it inline instead.
async function request<T>(path: string, token: string, init?: RequestInit, opts?: { proxied?: boolean; onResponse?: (_status: number, _headers: Headers) => void }): Promise<T> {
    const res = await fetch(`${API_URL}${path}`, {
        ...init,
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...accountHeaders(),
            ...init?.headers
        }
    });
    opts?.onResponse?.(res.status, res.headers);
    if (!res.ok) {
        if (res.status === 401 && !opts?.proxied) {
            window.dispatchEvent(new Event('auth:expired'));
        }
        const body = await res.json().catch(() => ({ error: res.statusText }));
        // Vault fan-out endpoints (stage/promote/revoke/rotate) answer with
        // {promoted, quorum, vaults:[{ok,error}]} and no top-level error, so the
        // real reason — a policy condition the caller did not meet, say — was
        // being flattened to "API error 502". Surface the first refusal.
        const vaultErr = Array.isArray(body?.vaults)
            ? (body.vaults as Array<{ ok?: boolean; error?: string }>).find(v => v && v.ok === false && v.error)?.error
            : undefined;
        throw new ApiError(body.error || vaultErr || `API error ${res.status}`, res.status, body.code, body);
    }
    if (res.status === 204) return undefined as T;
    return res.json();
}

export function listApps(token: string): Promise<App[]> {
    return request<App[]>('/api/v1/apps', token);
}

export function listEnclaves(token: string): Promise<Enclave[]> {
    return request<Enclave[]>('/api/v1/enclaves', token);
}

export function listCachedImages(token: string): Promise<CachedImage[]> {
    return request<CachedImage[]>('/api/v1/cached-images', token);
}

export function listCompatibleEnclaves(token: string, appId: string): Promise<Enclave[]> {
    return request<Enclave[]>(`/api/v1/apps/${encodeURIComponent(appId)}/compatible-enclaves`, token);
}

export function getApp(token: string, id: string): Promise<App> {
    return request<App>(`/api/v1/apps/${encodeURIComponent(id)}`, token);
}

export function createApp(token: string, body: CreateAppRequest): Promise<App> {
    return request<App>('/api/v1/apps', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function checkAppName(token: string, name: string): Promise<{ available: boolean; reason?: string }> {
    return request<{ available: boolean; reason?: string }>(`/api/v1/apps/check-name?name=${encodeURIComponent(name)}`, token);
}

export function detectAppType(token: string, commitUrl: string): Promise<{ app_type: string; owner_repo: string; commit_sha: string }> {
    return request<{ app_type: string; owner_repo: string; commit_sha: string }>(`/api/v1/detect-app-type?commit_url=${encodeURIComponent(commitUrl)}`, token);
}

export function deleteApp(token: string, id: string, withVolume = false, withBackups = false): Promise<void> {
    // By default the app's encrypted volume SURVIVES deletion (and keeps
    // billing per GB-hour until deleted on the Volumes page); withVolume
    // removes both in one step. Its backups are kept the same way unless
    // withBackups deletes them with it.
    const qs = new URLSearchParams();
    if (withVolume) qs.set('with_volume', 'true');
    if (withBackups) qs.set('with_backups', 'true');
    const q = qs.toString();
    return request<void>(`/api/v1/apps/${encodeURIComponent(id)}${q ? `?${q}` : ''}`, token, {
        method: 'DELETE'
    });
}

// The largest .wasm the control plane accepts.
export const MAX_WASM_BYTES = 32 * 1024 * 1024;

// checkWasmFile refuses, before anything is sent, a file that is not a
// WebAssembly module: the extension, the "\0asm" magic and the size limit.
// The control plane checks the same; this only saves a pointless upload.
export async function checkWasmFile(file: File): Promise<void> {
    if (!file.name.toLowerCase().endsWith('.wasm')) {
        throw new Error('Choose a WebAssembly module (.wasm). A pre-compiled .cwasm is no longer accepted: the platform compiles your .wasm itself.');
    }
    if (file.size > MAX_WASM_BYTES) {
        throw new Error(`The module is larger than ${MAX_WASM_BYTES / (1024 * 1024)} MiB.`);
    }
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (head.length < 4 || head[0] !== 0x00 || head[1] !== 0x61 || head[2] !== 0x73 || head[3] !== 0x6d) {
        throw new Error('This file is not a WebAssembly module (.wasm).');
    }
}

async function postWasm(path: string, token: string, file: File, version?: string): Promise<AppVersion> {
    await checkWasmFile(file);
    const form = new FormData();
    form.append('file', file);
    if (version) form.append('version', version);
    const res = await fetch(`${API_URL}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }));
        throw new ApiError(body.error || `Upload error ${res.status}`, res.status);
    }
    return res.json();
}

// uploadWasm sends a new WASM app's first module (.wasm). The platform's
// builder compiles it; the returned version is "building" until the build
// reports, and only a successful build can be deployed.
export function uploadWasm(token: string, appId: string, file: File): Promise<AppVersion> {
    return postWasm(`/api/v1/apps/${encodeURIComponent(appId)}/wasm`, token, file);
}

// uploadAsset uploads a public App Store image (icon or screenshot) and returns
// its hosted URL. Throws ApiError with status 501 when asset hosting is not
// configured, so the caller can fall back to pasting a URL.
export async function uploadAsset(token: string, appId: string, file: File, kind: 'icon' | 'screenshot'): Promise<string> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_URL}/api/v1/apps/${encodeURIComponent(appId)}/assets?kind=${kind}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({ error: res.statusText }));
        throw new ApiError(body.error || `Upload error ${res.status}`, res.status);
    }
    const body = await res.json();
    return body.url as string;
}

// ---------------------------------------------------------------------------
// Admin API (manager role required)
// ---------------------------------------------------------------------------

export function adminListApps(token: string, status?: string): Promise<App[]> {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return request<App[]>(`/api/v1/admin/apps${qs}`, token);
}

export function adminGetApp(token: string, id: string): Promise<App> {
    return request<App>(`/api/v1/admin/apps/${encodeURIComponent(id)}`, token);
}

export function adminDeployApp(token: string, id: string): Promise<App> {
    return request<App>(`/api/v1/admin/apps/${encodeURIComponent(id)}/deploy`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

export function adminUndeployApp(token: string, id: string): Promise<App> {
    return request<App>(`/api/v1/admin/apps/${encodeURIComponent(id)}/undeploy`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

export function adminGetDeploymentLogs(token: string, id: string): Promise<DeploymentLog[]> {
    return request<DeploymentLog[]>(`/api/v1/admin/apps/${encodeURIComponent(id)}/logs`, token);
}

export function adminEnclaveHealth(token: string, host: string, port: number, teeType: TeeType): Promise<{ status: string; error?: string }> {
    const qs = `host=${encodeURIComponent(host)}&port=${port}&tee_type=${teeType}`;
    return request<{ status: string; error?: string }>(`/api/v1/admin/enclave/health?${qs}`, token);
}

export function adminListEnclaveApps(token: string, host: string, port: number, teeType: TeeType): Promise<unknown> {
    const qs = `host=${encodeURIComponent(host)}&port=${port}&tee_type=${teeType}`;
    return request<unknown>(`/api/v1/admin/enclave/apps?${qs}`, token);
}

export function adminInspectEnclave(token: string, host: string, port: number, teeType: TeeType): Promise<{ mr_enclave?: string; mr_signer?: string; quote_type?: string }> {
    const qs = `host=${encodeURIComponent(host)}&port=${port}&tee_type=${teeType}`;
    return request<{ mr_enclave?: string; mr_signer?: string; quote_type?: string }>(`/api/v1/admin/enclave/inspect?${qs}`, token);
}

export function adminTriggerBuild(token: string, id: string): Promise<BuildJob> {
    return request<BuildJob>(`/api/v1/admin/apps/${encodeURIComponent(id)}/build`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

export function adminListBuilds(token: string, id: string): Promise<BuildJob[]> {
    return request<BuildJob[]>(`/api/v1/admin/apps/${encodeURIComponent(id)}/builds`, token);
}

export function listBuilds(token: string, id: string): Promise<BuildJob[]> {
    return request<BuildJob[]>(`/api/v1/apps/${encodeURIComponent(id)}/builds`, token);
}

export function retryBuild(token: string, id: string): Promise<BuildJob> {
    return request<BuildJob>(`/api/v1/apps/${encodeURIComponent(id)}/builds/retry`, token, {
        method: 'POST'
    });
}

// ---------------------------------------------------------------------------
// Attestation & Enclave API (app must be deployed)
// ---------------------------------------------------------------------------

export function attestApp(token: string, appId: string, challenge?: string): Promise<AttestationResult> {
    const qs = challenge ? `?challenge=${encodeURIComponent(challenge)}` : '';
    return request<AttestationResult>(`/api/v1/apps/${encodeURIComponent(appId)}/attest${qs}`, token);
}

export interface QuoteVerifyResult {
    success: boolean;
    status: string;
    teeType?: string;
    mrenclave?: string;
    mrsigner?: string;
    mrtd?: string;
    isvProdId?: number;
    isvSvn?: number;
    tcbDate?: string;
    advisoryIds?: string[];
    message?: string;
    error?: string;
}

export function verifyQuote(token: string, quoteBase64: string): Promise<QuoteVerifyResult> {
    return request<QuoteVerifyResult>('/api/v1/verify-quote', token, {
        method: 'POST',
        body: JSON.stringify({ quote: quoteBase64 })
    });
}

export async function sendToApp(token: string, appId: string, payload: unknown): Promise<unknown> {
    return request<unknown>(`/api/v1/apps/${encodeURIComponent(appId)}/send`, token, {
        method: 'POST',
        body: JSON.stringify(payload)
    });
}

export interface WitType {
    kind: string;
    element?: WitType;
    inner?: WitType;
    ok?: WitType;
    err?: WitType;
    fields?: { name: string; type: WitType }[];
    cases?: { name: string; type?: WitType }[];
    elements?: WitType[];
    names?: string[];
    default?: unknown;
}

export interface ParamSchema {
    name: string;
    type: WitType;
}

// x-privasys vendor metadata on a JSON-Schema property: render hints the
// portal uses for the native Configure/Manage tabs. Ignored by the WIT
// param conversion, so the API Test tab is unaffected.
export interface FieldMeta {
    secret?: boolean;
    label?: string;
    help?: string;
    placeholder?: string;                         // input placeholder
    details?: string;                             // long explanation, shown behind a "Details" toggle
    source?: { tool: string; select: string };   // dynamic enum from another tool
    accept?: string;                              // file-picker filter for a binary field, e.g. ".ml,.p7b"
}

export interface JsonSchemaProp {
    'type'?: string;
    'description'?: string;
    'enum'?: unknown[];
    'default'?: unknown;
    'minimum'?: number;
    'maximum'?: number;
    'pattern'?: string;
    'minLength'?: number;
    'maxLength'?: number;
    /** JSON Schema 2020-12: how the string value is encoded, e.g. "base64". */
    'contentEncoding'?: string;
    /** JSON Schema 2020-12: media type of the decoded bytes. Its presence is
     *  the cue to render a FILE PICKER instead of a text box; the wire format
     *  (a base64 string) is unchanged, so the CLI/MCP/agents are untouched. */
    'contentMediaType'?: string;
    'x-privasys'?: FieldMeta;
}

export interface JsonSchemaObject {
    type?: string;
    properties?: Record<string, JsonSchemaProp>;
    required?: string[];
}

// Progress contract for a long-running action: poll `tool` until `stateField`
// reaches a terminal value.
export interface ActionProgress {
    tool: string;
    stateField: string;
    progressField?: string;
    messageField?: string;
    terminal: { success: string[]; failure: string[] };
}

export type ToolRole = 'config' | 'action' | 'status' | 'inference';

export interface FunctionSchema {
    name: string;
    params: ParamSchema[];
    results: ParamSchema[];
    // Additive app-capabilities metadata (present for container apps whose
    // manifest tags tools). Everything is still invoked via rpcCall.
    role?: ToolRole;
    description?: string;
    input_schema?: JsonSchemaObject;
    x_privasys?: { progress?: ActionProgress; price?: PriceRule };
    // Attested per-call fee, stamped onto the schema by the enclave itself
    // from the app's MEASURED configuration (wasm apps, enclave >= v0.43).
    // Preferred over the manifest-sourced x_privasys.price when present.
    price?: PriceRule;
}

// Resolve a function's effective fee: the enclave-attested price wins over
// the container-manifest one.
export function effectivePrice(fn?: FunctionSchema): PriceRule | undefined {
    return fn?.price ?? fn?.x_privasys?.price;
}

// Developer-set per-call API fee (x-privasys.price). A flat `credits` fee is
// charged to the payer on a successful call; the owner is credited 85%, the
// platform keeps 15%. Absent / 0 credits = free.
export interface PriceRule {
    credits?: number;
    payer?: 'caller' | 'sponsor';
    sponsor_from?: string;
    free_for?: string[];
}

export interface InterfaceSchema {
    name: string;
    functions: FunctionSchema[];
}

// Owner-only configuration, declared in its own top-level manifest section
// (not a tool). Reuses the MCP field format; the portal renders it from here.
export interface ConfigureSection {
    endpoint?: string;       // container: HTTP path
    function?: string;       // wasm: WIT export name
    name?: string;           // RPC name the portal invokes to apply
    title?: string;          // owner-facing heading
    description?: string;    // owner-facing summary
    inputSchema?: JsonSchemaObject;
}

export interface AppSchema {
    name: string;
    hostname: string;
    functions: FunctionSchema[];
    interfaces: InterfaceSchema[];
    configure?: ConfigureSection;
}

// configComplete tells the control plane a successful configure just happened
// on the ENCLAVE (the call itself went over the sealed session, so mgmt never
// saw it). It is a latency shortcut only — the runtime's `configured` metric
// clears the Frozen badge on the next usage sweep regardless — but without it
// the badge outlives the configure by minutes, which reads as "it didn't
// work". Best-effort by design: swallow failures.
export async function configComplete(token: string, appId: string): Promise<void> {
    try {
        await request<unknown>(`/api/v1/apps/${encodeURIComponent(appId)}/config-complete`, token, { method: 'POST' });
    } catch {
        // The sweep will catch up.
    }
}

export async function getAppSchema(token: string, appId: string): Promise<AppSchema> {
    const resp = await request<{ status: string; schema: AppSchema }>(`/api/v1/apps/${encodeURIComponent(appId)}/schema`, token, undefined, { proxied: true });
    if (resp.status !== 'schema') {
        throw new ApiError((resp as unknown as { message?: string }).message || 'Failed to fetch schema', 500);
    }
    return resp.schema;
}

// rpcCall invokes an app tool over a wallet-attested sealed session DIRECT to
// the enclave (@privasys/app-call): real attestation, no control-plane body
// cap. The mgmt relay is DELETED — there is no fallback path; a sealed-channel
// failure (ceremony declined, relay down) surfaces to the caller, and an
// enclave answer surfaces as the app's verdict.
// The platform's own apps, which may receive the person's platform token: a
// fixed list held here, never decided by anything an app sends.
const FIRST_PARTY_APP_IDS = new Set([
    'e9de5530-41c3-471e-9566-c5c9a6d963bc', // platform-monitoring (production)
    '218bc492-9ac5-4e3e-b8c2-692ab93e046a'  // platform-monitoring (test)
]);

export async function rpcCall(token: string, appId: string, func: string, params: unknown, billingApproved?: string, onResponse?: (_status: number, _headers: Headers) => void): Promise<unknown> {
    // An app runs code the portal does not control, so it must never receive
    // the person's control-plane token, which carries their platform roles.
    // The runtime takes that token out of a request before the app sees it
    // (tdx-v0.2.141, wasm-v0.60.0), and the portal still sends it only where
    // the runtime cannot do without: the configure call, which it accepts
    // from the app's owner or an admin alone. Paid calls stay paused.
    //
    // GPU runtimes do so from tdx-gpu-v0.6.73. A GPU host on an older one
    // (imperial-london-1 ran tdx-gpu-v0.6.68 on 2026-12-03) must hold no app
    // and keep accepts_placements false until it is upgraded.
    const firstParty = FIRST_PARTY_APP_IDS.has(appId.toLowerCase());
    if (!firstParty && billingApproved) {
        throw new ApiError('Paid calls to apps from the portal are paused while the platform runtime is updated. Use the app itself, or the CLI.', 409);
    }
    const meta = await appCallTarget(token, appId);
    if (!meta?.host) {
        throw new ApiError('the app has no live hostname yet (not deployed, or mid-redeploy) — retry once it is running', 409);
    }
    try {
        const channel = await enclaveChannel(meta.host);
        const sendToken = firstParty || isConfigureCall(meta.manifest, func);
        let hdrRec: Record<string, string> = {};
        const data = await callApp({
            channel,
            appType: meta.type,
            appName: meta.name,
            tool: func,
            params,
            manifest: meta.manifest,
            bearer: sendToken ? token : undefined,
            allowPlatformToken: firstParty || (sendToken && 'configure'),
            billingApproved,
            onResponse: (_s, h) => { hdrRec = h; }
        });
        // Preserve the page contract: billing facts arrive as response
        // headers. The wasm runtime reports the charge in its envelope, so
        // synthesize the header from it when the transport carried none.
        const hdrs = new Headers(hdrRec);
        const charged = (data as { billing_charged?: unknown } | null)?.billing_charged;
        if (typeof charged === 'number' && !hdrs.has('X-Billing-Charged')) {
            hdrs.set('X-Billing-Charged', `${charged} credits`);
        }
        onResponse?.(200, hdrs);
        return data;
    } catch (e) {
        if (e instanceof AppCallError && e.status !== 0) {
            // The ENCLAVE answered: this is the app's verdict, not a
            // transport problem.
            const hdrs = new Headers();
            if (e.priceCredits !== undefined) hdrs.set('X-Billing-Price', `${e.priceCredits} credits`);
            onResponse?.(e.status, hdrs);
            throw new ApiError(e.message, e.status);
        }
        // Sealed channel unavailable (approval declined, relay down,
        // timeout): the next call asks app() again, which re-establishes it.
        const msg = e instanceof Error ? e.message : String(e);
        throw new ApiError(`sealed session to the app could not be established: ${msg}`, 0);
    }
}

// appCallTarget resolves what a direct call needs to know about an app — name,
// runtime, live hostname, manifest — cached once RESOLVED. A result without a
// hostname is deliberately NOT cached: an app can be mid-redeploy when the
// first call happens (hostname briefly absent), and caching that empty answer
// poisoned every later call on the page with "app is not deployed" until a
// full reload. Unresolved targets retry on the next call instead.
const appCallTargets = new Map<string, { name: string; type: string; host: string; manifest: AppManifest | null }>();
async function appCallTarget(token: string, appId: string): Promise<{ name: string; type: string; host: string; manifest: AppManifest | null } | null> {
    const hit = appCallTargets.get(appId);
    if (hit?.host) return hit;
    try {
        const app = await getApp(token, appId);
        let host = app.hostname ?? '';
        if (!host) {
            // The apps row's hostname is legacy: the current deploy flow no
            // longer writes it (mgmt's SetAppDeployment has no callers) and a
            // stop NULLs it, so a stopped-then-redeployed app has none even
            // while Running. The ACTIVE deployment is the source of truth.
            const deps = await listDeployments(token, appId);
            host = deps.find(d => d.status === 'active' && d.hostname)?.hostname ?? '';
        }
        const meta = {
            name: app.name,
            type: app.app_type,
            host,
            manifest: (app.container_mcp as AppManifest | undefined) ?? null
        };
        if (meta.host) appCallTargets.set(appId, meta);
        return meta;
    } catch {
        return null;
    }
}

// --- Relying parties (self-serve OIDC clients; api-fees plan §8) ---
// The account creates and manages its own OIDC clients; a billable client's
// sponsored-call fees and attribute-disclosure charges bind to this account.

export interface OAuthClient {
    client_id: string;
    client_name: string;
    rp_id: string;
    billable: boolean;
    redirect_uris: string[];
    required_attributes: string[];
    created_at?: string;
}

// The secret is returned ONLY at creation and never again.
export interface CreatedOAuthClient extends OAuthClient {
    client_secret: string;
}

export function listOAuthClients(token: string): Promise<OAuthClient[]> {
    return request<OAuthClient[]>('/api/v1/oauth-clients', token);
}

export function createOAuthClient(token: string, body: {
    client_name: string;
    redirect_uris: string[];
    required_attributes: string[];
    billable_rp: boolean;
    rp_id?: string;
}): Promise<CreatedOAuthClient> {
    return request<CreatedOAuthClient>('/api/v1/oauth-clients', token, { method: 'POST', body: JSON.stringify(body) });
}

export function updateOAuthClientBilling(token: string, clientId: string, body: { billable_rp: boolean; rp_id?: string }): Promise<{ client_id: string; billable: boolean; rp_id: string }> {
    return request(`/api/v1/oauth-clients/${encodeURIComponent(clientId)}/billing`, token, { method: 'PUT', body: JSON.stringify(body) });
}

// --- Personal access tokens (account-level, long-lived, revocable) ---
// Platform-wide: one token authenticates the caller against any Privasys app's
// API; usage bills to the token owner (per-caller metering).

export interface ApiKey {
    sid: string;
    label: string;
    created_at: number;
    expires_at: number;
}

// The full token is returned ONLY at creation and never again.
export interface CreatedApiKey extends ApiKey {
    token: string;
}

export function listAccountApiKeys(token: string): Promise<{ api_keys: ApiKey[] }> {
    return request('/api/v1/account/api-keys', token);
}

export function createAccountApiKey(token: string, label: string): Promise<CreatedApiKey> {
    return request('/api/v1/account/api-keys', token, {
        method: 'POST',
        body: JSON.stringify({ label })
    });
}

export function revokeAccountApiKey(token: string, sid: string): Promise<unknown> {
    return request(`/api/v1/account/api-keys/${encodeURIComponent(sid)}`, token, {
        method: 'DELETE'
    });
}

// ---------------------------------------------------------------------------
// MCP tools
// ---------------------------------------------------------------------------

export interface McpTool {
    name: string;
    description?: string;
    inputSchema?: {
        type?: string;
        properties?: Record<string, { type?: string; description?: string }>;
        required?: string[];
    };
}

export interface McpManifest {
    status: string;
    manifest: {
        name: string;
        tools: McpTool[];
    };
}

export function getAppMcp(token: string, appId: string): Promise<McpManifest> {
    return request<McpManifest>(`/api/v1/apps/${encodeURIComponent(appId)}/mcp`, token);
}

// ---------------------------------------------------------------------------
// User info
// ---------------------------------------------------------------------------

export interface UserInfo {
    sub: string;
    email: string;
    name: string;
    display_name: string;
    display_email: string;
    company_name: string;
    company_domain: string;
    is_individual: boolean;
    roles: string[];
    is_admin: boolean;
    account_id?: string;
    account_kind?: 'individual' | 'org';
    account_name?: string;
}

export function getUserInfo(token: string): Promise<UserInfo> {
    return request<UserInfo>('/api/v1/me', token);
}

export function updateProfile(token: string, profile: {
    company_name: string;
    company_domain: string;
    is_individual: boolean;
}): Promise<UserInfo> {
    return request<UserInfo>('/api/v1/me', token, {
        method: 'PUT',
        body: JSON.stringify(profile)
    });
}

// ---------------------------------------------------------------------------
// Platform admin settings (privasys-platform:admin role required)
// ---------------------------------------------------------------------------

export interface SettingEntry {
    key: string;
    value: string;
    masked: boolean;
    updated_by: string;
    updated_at: string;
}

export function adminGetSettings(token: string, group: string): Promise<SettingEntry[]> {
    return request<SettingEntry[]>(`/api/v1/admin/settings/${encodeURIComponent(group)}`, token);
}

export function adminUpdateSettings(token: string, group: string, settings: Record<string, string>): Promise<{ status: string }> {
    return request<{ status: string }>(`/api/v1/admin/settings/${encodeURIComponent(group)}`, token, {
        method: 'PUT',
        body: JSON.stringify({ settings })
    });
}

// ---------------------------------------------------------------------------
// Price book (admin role required). The credit-ledger owns the versioned
// book; publishing appends a complete new version (versions are immutable so
// historical usage stays reproducible).
// ---------------------------------------------------------------------------

export interface PricebookRule {
    resource: string;
    fixed_per_call: number;
    per_unit: number;
    divisor: number;
}

export interface PricebookVersionMeta {
    version: number;
    note: string;
    created_by: string;
    created_at: string;
}

export interface Pricebook {
    current_version: number;
    versions: PricebookVersionMeta[];
    rules: PricebookRule[];
}

export function adminGetPricing(token: string): Promise<Pricebook> {
    return request<Pricebook>('/api/v1/admin/pricing/', token);
}

export function adminPublishPricing(token: string, note: string, rules: PricebookRule[]): Promise<{ version: number }> {
    return request<{ version: number }>('/api/v1/admin/pricing/', token, {
        method: 'POST',
        body: JSON.stringify({ note, rules })
    });
}

// ---------------------------------------------------------------------------
// Enclave management (manager role required)
// ---------------------------------------------------------------------------

export function adminListEnclaves(token: string): Promise<Enclave[]> {
    return request<Enclave[]>('/api/v1/admin/enclaves/', token);
}

export function adminGetEnclave(token: string, id: string): Promise<Enclave> {
    return request<Enclave>(`/api/v1/admin/enclaves/${encodeURIComponent(id)}`, token);
}

export function adminEnclaveMeasurements(token: string, id: string): Promise<EnclaveMeasurements> {
    return request<EnclaveMeasurements>(`/api/v1/admin/enclaves/${encodeURIComponent(id)}/measurements`, token);
}

export function adminCreateEnclave(token: string, body: CreateEnclaveRequest): Promise<Enclave> {
    return request<Enclave>('/api/v1/admin/enclaves/', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function adminUpdateEnclave(token: string, id: string, body: CreateEnclaveRequest): Promise<Enclave> {
    return request<Enclave>(`/api/v1/admin/enclaves/${encodeURIComponent(id)}`, token, {
        method: 'PUT',
        body: JSON.stringify(body)
    });
}

export function adminDeleteEnclave(token: string, id: string): Promise<void> {
    return request<void>(`/api/v1/admin/enclaves/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

// adminListAppsOnEnclave lists the apps placed on one enclave (its deploying,
// starting and active deployments).
export function adminListAppsOnEnclave(token: string, id: string): Promise<EnclaveApp[]> {
    return request<EnclaveApp[]>(`/api/v1/admin/enclaves/${encodeURIComponent(id)}/apps`, token);
}

// adminReverifyOsRelease re-checks the enclave's current measurements against
// its linked Enclave OS release and returns the refreshed status. Used to
// correct a stale "measurements match" after a fleet MRENCLAVE rotation.
export function adminReverifyOsRelease(token: string, id: string): Promise<{ os_release_status?: string; os_release_tag?: string }> {
    return request<{ os_release_status?: string; os_release_tag?: string }>(
        `/api/v1/admin/enclaves/${encodeURIComponent(id)}/reverify-os-release`, token, { method: 'POST' });
}

// Cloud-region reference data (manager role): pre-fills enclave location
// metadata from provider + cloud zone.
export function adminListCloudProviders(token: string): Promise<{ providers: CloudProvider[]; meta: CloudRegionsMeta }> {
    return request<{ providers: CloudProvider[]; meta: CloudRegionsMeta }>('/api/v1/admin/cloud-regions/providers', token);
}

export function adminListCloudRegions(token: string, provider: string): Promise<{ regions: CloudRegion[] }> {
    return request<{ regions: CloudRegion[] }>(`/api/v1/admin/cloud-regions/?provider=${encodeURIComponent(provider)}`, token);
}

export function adminMatchCloudRegion(token: string, provider: string, zone: string): Promise<CloudRegion> {
    return request<CloudRegion>(`/api/v1/admin/cloud-regions/match?provider=${encodeURIComponent(provider)}&zone=${encodeURIComponent(zone)}`, token);
}

export function adminRefreshCloudRegions(token: string): Promise<{ providers: number; regions: number; meta: CloudRegionsMeta }> {
    return request<{ providers: number; regions: number; meta: CloudRegionsMeta }>('/api/v1/admin/cloud-regions/refresh', token, { method: 'POST' });
}

// ---------------------------------------------------------------------------
// Gateway admin (manager role required) — view of the L4 gateway route map
// ---------------------------------------------------------------------------

export interface GatewayRoute {
    sni: string;
    upstream: string;
    attestation_policy?: unknown;
}

export interface GatewayPoller {
    remote_addr: string;
    user_agent: string;
    last_seen_at: string;
    last_version: string;
    last_modified: boolean;
    poll_count: number;
}

export interface GatewayRoutesResponse {
    routes: GatewayRoute[];
    pollers: GatewayPoller[];
}

export function adminGatewayRoutes(token: string): Promise<GatewayRoutesResponse> {
    return request<GatewayRoutesResponse>('/api/v1/admin/gateways/routes', token);
}

// ---------------------------------------------------------------------------
// Versions API
// ---------------------------------------------------------------------------

export function listVersions(token: string, appId: string): Promise<AppVersion[]> {
    return request<AppVersion[]>(`/api/v1/apps/${encodeURIComponent(appId)}/versions`, token);
}

export function getVersion(token: string, appId: string, versionId: string): Promise<AppVersion> {
    return request<AppVersion>(`/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}`, token);
}

// listRegistryTags returns the deployable tags of a package app's container image
// repo (newest first), so the portal can offer upgrade targets without the user
// typing image refs. Empty for non-package apps.
export async function listRegistryTags(token: string, appId: string): Promise<string[]> {
    const res = await request<{ tags: string[] }>(`/api/v1/apps/${encodeURIComponent(appId)}/registry-tags`, token);
    return res.tags ?? [];
}

// ManifestStore is the optional "store" block of a privasys.json / manifest,
// used to pre-fill the create-flow Listing step.
export interface ManifestStore {
    tagline?: string;
    description?: string;
    category?: string;
    keywords?: string;
    icon_url?: string;
    screenshots?: string[];
    website_url?: string;
    support_email?: string;
    privacy_url?: string;
    tos_url?: string;
}

// previewManifest fetches the prospective source's privasys.json / org.privasys.manifest
// (before the app exists) and returns its App Store store block + tool count, so the
// create wizard can pre-fill the listing. Best-effort: empty when no manifest.
export async function previewManifest(token: string, body: { source_type: string; commit_url?: string; image?: string }): Promise<{ store: ManifestStore | null; toolCount: number }> {
    const res = await request<{ store: ManifestStore | null; tool_count: number }>('/api/v1/manifest-preview', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
    return { store: res.store, toolCount: res.tool_count ?? 0 };
}

// AppCommit is a recent github commit offered as an upgrade target.
export interface AppCommit {
    sha: string;
    message: string;
    author: string;
    date: string;
    verified: boolean; // GPG-signed (only signed commits are deployable)
}

// listAppCommits returns github commits newer than the app's deployed one, plus
// the repo (owner/repo) for building the commit URL. Empty for non-github apps.
export async function listAppCommits(token: string, appId: string): Promise<{ commits: AppCommit[]; ownerRepo: string }> {
    const res = await request<{ commits: AppCommit[]; current: string; owner_repo: string }>(`/api/v1/apps/${encodeURIComponent(appId)}/commits`, token);
    return { commits: res.commits ?? [], ownerRepo: res.owner_repo ?? '' };
}

// uploadVersionWasm sends a new version's module (.wasm) for an upload-source
// WASM app. The returned version is "building" until the builder reports.
export function uploadVersionWasm(token: string, appId: string, file: File, version?: string): Promise<AppVersion> {
    return postWasm(`/api/v1/apps/${encodeURIComponent(appId)}/versions/wasm`, token, file, version);
}

// Source-aware version create (the enclave-upgrade plan, A.1): the server
// branches on the app's source_type — pass commit_url (github), image (package),
// or channel (cloud_image), plus an optional version (vX.Y.Z semver).
export interface CreateVersionBody {
    commit_url?: string;
    image?: string;
    channel?: string;
    version?: string;
}

export function createVersion(token: string, appId: string, body: CreateVersionBody): Promise<AppVersion> {
    return request<AppVersion>(`/api/v1/apps/${encodeURIComponent(appId)}/versions`, token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

// Per-vault fan-out result for the upgrade control plane (stage/promote/revoke).
export interface VaultFanoutResult {
    staged?: number;
    promoted?: number;
    quorum?: number;
    vaults?: Array<{
        vault: string;
        ok: boolean;
        error?: string;
        pending_id?: number;
        policy_version?: number;
        pending?: unknown[];
    }>;
}

// stageProfile proposes the new measurement (enclave MRTD + image digest) that a
// later promote authorises. Owner/team-approver only. enclaveId is the target.
export function stageProfile(token: string, appId: string, versionId: string, enclaveId: string): Promise<VaultFanoutResult> {
    return request<VaultFanoutResult>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/stage`,
        token,
        { method: 'POST', body: JSON.stringify({ enclave_id: enclaveId }) }
    );
}

// listPending returns staged-but-unpromoted profiles + per-vault K-of-N progress.
export function listPending(token: string, appId: string, versionId: string): Promise<VaultFanoutResult> {
    return request<VaultFanoutResult>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/pending`,
        token
    );
}

// promoteProfile authorises the staged measurement so the vault releases the data
// key to the new version. Owner/team-approver only. `token` is normally the
// session bearer, but on a key with require_step_up it MUST be the
// operation-bound approval token from requestVaultApproval — mgmt forwards this
// bearer to the vault, which recomputes the binding before releasing the key.
export function promoteProfile(token: string, appId: string, versionId: string, pendingId = 0): Promise<VaultFanoutResult> {
    return request<VaultFanoutResult>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/promote`,
        token,
        { method: 'POST', body: JSON.stringify({ pending_id: pendingId }) }
    );
}

// ── Vault step-up approval (promote) ───────────────────────────────────────
// Production mints app data keys with an operation-bound WebAuthn condition on
// promote (VAULT_REQUIRE_STEPUP), so an ordinary session bearer is refused:
// "OidcStepUp: token amr [] does not satisfy required [webauthn]". The approval
// is a separate ceremony against the IdP, and its challenge IS the operation
// binding (handle + measurement digest + policy version + nonce + exp), so a
// verified assertion approves that exact promote and nothing else.

export interface VaultExportTarget {
    handle: string;
    endpoints: string[];
    threshold: number;
    mrenclave: string;
    attestation_server: string;
    require_step_up: boolean;
    // The audience the key's vaults accept; a step-up token must carry it.
    oidc_audience?: string;
    // Set when the key's vaults verify binding v2: the approval then names
    // these vaults, and the identities are relayed to privasys.id untouched
    // (the wallet checks each vault's quote).
    binding_version?: number;
    members?: string[];
    member_identities?: VaultMemberIdentity[];
    // The vault release the key's vaults run (a hint for the wallet).
    vault_release?: string;
}

// VaultMemberIdentity is a vault's own identity, as it reports it over its
// attested connection. Relayed, never interpreted here.
export interface VaultMemberIdentity {
    member_id: string;
    member_public_key: string;
    billing_id: string;
    mrenclave: string;
    quote_b64: string;
    capabilities?: string[];
}

// VaultApprovalV2 is what a binding-v2 approval of one operation needs: the
// operation, its key, the target it binds, the policy version it replaces,
// and the vaults it is for. The control plane computes all of it.
export interface VaultApprovalV2 {
    // update_policy_from also binds the policy it replaces (vaults that
    // list update-policy-from-v1).
    operation: 'promote' | 'update_policy' | 'update_policy_from';
    handle: string;
    // The bound value: the staged profile's digest for promote, the digest of
    // new_policy for update_policy.
    target: string;
    policy_version: number;
    members: string[];
    member_identities: VaultMemberIdentity[];
    // update_policy only: the exact JSON the vaults will receive.
    new_policy?: unknown;
    // update_policy_from only: the policy replaced, as the vaults return it.
    current_policy?: unknown;
    // The vault release the vaults run: relayed in the context as a hint.
    vault_release?: string;
    audience?: string;
}

// PolicyApprovalRequired is the control plane's 428 for a policy change on a
// binding-v2 key: approve `approval`, then send the same change again with
// approval.new_policy as `new_policy` and the approval token as the bearer.
export function policyApprovalRequired(e: unknown): VaultApprovalV2 | null {
    if (e instanceof ApiError && e.status === 428 && e.code === 'policy_approval_required') {
        const a = (e.body as { approval?: VaultApprovalV2 } | undefined)?.approval;
        if (a && a.new_policy !== undefined && (a.operation === 'update_policy'
            || (a.operation === 'update_policy_from' && a.current_policy !== undefined))) return a;
    }
    return null;
}

// vaultExportTarget reports the app's data-key handle and whether promoting on
// it needs a step-up approval.
export function vaultExportTarget(token: string, appId: string): Promise<VaultExportTarget> {
    return request<VaultExportTarget>(`/api/v1/apps/${encodeURIComponent(appId)}/vault-export-target`, token);
}

// pendingBinding pulls the operation-binding inputs for one staged profile out
// of a listPending response: the vault recomputes the binding from these, so
// they must come from the vault's own view, never from the client.
//
// profile and currentProfiles are for the approval card: the wallet recomputes
// the digest from profile and refuses a mismatch, while currentProfiles (the
// profiles that vault admits now) only ever add a "this changes" mark.
export function pendingBinding(pending: VaultFanoutResult, pendingId: number): {
    digest: string; policyVersion: number; profile?: unknown; currentProfiles?: unknown[];
} | null {
    for (const v of pending.vaults ?? []) {
        const current = (v as { current_profiles?: unknown }).current_profiles;
        for (const p of (v.pending ?? []) as Array<Record<string, unknown>>) {
            if (typeof p?.id === 'number' && p.id === pendingId && typeof p.profile_binding_digest === 'string') {
                return {
                    digest: p.profile_binding_digest,
                    policyVersion: typeof p.policy_version === 'number' ? p.policy_version : 0,
                    ...(p.profile && typeof p.profile === 'object' ? { profile: p.profile } : {}),
                    ...(Array.isArray(current) ? { currentProfiles: current } : {})
                };
            }
        }
    }
    return null;
}

export interface VaultApprovalStart {
    // The operation binding, base64url — the WebAuthn challenge, the poll key,
    // and what the wallet displays.
    challenge: string;
    // Ceremony page for a SYSTEM passkey. The portal cannot run WebAuthn itself:
    // the credential's RP is privasys.id, which is not a registrable suffix of
    // developer.privasys.org, so the browser would reject the assertion. The IdP
    // serves the ceremony same-origin instead, options handed over the URL
    // fragment so they never reach a server.
    ceremonyUrl: string;
}

// beginVaultApproval opens the ceremony: the IdP binds the operation, pushes the
// owner's wallet (where the credential usually lives), and returns the options.
export async function beginVaultApproval(
    idpOrigin: string,
    token: string,
    body: {
        // policy-update: a change to the key's policy on a key whose rule asks
        // for a v1 step-up (binds no measurement; privasys.id forces it empty).
        operation: 'promote' | 'policy-update';
        handle: string;
        measurement_digest: string;
        policy_version: number;
        ttl_seconds?: number;
        context?: Record<string, string>;
        // The aud of the approval token; the IdP defaults to privasys-platform.
        audience?: string;
    }
): Promise<VaultApprovalStart> {
    const res = await fetch(`${idpOrigin.replace(/\/$/, '')}/fido2/vault-approval/begin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ ttl_seconds: 240, ...body })
    });
    if (!res.ok) throw new Error(`approval could not be started (${res.status})`);
    const options = await res.json() as { publicKey?: { challenge?: string } };
    const challenge = options?.publicKey?.challenge;
    if (!challenge) throw new Error('approval could not be started: no challenge');
    const summary: Record<string, string> = {
        operation: body.operation,
        handle: body.handle,
        measurement: body.measurement_digest,
        ...(body.context ?? {})
    };
    const frag = b64url(JSON.stringify({ options, summary }));
    return { challenge, ceremonyUrl: `${idpOrigin.replace(/\/$/, '')}/fido2/vault-approval#${frag}` };
}

// VaultBindingV2 is a binding v2 as privasys.id returns it: every field of the
// text the vaults rebuild.
export interface VaultBindingV2 {
    members: string[];
    op: string;
    handle: string;
    target: string;
    policy_version: number;
    approver: string;
    holder_head: string;
    nonce: string;
    exp: number;
}

// bindingV2Text is the binding v2 text (members sorted, "-" for an empty
// target or holder head, no trailing newline). Its SHA-256 is the challenge.
export function bindingV2Text(b: VaultBindingV2): string {
    const members = [...b.members].sort();
    return [
        'privasys-vault-approval/v2', String(members.length), ...members,
        b.op, b.handle, b.target || '-', String(b.policy_version),
        b.approver, b.holder_head || '-', b.nonce, String(b.exp)
    ].join('\n');
}

async function sha256B64url(text: string): Promise<string> {
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    let bin = '';
    sum.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// beginVaultApprovalV2 opens a binding-v2 approval. privasys.id returns the
// binding it built (adding the approver, a nonce and an expiry); the portal
// rebuilds the text, checks it is the operation it asked for and that its
// digest is the challenge, so the owner is never asked to approve something
// else than what the vaults will check.
export async function beginVaultApprovalV2(
    idpOrigin: string,
    token: string,
    op: VaultApprovalV2,
    context?: Record<string, string>
): Promise<VaultApprovalStart> {
    const res = await fetch(`${idpOrigin.replace(/\/$/, '')}/fido2/vault-approval/begin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({
            binding_version: 2,
            ttl_seconds: 240,
            operation: op.operation,
            handle: op.handle,
            target: op.target,
            policy_version: op.policy_version,
            members: op.members,
            member_identities: op.member_identities,
            ...(op.operation !== 'promote' ? { new_policy: op.new_policy } : {}),
            ...(op.operation === 'update_policy_from' ? { current_policy: op.current_policy } : {}),
            ...(op.audience ? { audience: op.audience } : {}),
            // The release is a hint for the wallet, which checks its
            // MRENCLAVE itself; never part of the binding.
            ...(context || op.vault_release
                ? { context: { ...(context ?? {}), ...(op.vault_release ? { vault_release: op.vault_release } : {}) } }
                : {})
        })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(`approval could not be started (${res.status}${err.error ? `: ${err.error}` : ''})`);
    }
    const options = await res.json() as { publicKey?: { challenge?: string }; binding?: VaultBindingV2 };
    const challenge = options?.publicKey?.challenge;
    const b = options?.binding;
    if (!challenge || !b) throw new Error('approval could not be started: no binding');
    const asked = [...op.members].sort();
    const now = Math.floor(Date.now() / 1000);
    if (b.op !== op.operation || b.handle !== op.handle || b.target !== (op.target || '-')
        || b.policy_version !== op.policy_version || b.holder_head !== '-'
        // The vaults take at most 600 s; 60 s of clock skew on top.
        || !b.approver.startsWith('oidc:') || b.exp > now + 600 + 60
        || [...b.members].sort().join(',') !== asked.join(',')) {
        throw new Error('approval refused: privasys.id returned another operation than the one asked');
    }
    if (await sha256B64url(bindingV2Text(b)) !== challenge) {
        throw new Error('approval refused: the challenge is not the digest of the binding');
    }
    const summary: Record<string, string> = {
        operation: op.operation,
        handle: op.handle,
        measurement: op.target,
        ...(context ?? {})
    };
    const frag = b64url(JSON.stringify({ options, summary }));
    return { challenge, ceremonyUrl: `${idpOrigin.replace(/\/$/, '')}/fido2/vault-approval#${frag}` };
}

// pollVaultApproval returns the operation-bound token once the approver has
// confirmed, or null while still pending. Owner-scoped and single-use server
// side, so a poll that returns a token consumes it.
export async function pollVaultApproval(idpOrigin: string, token: string, challenge: string): Promise<string | null> {
    const res = await fetch(
        `${idpOrigin.replace(/\/$/, '')}/fido2/vault-approval/token?challenge=${encodeURIComponent(challenge)}`,
        { headers: { Authorization: `Bearer ${token}` } }
    );
    if (res.status === 202) return null;
    if (!res.ok) throw new Error(`approval poll failed (${res.status})`);
    const data = await res.json() as { access_token?: string };
    return data.access_token ?? null;
}

// b64url encodes UTF-8 text the way the ceremony page decodes it (base64url, no
// padding), matching the CLI's fragment format.
function b64url(s: string): string {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// revokeProfile drops a staged-but-unpromoted profile.
export function revokeProfile(token: string, appId: string, versionId: string, pendingId = 0): Promise<VaultFanoutResult> {
    return request<VaultFanoutResult>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/revoke`,
        token,
        { method: 'POST', body: JSON.stringify({ pending_id: pendingId }) }
    );
}

// setAutoMigrate flips the owner's auto-rolling opt-in: with it on, the app's
// data key follows platform runtime updates (new enclave measurement, app
// code unchanged) without a fresh owner approval. Owner-only; applied to the
// live vault policy before the flag is recorded.
export interface KeyApproval {
    handle: string;
    policy_version: number;
    // Operations a person may perform on the key with no approval.
    without_approval: string[];
    // Operations whose approval is not tied to the operation itself.
    approval_not_bound: string[];
    // The owner can add the approvals in one tap (addKeyApprovals): only on
    // vaults that verify binding v2.
    can_add_approvals?: boolean;
}

// addKeyApprovals makes every change to the app key ask for a wallet approval
// bound to it. The first call fails with policyApprovalRequired; the second
// carries the approved policy and the approval token.
export function addKeyApprovals(token: string, appId: string, newPolicy?: unknown): Promise<{ changed: boolean }> {
    return request<{ changed: boolean }>(
        `/api/v1/apps/${encodeURIComponent(appId)}/key/approval`,
        token,
        { method: 'POST', body: JSON.stringify(newPolicy !== undefined ? { new_policy: newPolicy } : {}) }
    );
}

// getKeyApproval reads the app key's policy with the owner's own token and
// lists the operations that ask for no approval.
export function getKeyApproval(token: string, appId: string): Promise<KeyApproval> {
    return request<KeyApproval>(`/api/v1/apps/${encodeURIComponent(appId)}/key/approval`, token);
}

// On a binding-v2 key the first call fails with policyApprovalRequired; the
// second carries the approved policy as `newPolicy` and the approval token as
// `token`.
export function setAutoMigrate(token: string, appId: string, enabled: boolean, newPolicy?: unknown): Promise<App> {
    return request<App>(
        `/api/v1/apps/${encodeURIComponent(appId)}/auto-migrate`,
        token,
        { method: 'PATCH', body: JSON.stringify({ auto_migrate: enabled, ...(newPolicy !== undefined ? { new_policy: newPolicy } : {}) }) }
    );
}

// rotateKey rotates the vault-backed volume KEK online (no data re-encryption).
export function rotateKey(token: string, appId: string, versionId: string, enclaveId: string): Promise<Record<string, unknown>> {
    return request<Record<string, unknown>>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/rotate-key`,
        token,
        { method: 'POST', body: JSON.stringify({ enclave_id: enclaveId }) }
    );
}

export function adminReviewVersion(token: string, appId: string, versionId: string, decision: 'approve' | 'reject'): Promise<AppVersion> {
    return request<AppVersion>(`/api/v1/admin/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/review`, token, {
        method: 'POST',
        body: JSON.stringify({ decision })
    });
}

export function adminBuildVersion(token: string, appId: string, versionId: string): Promise<BuildJob> {
    return request<BuildJob>(`/api/v1/admin/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/build`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

// Developer-platform seen user (from management-service seen_users table).
// NOTE: PII (email/name) lives here, NOT in the IdP.
export interface AdminUser {
    sub: string;
    email: string;
    name: string;
    display_name?: string;
    display_email?: string;
    company_name?: string;
    company_domain?: string;
    is_individual: boolean;
    first_seen_at: string;
    app_count: number;
    /** Name and email come from a team they were added to, not from their own sign-in. */
    identity_from_team?: boolean;
    /** Roles on accounts and apps. Missing from a control plane that does not send them yet. */
    places?: AdminUserPlace[];
}

export interface AdminUserPlace {
    kind: 'account' | 'app' | 'support';
    id: string;
    name: string;
    role: string;
    /** Their own account or app: the role gives nothing of anyone else's. */
    own: boolean;
    personal?: boolean;
}

export function adminListUsers(token: string): Promise<AdminUser[]> {
    return request<AdminUser[]>('/api/v1/admin/users', token);
}

export function adminDeleteUser(token: string, sub: string): Promise<void> {
    return request<void>(`/api/v1/admin/users/${encodeURIComponent(sub)}`, token, {
        method: 'DELETE'
    });
}

export interface AdminGrantCreditsResponse {
    account_id: string;
    credits: number;
    balance: number;
}

/** Grant free platform credits (ledger units; 1,000,000 = £1) to the account
 *  owned by `sub`. Manager role required. */
export function adminGrantUserCredits(token: string, sub: string, credits: number, reason?: string): Promise<AdminGrantCreditsResponse> {
    return request<AdminGrantCreditsResponse>(`/api/v1/admin/users/${encodeURIComponent(sub)}/credits`, token, {
        method: 'POST',
        body: JSON.stringify(reason ? { credits, reason } : { credits })
    });
}

// ---------------------------------------------------------------------------
// Deployments API
// ---------------------------------------------------------------------------

export function listDeployments(token: string, appId: string): Promise<AppDeployment[]> {
    return request<AppDeployment[]>(`/api/v1/apps/${encodeURIComponent(appId)}/deployments`, token);
}

/** Take the app's past deployments off its list. The control plane keeps the records. */
export function clearDeployments(token: string, appId: string): Promise<{ cleared: number }> {
    return request<{ cleared: number }>(`/api/v1/apps/${encodeURIComponent(appId)}/deployments`, token, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Per-app team API (owners)
// ---------------------------------------------------------------------------

export interface AppOwner {
    sub: string;
    email: string;
    name: string;
    added_at: string;
    added_by: string;
}

export interface AppTeam {
    owners: AppOwner[];
    creator_sub: string;
}

export function listAppOwners(token: string, appId: string): Promise<AppTeam> {
    return request<AppTeam>(`/api/v1/apps/${encodeURIComponent(appId)}/owners`, token);
}

export function addAppOwner(token: string, appId: string, owner: { sub: string; email?: string; name?: string }): Promise<AppTeam> {
    return request<AppTeam>(`/api/v1/apps/${encodeURIComponent(appId)}/owners`, token, {
        method: 'POST',
        body: JSON.stringify(owner)
    });
}

export function removeAppOwner(token: string, appId: string, sub: string): Promise<AppTeam> {
    return request<AppTeam>(
        `/api/v1/apps/${encodeURIComponent(appId)}/owners/${encodeURIComponent(sub)}`,
        token,
        { method: 'DELETE' }
    );
}

// ---------------------------------------------------------------------------
// Per-app support team (the people the app's monitor alerts, with no app rights)
// ---------------------------------------------------------------------------

export type SupportRole = 'support-admin' | 'support-member' | 'support-viewer';

export interface AppSupportMember {
    sub: string;
    email: string;
    name: string;
    role: SupportRole;
    added_at: string;
    added_by: string;
}

export function listAppSupportTeam(token: string, appId: string): Promise<{ members: AppSupportMember[] }> {
    return request<{ members: AppSupportMember[] }>(`/api/v1/apps/${encodeURIComponent(appId)}/support-team`, token);
}

export function upsertAppSupportMember(
    token: string,
    appId: string,
    member: { sub: string; role: SupportRole; email?: string; name?: string }
): Promise<{ members: AppSupportMember[]; /** They have no Privasys ID account, so they hold no role. */ no_account?: boolean }> {
    return request<{ members: AppSupportMember[]; no_account?: boolean }>(`/api/v1/apps/${encodeURIComponent(appId)}/support-team`, token, {
        method: 'POST',
        body: JSON.stringify(member)
    });
}

export function removeAppSupportMember(token: string, appId: string, sub: string): Promise<{ members: AppSupportMember[] }> {
    return request<{ members: AppSupportMember[] }>(
        `/api/v1/apps/${encodeURIComponent(appId)}/support-team/${encodeURIComponent(sub)}`,
        token,
        { method: 'DELETE' }
    );
}

// ---------------------------------------------------------------------------
// Account & team API (the billing/ownership boundary above apps)
// ---------------------------------------------------------------------------

export type AccountRole = 'admin' | 'billing' | 'member';

export interface Account {
    id: string;
    kind: 'individual' | 'org';
    name: string;
    domain: string;
    /** The account's short name in public addresses: status.privasys.org/@/<slug>/. */
    slug?: string;
    owner_sub: string;
    created_at: string;
    updated_at: string;
}

export interface AccountMember {
    sub: string;
    email: string;
    name: string;
    role: AccountRole;
    added_by: string;
    added_at: string;
}

export interface AccountView {
    account: Account;
    role: AccountRole | '';
    members: AccountMember[];
}

export function getAccount(token: string): Promise<AccountView> {
    return request<AccountView>('/api/v1/account', token);
}

export function updateAccount(
    token: string,
    patch: { kind?: 'individual' | 'org'; name?: string; domain?: string; slug?: string }
): Promise<{ account: Account }> {
    return request<{ account: Account }>('/api/v1/account', token, {
        method: 'PATCH',
        body: JSON.stringify(patch)
    });
}

export function listAccountMembers(token: string): Promise<{ members: AccountMember[]; owner_sub: string }> {
    return request<{ members: AccountMember[]; owner_sub: string }>('/api/v1/account/members', token);
}

export function addAccountMember(
    token: string,
    member: { sub: string; email?: string; name?: string; role?: AccountRole }
): Promise<{ members: AccountMember[] }> {
    return request<{ members: AccountMember[] }>('/api/v1/account/members', token, {
        method: 'POST',
        body: JSON.stringify(member)
    });
}

export function updateAccountMember(
    token: string,
    sub: string,
    role: AccountRole
): Promise<{ members: AccountMember[] }> {
    return request<{ members: AccountMember[] }>(
        `/api/v1/account/members/${encodeURIComponent(sub)}`,
        token,
        { method: 'PATCH', body: JSON.stringify({ role }) }
    );
}

export function removeAccountMember(token: string, sub: string): Promise<{ members: AccountMember[] }> {
    return request<{ members: AccountMember[] }>(
        `/api/v1/account/members/${encodeURIComponent(sub)}`,
        token,
        { method: 'DELETE' }
    );
}

// --- Billing (read-only views proxied from the credit-ledger service) ---

export interface BillingBalance {
    account_id: string;
    /** The general balance. Pot credits never count toward it. */
    balance: number;
    frozen: boolean;
    updated_at: string;
    /** Unexpired credits spendable on one app only. */
    pots?: CreditPot[];
}

/** Credits spendable only on what one app serves (inference by default), until expires_at. */
export interface CreditPot {
    id: string;
    scope_app_id: string;
    resource_prefix: string;
    granted: number;
    balance: number;
    expires_at: string;
    reason?: string;
    app_name?: string;
    app_host?: string;
}

export interface BillingUsageResource {
    resource: string;
    quantity: number;
    calls: number;
    credits: number;
}

export interface BillingUsage {
    by_resource: BillingUsageResource[];
    total_credits: number;
    since: string;
}

export interface BillingLedgerEntry {
    id: number;
    account_id: string;
    ts: string;
    kind: 'grant' | 'usage' | 'topup' | 'adjustment';
    credits: number;
    reason: string;
    ref: string;
    /** Set on a row that grows as the same thing is billed at one price (a
     *  container at one size, a volume at one size): what it covers so far. */
    period_start?: string;
    period_end?: string;
    app_id?: string;
    lines?: BillingUsageResource[];
}

export interface BillingLedger {
    entries: BillingLedgerEntry[];
}

/** Spend and credits summed over one day, week or month (UTC). A row that
 *  spans several periods is shared out by the time it covers in each. */
export interface BillingLedgerPeriod {
    start: string;
    end: string;
    spent: number;
    added: number;
    removed: number;
    by_reason: Record<string, number>;
    /** Spent per app id, or "-" + resource for usage about no app (volumes, backups, instances). */
    by_app: Record<string, number>;
}

export interface BillingLedgerExport {
    entries: BillingLedgerEntry[];
    /** More rows exist than one export returns (100,000). */
    truncated: boolean;
}

/** Every ledger row in [from, to), at most 400 days, for a download. */
export function getBillingLedgerExport(token: string, from: Date, to: Date): Promise<BillingResult<BillingLedgerExport>> {
    const q = `from=${encodeURIComponent(from.toISOString().replace(/\.\d{3}Z$/, 'Z'))}&to=${encodeURIComponent(to.toISOString().replace(/\.\d{3}Z$/, 'Z'))}`;
    return billingRequest<BillingLedgerExport>(`/api/v1/billing/ledger/export?${q}`, token);
}

export type BillingPeriodUnit = 'day' | 'week' | 'month';

export interface BillingLedgerPeriods {
    unit: BillingPeriodUnit;
    periods: BillingLedgerPeriod[];
}

export function getBillingLedgerPeriods(token: string, unit: BillingPeriodUnit, count: number): Promise<BillingResult<BillingLedgerPeriods>> {
    return billingRequest<BillingLedgerPeriods>(`/api/v1/billing/ledger/periods?unit=${unit}&count=${count}`, token);
}

// The management-service wraps ledger payloads as {enabled, data?}. When the
// ledger is not configured, enabled is false and data is absent.
interface BillingEnvelope<T> {
    enabled: boolean;
    data?: T;
}

export interface BillingResult<T> {
    enabled: boolean;
    data: T | null;
}

async function billingRequest<T>(path: string, token: string): Promise<BillingResult<T>> {
    const env = await request<BillingEnvelope<T>>(path, token);
    return { enabled: env.enabled, data: env.data ?? null };
}

export function getBillingBalance(token: string): Promise<BillingResult<BillingBalance>> {
    return billingRequest<BillingBalance>('/api/v1/billing/balance', token);
}

export function getBillingUsage(token: string, since?: string): Promise<BillingResult<BillingUsage>> {
    const q = since ? `?since=${encodeURIComponent(since)}` : '';
    return billingRequest<BillingUsage>(`/api/v1/billing/usage${q}`, token);
}

export function getBillingLedger(token: string, limit?: number): Promise<BillingResult<BillingLedger>> {
    const q = limit ? `?limit=${limit}` : '';
    return billingRequest<BillingLedger>(`/api/v1/billing/ledger${q}`, token);
}

// --- Billing (Stripe membership + pre-paid credit deposits) ---

export interface BillingSubscription {
    enabled: boolean;
    subscription_status: string;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
    active: boolean;
}

// getBillingSubscription returns the account's membership state. When Stripe is
// not configured the management-service returns {enabled:false} only.
export async function getBillingSubscription(token: string): Promise<BillingSubscription> {
    const res = await request<Partial<BillingSubscription> & { enabled: boolean }>(
        '/api/v1/billing/subscription',
        token
    );
    return {
        enabled: res.enabled,
        subscription_status: res.subscription_status ?? '',
        current_period_end: res.current_period_end ?? null,
        cancel_at_period_end: res.cancel_at_period_end ?? false,
        active: res.active ?? false
    };
}

interface CheckoutResponse {
    enabled: boolean;
    url?: string;
}

// startMembershipCheckout returns a Stripe Checkout URL for the annual
// membership subscription, or null when billing is disabled.
export async function startMembershipCheckout(token: string): Promise<string | null> {
    const res = await request<CheckoutResponse>('/api/v1/billing/checkout/membership', token, {
        method: 'POST'
    });
    return res.url ?? null;
}

// startCreditsCheckout returns a Stripe Checkout URL for a customer-chosen
// pre-paid credit deposit, or null when billing is disabled.
export async function startCreditsCheckout(token: string): Promise<string | null> {
    const res = await request<CheckoutResponse>('/api/v1/billing/checkout/credits', token, {
        method: 'POST'
    });
    return res.url ?? null;
}

// openBillingPortal returns a Stripe Customer Portal URL for managing the
// subscription, payment methods and invoices, or null when billing is disabled.
export async function openBillingPortal(token: string): Promise<string | null> {
    const res = await request<CheckoutResponse>('/api/v1/billing/portal', token, {
        method: 'POST'
    });
    return res.url ?? null;
}

export interface RedeemResponse {
    enabled: boolean;
    code: string;
    credits: number;
    already_redeemed: boolean;
    balance: BillingBalance;
    /** Set when the code funded a pot for one app. */
    pot?: { credits: number; app_id: string; app_name?: string; app_host?: string; expires_at: string };
    platform_credits?: number;
}

/** Redeem a promo code (e.g. WELCOME-JUNE-2026) for free platform credits. */
export async function redeemPromoCode(token: string, code: string): Promise<RedeemResponse> {
    return request<RedeemResponse>('/api/v1/billing/redeem', token, {
        method: 'POST',
        body: JSON.stringify({ code })
    });
}

/**
 * A credit code. With scope_app_id its credits fund a pot spendable only on
 * what that app serves (inference by default) until credits_expire_at, and
 * platform_credits go to the general balance beside it.
 */
export interface PromoCode {
    code: string;
    credits: number;
    description: string;
    active: boolean;
    expires_at: string | null;
    max_redemptions: number | null;
    redemption_count: number;
    created_by: string;
    created_at: string;
    scope_app_id?: string;
    resource_prefix?: string;
    credits_expire_at?: string;
    platform_credits: number;
}

export interface NewPromoCode {
    code: string;
    credits: number;
    description?: string;
    expires_at?: string;
    max_redemptions?: number;
    scope_app_id?: string;
    credits_expire_at?: string;
    platform_credits?: number;
}

export async function adminListPromoCodes(token: string): Promise<PromoCode[]> {
    const res = await request<{ codes: PromoCode[] }>('/api/v1/admin/promo-codes', token);
    return res.codes ?? [];
}

// A refund or donation of a person's money balance, opened when they delete
// their account (or ask for their refund early). No money leaves before a
// platform manager approves it in the back office.
export interface RefundCase {
    id: string;
    account_id: string;
    account_name?: string;
    reason: 'deletion' | 'refund_now';
    destination: 'refund' | 'donation';
    amount_pence: number;
    currency: string;
    status: 'awaiting_approval' | 'refunded' | 'failed' | 'rejected' | 'donated';
    paid_pence: number;
    provider_refs?: string;
    note?: string;
    created_at: string;
    decided_by?: string;
    decided_at?: string;
}

export interface RefundCasesResponse {
    cases: RefundCase[];
    donations: { year: number; total_pence: number; cases: number };
}

export function adminListRefundCases(token: string, status?: string): Promise<RefundCasesResponse> {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return request<RefundCasesResponse>(`/api/v1/admin/refund-cases${q}`, token);
}

export function adminDecideRefundCase(token: string, id: string, action: 'approve' | 'reject' | 'mark-paid', note?: string): Promise<RefundCase> {
    return request<RefundCase>(`/api/v1/admin/refund-cases/${encodeURIComponent(id)}/${action}`, token, {
        method: 'POST',
        body: JSON.stringify({ note: note ?? '' })
    });
}

export function adminCreatePromoCode(token: string, body: NewPromoCode): Promise<{ code: string }> {
    return request<{ code: string }>('/api/v1/admin/promo-codes', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

// DeployLocation is an adopter-facing deploy target: a place (cloud region)
// rather than a specific enclave. The management-service picks a compatible
// enclave in the chosen location at deploy time.
export interface DeployLocation {
    code: string;      // e.g. "europe-west9" — sent as `location` in the deploy body
    label: string;     // e.g. "Paris, France"
    tee_type: string;  // e.g. "tdx" | "sgx"
    provider: string;  // e.g. "OVHcloud"
}

// listDeployLocations returns the locations an adopter may deploy this app to
// (filtered server-side by the app's TEE type and image compatibility).
export async function listDeployLocations(token: string, appId: string): Promise<DeployLocation[]> {
    const res = await request<{ locations: DeployLocation[] }>(
        `/api/v1/apps/${encodeURIComponent(appId)}/deploy-locations`, token);
    return res.locations ?? [];
}

/**
 * Deploy a built version to a location. The browser POSTs a tiny
 * `{location, instance_size?}` payload; the management-service service
 * account picks a compatible enclave in that location and performs the actual
 * `wasm_load` / `container_load` against it over RA-TLS. The wallet
 * sealed-relay is reserved for runtime API calls (e.g. `@config-api`) that
 * carry user identity / secrets — deploys themselves never touch it.
 * `instanceSize` (container apps) picks the Confidential-* size for THIS
 * deployment; omitted, the server defaults to the app's instance_size.
 * Validated server-side. (An admin may still target a specific enclave via
 * `enclave_id`; adopters send a location.)
 * A deploy that would end the app's stored data is refused with the code
 * `stored_data_lost`; `acceptDataLoss` is the owner's answer to that question.
 */
export function deployDirect(
    token: string,
    appId: string,
    versionId: string,
    location: string,
    instanceSize?: string,
    opts?: { tenancy?: 'mutualised' | 'dedicated'; instanceId?: string; storageGB?: number; acceptDataLoss?: boolean }
): Promise<AppDeployment> {
    // Deploying onto an owned dedicated instance (opts.instanceId) implies
    // dedicated tenancy and needs no location; otherwise a location selects a
    // mutualised host (Phase 6). storageGB sizes the app's volume on FIRST
    // deploy only (1 GB default; an existing volume keeps its size).
    const body: { location?: string; instance_size?: string; tenancy?: string; instance_id?: string; storage_gb?: number } = {};
    if (opts?.instanceId) body.instance_id = opts.instanceId;
    else body.location = location;
    if (instanceSize) body.instance_size = instanceSize;
    if (opts?.tenancy) body.tenancy = opts.tenancy;
    if (opts?.storageGB && opts.storageGB > 0) body.storage_gb = opts.storageGB;
    return request<AppDeployment>(
        `/api/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/deploy${opts?.acceptDataLoss ? '?accept_data_loss=true' : ''}`,
        token,
        { method: 'POST', body: JSON.stringify(body) }
    );
}

// --- Dedicated instances (Phase 6) --------------------------------------

export interface Instance {
    id: string;
    name: string;
    shape: string;
    size: string;
    location: string;
    state: 'provisioning' | 'starting' | 'running' | 'stopped' | 'deleting' | 'deleted' | 'error' | string;
    host?: string;
    port: number;
    app_count: number;
    tenancy: string;
    created_at: string;
    updated_at: string;
}

// --- First-class volumes: encrypted storage owned independently of apps ---

export interface Volume {
    id: string;
    app_id?: string;
    app_name?: string;
    name: string;
    lv_name: string;
    size_gb: number;
    provider: string;
    region: string;
    status: string;
    attached: boolean;
    used_mb?: number;
    avail_mb?: number;
    usage_error?: string;
    place?: Place;
    rate?: StorageRate;
    created_at: string;
    updated_at: string;
}

export async function listVolumes(token: string): Promise<Volume[]> {
    const res = await request<{ volumes: Volume[] }>('/api/v1/volumes', token);
    return res.volumes ?? [];
}

export function getVolume(token: string, id: string): Promise<Volume> {
    return request<Volume>(`/api/v1/volumes/${encodeURIComponent(id)}`, token);
}

export function resizeVolume(token: string, id: string, sizeGB: number): Promise<Volume> {
    return request<Volume>(`/api/v1/volumes/${encodeURIComponent(id)}/resize`, token, {
        method: 'POST',
        body: JSON.stringify({ size_gb: sizeGB })
    });
}

export function deleteVolume(token: string, id: string): Promise<{ status: string }> {
    return request<{ status: string }>(`/api/v1/volumes/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

// --- Backups (BYOK container apps) ---
// The enclave running the app backs its volume up to immutable object storage,
// encrypted under the app key its owner holds. Errors carry a `code`
// (byok_required, not_configured, not_running, moving, busy, app_exists,
// snapshot_not_found, restore_point_incomplete, restore_point_unchecked,
// not_found): read it with apiErrorCode.

export interface BackupOptions {
    available: boolean;
    access_available: boolean;
    redundancy: { id: 'region' | 'zones'; label: string; location: string; credits_per_gb_hour: number; gbp_per_gb_month: number }[];
    retention: { id: string; label: string; description: string }[];
    intervals: { id: string; label: string }[];
}

export interface BackupSnapshot {
    id: string;
    start_time: string;
    end_time: string;
    size_bytes: number;
    files: number;
    // Only a complete point can be restored; an unchecked one is from before
    // this was recorded. Absent on an older control plane.
    state?: 'complete' | 'incomplete' | 'unchecked';
    retention?: string[];
    description?: string; // scheduled | manual
}

export interface BackupCatalog {
    snapshots: BackupSnapshot[];
    stored_bytes?: number;
    updated_at?: string;
}

export interface BackupJob {
    id: string;
    state: 'running' | 'succeeded' | 'failed';
    started_at: string;
    finished_at?: string;
    error?: string;
    snapshot?: { id?: string };
}

export interface BackupMove {
    state: 'running' | 'succeeded' | 'failed';
    from: string;
    to: string;
    copied_bytes: number;
    total_bytes: number;
    started_at: string;
    finished_at?: string;
    error?: string;
}

export interface BackupPolicy {
    enabled: boolean;
    interval: string;
    interval_minutes: number;
    retention: string;
    redundancy: string;
    updated_at?: string;
    last_run_at?: string | null;
    next_run_at?: string | null;
    job?: BackupJob | null;
    move?: BackupMove | null;
}

export interface BackupSet {
    app_id: string;
    app_name: string;
    app_deleted_at?: string;
    snapshots: number;
    stored_bytes?: number;
    redundancy?: string; // region | zones: where it is stored
    updated_at: string;
}

// billableBackupGB is the stored size the backups bill on: whole GB, rounded up.
export function billableBackupGB(storedBytes?: number): number {
    return storedBytes && storedBytes > 0 ? Math.ceil(storedBytes / 1e9) : 0;
}

// backupMonthlyGBP is what stored backups cost a month where they are stored;
// null when that location has no price on this platform.
export function backupMonthlyGBP(options: BackupOptions, redundancy: string | undefined, storedBytes?: number): number | null {
    const r = options.redundancy.find(o => o.id === (redundancy || 'region'));
    return r ? billableBackupGB(storedBytes) * r.gbp_per_gb_month : null;
}

let backupOptionsCache: Promise<BackupOptions> | null = null;

// getBackupOptions is fetched once per page load: it only changes when the
// platform is reconfigured.
export function getBackupOptions(token: string): Promise<BackupOptions> {
    if (!backupOptionsCache) {
        backupOptionsCache = request<BackupOptions>('/api/v1/backups/options', token).catch(e => {
            backupOptionsCache = null;
            throw e;
        });
    }
    return backupOptionsCache;
}

export function listAppBackups(token: string, appId: string): Promise<BackupCatalog> {
    return request<BackupCatalog>(`/api/v1/apps/${encodeURIComponent(appId)}/backups`, token);
}

export function getBackupPolicy(token: string, appId: string): Promise<BackupPolicy> {
    return request<BackupPolicy>(`/api/v1/apps/${encodeURIComponent(appId)}/backups/policy`, token);
}

export function setBackupPolicy(token: string, appId: string, body: { interval: string; retention: string; redundancy: string }): Promise<BackupPolicy & { applied?: boolean; warning?: string }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/backups/policy`, token, {
        method: 'PUT',
        body: JSON.stringify(body)
    });
}

export function startBackup(token: string, appId: string): Promise<{ job: BackupJob }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/backups`, token, { method: 'POST' });
}

// restoreApp redeploys the app onto a restore point, all on the server: it
// stops the deployment and deletes the volume first when there is one.
export function restoreApp(token: string, appId: string, body: { snapshot_id: string; accept_unchecked?: boolean; enclave_id?: string; version_id?: string }): Promise<{ deployment: AppDeployment; snapshot_id: string; snapshot_time?: string }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/restore`, token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export async function listBackupSets(token: string): Promise<BackupSet[]> {
    const res = await request<{ backups: BackupSet[] }>('/api/v1/backups', token);
    return res.backups ?? [];
}

export function getBackupSet(token: string, appId: string): Promise<BackupCatalog & { app_id: string; app_name: string; app_deleted_at?: string }> {
    return request(`/api/v1/backups/${encodeURIComponent(appId)}`, token);
}

// Last-resort access: read-only S3 keys limited to the app's own backups, so
// its owner can restore with stock kopia and the key they hold. The secret is
// returned once, by create. `scope` picks the live-app route or the kept-set
// route (a deleted app's backups).
export interface BackupAccess {
    exists: boolean;
    access_key_id?: string;
    secret_access_key?: string;
    created_at?: string;
    endpoint?: string;
    region?: string;
    bucket?: string;
    prefix?: string;
}

export type BackupAccessScope = 'app' | 'set';

function backupAccessPath(scope: BackupAccessScope, appId: string): string {
    const id = encodeURIComponent(appId);
    return scope === 'app' ? `/api/v1/apps/${id}/backups/access` : `/api/v1/backups/${id}/access`;
}

export function getBackupAccess(token: string, scope: BackupAccessScope, appId: string): Promise<BackupAccess> {
    return request(backupAccessPath(scope, appId), token);
}

export function createBackupAccess(token: string, scope: BackupAccessScope, appId: string): Promise<BackupAccess> {
    return request(backupAccessPath(scope, appId), token, { method: 'POST' });
}

export function revokeBackupAccess(token: string, scope: BackupAccessScope, appId: string): Promise<{ status: string }> {
    return request(backupAccessPath(scope, appId), token, { method: 'DELETE' });
}

export function deleteBackupSet(token: string, appId: string): Promise<{ status: string }> {
    return request(`/api/v1/backups/${encodeURIComponent(appId)}`, token, { method: 'DELETE' });
}

// --- Custom domains in front of an app's UI ---

export interface AppUIDomain {
    id: string;
    app_id: string;
    hostname: string;
    status: 'pending' | 'live' | 'suspended';
    verified_at?: string;
    checked_at?: string;
    last_error?: string;
    created_at: string;
    updated_at: string;
    dns: {
        txt_name: string;
        txt_value: string;
        cname_name: string;
        cname_target: string;
    };
    // Where the hostname's TLS ends: at the gateway (alias), or in the
    // enclave with a certificate it obtains itself (direct). direct-pending
    // is the step between, while the enclave obtains that certificate.
    mode?: AppDomainMode;
    // Set on a direct hostname whose CAA record no longer pins the
    // enclave's ACME account.
    direct_warning?: string;
    // What direct mode needs and has, read from the running enclave.
    direct?: AppDomainDirect;
}

export type AppDomainMode = 'alias' | 'direct-pending' | 'direct';

export interface AppDomainDirect {
    supported: boolean;
    in_policy: boolean;
    account_uri?: string;
    caa_record?: string;
    issued: boolean;
    not_after?: string;
    spki_sha256?: string;
    unavailable?: string;
}

export interface AppUIDomains {
    domains: AppUIDomain[];
    cname_target: string;
    max_per_app: number;
    platform_host: string;
}

export function listAppDomains(token: string, appId: string): Promise<AppUIDomains> {
    return request<AppUIDomains>(`/api/v1/apps/${encodeURIComponent(appId)}/domains`, token);
}

export function addAppDomain(token: string, appId: string, hostname: string): Promise<AppUIDomain> {
    return request<AppUIDomain>(`/api/v1/apps/${encodeURIComponent(appId)}/domains`, token, {
        method: 'POST',
        body: JSON.stringify({ hostname })
    });
}

// verifyAppDomain reads the ownership TXT record now, rather than waiting for
// the control plane's own sweep.
export function verifyAppDomain(token: string, appId: string, domainId: string): Promise<AppUIDomain> {
    return request<AppUIDomain>(
        `/api/v1/apps/${encodeURIComponent(appId)}/domains/${encodeURIComponent(domainId)}/verify`, token,
        { method: 'POST' }
    );
}

// setAppDomainMode switches where a hostname's TLS ends. Switching to direct
// is refused with the reason (and, for CAA, the exact record to publish) until
// every requirement holds.
export function setAppDomainMode(token: string, appId: string, domainId: string, mode: 'direct' | 'alias'): Promise<AppUIDomain> {
    return request<AppUIDomain>(
        `/api/v1/apps/${encodeURIComponent(appId)}/domains/${encodeURIComponent(domainId)}`, token,
        { method: 'PATCH', body: JSON.stringify({ mode }) }
    );
}

export function deleteAppDomain(token: string, appId: string, domainId: string): Promise<void> {
    return request<void>(
        `/api/v1/apps/${encodeURIComponent(appId)}/domains/${encodeURIComponent(domainId)}`, token,
        { method: 'DELETE' }
    );
}

// --- Volumes across owners (platform operators) ---

export interface AdminVolume {
    id: string;
    name: string;
    lv_name: string;
    size_gb: number;
    provider: string;
    region: string;
    status: string;
    created_at: string;
    updated_at: string;
    owner_sub: string;
    owner_email: string;
    app_id?: string;
    app_name?: string;
    enclave_id?: string;
    enclave_name?: string;
    enclave_host?: string;
    enclave_status?: string;
    // The bound app runs on this volume's host.
    attached: boolean;
    place?: Place;
    rate?: StorageRate;
}

export async function adminListVolumes(token: string, enclaveId?: string): Promise<AdminVolume[]> {
    const q = enclaveId ? `?enclave_id=${encodeURIComponent(enclaveId)}` : '';
    const res = await request<{ volumes: AdminVolume[] }>(`/api/v1/admin/volumes/${q}`, token);
    return res.volumes ?? [];
}

// adminDeleteVolume destroys any owner's volume through its host.
export function adminDeleteVolume(token: string, id: string): Promise<{ status: string }> {
    return request<{ status: string }>(`/api/v1/admin/volumes/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

// adminForgetVolume closes a volume's record and stops its billing without
// contacting its host, for a volume whose machine is gone.
export function adminForgetVolume(token: string, id: string): Promise<{ status: string }> {
    return request<{ status: string }>(`/api/v1/admin/volumes/${encodeURIComponent(id)}/forget`, token, {
        method: 'POST'
    });
}

export async function listInstances(token: string): Promise<Instance[]> {
    const res = await request<{ instances: Instance[] }>('/api/v1/instances', token);
    return res.instances ?? [];
}

export async function getInstance(token: string, id: string): Promise<{ instance: Instance; apps: AppDeployment[] }> {
    return request<{ instance: Instance; apps: AppDeployment[] }>(`/api/v1/instances/${encodeURIComponent(id)}`, token);
}

export async function createInstance(token: string, body: { name?: string; size: string; location?: string }): Promise<{ instance: Instance; message?: string }> {
    return request<{ instance: Instance; message?: string }>('/api/v1/instances', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function stopInstance(token: string, id: string): Promise<{ instance: Instance }> {
    return request<{ instance: Instance }>(`/api/v1/instances/${encodeURIComponent(id)}/stop`, token, { method: 'POST', body: '{}' });
}

export function startInstance(token: string, id: string): Promise<{ instance: Instance }> {
    return request<{ instance: Instance }>(`/api/v1/instances/${encodeURIComponent(id)}/start`, token, { method: 'POST', body: '{}' });
}

export function deleteInstance(token: string, id: string, force = false): Promise<{ status: string; message?: string }> {
    const qs = force ? '?force=true' : '';
    return request<{ status: string; message?: string }>(`/api/v1/instances/${encodeURIComponent(id)}${qs}`, token, { method: 'DELETE' });
}

// notice: a note from the server to show with the result.
export function stopDeployment(token: string, appId: string, deploymentId: string, force = false): Promise<AppDeployment & { notice?: string }> {
    const qs = force ? '?force=true' : '';
    return request<AppDeployment & { notice?: string }>(`/api/v1/apps/${encodeURIComponent(appId)}/deployments/${encodeURIComponent(deploymentId)}/stop${qs}`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

export interface StoreListingUpdate {
    // Optional title (display_name). Omit to leave a custom title untouched;
    // when set it must reduce to the canonical app name (server-enforced).
    display_name?: string;
    store_tagline: string;
    store_description: string;
    store_category: string;
    store_icon_url: string;
    store_screenshots: string[];
    store_privacy_url: string;
    store_tos_url: string;
    store_website_url: string;
    store_support_email: string;
    store_keywords: string;
}

export function updateStoreListing(token: string, appId: string, listing: StoreListingUpdate): Promise<App> {
    return request<App>(`/api/v1/apps/${encodeURIComponent(appId)}/store`, token, {
        method: 'PUT',
        body: JSON.stringify(listing)
    });
}

// publishApp flips whether the app appears on the public store (store.privasys.org).
// Publishing requires a complete listing (Description + Category); the server
// rejects otherwise with 409.
export function publishApp(token: string, appId: string, published: boolean): Promise<App> {
    return request<App>(`/api/v1/apps/${encodeURIComponent(appId)}/store/publish`, token, {
        method: 'PUT',
        body: JSON.stringify({ published })
    });
}

// identiconUrl is the public, deterministic default avatar for an app or user
// (served by management-service). Used as the icon fallback when no custom
// store icon is set.
export function identiconUrl(seed: string): string {
    return `${API_URL}/api/v1/identicon/${encodeURIComponent(seed)}`;
}

export function updateContainerMcp(token: string, appId: string, mcp: Record<string, unknown>): Promise<App> {
    return request<App>(`/api/v1/apps/${encodeURIComponent(appId)}/mcp`, token, {
        method: 'PATCH',
        body: JSON.stringify(mcp)
    });
}

// Re-run MCP-manifest detection against the app's current source (privasys.json
// in the GitHub commit, or the org.privasys.manifest OCI label on a package
// image) and store the result. Use this to surface AI Tools for a container app
// whose manifest was added (or missed) after it was created.
export function detectContainerMcp(token: string, appId: string): Promise<{ detected: boolean; app: App }> {
    return request<{ detected: boolean; app: App }>(`/api/v1/apps/${encodeURIComponent(appId)}/mcp/detect`, token, {
        method: 'POST'
    });
}

export function adminStopDeployment(token: string, appId: string, deploymentId: string, force = false): Promise<AppDeployment> {
    const qs = force ? '?force=true' : '';
    return request<AppDeployment>(`/api/v1/admin/apps/${encodeURIComponent(appId)}/deployments/${encodeURIComponent(deploymentId)}/stop${qs}`, token, {
        method: 'POST',
        body: JSON.stringify({})
    });
}

/** Deletes an app as admin. The control plane answers 409 when a live host
 *  did not confirm the container stopped; force deletes it anyway, and is
 *  sent only after the admin has confirmed that separately. */
export function adminDeleteApp(token: string, id: string, force = false): Promise<{ message?: string } | undefined> {
    const q = force ? '?force=true' : '';
    return request<{ message?: string } | undefined>(`/api/v1/admin/apps/${encodeURIComponent(id)}${q}`, token, {
        method: 'DELETE'
    });
}

// ---------------------------------------------------------------------------
// Fleets and AI Tools (manager role required)
// ---------------------------------------------------------------------------

export function listFleets(token: string): Promise<{ fleets: import('./types').Fleet[] }> {
    return request<{ fleets: import('./types').Fleet[] }>('/api/v1/fleets', token);
}

export function adminCreateFleet(
    token: string, body: import('./types').CreateFleetBody
): Promise<import('./types').Fleet> {
    return request<import('./types').Fleet>('/api/v1/admin/fleets/', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function adminUpdateFleet(
    token: string, fleetId: string, body: import('./types').UpdateFleetBody
): Promise<import('./types').Fleet> {
    return request<import('./types').Fleet>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}`,
        token, {
            method: 'PATCH',
            body: JSON.stringify(body)
        });
}

export function adminDeleteFleet(token: string, fleetId: string): Promise<void> {
    return request<void>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}`,
        token, { method: 'DELETE' });
}

export function adminListFleetTools(token: string, fleetId: string): Promise<{ tools: import('./types').AITool[] }> {
    return request<{ tools: import('./types').AITool[] }>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}/tools`, token);
}

export function adminCreateFleetTool(
    token: string, fleetId: string, body: import('./types').CreateAIToolBody
): Promise<import('./types').AITool> {
    return request<import('./types').AITool>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}/tools`, token, {
            method: 'POST',
            body: JSON.stringify(body)
        });
}

export function adminUpdateFleetTool(
    token: string, fleetId: string, toolId: string,
    body: import('./types').UpdateAIToolBody
): Promise<import('./types').AITool> {
    return request<import('./types').AITool>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}/tools/${encodeURIComponent(toolId)}`,
        token, {
            method: 'PUT',
            body: JSON.stringify(body)
        });
}

export function adminDeleteFleetTool(
    token: string, fleetId: string, toolId: string
): Promise<void> {
    return request<void>(
        `/api/v1/admin/fleets/${encodeURIComponent(fleetId)}/tools/${encodeURIComponent(toolId)}`,
        token, { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Vault directory (constellations + member vaults) — manager role required
// ---------------------------------------------------------------------------

type VC = import('./types').VaultConstellation;
type VaultRow = import('./types').Vault;

export function listVaultConstellations(token: string): Promise<{ constellations: VC[] }> {
    return request<{ constellations: VC[] }>('/api/v1/admin/vault-constellations', token);
}

export function getVaultConstellation(token: string, id: string): Promise<VC> {
    return request<VC>(`/api/v1/admin/vault-constellations/${encodeURIComponent(id)}`, token);
}

export function adminCreateConstellation(
    token: string, body: import('./types').CreateConstellationBody
): Promise<VC> {
    return request<VC>('/api/v1/admin/vault-constellations', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function adminUpdateConstellation(
    token: string, id: string, body: import('./types').UpdateConstellationBody
): Promise<VC> {
    return request<VC>(`/api/v1/admin/vault-constellations/${encodeURIComponent(id)}`, token, {
        method: 'PATCH',
        body: JSON.stringify(body)
    });
}

export function adminDeleteConstellation(token: string, id: string): Promise<void> {
    return request<void>(`/api/v1/admin/vault-constellations/${encodeURIComponent(id)}`, token, {
        method: 'DELETE'
    });
}

export function adminActivateConstellation(token: string, id: string): Promise<VC> {
    return request<VC>(`/api/v1/admin/vault-constellations/${encodeURIComponent(id)}/activate`, token, {
        method: 'POST'
    });
}

export function adminCheckConstellation(token: string, id: string): Promise<{ vaults: VaultRow[] }> {
    return request<{ vaults: VaultRow[] }>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(id)}/check`, token, { method: 'POST' });
}

export function listVaults(token: string, constellationId: string): Promise<{ vaults: VaultRow[] }> {
    return request<{ vaults: VaultRow[] }>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(constellationId)}/vaults`, token);
}

export function adminCreateVault(
    token: string, constellationId: string, body: import('./types').CreateVaultBody
): Promise<VaultRow> {
    return request<VaultRow>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(constellationId)}/vaults`, token, {
            method: 'POST',
            body: JSON.stringify(body)
        });
}

export function adminUpdateVault(
    token: string, constellationId: string, vaultId: string, body: import('./types').UpdateVaultBody
): Promise<VaultRow> {
    return request<VaultRow>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(constellationId)}/vaults/${encodeURIComponent(vaultId)}`,
        token, {
            method: 'PATCH',
            body: JSON.stringify(body)
        });
}

export function adminDeleteVault(token: string, constellationId: string, vaultId: string): Promise<void> {
    return request<void>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(constellationId)}/vaults/${encodeURIComponent(vaultId)}`,
        token, { method: 'DELETE' });
}

export function adminCheckVault(token: string, constellationId: string, vaultId: string): Promise<VaultRow> {
    return request<VaultRow>(
        `/api/v1/admin/vault-constellations/${encodeURIComponent(constellationId)}/vaults/${encodeURIComponent(vaultId)}/check`,
        token, { method: 'POST' });
}

// ── Attribute marketplace ────────────────────────────────────────────────────

export type AttributeProviderStatus = 'pending' | 'approved' | 'suspended';

export interface AttributeProvider {
    account_id: string;
    namespace: string;
    display_name: string;
    issuer_url: string;
    status: AttributeProviderStatus;
    reviewed_by?: string;
    reviewed_at?: string;
    created_at: string;
}

export interface Attribute {
    id: string;
    namespace: string;
    name: string;
    key: string;
    issuing_app_id?: string;
    price_source: 'book' | 'manifest';
    price_credits: number;
    assurance: string;
    status: 'active' | 'disabled';
    description: string;
}

export interface UpsertAttributeRequest {
    name: string;
    price_source?: 'book' | 'manifest';
    price_credits?: number;
    assurance?: string;
    status?: 'active' | 'disabled';
    description?: string;
    issuing_app_id?: string;
}

// The public catalog of consumable attributes (approved providers only).
export function getAttributeCatalog(token: string): Promise<{ attributes: Attribute[] }> {
    return request<{ attributes: Attribute[] }>('/api/v1/attributes', token);
}

// The caller's own provider registration plus its attributes (404 when the
// account is not a provider).
export function getMyProvider(token: string): Promise<{ provider: AttributeProvider; attributes: Attribute[] }> {
    return request<{ provider: AttributeProvider; attributes: Attribute[] }>('/api/v1/attribute-providers/me', token);
}

export function registerAttributeProvider(
    token: string, body: { namespace: string; display_name: string }
): Promise<AttributeProvider> {
    return request<AttributeProvider>('/api/v1/attribute-providers', token, {
        method: 'POST',
        body: JSON.stringify(body)
    });
}

export function upsertAttribute(
    token: string, namespace: string, body: UpsertAttributeRequest
): Promise<{ attributes: Attribute[] }> {
    return request<{ attributes: Attribute[] }>(
        `/api/v1/attribute-providers/${encodeURIComponent(namespace)}/attributes`, token, {
            method: 'POST',
            body: JSON.stringify(body)
        });
}

export function adminListAttributeProviders(token: string): Promise<{ providers: AttributeProvider[] }> {
    return request<{ providers: AttributeProvider[] }>('/api/v1/admin/attribute-providers', token);
}

export function adminReviewAttributeProvider(
    token: string, namespace: string, status: AttributeProviderStatus
): Promise<AttributeProvider> {
    return request<AttributeProvider>(
        `/api/v1/admin/attribute-providers/${encodeURIComponent(namespace)}/review`, token, {
            method: 'POST',
            body: JSON.stringify({ status })
        });
}

// --- Status and support directory ---

/** Whether an app is listed in its account's directory, and whether the caller may change that. */
export function getStatusListing(token: string, appId: string): Promise<{ listed: boolean; can_manage: boolean }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/status-listing`, token);
}

export function setStatusListing(token: string, appId: string, listed: boolean): Promise<{ listed: boolean }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/status-listing`, token, {
        method: 'PUT',
        body: JSON.stringify({ listed })
    });
}

/** An account the signed-in person belongs to, with their role on it. */
export interface AccountWithRole extends Account {
    role: AccountRole;
}

export async function listMyAccounts(token: string): Promise<AccountWithRole[]> {
    // The list names every account the person belongs to, so it acts in none:
    // a remembered account that is no longer theirs (or from the other
    // environment) must not make the list itself fail. Empty means none.
    const r = await request<{ accounts: AccountWithRole[] }>('/api/v1/accounts', token, {
        headers: { [ACCOUNT_HEADER]: '' }
    });
    return r.accounts ?? [];
}

/** A move of an app to another account that waits for a second admin. */
export interface AppAccountMove {
    id: string;
    app_id: string;
    from_account: string | null;
    to_account: string;
    requested_by: string;
    status: string;
    created_at: string;
    expires_at: string;
    from_name?: string;
    to_name?: string;
    requester_name?: string;
}

/**
 * Moves an app to another account. The caller must be an admin of both. From
 * then on its costs go to that account; its creator, team and keys stay. Out
 * of an account with other admins, the move waits for one of them
 * (status "pending").
 */
export function moveAppAccount(token: string, appId: string, accountId: string): Promise<{ status: 'moved' | 'pending'; move?: AppAccountMove; account?: Account; billing_config?: string }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/account`, token, {
        method: 'POST',
        body: JSON.stringify({ account_id: accountId })
    });
}

/** The move waiting on an app, or null. */
export async function getAppAccountMove(token: string, appId: string): Promise<AppAccountMove | null> {
    const r = await request<{ move: AppAccountMove | null }>(`/api/v1/apps/${encodeURIComponent(appId)}/account/move`, token);
    return r.move ?? null;
}

/** Confirms (another admin) or cancels a waiting move. */
export function decideAppAccountMove(token: string, appId: string, moveId: string, decision: 'confirm' | 'cancel'): Promise<{ status: string }> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/account/move/${encodeURIComponent(moveId)}/${decision}`, token, { method: 'POST' });
}

/** Sets an account's short name (its admins); an empty name removes it. */
export function setAccountSlug(token: string, accountId: string, slug: string): Promise<{ account: Account }> {
    return request(`/api/v1/accounts/${encodeURIComponent(accountId)}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ slug })
    });
}

export interface AccountApp {
    id: string;
    name: string;
    display_name: string;
    listed: boolean;
}

export async function listAccountApps(token: string, accountId: string): Promise<AccountApp[]> {
    const r = await request<{ apps: AccountApp[] }>(`/api/v1/accounts/${encodeURIComponent(accountId)}/apps`, token);
    return r.apps ?? [];
}

// --- Account invitations ---

export interface AccountInvite {
    id: string;
    account_id: string;
    email: string;
    role: AccountRole;
    invited_by: string;
    invited_by_name: string;
    created_at: string;
    expires_at: string;
}

export async function listAccountInvites(token: string): Promise<AccountInvite[]> {
    const r = await request<{ invites: AccountInvite[] }>('/api/v1/account/invites', token);
    return r.invites ?? [];
}

/** Invites an email address to the current account; the control plane sends the email. */
export function createAccountInvite(token: string, email: string, role: AccountRole): Promise<{ invite: AccountInvite }> {
    return request('/api/v1/account/invites', token, { method: 'POST', body: JSON.stringify({ email, role }) });
}

export function resendAccountInvite(token: string, id: string): Promise<{ invite: AccountInvite }> {
    return request(`/api/v1/account/invites/${encodeURIComponent(id)}/resend`, token, { method: 'POST' });
}

export function revokeAccountInvite(token: string, id: string): Promise<unknown> {
    return request(`/api/v1/account/invites/${encodeURIComponent(id)}`, token, { method: 'DELETE' });
}

export interface InvitePreview {
    account_name: string;
    role: AccountRole;
    invited_by_name: string;
    email: string;
    expires_at: string;
}

/** What an invitation link names, with no sign-in; null when it cannot be used. */
export async function peekInvite(secret: string): Promise<InvitePreview | null> {
    const res = await fetch(`${API_URL}/api/v1/invites/${encodeURIComponent(secret)}`);
    return res.ok ? res.json() : null;
}

/** Joins the account an invitation names, as the signed-in person. */
export function acceptInvite(token: string, secret: string): Promise<{ account: Account; role: AccountRole }> {
    return request(`/api/v1/invites/${encodeURIComponent(secret)}/accept`, token, { method: 'POST' });
}

// --- An account's access on one screen ---

export interface AccountAccess {
    apps: { id: string; name: string; display_name: string; creator_sub: string }[];
    members: AccountMember[];
    grants: { app_id: string; sub: string; role: 'owner' | 'admin' | 'viewer' | string }[];
}

export function getAccountAccess(token: string): Promise<AccountAccess> {
    return request('/api/v1/account/access', token);
}

/** Gives a person a role on one of the account's apps ('admin' or 'viewer'), or '' to remove it. */
export function setAccountAccess(token: string, appId: string, sub: string, role: '' | 'admin' | 'viewer'): Promise<unknown> {
    return request('/api/v1/account/access', token, { method: 'PUT', body: JSON.stringify({ app_id: appId, sub, role }) });
}

/** The short plain-text notice an app's owner shows on its maintenance page. */
export interface MaintenanceMessage {
    message: string;
    set_by?: string;
    set_at?: string | null;
    can_manage: boolean;
    max_length?: number;
}

export function getMaintenanceMessage(token: string, appId: string): Promise<MaintenanceMessage> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/maintenance-message`, token);
}

export function setMaintenanceMessage(token: string, appId: string, message: string): Promise<MaintenanceMessage> {
    return request(`/api/v1/apps/${encodeURIComponent(appId)}/maintenance-message`, token, {
        method: 'PUT',
        body: JSON.stringify({ message })
    });
}
