// Обгортки над командами Rust-ядра. Мережевих викликів у програмі немає.
import { invoke } from "@tauri-apps/api/core";

export type Json = Record<string, any>;

export interface Rec<T extends Json = Json> {
  id: string;
  kind: Kind;
  profile_id: string | null;
  data: T;
  version: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type Kind =
  | "profile"
  | "measurement"
  | "allergy"
  | "disease"
  | "event"
  | "lab_report"
  | "indicator"
  | "conclusion"
  | "diary"
  | "medication"
  | "doctor"
  | "visit"
  | "reminder";

/** Спільні для всієї сім'ї записи (без profile_id). */
export const GLOBAL_KINDS: Kind[] = ["profile", "indicator", "doctor"];

export interface DocMeta {
  id: string;
  profile_id: string | null;
  file_name: string;
  mime: string;
  size: number;
  sha256: string;
  added_at: string;
  deleted_at: string | null;
}

export interface Status {
  initialized: boolean;
  unlocked: boolean;
  touch_id_available: boolean;
  touch_id_enabled: boolean;
  wait_secs: number;
  autolock_secs: number;
}

export interface Version {
  version: number;
  data: Json;
  action: string;
  saved_at: string;
}

export interface BackupInfo {
  path: string;
  created_at: string;
  files: number;
  removed_old: string[];
}

export interface VerifyReport {
  ok: boolean;
  created_at: string;
  records: number;
  documents: number;
  problems: string[];
}

export const api = {
  status: () => invoke<Status>("status"),
  setup: (password: string) => invoke<string>("setup", { password }),
  unlock: (password: string) => invoke<void>("unlock", { password }),
  unlockTouchId: () => invoke<void>("unlock_touch_id"),
  recover: (recoveryKey: string, newPassword: string) => invoke<void>("recover", { recoveryKey, newPassword }),
  changePassword: (oldPassword: string, newPassword: string) =>
    invoke<void>("change_password", { oldPassword, newPassword }),
  lock: () => invoke<void>("lock"),
  touch: () => invoke<void>("touch_activity"),
  setTouchId: (enabled: boolean, password: string) => invoke<void>("set_touch_id", { enabled, password }),

  recordsAll: (profileId: string | null) => invoke<Rec[]>("records_all", { profileId }),
  save: (kind: Kind, data: Json, id?: string | null, profileId?: string | null) =>
    invoke<Rec>("record_save", {
      id: id ?? null,
      kind,
      profileId: GLOBAL_KINDS.includes(kind) ? null : profileId ?? null,
      data,
    }),
  trash: (id: string) => invoke<void>("record_trash", { id }),
  restore: (id: string) => invoke<void>("record_restore", { id }),
  purge: (id: string) => invoke<void>("record_purge", { id }),
  versions: (id: string) => invoke<Version[]>("record_versions", { id }),
  trashList: () => invoke<{ records: Rec[]; documents: DocMeta[] }>("trash_list"),

  docImport: (profileId: string | null, path: string) => invoke<DocMeta>("doc_import", { profileId, path }),
  docList: (profileId: string | null) => invoke<DocMeta[]>("doc_list", { profileId }),
  docRead: (id: string) => invoke<ArrayBuffer>("doc_read", { id }),
  docExport: (id: string, dest: string) => invoke<void>("doc_export", { id, dest }),
  docTrash: (id: string) => invoke<void>("doc_trash", { id }),
  docRestore: (id: string) => invoke<void>("doc_restore", { id }),
  docPurge: (id: string) => invoke<void>("doc_purge", { id }),

  settingGet: (key: string) => invoke<string | null>("setting_get", { key }),
  settingSet: (key: string, value: string) => invoke<void>("setting_set", { key, value }),

  backupCreate: (dest: string) => invoke<BackupInfo>("backup_create", { dest }),
  backupList: (dest: string) => invoke<string[]>("backup_list", { dest }),
  backupVerify: (path: string, password?: string, recoveryKey?: string) =>
    invoke<VerifyReport>("backup_verify", { path, password: password || null, recoveryKey: recoveryKey || null }),
  backupRestore: (path: string, password?: string, recoveryKey?: string) =>
    invoke<VerifyReport>("backup_restore", { path, password: password || null, recoveryKey: recoveryKey || null }),

  print: () => invoke<void>("print_page"),
  appInfo: () => invoke<{ version: string; data_dir: string }>("app_info"),
};

/** Людські тексти для кодів помилок ядра. */
export function errText(e: unknown): string {
  const s = String(e);
  if (s.startsWith("WAIT:")) return `Забагато невдалих спроб. Зачекайте ${s.slice(5)} с.`;
  const map: Record<string, string> = {
    WRONG_PASSWORD: "Невірний пароль.",
    WRONG_RECOVERY_KEY: "Невірний ключ відновлення.",
    PASSWORD_TOO_SHORT: "Пароль має містити щонайменше 10 символів.",
    LOCKED: "Програму заблоковано. Увійдіть знову.",
    TOUCHID_FAILED: "Touch ID не підтверджено.",
    TOUCHID_UNAVAILABLE: "Touch ID недоступний на цьому комп'ютері.",
    TOUCHID_NOT_ENABLED: "Вхід через Touch ID не ввімкнено.",
    FILE_TOO_LARGE: "Файл завеликий (максимум 200 МБ).",
    NOT_A_BACKUP: "У цій папці немає бекапу архіву.",
    DB_FROM_NEWER_APP: "База створена новішою версією програми.",
    RECORD_IN_TRASH: "Запис у кошику. Спочатку відновіть його.",
    DOC_CHECKSUM_MISMATCH: "Контрольна сума документа не збігається.",
  };
  return map[s] ?? s;
}
