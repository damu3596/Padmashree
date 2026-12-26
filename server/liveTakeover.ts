import type { WebSocket } from 'ws';
import type { CallControlMode, TranscriptEntry } from '../src/types/agent';
import { getMobileFallbackSettings, recordMobileFallbackEvent } from './mobileFallback';
import { isOperatorAuthRequired, verifyOperatorToken } from './operatorAuth';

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
  monitors: Set<WebSocket>;
  transferReason: string | null;
  transferDepartment: string | null;
  transferRequestedAt: string | null;
  fallbackStatus: 'idle' | 'scheduled' | 'triggered';
  fallbackTargetPhone: string | null;
  fallbackTimer: ReturnType<typeof setTimeout> | null;
}

type StateChangeCallback = (
  callId: string,
  patch: {
    controlMode: CallControlMode;
    operatorName: string | null;
    transferReason: string | null;
    transferDepartment: string | null;
    transferRequestedAt: string | null;
    monitorCount: number;
    fallbackStatus: 'idle' | 'scheduled' | 'triggered';
    fallbackTargetPhone: string | null;
  }
) => void;

type GetOnlineDashboardCountFn = () => number;

const MAX_OPERATOR_AUDIO_FRAME_BYTES = 32 * 1024;
const WS_OPEN = 1;

// 1-byte channel prefix sent ONLY to silent monitor sockets
export const MONITOR_TAG_CALLER = 0x01;
export const MONITOR_TAG_AGENT = 0x02;

