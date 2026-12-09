export type AppType = 'wasm' | 'container';

export interface App {
    id: string;
    name: string;
    display_name: string;
    description: string;
    owner_sub: string;
    owner_email: string;
    owner_name: string;
    app_type: AppType;
    source_type: string;
    commit_url?: string;
    github_commit?: string;
    gpg_key_id?: string;
    gpg_verified: boolean;
    cwasm_path?: string;
    cwasm_hash?: string;
    cwasm_size?: number;
    container_image?: string;
    container_port?: number;
    config_api?: string;
    container_storage?: boolean;
    container_storage_key?: string;
    container_mcp?: Record<string, unknown>;
    cloud_image_name?: string;
    cloud_image_channel?: string;
    // Confidential-* instance size slug (e.g. "small") for container apps: the
    // server-side DEFAULT used when a deploy does not pick a size. Each
    // deployment carries its own instance_size (see AppDeployment). See
    // lib/instance-sizes.ts for the catalogue.
    instance_size?: string;
    // Volume-key provenance (the enclave-upgrade design). enclave_generated
    // (default) and vault are both vault-gated (upgrades need approval); external
    // defers to a customer KMS. vault_key_handle is set once a vault-backed volume
    // key has been reserved (i.e. the app has been deployed with storage).
    key_provider?: string;
    vault_key_handle?: string;
    // Owner's auto-rolling opt-in: the data key follows platform runtime
    // updates (new enclave measurement, app code unchanged) without a fresh
    // owner approval. Mirrors the vault key's lifecycle flag.
    vault_auto_migrate?: boolean;
    // Computed by the server on GET /apps/{id}: present when the platform
    // rolled the shared WASM enclave (new MRENCLAVE) and the owner must
    // approve the new runtime measurement on the app's data key. Carries the
    // stage/promote inputs so the portal can drive the approval in one click.
    runtime_reapproval?: {
        enclave_id: string;
        version_id: string;
        mrenclave: string;
    };
    status: string;
    // Computed on GET /apps: the live deployment's status ("active",
    // "starting", "deploying") or "none". `status` is the app's lifecycle and
    // does not change on a stop, so this tells a running app from a stopped one.
    deployment_status?: string;
    // That deployment's container_state, so a frozen or unhealthy app is told
    // from a running one.
    deployment_state?: ContainerState;
    review_note?: string;
    reviewer_sub?: string;
    reviewed_at?: string;
    hostname?: string;
    enclave_host?: string;
    enclave_port?: number;
    deployed_at?: string;
    custom_domain?: string;
    domain_verified: boolean;
    current_build_id?: string;
    enclave_id?: string;
    // App Store listing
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
    // Whether the app is published to the public store (store.privasys.org).
    published: boolean;
    created_at: string;
    updated_at: string;
}

export interface CreateAppRequest {
    name: string;
    display_name?: string;
    description?: string;
    source_type: 'upload' | 'github' | 'package' | 'cloud_image';
    app_type?: AppType;
    commit_url?: string;
    enclave_id?: string;
    container_image?: string;
    container_port?: number;
    container_storage?: boolean;
    container_storage_key?: string;
    container_mcp?: Record<string, unknown>;
    cloud_image_name?: string;
    cloud_image_channel?: string;
}

export interface CachedImage {
    name: string;
    channel: string;
    cloud: string;
    zone: string;
    region: string;
    digest: string;
    version?: string;   // privasys-version label (semver), optional
    disk_name: string;
    source_ref: string;
    created_at: string;
}

export interface DeploymentLog {
    id: string;
    app_id: string;
    action: string;
    status: string;
    details?: string;
    initiated_by: string;
    enclave_host?: string;
    enclave_port?: number;
    created_at: string;
}

export interface BuildJob {
    id: string;
    app_id: string;
    version_id?: string;
    commit_url: string;
    github_commit: string;
    status: 'pending' | 'dispatched' | 'running' | 'success' | 'failed' | 'cancelled';
    run_id?: number;
    run_url?: string;
    error_message?: string;
    cwasm_url?: string;
    started_at?: string;
    completed_at?: string;
    created_at: string;
    updated_at: string;
}

