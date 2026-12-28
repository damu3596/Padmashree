import type { WebSocket } from 'ws';
import type {
  ActiveCallSnapshot,
  OperationsSnapshot,
  TokenUsage,
  TrafficPoint,
} from '../src/types/agent';
import { loadStoredCalls } from './callRecorder';

const SAMPLE_INTERVAL_MS = 10_000; // 10-second buckets
const MAX_TRAFFIC_POINTS = 60; // 10 minutes rolling window

interface OperationsContextProvider {
  getTelecmiConfigured: () => boolean;
  getTelecmiLineDisplay: () => string | null;
  getBoundInboundAgent: () => { id: string; name: string };
}

export class LiveOperationsTracker {
  private activeCalls = new Map<string, ActiveCallSnapshot>();
  private subscribers = new Set<WebSocket>();
  private trafficSeries: TrafficPoint[] = [];
  private peakConcurrent = 0;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private sampleTimer: ReturnType<typeof setInterval> | null = null;
  private contextProvider: OperationsContextProvider;

  constructor(contextProvider: OperationsContextProvider) {
    this.contextProvider = contextProvider;
    this.seedInitialTrafficSeries();
    this.startSampling();
  }

  /**
   * Seeds the rolling 10-minute concurrency series using real completed call intervals
   * stored on disk so operators immediately see accurate recent call overlap.
   */
  private seedInitialTrafficSeries(): void {
    const now = Date.now();
    const storedCalls = loadStoredCalls();
    const points: TrafficPoint[] = [];

    for (let i = MAX_TRAFFIC_POINTS - 1; i >= 0; i--) {
      const pointMs = now - i * SAMPLE_INTERVAL_MS;
      let webConcurrent = 0;
      let telecmiConcurrent = 0;

      for (const call of storedCalls) {
        const startMs = new Date(call.startedAt).getTime();
        const endMs = call.endedAt
          ? new Date(call.endedAt).getTime()
          : startMs + Math.max(1, call.durationSeconds) * 1000;

        if (pointMs >= startMs && pointMs <= endMs) {
          if (call.channel === 'telecmi') {
            telecmiConcurrent += 1;
          } else {
            webConcurrent += 1;
          }
        }
      }

      const totalConcurrent = webConcurrent + telecmiConcurrent;
      if (totalConcurrent > this.peakConcurrent) {
        this.peakConcurrent = totalConcurrent;
      }

      points.push({
        timestamp: new Date(pointMs).toISOString(),
        webConcurrent,
        telecmiConcurrent,
        totalConcurrent,
      });
    }

    this.trafficSeries = points;
  }

  private recordCurrentSample(): void {
    let webConcurrent = 0;
    let telecmiConcurrent = 0;

    for (const call of this.activeCalls.values()) {
      if (call.channel === 'telecmi') {
        telecmiConcurrent += 1;
      } else {
        webConcurrent += 1;
      }
    }

    const totalConcurrent = webConcurrent + telecmiConcurrent;
    if (totalConcurrent > this.peakConcurrent) {
      this.peakConcurrent = totalConcurrent;
    }

    this.trafficSeries.push({
      timestamp: new Date().toISOString(),
      webConcurrent,
      telecmiConcurrent,
      totalConcurrent,
    });

    if (this.trafficSeries.length > MAX_TRAFFIC_POINTS) {
      this.trafficSeries.splice(0, this.trafficSeries.length - MAX_TRAFFIC_POINTS);
    }
  }

  private startSampling(): void {
    if (this.sampleTimer) return;
    this.sampleTimer = setInterval(() => {
      this.recordCurrentSample();
      if (this.subscribers.size > 0) {
        this.broadcastNow();
      }
    }, SAMPLE_INTERVAL_MS);
  }

  public addSubscriber(ws: WebSocket): void {
    this.subscribers.add(ws);
    this.sendSnapshotTo(ws);
  }

  public removeSubscriber(ws: WebSocket): void {
    this.subscribers.delete(ws);
  }

  public registerCall(call: ActiveCallSnapshot): void {
    this.activeCalls.set(call.id, { ...call });
    const count = this.activeCalls.size;
    if (count > this.peakConcurrent) {
      this.peakConcurrent = count;
    }
    this.updateLatestSample();
    this.scheduleBroadcast(true);
  }

