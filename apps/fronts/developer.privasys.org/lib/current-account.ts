// The account the portal works in.
//
// A person can belong to several accounts: their personal one and any
// organisation accounts. The portal shows one at a time, chosen in the top
// bar, and names it to the control plane on every request
// (X-Privasys-Account), which checks the person belongs to it. Each tab keeps
// its own choice, so a tab working elsewhere does not move this one at its
// next reload; a new tab starts from the last choice made in this browser. A
// link can carry it as ?account=.
// MANAGEMENT stands for the platform's administration, which is no account:
// its requests name none.

const STORAGE_KEY = 'privasys.account';
export const ACCOUNT_HEADER = 'X-Privasys-Account';
export const MANAGEMENT = 'management';

let current: string | null = null;
let loaded = false;

function load(): void {
    if (loaded || typeof window === 'undefined') return;
    loaded = true;
    try {
        const fromLink = new URLSearchParams(window.location.search).get('account');
        if (fromLink) {
            setCurrentAccountId(fromLink);
            return;
        }
        current = window.sessionStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(STORAGE_KEY);
        if (current) window.sessionStorage.setItem(STORAGE_KEY, current);
    } catch {
        current = null;
    }
}

/** The account id the portal works in, MANAGEMENT, or null before it is known. */
export function getCurrentAccountId(): string | null {
    load();
    return current;
}

/** Remembers where the portal works. */
export function setCurrentAccountId(id: string | null): void {
    current = id;
    loaded = true;
    try {
        for (const store of [window.sessionStorage, window.localStorage]) {
            if (id) store.setItem(STORAGE_KEY, id);
            else store.removeItem(STORAGE_KEY);
        }
    } catch {
        // Not remembered; the choice still holds for this page.
    }
}

/** The header that names the account, when the portal works in one. */
export function accountHeaders(): Record<string, string> {
    const id = getCurrentAccountId();
    return id && id !== MANAGEMENT ? { [ACCOUNT_HEADER]: id } : {};
}
