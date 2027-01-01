'use client';

import { useAuth, hasAdminRole } from '~/lib/privasys-auth';
import { useEffect, useMemo, useState, useCallback } from 'react';
import { adminListUsers, adminDeleteUser, adminGrantUserCredits, type AdminUser, type AdminUserPlace } from '~/lib/api';
import { managesRole, platformAudience } from '~/lib/api-base-url';
import { useConfirm } from '~/components/confirm-dialog';

// Ledger unit: 1,000,000 credits = £1 (matches the included monthly allowance).
const CREDITS_PER_GBP = 1_000_000;

interface UserRow extends AdminUser {
    /** Roles privasys.id holds for them, or null when they could not be read. */
    roles: string[] | null;
    serviceAccount?: boolean;
}

/** Who holds a platform role, or null when privasys.id cannot say for every role. */
async function platformRoleHolders(token: string): Promise<Map<string, boolean> | null> {
    try {
        const lists = await Promise.all(AVAILABLE_ROLES.map(async (role): Promise<{ user_id: string; service_account: boolean }[]> => {
            const res = await fetch(`/api/admin/roles?role=${encodeURIComponent(role)}`, { headers: { Authorization: `Bearer ${token}` } });
            const data = res.ok ? await res.json() : null;
            if (!Array.isArray(data?.holders)) throw new Error('holders not listed');
            return data.holders;
        }));
        return new Map(lists.flat().map((h) => [h.user_id, h.service_account]));
    } catch {
        return null;
    }
}

/** What one role is on, such as "admin of the app drive". */
function placeText(p: AdminUserPlace): string {
    if (p.own && p.personal) return 'Own personal account';
    const what = p.kind !== 'account' ? 'app' : p.personal ? 'personal account' : 'account';
    return `${p.role} of ${p.own ? 'their own' : 'the'} ${what} ${p.name || p.id}`;
}

/** The tiers on privasys.id that follow from a role held here. */
function impliedTiers(p: AdminUserPlace): string[] {
    if (p.kind !== 'app') return [p.role];
    if (p.role === 'viewer') return ['support-viewer'];
    return [p.role, 'approver', ...(p.own ? ['key-owner'] : [])];
}

/** The roles on privasys.id that do not follow from the places shown. */
function otherRoles(user: UserRow): string[] {
    const shown = new Set((user.places ?? []).flatMap((p) => impliedTiers(p).map((t) => `${p.id.replaceAll('-', '')}:${t}`)));
    return (user.roles ?? []).filter((r) => {
        const m = /:(?:account|app):([0-9a-f]{32}:[a-z-]+)$/.exec(r);
        return !m || !shown.has(m[1]);
    });
}

const AVAILABLE_ROLES = ['admin', 'manager', 'monitoring'].map((r) => `${platformAudience()}:${r}`);

const PAGE_SIZE = 100;

function CopyButton({ value, label }: { value: string; label: string }) {
    const [copied, setCopied] = useState(false);
    if (!value) return null;
    return (
        <button
            type="button"
            onClick={async (e) => {
                e.stopPropagation();
                try {
                    await navigator.clipboard.writeText(value);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                } catch {
                    // ignore
                }
            }}
            title={copied ? 'Copied' : `Copy ${label}`}
            className="inline-flex items-center justify-center w-5 h-5 ml-1 align-middle text-black/30 dark:text-white/30 hover:text-black dark:hover:text-white transition-colors"
        >
            {copied ? (
                <svg className="w-3.5 h-3.5 text-emerald-500" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
            ) : (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                    <rect x="9" y="9" width="11" height="11" rx="2" />
                    <path d="M5 15V5a2 2 0 012-2h10" />
                </svg>
            )}
        </button>
    );
}

