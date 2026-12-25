/** Talks to the backend. The access token lives in memory; the refresh token in this tab only. */
const BASE = '/api/v1';
const KEY = 'refresh-token';
let access: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onEnd: () => void = () => undefined;

export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export const whenSessionEnds = (f: () => void) => { onEnd = f; };
export const hasSession = () => sessionStorage.getItem(KEY) !== null;

function keep(t: { accessToken: string; refreshToken: string } | null) {
  access = t?.accessToken ?? null;
  if (t) sessionStorage.setItem(KEY, t.refreshToken); else sessionStorage.removeItem(KEY);
}
async function send(method: string, path: string, body?: unknown, key?: string): Promise<Response> {
  try {
    return await fetch(BASE + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}), ...(access ? { authorization: `Bearer ${access}` } : {}) } });
  } catch { throw new ApiError(0, 'The server cannot be reached. Check your connection.'); }
}
/** Each refresh token works once, so parallel requests share one refresh. */
function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    const res = await send('POST', '/auth/refresh', { refreshToken: sessionStorage.getItem(KEY) ?? '-' });
    if (!res.ok && res.status !== 401) throw new ApiError(res.status, 'The server is busy. Try again shortly.');
    keep(res.ok ? await res.json() : null);
    return res.ok;
  })().finally(() => { refreshing = null; });
  return refreshing;
}
async function request(method: string, path: string, body?: unknown, key?: string): Promise<Response> {
  if (!access && hasSession()) await refresh();
  let res = await send(method, path, body, key);
  if (res.status === 401 && hasSession() && (await refresh())) res = await send(method, path, body, key);
  if (res.status === 401) { keep(null); onEnd(); }
  if (!res.ok) {
    const message = (await res.json().catch(() => null))?.message;
    throw new ApiError(res.status, Array.isArray(message) ? message.join('. ') : (message ?? `Request failed (${res.status})`));
  }
  return res;
}
export async function api<T = any>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  const text = await (await request(method, path, body, key)).text();
  return (text ? JSON.parse(text) : undefined) as T;
}
export const download = async (path: string) => (await request('GET', path)).blob();
export async function login(email: string, password: string) {
  const res = await send('POST', '/auth/admin/login', { email, password });
  if (!res.ok) throw new ApiError(res.status, res.status === 401 ? 'Wrong email or password' : res.status === 429 ? 'Too many tries. Wait a minute.' : 'Login failed');
  keep(await res.json());
}
export async function logout() { await api('POST', '/auth/logout').catch(() => undefined); keep(null); onEnd(); }
export function saveFile(blob: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
