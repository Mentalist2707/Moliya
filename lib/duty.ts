import { getDb } from "./db";
import { addQuranPages, logReading } from "./repo";
import { qAdvance, qLabel, qRange, ayahAt, SURAHS, Q_TOTAL } from "./quranPlan";
import type { Chapter, Parsed } from "./bookText";
import { tg } from "./telegram";

/**
 * Kunlik majburiyat: Qur'on (yarim bet) va kitob (kunlik bo'lak).
 * Boshlanmaguncha bot har daqiqada eslatadi. O'tkazib yuborilgan kun to'planmaydi —
 * ertasiga xuddi shu bo'lak chiqadi, shuning uchun kunlik me'yor doim bir xil.
 */
export type Kind = "quran" | "book";
export type Duty = {
  user_id: number;
  kind: Kind;
  active: number;
  at: string; // eslatma boshlanishi HH:MM
  until: string; // tugashi
  amount: number; // quran: yarim betlar; book: kuniga belgi (matn) / bet (qog'oz) yoki boblar soni
  mode: "days" | "chapter";
  days: number | null;
  book_id: number | null;
};
export type Portion = { from: number; to: number; label: string; book_id?: number };
type BookFile = { id: number; book_id: number; title: string; total_pages: number | null; current_page: number; lens: number[] | null; scan: boolean; chapters: Chapter[]; pos: number };

export const DEFAULTS: Record<Kind, Omit<Duty, "user_id">> = {
  quran: { kind: "quran", active: 0, at: "20:00", until: "23:00", amount: 1, mode: "days", days: null, book_id: null },
  book: { kind: "book", active: 0, at: "21:00", until: "23:00", amount: 0, mode: "days", days: 30, book_id: null },
};

export async function getDuties(uid: number): Promise<Record<Kind, Duty>> {
  const rows = (await (await getDb()).query("SELECT * FROM duties WHERE user_id=$1", [uid])).rows;
  const pick = (k: Kind): Duty => {
    const r = rows.find((x) => x.kind === k);
    return r ? { ...r, user_id: uid, amount: Number(r.amount), book_id: r.book_id ? Number(r.book_id) : null } : { user_id: uid, ...DEFAULTS[k] };
  };
  return { quran: pick("quran"), book: pick("book") };
}

const sum = (l: number[], a: number, b: number) => {
  let n = 0;
  for (let i = a; i < b; i++) n += l[i];
  return n;
};
const units = (f: BookFile) => (f.lens ? f.lens.length : f.total_pages || 0);

export async function getBookFile(uid: number, bookId: number): Promise<BookFile | null> {
  const r = (
    await (await getDb()).query(
      `SELECT b.id AS book_id, b.title, b.total_pages, b.current_page, f.id, f.lens, f.chapters, f.pos, (f.lens IS NOT NULL AND f.paras IS NULL) AS scan
       FROM books b LEFT JOIN book_files f ON f.book_id=b.id AND f.user_id=b.user_id WHERE b.id=$1 AND b.user_id=$2`,
      [bookId, uid]
    )
  ).rows[0];
  if (!r) return null;
  const paper = !r.lens;
  return { ...r, id: Number(r.id || 0), book_id: Number(r.book_id), chapters: r.chapters || [], pos: paper ? Number(r.current_page || 0) : Number(r.pos || 0) };
}

/** Matn o'rnidan qog'oz kitobdagi taxminiy bet */
export function pageOf(f: BookFile, pos: number): number {
  if (!f.lens) return pos;
  if (f.scan) return pos;
  const total = sum(f.lens, 0, f.lens.length);
  return Math.round((sum(f.lens, 0, pos) / Math.max(1, total)) * (f.total_pages || Math.ceil(total / 1600)));
}