export type AppStatus =
    | 'submitted'
    | 'under_review'
    | 'approved'
    | 'rejected'
    | 'building'
    | 'built'
    | 'deployed'
    | 'undeployed'
    | 'failed';

export const STATUS_LABELS: Record<AppStatus, string> = {
    submitted: 'Submitted',
    under_review: 'Under review',
    approved: 'Approved',
    rejected: 'Rejected',
    building: 'Building',
    built: 'Built',
    deployed: 'Deployed',
    undeployed: 'Undeployed',
    failed: 'Failed'
};

export const STATUS_COLORS: Record<AppStatus, string> = {
    submitted: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
    under_review: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    approved: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
    building: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
    built: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    deployed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    undeployed: 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
};

// Enclave instance
export type TeeType = 'sgx' | 'tdx';

// Place is where something runs, as the control plane resolves it from the
// enclave and the cloud-regions dataset.
export interface Place {
    label: string;        // "Paris, France"
    code?: string;        // cloud region code, e.g. "europe-west9"
    datacentre?: string;  // who runs the datacentre: "Google Cloud", "OVHcloud"…
    latitude?: number;
    longitude?: number;
}

// StorageRate is what a volume costs where it is. billed=false: the location
// has no storage price.
export interface StorageRate {
    billed: boolean;
    gbp_per_gb_month?: number;
}

export interface Enclave {
    id: string;
    name: string;
    port: number;
    gateway_host?: string;
    tee_type: TeeType;
    mr_enclave: string;
    country: string;
    region: string;
    zone?: string;
    gps_lat?: number;
    gps_lon?: number;
    provider: string;
    owner: string;
    city: string;
    country_code: string;
    continent: string;
    cloud_region_code: string;
    place?: Place;
    status: 'active' | 'maintenance' | 'retired';
    max_apps: number;
    // Apps placed on the enclave: its deploying, starting and active deployments.
    app_count: number;
    os_release_url?: string;
    os_release_tag?: string;
    // Whether the enclave's measurements match the linked release:
    // '' (never checked) | 'verified' | 'unverified' (TDX pre-boot) | 'mismatch'
    os_release_status?: string;
    os_release_checked_at?: string;
    created_at: string;
    updated_at: string;
}

// One app placed on an enclave, from GET /api/v1/admin/enclaves/{id}/apps.
export interface EnclaveApp {
    deployment_id: string;
    app_id: string;
    name: string;
    display_name: string;
    app_type: string;
    owner_email: string;
    owner_name: string;
    version_number: number;
    semver?: string;
    status: string;
    container_state: ContainerState;
    reconcile_message?: string;
    hostname?: string;
    deployed_at?: string;
    last_checked_at?: string;
}

// Cloud-provider / region reference data (imported dataset) used to pre-fill
// enclave location metadata from provider + cloud zone.
export interface CloudProvider {
    id: string;
    name: string;
}

export interface CloudRegion {
    provider: string;
    region_code: string;
    display_name: string;
    country: string;
    country_code: string;
    city: string;
    latitude?: number;
    longitude?: number;
    continent: string;
    display_country: string;  // country with " (EU)" applied for EU members
    region_label: string;     // "Europe (EU)", "North America", … "World"
}

export interface CloudRegionsMeta {
    source_version: string;
    source_updated: string;
    refreshed_at?: string;
}

// A single TDX measurement set an enclave reported on boot.
export interface EnclaveMeasurementSet {
    mrtd: string;
    rtmr0: string;
    rtmr1: string;
    rtmr2: string;
    rtmr3: string;
    source: string;
    recorded_at: string;
}

// Attested measurements for an enclave: MRENCLAVE for SGX, the latest MRTD +
// RTMR0-3 set for TDX (plus how many distinct sets have been logged).
export interface EnclaveMeasurements {
    tee_type: TeeType;
    mrenclave?: string;
    latest?: EnclaveMeasurementSet;
    recorded_count?: number;
}

