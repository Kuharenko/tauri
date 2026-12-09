// Опис полів для кожного типу запису. Форми й списки будуються з цього опису.
import type { Kind } from "./api";

export type FieldType =
  | "text"
  | "textarea"
  | "date"
  | "datetime"
  | "number"
  | "select"
  | "diseases"
  | "docs"
  | "bool"
  | "suggest";

export interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: [string, string][];
  /** для type=suggest: звідки брати підказки */
  suggest?: "doctors" | "measurementTypes" | "clinics";
  required?: boolean;
  placeholder?: string;
  wide?: boolean;
  hint?: string;
}

export const DISEASE_STATUS: [string, string][] = [
  ["active", "Активна"],
  ["chronic", "Хронічна"],
  ["remission", "Ремісія"],
  ["resolved", "Завершена"],
];

export const MED_RESULT: [string, string][] = [
  ["", "Ще не оцінено"],
  ["helped", "Допомогло"],
  ["partly", "Частково"],
  ["no", "Ні"],
];

export const MEASUREMENT_TYPES: Record<string, string> = {
  "Вага": "кг",
  "Зріст": "см",
  "Тиск": "мм рт. ст.",
  "Пульс": "уд/хв",
};

export const SCHEMAS: Partial<Record<Kind, Field[]>> = {
  profile: [
    { key: "name", label: "Ім'я", type: "text", required: true },
    { key: "birth_date", label: "Дата народження", type: "date" },
    { key: "sex", label: "Стать", type: "select", options: [["", "—"], ["f", "Жіноча"], ["m", "Чоловіча"]] },
    { key: "blood_group", label: "Група крові", type: "select", options: [["", "—"], ...["O(I) Rh+", "O(I) Rh−", "A(II) Rh+", "A(II) Rh−", "B(III) Rh+", "B(III) Rh−", "AB(IV) Rh+", "AB(IV) Rh−"].map((x) => [x, x] as [string, string])] },
    { key: "family_history", label: "Сімейний анамнез", type: "textarea", wide: true },
    { key: "lifestyle", label: "Спосіб життя", type: "textarea", wide: true },
    { key: "pregnancies", label: "Вагітності й діти", type: "textarea", wide: true },
    { key: "surgeries", label: "Операції", type: "textarea", wide: true },
  ],
  measurement: [
    { key: "date", label: "Дата", type: "date", required: true },
    { key: "type", label: "Тип вимірювання", type: "suggest", suggest: "measurementTypes", required: true, hint: "Вага, Зріст, Тиск, Пульс або власний тип (напр. «Глюкоза»)" },
    { key: "value", label: "Значення", type: "text", required: true, placeholder: "для тиску: 120/80" },
    { key: "unit", label: "Одиниця", type: "text" },
    { key: "note", label: "Примітка", type: "text", wide: true },
  ],
  allergy: [
    { key: "substance", label: "Речовина", type: "text", required: true },
    { key: "reaction", label: "Реакція", type: "text" },
    { key: "date", label: "Дата", type: "date" },
    { key: "confirmed_by", label: "Хто підтвердив", type: "text" },
  ],
  disease: [
    { key: "name", label: "Назва (як записав лікар)", type: "text", required: true, wide: true },
    { key: "icd10", label: "Код МКХ-10", type: "text", placeholder: "необов'язково" },
    { key: "status", label: "Статус", type: "select", options: DISEASE_STATUS },
    { key: "start_date", label: "Дата початку", type: "date" },
    { key: "end_date", label: "Дата завершення", type: "date" },
    { key: "treatment", label: "Опис лікування (своїми словами)", type: "textarea", wide: true },
  ],
  event: [
    { key: "date", label: "Дата", type: "date", required: true },
    { key: "type", label: "Тип", type: "select", options: [["surgery", "Операція"], ["hospital", "Госпіталізація"], ["other", "Інша подія"]] },
    { key: "title", label: "Назва", type: "text", required: true, wide: true },
    { key: "description", label: "Опис", type: "textarea", wide: true },
    { key: "disease_ids", label: "Хвороби", type: "diseases", wide: true },
    { key: "document_ids", label: "Документи", type: "docs", wide: true },
  ],
  conclusion: [
    { key: "date", label: "Дата", type: "date", required: true },
    { key: "doctor", label: "Лікар", type: "suggest", suggest: "doctors" },
    { key: "specialty", label: "Спеціальність", type: "text" },
    { key: "clinic", label: "Клініка", type: "suggest", suggest: "clinics" },
    { key: "text", label: "Текст висновку (дослівно)", type: "textarea", wide: true, required: true },
    { key: "prescriptions", label: "Призначення", type: "textarea", wide: true },
    { key: "disease_ids", label: "Хвороби", type: "diseases", wide: true },
    { key: "document_ids", label: "Файл-оригінал", type: "docs", wide: true },
  ],
  diary: [
    { key: "date", label: "Дата", type: "date", required: true },
    { key: "intensity", label: "Інтенсивність 1–10", type: "select", options: [["", "—"], ...Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)] as [string, string])] },
    { key: "text", label: "Запис", type: "textarea", wide: true, required: true, placeholder: "напр. «болів живіт»" },
    { key: "disease_ids", label: "Хвороби", type: "diseases", wide: true },
  ],
  medication: [
    { key: "trade_name", label: "Торгова назва", type: "text", required: true },
    { key: "substance", label: "Діюча речовина", type: "text" },
    { key: "form", label: "Форма", type: "text", placeholder: "таблетки, краплі…" },
    { key: "dosage", label: "Дозування (як призначено)", type: "text" },
    { key: "prescribed_by", label: "Хто призначив", type: "suggest", suggest: "doctors" },
    { key: "status", label: "Прийом", type: "select", options: [["current", "Поточний"], ["finished", "Завершений"]] },
    { key: "date_from", label: "З", type: "date" },
    { key: "date_to", label: "По", type: "date" },
    { key: "disease_ids", label: "Від чого (хвороби)", type: "diseases", wide: true },
    { key: "result", label: "Результат (ваша оцінка)", type: "select", options: MED_RESULT },
    { key: "side_effects", label: "Побічні реакції", type: "text" },
    { key: "comment", label: "Коментар", type: "textarea", wide: true },
  ],
  doctor: [
    { key: "name", label: "Ім'я лікаря або назва клініки", type: "text", required: true },
    { key: "specialty", label: "Спеціальність", type: "text" },
    { key: "clinic", label: "Клініка", type: "text" },
    { key: "phone", label: "Телефон", type: "text" },
    { key: "email", label: "Email", type: "text" },
    { key: "address", label: "Адреса", type: "text", wide: true },
    { key: "note", label: "Примітка", type: "textarea", wide: true },
  ],
  visit: [
    { key: "datetime", label: "Дата і час", type: "datetime", required: true },
    { key: "doctor", label: "Лікар", type: "suggest", suggest: "doctors" },
    { key: "purpose", label: "Мета", type: "text", wide: true },
    { key: "bring", label: "Що взяти з собою", type: "textarea" },
    { key: "tests_before", label: "Що здати перед візитом", type: "textarea" },
    { key: "status", label: "Статус", type: "select", options: [["planned", "Заплановано"], ["done", "Відбувся"], ["cancelled", "Скасовано"]] },
    { key: "notes", label: "Нотатки", type: "textarea", wide: true },
  ],
  reminder: [
    { key: "title", label: "Нагадування", type: "text", required: true, wide: true, placeholder: "напр. «УЗД щитоподібної залози»" },
    { key: "interval_months", label: "Повторювати кожні (міс.)", type: "number" },
    { key: "next_date", label: "Наступна дата", type: "date", required: true },
    { key: "active", label: "Активне", type: "bool" },
    { key: "note", label: "Примітка", type: "textarea", wide: true },
  ],
  indicator: [
    { key: "name", label: "Єдина назва показника", type: "text", required: true, wide: true },
    { key: "aliases", label: "Інші написи (по одному в рядку)", type: "textarea", wide: true, hint: "Напр. «25-OH D», «Вітамін D (25-OH)», «Vitamin D». Усі вони складуться в один графік." },
  ],
};

