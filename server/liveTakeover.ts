import type { WebSocket } from 'ws';
import type { CallControlMode, TranscriptEntry } from '../src/types/agent';

export interface TakeoverBridgeHandle {
  callId: string;
  agentName: string;
  callerPhone: string;
  callerName: string | null;
  channel: 'telecmi';
  direction: 'inbound' | 'outbound';
  getTranscript: () => TranscriptEntry[];
  appendSystemEvent: (text: string) => void;
  pushOperatorPcm16k: (pcm16k: Buffer) => void;
  clearOutboundAudio: () => void;
  onHandBackToAi: () => void;
  hangUp: () => void;
}

interface ActiveBridgeEntry {
  handle: TakeoverBridgeHandle;
  mode: CallControlMode;
  operatorWs: WebSocket | null;
  operatorName: string | null;
  operatorMuted: boolean;
  transferReason: string | null;
  transferDepartment: string | null;
  transferRequestedAt: string | null;
}

type StateChangeCallback = (
  callId: string,
  patch: {
    controlMode: CallControlMode;
    operatorName: string | null;
    transferReason: string | null;
    transferDepartment: string | null;
    transferRequestedAt: string | null;
  }
) => void;

const MAX_OPERATOR_AUDIO_FRAME_BYTES = 32 * 1024;
const WS_OPEN = 1;

