import { NextResponse } from "next/server";
import { withUser } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPrices } from "@/lib/market";
import { alertLabel, fmtUsd, priceStep } from "@/lib/alerts";
import { tg } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/** POST { holding_id, on, mode: price|value, unit: usd|pct, step } — bildirishnomani yoqish/o'chirish */
export const POST = withUser(async (req, uid) => {
  const b = (await req.json().catch(() => ({}))) as { holding_id?: number; on?: boolean; mode?: string; unit?: string; step?: number };
  const db = await getDb();
  const h = (await db.query("SELECT id, coin, symbol, amount FROM holdings WHERE id=$1 AND user_id=$2", [Number(b.holding_id), uid])).rows[0];
  if (!h) throw new Error("Topilmadi");

  if (!b.on) {
    await db.query("UPDATE holdings SET alert_on=0 WHERE id=$1 AND user_id=$2", [h.id, uid]);
    return NextResponse.json({ ok: true, on: false });
  }
  const mode = b.mode === "value" ? "value" : "price";
  const unit = b.unit === "pct" ? "pct" : "usd";
  const step = Number(b.step);
  if (!(step > 0) || !Number.isFinite(step)) throw new Error("O'zgarish miqdorini kiriting");
  if (unit === "pct" && (step < 0.1 || step > 90)) throw new Error("Foiz 0.1 dan 90 gacha bo'lsin");
  if (mode === "value" && !(Number(h.amount) > 0)) throw new Error("Qiymat bo'yicha kuzatish uchun miqdor 0 dan katta bo'lsin");

  const { prices } = await getPrices([h.coin], true);
  const price = prices[h.coin]?.usd;
  if (!price) throw new Error("Hozirgi narxni olib bo'lmadi, birozdan keyin urinib ko'ring");

  await db.query(
    "UPDATE holdings SET alert_on=1, alert_mode=$3, alert_unit=$4, alert_step=$5, alert_anchor=$6, alert_last=NULL WHERE id=$1 AND user_id=$2",
    [h.id, uid, mode, unit, step, price]
  );

  // Botda tasdiq
  const s = priceStep({ alert_mode: mode, alert_unit: unit, alert_step: step, alert_anchor: price, amount: Number(h.amount) });
  const text =
    `🔔 <b>${h.symbol}</b> kuzatilmoqda: ${alertLabel({ alert_mode: mode, alert_unit: unit, alert_step: step })}\n` +
    `Hozirgi narx: ${fmtUsd(price)}\n` +
    `Xabar keladi: narx ≥ <b>${fmtUsd(price + s)}</b> yoki ≤ <b>${fmtUsd(Math.max(0, price - s))}</b> bo'lganda, keyin har navbatdagi qadamda.`;
  await tg("sendMessage", { chat_id: uid, text, parse_mode: "HTML" }).catch(() => {});
  return NextResponse.json({ ok: true, on: true, anchor: price, price_step: s });
});
