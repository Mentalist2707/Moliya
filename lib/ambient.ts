/**
 * O'qish uchun fon ovozlari. Hammasi Web Audio bilan shu yerning o'zida yaratiladi:
 * audio fayl yo'q, internet sarflanmaydi, takrorlanish sezilmaydi.
 */
export type SoundId = "rain" | "sea" | "stream" | "wind" | "birds" | "night" | "fire" | "hush" | "piano" | "pad";
export type SoundDef = { id: SoundId; emoji: string; name: string; music?: boolean };
export const SOUNDS: SoundDef[] = [
  { id: "rain", emoji: "🌧️", name: "Yomg'ir" },
  { id: "sea", emoji: "🌊", name: "Dengiz" },
  { id: "stream", emoji: "🏞️", name: "Soy" },
  { id: "wind", emoji: "🍃", name: "Shamol" },
  { id: "birds", emoji: "🐦", name: "Qushlar" },
  { id: "night", emoji: "🌙", name: "Tungi chigirtka" },
  { id: "fire", emoji: "🔥", name: "Gulxan" },
  { id: "hush", emoji: "☁️", name: "Sokin shovqin" },
  { id: "piano", emoji: "🎹", name: "Pianino", music: true },
  { id: "pad", emoji: "🎶", name: "Sokin musiqa", music: true },
];
export const PRESETS: { name: string; emoji: string; mix: Partial<Record<SoundId, number>> }[] = [
  { name: "Yomg'irli oqshom", emoji: "🌧️", mix: { rain: 0.6, fire: 0.45, piano: 0.45 } },
  { name: "O'rmon tongi", emoji: "🌲", mix: { birds: 0.5, stream: 0.5, wind: 0.3 } },
  { name: "Dengiz bo'yi", emoji: "🏖️", mix: { sea: 0.7, pad: 0.35 } },
  { name: "Tungi gulxan", emoji: "🏕️", mix: { fire: 0.6, night: 0.35 } },
];

type Ctx = BaseAudioContext;
type Voice = { tick?: (until: number) => void };
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

const buffers = new WeakMap<Ctx, Record<string, AudioBuffer>>();
/** 12 soniyalik uzluksiz shovqin: oq, pushti yoki jigarrang; boshi-oxiri silliq ulangan */
function noise(ctx: Ctx, kind: "white" | "pink" | "brown") {
  const all = buffers.get(ctx) ?? {};
  buffers.set(ctx, all);
  if (all[kind]) return all[kind];
  const sr = ctx.sampleRate;
  const n = sr * 12;
  const fade = sr;
  const buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const x = new Float32Array(n + fade);
    let b0 = 0, b1 = 0, b2 = 0, br = 0;
    for (let i = 0; i < x.length; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === "white") x[i] = w * 0.5;
      else if (kind === "pink") {
        b0 = 0.99765 * b0 + w * 0.099046;
        b1 = 0.963 * b1 + w * 0.2965164;
        b2 = 0.57 * b2 + w * 1.0526913;
        x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
      } else {
        br = (br + 0.02 * w) / 1.02;
        x[i] = br * 3.2;
      }
    }
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = i < fade ? x[i] * Math.sqrt(i / fade) + x[n + i] * Math.sqrt(1 - i / fade) : x[i];
  }
  return (all[kind] = buf);
}
function loop(ctx: Ctx, kind: "white" | "pink" | "brown", out: AudioNode, chain: [BiquadFilterType, number, number?][], gain: number) {
  const s = ctx.createBufferSource();
  s.buffer = noise(ctx, kind);
  s.loop = true;
  let node: AudioNode = s;
  const filters = chain.map(([type, f, q]) => {
    const b = ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    if (q) b.Q.value = q;
    node.connect(b);
    node = b;
    return b;
  });
  const g = ctx.createGain();
  g.gain.value = gain;
  node.connect(g);
  g.connect(out);
  s.start(0, rnd(0, 10));
  return { g, filters };
}
/** Sekin, notekis o'zgarish (to'lqin, shamol) */
function drift(p: AudioParam, base: number, amp: number, min: number, max: number, t0: number) {
  let t = t0;
  p.setValueAtTime(base, t0);
  return (until: number) => {
    while (t < until) {
      t += rnd(min, max);
      p.linearRampToValueAtTime(base + rnd(-amp, amp), t);
    }
  };
}
function tone(ctx: Ctx, out: AudioNode, type: OscillatorType, t: number, dur: number, f0: number, f1: number, vol: number, attack = 0.01, pan = 0) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  let last: AudioNode = g;
  if (pan && ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    g.connect(p);
    last = p;
  }
  last.connect(out);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}
