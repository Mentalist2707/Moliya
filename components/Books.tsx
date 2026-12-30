"use client";

import { useMemo, useState } from "react";
import type { Book } from "@/lib/types";
import { sana } from "@/lib/format";
import { api, Bar, Chips, Empty, Sheet, useStore } from "./ui";
import { BookForm, OWN_OPTS } from "./forms";
import { BookCover } from "./BookCover";
import { PageForm, RandomPick, ReadingHub, YearCard } from "./ReadingHub";
import type { Me } from "./Settings";
import { DutyCard, type Go } from "./Duty";
import { I } from "./icons";
import { bookMatches, norm } from "@/lib/bookMatch";

export { BookCover, coverColor } from "./BookCover";

type F = "oqiyapman" | "javon" | "olaman" | "reja" | "oqidim";
type Own = NonNullable<Book["own"]>;
const LABEL: Record<F, string> = { oqiyapman: "O'qiyapman", javon: "Javonim", olaman: "Sotib olaman", reja: "O'qimoqchiman", oqidim: "O'qiganlarim" };

const has = (b: Book) => b.own === "bor" || b.own === "elektron";

const matches = bookMatches;

export function ownBadge(b: Book): { e: string; t: string; c: string } {
  if (b.own === "bor") return b.lent_to ? { e: "🤝", t: `${b.lent_to}da`, c: "var(--warn)" } : { e: "📗", t: "Menda bor", c: "var(--money)" };
  if (b.own === "elektron") return { e: "📱", t: "Elektron", c: "var(--money)" };
  if (b.own === "olaman") return { e: "🛒", t: "Sotib olaman", c: "var(--books)" };
  if (b.own === "yoq") return { e: "🚫", t: "Menda yo'q", c: "var(--muted)" };
  return { e: "❔", t: "Belgilanmagan", c: "var(--muted)" };
}

export default function Books({ me, setMe, go }: { me: Me | null; setMe: (m: Me) => void; go: Go }) {
  const { d } = useStore();
  const [rnd, setRnd] = useState(false);
  const [f, setF] = useState<F>(d.books.some((b) => b.status === "oqiyapman") ? "oqiyapman" : "javon");
  const [open, setOpen] = useState<Book | "new" | null>(null);
  const [newPreset, setNewPreset] = useState<{ title?: string; own?: Own; status?: Book["status"] }>({});
  const [page, setPage] = useState<Book | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const year = String(new Date().getFullYear());

  const read = d.books.filter((b) => b.status === "oqidim");
  const mine = d.books.filter(has);
  const toBuy = d.books.filter((b) => b.own === "olaman");
  const unmarked = d.books.filter((b) => !b.own);
  const count: Record<F, number> = {
    oqiyapman: d.books.filter((b) => b.status === "oqiyapman").length,
    javon: mine.length,
    olaman: toBuy.length,
    reja: d.books.filter((b) => b.status === "reja").length,
    oqidim: read.length,
  };

  const addNew = (p: typeof newPreset = {}) => {
    setNewPreset(p);
    setOpen("new");
  };

  return (
    <>
      <div className="ph">
        <div>
          <h1>Kutubxona</h1>
          <p>
            Javonda {mine.length} ta · O&apos;qilgan {read.length} ta · {year}-yilda {read.filter((b) => (b.finished || "").startsWith(year)).length} ta
          </p>
        </div>
      </div>

      <DutyCard go={go} only="book" />

      <ShopCheck onAdd={addNew} onOpen={setOpen} />

      {unmarked.length > 0 && (
        <button className="card own-nudge" onClick={() => setSortOpen(true)}>
          <span style={{ fontSize: 26 }} aria-hidden="true">
            📌
          </span>
          <span style={{ display: "grid", gap: 2, textAlign: "left" }}>
            <b>{unmarked.length} ta kitob belgilanmagan</b>
            <span style={{ fontSize: 13, color: "var(--muted)" }}>Qaysilari sizda bor, qaysilari yo&apos;q — bir martada belgilab chiqing</span>
          </span>
          <span className="pill" style={{ marginLeft: "auto" }}>
            Belgilash →
          </span>
        </button>
      )}

      <ReadingHub me={me} setMe={setMe} />

      <Chips value={f} onChange={setF} options={(Object.keys(LABEL) as F[]).map((s) => ({ v: s, t: `${LABEL[s]} · ${count[s]}` }))} />

      {f === "oqiyapman" && <ReadingList books={d.books.filter((b) => b.status === "oqiyapman")} onOpen={setOpen} onPage={setPage} onAdd={() => addNew({ status: "oqiyapman" })} />}
      {f === "reja" && (
        <>
          {count.reja > 1 && (
            <button className="btn soft block" onClick={() => setRnd(true)}>
              🎲 Keyin nima o&apos;qiy?
            </button>
          )}
          <ReadingList books={d.books.filter((b) => b.status === "reja")} onOpen={setOpen} onPage={setPage} onAdd={() => addNew({ status: "reja" })} />
        </>
      )}
      {f === "javon" && <MyShelf books={mine} onOpen={setOpen} onAdd={() => addNew({ own: "bor", status: "reja" })} />}
      {f === "olaman" && <BuyList toBuy={toBuy} readNotMine={read.filter((b) => b.own === "yoq")} onOpen={setOpen} onAdd={() => addNew({ own: "olaman", status: "reja" })} />}
      {f === "oqidim" && <ReadShelf read={read} onOpen={setOpen} onAdd={() => addNew({ status: "oqidim" })} />}

      <button className="fab" aria-label="Kitob qo'shish" onClick={() => addNew(f === "javon" ? { own: "bor", status: "reja" } : f === "olaman" ? { own: "olaman", status: "reja" } : { status: f === "oqidim" ? "oqidim" : f })} style={{ background: "var(--books)" }}>
        <I.plus />
      </button>
      {open && (
        <BookForm
          initial={open === "new" ? undefined : open}
          defaultStatus={newPreset.status ?? "reja"}
          defaultOwn={newPreset.own}
          defaultTitle={newPreset.title}
          onClose={() => {
            setOpen(null);
            setNewPreset({});
          }}
        />
      )}
      {page && <PageForm book={page} onClose={() => setPage(null)} />}
      {rnd && <RandomPick onClose={() => setRnd(false)} />}
      {sortOpen && <SortSheet onClose={() => setSortOpen(false)} />}
    </>
  );
}

