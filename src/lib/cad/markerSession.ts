/**
 * Lightweight client-side session bridge transferring the active Studio pattern
 * (parametric template OR digitized 2D image pattern + custom size system) cleanly to the full-page `/marker` route.
 */

import type {
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
  SizeCode,
} from "./types";
import type { UserEnvSettings } from "./units";

export const MARKER_SESSION_KEY = "patterncad_marker_session_v1";

export interface MarkerSessionPayload {
  templateId: string;
  templateName: string;
  styleCode: string;
  params: ParamValues;
  baseSize: SizeCode;
  sizeList: SizeCode[];
  gradingOverrides: GradingOverrides;
  userEnv: UserEnvSettings;
  /** Present when coming from "Phóng rập từ ảnh 2D" */
  digitizedGrading?: NestedGradingResult | null;
}

export function saveMarkerSession(payload: MarkerSessionPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(MARKER_SESSION_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors on huge digitized payloads; fallback to URL template param
  }
}

export function loadMarkerSession(): MarkerSessionPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(MARKER_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as MarkerSessionPayload;
  } catch {
    return null;
  }
}
