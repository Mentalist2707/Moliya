"use client";

/** Narx maqsadlari: «BTC $95 000 ga yetsa — sotaman». Yaqinlashganda va yetganda bot signal beradi */
import { useCallback, useEffect, useState } from "react";
import { api, Confirm, Field, Sheet, useStore } from "./ui";
import { fmtUsd } from "@/lib/alerts";
import type { Target } from "@/lib/targets";

type Resp = {
  targets: Target[];
  prices: Record<string, number>;
  stats: { ch1: number; ch24: number; lo7: number; hi7: number; last: number } | null;
  coins: Record<string, string>;
};

const pc = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(2) + "%";
const dist = (t: Target, p: number) => ((t.dir > 0 ? t.target - p : p - t.target) / t.target) * 100;

export default function Targets() {
  const { toast } = useStore();
  const [r, setR] = useState<Resp | null>(null);
  const [form, setForm] = useState(false);
  const [del, setDel] = useState<Target | null>(null);
  const load = useCallback(async () => {
    try {
      setR(await api<Resp>("/api/targets"));
    } catch (e) {
      toast("Maqsadlar: " + (e as Error).message);
    }
  }, [toast]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000); // narx har 30 soniyada yangilanadi
    return () => clearInterval(t);
  }, [load]);

  const btc = r?.prices.bitcoin;
  const act = (r?.targets ?? []).filter((t) => t.state !== "done");
  const done = (r?.targets ?? []).filter((t) => t.state === "done");
  const patch = async (id: number, action: string, msg: string) => {
    await api("/api/targets", "PATCH", { id, action }).then(() => toast(msg)).catch((e) => toast("Xatolik: " + (e as Error).message));
    load();
  };

  return (
    <div className="card tg-card">
      <div className="tg-head">
        <div>
          <small>₿ Bitcoin · jonli narx</small>
          <b className="num">{btc ? fmtUsd(btc) : "…"}</b>
          {r?.stats && (
            <span>
              1 soat <i style={{ color: r.stats.ch1 >= 0 ? "var(--money)" : "var(--bad)" }}>{pc(r.stats.ch1)}</i> · 24 soat{" "}
              <i style={{ color: r.stats.ch24 >= 0 ? "var(--money)" : "var(--bad)" }}>{pc(r.stats.ch24)}</i> · 7 kun {fmtUsd(r.stats.lo7)}–{fmtUsd(r.stats.hi7)}
            </span>
          )}
        </div>
        <button className="btn brand sm" onClick={() => setForm(true)}>
          🎯 Maqsad
        </button>
      </div>

      {act.length === 0 && (
        <p className="tg-empty">
          Narx belgilang — masalan <b>$95 000 da sotaman</b>. Narx 1% yaqinlashganda bot ogohlantiradi, yetganda esa «Ko&apos;rdim» bosmaguningizcha har daqiqada signal beradi.
        </p>
      )}

      {act.map((t) => {
        const p = r?.prices[t.coin];
        const d = p ? dist(t, p) : null;
        // Progress: yaratilgan narxdan maqsadgacha qancha yo'l bosildi
        const prog = p ? Math.min(100, Math.max(0, ((p - t.created_price) / (t.target - t.created_price)) * 100)) : 0;
        return (
          <div key={t.id} className={"tg-row " + t.state}>
            <div className="tg-row-top">
              <span className={"pill " + (t.side === "sell" ? "good" : "blue")}>{t.side === "sell" ? "💰 Sotish" : "🛒 Sotib olish"}</span>
              <b className="num">
                {t.symbol} {fmtUsd(t.target)}
              </b>
              <span className="tg-st">
                {t.state === "hit" ? "🚨 YETDI" : t.state === "near" ? "🟡 Yaqin" : d !== null ? `${d.toFixed(2)}% qoldi` : ""}
              </span>
            </div>
            <div className="bar">
              <b style={{ width: prog + "%", background: t.state === "hit" ? "var(--bad)" : t.state === "near" ? "var(--warn)" : undefined }} />
            </div>
            <div className="tg-row-bot">
              <span>
                {p ? `${fmtUsd(Math.abs(t.target - p))} ${t.dir > 0 ? "o'sishi" : "tushishi"} kerak` : ""}
                {t.note ? ` · ${t.note}` : ""}
              </span>
              {t.state === "hit" ? (
                <button className="link" onClick={() => patch(t.id, "ack", "Signal to'xtatildi")}>
                  ✅ Ko&apos;rdim
                </button>
              ) : (
                <button className="link muted" onClick={() => setDel(t)}>
                  O&apos;chirish
                </button>
              )}
            </div>
          </div>
        );
      })}

      {done.length > 0 && (
        <details className="tg-done">
          <summary>Bajarilganlar ({done.length})</summary>
          {done.map((t) => (
            <div key={t.id} className="tg-row-bot">
              <span>
                {t.side === "sell" ? "💰" : "🛒"} {t.symbol} {fmtUsd(t.target)} {t.hit_price ? `— yetdi (${fmtUsd(t.hit_price)})` : "— to'xtatildi"}
              </span>
              <span style={{ display: "flex", gap: 10 }}>
                <button className="link" onClick={() => patch(t.id, "restart", "Qayta kuzatilmoqda")}>
                  ↻ Qayta
                </button>
                <button className="link muted" onClick={() => setDel(t)}>
                  ✕
                </button>
              </span>
            </div>
          ))}
        </details>
      )}

      {form && <TargetForm price={btc ?? null} onClose={() => setForm(false)} onSaved={load} />}
      {del && (
        <Confirm
          text={`${del.symbol} ${fmtUsd(del.target)} maqsadi o'chiriladi.`}
          onClose={() => setDel(null)}
          onYes={async () => {
            await api("/api/targets", "DELETE", { id: del.id });
            setDel(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function TargetForm({ price, onClose, onSaved }: { price: number | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useStore();
  const [side, setSide] = useState<"sell" | "buy">("sell");
  const [target, setTarget] = useState("");
  const [note, setNote] = useState("");
  const [approach, setApproach] = useState("1");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const n = Number(target.replace(/[\s,]/g, ""));
  const diff = price && n > 0 ? ((n - price) / price) * 100 : null;
  // Tez tanlash: hozirgi narxdan ±2/5/10%
  const quick = price ? (side === "sell" ? [2, 5, 10] : [-2, -5, -10]).map((p) => Math.round((price * (1 + p / 100)) / 100) * 100) : [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      await api("/api/targets", "POST", { coin: "bitcoin", target: n, side, note, approach_pct: Number(approach) });
      toast("🎯 Maqsad qo'shildi — botda tasdiq keldi");
      onSaved();
      onClose();
    } catch (e2) {
      setErr((e2 as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet title="🎯 Bitcoin narx maqsadi" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <div className="seg" role="radiogroup" aria-label="Reja">
          <button type="button" aria-pressed={side === "sell"} onClick={() => setSide("sell")}>
            💰 Sotaman
          </button>
          <button type="button" aria-pressed={side === "buy"} onClick={() => setSide("buy")}>
            🛒 Sotib olaman
          </button>
        </div>
        <Field label="Qaysi narxda? ($)" htmlFor="tg-price" hint={price ? `Hozir: ${fmtUsd(price)}${diff !== null ? ` · farq ${diff > 0 ? "+" : ""}${diff.toFixed(2)}%` : ""}` : undefined}>
          <input id="tg-price" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d.,\s]/g, ""))} placeholder="95000" required style={{ fontSize: 22, fontWeight: 700 }} />
        </Field>
        {quick.length > 0 && (
          <div className="chips">
            {quick.map((q) => (
              <button key={q} type="button" onClick={() => setTarget(String(q))}>
                {fmtUsd(q)} ({(((q - price!) / price!) * 100).toFixed(0)}%)
              </button>
            ))}
          </div>
        )}
        <Field label="Qancha qolganda ogohlantirsin?" htmlFor="tg-ap">
          <select id="tg-ap" value={approach} onChange={(e) => setApproach(e.target.value)}>
            {["0.5", "1", "2", "3", "5"].map((x) => (
              <option key={x} value={x}>
                {x}% qolganda{price ? ` (≈ ${fmtUsd((price * Number(x)) / 100)})` : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Izoh (ixtiyoriy)" htmlFor="tg-note" hint="Signal kelganda shu yozuv ko'rinadi">
          <input id="tg-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="0.01 BTC sotaman, Binance" maxLength={200} />
        </Field>
        <p className="alert-preview">
          🟡 {approach}% qolganda — bitta xabar.
          <br />🚨 Narx yetganda — «Ko&apos;rdim» bosmaguningizcha <b>har daqiqada</b> signal (15 tagacha).
          <br />💡 Telegram&apos;da bot chati uchun baland ovozli bildirishnoma qo&apos;ying.
        </p>
        {err && <p className="err">{err}</p>}
        <div className="foot">
          <button type="button" className="btn soft" onClick={onClose}>
            Bekor
          </button>
          <button className="btn brand" disabled={busy || !(n > 0)}>
            {busy ? "Saqlanmoqda…" : "Qo'shish"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
