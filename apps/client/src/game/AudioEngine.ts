import type { CombatEvent } from '@iron-vanguard/shared';

export type SfxKind =
  | 'autocannon'
  | 'railgun'
  | 'repair_beam'
  | 'plasma_shotgun'
  | 'hit'
  | 'explosion'
  | 'dash'
  | 'ability'
  | 'ping'
  | 'relay_destroyed';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private lastPlayedAt = new Map<SfxKind, number>();

  private static readonly MIN_INTERVAL_MS: Record<SfxKind, number> = {
    autocannon: 45,
    railgun: 80,
    repair_beam: 90,
    plasma_shotgun: 80,
    hit: 40,
    explosion: 70,
    dash: 100,
    ability: 120,
    ping: 100,
    relay_destroyed: 200,
  };

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, this.ctx.currentTime, 0.015);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore autoplay restriction errors until next user gesture
      });
    }
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // Ignore close errors
      });
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
    this.lastPlayedAt.clear();
  }

  playCombatEvent(event: CombatEvent, distanceAttenuation = 1): void {
    const gain = Math.max(0.15, Math.min(1, distanceAttenuation));
    switch (event.kind) {
      case 'fire': {
        if (event.weaponId === 'railgun') {
          this.play('railgun', gain);
        } else if (event.weaponId === 'repair_beam') {
          this.play('repair_beam', gain * 0.8);
        } else if (event.weaponId === 'plasma_shotgun') {
          this.play('plasma_shotgun', gain);
        } else {
          this.play('autocannon', gain * 0.85);
        }
        break;
      }
      case 'hit':
        this.play('hit', gain * 0.75);
        break;
      case 'explosion':
        this.play('explosion', gain);
        break;
      case 'heal':
        this.play('repair_beam', gain * 0.7);
        break;
      case 'dash':
        this.play('dash', gain * 0.9);
        break;
      case 'ability':
        this.play('ability', gain);
        break;
      case 'ping':
        this.play('ping', 0.95);
        break;
      case 'relay_destroyed':
        this.play('relay_destroyed', 1.0);
        break;
      case 'extraction_complete':
        this.play('ability', 1.0);
        break;
    }
  }

  play(kind: SfxKind, volume = 1.0): void {
    if (this.muted) return;
    const nowMs = performance.now();
    const prev = this.lastPlayedAt.get(kind) ?? 0;
    if (nowMs - prev < AudioEngine.MIN_INTERVAL_MS[kind]) {
      return;
    }
    this.lastPlayedAt.set(kind, nowMs);

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      return;
    }

    const v = Math.max(0.05, Math.min(1.2, volume));
    const t = ctx.currentTime;

    switch (kind) {
      case 'autocannon':
        this.synthAutocannon(ctx, t, v);
        break;
      case 'railgun':
        this.synthRailgun(ctx, t, v);
        break;
      case 'repair_beam':
        this.synthRepairBeam(ctx, t, v);
        break;
      case 'plasma_shotgun':
        this.synthPlasmaShotgun(ctx, t, v);
        break;
      case 'hit':
        this.synthHit(ctx, t, v);
        break;
      case 'explosion':
        this.synthExplosion(ctx, t, v);
        break;
      case 'dash':
        this.synthDash(ctx, t, v);
        break;
      case 'ability':
        this.synthAbility(ctx, t, v);
        break;
      case 'ping':
        this.synthPing(ctx, t, v);
        break;
      case 'relay_destroyed':
        this.synthRelayDestroyed(ctx, t, v);
        break;
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    compressor.knee.setValueAtTime(18, ctx.currentTime);
    compressor.ratio.setValueAtTime(6, ctx.currentTime);
    compressor.attack.setValueAtTime(0.004, ctx.currentTime);
    compressor.release.setValueAtTime(0.15, ctx.currentTime);

    const master = ctx.createGain();
    master.gain.setValueAtTime(this.muted ? 0 : 0.45, ctx.currentTime);
    master.connect(compressor);
    compressor.connect(ctx.destination);

    // Pre-generate 1.5s white noise buffer
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.ctx = ctx;
    this.masterGain = master;
    this.noiseBuffer = buffer;
    return ctx;
  }

  private createNoiseSource(ctx: AudioContext): AudioBufferSourceNode {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    return src;
  }

  private synthAutocannon(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Punchy square wave mechanical thump
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.065);
    oscGain.gain.setValueAtTime(0.28 * v, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(t);
    osc.stop(t + 0.08);

    // Filtered noise transient
    const noise = this.createNoiseSource(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, t);
    filter.Q.setValueAtTime(1.2, t);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.32 * v, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(out);
    noise.start(t, Math.random() * 0.5, 0.07);
  }

  private synthRailgun(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // High-tech electromagnetic sweep
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1900, t);
    osc.frequency.exponentialRampToValueAtTime(180, t + 0.22);
    oscGain.gain.setValueAtTime(0.26 * v, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(t);
    osc.stop(t + 0.25);

    // Sub harmonic punch
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(420, t);
    sub.frequency.exponentialRampToValueAtTime(75, t + 0.16);
    subGain.gain.setValueAtTime(0.3 * v, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(t);
    sub.stop(t + 0.19);

    // Supersonic crack
    const noise = this.createNoiseSource(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1600, t);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.38 * v, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    noise.connect(hp);
    hp.connect(nGain);
    nGain.connect(out);
    noise.start(t, Math.random() * 0.4, 0.12);
  }

  private synthRepairBeam(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;
    const freqs = [523.25, 659.25, 783.99];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, t + idx * 0.015);
      osc.frequency.exponentialRampToValueAtTime(f * 1.03, t + 0.15);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.11 * v, t + 0.025 + idx * 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  private synthPlasmaShotgun(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Low plasma boom
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.15);
    oscGain.gain.setValueAtTime(0.38 * v, t);
    oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(t);
    osc.stop(t + 0.18);

    // Scatter burst noise
    const noise = this.createNoiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(1400, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.14);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.35 * v, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(out);
    noise.start(t, Math.random() * 0.4, 0.16);
  }

  private synthHit(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1350, t);
    osc.frequency.exponentialRampToValueAtTime(480, t + 0.04);
    g.gain.setValueAtTime(0.18 * v, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + 0.05);
  }

  private synthExplosion(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Filtered noise rumble
    const noise = this.createNoiseSource(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620, t);
    lp.frequency.exponentialRampToValueAtTime(65, t + 0.46);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.48 * v, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(t, Math.random() * 0.3, 0.52);

    // Sub-bass impact drop
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, t);
    sub.frequency.exponentialRampToValueAtTime(26, t + 0.38);
    subGain.gain.setValueAtTime(0.42 * v, t);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(t);
    sub.stop(t + 0.44);
  }

  private synthDash(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    const noise = this.createNoiseSource(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(280, t);
    bp.frequency.exponentialRampToValueAtTime(1500, t + 0.08);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.2);
    bp.Q.setValueAtTime(1.8, t);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.32 * v, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);

    noise.connect(bp);
    bp.connect(g);
    g.connect(out);
    noise.start(t, Math.random() * 0.4, 0.24);
  }

  private synthAbility(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Dual rising power surge
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(220, t);
    osc1.frequency.exponentialRampToValueAtTime(880, t + 0.28);
    osc2.frequency.setValueAtTime(330, t);
    osc2.frequency.exponentialRampToValueAtTime(1320, t + 0.28);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);

    g.gain.setValueAtTime(0.01, t);
    g.gain.linearRampToValueAtTime(0.22 * v, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(g);
    g.connect(out);

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + 0.36);
    osc2.stop(t + 0.36);
  }

  private synthPing(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Tactical sonar two-tone chime
    const notes = [
      { freq: 1046.5, delay: 0, dur: 0.16, amp: 0.22 },
      { freq: 1567.98, delay: 0.065, dur: 0.24, amp: 0.18 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t + n.delay);
      g.gain.setValueAtTime(0.001, t + n.delay);
      g.gain.linearRampToValueAtTime(n.amp * v, t + n.delay + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + n.delay + n.dur);
      osc.connect(g);
      g.connect(out);
      osc.start(t + n.delay);
      osc.stop(t + n.delay + n.dur + 0.02);
    }
  }

  private synthRelayDestroyed(ctx: AudioContext, t: number, v: number): void {
    const out = this.masterGain!;

    // Deep industrial alarm pulses
    const alarmTimes = [0, 0.16];
    for (const offset of alarmTimes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(offset === 0 ? 440 : 311, t + offset);
      osc.frequency.exponentialRampToValueAtTime(offset === 0 ? 330 : 220, t + offset + 0.14);
      g.gain.setValueAtTime(0.24 * v, t + offset);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.15);
      osc.connect(g);
      g.connect(out);
      osc.start(t + offset);
      osc.stop(t + offset + 0.16);
    }

    // Massive detonation boom
    const noise = this.createNoiseSource(ctx);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(750, t + 0.05);
    lp.frequency.exponentialRampToValueAtTime(55, t + 0.72);
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.55 * v, t + 0.05);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.75);
    noise.connect(lp);
    lp.connect(nGain);
    nGain.connect(out);
    noise.start(t + 0.05, 0, 0.78);

    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(95, t + 0.05);
    sub.frequency.exponentialRampToValueAtTime(22, t + 0.65);
    subGain.gain.setValueAtTime(0.48 * v, t + 0.05);
    subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(t + 0.05);
    sub.stop(t + 0.72);
  }
}
