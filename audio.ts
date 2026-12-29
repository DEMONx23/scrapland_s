export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  public volume = 0.45;
  public muted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.2);
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(this.ctx, 1.5);

      // Gentle master dynamics bus to keep layered impacts & gunshots punchy without clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.14;

      const master = this.ctx.createGain();
      master.gain.value = 0.92;
      comp.connect(master);
      master.connect(this.ctx.destination);

      this.compressor = comp;
      this.masterGain = master;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds = 1.0): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  // Paul Kellet's warm pink-noise approximation for organic foley, booms, footsteps & rain
  private createPinkNoiseBuffer(ctx: AudioContext, seconds = 1.5): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private getGain(scale = 1): GainNode | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return null;
    const gain = this.ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1, this.volume * scale));
    gain.connect(this.compressor ?? this.masterGain ?? this.ctx.destination);
    return gain;
  }

  private spawnNoise(
    out: AudioNode,
    buffer: AudioBuffer | null,
    now: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number | null,
    gainPeak: number,
    q = 1.0,
    attack = 0.004,
    offset = -1
  ): void {
    if (!this.ctx || !buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(20, freqStart), now);
    if (freqEnd !== null && freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    const maxOffset = Math.max(0, buffer.duration - duration - 0.02);
    const startOffset = offset >= 0 ? Math.min(maxOffset, offset) : Math.random() * maxOffset;
    src.start(now, startOffset, duration + 0.02);
  }

  private spawnTone(
    out: AudioNode,
    now: number,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number | null,
    duration: number,
    gainPeak: number,
    attack = 0.003
  ): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    if (freqEnd !== null && freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playHit(kind: 'dirt' | 'stone' | 'wood' | 'metal' | 'crystal'): void {
    const out = this.getGain(0.36);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.91 + Math.random() * 0.18;

    if (kind === 'dirt') {
      // Soft earthy shovel thud + soil scatter
      this.spawnTone(out, now, 'sine', 128 * j, 46, 0.11, 0.65);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.11, 'lowpass', 720 * j, 190, 0.72, 0.8);
      this.spawnNoise(out, this.noiseBuffer, now, 0.075, 'bandpass', 1450 * j, 620, 0.24, 1.3);
    } else if (kind === 'stone') {
      // Crisp pickaxe strike + chipped rock gravel
      this.spawnTone(out, now, 'triangle', 420 * j, 145, 0.065, 0.34);
      this.spawnTone(out, now, 'sine', 1650 * j, 980 * j, 0.045, 0.18);
      this.spawnNoise(out, this.noiseBuffer, now, 0.09, 'bandpass', 2600 * j, 900, 0.56, 1.8);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.12, 'lowpass', 950, 260, 0.32, 0.7);
    } else if (kind === 'wood') {
      // Warm resonant timber chop + dry fiber snap
      this.spawnTone(out, now, 'triangle', 205 * j, 78, 0.1, 0.62);
      this.spawnTone(out, now, 'sine', 370 * j, 220 * j, 0.055, 0.24);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.085, 'bandpass', 980 * j, 420, 0.55, 1.5);
      this.spawnNoise(out, this.noiseBuffer, now, 0.045, 'highpass', 1900, null, 0.18, 0.8);
    } else if (kind === 'metal') {
      // Authentic metallic clang with ringing inharmonic partials
      this.spawnTone(out, now, 'triangle', 680 * j, 610 * j, 0.19, 0.26);
      this.spawnTone(out, now, 'sine', 1420 * j, 1360 * j, 0.22, 0.2);
      this.spawnTone(out, now, 'sine', 2390 * j, 2210 * j, 0.14, 0.12);
      this.spawnNoise(out, this.noiseBuffer, now, 0.06, 'highpass', 2800, null, 0.34, 1.1);
    } else {
      // Shimmering crystalline chime strike
      this.spawnTone(out, now, 'sine', 1180 * j, 1460 * j, 0.22, 0.25);
      this.spawnTone(out, now, 'triangle', 2140 * j, 2620 * j, 0.18, 0.14);
      this.spawnNoise(out, this.noiseBuffer, now, 0.05, 'highpass', 4200, null, 0.2, 0.9);
    }
  }

  public playSwing(): void {
    const out = this.getGain(0.24);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.93 + Math.random() * 0.14;
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.17, 'bandpass', 1050 * j, 280, 0.72, 1.15, 0.025);
    this.spawnNoise(out, this.noiseBuffer, now, 0.11, 'bandpass', 2200 * j, 750, 0.18, 1.6, 0.015);
  }

  public playBow(): void {
    const out = this.getGain(0.32);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.95 + Math.random() * 0.1;
    // Bowstring twang + wood riser knock + arrow fletching zip
    this.spawnTone(out, now, 'triangle', 240 * j, 88, 0.16, 0.56);
    this.spawnTone(out, now, 'sine', 120 * j, 58, 0.08, 0.42);
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.11, 'bandpass', 1800 * j, 620, 0.42, 1.4);
  }

  public playGun(weaponId?: string): void {
    const id = (weaponId || '').toLowerCase();
    const isSniper = id.includes('sniper');
    const isShotgun = id.includes('shotgun');
    const isSmg = id.includes('smg') || id.includes('mp');
    const isRifle = id.includes('rifle') || id.includes('ak') || id.includes('assault');
    const isRevolver = id.includes('revolver') || id.includes('heavy');

    const scale = isSniper ? 0.56 : isShotgun ? 0.52 : isRevolver ? 0.48 : isRifle ? 0.42 : isSmg ? 0.34 : 0.38;
    const out = this.getGain(scale);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.94 + Math.random() * 0.12;

    if (isSniper) {
      // Heavy supersonic crack + chest-thumping cannon body + rolling canyon echo tail
      this.spawnNoise(out, this.noiseBuffer, now, 0.11, 'highpass', 1400, 420, 0.95, 0.7, 0.002);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.34, 'lowpass', 3200 * j, 220, 0.92, 0.7, 0.002);
      this.spawnNoise(out, this.pinkNoiseBuffer, now + 0.09, 0.46, 'bandpass', 480, 140, 0.38, 0.65, 0.04);
      this.spawnTone(out, now, 'sine', 165 * j, 34, 0.22, 0.82);
      this.spawnTone(out, now + 0.02, 'triangle', 92 * j, 28, 0.18, 0.44);
    } else if (isShotgun) {
      // Wide booming scatter blast + low punch + crisp mechanical rack hint
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.28, 'lowpass', 2800 * j, 190, 1.0, 0.6, 0.002);
      this.spawnNoise(out, this.noiseBuffer, now, 0.16, 'bandpass', 1600 * j, 380, 0.72, 0.75, 0.002);
      this.spawnTone(out, now, 'sine', 135 * j, 36, 0.18, 0.78);
      this.spawnTone(out, now, 'triangle', 220 * j, 62, 0.09, 0.38);
      this.spawnNoise(out, this.noiseBuffer, now + 0.17, 0.06, 'bandpass', 2200, 1100, 0.16, 2.2);
    } else if (isSmg) {
      // Tight snappy rapid-fire bark + bolt clack
      this.spawnNoise(out, this.noiseBuffer, now, 0.085, 'bandpass', 1950 * j, 480, 0.76, 0.9, 0.002);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.11, 'lowpass', 2400 * j, 340, 0.54, 0.8, 0.002);
      this.spawnTone(out, now, 'triangle', 210 * j, 68, 0.065, 0.52);
      this.spawnTone(out, now + 0.015, 'sine', 1300 * j, 780, 0.022, 0.1);
    } else if (isRifle) {
      // Punchy rifle crack + metallic receiver ping + short outdoor tail
      this.spawnNoise(out, this.noiseBuffer, now, 0.12, 'bandpass', 1800 * j, 360, 0.86, 0.8, 0.002);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.22, 'lowpass', 2600 * j, 240, 0.72, 0.7, 0.002);
      this.spawnTone(out, now, 'sine', 175 * j, 46, 0.12, 0.64);
      this.spawnTone(out, now, 'triangle', 840 * j, 410, 0.032, 0.14);
    } else if (isRevolver) {
      // Deep hefty revolver boom + crisp metallic snap
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.24, 'lowpass', 2900 * j, 210, 0.88, 0.65, 0.002);
      this.spawnNoise(out, this.noiseBuffer, now, 0.09, 'highpass', 1600, 520, 0.68, 0.8, 0.002);
      this.spawnTone(out, now, 'sine', 190 * j, 42, 0.16, 0.74);
    } else {
      // Balanced crisp pistol shot + slide click + subtle tail
      this.spawnNoise(out, this.noiseBuffer, now, 0.11, 'bandpass', 2100 * j, 460, 0.78, 0.85, 0.002);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.16, 'lowpass', 2300 * j, 280, 0.56, 0.75, 0.002);
      this.spawnTone(out, now, 'sine', 195 * j, 52, 0.095, 0.58);
      this.spawnTone(out, now + 0.025, 'triangle', 1120 * j, 620, 0.02, 0.09);
    }
  }

  // ---- PRESERVED NEW FLAMETHROWER SOUND (unchanged as requested) ----
  private flameLoopGain: GainNode | null = null;
  private flameFilter: BiquadFilterNode | null = null;
  private flameRumbleOsc: OscillatorNode | null = null;
  private flameActive = false;

  public setFlameActive(active: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (this.muted || this.volume <= 0.01) {
      if (this.flameLoopGain) {
        this.flameLoopGain.gain.cancelScheduledValues(now);
        this.flameLoopGain.gain.setTargetAtTime(0.0001, now, 0.04);
      }
      this.flameActive = false;
      return;
    }

    if (!this.flameLoopGain && this.noiseBuffer) {
      // Continuous pressurized gas roar: filtered noise + resonant bandpass + low burner rumble
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 460;
      bp.Q.value = 0.85;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1350;

      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;

      src.connect(bp);
      bp.connect(lp);
      lp.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(now);

      // Subtle burner jet low-end rumble oscillator
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 54;
      const oscLp = this.ctx.createBiquadFilter();
      oscLp.type = 'lowpass';
      oscLp.frequency.value = 120;
      const oscG = this.ctx.createGain();
      oscG.gain.value = 0.14;
      osc.connect(oscLp);
      oscLp.connect(oscG);
      oscG.connect(gain);
      osc.start(now);

      this.flameLoopGain = gain;
      this.flameFilter = bp;
      this.flameRumbleOsc = osc;
    }

    if (!this.flameLoopGain || !this.flameFilter) return;

    if (active) {
      const targetVol = Math.max(0.001, this.volume * 0.48);
      this.flameLoopGain.gain.cancelScheduledValues(now);
      this.flameLoopGain.gain.setTargetAtTime(targetVol, now, 0.045);
      // Organic fluttering gas hiss modulation while spraying
      const wobble = 410 + Math.sin(now * 24) * 95 + (Math.random() - 0.5) * 70;
      this.flameFilter.frequency.setTargetAtTime(wobble, now, 0.05);
      if (this.flameRumbleOsc) {
        this.flameRumbleOsc.frequency.setTargetAtTime(50 + Math.sin(now * 17) * 7, now, 0.06);
      }
      if (!this.flameActive) {
        // Initial ignition "WHOOSH" puff when trigger is first squeezed
        const ign = this.getGain(0.3);
        if (ign && this.noiseBuffer) {
          const n = this.ctx.createBufferSource();
          n.buffer = this.noiseBuffer;
          const f = this.ctx.createBiquadFilter();
          f.type = 'bandpass';
          f.frequency.setValueAtTime(1400, now);
          f.frequency.exponentialRampToValueAtTime(320, now + 0.18);
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(0.85, now);
          g.gain.exponentialRampToValueAtTime(0.01, now + 0.19);
          n.connect(f);
          f.connect(g);
          g.connect(ign);
          n.start(now);
          n.stop(now + 0.2);
        }
      }
      this.flameActive = true;
    } else if (this.flameActive) {
      this.flameLoopGain.gain.cancelScheduledValues(now);
      this.flameLoopGain.gain.setTargetAtTime(0.0001, now, 0.11);
      this.flameActive = false;
    }
  }
  // ---- END PRESERVED FLAMETHROWER SOUND ----

  public playRocketLaunch(): void {
    const out = this.getGain(0.5);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Deep ignition thump + pressurized rocket motor whoosh + high propellant hiss
    this.spawnTone(out, now, 'sine', 135, 36, 0.24, 0.78);
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.56, 'bandpass', 280, 920, 0.92, 0.75, 0.015);
    this.spawnNoise(out, this.noiseBuffer, now + 0.03, 0.42, 'highpass', 1800, 620, 0.34, 0.8, 0.02);
  }

  public playGrenadeLaunch(): void {
    const out = this.getGain(0.46);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Hollow pneumatic steel "THOOMP" + chamber latch click
    this.spawnTone(out, now, 'sine', 195, 58, 0.18, 0.88);
    this.spawnTone(out, now, 'triangle', 120, 44, 0.14, 0.46);
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.14, 'bandpass', 540, 210, 0.62, 1.35, 0.006);
    this.spawnNoise(out, this.noiseBuffer, now, 0.04, 'highpass', 2100, null, 0.26, 1.5, 0.002);
  }

  public playExplosion(): void {
    const out = this.getGain(0.62);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Multi-layer cinematic blast: sub drop + pressure wave + debris crackle + rolling tail
    this.spawnTone(out, now, 'sine', 105, 24, 0.55, 0.92, 0.004);
    this.spawnTone(out, now, 'triangle', 68, 22, 0.42, 0.5, 0.004);
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.78, 'lowpass', 1450, 75, 1.0, 0.65, 0.003);
    this.spawnNoise(out, this.noiseBuffer, now, 0.18, 'bandpass', 1900, 320, 0.66, 0.7, 0.002);
    // Debris rattle bursts
    for (let i = 0; i < 3; i++) {
      const t = now + 0.08 + i * 0.09 + Math.random() * 0.04;
      this.spawnNoise(out, this.noiseBuffer, t, 0.08, 'bandpass', 850 + Math.random() * 900, 280, 0.22, 1.6, 0.005);
    }
  }

  public playPickup(): void {
    const out = this.getGain(0.24);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Warm soft wooden/marimba double-pop chime
    this.spawnTone(out, now, 'sine', 520, 740, 0.08, 0.42, 0.004);
    this.spawnTone(out, now + 0.045, 'triangle', 780, 1040, 0.11, 0.26, 0.004);
  }

  public playPlace(isUpgrade = false): void {
    const out = this.getGain(0.32);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.94 + Math.random() * 0.12;
    if (isUpgrade) {
      // Solid heavy lock-in + satisfying steel ratchet harmonic
      this.spawnTone(out, now, 'triangle', 190 * j, 82, 0.11, 0.52);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.08, 'bandpass', 920 * j, 340, 0.42, 1.2);
      this.spawnTone(out, now + 0.04, 'sine', 420, 640, 0.14, 0.28, 0.006);
      this.spawnTone(out, now + 0.08, 'triangle', 640, 880, 0.13, 0.18, 0.006);
    } else {
      // Tactile construction thump + snug seat click
      this.spawnTone(out, now, 'sine', 165 * j, 62, 0.095, 0.56);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.075, 'bandpass', 640 * j, 240, 0.48, 1.1);
      this.spawnNoise(out, this.noiseBuffer, now, 0.03, 'bandpass', 1850 * j, 950, 0.2, 1.9);
    }
  }

  public playHurt(): void {
    const out = this.getGain(0.38);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Visceral muffled impact thud + breathy exhale (no harsh raw sawtooth buzz)
    this.spawnTone(out, now, 'sine', 148, 46, 0.19, 0.72);
    this.spawnTone(out, now, 'triangle', 98, 38, 0.15, 0.34);
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.16, 'lowpass', 680, 180, 0.52, 0.9);
  }

  public playHeal(): void {
    const out = this.getGain(0.24);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Lush warm major-9th gentle swell
    const chord = [392, 493.88, 587.33, 739.99];
    chord.forEach((freq, i) => {
      const t = now + i * 0.045;
      this.spawnTone(out, t, 'sine', freq, freq * 1.005, 0.36, 0.22, 0.04);
      this.spawnTone(out, t, 'triangle', freq * 0.5, null, 0.3, 0.08, 0.05);
    });
  }

  public playCraft(): void {
    const out = this.getGain(0.28);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Workbench tap + metallic fastener + crisp finish interval
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.055, 'bandpass', 1200, 520, 0.42, 1.5);
    this.spawnTone(out, now, 'triangle', 320, 180, 0.07, 0.34);
    this.spawnTone(out, now + 0.07, 'sine', 440, 587.33, 0.14, 0.28, 0.008);
    this.spawnTone(out, now + 0.12, 'triangle', 659.25, 880, 0.16, 0.2, 0.008);
  }

  public playStep(material: 'dirt' | 'stone' | 'wood' | 'snow' = 'dirt'): void {
    const scale = material === 'wood' ? 0.15 : material === 'stone' ? 0.13 : 0.12;
    const out = this.getGain(scale);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;
    const j = 0.88 + Math.random() * 0.24;

    if (material === 'wood') {
      // Warm hollow plank knock
      this.spawnTone(out, now, 'triangle', 148 * j, 68, 0.065, 0.44);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.055, 'bandpass', 520 * j, 260, 0.48, 1.5);
    } else if (material === 'stone') {
      // Crisp boot tap on stone/concrete
      this.spawnTone(out, now, 'sine', 190 * j, 82, 0.04, 0.28);
      this.spawnNoise(out, this.noiseBuffer, now, 0.045, 'bandpass', 1550 * j, 620, 0.45, 1.7);
    } else if (material === 'snow') {
      // Soft powdery airy crunch
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.085, 'bandpass', 2200 * j, 1100, 0.56, 0.9, 0.014);
      this.spawnTone(out, now, 'sine', 96 * j, 48, 0.055, 0.2);
    } else {
      // Natural earthy crunch step
      this.spawnTone(out, now, 'sine', 88 * j, 44, 0.055, 0.36);
      this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.07, 'lowpass', 760 * j, 240, 0.48, 0.85, 0.008);
    }
  }

  public playSplash(intensity = 0.7): void {
    const clamped = Math.max(0.25, Math.min(1.25, intensity));
    const out = this.getGain(0.36 * clamped);
    if (!out || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Rich frothy plunge + airy spray + rising water droplet bubbles
    this.spawnNoise(out, this.pinkNoiseBuffer, now, 0.34, 'bandpass', 920, 240, 0.78, 0.95, 0.012);
    this.spawnNoise(out, this.noiseBuffer, now, 0.22, 'highpass', 1600, 520, 0.34, 0.8, 0.008);
    const bubbles = clamped > 0.75 ? 3 : 2;
    for (let i = 0; i < bubbles; i++) {
      const t = now + i * 0.045 + Math.random() * 0.025;
      const base = 190 + Math.random() * 140;
      this.spawnTone(out, t, 'sine', base, base * 2.1, 0.085, 0.24, 0.008);
    }
  }
}
