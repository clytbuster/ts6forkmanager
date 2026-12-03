import axios from 'axios';
import type { PortalProfile, PortalServerEntry, PortalTokens } from '@ts6/common';

// The portal's own API client and sign-in store, apart from the admin interface's (api/client.ts,
// stores/auth.store.ts) so nothing of the admin side is loaded on /portal.

const STORAGE_KEY = 'ts6-portal-auth';

export function readTokens(): PortalTokens | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PortalTokens) : null;
  } catch { return null; }
}
export function writeTokens(tokens: PortalTokens | null): void {
  try {
    if (tokens) localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens));
    else localStorage.removeItem(STORAGE_KEY);
  } catch { /* private window: the sign-in lasts for this page only */ }
  memory = tokens;
  listeners.forEach((l) => l());
}
let memory: PortalTokens | null = readTokens();
const listeners = new Set<() => void>();
export const portalSession = {
  get: () => memory,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
};

/**
 * The portal's HTTP client: base /api/portal, the portal sign-in attached, a 401 renewed once through the
 * refresh token. A portal function's API module uses this one (e.g. `portalHttp.get('/<function id>/...')`).
 */
export const portalHttp = axios.create({ baseURL: '/api/portal', timeout: 15000, headers: { 'Content-Type': 'application/json' } });
const api = portalHttp;
api.interceptors.request.use((cfg) => {
  if (memory?.accessToken) cfg.headers.Authorization = `Bearer ${memory.accessToken}`;
  return cfg;
});

let refreshing: Promise<string | null> | null = null;
/**
 * A refresh token works once (a used one ends the sign-in), so the requests of a page share one refresh
 * and tabs take turns through Web Locks where the browser has them; a tab whose turn comes late takes
 * the tokens another tab stored meanwhile.
 */
function freshAccessToken(used: string | undefined): Promise<string | null> {
  refreshing ??= (async () => {
    const renew = async () => {
      const stored = readTokens();
      if (stored?.accessToken && stored.accessToken !== used) { memory = stored; return stored.accessToken; }
      if (!stored?.refreshToken) { writeTokens(null); return null; }
      try {
        const res = await axios.post('/api/portal/auth/refresh', { refreshToken: stored.refreshToken });
        writeTokens(res.data as PortalTokens);
        return (res.data as PortalTokens).accessToken;
      } catch (err: any) {
        // Only a refusal ends the sign-in; a network hiccup does not.
        if (err?.response?.status === 401 || err?.response?.status === 400) writeTokens(null);
        return null;
      }
    };
    const locks = (navigator as any).locks;
    return locks ? locks.request('ts6-portal-refresh', renew) : renew();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

api.interceptors.response.use(undefined, async (error) => {
  const original = error.config;
  if (error.response?.status === 401 && original && !original._retried && memory) {
    original._retried = true;
    const token = await freshAccessToken(original.headers?.Authorization?.toString().slice(7));
    if (token) {
      original.headers.Authorization = `Bearer ${token}`;
      return api(original);
    }
  }
  return Promise.reject(error);
});

export const portalApi = {
  servers: () => api.get('/servers').then((r) => r.data as PortalServerEntry[]),
  requestCode: (body: { configId: number; sid: number; identity: string }) => api.post('/login/request', body).then((r) => r.data as { requestId: string }),
  verify: (body: { requestId: string; code: string }) => api.post('/login/verify', body).then((r) => r.data as PortalTokens),
  me: () => api.get('/me').then((r) => r.data as PortalProfile),
  logout: async () => {
    const refreshToken = memory?.refreshToken;
    writeTokens(null);
    if (refreshToken) await axios.post('/api/portal/auth/logout', { refreshToken }).catch(() => {});
  },
};
