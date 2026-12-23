import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { AgentActivityState, CallConnectionState } from '../hooks/useLiveVoiceSession';

interface VoiceVisualizerProps {
  connectionState: CallConnectionState;
  activityState: AgentActivityState;
  isMuted: boolean;
  inputAnalyserRef: RefObject<AnalyserNode | null>;
  outputAnalyserRef: RefObject<AnalyserNode | null>;
}

const BAR_COUNT = 36;

export function VoiceVisualizer({
  connectionState,
  activityState,
  isMuted,
  inputAnalyserRef,
  outputAnalyserRef,
}: VoiceVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId = 0;
    const freqData = new Uint8Array(128);
    const smoothed = new Float32Array(BAR_COUNT);

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const isSpeaking = activityState === 'speaking';
      const activeAnalyser =
        connectionState === 'live'
          ? isSpeaking
            ? outputAnalyserRef.current
            : !isMuted
            ? inputAnalyserRef.current
            : null
          : null;

      if (activeAnalyser) {
        activeAnalyser.getByteFrequencyData(freqData);
      } else {
        freqData.fill(0);
      }

      const barGap = 4;
      const totalGap = barGap * (BAR_COUNT - 1);
      const barWidth = Math.max(2, (width - totalGap) / BAR_COUNT);
      const centerY = height / 2;

      // Quiet studio center axis hairline
      ctx.fillStyle = 'rgba(15, 23, 42, 0.06)';
      ctx.fillRect(0, centerY - 0.5, width, 1);

      const now = performance.now() / 1000;

      for (let i = 0; i < BAR_COUNT; i++) {
        // Mirror around the center for balanced acoustic symmetry
        const distFromCenter = Math.abs(i - (BAR_COUNT - 1) / 2) / (BAR_COUNT / 2);
        const binIndex = Math.min(
          freqData.length - 1,
          Math.floor(distFromCenter * 42) + 2
        );

        let targetAmp = 0.06;
        if (connectionState === 'live') {
          if (activeAnalyser) {
            const raw = freqData[binIndex] / 255;
            const envelope = 1 - distFromCenter * 0.55;
            targetAmp = Math.max(0.08, Math.min(1, raw * 1.45 * envelope));
          } else if (activityState === 'thinking') {
            targetAmp =
              0.12 +
              0.14 *
                Math.abs(Math.sin(now * 3.2 - distFromCenter * 2.4)) *
                (1 - distFromCenter * 0.5);
          } else {
            targetAmp = 0.07;
          }
        } else if (connectionState === 'connecting') {
          targetAmp =
            0.1 +
            0.1 *
              Math.abs(Math.sin(now * 4 - i * 0.25)) *
              (1 - distFromCenter * 0.4);
        }

        smoothed[i] += (targetAmp - smoothed[i]) * 0.22;
        const barHeight = Math.max(4, smoothed[i] * (height - 14));
        const x = i * (barWidth + barGap);
        const y = centerY - barHeight / 2;

        if (connectionState === 'live' && isSpeaking) {
          ctx.fillStyle = '#2563EB';
        } else if (connectionState === 'live' && !isMuted) {
          ctx.fillStyle = '#0F172A';
        } else if (connectionState === 'connecting') {
          ctx.fillStyle = '#64748B';
        } else {
          ctx.fillStyle = '#CBD5E1';
        }

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      ctx.restore();
      animationFrameId = window.requestAnimationFrame(draw);
    };

    animationFrameId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(animationFrameId);
  }, [activityState, connectionState, inputAnalyserRef, isMuted, outputAnalyserRef]);

  return (
    <div className="w-full h-24 rounded-lg bg-[#F8F9FA] border border-slate-200 px-4 py-2 flex items-center justify-center">
      <canvas
        ref={canvasRef}
        aria-label="Live voice acoustic waveform"
        className="w-full h-full block"
      />
    </div>
  );
}
