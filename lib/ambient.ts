/**
 * O'qish uchun fon ovozlari — haqiqiy yozuvlar.
 * Tabiat: public/sounds (manba: github.com/remvze/moodist, Pixabay Content License / CC0).
 * Musiqa: Wikimedia Commons'dagi erkin litsenziyali jonli ijrolar, internetdan oqim bilan.
 */
export type SoundId = "rain" | "window" | "thunder" | "sea" | "stream" | "wind" | "birds" | "night" | "fire" | "train" | "chimes" | "chopin" | "satie" | "classic";
export type SoundDef = { id: SoundId; emoji: string; name: string; music?: boolean };
export const SOUNDS: SoundDef[] = [
  { id: "rain", emoji: "🌧️", name: "Yomg'ir" },
  { id: "window", emoji: "🪟", name: "Derazadagi yomg'ir" },
  { id: "thunder", emoji: "⛈️", name: "Momaqaldiroq" },
  { id: "sea", emoji: "🌊", name: "Dengiz" },
  { id: "stream", emoji: "🏞️", name: "Soy" },
  { id: "wind", emoji: "🍃", name: "Barglar shamoli" },
  { id: "birds", emoji: "🐦", name: "Qushlar" },
  { id: "night", emoji: "🌙", name: "Tungi chigirtka" },
  { id: "fire", emoji: "🔥", name: "Gulxan" },
  { id: "train", emoji: "🚆", name: "Poyezd ichida" },
  { id: "chimes", emoji: "🎐", name: "Shamol qo'ng'iroqchasi" },
  { id: "chopin", emoji: "🎹", name: "Shopen, noktyurnlar", music: true },
  { id: "satie", emoji: "🎼", name: "Satie, jimnopediyalar", music: true },
  { id: "classic", emoji: "🎶", name: "Bax va Debyussi", music: true },
];
export const PRESETS: { name: string; emoji: string; mix: Partial<Record<SoundId, number>> }[] = [
  { name: "Yomg'irli oqshom", emoji: "🌧️", mix: { window: 0.55, fire: 0.45, chopin: 0.5 } },
  { name: "O'rmon tongi", emoji: "🌲", mix: { birds: 0.5, stream: 0.5, wind: 0.35 } },
  { name: "Dengiz bo'yi", emoji: "🏖️", mix: { sea: 0.7, satie: 0.45 } },
  { name: "Tungi gulxan", emoji: "🏕️", mix: { fire: 0.65, night: 0.4 } },
];

const C = "https://upload.wikimedia.org/wikipedia/commons/";
/** Commons: OGG fayllarning MP3 nusxasi (hamma telefonda ochiladi) */
const ogg = (h: string, f: string) => `${C}transcoded/${h[0]}/${h}/${encodeURIComponent(f)}/${encodeURIComponent(f)}.mp3`;
const mp3 = (h: string, f: string) => `${C}${h[0]}/${h}/${encodeURIComponent(f)}`;
export type Track = { t: string; by: string; url: string };
export const MUSIC: Partial<Record<SoundId, Track[]>> = {
  chopin: [
    { t: "Noktyurn op. 72 №1", by: "Musopen", url: ogg("c2", "Chopin_-_Nocturne_Op._posth._72_no._1.ogg") },
    { t: "Noktyurn op. 55 №1", by: "Musopen", url: ogg("2f", "Chopin_-_Nocturne-op-55-no-1.ogg") },
    { t: "Noktyurn op. 15 №2", by: "Musopen", url: ogg("29", "Chopin_-_Nocturne_Op._15_no._2_in_F_sharp_major.ogg") },
    { t: "Noktyurn op. 55 №2", by: "Musopen", url: ogg("8f", "Chopin_-_Nocturne-op-55-no-2.ogg") },
    { t: "Noktyurn op. 9 №2", by: "Frank Levy, Musopen", url: mp3("82", "Nocturne_in_E_flat_major,_Op._9_no._2.mp3") },
  ],
  satie: [
    { t: "Jimnopediya №1", by: "Kevin MacLeod, CC BY 3.0", url: mp3("2a", "Gymnopedie_No._1_(ISRC_USUAN1100787).mp3") },
    { t: "Jimnopediya №2", by: "Kevin MacLeod, CC BY 3.0", url: mp3("20", "Gymnopedie_No._2_(ISRC_USUAN1100786).mp3") },
    { t: "Jimnopediya №3", by: "Kevin MacLeod, CC BY 3.0", url: mp3("18", "Gymnopedie_No._3_(ISRC_USUAN1100785).mp3") },
  ],
  classic: [
    { t: "Debyussi, «Oy nuri»", by: "Laurens Goedhart, CC BY 3.0", url: ogg("be", "Clair_de_lune_(Claude_Debussy)_Suite_bergamasque.ogg") },
    { t: "Bax, Do major prelyudiya", by: "Kimiko Ishizaka, CC0", url: ogg("b6", "Kimiko_Ishizaka_-_Bach_-_Well-Tempered_Clavier,_Book_1_-_01_Prelude_No._1_in_C_major,_BWV_846.ogg") },
  ],
};

export type Mix = Partial<Record<SoundId, number>>;
export type Status = { loading: SoundId[]; failed: SoundId[]; now: Track | null };
type Live = { g: GainNode; buf?: AudioBuffer; next: number };
const FADE = 4; // soniya: yozuv oxiri boshiga silliq ulanadi

class Player {
  private ctx: AudioContext | null = null;
  private master: AudioNode | null = null;
  private live = new Map<SoundId, Live>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private music: { id: SoundId; el: HTMLAudioElement; order: Track[]; i: number; bad: number } | null = null;
  private st: Status = { loading: [], failed: [], now: null };
  onStatus: ((s: Status) => void) | null = null;

