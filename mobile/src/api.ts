import { QueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { SERVER } from './config';
import { storage } from './storage';

const KEY = 'refresh-token';
let access: string | null = null;
let refreshing: Promise<boolean> | null = null;

/** status 0: the server was not reached, so it is unknown whether the request had an effect. */
export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
// 'always': without internet an action fails at once. The default would hold it back and start charging by itself later.
export const queryClient = new QueryClient({ defaultOptions: { mutations: { networkMode: 'always' }, queries: { networkMode: 'always', staleTime: 10_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) } } });
export const useLogin = create<{ state: 'loading' | 'in' | 'out' }>(() => ({ state: 'loading' }));

async function keep(t: { accessToken: string; refreshToken: string } | null) {
  access = t?.accessToken ?? null;
  if (t) await storage.set(KEY, t.refreshToken); else await storage.remove(KEY);
}
async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 45_000); // a charger may take 30 s to answer
  try {
    return await fetch(`${SERVER}/api/v1${path}`, { method, signal: stop.signal, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', ...(access ? { authorization: `Bearer ${access}` } : {}), ...headers } });
  } catch { throw new ApiError(0, 'No connection. Check your internet and try again.'); } finally { clearTimeout(timer); }
}
/** Each refresh token works once, so parallel requests share one refresh. */
function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    const refreshToken = await storage.get(KEY);
    if (!refreshToken) return false;
    const res = await send('POST', '/auth/refresh', { refreshToken });
    if (!res.ok && res.status !== 401) throw new ApiError(res.status, 'The server has a problem. Try again shortly.');
    await keep(res.ok ? await res.json() : null);
    return res.ok;
  })().finally(() => { refreshing = null; });
  return refreshing;
}
export async function api<T = any>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  if (!access && useLogin.getState().state === 'in') await refresh();
  let res = await send(method, path, body, headers);
  if (res.status === 401 && useLogin.getState().state === 'in') {
    if (await refresh()) res = await send(method, path, body, headers);
    if (res.status === 401) await end();
  }
  const text = await res.text();
  if (!res.ok) {
    let message: unknown;
    try { message = JSON.parse(text).message; } catch { /* not JSON */ }
    throw new ApiError(res.status, Array.isArray(message) ? message.join('. ') : typeof message === 'string' ? message : 'Something went wrong. Try again.');
  }
  return (text ? JSON.parse(text) : undefined) as T;
}
/** A token that is valid now, for sockets and downloads. */
export async function token(): Promise<string> { await api('GET', '/users/me'); return access!; }

export async function restore() { useLogin.setState({ state: (await storage.get(KEY)) ? 'in' : 'out' }); }
export async function logIn(phone: string, code: string) { await keep(await api('POST', '/auth/otp/verify', { phone, code })); useLogin.setState({ state: 'in' }); }
async function end() { await keep(null); queryClient.clear(); useLogin.setState({ state: 'out' }); }
export async function logOut() { await api('POST', '/auth/logout').catch(() => undefined); await end(); }
