import { after, NextResponse } from "next/server";
import { addPagesToCurrent, addQuranPages, getUser, readingStreak, insert, setDigest, setFast, setPrayed, updateSettings, upsertUser } from "@/lib/repo";
import { getDayTimes, PRAYER_NAMES } from "@/lib/prayer";
import { cryptoSection, invalidatePlan } from "@/lib/scheduler";
import { isAllowed } from "@/lib/auth";
import { checkBudget } from "@/lib/budget";
import { parseQuickTx } from "@/lib/categories";
import { appUrl, esc, openAppButton, som, tg, todayIn } from "@/lib/telegram";
import { addWords, answerPoll, pickQuizWords, refundAi, ruEnabled, ruStatus, savePack, savePoll, useAi } from "@/lib/ruRepo";
import { packFromImages } from "@/lib/ruAi";
import { getDb } from "@/lib/db";
import { bookMatches, norm } from "@/lib/bookMatch";
import { BOOK_EXT, parseBook } from "@/lib/bookText";
import { attachFile, saveBookFile } from "@/lib/duty";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // rasm tahlili javobdan keyin (after) davom etadi

const HELP = (name?: string) => `Salom${name ? ", " + esc(name) : ""}! 👋

<b>Moliya</b> — shaxsiy yordamchingiz: vazifalar, odatlar, pul, eslatmalar va kitoblar bir joyda.

Ilovani pastdagi <b>Ochish</b> tugmasi yoki menyu tugmasi orqali oching.

Tez qo'shish uchun shunchaki yozing:
<code>-25000 tushlik</code> — xarajat
<code>-30k taksi</code> — xarajat (k = ming)
<code>+3mln maosh</code> — kirim
<code>Kitobni qaytarish</code> — yangi vazifa

Buyruqlar:
/namoz — bugungi namoz vaqtlari
/kripto — portfel, kechagidan foyda/zarar
/quron 5 — bugun 5 sahifa Qur'on o'qidim
📎 Kitob fayli (EPUB, FB2, PDF, DOCX, TXT) — matni ilovada kunlik bo'laklarga bo'linadi
/oqidim 15 — kitobdan 15 sahifa o'qidim
/jumla matn — o'qiyotgan kitobdan yoqqan jumla
/bormi Alkimyogar — bu kitob menda bormi? (do'konda)
/olaman — sotib olinadigan kitoblar ro'yxati
/stop, /digest — ertalabki xabarni o'chirish/yoqish
/namoz_off, /namoz_on — namoz eslatmalari

Sozlamalarning hammasi ilovada: avatar → Sozlamalar.`;

type Update = {
  poll_answer?: { poll_id: string; user?: { id: number }; option_ids: number[] };
  callback_query?: {
    id: string;
    from: { id: number };
    data?: string;
    message?: { message_id: number; chat: { id: number }; text?: string };
  };
  message?: {
    chat: { id: number; type: string };
    from?: { id: number; first_name?: string; last_name?: string; username?: string; is_bot?: boolean };
    text?: string;
    caption?: string;
    photo?: { file_id: string; width: number; height: number; file_size?: number }[];
    document?: { file_id: string; mime_type?: string; file_size?: number; file_name?: string };
  };
};

/** Rus tili: Telegram ichida 5 ta test (quiz poll) */
async function sendWordQuiz(uid: number, chat: number, url: string) {
  const { words, pool } = await pickQuizWords(uid, todayIn(), 5);
  if (!words.length) {
    await tg("sendMessage", { chat_id: chat, text: "Hali o'rganilgan so'z yo'q. Avval ilovada «Yangi so'zlar»ni boshlang.", reply_markup: openAppButton(url + "/#rus", "🆕 Yangi so'zlar") });
    return;
  }
  for (const w of words) {
    const wrong = [...new Set(pool.filter((x) => x !== w.uz))].sort(() => Math.random() - 0.5).slice(0, 3);
    const options = [w.uz, ...wrong].sort(() => Math.random() - 0.5);
    const correct = options.indexOf(w.uz);
    const r = (await tg("sendPoll", {
      chat_id: chat,
      question: `«${w.ru}» — tarjimasi?`.slice(0, 300),
      options: options.map((o) => ({ text: o.slice(0, 100) })),
      type: "quiz",
      correct_option_id: correct,
      is_anonymous: false,
      explanation: w.example ? w.example.slice(0, 200) : undefined,
    })) as { ok: boolean; result?: { poll?: { id: string } } };
    if (r.ok && r.result?.poll?.id) await savePoll(uid, r.result.poll.id, Number(w.id), correct);
  }
}