export function bookPortion(f: BookFile, d: Duty): Portion | null {
  const n = units(f);
  const from = f.pos;
  if (!n || from >= n) return null;
  let to = from;
  if (d.mode === "chapter" && f.chapters.length) {
    for (let k = 0; k < Math.max(1, d.amount); k++) {
      const c = f.chapters.find((x) => to >= x.s && to < x.e) ?? f.chapters.find((x) => x.s > to);
      if (!c) break;
      to = c.e;
    }
    if (to === from) to = n;
  } else if (f.lens) {
    const want = d.amount || 16000;
    let c = 0;
    while (to < n && (c === 0 || c + f.lens[to] / 2 <= want)) c += f.lens[to++];
    // Oxirida juda kichik qoldiq qolmasin
    if (sum(f.lens, to, n) < want * 0.25) to = n;
  } else to = Math.min(n, from + Math.max(1, Math.round(d.amount || 10)));
  to = Math.min(to, n);
  const ch = f.chapters.filter((c) => c.s < to && c.e > from);
  const p1 = pageOf(f, from) + 1;
  const p2 = Math.max(p1, pageOf(f, to));
  const name = ch.length ? (ch.length === 1 ? ch[0].t : `${ch[0].t} → ${ch[ch.length - 1].t}`) : "";
  return { from, to, book_id: f.book_id, label: `${name ? name + " · " : ""}${f.lens && !f.scan ? "≈ " : ""}${p1}${p2 > p1 ? "–" + p2 : ""}-bet` };
}

/** Kun bo'yicha rejani hisoblash: N kunda tugatish → kunlik miqdor */
export function amountForDays(f: BookFile, days: number): number {
  const n = units(f);
  if (f.lens) return Math.ceil(sum(f.lens, f.pos, n) / days);
  return Math.max(1, Math.ceil((n - f.pos) / days));
}

async function computePortion(d: Duty): Promise<Portion | null> {
  if (d.kind === "quran") {
    const r = (await (await getDb()).query("SELECT page FROM quran WHERE user_id=$1", [d.user_id])).rows[0];
    const from = Math.min(Q_TOTAL - 0.5, Number(r?.page || 0));
    const to = qAdvance(from, Math.max(1, d.amount));
    return { from, to, label: qLabel(from, to) };
  }
  if (!d.book_id) return null;
  const f = await getBookFile(d.user_id, d.book_id);
  return f ? bookPortion(f, d) : null;
}

export type Day = { kind: Kind; date: string; portion: Portion; started_at: string | null; done_at: string | null; nags: number; msg_id: number | null; extra?: Portion | null };

/** Bugungi bo'lak. Boshlanmagan bo'lsa joriy o'ringa qarab yangilanib turadi. */
export async function ensureDay(d: Duty, date: string): Promise<Day | null> {
  const db = await getDb();
  const cur = (await db.query("SELECT * FROM duty_days WHERE user_id=$1 AND kind=$2 AND date=$3", [d.user_id, d.kind, date])).rows[0] as Day | undefined;
  if (cur?.started_at || cur?.done_at) return cur;
  const p = await computePortion(d);
  if (!p) return null;
  if (cur && JSON.stringify([cur.portion.from, cur.portion.to, cur.portion.label, cur.portion.book_id]) === JSON.stringify([p.from, p.to, p.label, p.book_id])) return cur;
  return (
    await db.query(
      `INSERT INTO duty_days (user_id, kind, date, portion) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, kind, date) DO UPDATE SET portion = CASE WHEN duty_days.started_at IS NULL THEN EXCLUDED.portion ELSE duty_days.portion END RETURNING *`,
      [d.user_id, d.kind, date, JSON.stringify(p)]
    )
  ).rows[0];
}

/** O'qish oynasi ochildi — eslatmalar to'xtaydi */
export async function startDuty(uid: number, kind: Kind, date: string): Promise<Day> {
  const d = (await getDuties(uid))[kind];
  const day = await ensureDay(d, date);
  if (!day) throw new Error(kind === "book" ? "Avval kitob rejasini tanlang" : "Bo'lak topilmadi");
  if (day.started_at) return day;
  const db = await getDb();
  await db.query("UPDATE duty_days SET started_at=now() WHERE user_id=$1 AND kind=$2 AND date=$3 AND started_at IS NULL", [uid, kind, date]);
  return { ...day, started_at: new Date().toISOString() };
}

