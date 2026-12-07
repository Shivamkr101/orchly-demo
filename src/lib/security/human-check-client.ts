/**
 * The browser half of the human check (server half in bot-check.ts). Protected requests go out
 * as normal. When one comes back 403 `human_check`, a Turnstile challenge runs (invisible unless
 * Cloudflare wants an interaction), the token is exchanged for a 30-minute human pass, and the
 * request is sent once more. Concurrent refusals share one challenge.
 */
import { HUMAN_CHECK_CODE } from './human-check-code';

export interface ProtectedRoute {
  path: string;
  method: string;
}

interface TurnstileApi {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const ACTION = 'human_check';

let scriptLoad: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  scriptLoad ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile did not load.')));
    script.onerror = () => reject(new Error('Turnstile did not load.'));
    document.head.append(script);
  }).catch((err) => {
    scriptLoad = null;
    throw err;
  });
  return scriptLoad;
}

/** Runs one challenge and resolves with its token. Shown in a corner only if it needs a click. */
async function solveChallenge(siteKey: string): Promise<string> {
  const turnstile = await loadTurnstile();
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
  document.body.append(host);
  return new Promise<string>((resolve, reject) => {
    let widgetId = '';
    const finish = (settle: () => void) => {
      if (widgetId) turnstile.remove(widgetId);
      host.remove();
      settle();
    };
    widgetId = turnstile.render(host, {
      sitekey: siteKey,
      action: ACTION,
      appearance: 'interaction-only',
      callback: (token: string) => finish(() => resolve(token)),
      'error-callback': () => finish(() => reject(new Error('The human check failed.'))),
      'timeout-callback': () => finish(() => reject(new Error('The human check timed out.'))),
    });
  });
}

let passRequest: Promise<boolean> | null = null;

/** One challenge and exchange at a time; every refused request waits on the same one. */
function obtainPass(send: typeof fetch, siteKey: string): Promise<boolean> {
  passRequest ??= solveChallenge(siteKey)
    .then((token) =>
      send('/api/security/human-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    )
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      passRequest = null;
    });
  return passRequest;
}

async function asksForHumanCheck(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  const body = (await res.clone().json().catch(() => null)) as { code?: unknown } | null;
  return body?.code === HUMAN_CHECK_CODE;
}

/** Wraps window.fetch so the listed same-origin routes recover from a human check by themselves. */
export function installHumanCheck(siteKey: string, routes: readonly ProtectedRoute[]): void {
  const send = window.fetch.bind(window);
  const isProtected = (req: Request) => {
    const url = new URL(req.url);
    return url.origin === location.origin && routes.some((r) => r.path === url.pathname && r.method === req.method);
  };

  window.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!isProtected(request)) return send(input, init);
    const retry = request.clone();
    const res = await send(request);
    if (!(await asksForHumanCheck(res))) return res;
    return (await obtainPass(send, siteKey)) ? send(retry) : res;
  };
}
