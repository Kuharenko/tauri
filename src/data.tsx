// Спільний стан програми: вибраний профіль, усі його записи, модальні вікна.
import { createContext, useContext } from "react";
import type { DocMeta, Json, Kind, Rec } from "./api";

export interface EditorRequest {
  kind: Kind;
  rec?: Rec;
  defaults?: Json;
}

export interface DataCtx {
  profiles: Rec[];
  profileId: string | null;
  profile: Rec | null;
  setProfileId: (id: string) => void;
  records: Rec[];
  docs: DocMeta[];
  byKind: (k: Kind) => Rec[];
  byId: (id: string) => Rec | undefined;
  reload: () => Promise<void>;
  edit: (req: EditorRequest) => void;
  trash: (rec: Rec) => Promise<void>;
  history: (rec: Rec) => void;
  openDoc: (id: string) => void;
  confirm: (text: string, danger?: boolean) => Promise<boolean>;
  toast: (text: string, error?: boolean) => void;
  go: (page: string, arg?: string) => void;
}

export const Ctx = createContext<DataCtx>(null as unknown as DataCtx);
export const useData = () => useContext(Ctx);