/** Oxirgi eslatma xabarini chatdan olib tashlash */
export async function clearNag(uid: number, kind: Kind, date: string) {
  const r = (await (await getDb()).query("WITH o AS (SELECT msg_id FROM duty_days WHERE user_id=$1 AND kind=$2 AND date=$3) UPDATE duty_days SET msg_id=NULL WHERE user_id=$1 AND kind=$2 AND date=$3 RETURNING (SELECT msg_id FROM o) AS id", [uid, kind, date])).rows[0];
  if (r?.id) await tg("deleteMessage", { chat_id: uid, message_id: Number(r.id) });
}

/** Bugungi me'yor bajarilgach yana bir bo'lak ochish. Ertangi me'yor o'sha yetgan joydan davom etadi. */
export async function moreDuty(uid: number, kind: Kind, date: string) {
  const day = await ensureDay((await getDuties(uid))[kind], date);
  if (!day?.done_at) throw new Error("Avval bugungi me'yorni tugating");
  if (day.extra) return;
  const p = await computePortion((await getDuties(uid))[kind]);
  if (!p) throw new Error("Kitob tugagan. Keyingi kitobni tanlang");
  await (await getDb()).query("UPDATE duty_days SET extra=$4 WHERE user_id=$1 AND kind=$2 AND date=$3 AND extra IS NULL", [uid, kind, date, JSON.stringify(p)]);
}

/** from — ekrandagi bo'lak boshi: eski oynadan ikki marta bosilsa, boshqa bo'lak belgilanib ketmaydi */
export async function finishDuty(uid: number, kind: Kind, date: string, from?: number) {
  const db = await getDb();
  const r = (
    await db.query("UPDATE duty_days SET done_at=now(), started_at=COALESCE(started_at, now()) WHERE user_id=$1 AND kind=$2 AND date=$3 AND done_at IS NULL RETURNING portion", [uid, kind, date])
  ).rows[0];
  if (!r) {
    const x = (
      await db.query(
        `WITH o AS (SELECT extra FROM duty_days WHERE user_id=$1 AND kind=$2 AND date=$3 FOR UPDATE)
         UPDATE duty_days d SET extra=NULL FROM o WHERE d.user_id=$1 AND d.kind=$2 AND d.date=$3 AND o.extra IS NOT NULL AND (o.extra->>'from')::float8=$4::float8 RETURNING o.extra`,
        [uid, kind, date, from ?? -1]
      )
    ).rows[0];
    if (!x) return { already: true, finished: false };
    try {
      return await applyProgress(uid, kind, x.extra as Portion, date);
    } catch (e) {
      await db.query("UPDATE duty_days SET extra=$4 WHERE user_id=$1 AND kind=$2 AND date=$3", [uid, kind, date, JSON.stringify(x.extra)]);
      throw e;
    }
  }
  try {
    return await applyProgress(uid, kind, r.portion as Portion, date);
  } catch (e) {
    await db.query("UPDATE duty_days SET done_at=NULL WHERE user_id=$1 AND kind=$2 AND date=$3", [uid, kind, date]);
    throw e;
  }
}

