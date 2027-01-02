"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Tab } from "@/lib/nav";
import { MUSIC, player, PRESETS, SOUNDS, type Mix, type SoundId, type Status } from "@/lib/ambient";
import { pushBack } from "@/lib/back";
import { api, Empty, Field, Sheet, useStore } from "./ui";

export type Go = (t: Tab, sub?: string) => void;
type Kind = "quran" | "book";
type Chapter = { t: string; s: number; e: number };
type D = {
  active: number;
  at: string;
  until: string;
  amount: number;
  mode: "days" | "chapter";
  days: number | null;
  book_id: number | null;
  today: { label: string; started: boolean; done: boolean } | null;
  streak: number;
  week: boolean[];
};
type BookOpt = { id: number; title: string; total: number | null; has_text: boolean; scan: boolean; chapters: Chapter[]; pos: number; units: number };
type Overview = { quran: D; book: D; books: BookOpt[] };
const post = <T,>(b: Record<string, unknown>) => api<T>("/api/duty", "POST", b);

const NAME: Record<Kind, string> = { quran: "Qur'on", book: "Kitob" };
const ICON: Record<Kind, string> = { quran: "📖", book: "📕" };

/* ================= Kunlik majburiyat kartasi ================= */
export function DutyCard({ go, only }: { go: Go; only?: Kind }) {
  const { d } = useStore();
  const [o, setO] = useState<Overview | null>(null);
  const [edit, setEdit] = useState<Kind | null>(null);
  useEffect(() => {
    api<Overview>("/api/duty").then(setO).catch(() => {});
  }, [d]);
  if (!o) return null;
  const kinds = (only ? [only] : (["quran", "book"] as Kind[])).filter((k) => only || o[k].active);
  if (!kinds.length) return null;
  return (
    <div className="card duty">
      <h2 style={{ margin: 0 }}>Kunlik majburiyat</h2>
      {kinds.map((k) => {
        const x = o[k];
        const book = o.books.find((b) => b.id === x.book_id);
        return (
          <div key={k} className="duty-row">
            <div className="duty-top">
              <span aria-hidden="true" style={{ fontSize: 24 }}>
                {x.today?.done ? "✅" : ICON[k]}
              </span>
              <div style={{ flex: 1 }}>
                <b>{k === "book" && book ? book.title : NAME[k]}</b>
                <div className="duty-sub">
                  {!x.active ? "O'chiq" : x.today ? x.today.label : k === "book" ? "Kitob rejasini tanlang" : "Tugadi"}
                </div>
              </div>
              <button className="btn sm soft" onClick={() => setEdit(k)}>
                {x.active ? "Sozlash" : "Yoqish"}
              </button>
            </div>
            {!!x.active && (
              <>
                <div className="duty-week" role="img" aria-label={`So'nggi 14 kunda ${x.week.filter(Boolean).length} kun bajarilgan`}>
                  {x.week.map((w, i) => (
                    <i key={i} className={w ? "on" : ""} />
                  ))}
                  <span>{x.streak ? `🔥 ${x.streak} kun` : `${x.at} dan`}</span>
                </div>
                {x.today && (
                  <button className={"btn block" + (x.today.done ? " soft" : "")} onClick={() => go("oqish", k === "book" ? "kitob" : undefined)}>
                    {x.today.done ? "Yana o'qish" : x.today.started ? "Davom ettirish" : "O'qishni boshlash"}
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
      {edit && <DutySettings kind={edit} o={o} onSaved={setO} onClose={() => setEdit(null)} />}
    </div>
  );
}

/* ================= Sozlash ================= */
function DutySettings({ kind, o, onSaved, onClose }: { kind: Kind; o: Overview; onSaved: (o: Overview) => void; onClose: () => void }) {
  const x = o[kind];
  const [at, setAt] = useState(x.at);
  const [until, setUntil] = useState(x.until);
  const [amount, setAmount] = useState(x.amount || 1);
  const [mode, setMode] = useState(x.mode);
  const [days, setDays] = useState(String(x.days || 30));
  const [bookId, setBookId] = useState(x.book_id ?? o.books[0]?.id ?? 0);
  const [pos, setPos] = useState<number | null>(null);
  const [chText, setChText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const book = o.books.find((b) => b.id === bookId);
  const cur = pos ?? book?.pos ?? 0;
  const pageAt = (u: number) => (book?.scan ? u : book?.units && book.total ? Math.round((u / book.units) * book.total) : u);
  const pagesLeft = book?.total ? Math.max(0, book.total - pageAt(cur)) : 0;
  const n = parseInt(days, 10) || 0;

  const run = async (b: Record<string, unknown>, close = true) => {
    setBusy(true);
    setErr("");
    try {
      onSaved(await post<Overview>(b));
      if (close) onClose();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const base = { action: "save", kind, active: true, at, until };
    if (kind === "quran") return run({ ...base, amount });
    // Faqat vaqt o'zgarsa — reja va kunlik me'yor joyida qoladi
    const same = x.active && x.book_id === bookId && x.mode === mode && pos === null && (mode === "days" ? x.days === n : x.amount === amount);
    return run(same ? base : { ...base, book_id: bookId, mode, ...(mode === "days" ? { days: n } : { amount: [1, 2, 3].includes(amount) ? amount : 1 }), ...(pos !== null ? { pos: Math.max(0, pos) } : {}) });
  };

  return (
    <Sheet title={kind === "quran" ? "Kunlik Qur'on" : "Kunlik kitob"} onClose={onClose}>
      <div className="form">
        {kind === "quran" ? (
          <Field label="Har kuni" htmlFor="dq" hint="Bet oyat oxirida, hajmiga qarab teng bo'linadi">
            <select id="dq" value={amount} onChange={(e) => setAmount(Number(e.target.value))}>
              <option value={1}>Yarim bet</option>
              <option value={2}>1 bet</option>
              <option value={4}>2 bet</option>
            </select>
          </Field>
        ) : (
          <>
            <Field label="Kitob" htmlFor="db" hint={book && !book.has_text ? "Matni yo'q. EPUB, FB2, PDF, DOCX yoki TXT faylni botga yuboring — matn shu yerda chiqadi." : undefined}>
              <select
                id="db"
                value={bookId}
                onChange={(e) => {
                  setBookId(Number(e.target.value));
                  setPos(null);
                }}
              >
                {!o.books.length && <option value={0}>Avval kitob qo&apos;shing</option>}
                {o.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                    {b.scan ? " (skaner)" : b.has_text ? " (matni bor)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            {book && book.chapters.length > 0 ? (
              <Field label="Qayerdan boshlaysiz?" htmlFor="dp">
                <select id="dp" value={pos ?? -1} onChange={(e) => setPos(Number(e.target.value) < 0 ? null : Number(e.target.value))}>
                  <option value={-1}>Kelgan joyimdan ({book.has_text && !book.scan ? "≈ " : ""}{pageAt(book.pos) + 1}-bet)</option>
                  {book.chapters.map((c, i) => (
                    <option key={i} value={c.s}>
                      {c.t} ({book.has_text && !book.scan ? "≈ " : ""}
                      {pageAt(c.s) + 1}-bet)
                    </option>
                  ))}
                </select>
              </Field>
            ) : book && (book.scan || !book.has_text) ? (
              <Field label="Nechanchi betdan boshlaysiz?" htmlFor="dp1">
                <input id="dp1" inputMode="numeric" value={pos === null ? String(book.pos + 1) : pos < 0 ? "" : String(pos + 1)} onChange={(e) => setPos((parseInt(e.target.value.replace(/\D/g, ""), 10) || 0) - 1)} />
              </Field>
            ) : null}
            <Field label="Qanday bo'lamiz?" htmlFor="dm">
              <select id="dm" value={mode} onChange={(e) => setMode(e.target.value as D["mode"])}>
                <option value="days">Belgilangan kunda tugataman</option>
                <option value="chapter" disabled={!book?.chapters.length}>
                  Bob bo&apos;yicha
                </option>
              </select>
            </Field>
            {mode === "days" ? (
              <Field label="Necha kunda tugatasiz?" htmlFor="dd" hint={n > 0 && pagesLeft ? `${pagesLeft} bet qoldi: kuniga taxminan ${Math.max(1, Math.ceil(pagesLeft / n))} bet` : undefined}>
                <input id="dd" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 3))} />
              </Field>
            ) : (
              <Field label="Har kuni" htmlFor="dc">
                <select id="dc" value={[1, 2, 3].includes(amount) ? amount : 1} onChange={(e) => setAmount(Number(e.target.value))}>
                  <option value={1}>1 bob</option>
                  <option value={2}>2 bob</option>
                  <option value={3}>3 bob</option>
                </select>
              </Field>
            )}
            {book && (book.scan || !book.has_text) && (
              <button type="button" className="btn soft" onClick={() => setChText(book.chapters.map((c) => `${c.t} ${c.s + 1}-${c.e}`).join("\n"))}>
                Boblarni qo&apos;lda kiritish
              </button>
            )}
          </>
        )}
        <div className="two">
          <Field label="Eslatma boshlanishi" htmlFor="d1">
            <input id="d1" type="time" value={at} onChange={(e) => setAt(e.target.value)} />
          </Field>
          <Field label="Tugashi" htmlFor="d2">
            <input id="d2" type="time" value={until} onChange={(e) => setUntil(e.target.value)} />
          </Field>
        </div>
        <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>Shu oraliqda o&apos;qishni boshlamaguningizcha bot har daqiqada yozadi. O&apos;tkazib yuborilgan kun ustiga qo&apos;shilmaydi.</p>
        {err && <p className="err">{err}</p>}
        <div className="foot">
          {!!x.active && (
            <button type="button" className="btn soft left" disabled={busy} onClick={() => run({ action: "save", kind, active: false })}>
              O&apos;chirish
            </button>
          )}
          <button type="button" className="btn brand" disabled={busy} onClick={save}>
            {busy ? "Saqlanmoqda…" : "Saqlash"}
          </button>
        </div>
      </div>
      {chText !== null && book && (
        <Sheet title="Boblar va betlari" onClose={() => setChText(null)}>
          <div className="form">
            <Field label="Har qatorda bitta bob" htmlFor="ct" hint="Namuna: 1-bob 7-25">
              <textarea id="ct" rows={10} value={chText} onChange={(e) => setChText(e.target.value)} placeholder={"1-bob 7-25\n2-bob 26-48"} />
            </Field>
            {err && <p className="err">{err}</p>}
            <button type="button" className="btn brand" disabled={busy} onClick={async () => (await run({ action: "chapters", book_id: book.id, text: chText }, false)) && setChText(null)}>
              Saqlash
            </button>
          </div>
        </Sheet>
      )}
    </Sheet>
  );
}

/* ================= O'qish oynasi ================= */
type Read = {
  kind: Kind;
  label: string;
  done: boolean;
  from: number;
  extra: boolean;
  mark: number | null;
  book_id: number | null;
  span?: [number, number] | null;
  key: string;
  title?: string;
  paras?: string[] | null;
  heads?: Record<string, string>;
  file?: number;
  pages?: { n: number; w: number; h: number }[];
  ayahs?: { s: number; a: number; ar: string; uz: string | null; name: string }[];
};
const BISM = "بِسۡمِ ٱللَّهِ ٱلرَّحۡمَٰنِ ٱلرَّحِيمِ";
const arNum = (n: number) => String(n).replace(/\d/g, (c) => "٠١٢٣٤٥٦٧٨٩"[Number(c)]);
const ls = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

type Tone = "oq" | "sepiya" | "tun";
const TONES: { v: Tone; t: string }[] = [
  { v: "oq", t: "Oddiy" },
  { v: "sepiya", t: "Sepiya" },
  { v: "tun", t: "Tungi" },
];
type TgFull = { isVersionAtLeast?: (v: string) => boolean; requestFullscreen?: () => void; exitFullscreen?: () => void; isFullscreen?: boolean; onEvent?: (e: string, f: () => void) => void; offEvent?: (e: string, f: () => void) => void };
const tgw = () => (window as unknown as { Telegram?: { WebApp?: TgFull } }).Telegram?.WebApp;

/** Haqiqiy to'liq ekran: Telegram 8.0+ yoki brauzer. Bo'lmasa — ilova menyulari yashiriladi, xolos. */
function realFullscreen(on: boolean) {
  try {
    const w = tgw();
    if (w?.isVersionAtLeast?.("8.0")) {
      if (on) w.requestFullscreen?.();
      else if (w.isFullscreen) w.exitFullscreen?.();
    } else if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  } catch {}
}

/* ================= Fon ovozlari ================= */
function SoundSheet({ st, mix, on, music, onMix, onToggle, onClose }: { st: Status; mix: Mix; on: boolean; music: boolean; onMix: (m: Mix) => void; onToggle: () => void; onClose: () => void }) {
  const list = SOUNDS.filter((s) => music || !s.music);
  const presets = PRESETS.map((p) => ({ ...p, mix: Object.fromEntries(Object.entries(p.mix).filter(([k]) => list.some((s) => s.id === k))) as Mix }));
  const any = list.some((s) => mix[s.id]);
  return (
    <Sheet title="Fon ovozlari" onClose={onClose}>
      <div className="form">
        <div className="chips">
          {presets.map((p) => (
            <button key={p.name} type="button" aria-pressed={on && JSON.stringify(p.mix) === JSON.stringify(mix)} onClick={() => onMix(p.mix)}>
              {p.emoji} {p.name}
            </button>
          ))}
        </div>
        <div className="snd-grid">
          {list.map((s) => {
            const v = mix[s.id] ?? 0;
            const act = on && v > 0;
            return (
              <div key={s.id} className={"snd" + (act ? " on" : "")}>
                <button
                  type="button"
                  aria-pressed={act}
                  onClick={() => {
                    const base = on ? { ...mix } : {};
                    if (act) delete base[s.id];
                    else if (s.music) {
                      for (const k of Object.keys(base) as SoundId[]) if (MUSIC[k]) delete base[k]; // musiqa bittadan
                      base[s.id] = v || 0.5;
                    }
                    else base[s.id] = v || 0.5;
                    onMix(base);
                  }}
                >
                  <span aria-hidden="true">{s.emoji}</span> {s.name}
                  {act && st.loading.includes(s.id) && <small>Yuklanmoqda…</small>}
                  {act && st.failed.includes(s.id) && <small>Ochilmadi, internetni tekshiring</small>}
                </button>
                {act && <input type="range" min={0.1} max={1} step={0.05} value={v} aria-label={`${s.name} balandligi`} onChange={(e) => onMix({ ...mix, [s.id]: Number(e.target.value) } as Record<SoundId, number>)} />}
              </div>
            );
          })}
        </div>
        {st.now && (
          <p style={{ margin: 0, fontSize: 13 }}>
            🎵 <b>{st.now.t}</b> · {st.now.by}
          </p>
        )}
        <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
          Bir nechtasini aralashtirsa bo&apos;ladi.{music ? "" : " Qur'on o'qishda faqat tabiat ovozlari bor."}
        </p>
        <div className="foot">
          {any && (
            <button type="button" className="btn soft left" onClick={onToggle}>
              {on ? "Ovozni o'chirish" : "Ovozni yoqish"}
            </button>
          )}
          <button type="button" className="btn brand" onClick={onClose}>
            Tayyor
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** Abzatsni gaplarga bo'lish */
const sentences = (t: string) => (t.match(/[^.!?…]+(?:[.!?…]+[»"”)]*|$)(?:\s+[—–-]\s+[а-яёўқғҳa-z][^.!?…]*[.!?…]*)?\s*/g) ?? [t]).map((s) => s.trim()).filter(Boolean);

/** Saqlangan jumlalar matnda belgilab ko'rsatiladi */
function Marked({ t, quotes }: { t: string; quotes: string[] }) {
  const q = quotes.find((x) => x.length > 3 && t.includes(x));
  if (!q) return <>{t}</>;
  const i = t.indexOf(q);
  return (
    <>
      <Marked t={t.slice(0, i)} quotes={quotes} />
      <mark>{q}</mark>
      <Marked t={t.slice(i + q.length)} quotes={quotes} />
    </>
  );
}

/* ================= Jumlani saqlash ================= */
function QuoteSheet({ para, pre, page, book, onClose }: { para: string; pre: string; page: number | null; book: number | null; onClose: () => void }) {
  const { act } = useStore();
  const parts = para ? sentences(para) : [];
  const [sel, setSel] = useState<number[]>(!pre && parts.length === 1 ? [0] : []);
  const [text, setText] = useState(pre || (parts.length === 1 ? parts[0] : ""));
  const [busy, setBusy] = useState(false);
  const pick = (i: number) => {
    const s = (sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i]).sort((a, b) => a - b);
    setSel(s);
    setText(s.map((x) => parts[x]).join(" "));
  };
  return (
    <Sheet title="Jumlani saqlash" onClose={onClose}>
      <div className="form">
        {parts.length > 1 && (
          <div className="q-pick" role="group" aria-label="Gaplar">
            {parts.map((p, i) => (
              <button key={i} type="button" aria-pressed={sel.includes(i)} onClick={() => pick(i)}>
                {p}
              </button>
            ))}
          </div>
        )}
        <Field label={parts.length > 1 ? "Yuqoridan gapni bosing yoki shu yerda tahrirlang" : "Jumla"} htmlFor="qtx">
          <textarea id="qtx" rows={para ? 3 : 5} value={text} onChange={(e) => setText(e.target.value)} placeholder={para ? "" : "Betdagi yoqqan jumlani yozing"} />
        </Field>
        <button
          type="button"
          className="btn brand"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await act(() => api("/api/quotes", "POST", { text: text.trim(), book_id: book, page }), "Jumla saqlandi");
              onClose();
            } catch {
              setBusy(false);
            }
          }}
        >
          {busy ? "Saqlanmoqda…" : "Saqlash"}
        </button>
      </div>
    </Sheet>
  );
}

export function DutyReader({ kind, onExit, go }: { kind: Kind; onExit: () => void; go: Go }) {
  const { d, reload, haptic, toast } = useStore();
  const [r, setR] = useState<Read | null>(null);
  const [err, setErr] = useState("");
  const [size, setSize] = useState(1);
  const [mean, setMean] = useState(true);
  const [state, setState] = useState<"read" | "saving" | "done">("read");
  const [finished, setFinished] = useState(false);
  const [full, setFull] = useState(false);
  const [bar, setBar] = useState(true);
  const [prog, setProg] = useState(0);
  const [tone, setTone] = useState<Tone>("oq");
  const [sounds, setSounds] = useState(false);
  const [mix, setMixState] = useState<Mix>({});
  const [on, setOn] = useState(false);
  const [pick, setPick] = useState<number | null>(null); // bosilgan abzats
  const [mark, setMark] = useState<number | null>(null);
  const [quote, setQuote] = useState<{ para: string; pre: string; page: number | null } | null>(null);
  const saved = d.quotes.filter((q) => (q.book_id ?? null) === (r?.book_id ?? null)).map((q) => q.text);
  const [snd, setSnd] = useState<Status>({ loading: [], failed: [], now: null });
  const mixKey = "moliya_mix_" + kind;

  const setMix = (m: Mix) => {
    setMixState(m);
    const any = Object.values(m).some((v) => (v ?? 0) > 0);
    setOn(any);
    player.set(m);
    ls.set(mixKey, JSON.stringify({ m, on: any }));
  };
  const toggleSound = () => {
    if (!Object.keys(mix).length) return setSounds(true);
    const next = !on;
    setOn(next);
    player.set(next ? mix : {});
    ls.set(mixKey, JSON.stringify({ m: mix, on: next }));
  };

  // Oldingi tanlov: brauzer ovozni faqat birinchi teginishdan keyin yoqishga ruxsat beradi
  useEffect(() => {
    let saved: { m?: Mix; on?: boolean } = {};
    try {
      saved = JSON.parse(ls.get(mixKey) || "{}");
    } catch {}
    // Eski (sun'iy) ovozlar nomi qolgan bo'lsa, tashlab yuboriladi
    const m = Object.fromEntries(Object.entries(saved.m ?? {}).filter(([k]) => SOUNDS.some((s) => s.id === k))) as Mix;
    player.onStatus = setSnd;
    setMixState(m);
    let first: (() => void) | null = null;
    if (saved.on && Object.keys(m).length) {
      setOn(true);
      first = () => {
        off();
        // Shu orada o'chirilgan yoki o'zgartirilgan bo'lsa, oxirgi holat olinadi
        try {
          const s = JSON.parse(ls.get(mixKey) || "{}");
          if (s.on) player.set(s.m); // noma'lum nomlar o'zi e'tiborsiz qoladi
        } catch {}
      };
      window.addEventListener("click", first);
    }
    const off = () => first && window.removeEventListener("click", first);
    const vis = () => player.hush(document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => {
      off();
      document.removeEventListener("visibilitychange", vis);
      player.onStatus = null;
      player.stop();
    };
  }, [mixKey]);

  // O'qish paytida ekran o'chib qolmaydi
  useEffect(() => {
    type Lock = { release: () => Promise<void> };
    let lock: Lock | null = null;
    let dead = false;
    const get = async () => {
      if (document.hidden) return;
      try {
        const l = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<Lock> } }).wakeLock?.request("screen");
        if (dead) l?.release();
        else lock = l ?? null;
      } catch {}
    };
    get();
    document.addEventListener("visibilitychange", get);
    return () => {
      dead = true;
      document.removeEventListener("visibilitychange", get);
      lock?.release().catch(() => {});
    };
  }, []);

  // To'liq ekran: menyular yashiriladi, "Orqaga" avval shu rejimdan chiqaradi
  useEffect(() => {
    if (!full) return;
    document.documentElement.dataset.reading = "1";
    realFullscreen(true);
    const pop = pushBack(() => setFull(false));
    let y = window.scrollY;
    const scroll = () => {
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setProg(h > 0 ? Math.min(1, window.scrollY / h) : 1);
      if (Math.abs(window.scrollY - y) > 12) {
        setBar(window.scrollY < y || window.scrollY > h - 40);
        y = window.scrollY;
      }
    };
    scroll();
    const fs = () => {
      if (!document.fullscreenElement && !tgw()?.isVersionAtLeast?.("8.0")) setFull(false);
    };
    window.addEventListener("scroll", scroll, { passive: true });
    document.addEventListener("fullscreenchange", fs);
    const tfs = () => {
      if (!tgw()?.isFullscreen) setFull(false);
    };
    tgw()?.onEvent?.("fullscreenChanged", tfs);
    return () => {
      delete document.documentElement.dataset.reading;
      window.removeEventListener("scroll", scroll);
      document.removeEventListener("fullscreenchange", fs);
      tgw()?.offEvent?.("fullscreenChanged", tfs);
      pop();
      realFullscreen(false);
    };
  }, [full]);
  const body = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    setErr("");
    post<Read>({ action: "read", kind })
      .then((x) => {
        setR(x);
        if (x.done) setState("done");
      })
      .catch((e) => setErr((e as Error).message));
  }, [kind]);
  useEffect(() => {
    setSize(Number(ls.get("moliya_rsize")) || 1);
    setMean(ls.get("moliya_qmean") !== "0");
    const tn = ls.get("moliya_tone");
    if (tn === "sepiya" || tn === "tun") setTone(tn);
    load();
  }, [load]);

  // To'xtagan joyni eslab qolish
  useEffect(() => {
    if (!r || !body.current) return;
    const key = "moliya_rpos";
    const items = () => [...(body.current?.querySelectorAll<HTMLElement>("[data-i]") ?? [])];
    const [k, i] = (ls.get(key) || "").split("|");
    setMark(r.mark);
    setPick(null);
    // Qo'yilgan belgi ustun, bo'lmasa — oxirgi ko'rilgan joy
    const to = r.mark ?? (k === r.key ? Number(i) : 0);
    if (to > 0) items()[to]?.scrollIntoView({ block: "start" });
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const x = items().findIndex((e) => e.getBoundingClientRect().bottom > 90);
        if (x >= 0) ls.set(key, `${r.key}|${x}`);
      }, 250);
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", on);
    };
  }, [r]);

  const zoom = (v: number) => {
    const s = Math.min(1.6, Math.max(0.8, Math.round((size + v) * 10) / 10));
    setSize(s);
    ls.set("moliya_rsize", String(s));
  };
  const more = async () => {
    setState("saving");
    setErr("");
    try {
      setR(await post<Read>({ action: "more", kind }));
      setFinished(false);
      setState("read");
      window.scrollTo({ top: 0 });
    } catch (e) {
      setErr((e as Error).message);
      setState("done");
    }
  };
  /** Abzats (oyat, bet) bosilganda pastda amallar chiqadi */
  const tap = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    if (window.getSelection()?.toString().trim()) return; // matn belgilanayapti
    const i = el ? Number(el.dataset.i) : null;
    if (i === null || i === pick) {
      setPick(null);
      if (full && i === null) setBar(!bar);
    } else setPick(i);
  };
  const paraText = (i: number) => {
    const a = r?.ayahs?.[i];
    if (a) return `${a.uz ?? a.ar} (${a.name} surasi, ${a.a}-oyat)`;
    return r?.paras?.[i] ?? "";
  };
  const paraPage = (i: number) => {
    if (r?.pages) return r.pages[i]?.n ?? null;
    if (!r?.paras || !r.span) return null;
    const len = (n: number) => r.paras!.slice(0, n).reduce((a, x) => a + x.length, 0);
    return Math.min(r.span[1], r.span[0] + Math.floor((len(i) / Math.max(1, len(r.paras.length))) * (r.span[1] - r.span[0] + 1)));
  };
  const openQuote = (i: number, pre = "") => {
    setQuote({ para: r?.ayahs ? "" : paraText(i), pre: pre || (r?.ayahs ? paraText(i) : ""), page: paraPage(i) });
    setPick(null);
  };
  const putMark = async (i: number | null) => {
    const old = mark;
    setMark(i);
    setPick(null);
    try {
      await post({ action: "mark", kind, key: r?.key, i });
      toast(i === null ? "Belgi olib tashlandi" : "Belgilandi. Keyingi safar shu yerdan ochiladi");
    } catch (e) {
      setMark(old);
      toast("Xatolik: " + (e as Error).message);
    }
  };

  // Matn barmoq bilan belgilansa, aynan o'sha qismini saqlash mumkin
  const [selText, setSelText] = useState<{ i: number; t: string } | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const s = window.getSelection();
        const txt = s?.toString().replace(/\s+/g, " ").trim() ?? "";
        const el = s?.anchorNode?.parentElement?.closest<HTMLElement>("[data-i]");
        setSelText(txt.length > 3 && el && body.current?.contains(el) ? { i: Number(el.dataset.i), t: txt.slice(0, 2000) } : null);
      }, 300);
    };
    document.addEventListener("selectionchange", on);
    return () => {
      clearTimeout(t);
      document.removeEventListener("selectionchange", on);
    };
  }, []);
  const target = selText?.i ?? pick;
  const cls = (i: number, base = "") => `${base}${pick === i ? " picked" : ""}${mark === i ? " marked" : ""}`.trim() || undefined;

  const finish = async () => {
    setState("saving");
    setErr("");
    try {
      const x = await post<{ finished: boolean }>({ action: "done", kind, from: r?.from });
      setFinished(x.finished);
      setState("done");
      haptic("success");
      reload();
    } catch (e) {
      setErr((e as Error).message);
      setState("read");
    }
  };

  if (err && !r)
    return (
      <div className="card">
        <Empty emoji="📚" text={err} btn={kind === "book" ? "Kitobni tanlash" : "Qayta urinish"} onAdd={() => (kind === "book" ? go("kitoblar") : load())} />
      </div>
    );
  if (!r) return <div className="skeleton" style={{ height: 300 }} />;

  const paper = kind === "book" && !r.paras && !r.pages;
  return (
    <div className={`reader tone-${tone}`} style={{ "--rz": size } as React.CSSProperties}>
      <div className="reader-head">
        <div>
          <h1>{kind === "quran" ? "Qur'on" : r.title}</h1>
          <p>
            {r.extra ? "Qo'shimcha · " : ""}
            {r.label}
          </p>
        </div>
        {!paper && (
          <div className="reader-tools">
            <button
              className="btn sm brand"
              onClick={() => {
                setBar(true);
                setFull(true);
              }}
            >
              To&apos;liq ekran
            </button>
            <button className="btn sm soft" aria-pressed={on} onClick={() => setSounds(true)}>
              {on ? "🎧 Ovoz yoniq" : "🎧 Ovozlar"}
            </button>
            <button className="btn sm soft" onClick={() => zoom(-0.1)} aria-label="Matnni kichraytirish">
              A−
            </button>
            <button className="btn sm soft" onClick={() => zoom(0.1)} aria-label="Matnni kattalashtirish">
              A+
            </button>
            {r.ayahs?.some((a) => a.uz) && (
              <button
                className="btn sm soft"
                aria-pressed={mean}
                onClick={() => {
                  setMean(!mean);
                  ls.set("moliya_qmean", mean ? "0" : "1");
                }}
              >
                {mean ? "Ma'nosini yashirish" : "Ma'nosini ko'rsatish"}
              </button>
            )}
          </div>
        )}
      </div>

      {!paper && (
        <p className="reader-tip">Yoqqan jumlani saqlash yoki kelgan joyni belgilash uchun matnga bosing.</p>
      )}
      {!paper && (
        <div className="tones" role="group" aria-label="Qog'oz rangi">
          {TONES.map((t) => (
            <button
              key={t.v}
              type="button"
              className={"tone-btn " + t.v}
              aria-pressed={tone === t.v}
              onClick={() => {
                setTone(t.v);
                ls.set("moliya_tone", t.v);
              }}
            >
              {t.t}
            </button>
          ))}
        </div>
      )}

      <div ref={body} onClick={tap} className={"card reader-body" + (r.pages ? " scanned" : "")}>
        {r.ayahs?.map((a, i) => (
          <div key={`${a.s}:${a.a}`} data-i={i} className={cls(i, "ayah")}>
            {a.a === 1 && (
              <div className="surah">
                <b>{a.name} surasi</b>
                {a.s !== 1 && a.s !== 9 && (
                  <p dir="rtl" lang="ar" className="ar">
                    {BISM}
                  </p>
                )}
              </div>
            )}
            <p dir="rtl" lang="ar" className="ar">
              {a.ar} <span className="ayn">﴿{arNum(a.a)}﴾</span>
            </p>
            {mean && a.uz && (
              <p className="uz">
                {a.a}. {a.uz}
              </p>
            )}
          </div>
        ))}
        {r.pages && (
          <div className="scan">
            {r.pages.map((p, i) => (
              <figure key={p.n} data-i={i} className={cls(i)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/book-page?f=${r.file}&n=${p.n}`} width={p.w} height={p.h} loading={i < 2 ? "eager" : "lazy"} alt={`${p.n}-bet`} />
                <figcaption>{p.n}</figcaption>
              </figure>
            ))}
          </div>
        )}
        {r.paras?.map((p, i) =>
          r.heads?.[i] && p.length < 160 ? (
            <h2 key={i} data-i={i} className={cls(i)}>
              {p}
            </h2>
          ) : (
            <p key={i} data-i={i} className={cls(i)}>
              <Marked t={p} quotes={saved} />
            </p>
          )
        )}
        {paper && (
          <p>
            Bu kitobning matni yuklanmagan. Qog&apos;oz kitobdan <b>{r.label}</b> ni o&apos;qing. Matn shu yerda chiqishi uchun kitob faylini (EPUB, FB2, PDF) botga yuboring.
          </p>
        )}
      </div>

      {err && <p className="err">{err}</p>}
      {state === "done" ? (
        <div className="card" style={{ textAlign: "center", display: "grid", gap: 12 }}>
          <b style={{ fontSize: 20 }}>{finished ? (kind === "quran" ? "Xatm qildingiz! Alloh qabul qilsin 🤲" : "Kitobni tugatdingiz! 🎉") : "Bugungi me'yor bajarildi ✅"}</b>
          <span style={{ color: "var(--muted)" }}>Ertaga shu yetgan joyingizdan davom etasiz.</span>
          {!finished && (
            <button className="btn brand" onClick={more}>
              Yana o&apos;qiyman
            </button>
          )}
          <button className="btn soft" onClick={onExit}>
            Orqaga
          </button>
        </div>
      ) : (
        <button className="btn brand block" style={{ minHeight: 54 }} disabled={state === "saving"} onClick={finish}>
          {state === "saving" ? "Saqlanmoqda…" : "O'qib bo'ldim"}
        </button>
      )}
      {target !== null && !paper && !quote && (
        <div className={"mark-bar" + (full && bar ? " up" : "")}>
          <button onClick={() => openQuote(target, selText?.t)}>💬 Jumlani saqlash</button>
          {mark === target ? <button onClick={() => putMark(null)}>Belgini olish</button> : <button onClick={() => putMark(target)}>🔖 Shu yerda qoldim</button>}
        </div>
      )}
      {quote && <QuoteSheet {...quote} book={r.book_id} onClose={() => setQuote(null)} />}
      {full && (
        <>
          <div className="read-prog" aria-hidden="true">
            <i style={{ width: `${prog * 100}%` }} />
          </div>
          <div className={"read-bar" + (bar ? "" : " off")} inert={!bar}>
            <button onClick={() => zoom(-0.1)} aria-label="Matnni kichraytirish">
              A−
            </button>
            <button onClick={() => zoom(0.1)} aria-label="Matnni kattalashtirish">
              A+
            </button>
            <button onClick={toggleSound} aria-pressed={on} aria-label={on ? "Ovozni o'chirish" : "Ovozni yoqish"}>
              {on ? "🔊" : "🔇"}
            </button>
            <button onClick={() => setSounds(true)} aria-label="Ovozlarni tanlash">
              🎧
            </button>
            <button onClick={() => setFull(false)}>Chiqish</button>
          </div>
        </>
      )}
      {sounds && <SoundSheet st={snd} mix={mix} on={on} music={kind === "book"} onMix={setMix} onToggle={toggleSound} onClose={() => setSounds(false)} />}
    </div>
  );
}
