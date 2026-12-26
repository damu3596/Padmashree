import 'dotenv/config';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const execFileAsync = promisify(execFile);

const AUDIOSOCKET_HOST = process.env.AUDIOSOCKET_HOST || '127.0.0.1';
const AUDIOSOCKET_PORT = Number(process.env.AUDIOSOCKET_PORT) || 9092;
const CONTROL_HOST = '127.0.0.1';
const CONTROL_PORT = Number(process.env.SIP_BRIDGE_CONTROL_PORT) || 9093;
const CADENCE_HTTP_URL = (process.env.CADENCE_HTTP_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const CADENCE_WS_URL = CADENCE_HTTP_URL.replace(/^http/i, 'ws') + '/ws/sip-bridge';
const SIP_BRIDGE_TOKEN = (process.env.SIP_BRIDGE_TOKEN || '').trim();
const HEARTBEAT_INTERVAL_MS = 30_000;
const OUTBOUND_PENDING_TTL_MS = 60_000;

// AudioSocket frame types (RFC/Asterisk app_audiosocket)
const AS_TYPE_TERMINATE = 0x00;
const AS_TYPE_UUID = 0x01;
const AS_TYPE_AUDIO = 0x10;
const AS_TYPE_ERROR = 0xff;

let activeChannels = 0;
const pendingOutboundCalls = [];
const inboundMetaByUuid = new Map();

function timingSafeMatch(expected, provided) {
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(provided));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function verifyControlAuth(req) {
  if (!SIP_BRIDGE_TOKEN) return true;
  const headerToken =
    typeof req.headers['x-sip-bridge-token'] === 'string'
      ? req.headers['x-sip-bridge-token'].trim()
      : '';
  if (!headerToken) return false;
  return timingSafeMatch(SIP_BRIDGE_TOKEN, headerToken);
}

function claimPendingOutboundCall() {
  const now = Date.now();
  while (pendingOutboundCalls.length > 0 && pendingOutboundCalls[0].expiresAt < now) {
    pendingOutboundCalls.shift();
  }
  return pendingOutboundCalls.shift() || null;
}

function formatUuid(bytes16) {
  const hex = bytes16.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

function buildAudioSocketFrame(type, payload) {
  const buf = payload ? Buffer.from(payload) : Buffer.alloc(0);
  const header = Buffer.alloc(3);
  header[0] = type;
  header.writeUInt16BE(buf.length, 1);
  return Buffer.concat([header, buf]);
}

async function checkAsteriskRegistration() {
  try {
    const { stdout } = await execFileAsync('asterisk', ['-rx', 'pjsip show registrations'], {
      timeout: 4000,
    });
    if (/\bRegistered\b/i.test(stdout)) {
      return { registrationState: 'registered', lastSipResponseCode: 200, lastError: null };
    }
    if (/\bRejected\b/i.test(stdout)) {
      return {
        registrationState: 'failed',
        lastSipResponseCode: 401,
        lastError: 'Asterisk PJSIP registration is Rejected. Check /etc/asterisk/pjsip.conf.',
      };
    }
    // IP-peered / Register-OFF mode (e.g. bom.piopiy.com) has no registration objects; verify contact reachability
    if (/No objects found/i.test(stdout)) {
      const { stdout: contactsOut } = await execFileAsync('asterisk', ['-rx', 'pjsip show contacts'], {
        timeout: 4000,
      });
      if (/\bAvail\b/i.test(contactsOut)) {
        return { registrationState: 'registered', lastSipResponseCode: 200, lastError: null };
      }
      if (/\bUnavail\b/i.test(contactsOut)) {
        return {
          registrationState: 'failed',
          lastSipResponseCode: null,
          lastError: 'SIP trunk contact is Unavail. Check /etc/asterisk/pjsip.conf and firewall.',
        };
      }
    }
    return {
      registrationState: 'registering',
      lastSipResponseCode: null,
      lastError: 'Waiting for Asterisk PJSIP registration or peer contact reachability.',
    };
  } catch (err) {
    return {
      registrationState: 'failed',
      lastSipResponseCode: null,
      lastError: `Unable to query Asterisk status: ${err instanceof Error ? err.message : 'error'}`,
    };
  }
}

async function sendHeartbeat() {
  const status = await checkAsteriskRegistration();
  const headers = { 'Content-Type': 'application/json' };
  if (SIP_BRIDGE_TOKEN) {
    headers['X-SIP-Bridge-Token'] = SIP_BRIDGE_TOKEN;
  }
  try {
    await fetch(`${CADENCE_HTTP_URL}/api/sip/gateway/heartbeat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        gatewayName: 'Hetzner Asterisk PIOPIY Bridge',
        gatewayType: 'asterisk',
        registrationState: status.registrationState,
        activeChannels,
        lastSipResponseCode: status.lastSipResponseCode,
        lastError: status.lastError,
      }),
    });
  } catch (err) {
    console.warn('[sip-bridge] Heartbeat failed:', err instanceof Error ? err.message : err);
  }
}

async function lookupAsteriskCallerId(uuid) {
  try {
    const { stdout } = await execFileAsync('asterisk', ['-rx', 'core show channels concise'], {
      timeout: 2500,
    });
    const lines = String(stdout || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const targetUuid = String(uuid || '').toLowerCase();
    const pjsipCallers = [];

    for (const line of lines) {
      // Asterisk concise format:
      // Channel!Context!Exten!Prio!State!App!Data!CallerID!Account!Peer!AMA!Duration!BridgeID!UniqueID
      const fields = line.split('!');
      if (fields.length < 8) continue;
      const channel = fields[0] || '';
      const app = (fields[5] || '').toLowerCase();
      const data = (fields[6] || '').toLowerCase();
      const callerDigits = String(fields[7] || '').replace(/[^\d]/g, '');

      if (
        targetUuid &&
        app === 'audiosocket' &&
        data.includes(targetUuid) &&
        callerDigits.length >= 7 &&
        callerDigits.length <= 15
      ) {
        return { from: callerDigits, source: 'audiosocket-uuid' };
      }

      if (
        channel.startsWith('PJSIP/') &&
        callerDigits.length >= 7 &&
        callerDigits.length <= 15
      ) {
        pjsipCallers.push(callerDigits);
      }
    }

    // Fallback when AudioSocket runs over a Local/ channel with empty CallerID
    if (pjsipCallers.length === 1) {
      return { from: pjsipCallers[0], source: 'pjsip-single-channel' };
    }
    return { from: '', source: pjsipCallers.length > 1 ? 'ambiguous-multi-call' : 'not-found' };
  } catch (err) {
    console.warn('[sip-bridge] CallerID lookup failed:', err instanceof Error ? err.message : err);
    return { from: '', source: 'error' };
  }
}

const server = net.createServer((socket) => {
  activeChannels += 1;
  let rxBuffer = Buffer.alloc(0);
  let ws = null;
  let callUuid = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    activeChannels = Math.max(0, activeChannels - 1);
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
    if (!socket.destroyed) {
      socket.destroy();
    }
    console.log(`[sip-bridge] Call closed (${callUuid || 'unknown'}), active=${activeChannels}`);
  };

  const openBridgeWs = async (uuid) => {
    const pendingOutbound = claimPendingOutboundCall();
    const url = new URL(CADENCE_WS_URL);
    url.searchParams.set('codec', 'pcm8');
    if (pendingOutbound) {
      url.searchParams.set('direction', 'outbound');
      url.searchParams.set('callId', pendingOutbound.callId);
      if (pendingOutbound.to) {
        url.searchParams.set('to', pendingOutbound.to);
      }
      if (pendingOutbound.fromDid) {
        url.searchParams.set('did', pendingOutbound.fromDid);
      }
    } else {
      url.searchParams.set('direction', 'inbound');
      url.searchParams.set('callId', uuid);
      const now = Date.now();
      for (const [k, v] of inboundMetaByUuid.entries()) {
        if (v.expiresAt < now) inboundMetaByUuid.delete(k);
      }
      const meta = inboundMetaByUuid.get(uuid.toLowerCase());
      if (meta) {
        inboundMetaByUuid.delete(uuid.toLowerCase());
        if (meta.from) url.searchParams.set('from', meta.from);
        if (meta.did) url.searchParams.set('did', meta.did);
        console.log(
          `[sip-bridge] Inbound CallerID from /inbound-meta: ${meta.from ? `***${meta.from.slice(-4)}` : 'none'}`
        );
      } else {
        const looked = await lookupAsteriskCallerId(uuid);
        if (closed) return;
        if (looked.from) {
          url.searchParams.set('from', looked.from);
        }
        console.log(
          `[sip-bridge] Inbound CallerID auto-lookup (${looked.source}): ${looked.from ? `***${looked.from.slice(-4)}` : 'none'}`
        );
      }
    }
    if (closed) return;
    const headers = {};
    if (SIP_BRIDGE_TOKEN) {
      headers['X-SIP-Bridge-Token'] = SIP_BRIDGE_TOKEN;
    }

    ws = new WebSocket(url.toString(), { headers });
    ws.on('open', () => {
      console.log(
        `[sip-bridge] Connected AudioSocket ${uuid} (${pendingOutbound ? `outbound:${pendingOutbound.callId}` : 'inbound'}) -> Cadence /ws/sip-bridge`
      );
    });
    ws.on('message', (data, isBinary) => {
      if (closed || !isBinary || socket.destroyed) return;
      const pcm = Buffer.isBuffer(data) ? data : Buffer.from(data);
      // AudioSocket expects 3-byte header + 8 kHz signed linear 16-bit LE PCM
      for (let offset = 0; offset < pcm.length; offset += 320) {
        const chunk = pcm.subarray(offset, Math.min(offset + 320, pcm.length));
        if (chunk.length > 0 && !socket.destroyed) {
          socket.write(buildAudioSocketFrame(AS_TYPE_AUDIO, chunk));
        }
      }
    });
    ws.on('close', () => {
      if (!closed && !socket.destroyed) {
        socket.write(buildAudioSocketFrame(AS_TYPE_TERMINATE));
      }
      cleanup();
    });
    ws.on('error', (err) => {
      console.error('[sip-bridge] WebSocket error:', err.message);
      cleanup();
    });
  };

  socket.on('data', (chunk) => {
    rxBuffer = Buffer.concat([rxBuffer, chunk]);
    while (rxBuffer.length >= 3) {
      const type = rxBuffer[0];
      const len = rxBuffer.readUInt16BE(1);
      if (rxBuffer.length < 3 + len) break;

      const payload = rxBuffer.subarray(3, 3 + len);
      rxBuffer = rxBuffer.subarray(3 + len);

      if (type === AS_TYPE_UUID && len === 16) {
        callUuid = formatUuid(payload);
        openBridgeWs(callUuid);
      } else if (type === AS_TYPE_AUDIO) {
        if (ws && ws.readyState === WebSocket.OPEN && payload.length > 0) {
          ws.send(payload, { binary: true });
        }
      } else if (type === AS_TYPE_TERMINATE || type === AS_TYPE_ERROR) {
        cleanup();
        return;
      }
    }
  });

  socket.on('close', cleanup);
  socket.on('error', (err) => {
    console.warn('[sip-bridge] AudioSocket error:', err.message);
    cleanup();
  });
});

// Loopback-only HTTP control server for one-click outbound dialing from Cadence dashboard
const controlServer = http.createServer((req, res) => {
  const respondJson = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  if (req.method !== 'POST' || (req.url !== '/originate' && req.url !== '/inbound-meta')) {
    return respondJson(404, { error: 'Not found.' });
  }
  if (!verifyControlAuth(req)) {
    return respondJson(401, { error: 'Unauthorized SIP bridge token.' });
  }

  let rawBody = '';
  req.on('data', (chunk) => {
    rawBody += chunk;
    if (rawBody.length > 16_384) {
      req.destroy();
    }
  });
  req.on('end', async () => {
    if (req.url === '/inbound-meta') {
      try {
        const parsed = JSON.parse(rawBody || '{}');
        const uuid = String(parsed.uuid ?? '').trim().toLowerCase();
        const from = String(parsed.from ?? '').replace(/[^\d]/g, '');
        const did = String(parsed.did ?? '').replace(/[^\d]/g, '');
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(uuid)) {
          return respondJson(400, { error: 'Valid UUID is required.' });
        }
        inboundMetaByUuid.set(uuid, {
          from: from.length >= 7 && from.length <= 15 ? from : '',
          did: did.length >= 7 && did.length <= 15 ? did : '',
          expiresAt: Date.now() + OUTBOUND_PENDING_TTL_MS,
        });
        return respondJson(200, { ok: true, uuid });
      } catch {
        return respondJson(400, { error: 'Invalid JSON payload.' });
      }
    }
    try {
      const parsed = JSON.parse(rawBody || '{}');
      const to = String(parsed.to ?? '').replace(/[^\d]/g, '');
      const fromDid = String(parsed.fromDid ?? '').replace(/[^\d]/g, '');
      const callId =
        typeof parsed.callId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(parsed.callId)
          ? parsed.callId
          : `sip_out_${Date.now()}`;

      if (!/^\d{7,15}$/.test(to)) {
        return respondJson(400, { error: 'Destination number must be 7-15 digits with country code.' });
      }
      if (fromDid && !/^\d{7,15}$/.test(fromDid)) {
        return respondJson(400, { error: 'Caller ID must be 7-15 digits.' });
      }

      pendingOutboundCalls.push({
        callId,
        to,
        fromDid,
        expiresAt: Date.now() + OUTBOUND_PENDING_TTL_MS,
      });

      const cliCommand = `channel originate Local/${to}@to-piopiy extension s@piopiy-ai`;
      const { stdout, stderr } = await execFileAsync('asterisk', ['-rx', cliCommand], {
        timeout: 6000,
      });
      const output = (stdout || stderr || '').trim();
      if (/unable to request|no such context|no such extension|failed|error|invalid/i.test(output)) {
        pendingOutboundCalls.pop();
        console.error(`[sip-bridge] Originate rejected by Asterisk (${callId}): ${output}`);
        return respondJson(502, {
          error: `Asterisk rejected originate: ${output.slice(0, 200)}`,
        });
      }
      console.log(`[sip-bridge] Originated outbound ${callId} -> ${to}`);
      return respondJson(200, {
        ok: true,
        callId,
        to,
        fromDid,
        asterisk: output.slice(0, 200),
      });
    } catch (err) {
      pendingOutboundCalls.pop();
      console.error('[sip-bridge] Originate failed:', err instanceof Error ? err.message : err);
      return respondJson(502, {
        error: `Asterisk originate failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
    }
  });
});

server.listen(AUDIOSOCKET_PORT, AUDIOSOCKET_HOST, () => {
  console.log(
    `[sip-bridge] Listening for Asterisk AudioSocket on ${AUDIOSOCKET_HOST}:${AUDIOSOCKET_PORT} -> ${CADENCE_WS_URL}`
  );
  void sendHeartbeat();
  setInterval(() => {
    void sendHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);
});

controlServer.listen(CONTROL_PORT, CONTROL_HOST, () => {
  console.log(
    `[sip-bridge] Control API listening locally on http://${CONTROL_HOST}:${CONTROL_PORT}/originate`
  );
});