async function applyProgress(uid: number, kind: Kind, p: Portion, date: string) {
  const db = await getDb();
  if (kind === "quran") {
    const cur = Number((await db.query("SELECT page FROM quran WHERE user_id=$1", [uid])).rows[0]?.page || 0);
    // Bo'lak oralig'ida qo'lda (/quron) allaqachon belgilangan bo'lsa ikki marta qo'shilmaydi
    if (cur >= p.from && p.to > cur) return { already: false, finished: (await addQuranPages(uid, date, p.to - cur)).finished };
    return { already: false, finished: false };
  }
  const f = await getBookFile(uid, p.book_id!);
  if (!f) return { already: false, finished: false };
  const n = units(f);
  const end = p.to >= n;
  if (f.lens) {
    await db.query("UPDATE book_files SET pos=GREATEST(pos,$1) WHERE id=$2", [p.to, f.id]);
    if (!f.total_pages) await db.query("UPDATE books SET total_pages=$1 WHERE id=$2 AND user_id=$3", [(f.total_pages = pageOf(f, n)), f.book_id, uid]);
  }
  const total = f.total_pages || 0;
  const page = end ? total : Math.min(Math.max(total - 1, 1), Math.max(pageOf(f, p.to), Number(f.current_page) + 1));
  const l = await logReading(uid, f.book_id, page, 0, date);
  return { already: false, finished: l.finished };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export async function saveDuty(uid: number, b: Record<string, unknown>, date: string) {
  const kind = b.kind === "book" ? "book" : "quran";
  const d = { ...(await getDuties(uid))[kind] };
  const db = await getDb();
  if (typeof b.active === "boolean") d.active = b.active ? 1 : 0;
  if (typeof b.at === "string" && HHMM.test(b.at)) d.at = b.at;
  if (typeof b.until === "string" && HHMM.test(b.until)) d.until = b.until;
  if (d.until <= d.at) throw new Error("Tugash vaqti boshlanishidan keyin bo'lsin");
  if (kind === "quran") {
    if ([1, 2, 4].includes(Number(b.amount))) d.amount = Number(b.amount);
  } else {
    if (b.book_id !== undefined) d.book_id = Number(b.book_id) || null;
    if (b.mode === "days" || b.mode === "chapter") d.mode = b.mode;
    if (d.active && !d.book_id) throw new Error("Kitobni tanlang");
    if (d.book_id) {
      const f = await getBookFile(uid, d.book_id);
      if (!f) throw new Error("Kitob topilmadi");
      if (!f.lens && !f.total_pages) throw new Error("Kitobning necha betligini yozing yoki faylini botga yuboring");
      if (b.pos !== undefined && Number.isInteger(Number(b.pos)) && Number(b.pos) >= 0 && Number(b.pos) < units(f)) {
        f.pos = Number(b.pos);
        if (f.lens) await db.query("UPDATE book_files SET pos=$1 WHERE id=$2", [f.pos, f.id]);
        else await db.query("UPDATE books SET current_page=$1 WHERE id=$2 AND user_id=$3", [f.pos, f.book_id, uid]);
      }
      if (d.mode === "chapter") {
        if (!f.chapters.length) throw new Error("Bu kitobda boblar kiritilmagan");
        d.amount = [1, 2, 3].includes(Number(b.amount)) ? Number(b.amount) : 1;
      } else if (b.days !== undefined || !d.amount || b.pos !== undefined || b.book_id !== undefined) {
        const n = Math.trunc(Number(b.days ?? d.days ?? 30));
        if (!(n >= 1 && n <= 730)) throw new Error("Kunlar soni 1 dan 730 gacha bo'lsin");
        d.days = n;
        d.amount = amountForDays(f, n);
      }
    }
  }
  await db.query(
    `INSERT INTO duties (user_id, kind, active, at, until, amount, mode, days, book_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (user_id, kind) DO UPDATE SET active=$3, at=$4, until=$5, amount=$6, mode=$7, days=$8, book_id=$9`,
    [uid, kind, d.active, d.at, d.until, d.amount, d.mode, d.days, d.book_id]
  );
  // Reja o'zgarsa, bugungi hali tugatilmagan bo'lak yangidan hisoblanadi
  if (["book_id", "mode", "days", "pos", "amount"].some((k) => b[k] !== undefined)) await db.query("UPDATE duty_days SET extra=NULL, started_at=CASE WHEN done_at IS NULL THEN NULL ELSE started_at END WHERE user_id=$1 AND kind=$2 AND date=$3", [uid, kind, date]);
}

export async function dutyOverview(uid: number, date: string) {
  const db = await getDb();
  const duties = await getDuties(uid);
  const log = (await db.query("SELECT kind, date::text AS date FROM duty_days WHERE user_id=$1 AND done_at IS NOT NULL AND date > $2::date - 400 ORDER BY date DESC", [uid, date])).rows as { kind: Kind; date: string }[];
  const one = async (k: Kind) => {
    const set = new Set(log.filter((l) => l.kind === k).map((l) => l.date.slice(0, 10)));
    const back = (n: number) => new Date(Date.parse(date + "T00:00:00Z") - n * 86400000).toISOString().slice(0, 10);
    let streak = 0;
    for (let i = set.has(date) ? 0 : 1; set.has(back(i)); i++) streak++;
    const day = duties[k].active ? await ensureDay(duties[k], date) : null;
    return { ...duties[k], today: day && { label: day.portion.label, started: !!day.started_at, done: !!day.done_at }, streak, week: Array.from({ length: 14 }, (_, i) => set.has(back(13 - i))) };
  };
  const files = (
    await db.query(
      `SELECT b.id, b.title, b.total_pages, b.current_page, f.pos, f.chapters, (f.lens IS NOT NULL) AS has_text, (f.lens IS NOT NULL AND f.paras IS NULL) AS scan, array_length(f.lens,1) AS n
       FROM books b LEFT JOIN book_files f ON f.book_id=b.id AND f.user_id=b.user_id WHERE b.user_id=$1 AND b.status<>'oqidim' ORDER BY (b.status='oqiyapman') DESC, b.id`,
      [uid]
    )
  ).rows.map((r) => ({ id: Number(r.id), title: r.title, total: r.total_pages, has_text: !!r.has_text, scan: !!r.scan, chapters: r.chapters || [], pos: r.has_text ? Number(r.pos) : Number(r.current_page || 0), units: r.has_text ? Number(r.n) : Number(r.total_pages || 0) }));
  return { quran: await one("quran"), book: await one("book"), books: files };
}

/** O'qish oynasi uchun mazmun */
export async function readPortion(uid: number, kind: Kind, date: string) {
  const day = await startDuty(uid, kind, date);
  const p = day.extra ?? day.portion;
  const key = `${kind}:${p.book_id ?? ""}:${p.from}`;
  const mark = (await (await getDb()).query("SELECT mark FROM duties WHERE user_id=$1 AND kind=$2", [uid, kind])).rows[0]?.mark as { key: string; i: number } | null;
  const base = { mark: mark?.key === key ? mark.i : null, book_id: p.book_id ?? null, kind, label: p.label, from: p.from, extra: !!day.extra, done: !!day.done_at && !day.extra, key };
  if (kind === "quran") {
    const TEXT = (await import("./data/quran-text.json")).default as string[];
    const [a, b] = qRange(p.from, p.to);
    const ayahs = Array.from({ length: b - a + 1 }, (_, i) => ({ ...ayahAt(a + i), ar: TEXT[a + i - 1] }));
    const uz = await uzMeaning(Math.floor(p.from) + 1, Math.ceil(p.to));
    return { ...base, ayahs: ayahs.map((x) => ({ ...x, name: SURAHS[x.s - 1], uz: uz.get(`${x.s}:${x.a}`) ?? null })) };
  }
  const f = await getBookFile(uid, p.book_id!);
  const heads = Object.fromEntries((f?.chapters || []).filter((c) => c.s >= p.from && c.s < p.to).map((c) => [c.s - p.from, c.t]));
  if (f?.scan) {
    const pages = (await (await getDb()).query("SELECT n, w, h FROM book_pages WHERE file_id=$1 AND n>$2 AND n<=$3 AND h>0 ORDER BY n", [f.id, p.from, p.to])).rows;
    return { ...base, title: f.title, file: f.id, pages };
  }
  const paras = f?.lens ? ((await (await getDb()).query("SELECT paras[$1:$2] AS p FROM book_files WHERE id=$3 AND user_id=$4", [p.from + 1, p.to, f.id, uid])).rows[0]?.p as string[]) : null;
  const span = f?.lens ? [pageOf(f, p.from) + 1, Math.max(pageOf(f, p.from) + 1, pageOf(f, p.to))] : null;
  return { ...base, title: f?.title, paras, heads, span };
}

/** "Shu yerda qoldim" belgisi: boshqa telefonda ham shu joydan ochiladi */
export async function saveMark(uid: number, kind: Kind, key: string, i: number | null) {
  await (await getDb()).query("UPDATE duties SET mark=$3 WHERE user_id=$1 AND kind=$2", [uid, kind, i === null ? null : JSON.stringify({ key: key.slice(0, 60), i })]);
}

/** Oyatlar ma'nosi (Shayx Muhammad Sodiq Muhammad Yusuf, alquran.cloud). Ishlamasa — faqat arabcha matn. */
async function uzMeaning(p1: number, p2: number) {
  const m = new Map<string, string>();
  await Promise.all(
    Array.from({ length: p2 - p1 + 1 }, async (_, i) => {
      try {
        const r = await fetch(`https://api.alquran.cloud/v1/page/${p1 + i}/uz.sodik`, { signal: AbortSignal.timeout(5000), cache: "force-cache", next: { revalidate: 30 * 86400 } });
        if (!r.ok) return;
        const j = (await r.json()) as { data?: { ayahs?: { text: string; numberInSurah: number; surah: { number: number } }[] } };
        for (const a of j.data?.ayahs || []) m.set(`${a.surah.number}:${a.numberInSurah}`, a.text);
      } catch (e) {
        console.error("[quran] ma'no:", (e as Error).message);
      }
    })
  );
  return m;
}

/* ---------- Kitob fayllari ---------- */
export async function saveBookFile(uid: number, p: Parsed, name: string): Promise<number> {
  const db = await getDb();
  await db.query("DELETE FROM book_files WHERE user_id=$1 AND book_id IS NULL", [uid]);
  if (p.scan) {
    const n = p.scan.pages;
    const id = Number(
      (await db.query("INSERT INTO book_files (user_id, name, lens) VALUES ($1,$2,$3) RETURNING id", [uid, name.replace(/\.[^.]+$/, "").replace(/_/g, " ").replace(/\s*\be kutubxona\b/i, "").trim().slice(0, 200), Array(n).fill(1)])).rows[0].id
    );
    try {
      for (let i = 1; i <= n; ) {
        const batch: { n: number; w: number; h: number; png: Buffer }[] = [];
        for (let k = 0; k < 12 && i <= n; k++, i++) batch.push({ n: i, ...(await p.scan.page(i)) });
        await db.query("INSERT INTO book_pages (file_id, n, w, h, img) SELECT $1, * FROM unnest($2::int[], $3::int[], $4::int[], $5::bytea[])", [id, batch.map((b) => b.n), batch.map((b) => b.w), batch.map((b) => b.h), batch.map((b) => b.png)]);
      }
    } catch (e) {
      await db.query("DELETE FROM book_files WHERE id=$1", [id]);
      throw e;
    }
    return id;
  }
  // Postgres matnida NUL belgisi bo'lmaydi
  const paras = p.paras.map((x) => x.replace(/\u0000/g, ""));
  const r = await db.query("INSERT INTO book_files (user_id, name, author, paras, lens, chapters) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [
    uid,
    (p.title || name.replace(/\.[^.]+$/, "")).slice(0, 200),
    p.author?.slice(0, 200) ?? null,
    paras,
    paras.map((x) => x.length),
    JSON.stringify(p.chapters),
  ]);
  return Number(r.rows[0].id);
}

