/**
 * Las aplicaciones del ecosistema vistas desde Authoriza: si responden, cuánto
 * se usan y cómo terminó su último despliegue. Cada una se consulta por su
 * lado: si una falla, las demás se muestran igual.
 */
export interface AppActivity { userId?: string; email?: string; lastAt: string; events7: number; events30: number }

export interface AppDeploy {
  /** 'success' | 'failure' | 'cancelled' | 'running' | … */
  result: string;
  at: string;
  url: string;
}

export interface AppStatus {
  application: string;
  up: boolean;
  /** Por qué no hay datos, para mostrarlo tal cual. */
  detail: string | null;
  latencyMs: number | null;
  startedAt: string | null;
  activity: AppActivity[] | null;
  metrics: Record<string, number> | null;
}

export interface AppConfig {
  name: string;
  repo: string;
  /** Variable con la dirección; sin ella, la del contenedor en producción o la local. */
  env?: string;
  container?: string;
  port?: number;
  /** FactoNet no reporta uso: solo se revisa que responda. */
  metrics?: boolean;
}

export const ECOSYSTEM_APPS: AppConfig[] = [
  { name: 'Authoriza', repo: 'Backend_Authoriza' },
  { name: 'Inout', repo: 'Backend_Inout', env: 'INOUT_API_URL', container: 'cyclonet-inout-api', port: 3001, metrics: true },
  { name: 'FactoNet', repo: 'Backend_Factonet', env: 'FACTONET_API_URL', container: 'cyclonet-factonet-api', port: 3003 },
  { name: 'Kiri', repo: 'Backend_AidCash', env: 'KIRI_API_URL', container: 'cyclonet-kiri-api', port: 4000, metrics: true },
  { name: 'Shotra', repo: 'Backend_Shotra', env: 'SHOTRA_API_URL', container: 'cyclonet-shotra-api', port: 4100, metrics: true },
  { name: 'Magenta', repo: 'Backend_Magenta', env: 'MAGENTA_API_URL', container: 'cyclonet-magenta-api', port: 4300, metrics: true },
  { name: 'Kotiza', repo: 'Backend_Cotizador', env: 'KOTIZA_API_URL', container: 'cyclonet-kotiza-api', port: 4400, metrics: true },
];

const TIMEOUT_MS = 6_000;

export function baseUrl(app: AppConfig, env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = (app.env && env[app.env]) || '';
  const url = fromEnv || (env.NODE_ENV === 'production' ? `http://${app.container}:${app.port}` : `http://localhost:${app.port}`);
  return url.replace(/\/+$/, '').replace(/\/api$/, '');
}

export async function checkApp(app: AppConfig, fetcher: typeof fetch = fetch): Promise<AppStatus> {
  const base: AppStatus = { application: app.name, up: true, detail: null, latencyMs: null, startedAt: null, activity: null, metrics: null };
  if (!app.container) return { ...base, latencyMs: 0, startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString() };

  const started = Date.now();
  try {
    const res = await fetcher(`${baseUrl(app)}/api${app.metrics ? '/internal/metrics' : ''}`, {
      headers: app.metrics ? { 'x-internal-key': process.env.INTERNAL_API_KEY || '' } : {},
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;
    if (res.status >= 500) return { ...base, up: false, latencyMs, detail: `Responde con error ${res.status}` };
    if (!app.metrics) return { ...base, latencyMs };
    if (res.status === 401 || res.status === 403) return { ...base, latencyMs, detail: 'No aceptó la clave interna: sin datos de uso' };
    if (!res.ok) return { ...base, latencyMs, detail: 'Su versión todavía no entrega datos de uso' };
    const body: any = await res.json();
    return {
      ...base, latencyMs,
      startedAt: body?.startedAt || null,
      activity: Array.isArray(body?.activity) ? body.activity.filter((a: any) => a?.lastAt) : [],
      metrics: body?.metrics || {},
    };
  } catch (err) {
    const timeout = (err as Error)?.name === 'TimeoutError';
    return { ...base, up: false, detail: timeout ? 'No respondió a tiempo' : 'No responde' };
  }
}

/** Último despliegue a producción, según GitHub Actions (los repos son públicos: no usa credenciales). */
export async function lastDeploy(app: AppConfig, fetcher: typeof fetch = fetch): Promise<AppDeploy | null> {
  try {
    const res = await fetcher(
      `https://api.github.com/repos/ti-cyclonet/${app.repo}/actions/workflows/deploy.yml/runs?branch=master&per_page=1`,
      { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    if (!res.ok) return null;
    const run = ((await res.json()) as any)?.workflow_runs?.[0];
    if (!run) return null;
    return { result: run.status === 'completed' ? run.conclusion || 'unknown' : 'running', at: run.updated_at || run.created_at, url: run.html_url };
  } catch {
    return null;
  }
}
