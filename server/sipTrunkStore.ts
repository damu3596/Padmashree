import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PRIYA_AGENT } from '../src/lib/defaultAgents';
import type {
  PiopiySipProfile,
  SipAudioCodec,
  SipAuthMode,
  SipCallLog,
  SipDidNumber,
  SipGatewayHealth,
  SipRegistrationState,
  SipTransportProtocol,
  SipTrunkConfig,
  VoiceAgent,
} from '../src/types/agent';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const SIP_TRUNK_FILE = path.resolve(DATA_DIR, 'sip-trunk.json');
const MAX_DIDS = 100;
const MAX_CALL_LOGS = 50;

interface StoredDidEntry extends SipDidNumber {
  agentSnapshot?: VoiceAgent;
}

interface PersistedSipTrunkStore {
  trunk: SipTrunkConfig;
  dids: StoredDidEntry[];
  agentSnapshots: Record<string, VoiceAgent>;
}

const DEFAULT_TRUNK: SipTrunkConfig = {
  trunkName: 'TeleCMI PIOPIY SIP Trunk (Testsip)',
  circle: 'Maharashtra & Mumbai',
  sbcHost: 'mum.piopiy.com',
  sbcPort: 5060,
  sipDomain: 'your_namespace.piopiy.io',
  transport: 'UDP',
  authMode: 'sip_digest',
  pilotNumber: '',
  preferredCodec: 'alaw',
  maxChannels: 30,
  defaultAgentId: PRIYA_AGENT.id,
  updatedAt: new Date().toISOString(),
};

let gatewayHealthState: {
  gatewayName: string | null;
  gatewayType:
    | 'exotel'
    | 'plivo'
    | 'smartflo'
    | 'hardware_gw'
    | 'asterisk'
    | 'freeswitch'
    | 'custom'
    | null;
  registrationState: SipRegistrationState;
  activeChannels: number;
  lastHeartbeatAtMs: number | null;
  latencyMs: number | null;
  packetLossPct: number | null;
  packetsReceived: number;
  packetsLost: number;
  jitterMs: number | null;
  lastSipResponseCode: number | null;
  lastError: string | null;
  packetLossHistory: number[];
  hasEverConnected: boolean;
} = {
  gatewayName: null,
  gatewayType: null,
  registrationState: 'offline',
  activeChannels: 0,
  lastHeartbeatAtMs: null,
  latencyMs: null,
  packetLossPct: null,
  packetsReceived: 0,
  packetsLost: 0,
  jitterMs: null,
  lastSipResponseCode: null,
  lastError: null,
  packetLossHistory: [],
  hasEverConnected: false,
};

