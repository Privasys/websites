'use client';

// The notice an app's visitors see while it is being redeployed.
//
// During a redeploy the platform answers the app's addresses with a
// maintenance page of its own, under a fixed heading, instead of an error.
// The owner can add a short plain-text message to it. It is shown as text,
// never as HTML or links.

import { useEffect, useState } from 'react';
import { getMaintenanceMessage, setMaintenanceMessage } from '~/lib/api';
import type { MaintenanceMessage } from '~/lib/api';

const MAX = 280;

export function AppMaintenanceMessage({ token, appId }: { token: string; appId: string }) {
    const [current, setCurrent] = useState<MaintenanceMessage | null>(null);
    const [draft, setDraft] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        let live = true;
        getMaintenanceMessage(token, appId)
            .then(m => { if (live) { setCurrent(m); setDraft(m.message); } })
            .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Could not load the message'); });
        return () => { live = false; };
    }, [token, appId]);

    if (!current) {
        return error ? <div className="text-xs text-red-600 dark:text-red-400">{error}</div> : null;
    }

    const length = [...draft.trim()].length;
    const changed = draft.trim() !== current.message;

    async function save() {
        setSaving(true);
        setError(null);
        setSaved(false);
        try {
            const m = await setMaintenanceMessage(token, appId, draft);
            setCurrent({ ...current!, ...m });
            setDraft(m.message);
            setSaved(true);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not save the message');
        } finally {
            setSaving(false);
        }
    }

    return (
        <section className="rounded-xl border border-black/10 dark:border-white/10 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-black/10 dark:border-white/10 bg-black/2 dark:bg-white/2">
                <h2 className="text-sm font-semibold">Maintenance message</h2>
            </div>
            <div className="p-4 space-y-3">
                <p className="text-xs text-black/60 dark:text-white/60">
                    While the app is being redeployed, its addresses show a Privasys maintenance page instead of an error. You can add a short message to it, shown as plain text.
                </p>
                {current.can_manage ? (
                    <>
                        <textarea
                            value={draft}
                            onChange={e => { setDraft(e.target.value); setSaved(false); }}
                            rows={3}
                            maxLength={MAX * 2}
                            placeholder="For example: We are updating the app. It will be back in a few minutes."
                            className="w-full rounded-md border border-black/10 dark:border-white/10 bg-transparent px-3 py-2 text-sm"
                        />
                        <div className="flex items-center justify-between gap-3">
                            <span className={`text-[11px] ${length > MAX ? 'text-red-600 dark:text-red-400' : 'text-black/40 dark:text-white/40'}`}>
                                {length} / {MAX}
                            </span>
                            <div className="flex items-center gap-3">
                                {saved && <span className="text-[11px] text-emerald-700 dark:text-emerald-400">Saved</span>}
                                <button
                                    type="button"
                                    onClick={save}
                                    disabled={saving || !changed || length > MAX}
                                    className="px-3 py-1.5 text-xs font-medium rounded-md bg-black text-white dark:bg-white dark:text-black disabled:opacity-40">
                                    {saving ? 'Saving…' : 'Save'}
                                </button>
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="text-sm whitespace-pre-wrap">
                        {current.message || <span className="text-black/40 dark:text-white/40">The default message is shown.</span>}
                    </div>
                )}
                {error && <div className="text-xs text-red-600 dark:text-red-400">{error}</div>}
            </div>
        </section>
    );
}
