/** Kripto narx bildirishnomalari: narx (yoki sizdagi qiymat) oxirgi xabardan beri ±qadamga o'zgarsa */

export type AlertMode = "price" | "value";
export type AlertUnit = "usd" | "pct";
export type AlertRow = {
  id: number;
  user_id: number;
  coin: string;
  symbol: string;
  amount: number;
  alert_mode: AlertMode;
  alert_unit: AlertUnit;
  alert_step: number;
  alert_anchor: number;
};

/** Qadam narx birligida: $2 qiymat o'zgarishi = $2 / miqdor narx o'zgarishi */
export function priceStep(a: Pick<AlertRow, "alert_mode" | "alert_unit" | "alert_step" | "alert_anchor" | "amount">): number {
  if (!(a.alert_step > 0) || !(a.alert_anchor > 0)) return 0;
  if (a.alert_unit === "pct") return (a.alert_anchor * a.alert_step) / 100;
  if (a.alert_mode === "value") return a.amount > 0 ? a.alert_step / a.amount : 0;
  return a.alert_step;
}

/** Chegara kesib o'tildimi? Ha bo'lsa — yo'nalish va yangi tayanch narx */
export function checkAlert(a: AlertRow, price: number): null | { dir: 1 | -1; steps: number; newAnchor: number } {
  const s = priceStep(a);
  if (!(s > 0) || !(price > 0)) return null;
  const diff = price - a.alert_anchor;
  const steps = Math.floor(Math.abs(diff) / s + 1e-9);
  if (steps < 1) return null;
  const dir = diff > 0 ? 1 : -1;
  // $ rejimida — to'r bo'yicha (har +2$ da), % rejimida — joriy narxdan qayta hisob
  const newAnchor = a.alert_unit === "pct" ? price : a.alert_anchor + dir * steps * s;
  return { dir, steps, newAnchor };
}

export const fmtUsd = (n: number) => {
  const a = Math.abs(n);
  const f = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
  return (n < 0 ? "−$" : "$") + a.toLocaleString("en-US", { minimumFractionDigits: f, maximumFractionDigits: f });
};

/** Sozlamaning qisqa tavsifi: «narx ±$2», «qiymat ±5%» */
export function alertLabel(a: { alert_mode?: string; alert_unit?: string; alert_step?: number | null }) {
  const st = a.alert_unit === "pct" ? `${a.alert_step}%` : fmtUsd(Number(a.alert_step || 0));
  return `${a.alert_mode === "value" ? "qiymat" : "narx"} ±${st}`;
}

export function alertText(a: AlertRow, price: number, hit: { dir: 1 | -1 }, change24: number | null) {
  const d = price - a.alert_anchor;
  const pct = (d / a.alert_anchor) * 100;
  const up = hit.dir > 0;
  const value = a.amount * price;
  const vd = a.amount * d;
  const lines = [
    `${up ? "📈" : "📉"} <b>${a.symbol}</b> ${up ? "oshdi" : "tushdi"}: <b>${fmtUsd(price)}</b>`,
    `Oxirgi xabardan beri: ${fmtUsd(a.alert_anchor)} → ${fmtUsd(price)} (${up ? "+" : "−"}${fmtUsd(Math.abs(d)).replace(/^−/, "")}, ${up ? "+" : "−"}${Math.abs(pct).toFixed(2)}%)`,
  ];
  if (a.amount > 0)
    lines.push(`Sizda: ${Number(a.amount.toPrecision(8))} ${a.symbol} = <b>${fmtUsd(value)}</b> (${vd >= 0 ? "+" : "−"}${fmtUsd(Math.abs(vd)).replace(/^−/, "")})`);
  if (change24 !== null) lines.push(`24 soat: ${change24 >= 0 ? "+" : "−"}${Math.abs(change24).toFixed(2)}%`);
  lines.push(`<i>Sozlama: ${alertLabel(a)}</i>`);
  return lines.join("\n");
}
