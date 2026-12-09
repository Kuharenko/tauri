// Аналізи: зведення назв показників, порівняння з нормою з бланку і текст підказки.
// Тут немає жодних тлумачень: лише значення, діапазон, напрям відхилення, дати й джерело.
import type { Rec } from "./api";
import { fmtDate } from "./util";

export interface LabValue {
  name: string;
  value: string;
  unit: string;
  ref_low: string;
  ref_high: string;
}

export interface LabReport {
  date: string;
  lab: string;
  note?: string;
  disease_ids?: string[];
  document_ids?: string[];
  values: LabValue[];
}

export type RangeStatus = "below" | "above" | "within" | "none" | "nonnum";

export interface Point {
  reportId: string;
  date: string;
  lab: string;
  name: string; // як написано на бланку
  key: string; // зведена назва з довідника
  value: string; // оригінал, без змін
  num: number | null;
  unit: string;
  lowS: string;
  highS: string;
  low: number | null;
  high: number | null;
  status: RangeStatus;
}

/** Розбір числа лише для графіка й порівняння. Оригінальний рядок не змінюється. */
export function parseNum(s: string | undefined | null): number | null {
  if (s == null) return null;
  const t = String(s).replace(/\s/g, "").replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Довідник назв: «Вітамін D», «25-OH D» → одна назва. */
export function makeResolver(indicators: Rec[]) {
  const map = new Map<string, string>();
  for (const r of indicators) {
    const canon = String(r.data.name ?? "").trim();
    if (!canon) continue;
    map.set(norm(canon), canon);
    for (const a of String(r.data.aliases ?? "").split("\n")) if (a.trim()) map.set(norm(a), canon);
  }
  return (name: string) => map.get(norm(name)) ?? name.trim();
}

export function statusOf(num: number | null, low: number | null, high: number | null): RangeStatus {
  if (low == null && high == null) return "none";
  if (num == null) return "nonnum";
  if (low != null && num < low) return "below";
  if (high != null && num > high) return "above";
  return "within";
}

export const isOut = (s: RangeStatus) => s === "below" || s === "above";

export function allPoints(reports: Rec[], indicators: Rec[]): Point[] {
  const resolve = makeResolver(indicators);
  const out: Point[] = [];
  for (const r of reports) {
    const d = r.data as LabReport;
    for (const v of d.values ?? []) {
      if (!v.name?.trim()) continue;
      const num = parseNum(v.value);
      const low = parseNum(v.ref_low);
      const high = parseNum(v.ref_high);
      out.push({
        reportId: r.id,
        date: d.date,
        lab: d.lab ?? "",
        name: v.name,
        key: resolve(v.name),
        value: v.value ?? "",
        num,
        unit: v.unit ?? "",
        lowS: v.ref_low ?? "",
        highS: v.ref_high ?? "",
        low,
        high,
        status: statusOf(num, low, high),
      });
    }
  }
  return out.sort((a, b) => (a.date ?? "").localeCompare(b.date ?? ""));
}

export function seriesByKey(points: Point[]): Map<string, Point[]> {
  const m = new Map<string, Point[]>();
  for (const p of points) {
    if (!m.has(p.key)) m.set(p.key, []);
    m.get(p.key)!.push(p);
  }
  return m;
}

export function rangeText(p: Point): string {
  const u = p.unit ? ` ${p.unit}` : "";
  if (p.lowS && p.highS) return `${p.lowS}–${p.highS}${u}`;
  if (p.highS) return `до ${p.highS}${u}`;
  if (p.lowS) return `від ${p.lowS}${u}`;
  return "";
}

const STATUS_TEXT: Record<RangeStatus, string> = {
  below: "нижче референтного діапазону лабораторії",
  above: "вище референтного діапазону лабораторії",
  within: "у межах норми",
  none: "норму не задано",
  nonnum: "значення не числове, порівняння не виконується",
};

export function statusLabel(s: RangeStatus) {
  return STATUS_TEXT[s];
}

/** Підказка у форматі з концепції. */
export function hintText(p: Point, prev?: Point): string {
  const u = p.unit ? ` ${p.unit}` : "";
  let s = `${p.name} — ${p.value}${u}, ${fmtDate(p.date)}`;
  if (p.lab) s += `, лабораторія «${p.lab}»`;
  s += ". ";
  if (p.status === "none") return s + "Норму не задано.";
  if (p.status === "nonnum") return s + "Значення не числове, порівняння з нормою не виконується.";
  const st = STATUS_TEXT[p.status];
  s += `${st[0].toUpperCase()}${st.slice(1)} (${rangeText(p)}). `;
  if (prev) {
    const pu = prev.unit ? ` ${prev.unit}` : "";
    s += `Попереднє значення: ${prev.value}${pu}, ${fmtDate(prev.date)} — ${STATUS_TEXT[prev.status]}. `;
  }
  return s + "Джерело норми: бланк лабораторії.";
}

export interface Flag {
  point: Point;
  prev?: Point;
  out: boolean;
  transition: boolean;
}

/** Останнє значення кожного показника + позначки «поза нормою» / «перехід». */
export function latestFlags(points: Point[]): Flag[] {
  const res: Flag[] = [];
  for (const [, series] of seriesByKey(points)) {
    const last = series[series.length - 1];
    const prev = series.length > 1 ? series[series.length - 2] : undefined;
    const out = isOut(last.status);
    const comparable = (s: RangeStatus) => s === "within" || isOut(s);
    const transition = !!prev && comparable(prev.status) && comparable(last.status) && isOut(prev.status) !== out;
    res.push({ point: last, prev, out, transition });
  }
  return res.sort((a, b) => b.point.date.localeCompare(a.point.date));
}
