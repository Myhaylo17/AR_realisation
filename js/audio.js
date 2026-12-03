/* Процедурний звук атмосфери Карпат (без зовнішніх аудіофайлів):
   вітер у смереках, нічні цвіркуни та делікатні сигнали подій.
   Перший жест користувача розблоковує AudioContext для iOS Safari / Android Chrome;
   коли звук вимкнено або вкладка неактивна — контекст призупиняється (0% CPU). */
window.Snd = (() => {
  "use strict";
  let ctx = null, master, windG, cricG, on = false, nightV = 0, snowV = 0;

  function ensureGraph() {
    if (ctx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
    } catch (_) {
      return false;
    }

    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // Коричневий шум для м'якого вітру
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.4;
    }

    const wind = ctx.createBufferSource();
    wind.buffer = buf;
    wind.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 410;
    filter.Q.value = 0.72;

    windG = ctx.createGain();
    windG.gain.value = 0.48;

    const lfo = ctx.createOscillator();
    const lfoG = ctx.createGain();
    lfo.frequency.value = 0.12;
    lfoG.gain.value = 0.26;
    lfo.connect(lfoG);
    lfoG.connect(windG.gain);
    lfo.start();

    wind.connect(filter);
    filter.connect(windG);
    windG.connect(master);
    wind.start();

    // Нічні цвіркуни
    const cric = ctx.createOscillator();
    cric.type = "sine";
    cric.frequency.value = 4280;
    cricG = ctx.createGain();
    cricG.gain.value = 0;

    const am = ctx.createOscillator();
    const amG = ctx.createGain();
    am.type = "square";
    am.frequency.value = 13;
    amG.gain.value = 0.5;

    const pulse = ctx.createGain();
    pulse.gain.value = 0.5;
    am.connect(amG);
    amG.connect(pulse.gain);
    cric.connect(pulse);
    pulse.connect(cricG);
    cricG.connect(master);
    cric.start();
    am.start();

    return true;
  }

  function tone(freq, t0, dur, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.04);
  }

  return {
    get on() { return on; },
    /* Викликається в обробнику першого тапу по CTA (iOS Safari unlock) */
    unlock() {
      if (!ensureGraph()) return;
      if (ctx.state === "suspended") {
        ctx.resume().then(() => {
          if (!on && ctx) ctx.suspend().catch(() => {});
        }).catch(() => {});
      } else if (!on) {
        ctx.suspend().catch(() => {});
      }
    },
    toggle(force) {
      if (!ensureGraph()) return false;
      on = typeof force === "boolean" ? force : !on;
      if (on) {
        if (ctx.state === "suspended") ctx.resume().catch(() => {});
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(0.48, t + 0.35);
        this.mood(nightV, snowV);
        this.chime(0);
      } else {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(0.0001, t + 0.25);
        setTimeout(() => { if (!on && ctx && ctx.state === "running") ctx.suspend().catch(() => {}); }, 300);
      }
      return on;
    },
    chime(kind = 1) {
      if (!on || !ctx || ctx.state !== "running") return;
      const t = ctx.currentTime + 0.02;
      const notes = kind === 2 ? [523.25, 659.25, 783.99, 1046.5] : kind === 1 ? [659.25, 987.77] : [880];
      notes.forEach((f, i) => tone(f, t + i * 0.11, 0.85, 0.085));
    },
    mood(night, snow) {
      nightV = night;
      snowV = snow;
      if (!ctx || !on) return;
      const t = ctx.currentTime + 0.05;
      cricG.gain.cancelScheduledValues(t);
      windG.gain.cancelScheduledValues(t);
      cricG.gain.linearRampToValueAtTime(night > 0.5 ? 0.032 : 0, t + 1.0);
      windG.gain.linearRampToValueAtTime(snow > 0.5 ? 0.85 : 0.48, t + 1.0);
    },
    setTabHidden(hidden) {
      if (!ctx || !on) return;
      if (hidden && ctx.state === "running") ctx.suspend().catch(() => {});
      else if (!hidden && ctx.state === "suspended") ctx.resume().catch(() => {});
    }
  };
})();
