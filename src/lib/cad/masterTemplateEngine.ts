/**
 * Master Pattern Library Engine ("Kho Rập Gốc & Bảng Thông Số Chuẩn")
 *
 * Allows Admin / Master Pattern Makers to upload factory master `.DXF` blocks + optional `.xlsx/.xls`
 * Spec Sheets once in `/admin`, configure live parametric spec sliders (Chest, Waist, Hip, Length,
 * Sleeve Length, Shoulder, Leg Opening, etc.), and publish them directly into `/templates` & `/studio`!
 *
 * When customers pick a published Master Pattern and adjust measurements, this engine warps EVERY
 * piece & size smoothly in real time (preserving factory grading, seam lines, notches, grainlines)
 * and outputs a full `NestedGradingResult` compatible with 2D CAD, 3D Fit, QC Audit, Marker & DXF/PLT/PDF export!
 */

import { parseUniversalDxf, type ParsedDxfPiece } from "./dxfParser";
import { computeBoundingBoxFromPoints, mergeBoundingBoxes, roundCm, roundMm } from "./math";
import type { ImportedSpecRow, ParsedSpecSheet } from "./specAudit";
import type {
  FormulaItem,
  GradedSizeEntry,
  GradingOverrides,
  NestedGradingResult,
  Notch,
  ParamValues,
  PathSegment,
  PatternGeometryResult,
  PatternPiece,
  Point2D,
  PointGradingRow,
  SizeCode,
  TemplateSchema,
  VectorPath,
} from "./types";

export type MasterPieceZone = "body" | "sleeve" | "trim";
export type MasterSpecAxis = "x" | "y" | "both";
export type MasterSpecScope = "all" | "body" | "sleeve" | "trim";
export type MasterAccessTier = "FREE" | "PRO";

export interface StoredMasterPiece {
  pieceKey: string;
  code: string;
  name: string;
  zone: MasterPieceZone;
  cutQuantity: number;
  cutPolyMm: Point2D[];
  sewPolyMm: Point2D[];
  internalPolysMm: Point2D[][];
  grainlineMm?: { start: Point2D; end: Point2D };
  notchesMm: Point2D[];
}

export interface MasterSpecField {
  key: string;
  label: string;
  shortLabel: string;
  axis: MasterSpecAxis;
  scope: MasterSpecScope;
  defaultValue: number;
  min: number;
  max: number;
  step: number;
  unit: "cm";
  specBySize?: Record<SizeCode, number | null>;
}

export interface MasterTemplateRecord {
  id: string;
  code: string;
  name: string;
  englishName: string;
  category: string;
  description: string;
  baseSize: SizeCode;
  sizes: SizeCode[];
  specFields: MasterSpecField[];
  dxfPiecesBySize: Record<SizeCode, StoredMasterPiece[]>;
  specTableRows: ImportedSpecRow[] | null;
  previewImageUrl: string | null;
  accessTier: MasterAccessTier;
  isPublished: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface MasterTemplateSummary {
  id: string;
  code: string;
  name: string;
  englishName: string;
  category: string;
  description: string;
  baseSize: SizeCode;
  sizes: SizeCode[];
  pieceCount: number;
  specCount: number;
  previewImageUrl: string | null;
  accessTier: MasterAccessTier;
  isPublished: boolean;
  previewPolys: Point2D[][];
  createdAt?: string;
  updatedAt?: string;
}

const SIZE_PALETTE = [
  "#059669",
  "#4F46E5",
  "#D97706",
  "#DC2626",
  "#0284C7",
  "#7C3AED",
  "#0D9488",
  "#DB2777",
  "#EA580C",
  "#2563EB",
];

function classifyMasterZone(name: string, widthCm: number, heightCm: number): MasterPieceZone {
  const n = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
  if (/sleeve|tay|slv|lsl|rsl/.test(n)) return "sleeve";
  if (/collar|neck|co\s*ao|rib|cuff|bo\s*|waistband|cap\s*lung|pocket|tui|placket|nep|loop|dia|yoke|facing|fly|trim|bnd|wb/.test(n)) {
    return "trim";
  }
  if (widthCm * heightCm < 240) return "trim";
  return "body";
}

function inferCutQuantity(name: string, zone: MasterPieceZone): number {
  const n = name.toLowerCase();
  if (zone === "sleeve") return 2;
  if (/pant|leg|trouser|jean|quan|pocket|tui|cuff|bo\s*tay/.test(n)) return 2;
  if (/x2|×2|pair|left|right/.test(n)) return 2;
  return 1;
}

/**
 * Downsample overly dense DXF polylines cleanly (Douglas-Peucker with 0.35 mm tolerance)
 * so PostgreSQL JSONB payloads remain fast & lightweight while maintaining sub-millimeter accuracy!
 */
function simplifyPolyMm(pts: Point2D[], tolMm = 0.35): Point2D[] {
  if (pts.length <= 48) {
    return pts.map((p) => ({ x: roundMm(p.x), y: roundMm(p.y) }));
  }
  const sqTol = tolMm * tolMm;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let maxSq = 0;
    let maxIdx = first;
    const a = pts[first];
    const b = pts[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    for (let i = first + 1; i < last; i++) {
      const p = pts[i];
      let px = a.x;
      let py = a.y;
      if (lenSq > 1e-8) {
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
        px = a.x + t * dx;
        py = a.y + t * dy;
      }
      const dSq = (p.x - px) ** 2 + (p.y - py) ** 2;
      if (dSq > maxSq) {
        maxSq = dSq;
        maxIdx = i;
      }
    }
    if (maxSq > sqTol && maxIdx > first && maxIdx < last) {
      keep[maxIdx] = 1;
      stack.push([first, maxIdx], [maxIdx, last]);
    }
  }

  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    if (keep[i]) out.push({ x: roundMm(pts[i].x), y: roundMm(pts[i].y) });
  }
  return out.length >= 3 ? out : pts.slice(0, 60).map((p) => ({ x: roundMm(p.x), y: roundMm(p.y) }));
}

