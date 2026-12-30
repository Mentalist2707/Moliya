import { getDb } from "./db";
import { buildDigest } from "./digest";
import { fetchCoinGecko, getPrices, portfolio, type HoldingRow } from "./market";
import { alertText, checkAlert, type AlertRow } from "./alerts";
import { getDayTimes, PRAYER_NAMES, toMin, type PrayerKey } from "./prayer";
import { readingStreak, setDigest, type User } from "./repo";
import { ruStatus } from "./ruRepo";
import { ensureDay, type Duty } from "./duty";
import { esc, som, tg } from "./telegram";
import { billStatus, hijri, isRamadan, nextBirthday } from "./calendar";

/**
 * Aniq vaqtli rejalashtiruvchi. /api/cron/tick har daqiqada chaqiriladi (cron-job.org).
 * Neon bepul tarifida baza 5 daqiqa ishlatilmasa uxlaydi va oyiga 100 CU-soat beriladi —
 * shuning uchun bazaga faqat "nomzod" daqiqalarda murojaat qilamiz: ertalabki xabar oynalari
 * va namoz vaqtlari atrofi. Qolgan daqiqalarda tick bazaga tegmaydi.
 */

const TZ_MIN = 5 * 60; // Toshkent UTC+5

export function tashkentNow(ms = Date.now()) {
  const d = new Date(ms + TZ_MIN * 60000);
  const date = d.toISOString().slice(0, 10);
  return { date, min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/**
 * Kunlik reja xotirada saqlanadi (cron har daqiqa chaqirgani uchun bitta server nusxasi doim "iliq" turadi).
 * Reja soatiga bir marta yoki sana o'zgarganda yangilanadi — shu payt bazaga bitta murojaat.
 * Shunda baza faqat xabar yuborish kerak bo'lgan daqiqalarda uyg'onadi.
 */
type Plan = {
  date: string;
  loadedAt: number;
  users: User[];
  times: Map<string, Awaited<ReturnType<typeof getDayTimes>>>;
  fasting: Set<number>; // bugun ro'za eslatmasi oladiganlar
  alerts: AlertRow[]; // kripto narx bildirishnomalari
  alertsAt: number;
  duties: Duty[]; // kunlik majburiyatlar (Qur'on, kitob)
  dutyDone: Set<string>; // bugun boshlangan — bazaga qayta murojaat qilinmaydi
};
let PLAN: Plan | null = null;
const PLAN_TTL = 30 * 60 * 1000;

async function loadPlan(date: string): Promise<Plan> {
  const db = await getDb();
  const users = (
    await db.query(
      `SELECT id, first_name, daily_digest, morning_time, crypto_report, region, prayer_remind, prayer_offset, prayer_list,
              qaza_remind, qaza_goal, fast_remind, sahar_offset, quran_goal, read_goal, read_remind, read_remind_time, quote_morning, quote_every,
              ru_enabled, ru_remind, ru_remind_time
       FROM users WHERE daily_digest=1 OR prayer_remind=1 OR fast_remind=1 OR read_remind=1 OR quote_every>0 OR (ru_enabled=1 AND ru_remind=1)`
    )
  ).rows as User[];
  // Ro'za: Ramazonda — "qoldi" belgilamaganlar; boshqa kunlari — "niyat" qilganlar
  const logs = (await db.query("SELECT user_id, status FROM fast_log WHERE date=$1", [date])).rows as { user_id: number; status: string }[];
  const st = new Map(logs.map((l) => [Number(l.user_id), l.status]));
  const ramadan = isRamadan(date);
  const fasting = new Set<number>();
  for (const u of users) {
    if (!u.fast_remind) continue;
    const s = st.get(Number(u.id));
    if ((ramadan && s !== "qoldi") || s === "niyat" || (s === "tutdim" && !ramadan)) fasting.add(Number(u.id));
  }
  const times = new Map<string, Awaited<ReturnType<typeof getDayTimes>>>();
  const regions = new Set(users.filter((u) => u.prayer_remind || fasting.has(Number(u.id))).map((u) => u.region));
  for (const r of regions) times.set(r, await getDayTimes(r, date));
  const duties = (await db.query("SELECT * FROM duties WHERE active=1")).rows.map((r) => ({ ...r, user_id: Number(r.user_id), amount: Number(r.amount), book_id: r.book_id ? Number(r.book_id) : null })) as Duty[];
  PLAN = { duties, dutyDone: new Set(), date, loadedAt: Date.now(), users, times, fasting, alerts: await loadAlerts(), alertsAt: Date.now() };
  return PLAN;
}

async function loadAlerts(): Promise<AlertRow[]> {
  const db = await getDb();
  const rows = (
    await db.query(
      `SELECT h.id, h.user_id, h.coin, h.symbol, h.amount, h.alert_mode, h.alert_unit, h.alert_step, h.alert_anchor
       FROM holdings h JOIN users u ON u.id = h.user_id
       WHERE h.alert_on = 1 AND h.alert_step > 0 AND h.alert_anchor > 0`
    )
  ).rows;
  return rows.map((r) => ({ ...r, id: Number(r.id), user_id: Number(r.user_id), amount: Number(r.amount), alert_step: Number(r.alert_step), alert_anchor: Number(r.alert_anchor) }));
}

// Bildirishnoma sozlamalari 30 daqiqada bir yangilanadi (faqat bildirishnoma bor bo'lsa)
const ALERTS_TTL = 30 * 60 * 1000;
let lastPrices: { at: number; data: Record<string, { usd: number; change24: number | null }> } | null = null;

/** Narxlarni tekshirish: bazaga faqat chegara kesib o'tilganda murojaat qilinadi */
async function checkPriceAlerts(plan: Plan, appUrl: string, res: TickResult, min: number) {
  if (plan.alerts.length && Date.now() - plan.alertsAt > ALERTS_TTL) {
    plan.alerts = await loadAlerts();
    plan.alertsAt = Date.now();
  }
  if (!plan.alerts.length || min % 2 !== 0) return; // CoinGecko: 2 daqiqada bir
  const coins = [...new Set(plan.alerts.map((a) => a.coin))];
  if (!lastPrices || Date.now() - lastPrices.at > 90 * 1000) {
    try {
      lastPrices = { at: Date.now(), data: await fetchCoinGecko(coins) };
    } catch (e) {
      console.error("[alerts] narx:", (e as Error).message);
      return;
    }
  }
  for (const a of plan.alerts) {
    const p = lastPrices.data[a.coin];
    if (!p) continue;
    const hit = checkAlert(a, p.usd);
    if (!hit) continue;
    // Sozlama o'zgarmagan va boshqa server nusxasi yubormagan bo'lsagina — tayanchni yangilab, xabar yuboramiz
    const r = await (await getDb()).query(
      `UPDATE holdings SET alert_anchor=$2, alert_last=now()
       WHERE id=$1 AND alert_on=1 AND alert_anchor=$3 AND alert_step=$4 AND alert_mode=$5 AND alert_unit=$6`,
      [a.id, hit.newAnchor, a.alert_anchor, a.alert_step, a.alert_mode, a.alert_unit]
    );
    if (!r.rowCount) {
      plan.alertsAt = 0; // sozlama o'zgargan — keyingi daqiqada qayta yuklanadi
      continue;
    }
    const text = alertText(a, p.usd, hit, p.change24);
    a.alert_anchor = hit.newAnchor;
    res.preview?.push({ uid: a.user_id, kind: `alert:${a.symbol}`, text });
    res.alerts = (res.alerts ?? 0) + 1;
    await send(a.user_id, text, { reply_markup: { inline_keyboard: [[{ text: "📊 Portfel", web_app: { url: appUrl + "/#moliya-crypto" } }]] } });
  }
}

const NAG = [
  "Vaqt bo'ldi. Hozir boshlang.",
  "Qaror qilgansiz: bugun o'qiysiz.",
  "Bir necha daqiqa yetadi. Oching va boshlang.",
  "Hali boshlamadingiz.",
  "Telefon qo'lingizda ekan, o'qishni oching.",
  "Boshlamaguningizcha yozaveraman.",
  "Kechiktirmang. Birinchi qatordan boshlang.",
];

/**
 * Majburiyat eslatmasi: boshlanish vaqtidan tugash vaqtigacha, o'qish boshlanmaguncha har daqiqada.
 * Yangi xabar kelganda eskisi o'chiriladi: telefon har safar jiringlaydi, chat esa to'lib ketmaydi.
 */
async function checkDuties(plan: Plan, min: number, appUrl: string, res: TickResult) {
  for (const d of plan.duties) {
    const key = `${d.user_id}:${d.kind}`;
    const end = toMin(d.until);
    if (min < toMin(d.at) || min > end + 3 || plan.dutyDone.has(key)) continue;
    const db = await getDb();
    const day = await ensureDay(d, plan.date);
    if (!day || day.started_at || day.done_at) {
      plan.dutyDone.add(key);
      continue;
    }
    const quran = d.kind === "quran";
    const title = quran ? "📖 <b>Qur'on</b>" : "📕 <b>Kitob</b>";
    if (min >= end) {
      plan.dutyDone.add(key);
      if (!(await claim(d.user_id, `dm:${plan.date}:${d.kind}`))) continue;
      const text = `${title}: bugun o'qilmadi.\n${esc(day.portion.label)}\n\nShu bo'lak ertaga yana chiqadi.`;
      res.preview?.push({ uid: d.user_id, kind: `duty:${d.kind}:end`, text });
      await send(d.user_id, text);
      if (day.msg_id) await tg("deleteMessage", { chat_id: d.user_id, message_id: Number(day.msg_id) });
      continue;
    }
    // Bir daqiqada faqat bitta xabar (parallel ticklarda ham)
    const c = (
      await db.query(
        `UPDATE duty_days SET last_nag=now(), nags=nags+1
         WHERE user_id=$1 AND kind=$2 AND date=$3 AND started_at IS NULL AND (last_nag IS NULL OR last_nag < now() - interval '40 seconds') RETURNING nags, msg_id`,
        [d.user_id, d.kind, plan.date]
      )
    ).rows[0];
    if (!c) continue;
    const text = `${title}: ${esc(day.portion.label)}\n\n${NAG[(c.nags - 1) % NAG.length]}`;
    res.preview?.push({ uid: d.user_id, kind: `duty:${d.kind}`, text });
    const r = (await tg("sendMessage", {
      chat_id: d.user_id,
      text,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: [[{ text: "📖 O'qishni boshlash", web_app: { url: `${appUrl}/#oqish-${quran ? "quron" : "kitob"}` } }]] },
    })) as { ok: boolean; description?: string; result?: { message_id?: number } };
    if (!r.ok) {
      if (/blocked|deactivated|chat not found/i.test(r.description || "")) await db.query("UPDATE duties SET active=0 WHERE user_id=$1", [d.user_id]).then(() => plan.dutyDone.add(key));
      continue;
    }
    if (c.msg_id) await tg("deleteMessage", { chat_id: d.user_id, message_id: Number(c.msg_id) });
    // Shu orada o'qish boshlangan bo'lsa, xabar darrov olib tashlanadi
    const u = await db.query("UPDATE duty_days SET msg_id=$4 WHERE user_id=$1 AND kind=$2 AND date=$3 AND started_at IS NULL", [d.user_id, d.kind, plan.date, r.result?.message_id ?? null]);
    if (!u.rowCount && r.result?.message_id) await tg("deleteMessage", { chat_id: d.user_id, message_id: r.result.message_id });
  }
}

/** Rejani yangilashni majburlash (sozlamalar o'zgarganda shu server nusxasida) */
export function invalidatePlan() {
  PLAN = null;
}

type Due = { morning: User[]; prayers: { u: User; p: PrayerKey; at: number }[]; fasts: { u: User; kind: "sahar" | "iftor" }[]; reads: User[]; rus: User[]; quotes: { u: User; slot: number }[] };

function dueAt(plan: Plan, min: number, morningTolerance: number): Due {
  const due: Due = { morning: [], prayers: [], fasts: [], reads: [], rus: [], quotes: [] };
  for (const u of plan.users) {
    if (u.daily_digest) {
      const mt = toMin(u.morning_time || "08:30");
      if (min >= mt && min <= mt + morningTolerance) due.morning.push(u);
    }
    if (u.prayer_remind) {
      const t = plan.times.get(u.region);
      if (!t) continue;
      for (const p of (u.prayer_list || "").split(",") as PrayerKey[]) {
        if (!t[p]) continue;
        const at = toMin(t[p]) - (u.prayer_offset || 0);
        if (min >= at && min <= at + 5) due.prayers.push({ u, p, at });
      }
    }
    if (u.read_remind && !plan.duties.some((x) => x.kind === "book" && x.user_id === Number(u.id))) {
      const rt = toMin(u.read_remind_time || "21:00");
      if (min >= rt && min <= rt + 5) due.reads.push(u);
    }
    if (u.quote_every) {
      // 08:00 dan boshlab har N soatda, 22:00 gacha
      for (let s = 8 * 60; s <= 22 * 60; s += u.quote_every * 60) if (min >= s && min <= s + 5) due.quotes.push({ u, slot: s / 60 });
    }
    if (u.ru_enabled && u.ru_remind) {
      const t = toMin(u.ru_remind_time || "20:00");
      if (min >= t && min <= t + 5) due.rus.push(u);
    }
    if (plan.fasting.has(Number(u.id))) {
      const t = plan.times.get(u.region);
      if (!t) continue;
      const sahar = toMin(t.bomdod) - (u.sahar_offset || 30);
      const iftor = toMin(t.shom);
      if (min >= sahar && min <= sahar + 5) due.fasts.push({ u, kind: "sahar" });
      if (min >= iftor && min <= iftor + 5) due.fasts.push({ u, kind: "iftor" });
    }
  }
  return due;
}

/** Xabarni bir marta yuborish uchun "band qilish" — parallel ticklar ikki marta yubormaydi */
async function claim(uid: number, key: string): Promise<boolean> {
  const db = await getDb();
  const r = await db.query("INSERT INTO sent_log (user_id, key) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING 1", [uid, key]);
  return !!r.rowCount;
}

async function send(uid: number, text: string, extra: Record<string, unknown> = {}) {
  const r = await tg("sendMessage", { chat_id: uid, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
  if (!r.ok && /blocked|deactivated|chat not found/i.test(r.description || "")) {
    await setDigest(uid, false);
    const db = await getDb();
    await db.query("UPDATE users SET prayer_remind=0 WHERE id=$1", [uid]);
  }
  return r.ok;
}

export const usd = (n: number) => {
  const a = Math.abs(n);
  const s = a.toLocaleString("en-US", { minimumFractionDigits: a < 1 ? 4 : 2, maximumFractionDigits: a < 1 ? 4 : 2 });
  return (n < 0 ? "−$" : "$") + s;
};
const pct = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2) + "%";
const signUsd = (n: number) => (n > 0 ? "+" : "") + usd(n);
const mln = (n: number) => {
  const a = Math.abs(n);
  const s = a >= 1e6 ? (a / 1e6).toFixed(a >= 1e8 ? 0 : 1).replace(".0", "") + " mln" : som(a);
  return (n < 0 ? "−" : n > 0 ? "+" : "") + s;
};

/** Kripto bo'limi matni (ertalabki xabar va /kripto buyrug'i uchun) */
export async function cryptoSection(uid: number): Promise<string | null> {
  const db = await getDb();
  const holdings = (await db.query("SELECT coin, symbol, amount, avg_price FROM holdings WHERE user_id=$1 AND amount > 0 ORDER BY id", [uid])).rows as HoldingRow[];
  if (!holdings.length) return null;
  const { prices, usd_uzs, stale } = await getPrices(holdings.map((h) => h.coin));
  const p = portfolio(holdings, prices);
  const uzs = (x: number) => (usd_uzs ? ` (≈ ${mln(x * usd_uzs)} so'm)` : "");
  const emoji = p.dayPnl > 0 ? "🟢" : p.dayPnl < 0 ? "🔴" : "⚪";
  const L = [
    `<b>💰 Portfel: ${usd(p.value)}</b>${usd_uzs ? ` ≈ ${mln(p.value * usd_uzs).replace("+", "")} so'm` : ""}`,
    `${emoji} Kechagidan: <b>${signUsd(p.dayPnl)}</b> (${pct(p.dayPct)})${uzs(p.dayPnl)}`,
  ];
  if (p.totalPnl !== null) L.push(`📈 Sotib olingandan beri: ${signUsd(p.totalPnl)} (${pct(p.totalPct ?? 0)})`);
  for (const it of p.items) {
    if (it.price === null) {
      L.push(`• ${esc(it.symbol)}: narx topilmadi`);
      continue;
    }
    const ch = it.change24 === null ? "" : ` ${it.change24 >= 0 ? "▲" : "▼"}${Math.abs(it.change24).toFixed(1)}%`;
    L.push(`• ${esc(it.symbol)} ${Number(it.amount.toPrecision(8))} × ${usd(it.price)} = ${usd(it.value)}${ch}`);
  }
  if (stale) L.push("<i>⚠️ Narxlar yangilanmadi, oxirgi ma'lum narx ko'rsatildi</i>");
  return L.join("\n");
}

async function qazaSection(uid: number, goal: number, date?: string): Promise<string | null> {
  const db = await getDb();
  // Kecha belgilanmay qolgan namozlar (foydalanuvchi belgilashdan foydalanayotgan bo'lsa)
  let missedLine = "";
  if (date) {
    const used = (await db.query("SELECT 1 FROM prayer_log WHERE user_id=$1 AND date >= $2::date - 7 LIMIT 1", [uid, date])).rowCount;
    if (used) {
      const marked = new Set(
        (await db.query("SELECT prayer FROM prayer_log WHERE user_id=$1 AND date = $2::date - 1", [uid, date])).rows.map((r) => r.prayer as string)
      );
      const missed = ["bomdod", "peshin", "asr", "shom", "xufton"].filter((p) => !marked.has(p));
      if (missed.length) missedLine = `\n⚠️ Kecha belgilanmagan: ${missed.map((p) => PRAYER_NAMES[p as PrayerKey]).join(", ")} — ilovada «o'qidim» yoki «qazo» deb belgilang`;
    }
  }
  const rows = (await db.query("SELECT prayer, count FROM qaza WHERE user_id=$1 AND count > 0", [uid])).rows as { prayer: string; count: number }[];
  if (!rows.length) return missedLine ? `<b>🕋 Namozlar</b>${missedLine}` : null;
  const total = rows.reduce((a, r) => a + r.count, 0);
  const order = ["bomdod", "peshin", "asr", "shom", "xufton", "vitr"];
  rows.sort((a, b) => order.indexOf(a.prayer) - order.indexOf(b.prayer));
  const names: Record<string, string> = { ...PRAYER_NAMES, vitr: "Vitr", roza: "Ro'za" };
  return `<b>🕋 Qazo namozlar: ${total} ta</b>\n${rows.map((r) => `${names[r.prayer] ?? r.prayer}: ${r.count}`).join(" · ")}${goal ? `\nBugungi maqsad: ${goal} ta qazo o'qish` : ""}${missedLine}`;
}

/** To'lovlar, tug'ilgan kunlar, Qur'on, ro'za */
async function extrasSection(u: User, date: string): Promise<string | null> {
  const db = await getDb();
  const uid = Number(u.id);
  const [bills, bdays, quran, todayQ, fast] = await Promise.all([
    db.query("SELECT name, amount, day, remind_days, last_paid FROM bills WHERE user_id=$1 AND active=1", [uid]).then((r) => r.rows),
    db.query("SELECT name, month, day, year FROM birthdays WHERE user_id=$1", [uid]).then((r) => r.rows),
    db.query("SELECT page, khatm FROM quran WHERE user_id=$1", [uid]).then((r) => r.rows[0]),
    db.query("SELECT COALESCE(SUM(pages),0)::int AS p FROM quran_log WHERE user_id=$1 AND date >= $2::date - 6", [uid, date]).then((r) => r.rows[0]),
    db.query("SELECT status FROM fast_log WHERE user_id=$1 AND date=$2", [uid, date]).then((r) => r.rows[0]),
  ]);
  const L: string[] = [];
  const when = (n: number) => (n === 0 ? "bugun" : n === 1 ? "ertaga" : n < 0 ? `${-n} kun o'tdi ⚠️` : `${n} kundan keyin`);

  const dueBills = bills
    .map((b) => ({ b, s: billStatus({ day: b.day, last_paid: b.last_paid }, date) }))
    .filter(({ b, s }) => s.left <= Math.max(0, Number(b.remind_days)))
    .sort((a, b) => a.s.left - b.s.left);
  if (dueBills.length) {
    L.push("<b>📅 To'lovlar</b>");
    for (const { b, s } of dueBills) L.push(`• ${esc(b.name)}${Number(b.amount) ? ` — ${som(Number(b.amount))} so'm` : ""} (${when(s.left)})`);
  }

  const near = bdays.map((b) => ({ b, n: nextBirthday({ month: b.month, day: b.day, year: b.year }, date) })).filter(({ n }) => n.left <= 1);
  if (near.length) {
    if (L.length) L.push("");
    L.push("<b>🎂 Tug'ilgan kunlar</b>");
    for (const { b, n } of near) L.push(`• ${esc(b.name)} — ${n.left === 0 ? "<b>bugun</b>" : "ertaga"}${n.age ? ` (${n.age} yosh)` : ""}`);
  }

  const h = hijri(date);
  if (u.fast_remind && (h.month === 9 || fast?.status === "niyat")) {
    if (L.length) L.push("");
    L.push(h.month === 9 ? `<b>🌙 Ramazonning ${h.day}-kuni</b>` : "<b>🌙 Bugun ro'za niyatingiz bor</b>");
  }

  // Rus tili
  if (u.ru_enabled) {
    const st = await ruStatus(uid, date).catch(() => null);
    if (st && (st.due || st.fresh || st.homework.length)) {
      if (L.length) L.push("");
      L.push(
        `<b>🇷🇺 Rus tili</b>: ${st.due ? `${st.due} ta so'z takrorlash` : "takrorlash yo'q"}${st.fresh ? ` · ${st.fresh} ta yangi so'z` : ""}` +
          (st.homework.length ? `\n📌 Uy vazifasi: ${st.homework.map((h) => esc(h.homework)).join("; ")}` : "")
      );
    }
  }

  // Kitob: streak, maqsad, tasodifiy iqtibos
  const rs = await readingStreak(uid, date);
  if (rs.streak > 0 || u.read_goal) {
    if (L.length) L.push("");
    L.push(`<b>📚 Kitob</b>: ${rs.streak ? `🔥 ${rs.streak} kunlik streak` : "streak boshlang"}${u.read_goal ? ` · bugungi maqsad ${u.read_goal} sahifa` : ""}`);
  }
  if (u.quote_morning) {
    const qt = (
      await db.query(
        "SELECT q.text, b.title, b.author FROM quotes q LEFT JOIN books b ON b.id=q.book_id AND b.user_id=q.user_id WHERE q.user_id=$1 ORDER BY random() LIMIT 1",
        [uid]
      )
    ).rows[0];
    if (qt) {
      if (L.length) L.push("");
      L.push(`💬 <i>«${esc(String(qt.text).slice(0, 400))}»</i>${qt.title ? `\n— ${esc(qt.title)}${qt.author ? ", " + esc(qt.author) : ""}` : ""}`);
    }
  }

  if (u.quran_goal) {
    if (L.length) L.push("");
    const page = Number(quran?.page || 0);
    L.push(`<b>📖 Qur'on</b>: bugungi maqsad ${u.quran_goal} sahifa · xatm ${Math.round((page / 604) * 100)}% (${page}/604) · 7 kunda ${todayQ?.p ?? 0} sahifa`);
  }
  return L.length ? L.join("\n") : null;
}

export async function buildMorning(u: User, date: string): Promise<string | null> {
  const parts: string[] = [];
  const digest = await buildDigest(Number(u.id), u.first_name).catch(() => null);
  if (u.crypto_report) {
    const c = await cryptoSection(Number(u.id)).catch((e) => (console.error("[morning] kripto:", e), null));
    if (c) parts.push(c);
  }
  if (u.prayer_remind) {
    const t = await getDayTimes(u.region, date);
    parts.push(
      `<b>🕌 Namoz vaqtlari — ${esc(u.region)}</b>\nBomdod ${t.bomdod} · Quyosh ${t.quyosh} · Peshin ${t.peshin}\nAsr ${t.asr} · Shom ${t.shom} · Xufton ${t.xufton}`
    );
  }
  if (u.qaza_remind) {
    const q = await qazaSection(Number(u.id), u.qaza_goal, date);
    if (q) parts.push(q);
  }
  const extra = await extrasSection(u, date).catch((e) => (console.error("[morning] extras:", e), null));
  if (extra) parts.push(extra);
  if (!digest && !parts.length) return null;
  const head = digest ?? `☀️ <b>Xayrli tong${u.first_name ? ", " + esc(u.first_name) : ""}!</b> Bugun ${date.split("-").reverse().join(".")}`;
  return [head, ...parts].join("\n\n");
}

export const prayButton = (date: string, prayer: string, appUrl: string) => ({
  inline_keyboard: [
    [
      { text: "✅ O'qidim", callback_data: `pr:${date}:${prayer}` },
      { text: "📱 Ilova", web_app: { url: appUrl + "/#namoz" } },
    ],
  ],
});

type TickResult = { skipped?: boolean; planLoaded?: boolean; alerts?: number; morning: number; prayer: number; date: string; time: string; preview?: { uid: number; kind: string; text: string }[] };

/**
 * @param fallback  Vercel Cron'ning kunlik zaxira chaqiruvi: ertalabki xabarni 3 soatgacha kechikib bo'lsa ham yuboradi
 */
export async function tick(appUrl: string, opts: { now?: number; fallback?: boolean } = {}): Promise<TickResult> {
  const { date, min } = tashkentNow(opts.now);
  const time = `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  const res: TickResult = { morning: 0, prayer: 0, date, time };

  let plan = PLAN;
  if (opts.fallback || !plan || plan.date !== date || (opts.now ?? Date.now()) - plan.loadedAt > PLAN_TTL || Date.now() < plan.loadedAt) {
    plan = await loadPlan(date);
    res.planLoaded = true;
  }
  await checkPriceAlerts(plan, appUrl, res, min).catch((e) => console.error("[alerts]", e));
  await checkDuties(plan, min, appUrl, res).catch((e) => console.error("[duty]", e));
  const due = dueAt(plan, min, opts.fallback ? 180 : 5);
  if (!due.morning.length && !due.prayers.length && !due.fasts.length && !due.reads.length && !due.rus.length && !due.quotes.length) return { ...res, skipped: !res.planLoaded && !res.alerts };

  const db = await getDb();
  if (opts.now !== undefined) res.preview = []; // lokal sinov: yuboriladigan matnlarni qaytarish
  const release = (uid: number, key: string) => db.query("DELETE FROM sent_log WHERE user_id=$1 AND key=$2", [uid, key]);

  // 1) Ertalabki xabar
  for (const u of due.morning) {
    const key = `m:${date}`;
    if (!(await claim(Number(u.id), key))) continue;
    const text = await buildMorning(u, date).catch((e) => (console.error("[tick] morning:", e), null));
    if (!text) continue;
    res.preview?.push({ uid: Number(u.id), kind: "morning", text });
    const ok = await send(Number(u.id), text, { reply_markup: { inline_keyboard: [[{ text: "📱 Ilovani ochish", web_app: { url: appUrl } }]] } });
    if (ok) res.morning++;
    else await release(Number(u.id), key); // keyingi daqiqada qayta urinadi
  }
  if (due.morning.length) await db.query("DELETE FROM sent_log WHERE created_at < now() - interval '4 days'");

  // 2) Namoz eslatmalari
  for (const { u, p } of due.prayers) {
    const key = `p:${date}:${p}`;
    if (!(await claim(Number(u.id), key))) continue;
    const t = plan.times.get(u.region)!;
    const head = u.prayer_offset ? `⏰ ${u.prayer_offset} daqiqadan keyin <b>${PRAYER_NAMES[p]}</b> vaqti` : `🕌 <b>${PRAYER_NAMES[p]}</b> vaqti kirdi`;
    const text = `${head} — ${t[p]}\n<i>${esc(u.region)}${t.source === "hisob" ? "" : ""}</i>`;
    res.preview?.push({ uid: Number(u.id), kind: `prayer:${p}`, text });
    const ok = await send(Number(u.id), text, { reply_markup: prayButton(date, p, appUrl) });
    if (ok) res.prayer++;
    else await release(Number(u.id), key);
  }
  // 3) Kechki o'qish eslatmasi — faqat bugun hali o'qimagan va kitob o'qiyotganlarga
  for (const u of due.reads) {
    const key = `r:${date}`;
    const uid = Number(u.id);
    const reading = (await db.query("SELECT title, current_page, total_pages FROM books WHERE user_id=$1 AND status='oqiyapman' ORDER BY id DESC LIMIT 1", [uid])).rows[0];
    if (!reading && !u.read_goal) continue;
    const { streak, readToday } = await readingStreak(uid, date);
    if (readToday) continue;
    if (!(await claim(uid, key))) continue;
    const goal = u.read_goal ? `${u.read_goal} sahifa` : "bir necha sahifa";
    const left = reading?.total_pages ? ` (${reading.current_page}/${reading.total_pages})` : "";
    const text =
      (streak > 0
        ? `🔥 <b>${streak} kunlik streak</b> uzilmasin! Bugun hali o'qimadingiz.`
        : `📚 Bugun hali kitob o'qimadingiz.`) +
      (reading ? `\n«${esc(reading.title)}»${left} — ${goal} bo'lsa ham o'qing.` : `\nMaqsad: ${goal}.`) +
      `\n\nO'qib bo'lgach yozing: <code>/oqidim 10</code>`;
    res.preview?.push({ uid, kind: "read", text });
    const ok = await send(uid, text, { reply_markup: { inline_keyboard: [[{ text: "📖 O'qishni boshlash", web_app: { url: appUrl + "/#kitoblar" } }]] } });
    if (!ok) await release(uid, key);
  }

  // 3b) Rus tili: takrorlanadigan so'zlar bo'lsa va bugun hali mashq qilinmagan bo'lsa
  for (const u of due.rus) {
    const uid = Number(u.id);
    const key = `ru:${date}`;
    const st = await ruStatus(uid, date);
    if (st.reviewedToday > 0 || (!st.due && !st.fresh && !st.homework.length)) continue;
    if (!(await claim(uid, key))) continue;
    const text =
      `🇷🇺 <b>Rus tili</b>\n` +
      (st.due ? `🔁 Bugun <b>${st.due} ta so'z</b> takrorlash kerak — 5 daqiqa yetadi.` : "Bugun hali mashq qilmadingiz.") +
      (st.fresh ? `\n🆕 ${st.fresh} ta yangi so'z kutmoqda.` : "") +
      (st.homework.length ? `\n\n📌 Uy vazifasi:\n${st.homework.map((h) => `• ${esc(h.homework)}`).join("\n")}` : "");
    res.preview?.push({ uid, kind: "ru", text });
    const ok = await send(uid, text, { reply_markup: { inline_keyboard: [[{ text: "🔁 Takrorlash", web_app: { url: appUrl + "/#rus" } }], [{ text: "🎯 Shu yerda test", callback_data: "rt" }]] } });
    if (!ok) await release(uid, key);
  }

  // 3c) Yoqqan jumlalar — tasodifiy, lekin hammasi bir aylanmaguncha takrorlanmaydi
  for (const { u, slot } of due.quotes) {
    const uid = Number(u.id);
    const key = `q:${date}:${slot}`;
    if (!(await claim(uid, key))) continue;
    const qt = (
      await db.query(
        `SELECT q.id, q.text, q.page, b.title, b.author FROM quotes q LEFT JOIN books b ON b.id=q.book_id AND b.user_id=q.user_id
         WHERE q.user_id=$1 ORDER BY q.last_sent NULLS FIRST, random() LIMIT 1`,
        [uid]
      )
    ).rows[0];
    if (!qt) continue;
    const text =
      `💬 <i>«${esc(String(qt.text).slice(0, 900))}»</i>` +
      (qt.title ? `\n\n— <b>${esc(qt.title)}</b>${qt.author ? ", " + esc(qt.author) : ""}${qt.page ? ` · ${qt.page}-bet` : ""}` : "");
    res.preview?.push({ uid, kind: "quote", text });
    const ok = await send(uid, text, { reply_markup: { inline_keyboard: [[{ text: "📚 Kutubxona", web_app: { url: appUrl + "/#kitoblar" } }]] } });
    if (ok) await db.query("UPDATE quotes SET last_sent=now() WHERE id=$1", [qt.id]);
    else await release(uid, key);
  }

  // 4) Saharlik va iftorlik
  for (const { u, kind } of due.fasts) {
    const key = `f:${date}:${kind}`;
    if (!(await claim(Number(u.id), key))) continue;
    const t = plan.times.get(u.region)!;
    const h = hijri(date);
    const day = h.month === 9 ? ` · Ramazonning ${h.day}-kuni` : "";
    const text =
      kind === "sahar"
        ? `🌙 <b>Saharlik</b> — og'iz yopishga ${u.sahar_offset || 30} daqiqa qoldi (${t.bomdod})${day}\n<i>${esc(u.region)}</i>`
        : `🌇 <b>Iftorlik vaqti</b> — ${t.shom}${day}\nRo'zangiz qabul bo'lsin! 🤲\n<i>${esc(u.region)}</i>`;
    const extra =
      kind === "iftor"
        ? { reply_markup: { inline_keyboard: [[{ text: "✅ Ro'za tutdim", callback_data: `fs:${date}:tutdim` }, { text: "Tutmadim", callback_data: `fs:${date}:qoldi` }]] } }
        : {};
    res.preview?.push({ uid: Number(u.id), kind: `fast:${kind}`, text });
    const ok = await send(Number(u.id), text, extra);
    if (ok) res.prayer++;
    else await release(Number(u.id), key);
  }
  return res;
}
