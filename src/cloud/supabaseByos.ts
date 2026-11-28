export interface SupabaseByosConfig {
  projectUrl: string;
  publishableKey: string;
}

export interface SupabaseProbeResult {
  projectHost: string;
  authApi: 'reachable';
  dataApi: 'reachable';
  /** The anonymous role is intentionally not granted direct access to private room tables. */
  roomTable: 'available' | 'protected' | 'missing';
  /** Versioned health RPC is intentionally safe to expose to the public client role. */
  schemaStatus: 'ready' | 'missing' | 'outdated';
  schemaVersion: number | null;
  requiredSchemaVersion: 7;
  checkedAt: number;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

interface SupabaseApiError { code?: string; message: string; }

function normalizeProjectUrl(value: string): URL {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 300) throw new Error('Enter a valid Supabase Project URL.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('The Supabase Project URL is not a valid URL.'); }
  const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localHttp) throw new Error('Supabase must use HTTPS. HTTP is allowed only for localhost development.');
  if (!url.hostname || url.username || url.password || url.search || url.hash) throw new Error('Use only the Supabase project origin, without credentials, query parameters or fragments.');
  if (url.pathname !== '/' && url.pathname !== '') throw new Error('Use the Supabase project origin only; do not include a path.');
  url.pathname = '';
  return url;
}

async function readApiError(response: Response): Promise<SupabaseApiError> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const message = ['message', 'msg', 'error_description', 'error'].map((key) => parsed[key]).find((value): value is string => typeof value === 'string');
    return { code: typeof parsed.code === 'string' ? parsed.code : undefined, message: (message ?? text).replace(/[\r\n\t]+/g, ' ').slice(0, 240) };
  } catch { return { message: text.replace(/[\r\n\t]+/g, ' ').slice(0, 180) || `HTTP ${response.status}` }; }
}

async function requestWithTimeout(fetcher: FetchLike, url: string, key: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { method: 'GET', headers: { apikey: key, Accept: 'application/json' }, signal: controller.signal, cache: 'no-store' });
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Connection timed out. Check the Project URL and network.');
    throw new Error(error instanceof Error ? error.message : 'Could not reach the Supabase project.');
  } finally { clearTimeout(timeout); }
}

/** Checks Auth, Data API and the versioned DRT schema using only a public client key. */
export async function probeSupabaseProject(
  config: SupabaseByosConfig,
  fetcher: FetchLike = globalThis.fetch.bind(globalThis),
  timeoutMs = 10_000,
): Promise<SupabaseProbeResult> {
  const base = normalizeProjectUrl(config.projectUrl);
  const key = config.publishableKey.trim();
  if (key.length < 20 || key.length > 4096 || /\s/.test(key)) throw new Error('Enter a valid Supabase publishable or legacy anon key.');
  if (key.startsWith('sb_secret_')) throw new Error('A Supabase secret key cannot be used in a client plugin. Use the public publishable key.');
  const jwtPayload = key.split('.')[1];
  if (jwtPayload) {
    try {
      const normalized = jwtPayload.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
      const claims = JSON.parse(decoded) as Record<string, unknown>;
      if (claims.role === 'service_role') throw new Error('A service_role key cannot be used in a client plugin. Use the public anon key or publishable key.');
    } catch (error) { if (error instanceof Error && /service_role key cannot be used/.test(error.message)) throw error; }
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60_000) throw new Error('Invalid connection-test timeout.');

  const auth = await requestWithTimeout(fetcher, new URL('/auth/v1/settings', base).toString(), key, timeoutMs);
  if (!auth.ok) { const detail = await readApiError(auth); throw new Error(`Supabase Auth is not reachable (${auth.status}). ${detail.message}`); }

  // A permission-denied response is expected and proves that the private table exists.
  const tableUrl = new URL('/rest/v1/drt_rooms', base);
  tableUrl.searchParams.set('select', 'id'); tableUrl.searchParams.set('limit', '0');
  const data = await requestWithTimeout(fetcher, tableUrl.toString(), key, timeoutMs);
  let roomTable: SupabaseProbeResult['roomTable'] = 'available';
  if (!data.ok) {
    const detail = await readApiError(data);
    const permissionDenied = detail.code === '42501' || /permission denied for (?:table|relation) [\"']?drt_rooms/i.test(detail.message);
    const missing = detail.code === 'PGRST205' || /could not find the table .*drt_rooms.*schema cache/i.test(detail.message) || /relation [\"']?public\.drt_rooms[\"']? does not exist/i.test(detail.message);
    if (permissionDenied) roomTable = 'protected';
    else if (missing) roomTable = 'missing';
    else throw new Error(`Supabase Data API check failed (${data.status}). ${detail.message}`);
  }

  if (roomTable === 'missing') {
    return { projectHost: base.host, authApi: 'reachable', dataApi: 'reachable', roomTable, schemaStatus: 'missing', schemaVersion: null, requiredSchemaVersion: 7, checkedAt: Date.now() };
  }

  // This RPC exposes only a static schema version/status and no room/user data.
  // It is granted to anon by the bundled setup SQL so onboarding can verify the
  // complete server schema without signing in or creating a throwaway Auth user.
  const healthUrl = new URL('/rest/v1/rpc/drt_health_check', base);
  const health = await requestWithTimeout(fetcher, healthUrl.toString(), key, timeoutMs);
  if (health.ok) {
    let body: unknown = null;
    try { body = await health.json(); } catch { /* malformed response is outdated/unknown */ }
    const row = Array.isArray(body) ? body[0] : body;
    const record = typeof row === 'object' && row !== null && !Array.isArray(row) ? row as Record<string, unknown> : {};
    const version = Number.isInteger(record.schema_version) ? Number(record.schema_version) : null;
    const schemaStatus = version === 7 && record.status === 'ready' ? 'ready' : 'outdated';
    return { projectHost: base.host, authApi: 'reachable', dataApi: 'reachable', roomTable, schemaStatus, schemaVersion: version, requiredSchemaVersion: 7, checkedAt: Date.now() };
  }

  const healthError = await readApiError(health);
  const healthMissing = health.status === 404 || healthError.code === 'PGRST202' || healthError.code === '42883'
    || /function .*drt_health_check.*(not found|does not exist)|could not find the function/i.test(healthError.message);
  const healthBlocked = health.status === 401 || health.status === 403 || healthError.code === '42501'
    || /permission denied/i.test(healthError.message);
  if (healthMissing || healthBlocked) {
    return { projectHost: base.host, authApi: 'reachable', dataApi: 'reachable', roomTable, schemaStatus: 'outdated', schemaVersion: null, requiredSchemaVersion: 7, checkedAt: Date.now() };
  }
  throw new Error(`Supabase schema check failed (${health.status}). ${healthError.message}`);
}
