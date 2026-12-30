import { after, NextResponse } from "next/server";
import { withUser } from "@/lib/api";
import { clearNag, dutyOverview, finishDuty, moreDuty, readPortion, saveDuty, saveMark, savePaperChapters, type Kind } from "@/lib/duty";
import { invalidatePlan } from "@/lib/scheduler";
import { todayIn } from "@/lib/telegram";

export const dynamic = "force-dynamic";

const kindOf = (v: unknown): Kind => (v === "book" ? "book" : "quran");

export const GET = withUser(async (_req, uid) => NextResponse.json(await dutyOverview(uid, todayIn())));

// POST { action: "read" | "done" | "save" | "chapters", kind, … }
export const POST = withUser(async (req, uid) => {
  const b = await req.json().catch(() => ({}));
  const date = todayIn();
  const kind = kindOf(b.kind);
  if (b.action === "read" || b.action === "more") {
    if (b.action === "more") await moreDuty(uid, kind, date);
    const r = await readPortion(uid, kind, date);
    after(() => clearNag(uid, kind, date).catch((e) => console.error("[duty]", e)));
    return NextResponse.json(r);
  }
  if (b.action === "mark") {
    await saveMark(uid, kind, String(b.key || ""), Number.isInteger(b.i) && b.i >= 0 ? b.i : null);
    return NextResponse.json({ ok: true });
  }
  if (b.action === "done") return NextResponse.json(await finishDuty(uid, kind, date, Number(b.from)));
  if (b.action === "chapters") await savePaperChapters(uid, Number(b.book_id), String(b.text || ""));
  else if (b.action === "save") await saveDuty(uid, b, date);
  else throw new Error("Noma'lum amal");
  invalidatePlan();
  return NextResponse.json(await dutyOverview(uid, date));
});
