import type {
  AgentTool,
  AgentToolWebhookConfig,
  ToolWebhookBodyFormat,
  ToolWebhookMethod,
} from '../src/types/agent';
import { validateSafeWebhookUrl } from './leadSync';

const ALLOWED_ENV_VAR_RE = /^(CALCULATOR|TOOL_API|ESTIMATOR|EXT_API)_[A-Z0-9_]{1,52}$/;
const VALID_HEADER_NAME_RE = /^[A-Za-z0-9-]{1,64}$/;
const VALID_BODY_FIELD_RE = /^[A-Za-z0-9_]{1,48}$/;
const FORBIDDEN_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'transfer-encoding',
  'cookie',
  'set-cookie',
  'origin',
  'referer',
  'proxy-authorization',
]);

const MAX_RESPONSE_BYTES = 64 * 1024; // 64 KB cap for live voice tool results
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 8000;
const DEFAULT_TIMEOUT_MS = 5000;

export function clampWebhookTimeout(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_TIMEOUT_MS;
  return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(num)));
}

export function checkToolEnvVarStatus(rawName: unknown): {
  envVar: string;
  valid: boolean;
  configured: boolean;
} {
  const envVar = typeof rawName === 'string' ? rawName.trim().toUpperCase().slice(0, 64) : '';
  if (!envVar || !ALLOWED_ENV_VAR_RE.test(envVar)) {
    return { envVar, valid: false, configured: false };
  }
  return {
    envVar,
    valid: true,
    configured: Boolean(process.env[envVar]?.trim()),
  };
}

export function sanitizeToolWebhookConfig(raw: unknown): AgentToolWebhookConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === 'string' ? obj.url.trim().slice(0, 2048) : '';
  if (!url) return undefined;

  const method: ToolWebhookMethod = obj.method === 'GET' ? 'GET' : 'POST';
  const bodyFormat: ToolWebhookBodyFormat = obj.bodyFormat === 'form' ? 'form' : 'json';
  const authHeaderName =
    typeof obj.authHeaderName === 'string'
      ? obj.authHeaderName.trim().slice(0, 64)
      : undefined;
  const authBodyField =
    typeof obj.authBodyField === 'string'
      ? obj.authBodyField.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 48)
      : undefined;
  const authEnvVar =
    typeof obj.authEnvVar === 'string'
      ? obj.authEnvVar.trim().toUpperCase().slice(0, 64)
      : undefined;

  return {
    url,
    method,
    ...(bodyFormat === 'form' ? { bodyFormat } : {}),
    ...(authHeaderName ? { authHeaderName } : {}),
    ...(authBodyField ? { authBodyField } : {}),
    ...(authEnvVar ? { authEnvVar } : {}),
    timeoutMs: clampWebhookTimeout(obj.timeoutMs),
  };
}

export function sanitizeAgentTools(raw: unknown): AgentTool[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 20)
    .map((entry, idx): AgentTool | null => {
      if (!entry || typeof entry !== 'object') return null;
      const t = entry as Record<string, unknown>;
      const name =
        typeof t.name === 'string'
          ? t.name.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64)
          : '';
      if (!name) return null;

      const params = Array.isArray(t.parameters)
        ? t.parameters
            .slice(0, 20)
            .map((p) => {
              if (!p || typeof p !== 'object') return null;
              const pr = p as Record<string, unknown>;
              const pName =
                typeof pr.name === 'string'
                  ? pr.name.trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 64)
                  : '';
              if (!pName) return null;
              const pType: 'STRING' | 'NUMBER' | 'BOOLEAN' =
                pr.type === 'NUMBER' || pr.type === 'BOOLEAN' ? pr.type : 'STRING';
              return {
                name: pName,
                type: pType,
                description:
                  typeof pr.description === 'string'
                    ? pr.description.trim().slice(0, 600)
                    : '',
                required: Boolean(pr.required),
              };
            })
            .filter((p): p is NonNullable<typeof p> => Boolean(p))
        : [];

      const webhook = sanitizeToolWebhookConfig(t.webhook);
      return {
        id:
          typeof t.id === 'string' && t.id.trim()
            ? t.id.trim().slice(0, 80)
            : `tool-${Date.now()}-${idx}`,
        name,
        description:
          typeof t.description === 'string' ? t.description.trim().slice(0, 1800) : '',
        enabled: t.enabled !== false,
        parameters: params,
        ...(webhook ? { webhook } : {}),
      };
    })
    .filter((t): t is AgentTool => Boolean(t));
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks).toString('utf8');
}

function isLoginGateHtml(contentType: string, text: string): boolean {
  if (!contentType.includes('text/html')) return false;
  return /sign in required|log in to access|continue with chatgpt|signin-with-chatgpt/i.test(
    text.slice(0, 4000)
  );
}

export interface ExternalToolWebhookResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  data?: unknown;
  responsePreview?: string;
  authRequired?: boolean;
  error?: string;
}

/**
 * Safely calls an external HTTPS REST API configured on a voice agent tool.
 * Blocks private/loopback/metadata IPs, redirects, unsafe headers, and oversized responses.
 */
