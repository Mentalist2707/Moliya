"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Tab } from "@/lib/nav";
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

export function DutyReader({ kind, onExit, go }: { kind: Kind; onExit: () => void; go: Go }) {
  const { reload, haptic } = useStore();
  const [r, setR] = useState<Read | null>(null);
  const [err, setErr] = useState("");
  const [size, setSize] = useState(1);
  const [mean, setMean] = useState(true);
  const [state, setState] = useState<"read" | "saving" | "done">("read");
  const [finished, setFinished] = useState(false);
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
    load();
  }, [load]);

  // To'xtagan joyni eslab qolish
  useEffect(() => {
    if (!r || !body.current) return;
    const key = "moliya_rpos";
    const items = () => [...(body.current?.querySelectorAll<HTMLElement>("[data-i]") ?? [])];
    const [k, i] = (ls.get(key) || "").split("|");
    if (k === r.key && Number(i) > 0) items()[Number(i)]?.scrollIntoView({ block: "start" });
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
    <div className="reader" style={{ "--rz": size } as React.CSSProperties}>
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

      <div ref={body} className={"card reader-body" + (r.pages ? " scanned" : "")}>
        {r.ayahs?.map((a, i) => (
          <div key={`${a.s}:${a.a}`} data-i={i} className="ayah">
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
              <figure key={p.n} data-i={i}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/book-page?f=${r.file}&n=${p.n}`} width={p.w} height={p.h} loading={i < 2 ? "eager" : "lazy"} alt={`${p.n}-bet`} />
                <figcaption>{p.n}</figcaption>
              </figure>
            ))}
          </div>
        )}
        {r.paras?.map((p, i) =>
          r.heads?.[i] && p.length < 160 ? (
            <h2 key={i} data-i={i}>
              {p}
            </h2>
          ) : (
            <p key={i} data-i={i}>
              {p}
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
    </div>
  );
}
