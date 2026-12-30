import { withUser } from "@/lib/api";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

// GET ?f=fayl&n=bet — skaner kitobning bitta beti (faqat egasiga)
export const GET = withUser(async (req, uid) => {
  const q = new URL(req.url).searchParams;
  const r = (
    await (await getDb()).query("SELECT p.img FROM book_pages p JOIN book_files f ON f.id=p.file_id WHERE p.file_id=$1 AND p.n=$2 AND f.user_id=$3", [Number(q.get("f")) || 0, Number(q.get("n")) || 0, uid])
  ).rows[0];
  if (!r) throw new Error("Topilmadi");
  return new Response(new Uint8Array(r.img as Buffer), { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=31536000, immutable" } });
});