function classifySpecRow(pomName: string): {
  axis: MasterSpecAxis;
  scope: MasterSpecScope;
  shortLabel: string;
} | null {
  const n = pomName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");

  if (/sleeve\s*len|dai\s*tay/.test(n)) {
    return { axis: "y", scope: "sleeve", shortLabel: "Dài tay" };
  }
  if (/sleeve\s*open|cuff|cua\s*tay|bicep|bap\s*tay/.test(n)) {
    return { axis: "x", scope: "sleeve", shortLabel: "Rộng tay" };
  }
  if (/chest|bust|nguc|across\s*front|across\s*back/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Vòng ngực" };
  }
  if (/waist|eo|lung/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Vòng eo" };
  }
  if (/hip|mong|seat/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Vòng mông" };
  }
  if (/shoulder|vai/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Ngang vai" };
  }
  if (/hem|bottom\s*open|sweep|lai|ong/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Rộng lai/ống" };
  }
  if (/thigh|dui|knee|goi/.test(n)) {
    return { axis: "x", scope: "body", shortLabel: "Đùi/Gối" };
  }
  if (/body\s*len|hps|hsp|cb\s*len|length|dai\s*ao|dai\s*quan|outseam|inseam|dai\s*vay|dai\s*dam/.test(n)) {
    return { axis: "y", scope: "body", shortLabel: "Dài thân" };
  }
  if (/armhole|vong\s*nach|ha\s*nach/.test(n)) {
    return { axis: "y", scope: "body", shortLabel: "Vòng nách" };
  }
  if (/collar|neck|co\s*ao|rib|cap/.test(n)) {
    return { axis: "x", scope: "trim", shortLabel: "Cổ/Bo" };
  }
  return null;
}

/**
 * Parse an Admin-uploaded `.DXF` (+ optional Excel `ParsedSpecSheet`) into a ready-to-edit Master Template draft!
 */