/** Telegram'dagi faylni yuklab olish */
async function tgFile(fileId: string): Promise<Uint8Array> {
  const f = (await tg("getFile", { file_id: fileId })) as { ok: boolean; result?: { file_path?: string } };
  if (!f.ok || !f.result?.file_path) throw new Error("Faylni yuklab bo'lmadi");
  const r = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) throw new Error("Faylni yuklab bo'lmadi");
  return new Uint8Array(await r.arrayBuffer());
}

/** Kitob fayli: matni ajratiladi, keyin qaysi kitobga tegishli ekani so'raladi */
async function bookFromFile(uid: number, chat: number, fileId: string, name: string) {
  try {
    const p = await parseBook(await tgFile(fileId), name);
    const id = await saveBookFile(uid, p, name);
    const books = (await (await getDb()).query("SELECT id, title FROM books WHERE user_id=$1 AND status<>'oqidim' ORDER BY (status='oqiyapman') DESC, id LIMIT 8", [uid])).rows;
    const chars = p.paras.reduce((a, x) => a + x.length, 0);
    await tg("sendMessage", {
      chat_id: chat,
      parse_mode: "HTML",
      text: `✅ <b>${esc(p.title || name)}</b>\n${p.scan ? `Skaner qilingan kitob: ${p.scan.pages} bet. Betlar ilovada asl ko'rinishida chiqadi.` : `Matn tayyor: ${p.chapters.length} ta bob, taxminan ${Math.ceil(chars / 1600)} bet.`}\n\nBu qaysi kitobingiz?`,
      reply_markup: { inline_keyboard: [...books.map((b) => [{ text: String(b.title).slice(0, 60), callback_data: `bf:${id}:${b.id}` }]), [{ text: "➕ Yangi kitob", callback_data: `bf:${id}:0` }]] },
    });
  } catch (e) {
    console.error("[webhook] kitob:", e);
    await tg("sendMessage", { chat_id: chat, text: "⚠️ Kitobni o'qib bo'lmadi: " + (e as Error).message });
  }
}

