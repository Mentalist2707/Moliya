import { after, NextResponse } from "next/server";
import { withUser } from "@/lib/api";
import { getDb } from "@/lib/db";
import { appUrl } from "@/lib/telegram";
import { confirmTarget, livePrices, marketStats, userTargets, type Target } from "@/lib/targets";

export const dynamic = "force-dynamic";

const COINS: Record<string, string> = { bitcoin: "BTC", ethereum: "ETH", solana: "SOL", "the-open-network": "TON", binancecoin: "BNB" };

/** Rejalashtiruvchiga yangilanishni bildirish (maqsadlar darhol kuzatila boshlasin) */
function poke(req: Request) {
  const key = process.env.CRON_SECRET;
  if (!key) return;
  after(() => fetch(`${appUrl(req)}/api/cron/tick?reload=1&key=${encodeURIComponent(key)}`).then(() => undefined).catch(() => undefined));
}

/** GET — maqsadlar, joriy narx va statistika */
export const GET = withUser(async (_req, uid) => {
  const list = await userTargets(uid);
  const coins = [{ coin: "bitcoin", symbol: "BTC" }, ...list.map((t) => ({ coin: t.coin, symbol: t.symbol }))];
  const [prices, stats] = await Promise.all([livePrices(coins), marketStats("BTC")]);
  return NextResponse.json({ targets: list, prices, stats, coins: COINS });
});

/** POST { coin?, target, side: sell|buy, note?, approach_pct? } */
export const POST = withUser(async (req, uid) => {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const coin = typeof b.coin === "string" && COINS[b.coin] ? b.coin : "bitcoin";
  const symbol = COINS[coin];
  const target = Number(b.target);
  if (!(target > 0) || !Number.isFinite(target)) throw new Error("Narxni kiriting");
  const side = b.side === "buy" ? "buy" : "sell";
  const approach = Math.min(10, Math.max(0.1, Number(b.approach_pct) || 1));
  const price = (await livePrices([{ coin, symbol }]))[coin];
  if (!price) throw new Error("Hozirgi narxni olib bo'lmadi, birozdan keyin urinib ko'ring");
  if (Math.abs(target - price) / price < 0.0005) throw new Error("Bu narx hozirgi narxga juda yaqin");
  const dir = target > price ? 1 : -1;
  const db = await getDb();
  const count = Number((await db.query("SELECT count(*)::int n FROM price_targets WHERE user_id=$1 AND state<>'done'", [uid])).rows[0].n);
  if (count >= 20) throw new Error("Ko'pi bilan 20 ta faol maqsad");
  const note = typeof b.note === "string" && b.note.trim() ? b.note.trim().slice(0, 200) : null;
  const r = await db.query(
    `INSERT INTO price_targets (user_id, coin, symbol, target, side, note, approach_pct, dir, created_price)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [uid, coin, symbol, target, side, note, approach, dir, price]
  );
  const t = { ...r.rows[0], id: Number(r.rows[0].id), user_id: uid, target, approach_pct: approach, dir } as Target;
  await confirmTarget(t, price);
  poke(req);
  return NextResponse.json({ ok: true, id: t.id });
});

/** DELETE { id } — o'chirish; PATCH { id, action: "ack" | "restart" } */
export const DELETE = withUser(async (req, uid) => {
  const b = (await req.json().catch(() => ({}))) as { id?: number };
  const db = await getDb();
  await db.query("DELETE FROM price_targets WHERE id=$1 AND user_id=$2", [Number(b.id), uid]);
  poke(req);
  return NextResponse.json({ ok: true });
});

export const PATCH = withUser(async (req, uid) => {
  const b = (await req.json().catch(() => ({}))) as { id?: number; action?: string };
  const db = await getDb();
  if (b.action === "ack") {
    await db.query("UPDATE price_targets SET state='done', ack_at=now() WHERE id=$1 AND user_id=$2 AND state<>'done'", [Number(b.id), uid]);
  } else if (b.action === "restart") {
    // Qayta kuzatish: hozirgi narxga nisbatan yo'nalishni yangidan hisoblaymiz
    const t = (await db.query("SELECT coin, symbol, target FROM price_targets WHERE id=$1 AND user_id=$2", [Number(b.id), uid])).rows[0];
    if (!t) throw new Error("Topilmadi");
    const price = (await livePrices([{ coin: t.coin, symbol: t.symbol }]))[t.coin];
    if (!price) throw new Error("Narxni olib bo'lmadi");
    await db.query(
      `UPDATE price_targets SET state='wait', dir=$3, created_price=$4, signals=0, last_signal=NULL, near_at=NULL, hit_at=NULL, hit_price=NULL, ack_at=NULL
       WHERE id=$1 AND user_id=$2`,
      [Number(b.id), uid, Number(t.target) > price ? 1 : -1, price]
    );
  }
  poke(req);
  return NextResponse.json({ ok: true });
});