export default function AdminUsersPage() {
    const { session } = useAuth();
    const confirm = useConfirm();
    const [users, setUsers] = useState<UserRow[]>([]);
    const [complete, setComplete] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [expandedUser, setExpandedUser] = useState<string | null>(null);
    const [grantRole, setGrantRole] = useState('');
    const [page, setPage] = useState(0);
    const [deleting, setDeleting] = useState<string | null>(null);
    const [creditUser, setCreditUser] = useState<string | null>(null);
    const [creditGbp, setCreditGbp] = useState('');
    const [creditBusy, setCreditBusy] = useState(false);
    const [creditMsg, setCreditMsg] = useState<string | null>(null);

    const isAdmin = hasAdminRole(session?.roles);

    const loadUsers = useCallback(async () => {
        if (!session?.accessToken) return;
        try {
            // Users (including PII) come from the developer platform's
            // management-service, NOT from the IdP.
            const [known, holders] = await Promise.all([adminListUsers(session.accessToken), platformRoleHolders(session.accessToken)]);
            // An older control plane sends no places, and leaves out everyone
            // without a name or an email.
            setComplete(holders !== null && known.length > 0 && known.every((u) => Array.isArray(u.places)));
            const listed = new Set(known.map((u) => u.sub));
            const unseen = [...(holders ?? new Map<string, boolean>()).keys()].filter((sub) => !listed.has(sub));
            const base: UserRow[] = [
                ...unseen.map((sub) => ({ sub, email: '', name: '', is_individual: false, first_seen_at: '', app_count: 0, roles: null })),
                ...known.map((u) => ({ ...u, roles: null }))
            ].map((u) => ({ ...u, serviceAccount: holders?.get(u.sub) }));
            // Roles live in the IdP, keyed by the opaque sub. Fetch each in
            // parallel; null on error, so the table still renders and says so.
            const withRoles = await Promise.all(base.map(async (u): Promise<UserRow> => {
                try {
                    const res = await fetch(`/api/admin/roles?user_id=${encodeURIComponent(u.sub)}`, {
                        headers: { Authorization: `Bearer ${session.accessToken}` },
                    });
                    if (!res.ok) return { ...u, roles: null };
                    const data = await res.json();
                    return { ...u, roles: Array.isArray(data.roles) ? data.roles : [] };
                } catch {
                    return { ...u, roles: null };
                }
            }));
            setUsers(withRoles);
            setError(null);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Failed to load users');
        } finally {
            setLoading(false);
        }
    }, [session?.accessToken]);

    useEffect(() => {
        if (session) loadUsers();
    }, [session, loadUsers]);

    const handleGrant = async (userId: string, role: string) => {
        setActionError(null);
        if (!session?.accessToken) return;
        try {
            const res = await fetch('/api/admin/roles', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.accessToken}` },
                body: JSON.stringify({ user_id: userId, role }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: res.statusText }));
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            await loadUsers();
            setGrantRole('');
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Failed to grant role');
        }
    };

    const handleRevoke = async (userId: string, role: string) => {
        setActionError(null);
        if (!session?.accessToken) return;
        try {
            const res = await fetch('/api/admin/roles', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.accessToken}` },
                body: JSON.stringify({ user_id: userId, role }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: res.statusText }));
                throw new Error(data.error || `HTTP ${res.status}`);
            }
            await loadUsers();
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Failed to revoke role');
        }
    };

    const handleGrantCredits = async (sub: string) => {
        setActionError(null);
        setCreditMsg(null);
        if (!session?.accessToken) return;
        const gbp = parseFloat(creditGbp);
        if (!isFinite(gbp) || gbp <= 0) {
            setCreditMsg('Enter a positive amount in £.');
            return;
        }
        const credits = Math.round(gbp * CREDITS_PER_GBP);
        setCreditBusy(true);
        try {
            const res = await adminGrantUserCredits(session.accessToken, sub, credits);
            setCreditMsg(`Granted £${gbp.toFixed(2)}. New balance: £${(res.balance / CREDITS_PER_GBP).toFixed(2)}.`);
            setCreditGbp('');
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Failed to grant credits');
        } finally {
            setCreditBusy(false);
        }
    };

    const handleDelete = async (user: UserRow) => {
        setActionError(null);
        if (!session?.accessToken) return;
        const label = user.display_name || user.name || user.email || user.sub;
        if (!(await confirm({
            title: `Delete user ${label}?`,
            body: <><p className="font-mono text-xs">user_id: {user.sub}</p>{!!user.places?.length && <p>Only their name, email and first visit are deleted. They keep their roles and stay in this list.</p>}<p>This cannot be undone.</p></>,
            confirmLabel: 'Delete user', danger: true
        }))) return;
        setDeleting(user.sub);
        try {
            await adminDeleteUser(session.accessToken, user.sub);
            await loadUsers();
        } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Failed to delete user');
        } finally {
            setDeleting(null);
        }
    };

    const totalPages = Math.max(1, Math.ceil(users.length / PAGE_SIZE));
    const safePage = Math.min(page, totalPages - 1);
    const pageUsers = useMemo(
        () => users.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
        [users, safePage]
    );

    if (!isAdmin) {
        return (
            <div>
                <p className="text-sm text-red-600 dark:text-red-400 mt-8">Access denied. Admin role required.</p>
            </div>
        );
    }

    if (loading) {
        return (
            <div className="max-w-6xl mt-16 text-center py-20">
                <div className="animate-pulse text-sm text-black/50 dark:text-white/50">Loading users…</div>
            </div>
        );
    }

    if (error) {
        return (
            <div>
                <div className="mt-6 p-4 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">
                    {error}
                </div>
                <button onClick={() => { setLoading(true); loadUsers(); }} className="mt-3 text-sm underline">
                    Retry
                </button>
            </div>
        );
    }

    return (
        <div>
            <div className="flex items-center justify-between">
                <h1 className="text-2xl font-semibold">Users</h1>
                <span className="text-sm text-black/50 dark:text-white/50">
                    {users.length} user{users.length !== 1 ? 's' : ''}
                </span>
            </div>
            <p className="mt-1 mb-6 text-sm text-black/50 dark:text-white/50">
                {complete
                    ? 'Everyone who has signed in with a name or an email, and everyone who holds a role on an account, an app or the platform (admin, manager, monitoring).'
                    : 'This list may leave out people who hold a role.'}
            </p>

            {actionError && (
                <div className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">
                    {actionError}
                </div>
            )}

            <div className="border border-black/10 dark:border-white/10 rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                    <thead>
                        <tr className="border-b border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
                            <th className="text-left px-3 py-2 font-medium">Name</th>
                            <th className="text-left px-3 py-2 font-medium">Email</th>
                            <th className="text-left px-3 py-2 font-medium">User ID</th>
                            <th className="text-left px-3 py-2 font-medium">Roles</th>
                            <th className="text-left px-3 py-2 font-medium whitespace-nowrap">Registered</th>
                            <th className="w-28 px-3 py-2" />
                        </tr>
                    </thead>
                    <tbody>
                        {pageUsers.map((user) => {
                            const name = user.display_name || user.name || (user.email ? user.email.split('@')[0] : user.serviceAccount ? 'Service account' : 'Anonymous');
                            const shortSub = user.sub.length > 16 ? user.sub.slice(0, 8) + '…' + user.sub.slice(-6) : user.sub;
                            return (
                                <tr key={user.sub} className="border-b border-black/5 dark:border-white/5 last:border-0 hover:bg-black/[0.015] dark:hover:bg-white/[0.015]">
                                    <td className="px-3 py-1.5 font-medium truncate max-w-[180px]" title={name}>{name}</td>
                                    <td className="px-3 py-1.5">
                                        {user.email ? (
                                            <span className="inline-flex items-center">
                                                <span className="truncate max-w-[200px] inline-block align-middle" title={user.email}>{user.email}</span>
                                                <CopyButton value={user.email} label="email" />
                                                {user.identity_from_team && (
                                                    <span className="ml-1 text-[11px] text-black/40 dark:text-white/40" title="Entered when they were added to a team, not confirmed by their own sign-in">not confirmed</span>
                                                )}
                                            </span>
                                        ) : (
                                            <span className="text-black/30 dark:text-white/30">—</span>
                                        )}
                                    </td>
                                    <td className="px-3 py-1.5">
                                        <span className="inline-flex items-center">
                                            <span className="font-mono text-xs text-black/60 dark:text-white/60" title={user.sub}>{shortSub}</span>
                                            <CopyButton value={user.sub} label="user_id" />
                                        </span>
                                    </td>
                                    <td className="px-3 py-1.5">
                                        <div className="flex flex-wrap gap-1">
                                            {user.roles === null && (
                                                <span className="text-xs text-amber-700 dark:text-amber-300">Platform roles could not be read</span>
                                            )}
                                            {user.roles !== null && otherRoles(user).length === 0 && !user.places?.length && (
                                                <span className="text-xs text-black/30 dark:text-white/30">—</span>
                                            )}
                                            {user.places?.map((p) => (
                                                <span
                                                    key={`${p.kind}:${p.id}`}
                                                    title={p.id}
                                                    className={`px-1.5 py-0.5 text-[11px] rounded-full ${p.own
                                                        ? 'text-black/50 dark:text-white/50 bg-black/[0.04] dark:bg-white/[0.06]'
                                                        : 'font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20'}`}
                                                >
                                                    {placeText(p)}
                                                </span>
                                            ))}
                                            {otherRoles(user).map((role) => (
                                                <span
                                                    key={role}
                                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium rounded-full bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300"
                                                >
                                                    {role.replace(`${platformAudience()}:`, '')}
                                                    {managesRole(role) && (
                                                        <button
                                                            onClick={() => handleRevoke(user.sub, role)}
                                                            className="ml-0.5 text-indigo-400 hover:text-red-500 transition-colors"
                                                            title={`Revoke ${role}`}
                                                        >
                                                            ×
                                                        </button>
                                                    )}
                                                </span>
                                            ))}
                                        </div>
                                    </td>
                                    <td className="px-3 py-1.5 text-black/50 dark:text-white/50 text-xs whitespace-nowrap">
                                        {user.first_seen_at ? new Date(user.first_seen_at).toLocaleDateString() : '—'}
                                    </td>
                                    <td className="px-3 py-1.5 whitespace-nowrap text-right">
                                        <button
                                            onClick={() => { setCreditUser(creditUser === user.sub ? null : user.sub); setExpandedUser(null); setCreditGbp(''); setCreditMsg(null); }}
                                            className="inline-flex items-center justify-center w-6 h-6 font-semibold text-black/40 dark:text-white/40 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
                                            title="Give credits"
                                        >
                                            £
                                        </button>
                                        <button
                                            onClick={() => { setExpandedUser(expandedUser === user.sub ? null : user.sub); setCreditUser(null); }}
                                            className="inline-flex items-center justify-center w-6 h-6 ml-1 text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white transition-colors"
                                            title="Add role"
                                        >
                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                                            </svg>
                                        </button>
                                        <button
                                            onClick={() => handleDelete(user)}
                                            disabled={deleting === user.sub}
                                            className="inline-flex items-center justify-center w-6 h-6 ml-1 text-black/40 dark:text-white/40 hover:text-red-600 dark:hover:text-red-400 transition-colors disabled:opacity-30"
                                            title={user.app_count > 0 ? `Cannot delete (${user.app_count} app${user.app_count !== 1 ? 's' : ''})` : 'Delete user'}
                                        >
                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" />
                                            </svg>
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                        {expandedUser && pageUsers.some((u) => u.sub === expandedUser) && (
                            <tr className="bg-black/[0.02] dark:bg-white/[0.02]">
                                <td colSpan={6} className="px-3 py-2">
                                    <div className="flex items-center gap-3">
                                        <span className="text-xs text-black/50 dark:text-white/50">Add role:</span>
                                        <select
                                            value={grantRole}
                                            onChange={(e) => setGrantRole(e.target.value)}
                                            className="text-sm border border-black/10 dark:border-white/10 rounded-lg px-3 py-1.5 bg-transparent"
                                        >
                                            <option value="">Select a role…</option>
                                            {AVAILABLE_ROLES.filter(
                                                (r) => !users.find((u) => u.sub === expandedUser)?.roles?.includes(r)
                                            ).map((r) => (
                                                <option key={r} value={r}>{r}</option>
                                            ))}
                                        </select>
                                        <input
                                            type="text"
                                            value={grantRole}
                                            onChange={(e) => setGrantRole(e.target.value)}
                                            placeholder="or type a custom role"
                                            className="text-sm border border-black/10 dark:border-white/10 rounded-lg px-3 py-1.5 bg-transparent flex-1"
                                        />
                                        <button
                                            onClick={() => grantRole && handleGrant(expandedUser, grantRole)}
                                            disabled={!grantRole}
                                            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-black text-white dark:bg-white dark:text-black hover:opacity-80 transition-opacity disabled:opacity-30"
                                        >
                                            Grant
                                        </button>
                                        <button
                                            onClick={() => { setExpandedUser(null); setGrantRole(''); }}
                                            className="text-xs text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </td>
                            </tr>
                        )}
                        {creditUser && pageUsers.some((u) => u.sub === creditUser) && (
                            <tr className="bg-black/[0.02] dark:bg-white/[0.02]">
                                <td colSpan={6} className="px-3 py-2">
                                    <div className="flex flex-wrap items-center gap-3">
                                        <span className="text-xs text-black/50 dark:text-white/50">
                                            Give credits to <strong>{(() => { const u = users.find((x) => x.sub === creditUser); return u ? (u.display_name || u.name || u.email || u.sub) : creditUser; })()}</strong>:
                                        </span>
                                        <div className="relative">
                                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-black/40 dark:text-white/40">£</span>
                                            <input
                                                type="number"
                                                min="0"
                                                step="0.01"
                                                value={creditGbp}
                                                onChange={(e) => setCreditGbp(e.target.value)}
                                                onKeyDown={(e) => { if (e.key === 'Enter') handleGrantCredits(creditUser); }}
                                                placeholder="5.00"
                                                autoFocus
                                                className="w-28 text-sm border border-black/10 dark:border-white/10 rounded-lg pl-6 pr-3 py-1.5 bg-transparent"
                                            />
                                        </div>
                                        <span className="text-xs text-black/40 dark:text-white/40">
                                            = {creditGbp && parseFloat(creditGbp) > 0 ? Math.round(parseFloat(creditGbp) * CREDITS_PER_GBP).toLocaleString() : '0'} credits
                                        </span>
                                        <button
                                            onClick={() => handleGrantCredits(creditUser)}
                                            disabled={creditBusy || !creditGbp || parseFloat(creditGbp) <= 0}
                                            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-black text-white dark:bg-white dark:text-black hover:opacity-80 transition-opacity disabled:opacity-30"
                                        >
                                            {creditBusy ? 'Granting…' : 'Give credits'}
                                        </button>
                                        <button
                                            onClick={() => { setCreditUser(null); setCreditGbp(''); setCreditMsg(null); }}
                                            className="text-xs text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white"
                                        >
                                            Cancel
                                        </button>
                                        {creditMsg && <span className="text-xs text-emerald-600 dark:text-emerald-400">{creditMsg}</span>}
                                    </div>
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {totalPages > 1 && (
                <div className="flex items-center justify-between mt-4 text-sm">
                    <span className="text-black/50 dark:text-white/50">
                        Showing {safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, users.length)} of {users.length}
                    </span>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setPage((p) => Math.max(0, p - 1))}
                            disabled={safePage === 0}
                            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            Previous
                        </button>
                        <span className="text-xs text-black/50 dark:text-white/50">
                            Page {safePage + 1} of {totalPages}
                        </span>
                        <button
                            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                            disabled={safePage >= totalPages - 1}
                            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            Next
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
