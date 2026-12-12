/**
 * Narx maqsadlari: «BTC $95 000 ga yetsa — sotaman».
 *  • 🟡 yaqinlashdi (masalan 1% qoldi) — bitta xabar
 *  • 🔴 yetdi — «signal»: foydalanuvchi «Ko'rdim» bosmaguncha har daqiqada xabar (ko'pi bilan SIGNAL_MAX marta)
 * Narx: Coinbase (real vaqtga yaqin, kalitsiz), bo'lmasa — CoinGecko.
 */
import { getDb } from "./db";
import { fetchCoinGecko } from "./market";
import { esc, tg } from "./telegram";
import { fmtUsd } from "./alerts";

export type Side = "sell" | "buy";
export type TargetState = "wait" | "near" | "hit" | "done";
export type Target = {
  id: number;
  user_id: number;
  coin: string;
  symbol: string;
  target: number;
  side: Side;
  note: string | null;
  approach_pct: number;
  dir: 1 | -1; // 1 — narx o'sib yetishi kerak, -1 — tushib
  state: TargetState;
  created_price: number;
  signals: number;
  near_at: string | null;
  hit_at: string | null;
  hit_price: number | null;
  ack_at: string | null;
  created_at: string;
};

export const SIGNAL_MAX = 15;

/* ---------------- Narx ---------------- */

