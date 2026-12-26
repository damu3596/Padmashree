/**
 * Web Audio API looping telephone ringtone controller.
 * Plays a classic softphone double-ring cadence (440 Hz + 480 Hz with gentle harmonic warmth)
 * until explicitly stopped. No external audio files required.
 */

let sharedCtx: AudioContext | null = null;
let ringIntervalId: number | null = null;
let activeOscillators: OscillatorNode[] = [];
let activeMasterGain: GainNode | null = null;
let unlockAttached = false;

function getAudioContext(): AudioContext | null {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new AudioCtx();
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

export function attachAudioUnlockListener(): void {
  if (unlockAttached || typeof window === 'undefined') return;
  unlockAttached = true;
  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function stopCurrentBurst(): void {
  for (const osc of activeOscillators) {
    try {
      osc.stop();
      osc.disconnect();
    } catch {
      // already stopped
    }
  }
  activeOscillators = [];
  if (activeMasterGain) {
    try {
      activeMasterGain.disconnect();
    } catch {
      // ignore
    }
    activeMasterGain = null;
  }
}

function playSingleRingBurst(durationScale = 1): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  stopCurrentBurst();

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.connect(ctx.destination);
  activeMasterGain = master;

  // Classic office phone dual-tone (440 + 480 Hz) plus subtle sparkle harmonic (880 Hz)
  const freqs: { hz: number; level: number }[] = [
    { hz: 440, level: 0.12 },
    { hz: 480, level: 0.11 },
    { hz: 880, level: 0.03 },
  ];

  // Double-ring envelope: 0.42s ON, 0.18s OFF, 0.42s ON
  const ring1Start = now;
  const ring1End = now + 0.42 * durationScale;
  const ring2Start = ring1End + 0.18 * durationScale;
  const ring2End = ring2Start + 0.42 * durationScale;

  // Gentle 20Hz warble modulation for realistic telephone ring feel
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(18, now);
  lfoGain.gain.setValueAtTime(0.035, now);
  lfo.connect(lfoGain);
  lfoGain.connect(master.gain);
  lfo.start(ring1Start);
  lfo.stop(ring2End + 0.05);
  activeOscillators.push(lfo);

  master.gain.linearRampToValueAtTime(0.95, ring1Start + 0.025);
  master.gain.setValueAtTime(0.95, ring1End - 0.02);
  master.gain.linearRampToValueAtTime(0.0001, ring1End);

  master.gain.setValueAtTime(0.0001, ring2Start);
  master.gain.linearRampToValueAtTime(0.95, ring2Start + 0.025);
  master.gain.setValueAtTime(0.95, ring2End - 0.02);
  master.gain.linearRampToValueAtTime(0.0001, ring2End);

  for (const { hz, level } of freqs) {
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz, now);
    oscGain.gain.setValueAtTime(level, now);
    osc.connect(oscGain);
    oscGain.connect(master);
    osc.start(ring1Start);
    osc.stop(ring2End + 0.05);
    activeOscillators.push(osc);
  }
}

export function startLoopingRingtone(): void {
  if (ringIntervalId !== null) return;
  playSingleRingBurst(1);
  // Repeat every 2.8 seconds (1.02s double-ring + 1.78s pause) until stopped
  ringIntervalId = window.setInterval(() => {
    playSingleRingBurst(1);
  }, 2800);
}

export function stopLoopingRingtone(): void {
  if (ringIntervalId !== null) {
    window.clearInterval(ringIntervalId);
    ringIntervalId = null;
  }
  stopCurrentBurst();
}

export function playRingtonePreview(): void {
  playSingleRingBurst(0.65);
}