function sanitizeOperatorName(raw: unknown): string {
  const clean = typeof raw === 'string' ? raw.replace(/[\r\n\t<>"]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return clean.slice(0, 40) || 'Staff Operator';
}

function sendJsonSafe(ws: WebSocket | null, payload: Record<string, unknown>): void {
  if (!ws || ws.readyState !== WS_OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // socket closing
  }
}

export class LiveTakeoverRegistry {
  private bridges = new Map<string, ActiveBridgeEntry>();
  private socketToCallId = new Map<WebSocket, string>();
  private onStateChange: StateChangeCallback;

  constructor(onStateChange: StateChangeCallback) {
    this.onStateChange = onStateChange;
  }

  public registerCall(handle: TakeoverBridgeHandle): void {
    this.bridges.set(handle.callId, {
      handle,
      mode: 'ai',
      operatorWs: null,
      operatorName: null,
      operatorMuted: false,
      transferReason: null,
      transferDepartment: null,
      transferRequestedAt: null,
    });
  }

  public hasCall(callId: string): boolean {
    return this.bridges.has(callId);
  }

  public getMode(callId: string): CallControlMode {
    return this.bridges.get(callId)?.mode ?? 'ai';
  }

  public isHumanControlled(callId: string): boolean {
    return this.bridges.get(callId)?.mode === 'human';
  }

  public requestTransfer(
    callId: string,
    info: { department?: string; reason?: string }
  ): boolean {
    const entry = this.bridges.get(callId);
    if (!entry) return false;
    if (entry.mode === 'human') return true; // already owned by a human operator

    entry.mode = 'transfer_requested';
    entry.transferDepartment = (info.department ?? '').trim().slice(0, 60) || 'Sales / Support';
    entry.transferReason = (info.reason ?? '').trim().slice(0, 180) || 'Caller requested a human specialist';
    entry.transferRequestedAt = new Date().toISOString();

    entry.handle.appendSystemEvent(
      `Transfer requested (${entry.transferDepartment}): ${entry.transferReason}`
    );

    this.emitState(entry);
    return true;
  }

  public forwardCallerAudio(callId: string, pcm16k: Buffer): void {
    const entry = this.bridges.get(callId);
    if (!entry || entry.mode !== 'human' || !entry.operatorWs) return;
    if (entry.operatorWs.readyState !== WS_OPEN || pcm16k.length === 0) return;
    try {
      entry.operatorWs.send(pcm16k, { binary: true });
    } catch {
      this.releaseOperatorSocket(entry.operatorWs, 'disconnect');
    }
  }

  public forwardTranscriptEntry(callId: string, transcriptEntry: TranscriptEntry): void {
    const entry = this.bridges.get(callId);
    if (!entry || !entry.operatorWs) return;
    sendJsonSafe(entry.operatorWs, {
      type: 'transcript_entry',
      callId,
      entry: transcriptEntry,
    });
  }

  public handleOperatorControl(
    ws: WebSocket,
    message: Record<string, unknown>
  ): void {
    const action = typeof message.action === 'string' ? message.action : '';
    const callId = typeof message.callId === 'string' ? message.callId.trim() : '';

    if (action === 'takeover') {
      const entry = this.bridges.get(callId);
      if (!entry) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId,
          message: 'This call has already ended.',
        });
        return;
      }
      if (entry.mode === 'human' && entry.operatorWs && entry.operatorWs !== ws) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId,
          message: `This call is already being handled by ${entry.operatorName || 'another operator'}.`,
        });
        return;
      }

      // If this socket was somehow holding a different call, release it first
      const previousCallId = this.socketToCallId.get(ws);
      if (previousCallId && previousCallId !== callId) {
        this.releaseOperatorSocket(ws, 'switched');
      }

      const operatorName = sanitizeOperatorName(message.operatorName);
      entry.handle.clearOutboundAudio();
      entry.mode = 'human';
      entry.operatorWs = ws;
      entry.operatorName = operatorName;
      entry.operatorMuted = false;
      this.socketToCallId.set(ws, callId);

      entry.handle.appendSystemEvent(`${operatorName} took over the live call.`);
      this.emitState(entry);

      sendJsonSafe(ws, {
        type: 'takeover_confirmed',
        callId,
        operatorName,
        callerPhone: entry.handle.callerPhone,
        callerName: entry.handle.callerName,
        agentName: entry.handle.agentName,
        direction: entry.handle.direction,
        transferDepartment: entry.transferDepartment,
        transferReason: entry.transferReason,
        transcript: entry.handle.getTranscript().slice(-60),
      });
      return;
    }

    if (action === 'mute') {
      const ownedCallId = this.socketToCallId.get(ws);
      if (!ownedCallId) return;
      const entry = this.bridges.get(ownedCallId);
      if (!entry || entry.operatorWs !== ws) return;
      entry.operatorMuted = Boolean(message.muted);
      sendJsonSafe(ws, {
        type: 'mute_updated',
        callId: ownedCallId,
        muted: entry.operatorMuted,
      });
      return;
    }

    if (action === 'handback') {
      const ownedCallId = this.socketToCallId.get(ws) || callId;
      const entry = this.bridges.get(ownedCallId);
      if (!entry || entry.operatorWs !== ws) return;
      this.handBackEntryToAi(entry, 'manual');
      return;
    }

    if (action === 'hangup') {
      const targetCallId = this.socketToCallId.get(ws) || callId;
      const entry = this.bridges.get(targetCallId);
      if (!entry) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId: targetCallId,
          message: 'Call is no longer active.',
        });
        return;
      }
      // Allow hangup if operator owns the call or if the call is awaiting human pickup
      if (entry.mode === 'human' && entry.operatorWs && entry.operatorWs !== ws) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId: targetCallId,
          message: `Cannot end call currently handled by ${entry.operatorName || 'another operator'}.`,
        });
        return;
      }
      entry.handle.appendSystemEvent(
        `Call ended from web dashboard${entry.operatorName ? ` by ${entry.operatorName}` : ''}.`
      );
      entry.handle.hangUp();
      return;
    }

    sendJsonSafe(ws, {
      type: 'operator_error',
      callId,
      message: 'Unsupported operator action.',
    });
  }

  public handleOperatorBinaryAudio(ws: WebSocket, pcm16k: Buffer): void {
    const ownedCallId = this.socketToCallId.get(ws);
    if (!ownedCallId) return;
    const entry = this.bridges.get(ownedCallId);
    if (!entry || entry.operatorWs !== ws || entry.mode !== 'human' || entry.operatorMuted) {
      return;
    }
    if (pcm16k.length === 0 || pcm16k.length > MAX_OPERATOR_AUDIO_FRAME_BYTES) return;
    // Keep even byte count for 16-bit PCM samples
    const safeBuf = pcm16k.length % 2 === 0 ? pcm16k : pcm16k.subarray(0, pcm16k.length - 1);
    if (safeBuf.length > 0) {
      entry.handle.pushOperatorPcm16k(safeBuf);
    }
  }

  public releaseOperatorSocket(ws: WebSocket, reason: 'disconnect' | 'switched'): void {
    const callId = this.socketToCallId.get(ws);
    this.socketToCallId.delete(ws);
    if (!callId) return;
    const entry = this.bridges.get(callId);
    if (!entry || entry.operatorWs !== ws) return;
    this.handBackEntryToAi(entry, reason);
  }

  public unregisterCall(callId: string): void {
    const entry = this.bridges.get(callId);
    if (!entry) return;
    if (entry.operatorWs) {
      this.socketToCallId.delete(entry.operatorWs);
      sendJsonSafe(entry.operatorWs, {
        type: 'call_ended',
        callId,
      });
    }
    this.bridges.delete(callId);
  }

  private handBackEntryToAi(
    entry: ActiveBridgeEntry,
    reason: 'manual' | 'disconnect' | 'switched'
  ): void {
    const prevWs = entry.operatorWs;
    const prevName = entry.operatorName || 'Operator';
    if (prevWs) {
      this.socketToCallId.delete(prevWs);
    }
    entry.operatorWs = null;
    entry.operatorName = null;
    entry.operatorMuted = false;
    entry.mode = 'ai';
    entry.transferReason = null;
    entry.transferDepartment = null;
    entry.transferRequestedAt = null;
    entry.handle.clearOutboundAudio();

    entry.handle.appendSystemEvent(
      reason === 'manual'
        ? `${prevName} handed the call back to ${entry.handle.agentName}.`
        : `${prevName} disconnected — call returned to ${entry.handle.agentName}.`
    );

    this.emitState(entry);
    entry.handle.onHandBackToAi();

    if (prevWs && reason === 'manual') {
      sendJsonSafe(prevWs, {
        type: 'returned_to_ai',
        callId: entry.handle.callId,
      });
    }
  }

  private emitState(entry: ActiveBridgeEntry): void {
    this.onStateChange(entry.handle.callId, {
      controlMode: entry.mode,
      operatorName: entry.operatorName,
      transferReason: entry.transferReason,
      transferDepartment: entry.transferDepartment,
      transferRequestedAt: entry.transferRequestedAt,
    });
  }
}