function burst(ctx: Ctx, out: AudioNode, t: number, dur: number, type: BiquadFilterType, f: number, q: number, vol: number, pan: number) {
  const s = ctx.createBufferSource();
  s.buffer = noise(ctx, "white");
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  s.connect(b);
  b.connect(g);
  if (p) {
    p.pan.value = pan;
    g.connect(p);
    p.connect(out);
  } else g.connect(out);
  s.start(t, rnd(0, 11), dur + 0.02);
}
/** Yumshoq aks-sado (musiqa va qushlar uchun) */
function space(ctx: Ctx, out: AudioNode, sec: number, wet: number) {
  const n = Math.round(ctx.sampleRate * sec);
  const ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += (Math.random() * 2 - 1 - lp) * 0.35;
      d[i] = lp * Math.pow(1 - i / n, 2.6);
    }
  }
  const input = ctx.createGain();
  const cv = ctx.createConvolver();
  cv.buffer = ir;
  const w = ctx.createGain();
  w.gain.value = wet;
  input.connect(out);
  input.connect(cv);
  cv.connect(w);
  w.connect(out);
  return input;
}
const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** Tasodifiy hodisalar: har safar keyingi vaqtni qaytaradi */
function events(t0: number, fn: (t: number) => number) {
  let t = t0;
  return (until: number) => {
    while (t < until) t = fn(t);
  };
}