function sanitizeOperatorName(raw: unknown): string {
  const clean =
    typeof raw === 'string'
      ? raw.replace(/[\r\n\t<>"]/g, ' ').replace(/\s+/g, ' ').trim()
      : '';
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

function tagMonitorPcm(tag: number, pcm16k: Buffer): Buffer {
  const framed = Buffer.allocUnsafe(1 + pcm16k.length);
  framed[0] = tag;
  pcm16k.copy(framed, 1);
  return framed;
}

export class LiveTakeoverRegistry {
  private bridges = new Map<string, ActiveBridgeEntry>();
  private socketToCallId = new Map<WebSocket, string>(); // exclusive human takeover lock
  private socketToMonitorCallId = new Map<WebSocket, string>(); // silent monitor membership
  private socketVerifiedName = new Map<WebSocket, string>(); // authenticated staff display name
  private authenticatedSockets = new Set<WebSocket>();
  private onStateChange: StateChangeCallback;
  private getOnlineDashboardCount: GetOnlineDashboardCountFn;

  constructor(
    onStateChange: StateChangeCallback,
    getOnlineDashboardCount: GetOnlineDashboardCountFn = () => 1
  ) {
    this.onStateChange = onStateChange;
    this.getOnlineDashboardCount = getOnlineDashboardCount;
  }

  public registerCall(handle: TakeoverBridgeHandle): void {
    this.bridges.set(handle.callId, {
      handle,
      mode: 'ai',
      operatorWs: null,
      operatorName: null,
      operatorMuted: false,
      monitors: new Set(),
      transferReason: null,
      transferDepartment: null,
      transferRequestedAt: null,
      fallbackStatus: 'idle',
      fallbackTargetPhone: null,
      fallbackTimer: null,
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

  public hasMonitors(callId: string): boolean {
    const entry = this.bridges.get(callId);
    return Boolean(entry && entry.monitors.size > 0);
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
    entry.transferReason =
      (info.reason ?? '').trim().slice(0, 180) || 'Caller requested a human specialist';
    entry.transferRequestedAt = new Date().toISOString();

    entry.handle.appendSystemEvent(
      `Transfer requested (${entry.transferDepartment}): ${entry.transferReason}`
    );

    this.scheduleMobileFallback(entry);
    this.emitState(entry);
    this.broadcastToMonitors(entry, {
      type: 'mode_changed',
      callId,
      controlMode: entry.mode,
      operatorName: entry.operatorName,
      transferDepartment: entry.transferDepartment,
      transferReason: entry.transferReason,
      fallbackStatus: entry.fallbackStatus,
      fallbackTargetPhone: entry.fallbackTargetPhone,
    });
    return true;
  }

  private clearFallbackTimer(entry: ActiveBridgeEntry): void {
    if (entry.fallbackTimer) {
      clearTimeout(entry.fallbackTimer);
      entry.fallbackTimer = null;
    }
  }

  private scheduleMobileFallback(entry: ActiveBridgeEntry): void {
    this.clearFallbackTimer(entry);
    const settings = getMobileFallbackSettings();
    if (!settings.enabled || !settings.fallbackPhone) {
      entry.fallbackStatus = 'idle';
      entry.fallbackTargetPhone = null;
      return;
    }

    const onlineDashboards = this.getOnlineDashboardCount();
    if (onlineDashboards === 0 || !settings.ringDashboardFirst || settings.timeoutSeconds === 0) {
      this.triggerMobileFallback(
        entry,
        onlineDashboards === 0 ? 'no_operator_online' : 'timeout',
        settings.fallbackPhone
      );
      return;
    }

    entry.fallbackStatus = 'scheduled';
    entry.fallbackTargetPhone = settings.fallbackPhone;
    entry.fallbackTimer = setTimeout(() => {
      entry.fallbackTimer = null;
      if (entry.mode === 'transfer_requested') {
        this.triggerMobileFallback(entry, 'timeout', settings.fallbackPhone);
      }
    }, settings.timeoutSeconds * 1000);
  }

  private triggerMobileFallback(
    entry: ActiveBridgeEntry,
    trigger: 'no_operator_online' | 'timeout' | 'manual',
    targetPhone: string
  ): void {
    entry.fallbackStatus = 'triggered';
    entry.fallbackTargetPhone = targetPhone;

    const reasonText = entry.transferReason || 'Unanswered transfer request';
    const department = entry.transferDepartment || 'Sales / Support';
    const detail =
      trigger === 'no_operator_online'
        ? `No operator dashboard online — flagged urgent mobile callback to +${targetPhone}.`
        : `No browser operator answered in time — flagged urgent mobile callback to +${targetPhone}.`;

    recordMobileFallbackEvent({
      callId: entry.handle.callId,
      callerPhone: entry.handle.callerPhone,
      callerName: entry.handle.callerName,
      department,
      reason: reasonText,
      targetPhone,
      trigger,
      status: 'queued_callback',
      detail,
    });

    entry.handle.appendSystemEvent(detail);
    this.emitState(entry);
    this.broadcastToMonitors(entry, {
      type: 'mode_changed',
      callId: entry.handle.callId,
      controlMode: entry.mode,
      operatorName: entry.operatorName,
      fallbackStatus: entry.fallbackStatus,
      fallbackTargetPhone: entry.fallbackTargetPhone,
    });
  }

  /**
   * Caller PCM16k audio:
   * - Always fanned out to silent monitors (tagged with 0x01)
   * - Also sent raw to the active takeover operator when mode === 'human'
   */
  public forwardCallerAudio(callId: string, pcm16k: Buffer): void {
    const entry = this.bridges.get(callId);
    if (!entry || pcm16k.length === 0) return;

    if (entry.mode === 'human' && entry.operatorWs && entry.operatorWs.readyState === WS_OPEN) {
      try {
        entry.operatorWs.send(pcm16k, { binary: true });
      } catch {
        this.releaseOperatorSocket(entry.operatorWs, 'disconnect');
      }
    }

    if (entry.monitors.size > 0) {
      const tagged = tagMonitorPcm(MONITOR_TAG_CALLER, pcm16k);
      for (const monWs of entry.monitors) {
        if (monWs.readyState !== WS_OPEN) {
          entry.monitors.delete(monWs);
          this.socketToMonitorCallId.delete(monWs);
          continue;
        }
        try {
          monWs.send(tagged, { binary: true });
        } catch {
          entry.monitors.delete(monWs);
          this.socketToMonitorCallId.delete(monWs);
        }
      }
    }
  }

  /**
   * AI or live human operator PCM16k audio:
   * - Sent ONLY to silent monitors (tagged with 0x02) so supervisors hear both sides
   */
  public forwardAgentAudio(callId: string, pcm16k: Buffer): void {
    const entry = this.bridges.get(callId);
    if (!entry || entry.monitors.size === 0 || pcm16k.length === 0) return;

    const tagged = tagMonitorPcm(MONITOR_TAG_AGENT, pcm16k);
    for (const monWs of entry.monitors) {
      if (monWs.readyState !== WS_OPEN) {
        entry.monitors.delete(monWs);
        this.socketToMonitorCallId.delete(monWs);
        continue;
      }
      try {
        monWs.send(tagged, { binary: true });
      } catch {
        entry.monitors.delete(monWs);
        this.socketToMonitorCallId.delete(monWs);
      }
    }
  }

  public forwardTranscriptEntry(callId: string, transcriptEntry: TranscriptEntry): void {
    const entry = this.bridges.get(callId);
    if (!entry) return;
    const payload = {
      type: 'transcript_entry',
      callId,
      entry: transcriptEntry,
    };
    if (entry.operatorWs) {
      sendJsonSafe(entry.operatorWs, payload);
    }
    this.broadcastToMonitors(entry, payload);
  }

  private broadcastToMonitors(
    entry: ActiveBridgeEntry,
    payload: Record<string, unknown>
  ): void {
    if (entry.monitors.size === 0) return;
    for (const monWs of entry.monitors) {
      if (monWs.readyState !== WS_OPEN) {
        entry.monitors.delete(monWs);
        this.socketToMonitorCallId.delete(monWs);
        continue;
      }
      sendJsonSafe(monWs, payload);
    }
  }

  private verifySocketAuth(ws: WebSocket, message: Record<string, unknown>): boolean {
    if (typeof message.token === 'string' && message.token.trim()) {
      const session = verifyOperatorToken(message.token);
      if (!session) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          code: 'AUTH_INVALID',
          message: 'Your staff session expired. Please sign in again.',
        });
        return false;
      }
      if (session.role !== 'admin' && !session.allowedViews.includes('operations')) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          code: 'FORBIDDEN',
          message: 'Your account does not have Live Operations access.',
        });
        return false;
      }
      this.authenticatedSockets.add(ws);
      this.socketVerifiedName.set(ws, session.displayName);
      return true;
    }

    if (!isOperatorAuthRequired()) {
      return true;
    }

    if (this.authenticatedSockets.has(ws)) {
      return true;
    }

    sendJsonSafe(ws, {
      type: 'operator_error',
      code: 'AUTH_REQUIRED',
      message: 'Please sign in with your staff account to access live calls.',
    });
    return false;
  }

  private removeMonitorMembership(ws: WebSocket): void {
    const monCallId = this.socketToMonitorCallId.get(ws);
    if (!monCallId) return;
    this.socketToMonitorCallId.delete(ws);
    const entry = this.bridges.get(monCallId);
    if (!entry) return;
    if (entry.monitors.delete(ws)) {
      this.emitState(entry);
    }
  }

  public handleOperatorControl(
    ws: WebSocket,
    message: Record<string, unknown>
  ): void {
    const action = typeof message.action === 'string' ? message.action : '';
    const callId = typeof message.callId === 'string' ? message.callId.trim() : '';

    if (action === 'auth') {
      if (this.verifySocketAuth(ws, message)) {
        sendJsonSafe(ws, {
          type: 'auth_ok',
          operatorName: this.socketVerifiedName.get(ws) || null,
        });
      }
      return;
    }

    if (!this.verifySocketAuth(ws, message)) {
      return;
    }

    const resolvedName =
      this.socketVerifiedName.get(ws) || sanitizeOperatorName(message.operatorName);

    if (action === 'monitor') {
      const entry = this.bridges.get(callId);
      if (!entry) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId,
          message: 'This call has already ended.',
        });
        return;
      }

      // If this socket was previously monitoring a different call, leave it first
      this.removeMonitorMembership(ws);
      entry.monitors.add(ws);
      this.socketToMonitorCallId.set(ws, callId);
      this.emitState(entry);

      sendJsonSafe(ws, {
        type: 'monitor_confirmed',
        callId,
        operatorName: entry.operatorName,
        controlMode: entry.mode,
        monitorCount: entry.monitors.size,
        callerPhone: entry.handle.callerPhone,
        callerName: entry.handle.callerName,
        agentName: entry.handle.agentName,
        direction: entry.handle.direction,
        transferDepartment: entry.transferDepartment,
        transferReason: entry.transferReason,
        fallbackStatus: entry.fallbackStatus,
        fallbackTargetPhone: entry.fallbackTargetPhone,
        transcript: entry.handle.getTranscript().slice(-60),
      });
      return;
    }

    if (action === 'stop_monitor') {
      this.removeMonitorMembership(ws);
      sendJsonSafe(ws, { type: 'monitor_stopped', callId });
      return;
    }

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

      // If this socket was holding a different call, release it first
      const previousCallId = this.socketToCallId.get(ws);
      if (previousCallId && previousCallId !== callId) {
        this.releaseOperatorSocket(ws, 'switched');
      }

      // If upgrading from silent monitor -> live barge-in, remove from monitors set atomically
      const wasMonitoring = entry.monitors.delete(ws);
      if (wasMonitoring) {
        this.socketToMonitorCallId.delete(ws);
      }

      this.clearFallbackTimer(entry);
      entry.fallbackStatus = 'idle';
      entry.fallbackTargetPhone = null;

      entry.handle.clearOutboundAudio();
      entry.mode = 'human';
      entry.operatorWs = ws;
      entry.operatorName = resolvedName;
      entry.operatorMuted = false;
      this.socketToCallId.set(ws, callId);

      entry.handle.appendSystemEvent(
        wasMonitoring
          ? `${resolvedName} barged in and took over the live call.`
          : `${resolvedName} took over the live call.`
      );
      this.emitState(entry);
      this.broadcastToMonitors(entry, {
        type: 'mode_changed',
        callId,
        controlMode: entry.mode,
        operatorName: entry.operatorName,
        fallbackStatus: entry.fallbackStatus,
        fallbackTargetPhone: entry.fallbackTargetPhone,
      });

      sendJsonSafe(ws, {
        type: 'takeover_confirmed',
        callId,
        operatorName: resolvedName,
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
      if (entry.mode === 'human' && entry.operatorWs && entry.operatorWs !== ws) {
        sendJsonSafe(ws, {
          type: 'operator_error',
          callId: targetCallId,
          message: `Cannot end call currently handled by ${entry.operatorName || 'another operator'}.`,
        });
        return;
      }
      entry.handle.appendSystemEvent(
        `Call ended from web dashboard${resolvedName ? ` by ${resolvedName}` : ''}.`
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
    const safeBuf = pcm16k.length % 2 === 0 ? pcm16k : pcm16k.subarray(0, pcm16k.length - 1);
    if (safeBuf.length > 0) {
      entry.handle.pushOperatorPcm16k(safeBuf);
      // Forward live human operator speech to any silent monitors watching this call
      this.forwardAgentAudio(ownedCallId, safeBuf);
    }
  }

  public releaseOperatorSocket(ws: WebSocket, reason: 'disconnect' | 'switched'): void {
    this.authenticatedSockets.delete(ws);
    this.socketVerifiedName.delete(ws);
    this.removeMonitorMembership(ws);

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
    this.clearFallbackTimer(entry);
    if (entry.operatorWs) {
      this.socketToCallId.delete(entry.operatorWs);
      sendJsonSafe(entry.operatorWs, {
        type: 'call_ended',
        callId,
      });
    }
    for (const monWs of entry.monitors) {
      this.socketToMonitorCallId.delete(monWs);
      sendJsonSafe(monWs, {
        type: 'call_ended',
        callId,
      });
    }
    entry.monitors.clear();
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
    this.clearFallbackTimer(entry);
    entry.operatorWs = null;
    entry.operatorName = null;
    entry.operatorMuted = false;
    entry.mode = 'ai';
    entry.transferReason = null;
    entry.transferDepartment = null;
    entry.transferRequestedAt = null;
    entry.fallbackStatus = 'idle';
    entry.fallbackTargetPhone = null;
    entry.handle.clearOutboundAudio();

    entry.handle.appendSystemEvent(
      reason === 'manual'
        ? `${prevName} handed the call back to ${entry.handle.agentName}.`
        : `${prevName} disconnected — call returned to ${entry.handle.agentName}.`
    );

    this.emitState(entry);
    this.broadcastToMonitors(entry, {
      type: 'mode_changed',
      callId: entry.handle.callId,
      controlMode: entry.mode,
      operatorName: null,
      fallbackStatus: 'idle',
      fallbackTargetPhone: null,
    });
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
      monitorCount: entry.monitors.size,
      fallbackStatus: entry.fallbackStatus,
      fallbackTargetPhone: entry.fallbackTargetPhone,
    });
  }
}
