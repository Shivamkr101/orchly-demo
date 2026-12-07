/**
 * Keeps chosen query families (PERSISTED / PERSISTED_PREFIXES) in sessionStorage for the tab's life,
 * so a reload paints the last numbers at once instead of skeletons. Restored entries are stale and
 * always refetched: a first paint, never an answer. Workspace pages are not server-rendered, so
 * restoring before the first client render cannot cause a hydration mismatch.
 */
import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';
import { publicEnv } from '@/lib/public-env';

const KEY_PREFIX = 'orchly:query-cache:v2';

/**
 * The signed-in user's id, read from the Supabase auth cookie, so one person's numbers can never be
 * restored for another in a shared tab. It only scopes the cache key; nothing is trusted from it.
 */
function currentUserId(): string | null {
  try {
    const ref = new URL(publicEnv().supabaseUrl).hostname.split('.')[0];
    const chunks = document.cookie
      .split('; ')
      .filter((c) => c.startsWith(`sb-${ref}-auth-token`))
      .sort();
    if (!chunks.length) return null;
    const raw = decodeURIComponent(chunks.map((c) => c.slice(c.indexOf('=') + 1)).join('')).replace(/^base64-/, '');
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(json)?.user?.id ?? null;
  } catch {
    return null;
  }
}
// Past this size a write is skipped rather than risk the storage quota.
const MAX_BYTES = 2_000_000;
// One query bigger than this is left out, so a huge citation table cannot crowd out everything else.
const MAX_QUERY_BYTES = 300_000;

/*
 * WHICH QUERIES ARE KEPT. A query is persisted when its key's first element is listed in PERSISTED
 * exactly, or starts with one of PERSISTED_PREFIXES. Name new query keys so they match, e.g.
 * ['ai-traffic-overview', ws, rangeKey(...)], ['site-health-issues', ws, ...], ['pages', ws, ...].
 * Keep dates in keys as calendar days (src/lib/dates/calendar.ts) so a reload finds the same key.
 * Anything user-specific beyond the signed-in user (who is already scoped into the storage key) or
 * anything secret must not use these names.
 */
const PERSISTED = new Set([
  // Organic Traffic
  'organic-status',
  'gsc-kpis', 'gsc-timeseries', 'gsc-dimension', 'gsc-group', 'gsc-segments',
  'organic-kpis', 'organic-timeseries',
  'ga-dimension', 'ga-group', 'ga-events',
  'combined-dimension', 'combined-group',
  'bing-dimension',
  'gsc-indexing', 'gsc-indexing-pages', 'gsc-settings',
]);

const PERSISTED_PREFIXES = [
  'ai-', 'perception', 'fanout-', 'shopping-', 'ai-traffic-', 'site-health-', 'pages', 'page-detail',
  'subscription', 'setup-status', 'prompt-limits', 'missing-mentions', 'citations-',
];

export const isPersisted = (key: readonly unknown[]) => {
  const head = key[0];
  if (typeof head !== 'string') return false;
  return PERSISTED.has(head) || PERSISTED_PREFIXES.some((p) => head.startsWith(p));
};

function fitsOne(data: unknown): boolean {
  try {
    return (JSON.stringify(data)?.length ?? 0) <= MAX_QUERY_BYTES;
  } catch {
    return false;
  }
}

/** Whose cache this tab is keeping, and whether the cache subscription is already running. */
let storageKey: string | null = null;
let subscribed = false;

/**
 * Restore this user's kept results and start keeping new ones. Safe to call again: on sign-in it
 * re-arms for whoever is signed in now, and it does nothing while nobody is.
 */
export function persistQueries(client: QueryClient) {
  if (typeof window === 'undefined') return;
  const userId = currentUserId();
  if (!userId) return; // signed out, or the cookie is unreadable: nothing to restore or keep
  const key = `${KEY_PREFIX}:${userId}`;
  if (key === storageKey) return;
  storageKey = key;

  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const state = JSON.parse(raw);
      // Stale on arrival: shown immediately, refetched as soon as anything uses them.
      for (const q of state.queries ?? []) q.state.dataUpdatedAt = 0;
      hydrate(client, state);
    }
  } catch {
    /* unreadable or unavailable storage: start empty */
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    if (!storageKey) return;
    try {
      const state = dehydrate(client, {
        shouldDehydrateQuery: (q) => q.state.status === 'success' && isPersisted(q.queryKey) && fitsOne(q.state.data),
      });
      const json = JSON.stringify(state);
      if (json.length <= MAX_BYTES) sessionStorage.setItem(storageKey, json);
    } catch {
      /* storage full or unavailable: the cache just does not survive a reload */
    }
  };

  if (subscribed) return;
  subscribed = true;
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || !isPersisted(event.query.queryKey)) return;
    clearTimeout(timer);
    timer = setTimeout(write, 300);
  });
  // A reload inside the debounce window would otherwise leave the last results unsaved.
  window.addEventListener('pagehide', () => { clearTimeout(timer); write(); });
}

/** Forget everything kept for this tab. Called on sign-out. */
export function clearPersistedQueries() {
  storageKey = null;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && (k.startsWith(KEY_PREFIX) || k.startsWith('orchly:home-summary:'))) sessionStorage.removeItem(k);
    }
  } catch {
    /* storage unavailable: nothing to clear */
  }
}