let activeLiveSipCalls = 0;
const recentSipCalls: SipCallLog[] = [];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readStore(): PersistedSipTrunkStore {
  try {
    ensureDataDir();
    if (!SIP_TRUNK_FILE.startsWith(DATA_DIR + path.sep) || !fs.existsSync(SIP_TRUNK_FILE)) {
      return {
        trunk: { ...DEFAULT_TRUNK },
        dids: [],
        agentSnapshots: { [PRIYA_AGENT.id]: PRIYA_AGENT },
      };
    }
    const raw = fs.readFileSync(SIP_TRUNK_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedSipTrunkStore>;
    return {
      trunk: { ...DEFAULT_TRUNK, ...(parsed.trunk ?? {}) },
      dids: Array.isArray(parsed.dids) ? parsed.dids : [],
      agentSnapshots: {
        [PRIYA_AGENT.id]: PRIYA_AGENT,
        ...(parsed.agentSnapshots ?? {}),
      },
    };
  } catch {
    return {
      trunk: { ...DEFAULT_TRUNK },
      dids: [],
      agentSnapshots: { [PRIYA_AGENT.id]: PRIYA_AGENT },
    };
  }
}

function writeStore(store: PersistedSipTrunkStore) {
  ensureDataDir();
  if (!SIP_TRUNK_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid SIP trunk storage path.');
  }
  fs.writeFileSync(SIP_TRUNK_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function toPublicDid(entry: StoredDidEntry): SipDidNumber {
  const { agentSnapshot: _omit, ...rest } = entry;
  return rest;
}

export function normalizeDidDigits(raw: string): string {
  return String(raw ?? '').replace(/[^\d]/g, '');
}

export function formatIndianDidDisplay(raw: string): string {
  const digits = normalizeDidDigits(raw);
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
  }
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`;
  }
  if (digits.length > 0 && raw.trim().startsWith('+')) {
    return `+${digits}`;
  }
  return digits || raw.trim();
}

function didsMatch(aRaw: string, bRaw: string): boolean {
  const a = normalizeDidDigits(aRaw);
  const b = normalizeDidDigits(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  // Compare last 10 digits (handles +91 vs 91 vs 0-prefixed Indian STD DIDs)
  const a10 = a.length >= 10 ? a.slice(-10) : a;
  const b10 = b.length >= 10 ? b.slice(-10) : b;
  return a10.length >= 8 && a10 === b10;
}

function sanitizeHost(raw: string): string {
  let clean = String(raw ?? '').trim();
  if (!clean) return '';
  // Strip common pasted SIP/HTTP schemes and trailing paths/params
  clean = clean
    .replace(/^(sips?|https?):\/\//i, '')
    .replace(/^(sips?):/i, '')
    .split(/[/?;]/)[0]
    .trim()
    .slice(0, 120);
  if (!clean) return '';
  if (!/^[a-zA-Z0-9._:-]+$/.test(clean)) {
    throw new Error(
      'Invalid SBC host or IP address format. Enter only a hostname or IP (e.g. mum.piopiy.com).'
    );
  }
  return clean;
}

function sanitizePiopiyProfile(
  raw: unknown,
  current?: PiopiySipProfile
): PiopiySipProfile | undefined {
  if (!raw || typeof raw !== 'object') return current;
  const obj = raw as Record<string, unknown>;
  const mode: 'registration' | 'ip_whitelist' =
    obj.mode === 'ip_whitelist' ? 'ip_whitelist' : 'registration';
  const sbcHost: 'mum.piopiy.com' | 'sin.piopiy.com' | 'bom.piopiy.com' =
    obj.sbcHost === 'sin.piopiy.com' ||
    obj.sbcHost === 'bom.piopiy.com' ||
    obj.sbcHost === 'mum.piopiy.com'
      ? obj.sbcHost
      : mode === 'ip_whitelist'
      ? 'sin.piopiy.com'
      : 'mum.piopiy.com';
  const namespace = String(obj.namespace ?? current?.namespace ?? '')
    .trim()
    .replace(/\.piopiy\.io$/i, '')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 80);
  const usernameRaw = String(obj.username ?? current?.username ?? '').trim();
  const username = usernameRaw.split('@')[0].trim().slice(0, 80);
  const staticPublicIp = String(obj.staticPublicIp ?? current?.staticPublicIp ?? '')
    .trim()
    .replace(/[^0-9.:a-fA-F]/g, '')
    .slice(0, 64);
  const callerId = String(obj.callerId ?? current?.callerId ?? '')
    .trim()
    .replace(/[^\d+]/g, '')
    .slice(0, 20);
  const codec: 'alaw' | 'ulaw' = obj.codec === 'ulaw' ? 'ulaw' : 'alaw';
  const transport: 'UDP' | 'TCP' = obj.transport === 'TCP' ? 'TCP' : 'UDP';
  return {
    mode,
    sbcHost,
    namespace,
    username,
    staticPublicIp,
    callerId,
    codec,
    transport,
  };
}

export function getSipTrunkConfig(): SipTrunkConfig {
  return readStore().trunk;
}

export function updateSipTrunkConfig(patch: {
  trunkName?: unknown;
  circle?: unknown;
  sbcHost?: unknown;
  sbcPort?: unknown;
  sipDomain?: unknown;
  transport?: unknown;
  authMode?: unknown;
  pilotNumber?: unknown;
  preferredCodec?: unknown;
  maxChannels?: unknown;
  defaultAgentId?: unknown;
  defaultAgentSnapshot?: VoiceAgent | null;
  piopiy?: unknown;
}): SipTrunkConfig {
  const store = readStore();
  const current = store.trunk;

  const transport: SipTransportProtocol =
    patch.transport === 'TCP' || patch.transport === 'TLS' || patch.transport === 'UDP'
      ? patch.transport
      : current.transport;

  const authMode: SipAuthMode =
    patch.authMode === 'sip_digest' || patch.authMode === 'ip_whitelist'
      ? patch.authMode
      : current.authMode;

  const preferredCodec: SipAudioCodec =
    patch.preferredCodec === 'alaw' ||
    patch.preferredCodec === 'ulaw' ||
    patch.preferredCodec === 'pcm16' ||
    patch.preferredCodec === 'pcm8'
      ? patch.preferredCodec
      : current.preferredCodec;

  const parsedPort =
    patch.sbcPort !== undefined ? Number(patch.sbcPort) : current.sbcPort;
  const sbcPort =
    Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535
      ? parsedPort
      : current.sbcPort;

  const parsedChannels =
    patch.maxChannels !== undefined ? Number(patch.maxChannels) : current.maxChannels;
  const maxChannels =
    Number.isInteger(parsedChannels) && parsedChannels >= 1 && parsedChannels <= 120
      ? parsedChannels
      : current.maxChannels;

  const sbcHost =
    patch.sbcHost !== undefined ? sanitizeHost(String(patch.sbcHost)) : current.sbcHost;

  const sipDomain =
    patch.sipDomain !== undefined
      ? sanitizeHost(String(patch.sipDomain)) || 'your_namespace.piopiy.io'
      : current.sipDomain;

  const pilotDigits =
    patch.pilotNumber !== undefined
      ? normalizeDidDigits(String(patch.pilotNumber))
      : normalizeDidDigits(current.pilotNumber);

  const updated: SipTrunkConfig = {
    trunkName:
      typeof patch.trunkName === 'string' && patch.trunkName.trim()
        ? patch.trunkName.trim().slice(0, 80)
        : current.trunkName,
    circle:
      typeof patch.circle === 'string' && patch.circle.trim()
        ? patch.circle.trim().slice(0, 60)
        : current.circle,
    sbcHost,
    sbcPort,
    sipDomain,
    transport,
    authMode,
    pilotNumber: pilotDigits ? formatIndianDidDisplay(pilotDigits) : '',
    preferredCodec,
    maxChannels,
    defaultAgentId:
      typeof patch.defaultAgentId === 'string' && patch.defaultAgentId.trim()
        ? patch.defaultAgentId.trim().slice(0, 80)
        : current.defaultAgentId,
    piopiy:
      patch.piopiy !== undefined
        ? sanitizePiopiyProfile(patch.piopiy, current.piopiy)
        : current.piopiy,
    updatedAt: new Date().toISOString(),
  };

  store.trunk = updated;
  if (patch.defaultAgentSnapshot?.id) {
    store.agentSnapshots[patch.defaultAgentSnapshot.id] = patch.defaultAgentSnapshot;
  }
  writeStore(store);
  return updated;
}

export function listSipDidNumbers(): SipDidNumber[] {
  return readStore().dids
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(toPublicDid);
}

export function upsertSipDidNumber(input: {
  id?: string;
  didNumber: string;
  label?: string;
  department?: string;
  agent: VoiceAgent;
  enabled?: boolean;
  allowInbound?: boolean;
  allowOutbound?: boolean;
}): SipDidNumber {
  const digits = normalizeDidDigits(input.didNumber);
  if (digits.length < 6 || digits.length > 15) {
    throw new Error('Enter a valid DID number (6 to 15 digits, e.g. +91 44 6123 4500).');
  }

  const formattedDid = formatIndianDidDisplay(digits);
  const store = readStore();
  const now = new Date().toISOString();

  store.agentSnapshots[input.agent.id] = input.agent;

  const existingIndex = store.dids.findIndex(
    (d) => (input.id && d.id === input.id) || didsMatch(d.didNumber, digits)
  );

  if (existingIndex >= 0) {
    const existing = store.dids[existingIndex];
    const updated: StoredDidEntry = {
      ...existing,
      didNumber: formattedDid,
      label:
        input.label !== undefined
          ? String(input.label).trim().slice(0, 80) || existing.label
          : existing.label,
      department:
        input.department !== undefined
          ? String(input.department).trim().slice(0, 60) || existing.department
          : existing.department,
      agentId: input.agent.id,
      agentName: input.agent.name,
      agentVoice: input.agent.voice,
      agentSnapshot: input.agent,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : existing.enabled,
      allowInbound:
        typeof input.allowInbound === 'boolean' ? input.allowInbound : existing.allowInbound,
      allowOutbound:
        typeof input.allowOutbound === 'boolean' ? input.allowOutbound : existing.allowOutbound,
      updatedAt: now,
    };
    store.dids[existingIndex] = updated;
    writeStore(store);
    return toPublicDid(updated);
  }

  if (store.dids.length >= MAX_DIDS) {
    throw new Error(`Maximum of ${MAX_DIDS} DID numbers supported.`);
  }

  const created: StoredDidEntry = {
    id: `did_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    didNumber: formattedDid,
    label: String(input.label ?? '').trim().slice(0, 80) || `${input.agent.name} Line`,
    department: String(input.department ?? '').trim().slice(0, 60) || 'Support',
    agentId: input.agent.id,
    agentName: input.agent.name,
    agentVoice: input.agent.voice,
    agentSnapshot: input.agent,
    enabled: input.enabled !== false,
    allowInbound: input.allowInbound !== false,
    allowOutbound: input.allowOutbound !== false,
    createdAt: now,
    updatedAt: now,
  };

  store.dids.push(created);
  writeStore(store);
  return toPublicDid(created);
}

export function patchSipDidNumber(
  didId: string,
  patch: {
    label?: string;
    department?: string;
    enabled?: boolean;
    allowInbound?: boolean;
    allowOutbound?: boolean;
    agent?: VoiceAgent;
  }
): SipDidNumber | null {
  const store = readStore();
  const entry = store.dids.find((d) => d.id === didId);
  if (!entry) return null;

  if (typeof patch.label === 'string' && patch.label.trim()) {
    entry.label = patch.label.trim().slice(0, 80);
  }
  if (typeof patch.department === 'string') {
    entry.department = patch.department.trim().slice(0, 60);
  }
  if (typeof patch.enabled === 'boolean') entry.enabled = patch.enabled;
  if (typeof patch.allowInbound === 'boolean') entry.allowInbound = patch.allowInbound;
  if (typeof patch.allowOutbound === 'boolean') entry.allowOutbound = patch.allowOutbound;
  if (patch.agent) {
    entry.agentId = patch.agent.id;
    entry.agentName = patch.agent.name;
    entry.agentVoice = patch.agent.voice;
    entry.agentSnapshot = patch.agent;
    store.agentSnapshots[patch.agent.id] = patch.agent;
  }
  entry.updatedAt = new Date().toISOString();
  writeStore(store);
  return toPublicDid(entry);
}

export function deleteSipDidNumber(didId: string): boolean {
  const store = readStore();
  const prev = store.dids.length;
  store.dids = store.dids.filter((d) => d.id !== didId);
  if (store.dids.length === prev) return false;
  writeStore(store);
  return true;
}

export function syncAgentSnapshotAcrossSipDids(agent: VoiceAgent) {
  const store = readStore();
  let changed = false;
  store.agentSnapshots[agent.id] = agent;
  for (const did of store.dids) {
    if (did.agentId === agent.id) {
      did.agentName = agent.name;
      did.agentVoice = agent.voice;
      did.agentSnapshot = agent;
      changed = true;
    }
  }
  if (changed || store.trunk.defaultAgentId === agent.id) {
    writeStore(store);
  }
}

export function resolveAgentForSipDid(didRaw: string): {
  matchedDid: SipDidNumber | null;
  agent: VoiceAgent;
  routeSource: 'did_match' | 'default_agent';
} {
  const store = readStore();
  const found = store.dids.find(
    (d) => d.enabled && d.allowInbound && didsMatch(d.didNumber, didRaw)
  );
  if (found) {
    const agent =
      found.agentSnapshot ??
      store.agentSnapshots[found.agentId] ??
      PRIYA_AGENT;
    return {
      matchedDid: toPublicDid(found),
      agent,
      routeSource: 'did_match',
    };
  }

  const defaultAgent =
    store.agentSnapshots[store.trunk.defaultAgentId] ?? PRIYA_AGENT;
  return {
    matchedDid: null,
    agent: defaultAgent,
    routeSource: 'default_agent',
  };
}

export function resolveAgentByIdFromSipStore(agentId: string): VoiceAgent | null {
  const store = readStore();
  if (store.agentSnapshots[agentId]) return store.agentSnapshots[agentId];
  const didWithAgent = store.dids.find((d) => d.agentId === agentId && d.agentSnapshot);
  return didWithAgent?.agentSnapshot ?? null;
}

// ---------------------------------------------------------------------------
// SIP Gateway Heartbeat & Live Call Tracking
// ---------------------------------------------------------------------------

function pushPacketLossSample(pct: number | null) {
  if (pct === null || !Number.isFinite(pct)) return;
  const clamped = Math.max(0, Math.min(100, Math.round(pct * 100) / 100));
  gatewayHealthState.packetLossHistory.push(clamped);
  if (gatewayHealthState.packetLossHistory.length > 12) {
    gatewayHealthState.packetLossHistory = gatewayHealthState.packetLossHistory.slice(-12);
  }
}

export function recordSipGatewayHeartbeat(input: {
  gatewayName?: string;
  gatewayType?:
    | 'exotel'
    | 'plivo'
    | 'smartflo'
    | 'hardware_gw'
    | 'asterisk'
    | 'freeswitch'
    | 'custom';
  registrationState?: SipRegistrationState;
  activeChannels?: number;
  latencyMs?: number;
  packetLossPct?: number;
  packetsReceived?: number;
  packetsLost?: number;
  jitterMs?: number;
  lastSipResponseCode?: number;
  lastError?: string | null;
}): SipGatewayHealth {
  const validRegState: SipRegistrationState =
    input.registrationState === 'registered' ||
    input.registrationState === 'ip_peered' ||
    input.registrationState === 'registering' ||
    input.registrationState === 'failed' ||
    input.registrationState === 'offline'
      ? input.registrationState
      : 'ip_peered';

  const rxCount =
    typeof input.packetsReceived === 'number' && Number.isFinite(input.packetsReceived)
      ? Math.max(0, Math.round(input.packetsReceived))
      : gatewayHealthState.packetsReceived;

  const lostCount =
    typeof input.packetsLost === 'number' && Number.isFinite(input.packetsLost)
      ? Math.max(0, Math.round(input.packetsLost))
      : gatewayHealthState.packetsLost;

  let nextPacketLossPct = gatewayHealthState.packetLossPct;
  if (typeof input.packetLossPct === 'number' && Number.isFinite(input.packetLossPct)) {
    nextPacketLossPct = Math.max(0, Math.min(100, Math.round(input.packetLossPct * 100) / 100));
  } else if (rxCount + lostCount > 0) {
    nextPacketLossPct = Math.round((lostCount / (rxCount + lostCount)) * 10000) / 100;
  }

  const nextJitterMs =
    typeof input.jitterMs === 'number' && Number.isFinite(input.jitterMs)
      ? Math.max(0, Math.round(input.jitterMs * 10) / 10)
      : gatewayHealthState.jitterMs;

  const nextSipCode =
    typeof input.lastSipResponseCode === 'number' &&
    Number.isInteger(input.lastSipResponseCode) &&
    input.lastSipResponseCode >= 100 &&
    input.lastSipResponseCode <= 699
      ? input.lastSipResponseCode
      : validRegState === 'registered' || validRegState === 'ip_peered'
      ? 200
      : gatewayHealthState.lastSipResponseCode;

  const nextError =
    typeof input.lastError === 'string' && input.lastError.trim()
      ? input.lastError.trim().slice(0, 240)
      : validRegState === 'registered' || validRegState === 'ip_peered'
      ? null
      : gatewayHealthState.lastError;

  gatewayHealthState = {
    ...gatewayHealthState,
    gatewayName: String(input.gatewayName ?? 'SIP Bridge').trim().slice(0, 80),
    gatewayType:
      input.gatewayType === 'exotel' ||
      input.gatewayType === 'plivo' ||
      input.gatewayType === 'smartflo' ||
      input.gatewayType === 'hardware_gw' ||
      input.gatewayType === 'asterisk' ||
      input.gatewayType === 'freeswitch'
        ? input.gatewayType
        : 'custom',
    registrationState: validRegState,
    activeChannels: Math.max(0, Math.min(500, Number(input.activeChannels ?? 0) || 0)),
    lastHeartbeatAtMs: Date.now(),
    latencyMs:
      typeof input.latencyMs === 'number' && Number.isFinite(input.latencyMs)
        ? Math.max(0, Math.round(input.latencyMs))
        : gatewayHealthState.latencyMs,
    packetLossPct: nextPacketLossPct,
    packetsReceived: rxCount,
    packetsLost: lostCount,
    jitterMs: nextJitterMs,
    lastSipResponseCode: nextSipCode,
    lastError: nextError,
    hasEverConnected: true,
  };

  pushPacketLossSample(nextPacketLossPct);
  return getSipGatewayHealth();
}

export function recordSipBridgePacketStats(stats: {
  packetsReceivedDelta: number;
  packetsLostDelta: number;
  jitterMs?: number | null;
}) {
  const rxDelta = Math.max(0, Math.round(stats.packetsReceivedDelta));
  const lostDelta = Math.max(0, Math.round(stats.packetsLostDelta));
  gatewayHealthState.packetsReceived += rxDelta;
  gatewayHealthState.packetsLost += lostDelta;

  const total = gatewayHealthState.packetsReceived + gatewayHealthState.packetsLost;
  if (total > 0) {
    gatewayHealthState.packetLossPct =
      Math.round((gatewayHealthState.packetsLost / total) * 10000) / 100;
    pushPacketLossSample(gatewayHealthState.packetLossPct);
  }
  if (typeof stats.jitterMs === 'number' && Number.isFinite(stats.jitterMs)) {
    gatewayHealthState.jitterMs = Math.max(0, Math.round(stats.jitterMs * 10) / 10);
  }
  if (
    gatewayHealthState.registrationState === 'offline' ||
    gatewayHealthState.registrationState === 'registering'
  ) {
    gatewayHealthState.registrationState = 'ip_peered';
    gatewayHealthState.lastSipResponseCode = 200;
    gatewayHealthState.lastError = null;
  }
  gatewayHealthState.hasEverConnected = true;
}

export function setSipGatewayDiagnosticState(patch: {
  registrationState: SipRegistrationState;
  latencyMs?: number | null;
  lastSipResponseCode?: number | null;
  lastError?: string | null;
}): SipGatewayHealth {
  gatewayHealthState.registrationState = patch.registrationState;
  if (patch.latencyMs !== undefined) {
    gatewayHealthState.latencyMs =
      patch.latencyMs !== null && Number.isFinite(patch.latencyMs)
        ? Math.max(0, Math.round(patch.latencyMs))
        : null;
  }
  if (patch.lastSipResponseCode !== undefined) {
    gatewayHealthState.lastSipResponseCode = patch.lastSipResponseCode;
  }
  if (patch.lastError !== undefined) {
    gatewayHealthState.lastError = patch.lastError;
  }
  return getSipGatewayHealth();
}

export function getSipGatewayHealth(): SipGatewayHealth {
  const now = Date.now();
  const isFresh =
    gatewayHealthState.lastHeartbeatAtMs !== null &&
    now - gatewayHealthState.lastHeartbeatAtMs <= 90_000;
  const online = isFresh || activeLiveSipCalls > 0;

  let derivedState: SipRegistrationState = gatewayHealthState.registrationState;
  let derivedError = gatewayHealthState.lastError;

  if (!online) {
    if (gatewayHealthState.registrationState === 'failed') {
      derivedState = 'failed';
    } else if (gatewayHealthState.hasEverConnected) {
      derivedState = 'failed';
      derivedError =
        derivedError ||
        'Gateway heartbeat timed out (>90s). Check your SIP bridge service or network reachability.';
    } else if (gatewayHealthState.registrationState === 'registering') {
      derivedState = 'registering';
    } else {
      derivedState = 'offline';
    }
  } else if (activeLiveSipCalls > 0 && derivedState === 'offline') {
    derivedState = 'ip_peered';
  }

  return {
    online,
    gatewayName: gatewayHealthState.gatewayName,
    gatewayType: gatewayHealthState.gatewayType,
    registrationState: derivedState,
    activeChannels: Math.max(activeLiveSipCalls, online ? gatewayHealthState.activeChannels : 0),
    lastHeartbeatAt: gatewayHealthState.lastHeartbeatAtMs
      ? new Date(gatewayHealthState.lastHeartbeatAtMs).toISOString()
      : null,
    latencyMs: online || gatewayHealthState.latencyMs !== null ? gatewayHealthState.latencyMs : null,
    packetLossPct: gatewayHealthState.packetLossPct,
    packetsReceived: gatewayHealthState.packetsReceived,
    packetsLost: gatewayHealthState.packetsLost,
    jitterMs: gatewayHealthState.jitterMs,
    lastSipResponseCode: gatewayHealthState.lastSipResponseCode,
    lastError: derivedError,
    packetLossHistory: [...gatewayHealthState.packetLossHistory],
  };
}

export function incrementActiveSipCalls(): number {
  activeLiveSipCalls += 1;
  return activeLiveSipCalls;
}

export function decrementActiveSipCalls(): number {
  activeLiveSipCalls = Math.max(0, activeLiveSipCalls - 1);
  return activeLiveSipCalls;
}

export function getActiveSipCallsCount(): number {
  return activeLiveSipCalls;
}

export function addSipCallLog(log: SipCallLog) {
  recentSipCalls.unshift(log);
  if (recentSipCalls.length > MAX_CALL_LOGS) {
    recentSipCalls.length = MAX_CALL_LOGS;
  }
}

export function getRecentSipCallLogs(): SipCallLog[] {
  return recentSipCalls.slice(0, 25);
}
