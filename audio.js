export function createAudio() {
  let ctx = null;
  let master = null;
  let oscFundamental = null;
  let oscSaw = null;
  let oscSquare = null;
  let filter = null;
  let engineGain = null;
  let squealGain = null;
  let squealFilter = null;
  let noiseNode = null;
  let enabled = true;
  let started = false;

  function ensure() {
    if (started) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    ctx = new AudioCtx();

    master = ctx.createGain();
    master.gain.value = enabled ? 0.65 : 0;
    master.connect(ctx.destination);

    // Engine: 3 harmonic layers
    oscFundamental = ctx.createOscillator();
    oscFundamental.type = "triangle";

    oscSaw = ctx.createOscillator();
    oscSaw.type = "sawtooth";

    oscSquare = ctx.createOscillator();
    oscSquare.type = "square";

    filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 2.2;

    engineGain = ctx.createGain();
    engineGain.gain.value = 0;

    const gainFund = ctx.createGain();
    gainFund.gain.value = 0.55;
    const gainSaw = ctx.createGain();
    gainSaw.gain.value = 0.35;
    const gainSquare = ctx.createGain();
    gainSquare.gain.value = 0.18;

    oscFundamental.connect(gainFund).connect(filter);
    oscSaw.connect(gainSaw).connect(filter);
    oscSquare.connect(gainSquare).connect(filter);
    filter.connect(engineGain).connect(master);

    // Tire squeal / smoke noise
    const count = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < count; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseNode = ctx.createBufferSource();
    noiseNode.buffer = buffer;
    noiseNode.loop = true;

    squealFilter = ctx.createBiquadFilter();
    squealFilter.type = "bandpass";
    squealFilter.frequency.value = 1750;
    squealFilter.Q.value = 1.4;

    squealGain = ctx.createGain();
    squealGain.gain.value = 0;

    noiseNode.connect(squealFilter).connect(squealGain).connect(master);

    oscFundamental.start();
    oscSaw.start();
    oscSquare.start();
    noiseNode.start();
    started = true;
  }

  function resumeIfNeeded() {
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
  }

  return {
    unlock() {
      ensure();
      resumeIfNeeded();
    },

    update(rpm, throttle, slip, redline = 8500) {
      if (!enabled || !started || !ctx) return;
      resumeIfNeeded();
      const now = ctx.currentTime;

      const clampedRpm = Math.max(800, Math.min(rpm, redline + 400));
      const baseFreq = 52 + (clampedRpm / 9000) * 195;

      const atLimiter = clampedRpm >= redline * 0.985 && throttle > 0.6;
      const limiterStutter = atLimiter ? (Math.sin(now * 55) > 0 ? 0.35 : 1.0) : 1.0;

      oscFundamental.frequency.setTargetAtTime(baseFreq, now, 0.03);
      oscSaw.frequency.setTargetAtTime(baseFreq * 2.01, now, 0.03);
      oscSquare.frequency.setTargetAtTime(baseFreq * 1.5, now, 0.03);

      const cutoff = 520 + throttle * 3200 + (clampedRpm / redline) * 2000;
      filter.frequency.setTargetAtTime(cutoff, now, 0.04);

      const engineVol = (0.14 + throttle * 0.34 + (clampedRpm / redline) * 0.22) * limiterStutter;
      engineGain.gain.setTargetAtTime(engineVol, now, 0.04);

      if (squealGain) {
        const slipAmount = Math.max(0, slip - 0.14);
        const squealVol = Math.min(0.32, slipAmount * 0.65);
        squealGain.gain.setTargetAtTime(squealVol, now, 0.05);
        if (squealFilter) {
          squealFilter.frequency.setTargetAtTime(1450 + slipAmount * 1600, now, 0.05);
        }
      }
    },

    playCrash(intensity = 1) {
      if (!enabled || !started || !ctx) return;
      resumeIfNeeded();
      try {
        const now = ctx.currentTime;
        const clampedInt = Math.max(0.25, Math.min(1.8, intensity));

        const thump = ctx.createOscillator();
        const thumpGain = ctx.createGain();
        thump.type = "sine";
        thump.frequency.setValueAtTime(140, now);
        thump.frequency.exponentialRampToValueAtTime(38, now + 0.22);

        thumpGain.gain.setValueAtTime(0.65 * clampedInt, now);
        thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

        thump.connect(thumpGain).connect(master);
        thump.start(now);
        thump.stop(now + 0.26);

        const count = Math.floor(ctx.sampleRate * 0.18);
        const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < count; i += 1) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (count * 0.25));
        }
        const crunch = ctx.createBufferSource();
        crunch.buffer = buffer;

        const crunchFilter = ctx.createBiquadFilter();
        crunchFilter.type = "bandpass";
        crunchFilter.frequency.setValueAtTime(900, now);
        crunchFilter.Q.value = 1.2;

        const crunchGain = ctx.createGain();
        crunchGain.gain.setValueAtTime(0.55 * clampedInt, now);
        crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

        crunch.connect(crunchFilter).connect(crunchGain).connect(master);
        crunch.start(now);
        crunch.stop(now + 0.22);
      } catch (err) {}
    },

    playCountdown(stage) {
      if (!enabled || !started || !ctx) return;
      resumeIfNeeded();
      try {
        const now = ctx.currentTime;
        const isGo = stage <= 0;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = isGo ? "triangle" : "sine";
        osc.frequency.setValueAtTime(isGo ? 1080 : 540, now);
        if (isGo) {
          osc.frequency.exponentialRampToValueAtTime(1440, now + 0.35);
        }

        const dur = isGo ? 0.42 : 0.2;
        gain.gain.setValueAtTime(0.55, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

        osc.connect(gain).connect(master);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      } catch (err) {}
    },

    playShift() {
      if (!enabled || !started || !ctx) return;
      resumeIfNeeded();
      try {
        const now = ctx.currentTime;
        const count = Math.floor(ctx.sampleRate * 0.12);
        const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < count; i += 1) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (count * 0.35));
        }
        const pop = ctx.createBufferSource();
        pop.buffer = buffer;
        const filterP = ctx.createBiquadFilter();
        filterP.type = "bandpass";
        filterP.frequency.setValueAtTime(750, now);
        const popGain = ctx.createGain();
        popGain.gain.setValueAtTime(0.45, now);
        popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

        pop.connect(filterP).connect(popGain).connect(master);
        pop.start(now);
        pop.stop(now + 0.14);
      } catch (err) {}
    },

    playFinish() {
      if (!enabled || !started || !ctx) return;
      resumeIfNeeded();
      try {
        const now = ctx.currentTime;
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "triangle";
          osc.frequency.setValueAtTime(freq, now + idx * 0.12);
          gain.gain.setValueAtTime(0.45, now + idx * 0.12);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.38);
          osc.connect(gain).connect(master);
          osc.start(now + idx * 0.12);
          osc.stop(now + idx * 0.12 + 0.4);
        });
      } catch (err) {}
    },

    playTireSqueal(slip) {
      // Reuse squeal channel; main update() already drives it continuously.
    },

    silence() {
      if (!started || !ctx) return;
      const now = ctx.currentTime;
      if (engineGain) engineGain.gain.setTargetAtTime(0, now, 0.06);
      if (squealGain) squealGain.gain.setTargetAtTime(0, now, 0.04);
    },

    toggle() {
      enabled = !enabled;
      if (master) master.gain.value = enabled ? 0.65 : 0;
      return enabled;
    },
  };
}