/** Faylni kitobga biriktirish (bookId=0 — yangi kitob). O'qilgan betga qarab o'rni taxminlanadi. */
export async function attachFile(uid: number, fileId: number, bookId: number) {
  const db = await getDb();
  const f = (await db.query("SELECT id, name, author, lens, chapters, (paras IS NULL) AS scan FROM book_files WHERE id=$1 AND user_id=$2 AND book_id IS NULL", [fileId, uid])).rows[0];
  if (!f) throw new Error("Fayl topilmadi — qaytadan yuboring");
  const lens = f.lens as number[];
  const chars = sum(lens, 0, lens.length);
  const pages = f.scan ? lens.length : Math.ceil(chars / 1600);
  let b: { id: number; title: string; total_pages: number | null; current_page: number };
  if (bookId) {
    b = (await db.query("SELECT id, title, total_pages, current_page FROM books WHERE id=$1 AND user_id=$2", [bookId, uid])).rows[0];
    if (!b) throw new Error("Kitob topilmadi");
  } else
    b = (
      await db.query("INSERT INTO books (user_id, title, author, status, own, total_pages, current_page) VALUES ($1,$2,$3,'reja','elektron',$4,0) RETURNING id, title, total_pages, current_page", [
        uid,
        f.name,
        f.author,
        pages,
      ])
    ).rows[0];
  const total = (!f.scan && b.total_pages) || pages; // skanerda bet soni faylniki bo'ladi
  let pos = 0;
  const was = b.total_pages || total;
  const target = (Math.min(b.current_page || 0, was) / was) * chars;
  if (b.total_pages !== total) await db.query("UPDATE books SET total_pages=$1, current_page=LEAST($3,$1) WHERE id=$2", [total, b.id, f.scan ? Math.round(target) : b.current_page || 0]);
  for (let c = 0; pos < lens.length - 1 && c + lens[pos] / 2 <= target; pos++) c += lens[pos];
  await db.query("DELETE FROM book_files WHERE user_id=$1 AND book_id=$2", [uid, b.id]);
  await db.query("UPDATE book_files SET book_id=$1, pos=$2 WHERE id=$3", [b.id, pos, fileId]);
  return { id: Number(b.id), title: b.title, page: Number(b.current_page || 0), total, chapters: f.chapters as Chapter[], pos };
}

