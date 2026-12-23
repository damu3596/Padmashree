import 'dotenv/config';
import { execFile } from 'node:child_process';
import net from 'node:net';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const execFileAsync = promisify(execFile);

const AUDIOSOCKET_HOST = process.env.AUDIOSOCKET_HOST || '127.0.0.1';
const AUDIOSOCKET_PORT = Number(process.env.AUDIOSOCKET_PORT) || 9092;
const CADENCE_HTTP_URL = (process.env.CADENCE_HTTP_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const CADENCE_WS_URL = CADENCE_HTTP_URL.replace(/^http/i, 'ws') + '/ws/sip-bridge';
const SIP_BRIDGE_TOKEN = (process.env.SIP_BRIDGE_TOKEN || '').trim();
const HEARTBEAT_INTERVAL_MS = 30_000;

// AudioSocket frame types (RFC/Asterisk app_audiosocket)
const AS_TYPE_TERMINATE = 0x00;
const AS_TYPE_UUID = 0x01;
const AS_TYPE_AUDIO = 0x10;
const AS_TYPE_ERROR = 0xff;

let activeChannels = 0;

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
    return {
      registrationState: 'registering',
      lastSipResponseCode: null,
      lastError: 'Waiting for Asterisk PJSIP registration with TeleCMI PIOPIY.',
    };
  } catch (err) {
    return {
      registrationState: 'failed',
      lastSipResponseCode: null,
      lastError: `Unable to query Asterisk registration: ${err instanceof Error ? err.message : 'error'}`,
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

  const openBridgeWs = (uuid) => {
    const url = new URL(CADENCE_WS_URL);
    url.searchParams.set('codec', 'pcm8');
    url.searchParams.set('direction', 'inbound');
    url.searchParams.set('callId', uuid);
    const headers = {};
    if (SIP_BRIDGE_TOKEN) {
      headers['X-SIP-Bridge-Token'] = SIP_BRIDGE_TOKEN;
    }

    ws = new WebSocket(url.toString(), { headers });
    ws.on('open', () => {
      console.log(`[sip-bridge] Connected AudioSocket ${uuid} -> Cadence /ws/sip-bridge`);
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

server.listen(AUDIOSOCKET_PORT, AUDIOSOCKET_HOST, () => {
  console.log(
    `[sip-bridge] Listening for Asterisk AudioSocket on ${AUDIOSOCKET_HOST}:${AUDIOSOCKET_PORT} -> ${CADENCE_WS_URL}`
  );
  void sendHeartbeat();
  setInterval(() => {
    void sendHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);
});
