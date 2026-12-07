'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useEffect, useState, useCallback, useRef } from 'react';
import { Navbar, Footer } from '@privasys/ui';
import { useAuth, hasAdminRole } from '~/lib/privasys-auth';
import { listApps, getBackupOptions } from '~/lib/api';
import { SSEProvider, useSSE } from '~/lib/sse-context';
import type { App } from '~/lib/types';
import { UserMenu } from '~/components/user-menu';
import { CreditBalance } from '~/components/credit-balance';
import { AccountSwitcher } from '~/components/account-switcher';
import { AccountProvider, useAccount } from '~/components/account-context';
import { ConfirmProvider } from '~/components/confirm-dialog';

const STATUS_DOT: Record<string, string> = {
    deployed: 'bg-emerald-500',
    building: 'bg-indigo-500 animate-pulse',
    approved: 'bg-green-500',
    built: 'bg-emerald-500',
    submitted: 'bg-yellow-500',
    failed: 'bg-red-500',
    rejected: 'bg-red-400',
    undeployed: 'bg-gray-400',
    deploying: 'bg-blue-500 animate-pulse'
};

// The sidebar dot follows the live deployment when the control plane reports
// it: green while running, amber while it needs attention (frozen until it is
// configured, or unhealthy), red when it cannot be served, blue while
// starting, grey once stopped. Apps that never got that far keep their build
// or review colour.
function appDot(app: App): string {
    switch (app.deployment_status) {
        case 'active':
            switch (app.deployment_state) {
                case 'awaiting_config':
                case 'unhealthy': return 'bg-amber-500';
                case 'failed':
                case 'unreachable': return 'bg-red-500';
                case 'pulling':
                case 'missing': return 'bg-blue-500 animate-pulse';
            }
            return 'bg-emerald-500';
        case 'starting':
        case 'deploying': return 'bg-blue-500 animate-pulse';
        case 'none':
            // Green means running, so a ready app with nothing live is grey.
            if (['approved', 'built', 'deployed', 'undeployed'].includes(app.status)) return 'bg-gray-400';
    }
    return STATUS_DOT[app.status] ?? 'bg-gray-400';
}

// Running apps first, then the rest; each group keeps the server's order.
function appRank(app: App): number {
    switch (app.deployment_status) {
        case 'active': return 0;
        case 'starting':
        case 'deploying': return 1;
        case undefined: return ['built', 'deployed'].includes(app.status) ? 0 : 2;
        default: return 2;
    }
}