export const VOICES: Record<SoundId, (ctx: Ctx, out: AudioNode, t0: number) => Voice> = {
  rain(ctx, out, t0) {
    const a = loop(ctx, "pink", out, [["highpass", 500], ["lowpass", 7500]], 0.5);
    loop(ctx, "brown", out, [["lowpass", 320]], 0.22);
    const d = drift(a.g.gain, 0.5, 0.1, 3, 7, t0);
    const drops = events(t0, (t) => {
      tone(ctx, out, "sine", t, rnd(0.03, 0.07), rnd(1400, 3200), rnd(700, 1200), rnd(0.01, 0.05), 0.003, rnd(-0.8, 0.8));
      return t + rnd(0.04, 0.3);
    });
    return { tick: (u) => (d(u), drops(u)) };
  },
  sea(ctx, out, t0) {
    loop(ctx, "brown", out, [["lowpass", 260]], 0.3);
    const w = loop(ctx, "pink", out, [["lowpass", 700]], 0.12);
    const foam = loop(ctx, "white", out, [["highpass", 2200], ["lowpass", 7000]], 0.0001);
    const tick = events(t0 + 0.2, (t) => {
      const up = rnd(2.2, 3.6);
      const down = rnd(4, 6.5);
      const pk = rnd(0.55, 0.95);
      w.g.gain.setTargetAtTime(pk, t, up / 3);
      w.g.gain.setTargetAtTime(0.1, t + up, down / 3);
      w.filters[0].frequency.setTargetAtTime(rnd(1300, 2100), t, up / 3);
      w.filters[0].frequency.setTargetAtTime(480, t + up, down / 3);
      foam.g.gain.setTargetAtTime(pk * 0.13, t + up * 0.8, 0.5);
      foam.g.gain.setTargetAtTime(0.0001, t + up + 0.9, down / 4);
      return t + up + down * rnd(0.75, 1);
    });
    return { tick };
  },
  stream(ctx, out, t0) {
    const a = loop(ctx, "pink", out, [["bandpass", 900, 0.5]], 0.6);
    loop(ctx, "white", out, [["bandpass", 3400, 0.7]], 0.09);
    const d = drift(a.filters[0].frequency, 900, 260, 0.4, 1.4, t0);
    const bub = events(t0, (t) => {
      const f = rnd(380, 1150);
      tone(ctx, out, "sine", t, rnd(0.05, 0.13), f, f * rnd(1.25, 1.8), rnd(0.02, 0.075), 0.01, rnd(-0.7, 0.7));
      return t + rnd(0.03, 0.2);
    });
    return { tick: (u) => (d(u), bub(u)) };
  },
  wind(ctx, out, t0) {
    const a = loop(ctx, "pink", out, [["bandpass", 420, 0.8]], 0.8);
    const b = loop(ctx, "pink", out, [["highpass", 1800], ["lowpass", 5200]], 0.09);
    const d1 = drift(a.g.gain, 0.8, 0.5, 2, 5, t0);
    const d2 = drift(a.filters[0].frequency, 430, 190, 2, 5, t0);
    const d3 = drift(b.g.gain, 0.09, 0.07, 1.5, 4, t0);
    return { tick: (u) => (d1(u), d2(u), d3(u)) };
  },
  birds(ctx, out, t0) {
    loop(ctx, "pink", out, [["highpass", 900], ["lowpass", 4000]], 0.035); // barglar
    const sp = space(ctx, out, 1.4, 0.5);
    const kinds = [
      (t: number, p: number, v: number) => {
        const n = Math.round(rnd(3, 7));
        const f = rnd(3000, 4200);
        for (let i = 0; i < n; i++) tone(ctx, sp, "sine", t + i * 0.13, 0.09, f * rnd(0.97, 1.03), f * 1.28, v, 0.015, p);
        return n * 0.13;
      },
      (t: number, p: number, v: number) => {
        const f = rnd(2200, 2900);
        tone(ctx, sp, "sine", t, 0.26, f * 1.25, f * 1.2, v, 0.04, p);
        tone(ctx, sp, "sine", t + 0.32, 0.4, f, f * 0.95, v, 0.05, p);
        return 0.8;
      },
      (t: number, p: number, v: number) => {
        const f = rnd(3600, 5000);
        const n = Math.round(rnd(8, 16));
        for (let i = 0; i < n; i++) tone(ctx, sp, "sine", t + i * 0.06, 0.05, f, f * (i % 2 ? 0.86 : 1.14), v * 0.7, 0.01, p);
        return n * 0.06;
      },
      (t: number, p: number, v: number) => {
        tone(ctx, sp, "sine", t, 0.24, 640, 600, v * 0.9, 0.05, p);
        tone(ctx, sp, "sine", t + 0.36, 0.36, 520, 500, v * 0.9, 0.06, p);
        return 0.8;
      },
    ];
    return { tick: events(t0 + 0.4, (t) => t + kinds[Math.floor(rnd(0, kinds.length))](t, rnd(-0.9, 0.9), rnd(0.05, 0.2)) + rnd(0.4, 2.6)) };
  },
  night(ctx, out, t0) {
    loop(ctx, "brown", out, [["lowpass", 400]], 0.2);
    const mk = (f: number, p: number, v: number, gapA: number, gapB: number) =>
      events(t0 + rnd(0, 1), (t) => {
        const n = Math.round(rnd(3, 5));
        for (let i = 0; i < n; i++) tone(ctx, out, "sine", t + i * 0.042, 0.036, f, f * 0.99, v, 0.012, p);
        return t + n * 0.042 + rnd(gapA, gapB);
      });
    const a = mk(4300, -0.6, 0.075, 0.25, 0.5);
    const b = mk(3900, 0.7, 0.055, 0.35, 0.9);
    const c = mk(4750, 0.1, 0.03, 0.5, 1.6);
    return { tick: (u) => (a(u), b(u), c(u)) };
  },
  fire(ctx, out, t0) {
    const a = loop(ctx, "brown", out, [["lowpass", 480]], 0.55);
    loop(ctx, "pink", out, [["bandpass", 1500, 0.5]], 0.07);
    const d = drift(a.g.gain, 0.55, 0.2, 0.3, 1.1, t0);
    const cr = events(t0, (t) => {
      const big = Math.random() < 0.12;
      burst(ctx, out, t, big ? rnd(0.03, 0.07) : rnd(0.006, 0.022), "bandpass", rnd(900, 4800), rnd(1, 3), big ? rnd(0.7, 1.2) : rnd(0.1, 0.5), rnd(-0.6, 0.6));
      return t + (Math.random() < 0.3 ? rnd(0.01, 0.05) : rnd(0.08, 0.5));
    });
    return { tick: (u) => (d(u), cr(u)) };
  },
  hush(ctx, out) {
    loop(ctx, "brown", out, [["lowpass", 900]], 0.65);
    loop(ctx, "pink", out, [["bandpass", 700, 0.4]], 0.14); // telefon karnayida ham eshitilsin
    return {};
  },
  piano(ctx, out, t0) {
    const sp = space(ctx, out, 3.2, 0.7);
    // Sokin pentatonika: har akkord ustida siyrak notalar
    const chords = [
      [45, 57, 60, 64, 67, 69, 72],
      [41, 53, 57, 60, 64, 67, 72],
      [48, 55, 60, 64, 67, 71, 74],
      [43, 55, 59, 62, 67, 69, 74],
    ];
    let k = 0;
    const note = (t: number, m: number, v: number) => {
      const f = midi(m);
      const dur = m < 50 ? 5 : 3.6;
      tone(ctx, sp, "triangle", t, dur, f, f, v, 0.008, (m - 60) / 40);
      tone(ctx, sp, "sine", t, dur * 0.6, f * 2, f * 2, v * 0.22, 0.006);
      tone(ctx, sp, "sine", t, dur * 0.3, f * 3, f * 3, v * 0.07, 0.005);
    };
    return {
      tick: events(t0 + 0.2, (t) => {
        const c = chords[k++ % chords.length];
        note(t, c[0], 0.16);
        const beats = [0, 1, 2, 3, 4, 5].filter((b) => b === 0 || Math.random() < 0.62);
        for (const b of beats) note(t + b * 1.05 + rnd(0, 0.05), c[1 + Math.floor(rnd(0, 6))] + (Math.random() < 0.25 ? 12 : 0), rnd(0.06, 0.13));
        return t + 6.4;
      }),
    };
  },
  pad(ctx, out, t0) {
    const sp = space(ctx, out, 3.5, 0.6);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    lp.connect(sp);
    const chords = [
      [50, 57, 62, 66, 69],
      [47, 54, 59, 62, 69],
      [43, 55, 59, 62, 66],
      [45, 57, 61, 64, 69],
    ];
    let k = 0;
    return {
      tick: events(t0, (t) => {
        for (const m of chords[k++ % chords.length])
          for (const det of [-0.0025, 0.0025]) {
            const o = ctx.createOscillator();
            o.type = "sawtooth";
            o.frequency.value = midi(m) * (1 + det);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(0.035, t + 4);
            g.gain.setValueAtTime(0.035, t + 8);
            g.gain.linearRampToValueAtTime(0, t + 13);
            o.connect(g);
            g.connect(lp);
            o.start(t);
            o.stop(t + 13.1);
          }
        return t + 9;
      }),
    };
  },
};

