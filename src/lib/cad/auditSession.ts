import type {
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
  SizeCode,
} from "./types";
import type { UserEnvSettings } from "./units";

export const AUDIT_SESSION_KEY = "formcad_audit_session_v1";

export interface AuditSessionPayload {
  templateId: string;
  templateName: string;
  styleCode: string;
  params: ParamValues;
  baseSize: SizeCode;
  sizeList: SizeCode[];
  gradingOverrides: GradingOverrides;
  userEnv: UserEnvSettings;
  grading: NestedGradingResult;
  savedAt: number;
}

export function saveAuditSession(payload: Omit<AuditSessionPayload, "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    const full: AuditSessionPayload = { ...payload, savedAt: Date.now() };
    window.sessionStorage.setItem(AUDIT_SESSION_KEY, JSON.stringify(full));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAuditSession(): AuditSessionPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(AUDIT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuditSessionPayload;
    if (!parsed || !parsed.grading || !Array.isArray(parsed.grading.entries)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
