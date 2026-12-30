import { strFromU8, unzipSync } from "fflate";
import { scanToPng, type ScanPage } from "./scan";

/** Elektron kitob faylidan faqat matnni ajratib olish: abzatslar + boblar */
export type Chapter = { t: string; s: number; e: number }; // [s, e) — abzats (yoki qog'oz kitobda bet) oralig'i
export type Parsed = { title?: string; author?: string; paras: string[]; chapters: Chapter[]; scan?: ScanSource };
export type ScanSource = { pages: number; page: (n: number) => Promise<ScanPage> };
type Block = { t: string; h: boolean; ids: string[] };

export const BOOK_EXT = /\.(epub|fb2|fb2\.zip|txt|pdf|docx|zip)$/i;

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…", shy: "", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’" };
const cp = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const unent = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, k: string) => (k[0] === "#" ? cp(k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10)) : (ENT[k.toLowerCase()] ?? m)));
const clean = (s: string) => unent(s).replace(/\u00ad/g, "").replace(/\s+/g, " ").trim();
const attr = (tag: string, name: string) => unent(new RegExp(`(?:^|\\s)${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(2).find((x) => x !== undefined) ?? "");

function decode(u8: Uint8Array): string {
  if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(u8);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(u8);
  const enc = /encoding\s*=\s*["']([\w-]+)["']/i.exec(strFromU8(u8.subarray(0, 200), true))?.[1];
  if (enc && !/utf-?8/i.test(enc)) {
    try {
      return new TextDecoder(enc).decode(u8);
    } catch {}
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    return new TextDecoder("windows-1251").decode(u8);
  }
}

const BLOCK = /^(p|div|h[1-6]|li|br|tr|td|blockquote|section|title|subtitle|v|stanza|text-author|epigraph|body|hr|dt|dd|pre)$/;

/** (X)HTML / FB2 → bloklar. heading — sarlavha teglari */
function toBlocks(src: string, heading: RegExp): Block[] {
  const html = src.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, "").replace(/<(script|style|head|binary|description)\b[\s\S]*?<\/\1>/gi, "");
  const out: Block[] = [];
  let buf = "";
  let depth = 0;
  let head = "";
  let ids: string[] = [];
  const flush = () => {
    const t = clean(buf);
    buf = "";
    if (!t) return;
    if (depth) head = head ? `${head}. ${t}` : t;
    else {
      out.push({ t, h: false, ids });
      ids = [];
    }
  };
  for (const m of html.matchAll(/<(\/?)([\w:-]+)([^>]*)>|([^<]+)/g)) {
    if (m[4] !== undefined) {
      buf += m[4];
      continue;
    }
    const tag = m[2].toLowerCase().replace(/^\w+:/, "");
    const close = !!m[1];
    if (BLOCK.test(tag)) flush();
    if (!close) {
      const id = attr(m[3], "id") || (tag === "a" ? attr(m[3], "name") : "");
      if (id) ids.push(id);
    }
    if (heading.test(tag) && !/\/\s*$/.test(m[3])) {
      if (!close) depth++;
      else if (depth) {
        depth--;
        if (!depth && head) {
          out.push({ t: head, h: true, ids });
          ids = [];
          head = "";
        }
      }
    }
  }
  depth = 0;
  flush();
  return out;
}

const CH_WORD = /^((\d{1,3}|[IVXLC]{1,7}|[\p{L}'‘’ʻʼ]+(nchi|inchi)?)[\s.-]*(bob|боб|qism|қисм)\b|(глава|часть|bob|боб|chapter|part|qism|қисм)\s+[\p{L}\d]+|(эпилог|пролог|epilog|prolog|muqaddima|муқаддима|so'ngso'z|xotima|хотима|epilogue|prologue|предисловие|послесловие)$)/iu;
const looksChapter = (t: string) => t.length <= 90 && CH_WORD.test(t.replace(/[.:»"]+$/, ""));

/** Boblarni yig'ish: juda qisqa "bob"lar (masalan, "Birinchi qism" varag'i) keyingisiga qo'shiladi */
function build(blocks: { t: string }[], starts: { i: number; t: string }[], meta: { title?: string; author?: string }): Parsed {
  const paras = blocks.map((b) => b.t);
  const chars = paras.reduce((a, p) => a + p.length, 0);
  if (chars < 500) throw new Error("Faylda matn topilmadi. Skaner qilingan (rasm) PDF bo'lishi mumkin — EPUB, FB2 yoki matnli PDF yuboring.");
  const size = (a: number, b: number) => paras.slice(a, b).reduce((x, p) => x + p.length, 0);
  const st = [...new Map(starts.sort((a, b) => a.i - b.i).map((x) => [x.i, x])).values()];
  let ch: Chapter[] = st.map((x, k) => ({ t: x.t.slice(0, 120), s: x.i, e: st[k + 1]?.i ?? paras.length }));
  const merged: Chapter[] = [];
  let carry: Chapter | null = null;
  for (const c of ch) {
    const cur: Chapter = carry ? { t: `${carry.t} · ${c.t}`.slice(0, 120), s: carry.s, e: c.e } : c;
    carry = null;
    if (size(c.s, c.e) < 400 && c !== ch[ch.length - 1]) carry = cur;
    else merged.push(cur);
  }
  ch = merged;
  if (ch.length && ch[0].s > 0) {
    if (size(0, ch[0].s) > 1500) ch.unshift({ t: "Kirish", s: 0, e: ch[0].s });
    else ch[0].s = 0;
  }
  if (ch.length < 2) {
    // Bob topilmadi — teng qismlarga bo'lamiz
    ch = [];
    let s = 0;
    let n = 0;
    paras.forEach((p, i) => {
      n += p.length;
      if (n >= 18000 || i === paras.length - 1) {
        ch.push({ t: `${ch.length + 1}-qism`, s, e: i + 1 });
        s = i + 1;
        n = 0;
      }
    });
  }
  return { ...meta, paras, chapters: ch };
}

const fromHeads = (b: Block[]) => {
  const words = b.flatMap((x, i) => (looksChapter(x.t) ? [{ i, t: x.t }] : []));
  const heads = b.flatMap((x, i) => (x.h ? [{ i, t: x.t }] : []));
  return heads.length >= 3 || heads.length >= words.length ? heads : words;
};

function parseEpub(z: Record<string, Uint8Array>): Parsed {
  const get = (p: string) => z[p] ?? z[decodeURIComponent(p)];
  const cont = get("META-INF/container.xml");
  const opfPath = cont ? attr(/<rootfile\b[^>]*>/i.exec(decode(cont))?.[0] ?? "", "full-path") : Object.keys(z).find((k) => k.endsWith(".opf")) || "";
  if (!get(opfPath)) throw new Error("EPUB fayli buzilgan");
  const opf = decode(get(opfPath));
  const resolve = (base: string, href: string) => {
    const parts = (base.includes("/") ? base.slice(0, base.lastIndexOf("/") + 1) : "") + decodeURIComponent(href.split("#")[0]);
    const r: string[] = [];
    for (const s of parts.split("/")) s === ".." ? r.pop() : s !== "." && s && r.push(s);
    return r.join("/");
  };
  const items = new Map([...opf.matchAll(/<(?:\w+:)?item\b[^>]*>/gi)].map((m) => [attr(m[0], "id"), { href: resolve(opfPath, attr(m[0], "href")), type: attr(m[0], "media-type"), props: attr(m[0], "properties") }]));
  const spine = [...opf.matchAll(/<(?:\w+:)?itemref\b[^>]*>/gi)].map((m) => items.get(attr(m[0], "idref"))).filter((x) => x && /html|xml/.test(x.type) && !/\bnav\b/.test(x.props));
  const blocks: Block[] = [];
  const at = new Map<string, number>();
  for (const it of spine) {
    const f = get(it!.href);
    if (!f) continue;
    at.set(it!.href, blocks.length);
    for (const b of toBlocks(decode(f), /^h[1-6]$/)) {
      for (const id of b.ids) at.set(it!.href + "#" + id, blocks.length);
      blocks.push(b);
    }
  }
  // Mundarija (NCX yoki nav)
  const toc: { i: number; t: string }[] = [];
  const add = (base: string, href: string, t: string) => {
    const file = resolve(base, href);
    const frag = href.split("#")[1];
    const i = (frag ? at.get(file + "#" + decodeURIComponent(frag)) : undefined) ?? at.get(file);
    if (i !== undefined && i < blocks.length && clean(t)) toc.push({ i, t: clean(t) });
  };
  const ncx = [...items.values()].find((x) => /ncx/.test(x.type));
  const nav = [...items.values()].find((x) => /\bnav\b/.test(x.props));
  if (ncx && get(ncx.href)) {
    for (const m of decode(get(ncx.href)).matchAll(/<(?:\w+:)?text[^>]*>([^<]*)<\/(?:\w+:)?text>\s*<\/(?:\w+:)?navLabel>\s*<(?:\w+:)?content\b([^>]*)>/gi)) add(ncx.href, attr(m[2], "src"), m[1]);
  } else if (nav && get(nav.href)) {
    const n = decode(get(nav.href));
    const body = /<nav\b[^>]*toc[^>]*>([\s\S]*?)<\/nav>/i.exec(n)?.[1] ?? n;
    for (const m of body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) add(nav.href, attr(m[1], "href"), m[2].replace(/<[^>]+>/g, " "));
  }
  const meta = (t: string) => clean(new RegExp(`<dc:${t}\\b[^>]*>([\\s\\S]*?)</dc:${t}>`, "i").exec(opf)?.[1] ?? "") || undefined;
  const heads = fromHeads(blocks);
  const uniq = new Set(toc.map((x) => x.i)).size;
  return build(blocks, uniq >= 3 || uniq >= heads.length ? toc : heads, { title: meta("title"), author: meta("creator") });
}

function parseFb2(src: string): Parsed {
  const info = /<title-info>([\s\S]*?)<\/title-info>/i.exec(src)?.[1] ?? "";
  const tag = (t: string) => clean((new RegExp(`<${t}\\b[^>]*>([\\s\\S]*?)</${t}>`, "i").exec(info)?.[1] ?? "").replace(/<[^>]+>/g, " "));
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(src)?.[1] ?? src; // izohlar (notes) kirmaydi
  const blocks = toBlocks(body.replace(/<a\b[^>]*type="note"[^>]*>[\s\S]*?<\/a>/gi, ""), /^title$/);
  return build(blocks, fromHeads(blocks), { title: tag("book-title") || undefined, author: [tag("first-name"), tag("last-name")].filter(Boolean).join(" ") || undefined });
}

/** Oddiy matn/PDF: satrlarni abzatslarga yig'ish */
function linesToBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const full = lines.filter((l) => l.trim().length > 20).map((l) => l.trimEnd().length).sort((a, b) => a - b);
  const wide = full[Math.floor(full.length * 0.8)] || 0;
  const wrapped = wide > 0 && wide < 130; // qatorlar kesilgan
  const out: Block[] = [];
  let buf = "";
  const flush = () => {
    const t = clean(buf);
    if (t) out.push({ t, h: false, ids: [] });
    buf = "";
  };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) {
      flush();
      continue;
    }
    if (/^\d{1,4}$/.test(l)) continue; // bet raqami
    if (looksChapter(l)) {
      flush();
      buf = l;
      flush();
      continue;
    }
    if (!wrapped) {
      flush();
      buf = l;
      flush();
      continue;
    }
    if (/^(\t| {2,})/.test(raw) || /^[—–-]\s/.test(l)) flush();
    buf = /[\p{L}]-$/u.test(buf) ? buf.slice(0, -1) + l : buf ? buf + " " + l : l;
    if (l.length < wide * 0.75 && /[.!?…»"”:]$/.test(l)) flush();
  }
  flush();
  return out;
}

async function parsePdf(u8: Uint8Array): Promise<Parsed> {
  const { extractImages, extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(u8);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = (text as string[]).map((p) => p.split("\n"));
  // Skaner (rasmli) PDF: matn o'rniga betlarning o'zi ko'rsatiladi. Saytning oyoq yozuvi matn hisoblanmaydi.
  const real = pages.filter((p) => p.join("").replace(/www\.\S+|\s/g, "").length > 60).length;
  if (real < pages.length * 0.2)
    return {
      paras: [],
      chapters: [],
      scan: {
        pages: pages.length,
        page: async (n) => {
          const im = (await extractImages(pdf, n)).sort((a, b) => b.width * b.height - a.width * a.height)[0];
          return im ? scanToPng(im) : { w: 0, h: 0, png: Buffer.alloc(0) };
        },
      },
    };
  // Har betda takrorlanadigan sarlavha/oyoq yozuvlarini olib tashlash
  const freq = new Map<string, number>();
  for (const p of pages) for (const l of new Set([p[0], p[p.length - 1]])) if (l?.trim()) freq.set(l.trim(), (freq.get(l.trim()) || 0) + 1);
  const joined = pages.map((p) => p.filter((l, i) => !((i === 0 || i === p.length - 1) && pages.length > 6 && (freq.get(l.trim()) || 0) > pages.length * 0.2)).join("\n")).join("\n");
  const blocks = linesToBlocks(joined);
  return build(blocks, fromHeads(blocks), {});
}

function parseDocx(z: Record<string, Uint8Array>): Parsed {
  const xml = decode(z["word/document.xml"]);
  const blocks: Block[] = [];
  for (const m of xml.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const t = clean((m[1] || "").replace(/<w:(tab|br)\b[^>]*>/g, " ").replace(/<[^>]+>/g, ""));
    if (t) blocks.push({ t, h: /<w:pStyle w:val="(Heading|Title|\d)/i.test(m[1]), ids: [] });
  }
  return build(blocks, fromHeads(blocks), {});
}

export async function parseBook(u8: Uint8Array, name: string): Promise<Parsed> {
  const n = name.toLowerCase();
  if (u8[0] === 0x50 && u8[1] === 0x4b) {
    let total = 0;
    const z = unzipSync(u8, { filter: (f) => /\.(x?html?|xml|opf|ncx|fb2|txt)$/i.test(f.name) && (total += f.originalSize) < 80_000_000 });
    if (z["word/document.xml"]) return parseDocx(z);
    if (z["META-INF/container.xml"] || Object.keys(z).some((k) => k.endsWith(".opf"))) return parseEpub(z);
    const inner = Object.keys(z).find((k) => /\.(fb2|txt)$/i.test(k));
    if (!inner) throw new Error("Arxiv ichida kitob topilmadi (EPUB, FB2, TXT yoki DOCX kerak)");
    return parseBook(z[inner], inner);
  }
  if (strFromU8(u8.subarray(0, 5), true) === "%PDF-") return parsePdf(u8);
  const s = decode(u8).replace(/^\uFEFF/, "");
  if (n.endsWith(".fb2") || /<FictionBook\b/i.test(s.slice(0, 1000))) return parseFb2(s);
  const blocks = linesToBlocks(s);
  return build(blocks, fromHeads(blocks), {});
}
