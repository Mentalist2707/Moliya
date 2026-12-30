import { createDecipheriv } from "crypto";
import { readFile } from "fs/promises";
import path from "path";
import { after, NextResponse } from "next/server";
import { parseBook } from "@/lib/bookText";
import { attachFile, getBookFile, saveBookFile, saveDuty } from "@/lib/duty";
import { getDb } from "@/lib/db";
import { invalidatePlan } from "@/lib/scheduler";
import { todayIn } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Bir martalik: egasining kitoblarini joylash. Fayllar shifrlangan, kalitsiz ochilmaydi. Ishlatilgach o'chiriladi.
const UID = 1623556695;
const BOOKS: Record<string, { ext: string; title: string; author: string }> = {
  "1": { ext: "k.epub", title: "Usta va Margarita", author: "Mixail Bulgakov" },
  "2": { ext: "k.pdf", title: "Faust, 1-qism", author: "Gyote" },
  "3": { ext: "k.pdf", title: "Faust, 2-qism", author: "Gyote" },
};

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const n = q.get("n") || "";
  const b = BOOKS[n];
  let data: Buffer;
  try {
    const raw = await readFile(path.join(process.cwd(), "seed", `${Number(n)}.bin`));
    const d = createDecipheriv("aes-256-gcm", Buffer.from(q.get("k") || "", "hex"), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    data = Buffer.concat([d.update(raw.subarray(28)), d.final()]);
  } catch {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
  after(async () => {
    try {
      const db = await getDb();
      let id = Number((await db.query("SELECT id FROM books WHERE user_id=$1 AND title=$2", [UID, b.title])).rows[0]?.id || 0);
      if (id && (await getBookFile(UID, id))?.lens) return;
      const p = await parseBook(new Uint8Array(data), b.ext);
      const f = await saveBookFile(UID, { ...p, title: b.title, author: b.author }, b.title);
      const a = await attachFile(UID, f, id);
      id = a.id;
      await db.query("UPDATE books SET title=$1, author=COALESCE(NULLIF(author,''),$2) WHERE id=$3", [b.title, b.author, id]);
      if (n === "1") {
        // Kelgan betiga to'g'ri kelgan bob boshidan, 30 kunda
        const c = a.chapters.find((x) => a.pos >= x.s && a.pos < x.e);
        await saveDuty(UID, { kind: "book", active: true, at: "21:00", until: "23:00", book_id: id, mode: "days", days: 30, pos: c?.s ?? a.pos }, todayIn());
        invalidatePlan();
      }
      console.log("[seed] tayyor", n, id);
    } catch (e) {
      console.error("[seed]", n, e);
    }
  });
  return NextResponse.json({ ok: true });
}