/** Telegram'dagi faylni yuklab olib base64 qilish */
async function tgFileBase64(fileId: string): Promise<string> {
  const f = (await tg("getFile", { file_id: fileId })) as { ok: boolean; result?: { file_path?: string } };
  if (!f.ok || !f.result?.file_path) throw new Error("Rasmni yuklab bo'lmadi");
  const r = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${f.result.file_path}`);
  if (!r.ok) throw new Error("Rasmni yuklab bo'lmadi");
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}

/** Dars rasmi: AI tahlil → dars + so'zlar + mashqlar saqlanadi */
async function lessonFromPhoto(uid: number, chat: number, fileId: string, type: "image/jpeg" | "image/png" | "image/webp", hint: string | undefined, url: string) {
  const today = todayIn();
  try {
    await useAi(uid, today);
  } catch (e) {
    await tg("sendMessage", { chat_id: chat, text: "⚠️ " + (e as Error).message });
    return;
  }
  try {
    const data = await tgFileBase64(fileId);
    const pack = await packFromImages([{ data, type }], hint);
    const res = await savePack(uid, pack, { date: today, source: "rasm" });
    const words = pack.words.slice(0, 12).map((w) => `${esc(w.ru)} — ${esc(w.uz)}`).join("\n");
    const text =
      `📚 <b>${esc(pack.topic)}</b>\n` +
      (pack.summary ? `<i>${esc(pack.summary)}</i>\n` : "") +
      (pack.grammar.length ? `\n<b>Qoida:</b> ${pack.grammar.map((g) => esc(g.title)).filter(Boolean).join("; ")}\n` : "") +
      (pack.words.length ? `\n<b>So'zlar</b> (${res.added} ta yangi qo'shildi):\n${words}${pack.words.length > 12 ? `\n… yana ${pack.words.length - 12} ta` : ""}\n` : "") +
      (pack.homework ? `\n📌 <b>Uy vazifasi:</b> ${esc(pack.homework)}\n` : "") +
      `\n✨ ${pack.exercises.length} ta mashq tayyor.`;
    await tg("sendMessage", { chat_id: chat, text: text.slice(0, 4000), parse_mode: "HTML", reply_markup: openAppButton(url + "/#rus", "✍️ Mashqni boshlash") });
  } catch (e) {
    await refundAi(uid, today);
    console.error("[webhook] rasm:", e);
    await tg("sendMessage", { chat_id: chat, text: "⚠️ Rasmni tahlil qilib bo'lmadi: " + (e as Error).message });
  }
}

export async function POST(req: Request) {
  // Telegram so'rovi ekanini tekshirish (setWebhook'dagi secret_token)
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const upd = (await req.json().catch(() => ({}))) as Update;

  // Rus tili testiga javob
  if (upd.poll_answer?.user && upd.poll_answer.option_ids?.length) {
    await answerPoll(upd.poll_answer.poll_id, upd.poll_answer.user.id, upd.poll_answer.option_ids[0], todayIn()).catch((e) => console.error("[poll]", e));
    return NextResponse.json({ ok: true });
  }

  // Inline tugmalar: "✅ O'qidim" (pr:YYYY-MM-DD:namoz)
  const cb = upd.callback_query;
  if (cb?.data === "rt" && isAllowed(cb.from.id) && cb.message) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id });
    if (await ruEnabled(cb.from.id)) await sendWordQuiz(cb.from.id, cb.message.chat.id, appUrl(req));
    return NextResponse.json({ ok: true });
  }
  const bf = cb?.data?.match(/^bf:(\d+):(\d+)$/);
  if (cb && bf && isAllowed(cb.from.id) && cb.message) {
    await tg("answerCallbackQuery", { callback_query_id: cb.id });
    try {
      const a = await attachFile(cb.from.id, Number(bf[1]), Number(bf[2]));
      await tg("editMessageText", {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        parse_mode: "HTML",
        text: `📕 <b>${esc(a.title)}</b> saqlandi${a.chapters.length ? ` (${a.chapters.length} ta bob)` : ` (${a.total} bet)`}.\n${a.page ? `${a.page}-betga kelgansiz, davomi o'sha joydan taxminan olinadi.\n` : ""}\nEndi «Kunlik kitob»da necha kunda tugatishingizni yoki bob bo'yicha o'qishni tanlang.`,
        reply_markup: openAppButton(appUrl(req) + "/#kitoblar", "Rejani tuzish"),
      });
    } catch (e) {
      await tg("sendMessage", { chat_id: cb.message.chat.id, text: "⚠️ " + (e as Error).message });
    }
    return NextResponse.json({ ok: true });
  }
  let m2: RegExpMatchArray | null = null;
  if (cb) {
    const m = (cb.data || "").match(/^pr:(\d{4}-\d{2}-\d{2}):(bomdod|peshin|asr|shom|xufton)$/);
    if (m && isAllowed(cb.from.id)) {
      await setPrayed(cb.from.id, m[1], m[2], true).catch((e) => console.error("[cb]", e));
      await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Qabul bo'lsin! ✅" });
      if (cb.message) {
        await tg("editMessageReplyMarkup", { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [[{ text: "✅ O'qildi", callback_data: "noop" }]] } });
      }
    } else if ((m2 = (cb.data || "").match(/^fs:(\d{4}-\d{2}-\d{2}):(tutdim|qoldi)$/)) && isAllowed(cb.from.id)) {
      await setFast(cb.from.id, m2[1], m2[2] as "tutdim" | "qoldi").catch((e) => console.error("[cb]", e));
      await tg("answerCallbackQuery", { callback_query_id: cb.id, text: m2[2] === "tutdim" ? "Qabul bo'lsin! 🤲" : "Belgilandi" });
      if (cb.message) {
        await tg("editMessageReplyMarkup", {
          chat_id: cb.message.chat.id,
          message_id: cb.message.message_id,
          reply_markup: { inline_keyboard: [[{ text: m2[2] === "tutdim" ? "✅ Ro'za tutildi" : "Qayd etildi", callback_data: "noop" }]] },
        });
      }
    } else {
      await tg("answerCallbackQuery", { callback_query_id: cb.id });
    }
    return NextResponse.json({ ok: true });
  }

  const msg = upd.message;
  const from = msg?.from;

  // Rus tili: dars rasmi (faqat bo'lim yoqilgan akkaunt uchun)
  const img = msg?.photo?.length
    ? { id: msg.photo[msg.photo.length - 1].file_id, type: "image/jpeg" as const, size: msg.photo[msg.photo.length - 1].file_size ?? 0 }
    : msg?.document && /^image\/(jpeg|png|webp)$/.test(msg.document.mime_type || "")
      ? { id: msg.document.file_id, type: msg.document.mime_type as "image/jpeg" | "image/png" | "image/webp", size: msg.document.file_size ?? 0 }
      : null;
  if (img && msg && from && !from.is_bot && msg.chat.type === "private") {
    const chat = msg.chat.id;
    if (!isAllowed(from.id) || !(await ruEnabled(from.id).catch(() => false))) {
      await tg("sendMessage", { chat_id: chat, text: "Rasm qabul qilinmaydi. Matn yozing yoki ilovani oching.", reply_markup: openAppButton(appUrl(req)) });
      return NextResponse.json({ ok: true });
    }
    if (img.size > 4_500_000) {
      await tg("sendMessage", { chat_id: chat, text: "Rasm juda katta (4.5 MB dan oshmasin). Oddiy rasm qilib yuboring." });
      return NextResponse.json({ ok: true });
    }
    const url = appUrl(req);
    await tg("sendMessage", { chat_id: chat, text: "⏳ Rasm tahlil qilinmoqda… odatda 30–90 soniya." });
    after(() => lessonFromPhoto(from.id, chat, img.id, img.type, msg.caption?.slice(0, 300), url));
    return NextResponse.json({ ok: true });
  }

  // Elektron kitob fayli
  const doc = msg?.document;
  if (doc && !img && msg && from && !from.is_bot && msg.chat.type === "private" && isAllowed(from.id)) {
    const chat = msg.chat.id;
    const name = doc.file_name || "kitob";
    if (!BOOK_EXT.test(name)) await tg("sendMessage", { chat_id: chat, text: "Bu turdagi faylni o'qiy olmayman. Kitob uchun EPUB, FB2, PDF, DOCX yoki TXT yuboring." });
    else if ((doc.file_size ?? 0) > 20_000_000) await tg("sendMessage", { chat_id: chat, text: "Fayl 20 MB dan katta, Telegram botga bunday faylni bermaydi. Kichikroq variantini yuboring." });
    else {
      await upsertUser({ id: from.id, first_name: from.first_name, last_name: from.last_name, username: from.username });
      await tg("sendMessage", { chat_id: chat, text: "⏳ Kitob tayyorlanmoqda… Skaner qilingan bo'lsa, bir-ikki daqiqa kuting." });
      after(() => bookFromFile(from.id, chat, doc.file_id, name));
    }
    return NextResponse.json({ ok: true });
  }

  // Faqat shaxsiy chatdagi matnli xabarlar
  if (!msg?.text || !from || from.is_bot || msg.chat.type !== "private") return NextResponse.json({ ok: true });

  const chat = msg.chat.id;
  const uid = from.id;
  const url = appUrl(req);

  if (!isAllowed(uid)) {
    await tg("sendMessage", { chat_id: chat, text: `Bu bot hozircha yopiq.\nTelegram ID: <code>${uid}</code>`, parse_mode: "HTML" });
    return NextResponse.json({ ok: true });
  }

  const text = msg.text.trim();
  console.log(`[webhook] ${uid}: ${text.slice(0, 40)}`);
  try {
    await upsertUser({ id: uid, first_name: from.first_name, last_name: from.last_name, username: from.username });

    if (text.startsWith("/start") || text.startsWith("/help")) {
      await tg("sendMessage", { chat_id: chat, text: HELP(from.first_name), parse_mode: "HTML", reply_markup: openAppButton(url) });
    } else if (text.startsWith("/stop")) {
      await setDigest(uid, false);
      await tg("sendMessage", { chat_id: chat, text: "Ertalabki xabarlar o'chirildi. Qayta yoqish: /digest" });
    } else if (text.startsWith("/digest")) {
      await setDigest(uid, true);
      await tg("sendMessage", { chat_id: chat, text: "Ertalabki xabarlar yoqildi ☀️" });
    } else if (text.startsWith("/namoz_off")) {
      await updateSettings(uid, { prayer_remind: false });
      invalidatePlan();
      await tg("sendMessage", { chat_id: chat, text: "Namoz eslatmalari o'chirildi. Yoqish: /namoz_on" });
    } else if (text.startsWith("/namoz_on")) {
      await updateSettings(uid, { prayer_remind: true });
      invalidatePlan();
      const u = await getUser(uid);
      await tg("sendMessage", { chat_id: chat, text: `Namoz eslatmalari yoqildi 🕌 (${u?.region}). Hududni ilovadagi Sozlamalarda o'zgartiring.` });
    } else if (text.startsWith("/namoz")) {
      const u = await getUser(uid);
      const region = u?.region || "Toshkent";
      const t = await getDayTimes(region, todayIn());
      const lines = (["bomdod", "quyosh", "peshin", "asr", "shom", "xufton"] as const).map((k) => `${PRAYER_NAMES[k]}: <b>${t[k]}</b>`);
      await tg("sendMessage", {
        chat_id: chat,
        parse_mode: "HTML",
        text: `🕌 <b>${esc(region)}</b> — ${todayIn().split("-").reverse().join(".")}\n\n${lines.join("\n")}${t.source === "hisob" ? "\n\n<i>Hisoblangan vaqt (islom.uz bilan ±2 daqiqa)</i>" : ""}\n\nEslatmalar: ${u?.prayer_remind ? "yoqilgan (/namoz_off)" : "o'chirilgan (/namoz_on)"}`,
      });
    } else if (text.startsWith("/oqidim")) {
      const n = parseInt(text.replace(/^\/\S+\s*/, ""), 10);
      if (!n || n < 0) {
        await tg("sendMessage", { chat_id: chat, text: "Nechta sahifa o'qiganingizni yozing, masalan: /oqidim 15" });
      } else {
        const r = await addPagesToCurrent(uid, n, todayIn());
        const { streak } = await readingStreak(uid, todayIn());
        const book = r.title ? `«${esc(r.title)}»${r.total ? ` — ${r.page}/${r.total}` : ` — ${r.page}-bet`}` : "Kitob tanlanmagan (ilovada «O'qiyapman»ga qo'shing)";
        await tg("sendMessage", {
          chat_id: chat,
          parse_mode: "HTML",
          text: r.finished
            ? `🎉 <b>Kitobni tugatdingiz!</b> ${book}\nIlovada 3 ta savolga javob bering — o'qiganingiz yodda qoladi.\n🔥 Streak: ${streak} kun`
            : `📖 +${n} sahifa. ${book}\n🔥 Streak: <b>${streak} kun</b>`,
          reply_markup: r.finished ? openAppButton(url + "/#kitoblar", "📝 Xulosa yozish") : undefined,
        });
      }
    } else if (text.startsWith("/jumla")) {
      const body = text.replace(/^\/\S+\s*/, "").trim();
      if (!body) {
        await tg("sendMessage", { chat_id: chat, text: "Yoqqan jumlani yozing, masalan:\n/jumla Har bir kun — yangi imkoniyat.\n\nOxiriga «s.45» qo'shsangiz, sahifa ham saqlanadi." });
      } else {
        const m = body.match(/\s*\(?\s*(?:s|bet|стр)\.?\s*(\d{1,4})\)?\s*$/i);
        const quote = (m ? body.slice(0, m.index) : body).trim().replace(/^[«"“]|[»"”]$/g, "");
        const b = (await (await getDb()).query("SELECT id, title FROM books WHERE user_id=$1 AND status='oqiyapman' ORDER BY started DESC NULLS LAST, id DESC LIMIT 1", [uid])).rows[0];
        await insert(uid, "quotes", { text: quote, book_id: b?.id ?? null, page: m ? Number(m[1]) : null });
        await tg("sendMessage", {
          chat_id: chat,
          parse_mode: "HTML",
          text: `💬 Saqlandi${b ? ` — «${esc(b.title)}»${m ? `, ${m[1]}-bet` : ""}` : " (kitobsiz — ilovada kitobga biriktirishingiz mumkin)"}`,
        });
      }
    } else if (text.startsWith("/bormi")) {
      const q = text.replace(/^\/\S+\s*/, "").trim();
      if (!q) {
        await tg("sendMessage", { chat_id: chat, text: "Kitob nomini yozing, masalan: /bormi Alkimyogar\n(Shunchaki «? Alkimyogar» deb yozsangiz ham bo'ladi)" });
      } else {
        await tg("sendMessage", { chat_id: chat, parse_mode: "HTML", text: await bookCheck(uid, q), reply_markup: openAppButton(url + "/#kitoblar", "📚 Kutubxona") });
      }
    } else if (text.startsWith("/olaman")) {
      const r = await (await getDb()).query("SELECT title, author, status FROM books WHERE user_id=$1 AND own='olaman' ORDER BY id", [uid]);
      await tg("sendMessage", {
        chat_id: chat,
        parse_mode: "HTML",
        text: r.rows.length
          ? `🛒 <b>Sotib olinadigan kitoblar</b> (${r.rows.length} ta)\n\n` + r.rows.map((b, i) => `${i + 1}. ${esc(b.title)}${b.author ? " — " + esc(b.author) : ""}${b.status === "oqidim" ? " <i>(o'qigansiz)</i>" : ""}`).join("\n")
          : "🛒 Sotib olish ro'yxati bo'sh. Ilovada kitobni «Sotib olaman» deb belgilang.",
        reply_markup: openAppButton(url + "/#kitoblar", "📚 Kutubxona"),
      });
    } else if (text.startsWith("/quron")) {
      const n = parseFloat(text.replace(/^\/\S+\s*/, "").replace(",", "."));
      if (!n) {
        await tg("sendMessage", { chat_id: chat, text: "O'qigan sahifalaringiz sonini yozing, masalan: /quron 5" });
      } else {
        const r = await addQuranPages(uid, todayIn(), n);
        await tg("sendMessage", {
          chat_id: chat,
          parse_mode: "HTML",
          text: r.finished
            ? `🎉 <b>Xatm qildingiz!</b> Alloh qabul qilsin. Jami xatmlar: ${r.khatm}`
            : `📖 +${n} sahifa. Hozir: <b>${r.page}/604</b> (${Math.round((r.page / 604) * 100)}%)`,
        });
      }
    } else if (text.startsWith("/soz") && (await ruEnabled(uid))) {
      const body = text.replace(/^\/soz(@\w+)?\s*/, "");
      const words = body
        .split("\n")
        .map((l) => l.split(/\s+[-–—=:]\s+|\t/))
        .filter((p) => p.length >= 2 && p[0].trim() && p[1].trim())
        .map((p) => ({ ru: p[0].trim(), uz: p.slice(1).join(" - ").trim() }));
      if (!words.length) {
        await tg("sendMessage", { chat_id: chat, parse_mode: "HTML", text: "So'z qo'shish:\n<code>/soz книга - kitob</code>\n\nBir nechta bo'lsa, har birini yangi qatorda yozing." });
      } else {
        const added = await addWords(uid, words, null, todayIn());
        await tg("sendMessage", {
          chat_id: chat,
          parse_mode: "HTML",
          text: `🔤 ${added} ta so'z qo'shildi${words.length - added ? ` (${words.length - added} tasi oldin bor edi)` : ""}:\n${words.map((w) => `${esc(w.ru)} — ${esc(w.uz)}`).join("\n").slice(0, 3500)}`,
        });
      }
    } else if (text.startsWith("/test") && (await ruEnabled(uid))) {
      await sendWordQuiz(uid, chat, url);
    } else if (text.startsWith("/rus") && (await ruEnabled(uid))) {
      const st = await ruStatus(uid, todayIn());
      await tg("sendMessage", {
        chat_id: chat,
        parse_mode: "HTML",
        text:
          `🇷🇺 <b>Rus tili</b>\n${st.due ? `🔁 ${st.due} ta so'z takrorlash kerak` : "✓ Bugun takrorlash yo'q"}${st.fresh ? `\n🆕 ${st.fresh} ta yangi so'z kutmoqda` : ""}` +
          (st.homework.length ? `\n\n📌 <b>Uy vazifasi:</b>\n${st.homework.map((h) => `• ${esc(h.homework)} <i>(${esc(h.topic)})</i>`).join("\n")}` : "") +
          `\n\nDars rasmini shu yerga yuboring — so'zlar va mashqlar avtomatik tuziladi.`,
        reply_markup: { inline_keyboard: [[{ text: st.due ? "🔁 Takrorlash" : "📱 Rus tili", web_app: { url: url + "/#rus" } }], [{ text: "🎯 Shu yerda test", callback_data: "rt" }]] },
      });
    } else if (text.startsWith("/kripto")) {
      const c = await cryptoSection(uid);
      await tg("sendMessage", {
        chat_id: chat,
        parse_mode: "HTML",
        text: c ?? "Portfel bo'sh. Ilovada Moliya → Kripto bo'limida GRAM, BTC, XAUt va boshqalarni qo'shing.",
        reply_markup: openAppButton(url + "/#moliya-crypto", "💰 Portfelni ochish"),
      });
    } else if (/^\?\s*\S/.test(text)) {
      await tg("sendMessage", { chat_id: chat, parse_mode: "HTML", text: await bookCheck(uid, text.replace(/^\?\s*/, "")), reply_markup: openAppButton(url + "/#kitoblar", "📚 Kutubxona") });
    } else if (text.startsWith("/")) {
      await tg("sendMessage", { chat_id: chat, text: "Noma'lum buyruq. /start", reply_markup: openAppButton(url) });
    } else {
      const tx = parseQuickTx(text);
      if (tx) {
        await insert(uid, "transactions", { ...tx, date: todayIn() });
        if (tx.type === "chiqim") await checkBudget(uid, tx.category, todayIn());
        await tg("sendMessage", {
          chat_id: chat,
          text: `${tx.type === "kirim" ? "🟢 Kirim" : "🔴 Xarajat"}: <b>${som(tx.amount)} so'm</b>\nKategoriya: ${esc(tx.category)}${tx.note ? `\nIzoh: ${esc(tx.note)}` : ""}`,
          parse_mode: "HTML",
        });
      } else {
        await insert(uid, "tasks", { title: text.slice(0, 300), priority: "orta" });
        await tg("sendMessage", { chat_id: chat, text: `✅ Vazifa qo'shildi: <b>${esc(text.slice(0, 300))}</b>`, parse_mode: "HTML" });
      }
    }
  } catch (e) {
    console.error("[webhook] xato:", e);
    await tg("sendMessage", { chat_id: chat, text: "Xatolik: " + (e as Error).message });
  }
  return NextResponse.json({ ok: true });
}

