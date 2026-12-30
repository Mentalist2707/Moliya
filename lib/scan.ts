import { deflateSync } from "zlib";

/** Skaner bet: oq hoshiyalar kesiladi, telefon uchun o'lchamga keltiriladi, kichik PNG (16 xil kulrang) qilinadi */
export type ScanPage = { w: number; h: number; png: Buffer }; // bo'sh bet: h = 0
const MAX_W = 1500;

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type: string, data: Buffer) {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, "latin1");
  data.copy(b, 8);
  let c = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  b.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
  return b;
}

export function scanToPng(img: { data: Uint8Array | Uint8ClampedArray; width: number; height: number }): ScanPage {
  const { data, width: W, height: H } = img;
  const ch = Math.round(data.length / (W * H));
  if (ch < 1 || ch > 4) throw new Error("Rasm formati noma'lum");
  const G = new Uint8Array(W * H);
  if (ch < 3) for (let i = 0, j = 0; i < G.length; i++, j += ch) G[i] = data[j];
  else for (let i = 0, j = 0; i < G.length; i++, j += ch) G[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  // Siyoh bor qator/ustunlar (mayda dog'lar hisobga olinmaydi)
  const rows = new Uint32Array(H);
  const cols = new Uint32Array(W);
  for (let y = 0, i = 0; y < H; y++)
    for (let x = 0; x < W; x++, i++)
      if (G[i] < 128) {
        rows[y]++;
        cols[x]++;
      }
  const edge = (a: Uint32Array, min: number) => {
    const band = Math.max(4, Math.round(a.length / 300)); // shuncha qator yig'indisi
    let lo = -1;
    let hi = -1;
    for (let i = 0; i + band <= a.length; i++) {
      let s = 0;
      for (let k = 0; k < band; k++) s += a[i + k];
      if (s >= min) {
        if (lo < 0) lo = i;
        hi = i + band;
      }
    }
    return [lo, hi];
  };
  let [y0, y1] = edge(rows, W * 0.02);
  let [x0, x1] = edge(cols, H * 0.01);
  if (y0 < 0 || x0 < 0) return { w: 0, h: 0, png: Buffer.alloc(0) };
  const pad = Math.round(W * 0.02);
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W, x1 + pad);
  y1 = Math.min(H, y1 + pad);
  const k = Math.max(1, Math.ceil((x1 - x0) / MAX_W));
  const w = Math.floor((x1 - x0) / k);
  const h = Math.floor((y1 - y0) / k);
  // 4 bitli kulrang PNG
  const stride = Math.ceil(w / 2) + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += G[(y0 + y * k + j) * W + x0 + x * k + i];
      const v = (s / (k * k)) >> 4;
      raw[y * stride + 1 + (x >> 1)] |= x & 1 ? v : v << 4;
    }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 4;
  return { w, h, png: Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 5 })), chunk("IEND", Buffer.alloc(0))]) };
}
