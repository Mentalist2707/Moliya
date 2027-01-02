import { NextResponse } from "next/server";
import { MUSIC } from "@/lib/ambient";
export const dynamic = "force-dynamic";
// Vaqtinchalik: musiqa havolalarini tekshirish
export async function GET() {
  const out = [];
  for (const t of Object.values(MUSIC).flat()) {
    const r = await fetch(t!.url, { headers: { Range: "bytes=0-199", "User-Agent": "MoliyaApp/1.0 (https://moliya-snowy.vercel.app)" } }).catch((e) => ({ status: 0, headers: new Headers({ "content-type": String(e) }) }));
    out.push([t!.t, r.status, r.headers.get("content-type"), r.headers.get("content-range")]);
  }
  return NextResponse.json(out);
}