export const REMINDER_TEMPLATES: { title: string; interval_months: number }[] = [
  { title: "УЗД", interval_months: 6 },
  { title: "Огляд у стоматолога", interval_months: 12 },
  { title: "Загальний аналіз крові", interval_months: 12 },
  { title: "Огляд у терапевта / сімейного лікаря", interval_months: 12 },
  { title: "Огляд у офтальмолога", interval_months: 12 },
];

export const KIND_LABEL: Record<Kind, string> = {
  profile: "Профіль",
  measurement: "Вимірювання",
  allergy: "Алергія",
  disease: "Хвороба",
  event: "Подія",
  lab_report: "Аналіз (бланк)",
  indicator: "Показник (довідник)",
  conclusion: "Висновок лікаря",
  diary: "Запис щоденника",
  medication: "Препарат",
  doctor: "Лікар / клініка",
  visit: "Візит",
  reminder: "Нагадування",
};

/** Короткий заголовок запису для списків, кошика, історії. */
export function recordTitle(kind: Kind, d: Record<string, any>): string {
  switch (kind) {
    case "profile": return d.name || "Без імені";
    case "measurement": return `${d.type ?? ""}: ${d.value ?? ""} ${d.unit ?? ""}`.trim();
    case "allergy": return d.substance || "Алергія";
    case "disease": return d.name || "Хвороба";
    case "event": return d.title || "Подія";
    case "lab_report": return `Аналіз ${d.lab ? "«" + d.lab + "»" : ""} (${(d.values ?? []).length} показн.)`;
    case "indicator": return d.name || "Показник";
    case "conclusion": return `${d.specialty || "Висновок"}${d.doctor ? " — " + d.doctor : ""}`;
    case "diary": return String(d.text ?? "").slice(0, 80);
    case "medication": return d.trade_name || "Препарат";
    case "doctor": return d.name || "Лікар";
    case "visit": return `Візит${d.doctor ? " — " + d.doctor : ""}${d.purpose ? ": " + d.purpose : ""}`;
    case "reminder": return d.title || "Нагадування";
  }
}

export function recordDate(kind: Kind, d: Record<string, any>): string | undefined {
  switch (kind) {
    case "disease": return d.start_date;
    case "medication": return d.date_from;
    case "visit": return d.datetime;
    case "reminder": return d.next_date;
    default: return d.date;
  }
}
