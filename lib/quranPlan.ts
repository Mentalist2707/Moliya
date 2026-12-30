import data from "./data/quran-pages.json";

/** Qur'on: 604 bet (Madina mushafi, Hafs). Har bir bet oyat chegarasida taxminan teng ikkiga bo'lingan. */
const PAGES = data.pages as [number, number][]; // [birinchi oyat id, ikkinchi yarmi boshlanadigan oyat id | 0]
const LENS = data.surahs as number[];
export const Q_TOTAL = 604;

export const SURAHS =
  "Fotiha,Baqara,Oli Imron,Niso,Moida,An'om,A'rof,Anfol,Tavba,Yunus,Hud,Yusuf,Ra'd,Ibrohim,Hijr,Nahl,Isro,Kahf,Maryam,Toha,Anbiyo,Haj,Mo'minun,Nur,Furqon,Shuaro,Naml,Qasos,Ankabut,Rum,Luqmon,Sajda,Ahzob,Saba',Fotir,Yosin,Soffat,Sod,Zumar,G'ofir,Fussilat,Shuro,Zuxruf,Duxon,Josiya,Ahqof,Muhammad,Fath,Hujurot,Qof,Zoriyot,Tur,Najm,Qamar,Rohman,Voqea,Hadid,Mujodala,Hashr,Mumtahana,Saff,Jum'a,Munofiqun,Tag'obun,Taloq,Tahrim,Mulk,Qalam,Haaqqa,Maorij,Nuh,Jin,Muzzammil,Muddassir,Qiyomat,Inson,Mursalot,Naba',Nazi'ot,Abasa,Takvir,Infitor,Mutoffifun,Inshiqoq,Buruj,Toriq,A'lo,G'oshiya,Fajr,Balad,Shams,Layl,Zuho,Sharh,Tiyn,Alaq,Qadr,Bayyina,Zalzala,Odiyot,Qori'a,Takosur,Asr,Humaza,Fil,Quraysh,Mo'un,Kavsar,Kofirun,Nasr,Masad,Ixlos,Falaq,Nos".split(",");

export function ayahAt(id: number): { s: number; a: number } {
  let left = id;
  for (let i = 0; i < LENS.length; i++) {
    if (left <= LENS[i]) return { s: i + 1, a: left };
    left -= LENS[i];
  }
  return { s: 114, a: 6 };
}

/** pos — o'qib bo'lingan betlar (3.5 = 3 bet va 4-betning yarmi). Yarim bet oldinga. */
export function qStep(pos: number): number {
  const p = Math.floor(pos); // navbatdagi bet indeksi
  if (p >= Q_TOTAL) return Q_TOTAL;
  return pos === p && PAGES[p][1] ? p + 0.5 : p + 1;
}
export function qAdvance(pos: number, halves: number): number {
  let x = Math.max(0, Math.min(Q_TOTAL, Math.round(pos * 2) / 2));
  const target = x + halves / 2;
  while (x < target && x < Q_TOTAL) x = qStep(x);
  return x;
}

/** Ikki o'rin orasidagi oyatlar (id) */
export function qRange(from: number, to: number): [number, number] {
  const at = (x: number) => {
    const p = Math.floor(x);
    if (p >= Q_TOTAL) return 6237;
    return x === p ? PAGES[p][0] : PAGES[p][1] || PAGES[p][0];
  };
  return [at(from), at(to) - 1];
}

export function qLabel(from: number, to: number): string {
  const p = Math.floor(from) + 1;
  const last = Math.ceil(to);
  const where = to - from < 1 && Math.floor(from) + 1 === last ? `${p}-bet, ${from % 1 ? "2" : "1"}-yarmi` : p === last ? `${p}-bet` : `${p}–${last}-betlar`;
  const [a, b] = qRange(from, to);
  const x = ayahAt(a);
  const y = ayahAt(b);
  const ay = x.s === y.s ? `${SURAHS[x.s - 1]} ${x.a}${x.a !== y.a ? "–" + y.a : ""}` : `${SURAHS[x.s - 1]} ${x.a} – ${SURAHS[y.s - 1]} ${y.a}`;
  return `${where} · ${ay} (${b - a + 1} oyat)`;
}