export interface CreateEnclaveRequest {
    name: string;
    port: number;
    gateway_host?: string;
    tee_type?: TeeType;
    mr_enclave?: string;
    country?: string;
    region?: string;
    zone?: string;
    gps_lat?: number;
    gps_lon?: number;
    provider?: string;   // mandatory server-side (400 when blank)
    owner?: string;      // mandatory server-side (400 when blank)
    city?: string;
    country_code?: string;
    continent?: string;
    cloud_region_code?: string;
    max_apps?: number;
    os_release_url?: string;
}

// App version (each commit submission)
export interface AppVersion {
    id: string;
    app_id: string;
    version_number: number;
    // User-facing, strictly-incrementing semver label ("vMAJOR.MINOR.PATCH").
    semver?: string;
    commit_url?: string;
    github_commit?: string;
    gpg_key_id?: string;
    gpg_verified: boolean;
    app_type: AppType;
    source_type: string;
    cwasm_path?: string;
    cwasm_hash?: string;
    cwasm_size?: number;
    container_image?: string;
    status: VersionStatus;
    build_id?: string;
    created_at: string;
    updated_at: string;
    // What this version declared it serves in the clear on the gateway-terminated
    // leg (its static shell and public routes), and the owner who confirmed
    // those routes carry no personal data. Absent when everything is sealed.
    surfaces?: AppSurfaces;
    surfaces_confirmed_by?: string;
    surfaces_confirmed_at?: string;
}

// The "surfaces" block of a container app's manifest: the routes it serves in
// the clear. Everything undeclared stays sealed.
export interface AppSurfaces {
    static?: string[];
    public?: { method: string; path: string; headers?: string[] }[];
    cors?: string;
    limits?: { rps?: number; burst?: number };
}

export type VersionStatus = 'submitted' | 'approved' | 'building' | 'ready' | 'failed';

export const VERSION_STATUS_LABELS: Record<VersionStatus, string> = {
    submitted: 'Submitted',
    approved: 'Approved',
    building: 'Building',
    ready: 'Ready',
    failed: 'Failed'
};

export const VERSION_STATUS_COLORS: Record<VersionStatus, string> = {
    submitted: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
    approved: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    building: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
    ready: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300'
};

// App deployment (version deployed to an enclave)
export interface AppDeployment {
    id: string;
    app_id: string;
    version_id: string;
    enclave_id?: string;
    enclave_host: string;
    enclave_port: number;
    hostname?: string;
    status: DeploymentStatus;
    // Confidential-* instance size slug this deployment runs on (container
    // apps). Chosen at deploy time; defaults to the app's instance_size.
    instance_size?: string;
    // Hosting tenancy of this deployment: 'mutualised' (shared host) or
    // 'dedicated' (a whole confidential VM, or an owned instance). Drives the
    // upgrade cost model.
    tenancy?: string;
    deployed_by: string;
    deployed_at?: string;
    stopped_at?: string;
    // Why and when the deployment last failed (the control plane, migration 139).
    failure_reason?: string;
    failed_at?: string;
    created_at: string;
    updated_at: string;
    // Runtime container state observed by the mgmt-service reconciler.
    // Independent of `status` (the deployment-record state). Surfaces
    // whether the actual container on the enclave is running, missing
    // (auto-redeploying), unhealthy, etc.
    container_state: ContainerState;
    last_checked_at?: string;
    reconcile_message?: string;
}

export type DeploymentStatus = 'pending' | 'deploying' | 'starting' | 'active' | 'failed' | 'stopped';

export type ContainerState =
    | 'unknown'
    | 'running'
    | 'unhealthy'
    | 'pulling'
    | 'missing'
    | 'failed'
    | 'unreachable'
    | 'awaiting_config';

export const CONTAINER_STATE_LABELS: Record<ContainerState, string> = {
    unknown: 'Not yet probed',
    running: 'Running',
    unhealthy: 'Unhealthy',
    pulling: 'Pulling image',
    missing: 'Missing, redeploying automatically',
    failed: 'Failed',
    unreachable: 'Enclave unreachable',
    awaiting_config: 'Frozen'
};