/* ================= Do'konda tekshirish: "Bu kitob menda bormi?" ================= */
function ShopCheck({ onAdd, onOpen }: { onAdd: (p: { title?: string; own?: Own; status?: Book["status"] }) => void; onOpen: (b: Book) => void }) {
  const { d, act } = useStore();
  const [q, setQ] = useState("");
  const nq = norm(q);
  const found = useMemo(() => (nq.length >= 2 ? d.books.filter((b) => matches(b, nq)).slice(0, 8) : []), [d.books, nq]);
  const setOwn = (b: Book, own: Own, msg: string) => act(() => api(`/api/books/${b.id}`, "PATCH", { own }), msg);

  return (
    <div className="card shop" style={{ display: "grid", gap: 10 }}>
      <label htmlFor="shop-q" style={{ fontWeight: 800, fontSize: 16 }}>
        🔍 Bu kitob menda bormi?
      </label>
      <input
        id="shop-q"
        className="search"
        type="search"
        autoComplete="off"
        placeholder="Kitob nomi yoki muallif (lotin yoki kirill)…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        style={{ margin: 0, fontSize: 17 }}
      />
      {nq.length >= 2 &&
        (found.length === 0 ? (
          <div className="verdict none">
            <b>🆕 Bu kitob ro&apos;yxatingizda yo&apos;q</b>
            <span>Sizda ham yo&apos;q, o&apos;qimagansiz ham.</span>
            <div className="acts">
              <button className="btn sm" onClick={() => onAdd({ title: q.trim(), own: "bor", status: "reja" })}>
                ✅ Sotib oldim
              </button>
              <button className="btn sm soft" onClick={() => onAdd({ title: q.trim(), own: "olaman", status: "reja" })}>
                🛒 Sotib olish ro&apos;yxatiga
              </button>
            </div>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {found.map((b) => {
              const v = verdict(b);
              return (
                <div key={b.id} className={`verdict ${v.k}`}>
                  <button className="verdict-head" onClick={() => onOpen(b)}>
                    <BookCover b={b} />
                    <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                      <b style={{ overflowWrap: "anywhere" }}>{b.title}</b>
                      {b.author && <span className="sub">{b.author}</span>}
                    </span>
                  </button>
                  <b className="verdict-t">{v.t}</b>
                  {v.sub && <span>{v.sub}</span>}
                  {v.k !== "have" && (
                    <div className="acts">
                      <button className="btn sm" onClick={() => setOwn(b, "bor", "📗 Javoningizga qo'shildi")}>
                        ✅ Sotib oldim
                      </button>
                      {v.k !== "buy" && (
                        <button className="btn sm soft" onClick={() => setOwn(b, "olaman", "🛒 Sotib olish ro'yxatiga qo'shildi")}>
                          🛒 Ro&apos;yxatga
                        </button>
                      )}
                      {!b.own && (
                        <button className="btn sm soft" onClick={() => setOwn(b, "yoq", "Belgilandi")}>
                          🚫 Menda yo&apos;q
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

function verdict(b: Book): { k: "have" | "buy" | "readnot" | "no" | "unk"; t: string; sub?: string } {
  const readTxt = b.status === "oqidim" ? "O'qigansiz" : b.status === "oqiyapman" ? "Hozir o'qiyapsiz" : "Hali o'qilmagan";
  if (b.own === "bor")
    return { k: "have", t: "✅ Sizda bor — sotib olmang", sub: [readTxt, b.shelf ? `📍 ${b.shelf}` : "", b.lent_to ? `🤝 hozir ${b.lent_to}da` : ""].filter(Boolean).join(" · ") };
  if (b.own === "elektron") return { k: "have", t: "📱 Elektron variantingiz bor", sub: readTxt + " · qog'oz variantini xohlasangiz — oling" };
  if (b.own === "olaman") return { k: "buy", t: "🛒 Sotib olish ro'yxatingizda bor", sub: readTxt };
  if (b.own === "yoq") return { k: b.status === "oqidim" ? "readnot" : "no", t: b.status === "oqidim" ? "📖 O'qigansiz, lekin sizda yo'q" : "🚫 Sizda yo'q", sub: readTxt };
  return { k: "unk", t: "❔ Bor-yo'qligi belgilanmagan", sub: readTxt };
}

/* ================= Javonim — qo'limdagi kitoblar ================= */
function MyShelf({ books, onOpen, onAdd }: { books: Book[]; onOpen: (b: Book) => void; onAdd: () => void }) {
  if (books.length === 0)
    return (
      <div className="card">
        <Empty emoji="🗄️" text="Uyingizdagi kitoblarni shu yerga qo'shing — do'konda bor-yo'qligini bir zumda bilasiz." btn="Kitob qo'shish" onAdd={onAdd} />
      </div>
    );
  const lent = books.filter((b) => b.lent_to);
  const unread = books.filter((b) => b.status !== "oqidim" && !b.lent_to);
  const done = books.filter((b) => b.status === "oqidim" && !b.lent_to);
  return (
    <>
      {lent.length > 0 && <Shelf title="🤝 Berib turilgan" books={lent} onOpen={onOpen} />}
      {unread.length > 0 && <Shelf title="📕 O'qilmagan" books={unread} onOpen={onOpen} />}
      {done.length > 0 && <Shelf title="📗 O'qilgan" books={done} onOpen={onOpen} />}
    </>
  );
}

function Shelf({ title, books, onOpen, badge = true }: { title: string; books: Book[]; onOpen: (b: Book) => void; badge?: boolean }) {
  const { d } = useStore();
  const qc = (id: number) => d.quotes.filter((q) => q.book_id === id).length;
  return (
    <div className="card" style={{ display: "grid", gap: 12 }}>
      <h2 style={{ margin: 0 }}>
        {title}
        <span className="pill">{books.length} ta</span>
      </h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: 14 }}>
        {books.map((b) => {
          const o = ownBadge(b);
          return (
            <button key={b.id} onClick={() => onOpen(b)} style={{ border: 0, background: "none", padding: 0, textAlign: "left", display: "grid", gap: 6, cursor: "pointer", color: "inherit", font: "inherit" }}>
              <BookCover b={b} big />
              <span style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.25, overflowWrap: "anywhere" }}>{b.title}</span>
              {b.author && <span style={{ fontSize: 12, color: "var(--muted)", marginTop: -4 }}>{b.author}</span>}
              {badge && (
                <span style={{ fontSize: 11, fontWeight: 700, color: o.c, marginTop: -2 }}>
                  {o.e} {o.t}
                  {qc(b.id) ? <span style={{ color: "var(--muted)", whiteSpace: "nowrap" }}> · 💬 {qc(b.id)}</span> : null}
                </span>
              )}
              {b.rating ? (
                <span className="stars" aria-label={`${b.rating} yulduz`}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <span key={n} className={n <= (b.rating || 0) ? "on" : ""} style={{ fontSize: 12 }}>
                      ★
                    </span>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ================= Sotib olaman ================= */
function BuyList({ toBuy, readNotMine, onOpen, onAdd }: { toBuy: Book[]; readNotMine: Book[]; onOpen: (b: Book) => void; onAdd: () => void }) {
  const { act, toast } = useStore();
  const setOwn = (b: Book, own: Own, msg: string) => act(() => api(`/api/books/${b.id}`, "PATCH", { own }), msg);
  const copy = async () => {
    const txt = "📚 Sotib olinadigan kitoblar:\n" + toBuy.map((b, i) => `${i + 1}. ${b.title}${b.author ? " — " + b.author : ""}`).join("\n");
    try {
      await navigator.clipboard.writeText(txt);
      toast("Ro'yxat nusxalandi");
    } catch {
      toast("Nusxalab bo'lmadi");
    }
  };
  return (
    <>
      {toBuy.length === 0 ? (
        <div className="card">
          <Empty emoji="🛒" text="Sotib olmoqchi bo'lgan kitoblaringizni yozib qo'ying — do'konga borganda ro'yxat tayyor turadi." btn="Kitob qo'shish" onAdd={onAdd} />
        </div>
      ) : (
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            🛒 Sotib olaman
            <span className="pill">{toBuy.length} ta</span>
            <button className="btn sm soft" style={{ marginLeft: "auto" }} onClick={copy}>
              📋 Nusxalash
            </button>
          </h2>
          {toBuy.map((b) => (
            <div key={b.id} className="buy-row">
              <button className="verdict-head" onClick={() => onOpen(b)}>
                <BookCover b={b} />
                <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                  <b style={{ overflowWrap: "anywhere" }}>{b.title}</b>
                  <span className="sub">{[b.author, b.status === "oqidim" ? "o'qigansiz" : null].filter(Boolean).join(" · ")}</span>
                </span>
              </button>
              <button className="btn sm" onClick={() => setOwn(b, "bor", "📗 Javoningizga qo'shildi")}>
                ✅ Oldim
              </button>
            </div>
          ))}
        </div>
      )}
      {readNotMine.length > 0 && (
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <h2 style={{ margin: 0 }}>
            📖 O&apos;qigansiz, lekin sizda yo&apos;q
            <span className="pill">{readNotMine.length} ta</span>
          </h2>
          <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>Yoqqanlarini javoningizga olishni xohlasangiz — ro&apos;yxatga qo&apos;shing.</p>
          {readNotMine.map((b) => (
            <div key={b.id} className="buy-row">
              <button className="verdict-head" onClick={() => onOpen(b)}>
                <BookCover b={b} />
                <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                  <b style={{ overflowWrap: "anywhere" }}>{b.title}</b>
                  <span className="sub">
                    {b.author}
                    {b.rating ? ` · ${"★".repeat(b.rating)}` : ""}
                  </span>
                </span>
              </button>
              <button className="btn sm soft" onClick={() => setOwn(b, "olaman", "🛒 Ro'yxatga qo'shildi")}>
                🛒 Ro&apos;yxatga
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/* ================= O'qiyapman / O'qimoqchiman ================= */
function ReadingList({ books, onOpen, onPage, onAdd }: { books: Book[]; onOpen: (b: Book) => void; onPage: (b: Book) => void; onAdd: () => void }) {
  if (books.length === 0)
    return (
      <div className="card">
        <Empty emoji="📖" text="Hozircha bo'sh. Kitob qo'shing yoki javoningizdagi o'qilmagan kitobni boshlang." btn="Kitob qo'shish" onAdd={onAdd} />
      </div>
    );
  return (
    <div className="list">
      {books.map((b) => {
        const pct = b.total_pages ? (b.current_page / b.total_pages) * 100 : 0;
        const o = ownBadge(b);
        return (
          <div key={b.id} className="card book" onClick={() => onOpen(b)} style={{ cursor: "pointer" }}>
            <BookCover b={b} />
            <div className="item" style={{ gap: 8 }}>
              <div>
                <h3>{b.title}</h3>
                {(b.author || b.genre) && <div className="sub">{[b.author, b.genre].filter(Boolean).join(" · ")}</div>}
                <div style={{ fontSize: 12, fontWeight: 700, color: o.c, marginTop: 2 }}>
                  {o.e} {o.t}
                </div>
              </div>
              {b.status === "oqiyapman" && (
                <>
                  <Bar pct={pct} color="var(--books)" />
                  <div className="meta">
                    <span className="num">
                      {b.current_page}
                      {b.total_pages ? ` / ${b.total_pages} bet · ${Math.round(pct)}%` : " bet"}
                    </span>
                    {b.started && <span>{sana(b.started)} dan</span>}
                  </div>
                </>
              )}
              {b.status === "reja" && b.total_pages ? <div className="meta">{b.total_pages} bet</div> : null}
              <div className="acts">
                <button
                  className="btn sm soft"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPage(b);
                  }}
                >
                  {b.status === "reja" ? "Boshlash" : "Betni yangilash"}
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ================= O'qiganlarim — yillar bo'yicha ================= */
function ReadShelf({ read, onOpen, onAdd }: { read: Book[]; onOpen: (b: Book) => void; onAdd: () => void }) {
  const [q, setQ] = useState("");
  const [genre, setGenre] = useState("");
  const genres = useMemo(() => [...new Set(read.map((b) => b.genre).filter(Boolean) as string[])].sort(), [read]);
  const groups = useMemo(() => {
    const s = norm(q);
    const list = read.filter((b) => (!genre || b.genre === genre) && (!s || matches(b, s)));
    const g = new Map<string, Book[]>();
    for (const b of list) {
      const y = b.finished ? b.finished.slice(0, 4) : "Sanasiz";
      g.set(y, [...(g.get(y) || []), b]);
    }
    return [...g.entries()].sort((a, b) => (a[0] === "Sanasiz" ? 1 : b[0] === "Sanasiz" ? -1 : b[0].localeCompare(a[0])));
  }, [read, q, genre]);

  if (read.length === 0)
    return (
      <div className="card">
        <Empty emoji="📚" text="O'qigan kitoblaringiz shu yerda to'planadi. Avval o'qiganlaringizni ham qo'shib qo'ying." btn="Kitob qo'shish" onAdd={onAdd} />
      </div>
    );
  return (
    <>
      <YearCard />
      {read.length > 4 && <input className="search" type="search" placeholder="O'qiganlarimdan qidirish…" aria-label="O'qiganlarimdan qidirish" value={q} onChange={(e) => setQ(e.target.value)} />}
      {genres.length > 0 && <Chips value={genre} onChange={setGenre} options={[{ v: "", t: "Hammasi" }, ...genres.map((g) => ({ v: g, t: g }))]} />}
      {groups.length === 0 ? (
        <div className="card">
          <Empty emoji="🔍" text="Hech narsa topilmadi" />
        </div>
      ) : (
        groups.map(([y, books]) => <Shelf key={y} title={y} books={books} onOpen={onOpen} />)
      )}
    </>
  );
}

/* ================= Belgilanmagan kitoblarni tez saralash ================= */
function SortSheet({ onClose }: { onClose: () => void }) {
  const { d, act } = useStore();
  // Ochilgan paytdagi ro'yxat — belgilangan kitob darrov yo'qolib, ro'yxat sakramasligi uchun
  const [ids] = useState(() => d.books.filter((b) => !b.own).map((b) => b.id));
  const books = ids.map((id) => d.books.find((b) => b.id === id)).filter(Boolean) as Book[];
  const left = books.filter((b) => !b.own).length;
  return (
    <Sheet title="Qaysi kitoblar sizda bor?" onClose={onClose}>
      <p style={{ margin: "0 0 12px", color: "var(--muted)", fontSize: 14 }}>{left ? `Yana ${left} ta qoldi` : "Hammasi belgilandi 🎉"}</p>
      <div style={{ display: "grid", gap: 10 }}>
        {books.map((b) => (
          <div key={b.id} className="sort-row">
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <BookCover b={b} />
              <span style={{ display: "grid", gap: 2, minWidth: 0 }}>
                <b style={{ overflowWrap: "anywhere" }}>{b.title}</b>
                <span className="sub">{[b.author, b.status === "oqidim" ? "o'qigansiz" : b.status === "oqiyapman" ? "o'qiyapsiz" : "o'qimoqchisiz"].filter(Boolean).join(" · ")}</span>
              </span>
            </div>
            <div className="own-pick small" role="group" aria-label={`${b.title} — menda bormi`}>
              {OWN_OPTS.map((o) => (
                <button key={o.v} type="button" className={b.own === o.v ? "on" : ""} aria-pressed={b.own === o.v} onClick={() => act(() => api(`/api/books/${b.id}`, "PATCH", { own: o.v }))}>
                  <span aria-hidden="true">{o.e}</span>
                  {o.t}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <button className="btn block" style={{ marginTop: 14 }} onClick={onClose}>
        Tayyor
      </button>
    </Sheet>
  );
}