export async function executeExternalToolWebhook(
  config: AgentToolWebhookConfig,
  args: Record<string, unknown>
): Promise<ExternalToolWebhookResult> {
  const startedAt = Date.now();
  const timeoutMs = clampWebhookTimeout(config.timeoutMs);

  let targetUrl: URL;
  try {
    targetUrl = await validateSafeWebhookUrl(config.url);
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Invalid HTTPS endpoint URL.',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain;q=0.9',
    'User-Agent': 'Cadence-Voice-Tool/1.0',
  };

  const authBodyField = config.authBodyField?.trim() || '';
  const authHeaderName = config.authHeaderName?.trim() || '';
  const authEnvVar = (config.authEnvVar || '').trim().toUpperCase();
  let secretValue = '';

  const redactSecret = (text: string): string => {
    if (!secretValue || secretValue.length < 4 || !text) return text;
    return text.split(secretValue).join('[REDACTED]');
  };

  if (authHeaderName || authBodyField || authEnvVar) {
    if (!ALLOWED_ENV_VAR_RE.test(authEnvVar)) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error:
          'Auth env variable name must start with CALCULATOR_, TOOL_API_, ESTIMATOR_, or EXT_API_ (for example EXT_API_PADMASHREE_CRM_KEY).',
      };
    }

    secretValue = process.env[authEnvVar]?.trim() || '';
    if (!secretValue) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: `Server environment variable ${authEnvVar} is not set yet. Add it in .env / Settings > Secrets.`,
      };
    }

    if (authBodyField) {
      if (!VALID_BODY_FIELD_RE.test(authBodyField)) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: `Unsupported auth body field name "${authBodyField}". Use letters, numbers, or underscores (for example key).`,
        };
      }
    }

    if (authHeaderName || !authBodyField) {
      const headerName = authHeaderName || 'Authorization';
      if (!VALID_HEADER_NAME_RE.test(headerName) || FORBIDDEN_HEADERS.has(headerName.toLowerCase())) {
        return {
          ok: false,
          latencyMs: Date.now() - startedAt,
          error: `Unsupported auth header name "${headerName}". Use Authorization or a custom header like X-API-Key.`,
        };
      }

      headers[headerName] =
        headerName.toLowerCase() === 'authorization' && !/^(Bearer|Basic)\s+/i.test(secretValue)
          ? `Bearer ${secretValue}`
          : secretValue;
    }
  }

  const method: ToolWebhookMethod = config.method === 'GET' ? 'GET' : 'POST';
  const bodyFormat: ToolWebhookBodyFormat = config.bodyFormat === 'form' ? 'form' : 'json';
  const fetchInit: RequestInit = {
    method,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  };

  if (method === 'GET') {
    for (const [key, value] of Object.entries(args)) {
      if (value === undefined || value === null || value === '') continue;
      if (authBodyField && key === authBodyField) continue;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        targetUrl.searchParams.set(key, String(value));
      }
    }
    if (authBodyField && secretValue) {
      targetUrl.searchParams.set(authBodyField, secretValue);
    }
  } else {
    const cleanedArgs: Record<string, string | number | boolean | Record<string, unknown> | unknown[]> = {};
    for (const [key, value] of Object.entries(args)) {
      if (value === undefined || value === null || value === '') continue;
      if (authBodyField && key === authBodyField) continue;
      if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'object'
      ) {
        cleanedArgs[key] = value as string | number | boolean | Record<string, unknown> | unknown[];
      }
    }
    if (authBodyField && secretValue) {
      cleanedArgs[authBodyField] = secretValue;
    }
    if (bodyFormat === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const formParams = new URLSearchParams();
      for (const [key, value] of Object.entries(cleanedArgs)) {
        formParams.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
      }
      fetchInit.body = formParams.toString();
    } else {
      headers['Content-Type'] = 'application/json';
      fetchInit.body = JSON.stringify(cleanedArgs);
    }
  }

  try {
    const response = await fetch(targetUrl.toString(), fetchInit);
    const latencyMs = Date.now() - startedAt;

    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        statusCode: response.status,
        latencyMs,
        error: 'Redirects are blocked for external tool APIs. Use the final HTTPS endpoint URL.',
      };
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const rawBody = await readBodyCapped(response, MAX_RESPONSE_BYTES);

    if (response.status === 401 || response.status === 403 || isLoginGateHtml(contentType, rawBody)) {
      const loginGate = isLoginGateHtml(contentType, rawBody);
      return {
        ok: false,
        statusCode: response.status,
        latencyMs,
        authRequired: true,
        error: loginGate
          ? 'This URL requires interactive browser sign-in (e.g. ChatGPT login) and cannot be called by a server API. Make the API endpoint publicly accessible or protect it with an API key.'
          : `External API rejected the request (HTTP ${response.status}). Check the API key or auth header.`,
      };
    }

    let parsedData: unknown = undefined;
    if (contentType.includes('application/json') || rawBody.trim().startsWith('{') || rawBody.trim().startsWith('[')) {
      try {
        parsedData = JSON.parse(rawBody);
      } catch {
        parsedData = undefined;
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        latencyMs,
        data: parsedData,
        responsePreview: redactSecret(rawBody.slice(0, 400)),
        error: `External API returned HTTP ${response.status}.`,
      };
    }

    if (parsedData === undefined && contentType.includes('text/html')) {
      return {
        ok: false,
        statusCode: response.status,
        latencyMs,
        responsePreview: redactSecret(rawBody.slice(0, 300)),
        error: 'Endpoint returned an HTML page instead of JSON. Point this tool to the REST API endpoint URL (for example /api/quote).',
      };
    }

    return {
      ok: true,
      statusCode: response.status,
      latencyMs,
      data: parsedData,
      responsePreview: redactSecret(rawBody.slice(0, 500)),
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      latencyMs,
      error: isTimeout
        ? `External API timed out after ${timeoutMs}ms.`
        : err instanceof Error
        ? redactSecret(`Unable to reach external API: ${err.message}`)
        : 'Unable to reach external API.',
    };
  }
}