export const CONTAINER_STATE_COLORS: Record<ContainerState, string> = {
    unknown: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    running: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    unhealthy: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
    pulling: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    missing: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
    unreachable: 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300',
    awaiting_config: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300'
};

export const DEPLOYMENT_STATUS_LABELS: Record<DeploymentStatus, string> = {
    pending: 'Pending',
    deploying: 'Deploying',
    starting: 'Starting',
    active: 'Active',
    failed: 'Failed',
    stopped: 'Stopped'
};

export const DEPLOYMENT_STATUS_COLORS: Record<DeploymentStatus, string> = {
    pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
    deploying: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    starting: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
    active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
    failed: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
    stopped: 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-300'
};

// RA-TLS attestation result
export interface AttestationCertificate {
    subject: string;
    issuer: string;
    serial_number: string;
    not_before: string;
    not_after: string;
    signature_algorithm: string;
    public_key_sha256: string;
}

// RA-TLS v2: the quote is exchanged on the TLS connection after a normal
// TLS 1.3 handshake, so the certificate carries no quote extension.
export interface AttestationQuote {
    type: string;
    // TEE family as sent in the attest message: "sgx" | "tdx" | "tdx-gpu" | "sev-snp".
    tee?: string;
    is_mock: boolean;
    version?: number;
    report_data?: string;
    raw_base64?: string;
    // Attestation mode management-service used: "challenge" when a challenge
    // query was sent, "deterministic" otherwise.
    attestation?: 'deterministic' | 'challenge';
    // Quote minute, ASCII "YYYY-MM-DDTHH:MMZ". Deterministic binding value:
    //   report_data = SHA-512( SHA-256(SPKI_DER) || quote_time )
    quote_time?: string;
    // Challenge mode only: hex of the 32-byte challenge context (equals the
    // challenge sent when it is 32 bytes) and base64 of the 32-byte TLS
    // exporter value of management-service's connection for that context:
    //   report_data = SHA-512( SHA-256(SPKI_DER) || context || hctx )
    context?: string;
    hctx?: string;
    // Base64 GPU evidence envelope (GPU enclaves); SHA-256 of it is appended
    // to the bound value in both recipes.
    gpu_evidence_base64?: string;
    // Management-service's own verdicts on the report_data binding.
    report_data_verified?: boolean;
    challenge_verified?: boolean;
    deterministic_verified?: boolean;
    mr_enclave?: string;
    mr_signer?: string;
    mr_td?: string;
    rtmr0?: string;
    rtmr1?: string;
    rtmr2?: string;
    rtmr3?: string;
    format?: string;
}

export interface AttestationExtension {
    oid: string;
    label: string;
    value_hex: string;
}

export interface AttestationTLS {
    version: string;
    cipher_suite: string;
}

export interface AttestationResult {
    certificate: AttestationCertificate;
    pem: string;
    quote: AttestationQuote | null;
    extensions: AttestationExtension[];
    tls: AttestationTLS;
    // Per-workload (SNI) certificate data
    app_extensions?: AttestationExtension[];
    app_pem?: string;
    app_quote?: AttestationQuote | null;
    // Challenge mode
    challenge_mode: boolean;
    challenge?: string;
    // Stored CWASM hash for verification against APP_CODE_HASH (OID 4.2)
    cwasm_hash?: string;
    // TCG2 event log for RTMR replay verification (TDX only)
    event_log_events?: EventLogDigest[];
    event_log_source?: string;
    // Application-level RTMR[3] events from the enclave manager
    app_events?: AppEvent[];
}

export interface EventLogDigest {
    pcr: number;
    event_type: number;
    digest: string;       // SHA-384 hex
    data_text?: string;   // Human-readable event data when decodable
}

export interface AppEvent {
    timestamp: string;
    pcr: number;
    digest_sha384: string;
    digest_sha256: string;
    type: string;        // "container_load" | "container_unload"
    description: string;
}

// ---------------------------------------------------------------------------
// Fleets and AI Tools (manager admin UI)
// ---------------------------------------------------------------------------

