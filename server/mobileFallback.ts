import fs from 'node:fs';
import path from 'node:path';

export interface MobileFallbackSettings {
  enabled: boolean;
  fallbackPhone: string;
  timeoutSeconds: number;
  ringDashboardFirst: boolean;
  afterHoursMessage: string;
  autoCallbackNote: boolean;
  updatedAt: string;
}

export interface MobileFallbackEvent {
  id: string;
  callId: string;
  callerPhone: string;
  callerName: string | null;
  department: string;
  reason: string;
  targetPhone: string;
  trigger: 'no_operator_online' | 'timeout' | 'manual';
  status: 'queued_callback' | 'notified_webhook' | 'failed';
  detail: string;
  createdAt: string;
}

const DATA_DIR = path.resolve('data');
const SETTINGS_FILE = path.join(DATA_DIR, 'operator-settings.json');
const MAX_FALLBACK_EVENTS = 40;

const fallbackEvents: MobileFallbackEvent[] = [];

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function sanitizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '').slice(0, 15);
  return digits.length >= 7 ? digits : '';
}

function getDefaultSettings(): MobileFallbackSettings {
  const envTransfer = sanitizePhone(process.env.PIOPIY_TRANSFER_NUMBER || '');
  return {
    enabled: Boolean(envTransfer),
    fallbackPhone: envTransfer,
    timeoutSeconds: 20,
    ringDashboardFirst: true,
    afterHoursMessage:
      'All our specialists are currently busy on other calls. We have flagged your number for an urgent callback.',
    autoCallbackNote: true,
    updatedAt: new Date().toISOString(),
  };
}

export function getMobileFallbackSettings(): MobileFallbackSettings {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) {
      return getDefaultSettings();
    }
    const raw = fs.readFileSync(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<MobileFallbackSettings>;
    const defaults = getDefaultSettings();
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
      fallbackPhone:
        typeof parsed.fallbackPhone === 'string'
          ? sanitizePhone(parsed.fallbackPhone)
          : defaults.fallbackPhone,
      timeoutSeconds:
        typeof parsed.timeoutSeconds === 'number' && Number.isFinite(parsed.timeoutSeconds)
          ? Math.max(0, Math.min(120, Math.round(parsed.timeoutSeconds)))
          : defaults.timeoutSeconds,
      ringDashboardFirst:
        typeof parsed.ringDashboardFirst === 'boolean'
          ? parsed.ringDashboardFirst
          : defaults.ringDashboardFirst,
      afterHoursMessage:
        typeof parsed.afterHoursMessage === 'string' && parsed.afterHoursMessage.trim()
          ? parsed.afterHoursMessage.trim().slice(0, 280)
          : defaults.afterHoursMessage,
      autoCallbackNote:
        typeof parsed.autoCallbackNote === 'boolean'
          ? parsed.autoCallbackNote
          : defaults.autoCallbackNote,
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : defaults.updatedAt,
    };
  } catch {
    return getDefaultSettings();
  }
}

export function saveMobileFallbackSettings(
  patch: Partial<MobileFallbackSettings>
): { ok: true; settings: MobileFallbackSettings } | { ok: false; error: string } {
  const current = getMobileFallbackSettings();
  const nextPhone =
    patch.fallbackPhone !== undefined
      ? sanitizePhone(patch.fallbackPhone)
      : current.fallbackPhone;
  const nextEnabled =
    typeof patch.enabled === 'boolean' ? patch.enabled : current.enabled;

  if (nextEnabled && nextPhone.length < 7) {
    return {
      ok: false,
      error: 'Enter a valid fallback mobile number (7–15 digits with country code) before enabling mobile fallback.',
    };
  }

  const next: MobileFallbackSettings = {
    enabled: nextEnabled,
    fallbackPhone: nextPhone,
    timeoutSeconds:
      typeof patch.timeoutSeconds === 'number' && Number.isFinite(patch.timeoutSeconds)
        ? Math.max(0, Math.min(120, Math.round(patch.timeoutSeconds)))
        : current.timeoutSeconds,
    ringDashboardFirst:
      typeof patch.ringDashboardFirst === 'boolean'
        ? patch.ringDashboardFirst
        : current.ringDashboardFirst,
    afterHoursMessage:
      typeof patch.afterHoursMessage === 'string' && patch.afterHoursMessage.trim()
        ? patch.afterHoursMessage.trim().slice(0, 280)
        : current.afterHoursMessage,
    autoCallbackNote:
      typeof patch.autoCallbackNote === 'boolean'
        ? patch.autoCallbackNote
        : current.autoCallbackNote,
    updatedAt: new Date().toISOString(),
  };

  ensureDataDir();
  const tmpPath = `${SETTINGS_FILE}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpPath, SETTINGS_FILE);
  return { ok: true, settings: next };
}

export function recordMobileFallbackEvent(
  event: Omit<MobileFallbackEvent, 'id' | 'createdAt'>
): MobileFallbackEvent {
  const full: MobileFallbackEvent = {
    ...event,
    id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  fallbackEvents.unshift(full);
  if (fallbackEvents.length > MAX_FALLBACK_EVENTS) {
    fallbackEvents.splice(MAX_FALLBACK_EVENTS);
  }
  return full;
}

export function getRecentFallbackEvents(): MobileFallbackEvent[] {
  return [...fallbackEvents];
}
