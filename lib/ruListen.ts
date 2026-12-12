/**
 * Kunlik listening: matnlar (ru_listen), foydalanuvchi jurnali (ru_listen_log) va Telegram oqimi.
 * Oqim: ovoz (oddiy + sekin) → 3 ta test → yashirin matn va tarjima → diktant → tugadi.
 */
import { getDb } from "./db";
import { isCorrect, almost, type RuItem } from "./ru";
import { logReview } from "./ruRepo";
import { esc, tg } from "./telegram";

export type Listen = {
  id: number;
  day_no: number;
  title: string;
  title_uz: string;
  text: string;
  text_uz: string | null;
  gloss: Record<string, string> | null;
  items: RuItem[];
  dictation: string;
};
export type ListenRow = Listen & { sent_date: string | null; done_at: string | null; quiz_ok: number; quiz_total: number; dict_ok: number | null };

const COLS = "id, day_no, title, title_uz, text, text_uz, gloss, items, dictation";
export const LISTEN_XP = 40;

/** Ovoz fayllari: public/audio/listen/<day_no>-<n|s|d>.mp3 (n — oddiy, s — sekin, d — diktant) */
export const audioUrl = (base: string, l: Pick<Listen, "day_no">, k: "n" | "s" | "d") => `${base}/audio/listen/${l.day_no}-${k}.mp3`;

/** Navbatdagi matn: hali yuborilmaganlarning eng birinchisi */
export async function nextListen(uid: number): Promise<Listen | null> {
  const db = await getDb();
  const r = await db.query(
    `SELECT ${COLS} FROM ru_listen l WHERE NOT EXISTS (SELECT 1 FROM ru_listen_log g WHERE g.user_id=$1 AND g.listen_id=l.id) ORDER BY day_no LIMIT 1`,
    [uid]
  );
  return (r.rows[0] as Listen) ?? null;
}

export async function getListen(id: number): Promise<Listen | null> {
  const db = await getDb();
  return ((await db.query(`SELECT ${COLS} FROM ru_listen WHERE id=$1`, [id])).rows[0] as Listen) ?? null;
}

/** Bugun yuborilgan, lekin tugatilmagan matn (kechki eslatma uchun) */
export async function pendingToday(uid: number, date: string): Promise<Listen | null> {
  const db = await getDb();
  const r = await db.query(
    `SELECT ${COLS.split(", ").map((c) => "l." + c).join(", ")} FROM ru_listen_log g JOIN ru_listen l ON l.id=g.listen_id
     WHERE g.user_id=$1 AND g.sent_date=$2 AND g.done_at IS NULL ORDER BY l.day_no LIMIT 1`,
    [uid, date]
  );
  return (r.rows[0] as Listen) ?? null;
}

export async function sentToday(uid: number, date: string): Promise<boolean> {
  const db = await getDb();
  return !!(await db.query("SELECT 1 FROM ru_listen_log WHERE user_id=$1 AND sent_date=$2", [uid, date])).rowCount;
}

export async function markSent(uid: number, id: number, date: string) {
  const db = await getDb();
  await db.query(
    `INSERT INTO ru_listen_log (user_id, listen_id, sent_date) VALUES ($1,$2,$3) ON CONFLICT (user_id, listen_id) DO NOTHING`,
    [uid, id, date]
  );
}

/** Ilova uchun: yuborilgan (ochilgan) matnlar + navbatdagisi */
export async function listenForApp(uid: number): Promise<ListenRow[]> {
  const db = await getDb();
  const r = await db.query(
    `SELECT ${COLS.split(", ").map((c) => "l." + c).join(", ")}, g.sent_date::text, g.done_at, COALESCE(g.quiz_ok,0) quiz_ok, COALESCE(g.quiz_total,0) quiz_total, g.dict_ok
     FROM ru_listen l LEFT JOIN ru_listen_log g ON g.listen_id=l.id AND g.user_id=$1 ORDER BY l.day_no`,
    [uid]
  );
  const rows = r.rows as ListenRow[];
  const opened = rows.filter((x) => x.sent_date);
  const next = rows.find((x) => !x.sent_date);
  return next ? [...opened, next] : opened;
}