/** Coinbase spot narxi (BTC-USD, ETH-USD …) */
async function coinbaseSpot(symbol: string): Promise<number | null> {
  try {
    const r = await fetch(`https://api.coinbase.com/v2/prices/${encodeURIComponent(symbol.toUpperCase())}-USD/spot`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { data?: { amount?: string } };
    const n = Number(j.data?.amount);
    return n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** Bir nechta tanga narxi: avval Coinbase, yetishmaganini CoinGecko'dan */
export async function livePrices(list: { coin: string; symbol: string }[]): Promise<Record<string, number>> {
  const uniq = [...new Map(list.map((x) => [x.coin, x])).values()];
  const out: Record<string, number> = {};
  await Promise.all(
    uniq.map(async (x) => {
      const p = await coinbaseSpot(x.symbol);
      if (p) out[x.coin] = p;
    })
  );
  const miss = uniq.filter((x) => !out[x.coin]).map((x) => x.coin);
  if (miss.length) {
    try {
      const cg = await fetchCoinGecko(miss);
      for (const [c, v] of Object.entries(cg)) out[c] = v.usd;
    } catch (e) {
      console.error("[targets] narx:", (e as Error).message);
    }
  }
  return out;
}

/** Statistika (AI'siz): 1 soat va 24 soatlik o'zgarish, 7 kunlik eng past/yuqori — Coinbase soatlik shamlari */
export async function marketStats(symbol: string): Promise<null | { ch1: number; ch24: number; lo7: number; hi7: number; last: number }> {
  try {
    const r = await fetch(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol.toUpperCase())}-USD/candles?granularity=3600`, {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": "moliya-app" },
      cache: "no-store",
    });
    if (!r.ok) return null;
    const c = (await r.json()) as [number, number, number, number, number, number][]; // [vaqt, low, high, open, close, hajm], yangisi birinchi
    if (!Array.isArray(c) || c.length < 25) return null;
    const last = c[0][4];
    const week = c.slice(0, 168);
    return {
      last,
      ch1: ((last - c[1][4]) / c[1][4]) * 100,
      ch24: ((last - c[24][4]) / c[24][4]) * 100,
      lo7: Math.min(...week.map((x) => x[1])),
      hi7: Math.max(...week.map((x) => x[2])),
    };
  } catch {
    return null;
  }
}

/* ---------------- Mantiq ---------------- */

/** Maqsadgacha qolgan masofa, % (manfiy — o'tib ketdi) */
export const distPct = (t: Pick<Target, "target" | "dir">, price: number) => ((t.dir > 0 ? t.target - price : price - t.target) / t.target) * 100;

/** Narx bo'yicha yangi holat (yoki null — o'zgarish yo'q) */
export function nextState(t: Pick<Target, "state" | "target" | "dir" | "approach_pct">, price: number): TargetState | null {
  const d = distPct(t, price);
  if (t.state === "done" || t.state === "hit") return null;
  if (d <= 0) return "hit";
  if (t.state === "wait" && d <= t.approach_pct) return "near";
  // Yaqinlashib, keyin uzoqlashsa — yana kutish (keyingi yaqinlashuvda qayta xabar)
  if (t.state === "near" && d > t.approach_pct * 2) return "wait";
  return null;
}

const sideLabel = (s: Side) => (s === "sell" ? "SOTISH" : "SOTIB OLISH");
const sideEmoji = (s: Side) => (s === "sell" ? "💰" : "🛒");
const pct = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2) + "%";

function statsLines(st: Awaited<ReturnType<typeof marketStats>>) {
  if (!st) return "";
  return `\n\n📊 1 soat: <b>${pct(st.ch1)}</b> · 24 soat: <b>${pct(st.ch24)}</b>\n7 kun: ${fmtUsd(st.lo7)} — ${fmtUsd(st.hi7)}`;
}

export function nearText(t: Target, price: number, st: Awaited<ReturnType<typeof marketStats>>) {
  const d = distPct(t, price);
  return (
    `🟡 <b>${t.symbol} maqsadga yaqinlashdi</b>\n` +
    `Hozir: <b>${fmtUsd(price)}</b> → maqsad: <b>${fmtUsd(t.target)}</b> (${d.toFixed(2)}% qoldi, ${fmtUsd(Math.abs(t.target - price))})\n` +
    `${sideEmoji(t.side)} Reja: <b>${sideLabel(t.side)}</b>${t.note ? ` — ${esc(t.note)}` : ""}\n` +
    `Tayyorlaning: birjani oching.` +
    statsLines(st)
  );
}

export function hitText(t: Target, price: number, n: number, st: Awaited<ReturnType<typeof marketStats>>) {
  return (
    `🚨🚨🚨 <b>${t.symbol} ${fmtUsd(t.target)} GA YETDI!</b>\n` +
    `Hozirgi narx: <b>${fmtUsd(price)}</b>\n` +
    `${sideEmoji(t.side)} <b>${sideLabel(t.side)} VAQTI</b>${t.note ? `\n📝 ${esc(t.note)}` : ""}` +
    (n > 1 ? `\n\n🔁 ${n}-eslatma — to'xtatish uchun «Ko'rdim» ni bosing` : "") +
    statsLines(st)
  );
}

export const hitKeyboard = (id: number, appUrl: string) => ({
  inline_keyboard: [[{ text: "✅ Ko'rdim — to'xtat", callback_data: `pt:ack:${id}` }], [{ text: "📊 Ilovani ochish", web_app: { url: appUrl + "/#moliya-crypto" } }]],
});

/* ---------------- Baza ---------------- */

const num = (r: Record<string, unknown>): Target =>
  ({
    ...r,
    id: Number(r.id),
    user_id: Number(r.user_id),
    target: Number(r.target),
    approach_pct: Number(r.approach_pct),
    dir: Number(r.dir) as 1 | -1,
    created_price: Number(r.created_price),
    signals: Number(r.signals),
    hit_price: r.hit_price == null ? null : Number(r.hit_price),
  }) as Target;

export async function activeTargets(): Promise<Target[]> {
  const db = await getDb();
  return (await db.query("SELECT * FROM price_targets WHERE state <> 'done' ORDER BY id")).rows.map(num);
}

export async function userTargets(uid: number): Promise<Target[]> {
  const db = await getDb();
  return (
    await db.query("SELECT * FROM price_targets WHERE user_id=$1 AND (state <> 'done' OR ack_at > now() - interval '30 days') ORDER BY state='done', target DESC", [uid])
  ).rows.map(num);
}

/** Holatni almashtirish — faqat kutilgan holatdan (ikki server nusxasi ikki marta yubormasin) */
export async function moveState(t: Target, to: TargetState, price: number): Promise<boolean> {
  const db = await getDb();
  const extra = to === "near" ? ", near_at=now()" : to === "hit" ? ", hit_at=now(), hit_price=$4, signals=1, last_signal=now()" : "";
  const params: unknown[] = [t.id, to, t.state];
  if (to === "hit") params.push(price);
  const r = await db.query(`UPDATE price_targets SET state=$2${extra} WHERE id=$1 AND state=$3`, params);
  return !!r.rowCount;
}

/** Signal takrori: hali «Ko'rdim» bosilmagan bo'lsa, hisoblagichni oshiradi */
export async function bumpSignal(id: number): Promise<number | null> {
  const db = await getDb();
  const r = await db.query(
    `UPDATE price_targets SET signals=signals+1, last_signal=now()
     WHERE id=$1 AND state='hit' AND signals < $2 AND last_signal < now() - interval '50 seconds' RETURNING signals`,
    [id, SIGNAL_MAX]
  );
  return r.rows[0] ? Number(r.rows[0].signals) : null;
}

export async function ackTarget(uid: number, id: number) {
  const db = await getDb();
  const r = await db.query("UPDATE price_targets SET state='done', ack_at=now() WHERE id=$1 AND user_id=$2 AND state <> 'done' RETURNING symbol, target", [id, uid]);
  return r.rows[0] as { symbol: string; target: number } | undefined;
}

/** Tick'dan: maqsadlarni tekshirish va xabar yuborish */
export async function checkTargets(list: Target[], appUrl: string, send: (uid: number, text: string, extra?: Record<string, unknown>) => Promise<boolean>) {
  if (!list.length) return { sent: 0, changed: false };
  const prices = await livePrices(list);
  let sent = 0;
  let changed = false;
  const stats = new Map<string, Awaited<ReturnType<typeof marketStats>>>();
  const getStats = async (sym: string) => {
    if (!stats.has(sym)) stats.set(sym, await marketStats(sym));
    return stats.get(sym)!;
  };
  for (const t of list) {
    const price = prices[t.coin];
    if (!price) continue;
    // Signal davom etyapti — har daqiqada takror
    if (t.state === "hit") {
      const n = await bumpSignal(t.id);
      if (n == null) {
        changed = true; // «Ko'rdim» bosilgan yoki limit tugagan
        continue;
      }
      t.signals = n;
      await send(t.user_id, hitText(t, price, n, n % 5 === 0 ? await getStats(t.symbol) : null), { reply_markup: hitKeyboard(t.id, appUrl) });
      sent++;
      continue;
    }
    const to = nextState(t, price);
    if (!to) continue;
    if (!(await moveState(t, to, price))) {
      changed = true;
      continue;
    }
    changed = true;
    const from = t.state;
    t.state = to;
    if (to === "near") {
      await send(t.user_id, nearText(t, price, await getStats(t.symbol)), {
        reply_markup: { inline_keyboard: [[{ text: "📊 Ilovani ochish", web_app: { url: appUrl + "/#moliya-crypto" } }]] },
      });
      sent++;
    } else if (to === "hit") {
      t.signals = 1;
      await send(t.user_id, hitText(t, price, 1, await getStats(t.symbol)), { reply_markup: hitKeyboard(t.id, appUrl) });
      sent++;
    } else if (to === "wait" && from === "near") {
      // jim: narx uzoqlashdi, keyingi yaqinlashuvda yana xabar keladi
    }
  }
  return { sent, changed };
}

/** Maqsad qo'shilganda botda tasdiq */
export async function confirmTarget(t: Target, price: number) {
  await tg("sendMessage", {
    chat_id: t.user_id,
    parse_mode: "HTML",
    text:
      `🎯 <b>${t.symbol}</b> maqsadi qo'shildi: <b>${fmtUsd(t.target)}</b> — ${sideLabel(t.side).toLowerCase()}\n` +
      `Hozir: ${fmtUsd(price)} (${distPct(t, price).toFixed(2)}% qoldi)\n` +
      `🟡 ${t.approach_pct}% qolganda ogohlantiraman, 🚨 yetganda «Ko'rdim» bosmaguningizcha har daqiqada signal beraman.\n\n` +
      `💡 Signalni eshitish uchun: shu chatni oching → yuqoridagi nom → 🔔 Notifications → baland ovoz tanlang.`,
  }).catch(() => {});
}