/** Qog'oz kitob: boblarni betlari bilan qo'lda kiritish ("1-bob 7-25") */
export async function savePaperChapters(uid: number, bookId: number, text: string) {
  const f = await getBookFile(uid, bookId);
  if (!f) throw new Error("Kitob topilmadi");
  if (f.lens && !f.scan) throw new Error("Bu kitobning matni yuklangan — boblar fayldan olingan");
  const rows = text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 300).map((l) => {
    const m = l.match(/^(.*?)[\s:,(]*(\d{1,4})\s*[-–—]\s*(\d{1,4})\)?\s*(?:bet(?:lar)?)?\.?$/i);
    if (!m || Number(m[3]) < Number(m[2])) throw new Error(`Tushunarsiz qator: «${l}». Namuna: 1-bob 7-25`);
    return { t: m[1].trim() || "Bob", s: Number(m[2]) - 1, e: Number(m[3]) };
  });
  rows.sort((a, b) => a.s - b.s);
  const db = await getDb();
  if (f.scan) {
    await db.query("UPDATE book_files SET chapters=$1 WHERE id=$2", [JSON.stringify(rows), f.id]);
    return;
  }
  await db.query("DELETE FROM book_files WHERE user_id=$1 AND book_id=$2 AND lens IS NULL", [uid, bookId]);
  if (rows.length) await db.query("INSERT INTO book_files (user_id, book_id, name, chapters) VALUES ($1,$2,$3,$4)", [uid, bookId, f.title, JSON.stringify(rows)]);
}