// Ovozlar bir xil balandlikda eshitilishi uchun
const LEVEL: Record<SoundId, number> = { rain: 2.2, sea: 1.9, stream: 2.6, wind: 2.4, birds: 7, night: 4, fire: 2.6, hush: 2, piano: 5.5, pad: 3.4 };

/* ---------- Jonli ijro ---------- */
export type Mix = Partial<Record<SoundId, number>>;
class Player {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private live = new Map<SoundId, { g: GainNode; v: Voice }>();
  private timer: ReturnType<typeof setInterval> | undefined;

  /** Tanlangan ovozlarni ijro etadi. Foydalanuvchi bosgan paytda chaqirilishi kerak (brauzer talabi). */
  set(mix: Mix) {
    const want = Object.entries(mix).filter(([, v]) => (v ?? 0) > 0) as [SoundId, number][];
    if (!want.length) return this.stop();
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -8;
      lim.ratio.value = 8;
      this.master.connect(lim);
      lim.connect(this.ctx.destination);
    }
    const ctx = this.ctx;
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    for (const id of [...this.live.keys()]) if (!want.some(([w]) => w === id)) this.drop(id);
    for (const [id, vol] of want) {
      let x = this.live.get(id);
      if (!x) {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.connect(this.master!);
        x = { g, v: VOICES[id](ctx, g, ctx.currentTime + 0.05) };
        x.v.tick?.(ctx.currentTime + 3);
        this.live.set(id, x);
      }
      x.g.gain.setTargetAtTime(vol * vol * LEVEL[id], ctx.currentTime, 0.4);
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (ctx.state === "running") for (const x of this.live.values()) x.v.tick?.(ctx.currentTime + 3);
    }, 1000);
  }
  private drop(id: SoundId) {
    const x = this.live.get(id);
    if (!x || !this.ctx) return;
    this.live.delete(id);
    x.g.gain.cancelScheduledValues(this.ctx.currentTime);
    x.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    setTimeout(() => x.g.disconnect(), 1500);
  }
  stop() {
    clearInterval(this.timer);
    const ctx = this.ctx;
    for (const id of [...this.live.keys()]) this.drop(id);
    this.ctx = null;
    if (ctx) setTimeout(() => ctx.close().catch(() => {}), 1600);
  }
  /** Ilova fonga o'tganda jim turadi */
  hush(hidden: boolean) {
    if (hidden) this.ctx?.suspend().catch(() => {});
    else this.ctx?.resume().catch(() => {});
  }
}
export const player = new Player();