/** Ilovada tugatildi */
export async function finishInApp(uid: number, id: number, ok: number, total: number, date: string) {
  const db = await getDb();
  await db.query(
    `INSERT INTO ru_listen_log (user_id, listen_id, sent_date, quiz_ok, quiz_total, done_at) VALUES ($1,$2,$3,$4,$5,now())
     ON CONFLICT (user_id, listen_id) DO UPDATE SET quiz_ok=GREATEST(ru_listen_log.quiz_ok, $4), quiz_total=GREATEST(ru_listen_log.quiz_total, $5),
       done_at=COALESCE(ru_listen_log.done_at, now()), await_dict=0`,
    [uid, id, date, ok, total]
  );
}

/* ============================== Telegram ============================== */

async function sendAudio(chat: number, url: string, caption: string) {
  const r = await tg("sendVoice", { chat_id: chat, voice: url, caption, parse_mode: "HTML" });
  if (!r.ok) await tg("sendAudio", { chat_id: chat, audio: url, caption, parse_mode: "HTML", title: caption.replace(/<[^>]+>/g, "") });
  return r.ok;
}

/** 1-bosqich: ovoz. Matn yo'q — faqat tinglash */
export async function sendListen(uid: number, chat: number, base: string, l: Listen, date: string, total: number) {
  await markSent(uid, l.id, date);
  const ok = await tg("sendMessage", {
    chat_id: chat,
    parse_mode: "HTML",
    text:
      `🎧 <b>Kunlik listening · ${l.day_no}/${total}</b>\n<b>${esc(l.title)}</b> — ${esc(l.title_uz)}\n\n` +
      `1️⃣ Avval <b>faqat tinglang</b> — 2–3 marta. Matn keyin chiqadi.\n` +
      `Tushunmasangiz — 🐢 sekin variantini tinglang.`,
  });
  if (!ok.ok) return false;
  await sendAudio(chat, audioUrl(base, l, "n"), "▶️ Oddiy tezlik");
  await sendAudio(chat, audioUrl(base, l, "s"), "🐢 Sekin");
  await tg("sendMessage", {
    chat_id: chat,
    text: "Tingladingizmi? 👇",
    reply_markup: { inline_keyboard: [[{ text: "✅ Tingladim — savollarga", callback_data: `ls:q:${l.id}` }], [{ text: "📱 Ilovada ishlash", web_app: { url: base + "/#rus" } }]] },
  });
  return true;
}