export interface AvailableModel {
    name: string;
    label?: string;
    digest: string;
    modality: string;
    loaded: boolean;
    loadable: boolean;
    load_time_seconds?: number;
}

export interface Fleet {
    id: string;
    name: string;
    alias: string | null;
    owner: string;
    zone: string | null;
    vllm_mode: string;
    quota_tokens_per_day?: number | null;
    quota_rpm?: number | null;
    available_models?: AvailableModel[];
    multi_model?: boolean;
    endpoint?: string;
    attestation_server?: string;
    auth_required?: boolean;
    auth_issuer?: string;
    created_at?: string;
    updated_at?: string;
}

export interface CreateFleetBody {
    name: string;
    alias?: string | null;
    owner: string;
    zone: string;
    vllm_mode?: string;
    quota_tokens_per_day?: number | null;
    quota_rpm?: number | null;
    available_models?: AvailableModel[];
    multi_model?: boolean;
    endpoint?: string;
    attestation_server?: string;
    auth_required?: boolean;
    auth_issuer?: string;
}

export type UpdateFleetBody = Partial<CreateFleetBody> & {
    clear_alias?: boolean;
    clear_quota_tokens_per_day?: boolean;
    clear_quota_rpm?: boolean;
};

// ---------------------------------------------------------------------------
// Vault directory (constellations + member vaults)
// ---------------------------------------------------------------------------

export type VaultStatus = 'unknown' | 'healthy' | 'unreachable' | 'mrenclave_mismatch';

// A constellation is the versioned unit: all its vaults share one mrenclave +
// attestation server + OIDC config. A new vault build is a new constellation.
export interface VaultConstellation {
    id: string;
    name: string;
    environment: string;
    mrenclave: string;
    attestation_server: string;
    oidc_issuer: string;
    oidc_audience: string;
    threshold?: number | null;
    active: boolean;
    vault_count?: number;
    created_at?: string;
    updated_at?: string;
    // Intel TCB statuses accepted in addition to the secure floor.
    acceptable_tcb_statuses?: string[];
    // Set = drain state: serves existing keys but refuses activation, new
    // members, and new key generations. Null/absent = live.
    deprecated_at?: string | null;
}

export interface Vault {
    id: string;
    constellation_id: string;
    name: string;
    site: string;
    host: string;
    port: number;
    enabled: boolean;
    status: VaultStatus;
    observed_mrenclave?: string | null;
    last_error?: string | null;
    last_checked_at?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface CreateConstellationBody {
    name: string;
    environment?: string;
    mrenclave: string;
    attestation_server: string;
    oidc_issuer?: string;
    oidc_audience?: string;
    threshold?: number | null;
}

export type UpdateConstellationBody = Partial<CreateConstellationBody> & {
    clear_threshold?: boolean;
    // true = deprecate (drain), false = restore. The active constellation
    // cannot be deprecated (409).
    deprecated?: boolean;
};

export interface CreateVaultBody {
    name?: string;
    site?: string;
    host: string;
    port: number;
    enabled?: boolean;
}

export type UpdateVaultBody = Partial<CreateVaultBody>;

export interface AITool {
    id: string;
    fleet_id: string;
    name: string;
    label: string;
    description: string;
    icon?: string | null;
    transport: 'privasys_http' | 'mcp_sse';
    base_url: string;
    app_id?: string | null;
    auth_mode: 'forward' | 'exchange' | 'static' | 'none';
    auth_audience?: string | null;
    auth_scopes: string[];
    requires_user_confirmation: boolean;
    enabled_default: boolean;
    expected_digest?: string | null;
    created_at: string;
    updated_at: string;
}

export interface CreateAIToolBody {
    name: string;
    label: string;
    description: string;
    icon?: string | null;
    transport: 'privasys_http' | 'mcp_sse';
    base_url: string;
    app_id?: string | null;
    auth_mode: 'forward' | 'exchange' | 'static' | 'none';
    auth_audience?: string | null;
    auth_scopes?: string[];
    requires_user_confirmation: boolean;
    enabled_default: boolean;
    expected_digest?: string | null;
}

export type UpdateAIToolBody = Partial<CreateAIToolBody>;