const ADMIN_ITEMS = [
    { label: 'Review apps', href: '/dashboard/admin', icon: 'M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z' },
    { label: 'Enclave', href: '/dashboard/admin/enclave', icon: 'M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2' },
    { label: 'Volumes', href: '/dashboard/admin/volumes', icon: 'M4 7c0-1.657 3.582-3 8-3s8 1.343 8 3-3.582 3-8 3-8-1.343-8-3zm0 0v10c0 1.657 3.582 3 8 3s8-1.343 8-3V7M4 12c0 1.657 3.582 3 8 3s8-1.343 8-3' },
    { label: 'Gateway', href: '/dashboard/admin/gateway', icon: 'M13 10V3L4 14h7v7l9-11h-7z' },
    { label: 'AI fleets', href: '/dashboard/admin/fleets', icon: 'M9 17l-5-5 5-5M15 17l5-5-5-5' },
    { label: 'Vaults', href: '/dashboard/admin/vaults', icon: 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z' },
    { label: 'Attribute providers', href: '/dashboard/admin/providers', icon: 'M7 7h.01M7 3h5a1.99 1.99 0 011.41.59l7 7a2 2 0 010 2.82l-5 5a2 2 0 01-2.82 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z', adminOnly: true },
    { label: 'Users', href: '/dashboard/admin/users', icon: 'M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z', adminOnly: true },
    { label: 'Credit codes', href: '/dashboard/admin/codes', icon: 'M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z' },
    { label: 'Refunds', href: '/dashboard/admin/refunds', icon: 'M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z' },
    { label: 'Pricing', href: '/dashboard/admin/pricing', icon: 'M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z', adminOnly: true },
    { label: 'Platform settings', href: '/dashboard/admin/settings', icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z', adminOnly: true }
];

const NAVBAR_ITEMS = [
    { label: 'Docs', href: 'https://docs.privasys.org', external: true }
];

function Sidebar() {
    const pathname = usePathname();
    const { session } = useAuth();
    const [apps, setApps] = useState<App[]>([]);
    // Backups appear in the menu only where the platform offers them.
    const [backupsOffered, setBackupsOffered] = useState(false);
    useEffect(() => {
        if (!session?.accessToken) return;
        getBackupOptions(session.accessToken).then(o => setBackupsOffered(o.available)).catch(() => setBackupsOffered(false));
    }, [session?.accessToken]);
    // Collapsible applications list: open by default with up to 5 apps,
    // collapsed beyond that; a click overrides either way. The active app
    // stays visible even when collapsed so context is never lost.
    const [appsToggled, setAppsToggled] = useState<boolean | null>(null);
    const appsExpanded = appsToggled ?? apps.length <= 5;

    const loadApps = useCallback(async () => {
        if (!session?.accessToken) return;
        try {
            const data = await listApps(session.accessToken);
            setApps(data.map((app, i) => ({ app, i }))
                .sort((a, b) => appRank(a.app) - appRank(b.app) || a.i - b.i)
                .map(({ app }) => app));
        } catch { /* ignore */ }
    }, [session?.accessToken]);

    useEffect(() => { loadApps(); }, [loadApps]);
    useSSE(useCallback(() => { loadApps(); }, [loadApps]));

    useEffect(() => {
        const handler = () => { loadApps(); };
        window.addEventListener('apps:changed', handler);
        return () => window.removeEventListener('apps:changed', handler);
    }, [loadApps]);

    return (
        <aside className="flex flex-col sticky top-14 max-h-[calc(100vh-3.5rem)]">
            <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
                {/* Overview link */}
                <Link
                    href="/dashboard"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
                    </svg>
                    Overview
                </Link>

                {/* Services section: everything the account operates —
                    applications (a drill-down menu), instances, volumes, and
                    the account-level surfaces. */}
                <div className="pt-4 pb-1 px-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-black/30 dark:text-white/30">Services</span>
                </div>

                {/* Applications — a regular menu item that drills down into
                    the app list (open by default with ≤5 apps). */}
                <div className={`flex items-center rounded-lg text-sm transition-colors ${
                    pathname.startsWith('/dashboard/apps/')
                        ? 'bg-black/5 dark:bg-white/10'
                        : 'hover:bg-black/3 dark:hover:bg-white/5'
                }`}>
                    <button
                        type="button"
                        onClick={() => setAppsToggled(!appsExpanded)}
                        className={`flex-1 flex items-center gap-3 px-3 py-2 text-left ${
                            pathname.startsWith('/dashboard/apps/') ? 'font-medium' : 'text-black/60 dark:text-white/60'
                        }`}
                        title={appsExpanded ? 'Collapse applications' : 'Show applications'}
                    >
                        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                            <path d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
                        </svg>
                        Applications
                        {apps.length > 0 && (
                            <span className="text-xs text-black/30 dark:text-white/30">{apps.length}</span>
                        )}
                        <svg
                            className={`w-3 h-3 ml-auto shrink-0 text-black/30 dark:text-white/30 transition-transform ${appsExpanded ? 'rotate-90' : ''}`}
                            fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"
                        >
                            <path d="M9 5l7 7-7 7" />
                        </svg>
                    </button>
                    <Link
                        href="/dashboard/new"
                        className="p-0.5 mr-2 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors text-black/40 dark:text-white/40 hover:text-black/70 dark:hover:text-white/70"
                        title="New application"
                    >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                            <path d="M12 4v16m8-8H4" />
                        </svg>
                    </Link>
                </div>

                {appsExpanded && apps.length === 0 && (
                    <div className="pl-10 pr-3 py-2 text-xs text-black/30 dark:text-white/30">
                        No applications yet
                    </div>
                )}

                {apps.filter((app) => appsExpanded || pathname.startsWith(`/dashboard/apps/${app.id}`)).map((app) => {
                    const active = pathname.startsWith(`/dashboard/apps/${app.id}`);
                    return (
                        <Link
                            key={app.id}
                            href={`/dashboard/apps/${app.id}`}
                            className={`flex items-center gap-3 pl-10 pr-3 py-1.5 rounded-lg text-sm transition-colors group ${
                                active
                                    ? 'bg-black/5 dark:bg-white/10 font-medium'
                                    : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                            }`}
                        >
                            <span className={`w-2 h-2 rounded-full shrink-0 ${appDot(app)}`} />
                            <span className="truncate">{app.display_name || app.name}</span>
                        </Link>
                    );
                })}

                {/* Instances (dedicated confidential VMs you own) */}
                <Link
                    href="/dashboard/instances"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/instances'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-9 4h.01M12 16h.01" />
                    </svg>
                    Instances
                </Link>

                {/* Volumes (encrypted storage, independent of apps) */}
                <Link
                    href="/dashboard/volumes"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/volumes'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <ellipse cx="12" cy="5" rx="9" ry="3" />
                        <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
                    </svg>
                    Volumes
                </Link>

                {/* Backups (restore points of BYOK apps, deleted apps included) */}
                {backupsOffered && (
                    <Link
                        href="/dashboard/backups"
                        className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                            pathname === '/dashboard/backups'
                                ? 'bg-black/5 dark:bg-white/10 font-medium'
                                : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                        }`}
                    >
                        <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                            <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" />
                            <path d="M3 3v5h5M12 7v5l4 2" />
                        </svg>
                        Backups
                    </Link>
                )}

                {/* Operate: status, on-call and support for the account's apps */}
                <div className="pt-4 pb-1 px-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-black/30 dark:text-white/30">Operate</span>
                </div>

                <Link
                    href="/dashboard/status"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/status' || pathname === '/dashboard/status/'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
                    </svg>
                    Status
                </Link>

                <Link
                    href="/dashboard/oncall"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/oncall' || pathname === '/dashboard/oncall/'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0a3 3 0 11-6 0" />
                    </svg>
                    On-call
                </Link>

                <Link
                    href="/dashboard/support"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/support' || pathname === '/dashboard/support/'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M8 10h.01M12 10h.01M16 10h.01M21 12c0 4.4-4 8-9 8a9.9 9.9 0 01-4-.8L3 20l1.3-3.9A7.9 7.9 0 013 12c0-4.4 4-8 9-8s9 3.6 9 8z" />
                    </svg>
                    Support
                </Link>

                {/* Admin: the account's own administration */}
                <div className="pt-4 pb-1 px-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-black/30 dark:text-white/30">Admin</span>
                </div>

                {/* Team */}
                <Link
                    href="/dashboard/team"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/team'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87m6-1.13a4 4 0 10-4-4 4 4 0 004 4zm6 0a3 3 0 10-2.83-4M7 12a3 3 0 11-2.83-4" />
                    </svg>
                    Team
                </Link>

                {/* Billing */}
                <Link
                    href="/dashboard/billing"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/billing'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M3 10h18M3 10l1.5-5h15L21 10M3 10v9a1 1 0 001 1h16a1 1 0 001-1v-9M7 15h4" />
                    </svg>
                    Billing
                </Link>

                {/* Attributes */}
                <Link
                    href="/dashboard/attributes"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/attributes'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M7 7h.01M7 3h5a1.99 1.99 0 011.41.59l7 7a2 2 0 010 2.82l-5 5a2 2 0 01-2.82 0l-7-7A2 2 0 013 12V7a4 4 0 014-4z" />
                    </svg>
                    Attributes
                </Link>

                {/* Settings */}
                <Link
                    href="/dashboard/settings"
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                        pathname === '/dashboard/settings'
                            ? 'bg-black/5 dark:bg-white/10 font-medium'
                            : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                    }`}
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
                    </svg>
                    Settings
                </Link>

                {/* Resources section */}
                <div className="pt-4 pb-1 px-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-black/30 dark:text-white/30">Resources</span>
                </div>
                <a
                    href="https://docs.privasys.org/solutions/enclave-os/enclave-os-mini/mcp-tools"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60"
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                    MCP Tools Guide
                </a>
                <a
                    href="https://docs.privasys.org"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60"
                >
                    <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                        <path d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                    </svg>
                    Documentation
                </a>

            </nav>
        </aside>
    );
}

// The sidebar in Management: the platform's own administration, for its
// managers, apart from any account.
function ManagementSidebar() {
    const pathname = usePathname();
    const { session } = useAuth();
    const isAdmin = hasAdminRole(session?.roles);
    return (
        <aside className="flex flex-col sticky top-14 max-h-[calc(100vh-3.5rem)]">
            <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
                <div className="pb-1 px-3">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-black/30 dark:text-white/30">Management</span>
                </div>
                {ADMIN_ITEMS.filter(item => !item.adminOnly || isAdmin).map((item) => {
                    const active = pathname === item.href || pathname === item.href + '/' || (item.href !== '/dashboard/admin' && pathname.startsWith(item.href));
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                                active
                                    ? 'bg-black/5 dark:bg-white/10 font-medium'
                                    : 'hover:bg-black/3 dark:hover:bg-white/5 text-black/60 dark:text-white/60'
                            }`}
                        >
                            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
                                <path d={item.icon} />
                            </svg>
                            {item.label}
                        </Link>
                    );
                })}
            </nav>
        </aside>
    );
}

// What the portal shows for where it is working. Everything is keyed on
// the account, so a switch remounts it and every list loads afresh.
function Workspace({ children }: { children: ReactNode }) {
    const { key, management } = useAccount();
    return (
        <>
            <Navbar brandSuffix="Developer" items={NAVBAR_ITEMS} fullWidth trailing={<div className="flex items-center gap-3"><AccountSwitcher />{!management && <CreditBalance key={key} />}<UserMenu /></div>} />
            {/* One key on the wrapper: the sidebar and the page remount together. */}
            <div key={key} className="flex flex-1 pt-14">
                {/* The column stretches with the page and carries the border;
                    the menu inside stays in view as the page scrolls. */}
                <div className="hidden lg:block w-60 shrink-0 border-r border-black/5 dark:border-white/10">
                    {management ? <ManagementSidebar /> : <Sidebar />}
                </div>
                <main className="flex-1 p-6 lg:p-10 min-w-0">
                    {children}
                </main>
            </div>
        </>
    );
}

const FOOTER_LINKS = [
    { label: 'Legal', href: 'https://privasys.org/legal', external: true },
    { label: 'Privacy', href: 'https://privasys.org/legal/privacy', external: true },
    { label: 'Terms', href: 'https://privasys.org/legal/terms', external: true },
    { label: 'Modern Slavery', href: 'https://privasys.org/legal/modern-slavery', external: true },
    { label: 'GitHub', href: 'https://github.com/Privasys', external: true }
];

function buildVersionString(): string | undefined {
    const version = process.env.NEXT_PUBLIC_APP_VERSION;
    const sha = process.env.NEXT_PUBLIC_GIT_SHA;
    if (!version) return undefined;
    return `v${version}${sha ? ` (${sha})` : ''}`;
}

export default function PlatformLayout({ children }: { children: ReactNode }) {
    const { session, loading, signIn, expired } = useAuth();
    const triggered = useRef(false);

    // Auto-trigger sign-in modal on first visit (no prior session).
    // Skip when session expired mid-use — show a banner instead.
    useEffect(() => {
        if (loading || session || triggered.current || expired) return;
        triggered.current = true;
        signIn().catch(() => {
            window.location.href = '/';
        });
    }, [loading, session, signIn, expired]);

    // Reset trigger when session is cleared (e.g. token expired then re-auth).
    useEffect(() => {
        if (!session) triggered.current = false;
    }, [session]);

    // Session expired mid-use — show a banner instead of silently popping auth.
    if (expired && !session) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="max-w-sm text-center space-y-4">
                    <div className="mx-auto w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
                        <svg className="w-6 h-6 text-amber-600 dark:text-amber-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    </div>
                    <h2 className="text-lg font-semibold">Session expired</h2>
                    <p className="text-sm text-black/50 dark:text-white/50">
                        Your session has expired. Please sign in again to continue.
                    </p>
                    <button
                        onClick={() => signIn().catch(() => { window.location.href = '/'; })}
                        className="px-4 py-2 text-sm font-medium rounded-lg bg-black text-white dark:bg-white dark:text-black hover:opacity-80 transition-opacity"
                    >
                        Sign in
                    </button>
                </div>
            </div>
        );
    }

    if (loading || !session) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="animate-pulse text-sm text-black/50 dark:text-white/50">Loading…</div>
            </div>
        );
    }

    return (
        <SSEProvider>
            <ConfirmProvider>
                <AccountProvider>
                    <Workspace>{children}</Workspace>
                </AccountProvider>
                <Footer
                    companyLine="Privasys Ltd. Registered Company UK-16866500."
                    links={FOOTER_LINKS}
                    version={buildVersionString()}
                    fullWidth
                    className="!mt-0"
                />
            </ConfirmProvider>
        </SSEProvider>
    );
}