/** Do'konda: bu kitob menda bormi? */
async function bookCheck(uid: number, q: string) {
  const nq = norm(q);
  const r = await (await getDb()).query("SELECT title, author, status, own, lent_to, shelf FROM books WHERE user_id=$1", [uid]);
  const found = r.rows.filter((b) => bookMatches(b, nq)).slice(0, 6);
  if (!found.length) return `🆕 <b>«${esc(q)}»</b> ro'yxatingizda yo'q.\nSizda ham yo'q, o'qimagansiz ham — olsangiz bo'ladi.`;
  return found
    .map((b) => {
      const read = b.status === "oqidim" ? "o'qigansiz" : b.status === "oqiyapman" ? "hozir o'qiyapsiz" : "hali o'qilmagan";
      const v =
        b.own === "bor"
          ? `✅ <b>Sizda bor — sotib olmang!</b>${b.lent_to ? ` (hozir ${esc(b.lent_to)}da)` : ""}${b.shelf ? ` · 📍 ${esc(b.shelf)}` : ""}`
          : b.own === "elektron"
            ? "📱 Elektron variantingiz bor"
            : b.own === "olaman"
              ? "🛒 Sotib olish ro'yxatingizda"
              : b.own === "yoq"
                ? b.status === "oqidim"
                  ? "📖 O'qigansiz, lekin sizda yo'q"
                  : "🚫 Sizda yo'q"
                : "❔ Bor-yo'qligi belgilanmagan";
      return `<b>${esc(b.title)}</b>${b.author ? " — " + esc(b.author) : ""}\n${v} · ${read}`;
    })
    .join("\n\n");
}
