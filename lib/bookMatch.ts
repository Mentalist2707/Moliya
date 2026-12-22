// Kitob qidiruvi: kirill ↔ lotin, tutuq belgilar va katta-kichik harfga qaramaydi.
// Ilovada ham, botda ham bir xil ishlaydi.
const CYR: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", қ: "q", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ў: "o", ф: "f", х: "x", ҳ: "h", ц: "s", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
};

export function norm(s: string) {
  return s
    .toLowerCase()
    .replace(/[а-яёғқўҳ]/g, (c) => CYR[c] ?? c)
    .replace(/[ʻʼ'`‘’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Ikki so'z orasidagi farq (Levenshtein), limitdan oshsa erta to'xtaydi */
function dist(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Har bir so'z topilsa mos: aniq qism, yoki 1–2 harf xatosi bilan (o'tkan ≈ отган) */
export function bookMatches(b: { title: string; author?: string | null }, nq: string) {
  if (!nq) return false;
  const hay = norm(`${b.title} ${b.author || ""}`);
  const words = hay.split(" ");
  return nq.split(" ").every((w) => {
    if (hay.includes(w)) return true;
    const max = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0;
    if (!max) return false;
    return words.some((h) => dist(w, h, max) <= max || (h.length > w.length && dist(w, h.slice(0, w.length), max) <= max));
  });
}