export function buildMasterTemplateDraftFromUpload(
  dxfText: string,
  dxfFilename: string,
  specSheet?: ParsedSpecSheet | null
): Omit<MasterTemplateRecord, "id" | "createdAt" | "updatedAt"> {
  const parsed = parseUniversalDxf(dxfText, dxfFilename);
  const dxfPiecesBySize: Record<SizeCode, StoredMasterPiece[]> = {};

  for (const sz of parsed.sizes) {
    const rawList: ParsedDxfPiece[] = parsed.piecesBySize[sz] ?? [];
    dxfPiecesBySize[sz] = rawList.map((pc) => {
      const zone = classifyMasterZone(pc.name, pc.widthCm, pc.heightCm);
      return {
        pieceKey: pc.pieceKey,
        code: pc.code,
        name: pc.name,
        zone,
        cutQuantity: inferCutQuantity(pc.name, zone),
        cutPolyMm: simplifyPolyMm(pc.cutPolyMm, 0.35),
        sewPolyMm: simplifyPolyMm(pc.sewPolyMm, 0.35),
        internalPolysMm: pc.internalPolysMm.map((ip) => simplifyPolyMm(ip, 0.5)),
        grainlineMm: pc.grainlineMm,
        notchesMm: pc.notchesMm,
      };
    });
  }

  const basePieces = dxfPiecesBySize[parsed.baseSize] ?? [];
  const hasSleeve = basePieces.some((p) => p.zone === "sleeve");
  const bodyPieces = basePieces.filter((p) => p.zone === "body");
  const primaryBody = bodyPieces[0] ?? basePieces[0];
  const primarySleeve = basePieces.find((p) => p.zone === "sleeve");

  const bodyBbox = primaryBody
    ? computeBoundingBoxFromPoints(primaryBody.cutPolyMm)
    : { width: 500, height: 680, minX: 0, minY: 0, maxX: 500, maxY: 680 };
  const sleeveBbox = primarySleeve
    ? computeBoundingBoxFromPoints(primarySleeve.cutPolyMm)
    : null;

  // Auto-generate parametric spec fields from Excel Spec Sheet (if uploaded) OR measured DXF dimensions
  const specFields: MasterSpecField[] = [];
  const usedKeys = new Set<string>();

  if (specSheet && specSheet.rows.length > 0) {
    for (let i = 0; i < specSheet.rows.length && specFields.length < 10; i++) {
      const row = specSheet.rows[i];
      const cls = classifySpecRow(row.pomName);
      if (!cls) continue;
      // Find base size value or first numeric value
      const baseVal =
        row.valuesCm[parsed.baseSize] ??
        Object.values(row.valuesCm).find((v): v is number => typeof v === "number" && v > 2) ??
        null;
      if (baseVal === null || baseVal < 2) continue;

      const rawKey = `spec_${i + 1}_${row.pomName
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .slice(0, 18)}`;
      const key = usedKeys.has(rawKey) ? `${rawKey}_${i}` : rawKey;
      usedKeys.add(key);

      specFields.push({
        key,
        label: row.pomName,
        shortLabel: cls.shortLabel,
        axis: cls.axis,
        scope: cls.scope,
        defaultValue: roundCm(baseVal, 1),
        min: roundCm(Math.max(4, baseVal * 0.65), 1),
        max: roundCm(baseVal * 1.45, 1),
        step: 0.5,
        unit: "cm",
        specBySize: row.valuesCm,
      });
    }
  }

  if (specFields.length === 0) {
    const defaultBodyScope: MasterSpecScope = bodyPieces.length > 0 ? "body" : "all";
    const estWidthCm = roundCm(Math.max(20, (bodyBbox.width / 10) * 2), 1);
    const estLenCm = roundCm(Math.max(25, bodyBbox.height / 10), 1);
    specFields.push(
      {
        key: "body_width",
        label: "Vòng rộng thân (Ngực / Eo / Mông)",
        shortLabel: "Rộng thân",
        axis: "x",
        scope: defaultBodyScope,
        defaultValue: estWidthCm,
        min: roundCm(estWidthCm * 0.68, 1),
        max: roundCm(estWidthCm * 1.4, 1),
        step: 0.5,
        unit: "cm",
      },
      {
        key: "body_length",
        label: "Dài thân thành phẩm (Length)",
        shortLabel: "Dài thân",
        axis: "y",
        scope: defaultBodyScope,
        defaultValue: estLenCm,
        min: roundCm(estLenCm * 0.7, 1),
        max: roundCm(estLenCm * 1.35, 1),
        step: 0.5,
        unit: "cm",
      }
    );
    if (hasSleeve && sleeveBbox && bodyPieces.length > 0) {
      const estSlvLen = roundCm(Math.max(15, sleeveBbox.height / 10), 1);
      const estSlvW = roundCm(Math.max(15, sleeveBbox.width / 10), 1);
      specFields.push(
        {
          key: "sleeve_length",
          label: "Dài tay áo (Sleeve Length)",
          shortLabel: "Dài tay",
          axis: "y",
          scope: "sleeve",
          defaultValue: estSlvLen,
          min: roundCm(estSlvLen * 0.55, 1),
          max: roundCm(estSlvLen * 1.35, 1),
          step: 0.5,
          unit: "cm",
        },
        {
          key: "sleeve_width",
          label: "Rộng bắp / Cửa tay (Sleeve Width)",
          shortLabel: "Rộng tay",
          axis: "x",
          scope: "sleeve",
          defaultValue: estSlvW,
          min: roundCm(estSlvW * 0.7, 1),
          max: roundCm(estSlvW * 1.35, 1),
          step: 0.5,
          unit: "cm",
        }
      );
    }
  }

  const baseName = dxfFilename.replace(/\.dxf$/i, "").replace(/[_-]+/g, " ").trim();
  const codeGuess = dxfFilename
    .replace(/\.dxf$/i, "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "")
    .slice(0, 18) || "MASTER-01";

  return {
    code: codeGuess,
    name: `Rập gốc ${baseName}`,
    englishName: `Master Block — ${codeGuess}`,
    category: hasSleeve ? "Áo & Khoác" : "Quần / Váy",
    description: `Rập gốc chuẩn công nghiệp nạp từ file ${dxfFilename} (${basePieces.length} mảnh × ${parsed.sizes.length} size: ${parsed.sizes.join(", ")}). Hỗ trợ chỉnh thông số realtime và xuất DXF/PLT/PDF 1:1.`,
    baseSize: parsed.baseSize,
    sizes: parsed.sizes,
    specFields,
    dxfPiecesBySize,
    specTableRows: specSheet?.rows ?? null,
    previewImageUrl: null,
    accessTier: "PRO",
    isPublished: true,
  };
}

/**
 * Convert a Master Template's `specFields` into a standard `TemplateSchema` for Studio's ParameterPanel!
 */
export function buildSchemaFromMasterTemplate(master: MasterTemplateRecord): TemplateSchema {
  return {
    groups: [
      {
        id: "master-specs",
        title: `Thông số Rập gốc (${master.code})`,
        description:
          "Chỉnh trực tiếp thông số khách hàng — rập gốc tự co giãn chuẩn xác toàn bộ chi tiết & bảng size.",
      },
    ],
    fields: master.specFields.map((sf) => ({
      key: sf.key,
      type: "number" as const,
      group: "master-specs",
      label: sf.label,
      shortLabel: sf.shortLabel,
      defaultValue: sf.defaultValue,
      min: sf.min,
      max: sf.max,
      step: sf.step || 0.5,
      unit: "cm" as const,
    })),
  };
}

export function getMasterTemplateDefaultParams(master: MasterTemplateRecord): ParamValues {
  const out: ParamValues = {};
  for (const sf of master.specFields) {
    out[sf.key] = sf.defaultValue;
  }
  return out;
}

function polyToClosedVectorPath(
  id: string,
  kind: "cut" | "sew" | "internal",
  pts: Point2D[],
  closed = true
): VectorPath {
  if (pts.length === 0) {
    return { id, kind, closed, segments: [] };
  }
  const segments: PathSegment[] = [{ type: "M", to: pts[0] }];
  for (let i = 1; i < pts.length; i++) {
    segments.push({ type: "L", to: pts[i] });
  }
  if (closed && pts.length >= 3) {
    segments.push({ type: "Z" });
  }
  return { id, kind, closed, segments };
}

function polyPerimMm(pts: Point2D[]): number {
  if (pts.length < 2) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return roundMm(s);
}

function polyAreaMm2(pts: Point2D[]): number {
  if (pts.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return roundMm(Math.abs(a) * 0.5);
}

/**
 * Compute per-zone (body/sleeve/trim) X & Y parametric scale multipliers from current customer params vs base defaults.
 */
function computeZoneScaleMultipliers(
  specFields: MasterSpecField[],
  params: ParamValues
): Record<MasterPieceZone, { sx: number; sy: number }> {
  const accum: Record<MasterPieceZone, { xSum: number; xCnt: number; ySum: number; yCnt: number }> = {
    body: { xSum: 0, xCnt: 0, ySum: 0, yCnt: 0 },
    sleeve: { xSum: 0, xCnt: 0, ySum: 0, yCnt: 0 },
    trim: { xSum: 0, xCnt: 0, ySum: 0, yCnt: 0 },
  };

  for (const sf of specFields) {
    const cur = Number(params[sf.key] ?? sf.defaultValue);
    if (!Number.isFinite(cur) || sf.defaultValue <= 0) continue;
    const ratio = Math.max(0.55, Math.min(1.65, cur / sf.defaultValue));
    const zones: MasterPieceZone[] =
      sf.scope === "all"
        ? ["body", "sleeve", "trim"]
        : sf.scope === "body"
          ? ["body", "trim"]
          : [sf.scope];

    for (const z of zones) {
      const weight = sf.scope === "body" && z === "trim" ? 0.65 : 1.0;
      const weightedRatio = 1 + (ratio - 1) * weight;
      if (sf.axis === "x" || sf.axis === "both") {
        accum[z].xSum += weightedRatio;
        accum[z].xCnt += 1;
      }
      if (sf.axis === "y" || sf.axis === "both") {
        accum[z].ySum += weightedRatio;
        accum[z].yCnt += 1;
      }
    }
  }

  return {
    body: {
      sx: accum.body.xCnt > 0 ? accum.body.xSum / accum.body.xCnt : 1,
      sy: accum.body.yCnt > 0 ? accum.body.ySum / accum.body.yCnt : 1,
    },
    sleeve: {
      sx: accum.sleeve.xCnt > 0 ? accum.sleeve.xSum / accum.sleeve.xCnt : accum.body.xCnt > 0 ? 1 + (accum.body.xSum / accum.body.xCnt - 1) * 0.5 : 1,
      sy: accum.sleeve.yCnt > 0 ? accum.sleeve.ySum / accum.sleeve.yCnt : 1,
    },
    trim: {
      sx: accum.trim.xCnt > 0 ? accum.trim.xSum / accum.trim.xCnt : 1,
      sy: accum.trim.yCnt > 0 ? accum.trim.ySum / accum.trim.yCnt : 1,
    },
  };
}

/**
 * Build a complete live `NestedGradingResult` for a published Master Template with customer spec adjustments!
 */
export function buildGradingFromMasterTemplate(
  master: MasterTemplateRecord,
  currentParams: ParamValues,
  activeBaseSize?: SizeCode,
  activeSizes?: SizeCode[],
  overrides?: GradingOverrides
): NestedGradingResult {
  const effectiveBaseSize =
    activeBaseSize && master.dxfPiecesBySize[activeBaseSize]?.length
      ? activeBaseSize
      : master.baseSize;

  const baseRawPieces =
    master.dxfPiecesBySize[effectiveBaseSize] ??
    master.dxfPiecesBySize[master.sizes[0]] ??
    [];

  // Use native sizes from the master DXF, or requested custom sizes (auto-graded cleanly if not native!)
  const targetSizes =
    activeSizes && activeSizes.length > 0
      ? activeSizes
      : master.sizes.length > 0
        ? master.sizes
        : [effectiveBaseSize];

  const baseIdx = Math.max(0, targetSizes.indexOf(effectiveBaseSize));
  const zoneScales = computeZoneScaleMultipliers(master.specFields, currentParams);

  // Precompute base piece centroids so all sizes stay concentrically aligned per piece!
  const baseAnchors = new Map<string, Point2D>();
  for (const bp of baseRawPieces) {
    const bb = computeBoundingBoxFromPoints(bp.cutPolyMm);
    baseAnchors.set(bp.pieceKey, {
      x: (bb.minX + bb.maxX) * 0.5,
      y: (bb.minY + bb.maxY) * 0.5,
    });
  }

  const girthStepRatio = ((overrides?.waistStepCm ?? 4.0) / 100);
  const lenStepRatio = ((overrides?.skirtLengthStepCm ?? 2.0) / 100);

  const entries: GradedSizeEntry[] = targetSizes.map((sz, szIdx) => {
    const step = szIdx - baseIdx;
    const nativePieces = master.dxfPiecesBySize[sz];
    const hasNative = Array.isArray(nativePieces) && nativePieces.length > 0;
    const sourcePieces = hasNative ? nativePieces : baseRawPieces;

    const pieces: PatternPiece[] = sourcePieces.map((sp) => {
      const zs = zoneScales[sp.zone];
      // If size is native in the master DXF, apply ONLY the customer's parametric warp ratio.
      // If size is synthetic (e.g. single-size master DXF graded to S-M-L-XL), apply smooth proportional grading too!
      const sx = hasNative ? zs.sx : zs.sx * Math.max(0.75, 1 + step * girthStepRatio);
      const sy = hasNative ? zs.sy : zs.sy * Math.max(0.8, 1 + step * lenStepRatio);

      const anchor =
        baseAnchors.get(sp.pieceKey) ??
        (() => {
          const bb = computeBoundingBoxFromPoints(sp.cutPolyMm);
          return { x: (bb.minX + bb.maxX) * 0.5, y: (bb.minY + bb.maxY) * 0.5 };
        })();

      const warp = (p: Point2D): Point2D => ({
        x: roundMm(anchor.x + (p.x - anchor.x) * sx),
        y: roundMm(anchor.y + (p.y - anchor.y) * sy),
      });

      const cutPoly = sp.cutPolyMm.map(warp);
      const sewPoly = (sp.sewPolyMm.length >= 3 ? sp.sewPolyMm : sp.cutPolyMm).map(warp);
      const internalPolys = sp.internalPolysMm.map((ip) => ip.map(warp));

      const cutPath = polyToClosedVectorPath(`${sp.pieceKey}-cut-${sz}`, "cut", cutPoly, true);
      const sewPath = polyToClosedVectorPath(`${sp.pieceKey}-sew-${sz}`, "sew", sewPoly, true);
      const internalPaths: VectorPath[] = internalPolys.map((ip, idx) =>
        polyToClosedVectorPath(`${sp.pieceKey}-int-${idx}-${sz}`, "internal", ip, false)
      );

      const bbox = computeBoundingBoxFromPoints(cutPoly);
      const grainStart = sp.grainlineMm
        ? warp(sp.grainlineMm.start)
        : { x: roundMm((bbox.minX + bbox.maxX) * 0.5), y: roundMm(bbox.minY + bbox.height * 0.2) };
      const grainEnd = sp.grainlineMm
        ? warp(sp.grainlineMm.end)
        : { x: roundMm((bbox.minX + bbox.maxX) * 0.5), y: roundMm(bbox.maxY - bbox.height * 0.2) };

      const notches: Notch[] = sp.notchesMm.slice(0, 12).map((np, ni) => {
        const wpt = warp(np);
        return {
          id: `${sp.pieceKey}-n-${ni}-${sz}`,
          point: wpt,
          cutPoint: wpt,
          angle: 0,
          depth: 4,
          style: "slit",
          label: `Bấm ${ni + 1}`,
        };
      });

      return {
        id: sp.pieceKey,
        code: sp.code,
        name: sp.name,
        englishName: `${master.code} — ${sp.name}`,
        cutQuantity: sp.cutQuantity,
        cutNote: `Cắt ×${sp.cutQuantity} (Rập gốc ${master.code})`,
        material: "self",
        materialCode: "C",
        fabricGroup: "Vải chính (C)",
        sewPaths: [sewPath],
        cutPaths: [cutPath],
        internalPaths,
        notches,
        grainline: {
          start: grainStart,
          end: grainEnd,
          label: "Canh sợi dọc",
        },
        dimensions: [
          {
            id: `${sp.pieceKey}-dim-w`,
            from: { x: bbox.minX, y: bbox.maxY },
            to: { x: bbox.maxX, y: bbox.maxY },
            label: `${roundCm(bbox.width / 10, 1)} cm`,
            kind: "linear",
            offsetMm: 28,
          },
        ],
        labelAnchor: {
          x: roundMm((bbox.minX + bbox.maxX) * 0.5),
          y: roundMm((bbox.minY + bbox.maxY) * 0.5),
        },
        keyPoints: [
          { id: `${sp.pieceKey}-kp-tl`, code: `${sp.code}-1`, label: "Góc trên trái", point: { x: bbox.minX, y: bbox.minY } },
          { id: `${sp.pieceKey}-kp-br`, code: `${sp.code}-2`, label: "Góc dưới phải", point: { x: bbox.maxX, y: bbox.maxY } },
        ],
        bbox,
        metrics: {
          widthMm: bbox.width,
          heightMm: bbox.height,
          perimeterMm: polyPerimMm(cutPoly),
          sewPerimeterMm: polyPerimMm(sewPoly),
          areaMm2: polyAreaMm2(cutPoly),
        },
      };
    });

    const bbox =
      pieces.length > 0
        ? mergeBoundingBoxes(pieces.map((pc) => pc.bbox))
        : { minX: 0, minY: 0, maxX: 500, maxY: 500, width: 500, height: 500 };

    const totalCutPieces = pieces.reduce((acc, pc) => acc + pc.cutQuantity, 0);
    const totalAreaM2 = roundCm(
      pieces.reduce((acc, pc) => acc + pc.metrics.areaMm2 * pc.cutQuantity, 0) / 1_000_000,
      3
    );

    const formulas: FormulaItem[] = master.specFields.map((sf) => {
      const cur = Number(currentParams[sf.key] ?? sf.defaultValue);
      const scaledVal = hasNative && sf.specBySize?.[sz]
        ? roundCm(sf.specBySize[sz]! * (cur / Math.max(0.1, sf.defaultValue)), 1)
        : roundCm(cur * (1 + step * (sf.axis === "y" ? lenStepRatio : girthStepRatio)), 1);
      return {
        id: `mf-${sf.key}`,
        symbol: sf.shortLabel,
        label: sf.label,
        expression: `Gốc ${sf.defaultValue} cm × ${(cur / Math.max(0.1, sf.defaultValue)).toFixed(3)}`,
        substitution: `${scaledVal} cm (Size ${sz})`,
        valueCm: scaledVal,
        valueMm: roundMm(scaledVal * 10),
      };
    });

    const geometry: PatternGeometryResult = {
      pieces,
      formulas,
      warnings: [],
      bbox,
      summary: {
        totalCutPieces,
        estimatedFabricWidthCm: 150,
        estimatedFabricLengthCm: roundCm((totalAreaM2 / 1.44) * 1.15 * 100, 1),
        totalAreaM2,
        metadata: {
          styleCode: master.code,
          masterTemplateId: master.id,
        },
      },
    };

    const primaryW = pieces[0] ? roundCm(pieces[0].metrics.widthMm / 10, 1) : 50;
    const primaryH = pieces[0] ? roundCm(pieces[0].metrics.heightMm / 10, 1) : 65;

    return {
      size: sz,
      isBase: sz === effectiveBaseSize,
      color: SIZE_PALETTE[szIdx % SIZE_PALETTE.length],
      params: { ...currentParams },
      measurements: {
        waistCm: primaryW,
        effectiveWaistCm: primaryW,
        skirtLengthCm: primaryH,
        rWaistCm: primaryW,
        rWaistMm: roundMm(primaryW * 10),
        rHemCm: primaryH,
        rHemMm: roundMm(primaryH * 10),
        deltaRWaistMm: 0,
        deltaRHemMm: 0,
        pieceArcWaistCm: primaryW,
        pieceArcHemCm: primaryH,
      },
      geometry,
    };
  });

  const baseEntry = entries.find((e) => e.isBase) ?? entries[0];
  const pointTable: PointGradingRow[] = [];
  if (baseEntry) {
    for (const bp of baseEntry.geometry.pieces.slice(0, 6)) {
      for (const kp of bp.keyPoints) {
        const bySize: PointGradingRow["bySize"] = {};
        for (const e of entries) {
          const mp = e.geometry.pieces.find((p) => p.id === bp.id);
          const mkp = mp?.keyPoints.find((k) => k.id === kp.id);
          const pVal = mkp?.point ?? kp.point;
          bySize[e.size] = {
            x: roundMm(pVal.x),
            y: roundMm(pVal.y),
            dx: roundMm(pVal.x - kp.point.x),
            dy: roundMm(pVal.y - kp.point.y),
          };
        }
        pointTable.push({
          pieceId: bp.id,
          pieceName: bp.name,
          pointCode: kp.code,
          pointLabel: kp.label,
          bySize,
        });
      }
    }
  }

  return {
    baseSize: effectiveBaseSize,
    sizes: targetSizes,
    entries,
    pointTable,
    combinedBbox: mergeBoundingBoxes(entries.map((e) => e.geometry.bbox)),
  };
}

/**
 * Extract compact normalized SVG preview polygons (up to 6 main pieces) for `/templates` cards.
 */
export function buildMasterPreviewPolys(
  dxfPiecesBySize: Record<SizeCode, StoredMasterPiece[]>,
  baseSize: SizeCode
): Point2D[][] {
  const list = dxfPiecesBySize[baseSize] ?? Object.values(dxfPiecesBySize)[0] ?? [];
  return list.slice(0, 6).map((p) => simplifyPolyMm(p.cutPolyMm, 2.5));
}