  private put(p: Partial<Status>) {
    this.st = { ...this.st, ...p };
    this.onStatus?.(this.st);
  }
  private flag(k: "loading" | "failed", id: SoundId, on: boolean) {
    this.put({ [k]: on ? [...new Set([...this.st[k], id])] : this.st[k].filter((x) => x !== id) });
  }

  /** Tanlangan ovozlarni ijro etadi. Foydalanuvchi bosgan paytda chaqirilishi kerak (brauzer talabi). */
  set(mix: Mix) {
    const want = Object.entries(mix).filter(([id, v]) => (v ?? 0) > 0 && SOUNDS.some((s) => s.id === id)) as [SoundId, number][];
    if (!want.length) return this.stop();
    const song = want.find(([id]) => MUSIC[id]);
    this.playMusic(song?.[0] ?? null, song?.[1] ?? 0);
    const nature = want.filter(([id]) => !MUSIC[id]);
    for (const id of [...this.live.keys()]) if (!nature.some(([w]) => w === id)) this.drop(id);
    if (!nature.length) return;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const lim = this.ctx.createDynamicsCompressor();
      lim.threshold.value = -6;
      lim.ratio.value = 12;
      lim.connect(this.ctx.destination);
      this.master = lim;
      this.timer = setInterval(() => this.tick(), 1000);
    }
    const ctx = this.ctx;
    if (ctx.state !== "running") ctx.resume().catch(() => {});
    for (const [id, vol] of nature) {
      let x = this.live.get(id);
      if (!x) {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.connect(this.master!);
        x = { g, next: 0 };
        this.live.set(id, x);
        this.load(ctx, id, x);
      }
      x.g.gain.setTargetAtTime(vol * vol * 4, ctx.currentTime, 0.5);
    }
  }
  private async load(ctx: AudioContext, id: SoundId, x: Live) {
    this.flag("failed", id, false);
    this.flag("loading", id, true);
    try {
      const r = await fetch(`/sounds/${id}.mp3`);
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.arrayBuffer();
      if (this.ctx !== ctx) return;
      x.buf = await ctx.decodeAudioData(data);
      this.tick();
    } catch {
      if (this.live.get(id) === x) {
        this.live.delete(id);
        this.flag("failed", id, true);
      }
    } finally {
      this.flag("loading", id, false);
    }
  }
  /** Har bir yozuv tugashidan oldin yangi nusxasi ustiga ohista kiradi — uzilish sezilmaydi */
  private tick() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    for (const x of this.live.values()) {
      if (!x.buf || x.next > ctx.currentTime + 3) continue;
      const first = x.next === 0;
      const t = Math.max(x.next, ctx.currentTime + 0.05);
      const from = first ? Math.random() * Math.max(0, x.buf.duration - FADE * 4) : 0;
      const dur = x.buf.duration - from;
      const s = ctx.createBufferSource();
      s.buffer = x.buf;
      const g = ctx.createGain();
      const curve = (up: boolean) => Float32Array.from({ length: 33 }, (_, i) => Math.sin(((up ? i : 32 - i) / 32) * (Math.PI / 2)));
      g.gain.setValueCurveAtTime(curve(true), t, first ? 1.5 : FADE);
      g.gain.setValueCurveAtTime(curve(false), t + dur - FADE, FADE - 0.05);
      s.connect(g);
      g.connect(x.g);
      s.start(t, from);
      x.next = t + dur - FADE;
    }
  }
  private drop(id: SoundId) {
    const x = this.live.get(id);
    if (!x || !this.ctx) return;
    this.live.delete(id);
    x.g.gain.cancelScheduledValues(this.ctx.currentTime);
    x.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    setTimeout(() => x.g.disconnect(), 1500);
  }

  private playMusic(id: SoundId | null, vol: number) {
    if (!id) {
      this.music?.el.pause();
      this.music = null;
      if (this.st.now) this.put({ now: null });
      return;
    }
    if (this.music?.id === id) {
      this.music.el.volume = Math.min(1, vol);
      return;
    }
    // Bitta element qayta ishlatiladi: brauzer unga bir marta ruxsat bergan bo'ladi
    const el = this.music?.el ?? new Audio();
    el.pause();
    const order = [...MUSIC[id]!];
    const m = (this.music = { id, el, order, i: 0, bad: 0 });
    el.volume = Math.min(1, vol);
    const go = () => {
      if (this.music !== m) return;
      const t = m.order[m.i % m.order.length];
      el.src = t.url;
      this.flag("loading", id, true);
      this.put({ now: t });
      el.play().catch(() => {});
    };
    el.onplaying = () => {
      if (this.music !== m) return;
      m.bad = 0;
      this.flag("loading", id, false);
      this.flag("failed", id, false);
    };
    el.onended = () => {
      m.i++;
      go();
    };
    el.onerror = () => {
      if (this.music !== m) return;
      m.i++;
      if (++m.bad < m.order.length) return go();
      this.flag("loading", id, false);
      this.flag("failed", id, true);
      this.put({ now: null });
    };
    go();
  }

  stop() {
    clearInterval(this.timer);
    this.playMusic(null, 0);
    const ctx = this.ctx;
    for (const id of [...this.live.keys()]) this.drop(id);
    this.ctx = null;
    this.put({ loading: [], failed: [], now: null });
    if (ctx) setTimeout(() => ctx.close().catch(() => {}), 1600);
  }
  /** Ilova fonga o'tganda jim turadi */
  hush(hidden: boolean) {
    if (hidden) {
      this.ctx?.suspend().catch(() => {});
      this.music?.el.pause();
    } else {
      this.ctx?.resume().catch(() => {});
      this.music?.el.play().catch(() => {});
    }
  }
}
export const player = new Player();