  public updateCall(
    callId: string,
    patch: Partial<
      Pick<
        ActiveCallSnapshot,
        | 'status'
        | 'activity'
        | 'turnCount'
        | 'toolCallCount'
        | 'lastUtterance'
        | 'usage'
        | 'controlMode'
        | 'operatorName'
        | 'transferReason'
        | 'transferDepartment'
        | 'transferRequestedAt'
        | 'callerName'
        | 'canTakeOver'
        | 'monitorCount'
        | 'fallbackStatus'
        | 'fallbackTargetPhone'
        | 'crmInfo'
      >
    >
  ): void {
    const existing = this.activeCalls.get(callId);
    if (!existing) return;

    let immediate = false;
    if (patch.status !== undefined) existing.status = patch.status;
    if (patch.activity !== undefined) existing.activity = patch.activity;
    if (patch.turnCount !== undefined) existing.turnCount = patch.turnCount;
    if (patch.toolCallCount !== undefined) existing.toolCallCount = patch.toolCallCount;
    if (patch.lastUtterance !== undefined) {
      existing.lastUtterance = patch.lastUtterance.slice(0, 180);
    }
    if (patch.usage !== undefined) {
      existing.usage = { ...patch.usage } as TokenUsage;
    }
    if (patch.controlMode !== undefined && patch.controlMode !== existing.controlMode) {
      existing.controlMode = patch.controlMode;
      immediate = true;
    }
    if (patch.operatorName !== undefined) {
      existing.operatorName = patch.operatorName;
      immediate = true;
    }
    if (patch.transferReason !== undefined) existing.transferReason = patch.transferReason;
    if (patch.transferDepartment !== undefined) {
      existing.transferDepartment = patch.transferDepartment;
    }
    if (patch.transferRequestedAt !== undefined) {
      existing.transferRequestedAt = patch.transferRequestedAt;
    }
    if (patch.callerName !== undefined) existing.callerName = patch.callerName;
    if (patch.canTakeOver !== undefined) existing.canTakeOver = patch.canTakeOver;
    if (patch.monitorCount !== undefined && patch.monitorCount !== existing.monitorCount) {
      existing.monitorCount = patch.monitorCount;
      immediate = true;
    }
    if (patch.fallbackStatus !== undefined && patch.fallbackStatus !== existing.fallbackStatus) {
      existing.fallbackStatus = patch.fallbackStatus;
      immediate = true;
    }
    if (patch.fallbackTargetPhone !== undefined) {
      existing.fallbackTargetPhone = patch.fallbackTargetPhone;
    }
    if (patch.crmInfo !== undefined) {
      existing.crmInfo = patch.crmInfo;
      immediate = true;
    }

    this.scheduleBroadcast(immediate);
  }

  public getSubscriberCount(): number {
    return this.subscribers.size;
  }

  public unregisterCall(callId: string): void {
    if (!this.activeCalls.has(callId)) return;
    this.activeCalls.delete(callId);
    this.updateLatestSample();
    this.scheduleBroadcast(true);
  }

  private updateLatestSample(): void {
    let webConcurrent = 0;
    let telecmiConcurrent = 0;
    for (const call of this.activeCalls.values()) {
      if (call.channel === 'telecmi') telecmiConcurrent += 1;
      else webConcurrent += 1;
    }
    const totalConcurrent = webConcurrent + telecmiConcurrent;
    if (totalConcurrent > this.peakConcurrent) {
      this.peakConcurrent = totalConcurrent;
    }

    const latest = this.trafficSeries[this.trafficSeries.length - 1];
    if (latest) {
      latest.timestamp = new Date().toISOString();
      latest.webConcurrent = webConcurrent;
      latest.telecmiConcurrent = telecmiConcurrent;
      latest.totalConcurrent = totalConcurrent;
    }
  }

  public getSnapshot(): OperationsSnapshot {
    const bound = this.contextProvider.getBoundInboundAgent();
    const activeList = Array.from(this.activeCalls.values()).sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );

    return {
      serverTime: new Date().toISOString(),
      activeCalls: activeList,
      peakConcurrent: Math.max(this.peakConcurrent, activeList.length),
      telecmiConfigured: this.contextProvider.getTelecmiConfigured(),
      telecmiLineDisplay: this.contextProvider.getTelecmiLineDisplay(),
      boundInboundAgentId: bound.id,
      boundInboundAgentName: bound.name,
      trafficSeries: this.trafficSeries,
    };
  }

  private sendSnapshotTo(ws: WebSocket): void {
    if (ws.readyState !== 1 /* WebSocket.OPEN */) return;
    try {
      ws.send(
        JSON.stringify({
          type: 'ops_snapshot',
          snapshot: this.getSnapshot(),
        })
      );
    } catch {
      this.subscribers.delete(ws);
    }
  }

  private broadcastNow(): void {
    if (this.subscribers.size === 0) return;
    const payload = JSON.stringify({
      type: 'ops_snapshot',
      snapshot: this.getSnapshot(),
    });
    for (const ws of this.subscribers) {
      if (ws.readyState === 1 /* WebSocket.OPEN */) {
        try {
          ws.send(payload);
        } catch {
          this.subscribers.delete(ws);
        }
      } else {
        this.subscribers.delete(ws);
      }
    }
  }

  private scheduleBroadcast(immediate: boolean): void {
    if (this.subscribers.size === 0) return;
    if (immediate) {
      if (this.broadcastTimer) {
        clearTimeout(this.broadcastTimer);
        this.broadcastTimer = null;
      }
      this.broadcastNow();
      return;
    }
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.broadcastNow();
    }, 450);
  }
}
