import { readStorage, removeStorage, writeStorage } from '../../auth/safe-browser-storage';

/**
 * localStorage. "Create a free account to see your full result" was pressed on /try: the sign-in that follows (a new account or an existing one)
 * keeps the try without asking again. localStorage and not sessionStorage, because the link in the verification email opens a new tab.
 * It holds the time of the press and, once somebody signed in after it, that account's id: from then on it counts for that account only.
 */
export const KEEP_INTENT_KEY = 'comarker:free-trial-keep-intent';
/** How long the press waits for a sign-in. Short, because the next person on a shared computer must not get the try; after it the banner asks. */
export const KEEP_INTENT_MS = 60 * 60 * 1000;
/** Which words the press agreed to. A press on an earlier version's button (without this number) does not count: the banner asks instead. */
const WORDS = 3;

export function rememberKeepIntent(now = Date.now()): void { writeStorage(KEEP_INTENT_KEY, JSON.stringify({ at: now, words: WORDS })); }
export function forgetKeepIntent(): void { removeStorage(KEEP_INTENT_KEY); }

function parse(raw: string): { at?: unknown; account?: unknown; words?: unknown } | null {
  try { return JSON.parse(raw) as { at?: unknown; account?: unknown; words?: unknown } | null; } catch { return null; } // not ours: forgotten below
}

/** Whether this account's sign-in follows the press. The first account that asks in time gets it; it then stays (the try may still be marked). */
export function claimKeepIntent(account: string | null, now = Date.now()): boolean {
  const raw = readStorage(KEEP_INTENT_KEY);
  if (!raw || !account) return false;
  const saved = parse(raw);
  if (saved?.words !== WORDS) { forgetKeepIntent(); return false; }
  if (typeof saved?.account === 'string') return saved.account === account;
  if (typeof saved?.at === 'number' && now >= saved.at && now - saved.at <= KEEP_INTENT_MS) {
    writeStorage(KEEP_INTENT_KEY, JSON.stringify({ at: saved.at, account, words: WORDS }));
    return true;
  }
  forgetKeepIntent();
  return false;
}