/** 2-bosqich: testlar, keyin yashirin matn va tarjima */
export async function sendQuiz(uid: number, chat: number, l: Listen) {
  const db = await getDb();
  const qs = l.items.filter((x): x is Extract<RuItem, { type: "choice" }> => x.type === "choice");
  await db.query("UPDATE ru_listen_log SET quiz_total=$3, quiz_ok=0 WHERE user_id=$1 AND listen_id=$2", [uid, l.id, qs.length]);
  await tg("sendMessage", { chat_id: chat, text: "2️⃣ Eshitganingiz bo'yicha 3 ta savol:" });
  for (const q of qs) {
    // Variantlarni aralashtiramiz (to'g'ri javob doim birinchi bo'lmasin)
    const order = q.options.map((o, i) => ({ o, i })).sort(() => Math.random() - 0.5);
    const correct = order.findIndex((x) => x.i === q.answer);
    const r = (await tg("sendPoll", {
      chat_id: chat,
      question: q.q.slice(0, 300),
      options: order.map((x) => ({ text: x.o.slice(0, 100) })),
      type: "quiz",
      correct_option_id: correct,
      is_anonymous: false,
      explanation: q.explain?.slice(0, 200),
    })) as { ok: boolean; result?: { poll?: { id: string } } };
    if (r.ok && r.result?.poll?.id) {
      await db.query("INSERT INTO ru_listen_polls (poll_id, user_id, listen_id, correct) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [r.result.poll.id, uid, l.id, correct]);
    }
  }
  await db.query("DELETE FROM ru_listen_polls WHERE created_at < now() - interval '7 days'");
  await tg("sendMessage", {
    chat_id: chat,
    parse_mode: "HTML",
    text:
      `3️⃣ Endi <b>matnni ko'rib</b>, yana bir marta tinglang (bosing — ochiladi):\n\n<tg-spoiler>${esc(l.text)}</tg-spoiler>\n\n` +
      (l.text_uz ? `🇺🇿 Tarjima:\n<tg-spoiler>${esc(l.text_uz)}</tg-spoiler>` : ""),
    reply_markup: { inline_keyboard: [[{ text: "✍️ Diktantga o'tish", callback_data: `ls:d:${l.id}` }]] },
  });
}

/** Test javobi: true — bu listening testi edi */
export async function answerListenPoll(pollId: string, uid: number, option: number): Promise<boolean> {
  const db = await getDb();
  const p = (await db.query("DELETE FROM ru_listen_polls WHERE poll_id=$1 AND user_id=$2 RETURNING listen_id, correct", [pollId, uid])).rows[0];
  if (!p) return false;
  if (Number(p.correct) === option) await db.query("UPDATE ru_listen_log SET quiz_ok=quiz_ok+1 WHERE user_id=$1 AND listen_id=$2", [uid, p.listen_id]);
  return true;
}

/** 4-bosqich: diktant — keyingi ruscha xabar javob sifatida tekshiriladi */
export async function sendDictation(uid: number, chat: number, base: string, l: Listen) {
  const db = await getDb();
  await db.query("UPDATE ru_listen_log SET await_dict=0 WHERE user_id=$1", [uid]);
  await db.query("UPDATE ru_listen_log SET await_dict=1 WHERE user_id=$1 AND listen_id=$2", [uid, l.id]);
  await sendAudio(chat, audioUrl(base, l, "d"), "4️⃣ <b>Diktant</b>: eshiting va gapni <b>ruscha</b> yozib yuboring ✍️");
  await tg("sendMessage", {
    chat_id: chat,
    text: "Rus klaviaturasi bo'lmasa — ilovada yozing yoki «o'tkazib yuborish»ni bosing.",
    reply_markup: { inline_keyboard: [[{ text: "⏭ O'tkazib yuborish", callback_data: `ls:s:${l.id}` }]] },
  });
}

/** Diktant kutilayotgan matn (faqat bugun yoki kecha yuborilganlar) */
export async function awaitingDictation(uid: number): Promise<Listen | null> {
  const db = await getDb();
  const r = await db.query(
    `SELECT ${COLS.split(", ").map((c) => "l." + c).join(", ")} FROM ru_listen_log g JOIN ru_listen l ON l.id=g.listen_id
     WHERE g.user_id=$1 AND g.await_dict=1 AND g.sent_at > now() - interval '36 hours' LIMIT 1`,
    [uid]
  );
  return (r.rows[0] as Listen) ?? null;
}

/** Diktantni tekshirish va listeningni yakunlash */
export async function checkDictation(uid: number, chat: number, l: Listen, given: string | null, date: string, appUrl: string) {
  const db = await getDb();
  const ok = given != null && isCorrect(given, l.dictation);
  const near = given != null && !ok && almost(given, l.dictation);
  const log = (
    await db.query(
      `UPDATE ru_listen_log SET await_dict=0, dict_ok=$3, done_at=COALESCE(done_at, now()) WHERE user_id=$1 AND listen_id=$2
       RETURNING quiz_ok, quiz_total`,
      [uid, l.id, given == null ? null : ok ? 1 : 0]
    )
  ).rows[0] ?? { quiz_ok: 0, quiz_total: 0 };
  const total = Number(log.quiz_total) + 1;
  const right = Number(log.quiz_ok) + (ok ? 1 : 0);
  await logReview(uid, date, total, right);
  await db.query(
    `INSERT INTO ru_log (user_id, date, xp) VALUES ($1,$2,$3) ON CONFLICT (user_id, date) DO UPDATE SET xp = ru_log.xp + $3`,
    [uid, date, LISTEN_XP + right * 5]
  );
  const head = given == null ? "⏭ Diktant o'tkazib yuborildi." : ok ? "✅ <b>To'g'ri!</b> Barakalla!" : near ? "🟡 <b>Deyarli!</b> Bitta harf xato." : "❌ Xato bor.";
  await tg("sendMessage", {
    chat_id: chat,
    parse_mode: "HTML",
    text:
      `${head}\nTo'g'ri yozilishi: <b>${esc(l.dictation)}</b>\n\n` +
      `🎉 Bugungi listening tugadi!\nTestlar: ${log.quiz_ok}/${log.quiz_total} · +${LISTEN_XP + right * 5} XP\n` +
      `Ertaga ${"soat 10:00"} da yangi matn keladi. Xohlasangiz, hozir ilovada so'zlarni takrorlang 👇`,
    reply_markup: { inline_keyboard: [[{ text: "🔁 Ilovada takrorlash", web_app: { url: appUrl + "/#rus" } }]] },
  });
}

export async function listenTotal(): Promise<number> {
  const db = await getDb();
  return Number((await db.query("SELECT count(*)::int n FROM ru_listen")).rows[0].n);
}
