// Дрібні допоміжні функції: дати, вік, форматування.

export const todayISO = () => toISODate(new Date());

export function toISODate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** «2026-12-12» → «12.12.2026». Рядок з часом теж підтримується. */
export function fmtDate(s?: string | null): string {
  if (!s) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(s);
  if (!m) return s;
  return `${m[3]}.${m[2]}.${m[1]}` + (m[4] ? ` ${m[4]}:${m[5]}` : "");
}

export function parseDate(s?: string | null): number | null {
  if (!s) return null;
  const t = Date.parse(s.length === 10 ? s + "T00:00:00" : s);
  return isNaN(t) ? null : t;
}

export function age(birth?: string): string {
  const b = parseDate(birth);
  if (b == null) return "";
  const bd = new Date(b);
  const now = new Date();
  let y = now.getFullYear() - bd.getFullYear();
  const beforeBirthday =
    now.getMonth() < bd.getMonth() || (now.getMonth() === bd.getMonth() && now.getDate() < bd.getDate());
  if (beforeBirthday) y--;
  if (y >= 1) return `${y} ${plural(y, "рік", "роки", "років")}`;
  let months = (now.getFullYear() - bd.getFullYear()) * 12 + now.getMonth() - bd.getMonth();
  if (now.getDate() < bd.getDate()) months--;
  return `${Math.max(0, months)} міс.`;
}

export function plural(n: number, one: string, few: string, many: string) {
  const n10 = n % 10, n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

/** Додає місяці до дати ISO (для повторюваних нагадувань). */
export function addMonths(iso: string, months: number): string {
  const t = parseDate(iso) ?? Date.now();
  const d = new Date(t);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISODate(d);
}

export function daysBetween(a: number, b: number) {
  return Math.round((b - a) / 86400000);
}

export function fmtSize(n: number) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1)} МБ`;
}

/** Сортування за датою (нові зверху). */
export function byDateDesc<T>(get: (x: T) => string | undefined) {
  return (a: T, b: T) => (get(b) ?? "").localeCompare(get(a) ?? "");
}

export function inPeriod(date: string | undefined, from?: string, to?: string) {
  if (!date) return false;
  const d = date.slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}
