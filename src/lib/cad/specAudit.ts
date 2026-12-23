/**
 * Pattern vs Tech Pack Spec QC Audit Engine ("Kiểm Rập Chuyên Nghiệp — Pattern vs Spec QC")
 *
 * Industrial-grade capabilities:
 * 1. Real Excel (.xlsx / .xls / .xlsm) + CSV + Direct Paste parser via SheetJS (`xlsx`),
 *    supporting multi-sheet selection, 2-row merged size headers (e.g. 2..16 + S..6XL = 17+ sizes),
 *    extended Gerber size ranges (2C..14Y..XS..8XL = 20+ sizes), US fractional inches (27 1/2, 11 3/4, 3 5/8),
 *    and automatic Tolerance (`Tol +/-`) + unit (`cm` vs `in`) detection!
 * 2. Full-geometry Multi-Size DXF parser extracting actual Sew & Cut polygons per piece per size
 *    for visual 2D display & interactive click-to-measure across ALL sizes.
 * 3. Multi-Piece Sum + Fold Multiplier (`×1`, `×2 Gấp đôi`, `×4`) interactive measurement engine:
 *    Measure 1, 2, 3+ segments across different pieces once on Base Size -> auto-evaluates ALL 20+ sizes!
 * 4. Conditional Customer Adjustment Rule & UTF-8 BOM CSV QC Report Export.
 */

import * as XLSX from "xlsx";
import { parseUniversalDxf } from "./dxfParser";
import { computeBoundingBoxFromPoints, roundCm, roundMm, samplePathPoints } from "./math";
import type { BoundingBox, NestedGradingResult, Point2D, SizeCode } from "./types";

export type AuditUnit = "cm" | "in";

export interface MeasurementSegmentRef {
  id: string;
  pieceKey: string;
  pieceLabel: string;
  lineType: "sew" | "cut";
  mode: "straight" | "curve";
  /** Normalized perimeter parameter [0..1) on source polygon (fallback when vertex counts differ across sizes) */
  tA: number;
  tB: number;
  /** Exact vertex indices on base polygon */
  vIdxA: number;
  vIdxB: number;
  /** Exact edge index + fraction [0..1] along edge (prevents mid-edge clicks from jumping to corners!) */
  edgeIdxA?: number;
  edgeFracA?: number;
  edgeIdxB?: number;
  edgeFracB?: number;
  /** Exact coordinates on base size (mm) for visual overlay */
  basePtA: Point2D;
  basePtB: Point2D;
  /** Whether curve arc goes forward (A -> B) or reverse around closed ring */
  curveDir: 1 | -1;
}

export interface RowMeasurementRule {
  multiplier: 1 | 2 | 4;
  segments: MeasurementSegmentRef[];
}

export interface SpecAuditRow {
  id: string;
  pomKey: string;
  refCode?: string;
  pomName: string;
  toleranceCm: number;
  /** Optional customer adjustment added on top of Spec (in cm) */
  extraAddCm: number;
  /** Multi-piece & fold-aware measurement rule (overrides auto bounding box when present!) */
  measurementRule?: RowMeasurementRule;
  specBySize: Record<SizeCode, number | null>;
  patternBySize: Record<SizeCode, number | null>;
}

export interface AuditCellResult {
  specCm: number | null;
  patternCm: number | null;
  diffCm: number | null;
  status: "match" | "over" | "under" | "missing";
  targetWithAddCm: number | null;
  deltaToNewTargetCm: number | null;
}

export interface AuditPieceGeometry {
  pieceKey: string;
  code: string;
  name: string;
  size: SizeCode;
  /** Closed contour in mm (Y-down SVG coordinates) */
  cutPolyMm: Point2D[];
  sewPolyMm: Point2D[];
  internalPolysMm: Point2D[][];
  /** Optional center-fold axis when user unfolds this piece symmetrically */
  foldAxisMm?: { start: Point2D; end: Point2D };
  isUnfolded?: boolean;
  bboxMm: BoundingBox;
  widthCm: number;
  heightCm: number;
  perimeterCm: number;
}

export interface AuditPatternDataset {
  sourceName: string;
  sourceType: "studio" | "dxf";
  templateId?: string;
  detectedUnit: "mm" | "cm" | "in";
  baseSize: SizeCode;
  sizes: SizeCode[];
  /** piecesBySize[size] = ordered list of pieces for that size */
  piecesBySize: Record<SizeCode, AuditPieceGeometry[]>;
  /** Combined bbox across base size pieces (mm) */
  baseBboxMm: BoundingBox;
}

export interface ParsedDxfPieceSummary {
  blockName: string;
  pieceName: string;
  size: SizeCode;
  widthCm: number;
  heightCm: number;
  perimeterCm: number;
}

export interface ParsedDxfResult {
  filename: string;
  detectedUnit: "mm" | "cm" | "in";
  sizes: SizeCode[];
  pieces: ParsedDxfPieceSummary[];
  pomBySize: Record<string, Record<SizeCode, number>>;
  dataset: AuditPatternDataset;
}

export interface ImportedSpecRow {
  refCode?: string;
  pomName: string;
  toleranceCm: number | null;
  valuesCm: Record<SizeCode, number | null>;
}

export interface ParsedSpecSheet {
  sheetName: string;
  detectedUnit: AuditUnit;
  sizes: SizeCode[];
  rows: ImportedSpecRow[];
}

export interface ParsedSpecWorkbook {
  filename: string;
  sheets: ParsedSpecSheet[];
  defaultSheetIndex: number;
}

/**
 * Parse numeric values including US fractional inches like "27 1/2", "11 3/4", "3 5/8", "1/2", "3 5/8 X 2 1/2"
 */
export function parseGarmentNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (raw === null || raw === undefined) return null;
  let str = String(raw).trim();
  if (!str) return null;

  // Reject clearly non-numeric prose cells (e.g. "Centred between 1st button and placket")
  if (/[a-z]{4,}/i.test(str) && !/^\d/.test(str)) return null;

  // Handle compound dimensions like "3 5/8 X 2 1/2" -> extract first primary measurement
  const xSplit = str.split(/\s*[x×]\s*/i);
  if (xSplit.length > 1 && /^\d/.test(xSplit[0])) {
    str = xSplit[0].trim();
  }

  // Strip unit suffix like cm, in, "
  str = str.replace(/\s*(cm|mm|in|inch|inches|")\s*$/i, "").trim();

  // Mixed fraction: "27 1/2" or "27-1/2" or "-1 1/4"
  const mixed = str.match(/^([+-]?\d+)\s*[-\s]\s*(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const whole = parseInt(mixed[1], 10);
    const num = parseInt(mixed[2], 10);
    const den = parseInt(mixed[3], 10);
    if (den !== 0) {
      const sign = whole < 0 ? -1 : 1;
      return sign * (Math.abs(whole) + num / den);
    }
  }

  // Pure fraction: "3/4", "5/8", "1/2"
  const frac = str.match(/^([+-]?\d+)\s*\/\s*(\d+)$/);
  if (frac) {
    const num = parseInt(frac[1], 10);
    const den = parseInt(frac[2], 10);
    if (den !== 0) return num / den;
  }

  // Decimal (handles comma decimal separator e.g. "27,5")
  const normalized = str.replace(",", ".");
  if (/^[+-]?\d+(\.\d+)?$/.test(normalized)) {
    const n = parseFloat(normalized);
    return Number.isFinite(n) ? n : null;
  }

  return null;
}

export function formatCmOrInch(cm: number | null, unit: AuditUnit): string {
  if (cm === null || !Number.isFinite(cm)) return "—";
  if (unit === "cm") {
    return cm.toFixed(1).replace(/\.0$/, ".0");
  }
  // Convert to inches and format nicely to nearest 1/8" when close, else 2 decimals
  const inches = cm / 2.54;
  const sign = inches < 0 ? "-" : "";
  const absIn = Math.abs(inches);
  const eighths = Math.round(absIn * 8);
  const diffFromEighth = Math.abs(absIn - eighths / 8);
  if (diffFromEighth < 0.025) {
    const whole = Math.floor(eighths / 8);
    const rem = eighths % 8;
    if (rem === 0) return `${sign}${whole}"`;
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const g = gcd(rem, 8);
    const fracStr = `${rem / g}/${8 / g}`;
    return whole > 0 ? `${sign}${whole} ${fracStr}"` : `${sign}${fracStr}"`;
  }
  return `${sign}${absIn.toFixed(2)}"`;
}

export function computeAuditCell(
  specCm: number | null,
  patternCm: number | null,
  toleranceCm: number,
  extraAddCm: number
): AuditCellResult {
  if (specCm === null || patternCm === null) {
    return {
      specCm,
      patternCm,
      diffCm: null,
      status: "missing",
      targetWithAddCm: specCm !== null ? roundCm(specCm + extraAddCm, 2) : null,
      deltaToNewTargetCm: null,
    };
  }
  const diffCm = roundCm(patternCm - specCm, 2);
  const absDiff = Math.abs(diffCm);
  const tol = Math.max(0, toleranceCm);
  const status: AuditCellResult["status"] =
    absDiff <= tol + 0.001 ? "match" : diffCm > 0 ? "over" : "under";
  const targetWithAddCm = roundCm(specCm + extraAddCm, 2);
  const deltaToNewTargetCm = roundCm(targetWithAddCm - patternCm, 2);

  return {
    specCm,
    patternCm,
    diffCm,
    status,
    targetWithAddCm,
    deltaToNewTargetCm,
  };
}

function polygonPerimeterMm(poly: Point2D[]): number {
  if (poly.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/**
 * Sample a point at normalized perimeter parameter `t` in [0..1) on a closed polygon
 */
export function samplePointOnClosedPoly(poly: Point2D[], tNorm: number): Point2D {
  if (poly.length === 0) return { x: 0, y: 0 };
  if (poly.length === 1) return poly[0];
  const total = polygonPerimeterMm(poly);
  if (total < 1e-6) return poly[0];
  const target = (((tNorm % 1) + 1) % 1) * total;
  let acc = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (acc + len >= target && len > 1e-6) {
      const f = (target - acc) / len;
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
    }
    acc += len;
  }
  return poly[0];
}

/**
 * Project a clicked point onto the nearest vertex or edge of a closed polygon, returning
 * exact edge index + fractional position `edgeFrac` in [0..1] (NEVER jumps mid-edge clicks to corners!),
 * PLUS optional magnetic horizontal/vertical Ortho alignment against `orthoAnchor`!
 */
export function snapClickToClosedPoly(
  poly: Point2D[],
  clickPt: Point2D,
  orthoAnchor?: Point2D | null,
  forceOrtho = false
): {
  snappedPt: Point2D;
  vertexIdx: number;
  edgeIdx: number;
  edgeFrac: number;
  tNorm: number;
  distMm: number;
  orthoAxis?: "v" | "h";
} {
  const n = poly.length;
  if (n === 0) {
    return {
      snappedPt: clickPt,
      vertexIdx: 0,
      edgeIdx: 0,
      edgeFrac: 0,
      tNorm: 0,
      distMm: Infinity,
    };
  }

  let bestVertIdx = 0;
  let bestVertDist = Infinity;
  const cumLen: number[] = [0];
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(poly[i].x - clickPt.x, poly[i].y - clickPt.y);
    if (d < bestVertDist) {
      bestVertDist = d;
      bestVertIdx = i;
    }
    const nxt = poly[(i + 1) % n];
    cumLen.push(cumLen[i] + Math.hypot(nxt.x - poly[i].x, nxt.y - poly[i].y));
  }
  const totalPerim = Math.max(1e-6, cumLen[n]);

  // Optional magnetic vertical / horizontal alignment with orthoAnchor (ideal for Body Length, Sleeve Length, Chest!)
  if (orthoAnchor) {
    const dxToAnchor = Math.abs(clickPt.x - orthoAnchor.x);
    const dyToAnchor = Math.abs(clickPt.y - orthoAnchor.y);
    const orthoTol = forceOrtho ? Infinity : 18;
    let tryAxis: "v" | "h" | null = null;
    if (forceOrtho) {
      tryAxis = dyToAnchor >= dxToAnchor ? "v" : "h";
    } else if (dxToAnchor <= orthoTol && dyToAnchor > 15) {
      tryAxis = "v";
    } else if (dyToAnchor <= orthoTol && dxToAnchor > 15) {
      tryAxis = "h";
    }

    if (tryAxis) {
      let bestOrtho: {
        pt: Point2D;
        edgeIdx: number;
        edgeFrac: number;
        distAlong: number;
        distToClick: number;
      } | null = null;

      for (let i = 0; i < n; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % n];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 1e-6) continue;

        if (tryAxis === "v") {
          const minX = Math.min(a.x, b.x);
          const maxX = Math.max(a.x, b.x);
          if (orthoAnchor.x < minX - 1e-4 || orthoAnchor.x > maxX + 1e-4) continue;
          const dx = b.x - a.x;
          if (Math.abs(dx) < 1e-5) continue;
          const f = Math.max(0, Math.min(1, (orthoAnchor.x - a.x) / dx));
          const py = a.y + f * (b.y - a.y);
          if (Math.abs(py - orthoAnchor.y) < 8) continue; // skip anchor's own edge
          const dClick = Math.hypot(clickPt.x - orthoAnchor.x, clickPt.y - py);
          if (!bestOrtho || dClick < bestOrtho.distToClick) {
            bestOrtho = {
              pt: { x: roundMm(orthoAnchor.x), y: roundMm(py) },
              edgeIdx: i,
              edgeFrac: f,
              distAlong: cumLen[i] + f * segLen,
              distToClick: dClick,
            };
          }
        } else {
          const minY = Math.min(a.y, b.y);
          const maxY = Math.max(a.y, b.y);
          if (orthoAnchor.y < minY - 1e-4 || orthoAnchor.y > maxY + 1e-4) continue;
          const dy = b.y - a.y;
          if (Math.abs(dy) < 1e-5) continue;
          const f = Math.max(0, Math.min(1, (orthoAnchor.y - a.y) / dy));
          const px = a.x + f * (b.x - a.x);
          if (Math.abs(px - orthoAnchor.x) < 8) continue;
          const dClick = Math.hypot(clickPt.x - px, clickPt.y - orthoAnchor.y);
          if (!bestOrtho || dClick < bestOrtho.distToClick) {
            bestOrtho = {
              pt: { x: roundMm(px), y: roundMm(orthoAnchor.y) },
              edgeIdx: i,
              edgeFrac: f,
              distAlong: cumLen[i] + f * segLen,
              distToClick: dClick,
            };
          }
        }
      }

      if (bestOrtho && (forceOrtho || bestOrtho.distToClick <= 36)) {
        return {
          snappedPt: bestOrtho.pt,
          vertexIdx: bestOrtho.edgeFrac < 0.5 ? bestOrtho.edgeIdx : (bestOrtho.edgeIdx + 1) % n,
          edgeIdx: bestOrtho.edgeIdx,
          edgeFrac: bestOrtho.edgeFrac,
          tNorm: bestOrtho.distAlong / totalPerim,
          distMm: bestOrtho.distToClick,
          orthoAxis: tryAxis,
        };
      }
    }
  }

  // Exact projection onto nearest edge
  let bestEdgePt = poly[bestVertIdx];
  let bestEdgeDist = bestVertDist;
  let bestEdgeDistAlong = cumLen[bestVertIdx];
  let bestEdgeIdx = bestVertIdx;
  let bestEdgeFrac = 0;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const f =
      lenSq < 1e-9
        ? 0
        : Math.max(0, Math.min(1, ((clickPt.x - a.x) * dx + (clickPt.y - a.y) * dy) / lenSq));
    const px = a.x + f * dx;
    const py = a.y + f * dy;
    const dist = Math.hypot(clickPt.x - px, clickPt.y - py);
    if (dist < bestEdgeDist) {
      bestEdgeDist = dist;
      bestEdgePt = { x: roundMm(px), y: roundMm(py) };
      bestEdgeDistAlong = cumLen[i] + f * Math.sqrt(lenSq);
      bestEdgeIdx = i;
      bestEdgeFrac = f;
    }
  }

  // Crisp magnetic corner snap ONLY when click is genuinely right on a corner (<= 6 mm)
  if (bestVertDist <= 6) {
    return {
      snappedPt: poly[bestVertIdx],
      vertexIdx: bestVertIdx,
      edgeIdx: bestVertIdx,
      edgeFrac: 0,
      tNorm: cumLen[bestVertIdx] / totalPerim,
      distMm: bestVertDist,
    };
  }

  return {
    snappedPt: bestEdgePt,
    vertexIdx: bestEdgeFrac < 0.5 ? bestEdgeIdx : (bestEdgeIdx + 1) % n,
    edgeIdx: bestEdgeIdx,
    edgeFrac: bestEdgeFrac,
    tNorm: bestEdgeDistAlong / totalPerim,
    distMm: bestEdgeDist,
  };
}

/**
 * Evaluate exact point & perimeter distance along a polygon given `(edgeIdx, edgeFrac)` when topology matches.
 */
function evalPointOnPolyByEdge(
  poly: Point2D[],
  cumLen: number[],
  edgeIdx: number,
  edgeFrac: number
): { pt: Point2D; distAlong: number } {
  const n = poly.length;
  const idx = ((edgeIdx % n) + n) % n;
  const a = poly[idx];
  const b = poly[(idx + 1) % n];
  const f = Math.max(0, Math.min(1, edgeFrac));
  const segLen = Math.hypot(b.x - a.x, b.y - a.y);
  return {
    pt: { x: roundMm(a.x + (b.x - a.x) * f), y: roundMm(a.y + (b.y - a.y) * f) },
    distAlong: cumLen[idx] + f * segLen,
  };
}

/**
 * Measure a single segment (straight or curve along sew/cut line) on a specific piece polygon (returns cm).
 * Uses exact proportional edge interpolation `(edgeIdx, edgeFrac)` so mid-edge measurements (e.g. Body Length,
 * Sleeve Length) NEVER jump to corner vertices across ANY graded size!
 */
export function measureSegmentOnPieceCm(
  piece: AuditPieceGeometry,
  seg: MeasurementSegmentRef,
  baseVertexCount?: number
): { valueCm: number; ptA: Point2D; ptB: Point2D } {
  const poly =
    seg.lineType === "sew" && piece.sewPolyMm.length >= 3
      ? piece.sewPolyMm
      : piece.cutPolyMm;
  const n = poly.length;
  if (n < 2) {
    return { valueCm: 0, ptA: seg.basePtA, ptB: seg.basePtB };
  }

  const cumLen: number[] = [0];
  for (let i = 0; i < n; i++) {
    const nxt = poly[(i + 1) % n];
    cumLen.push(cumLen[i] + Math.hypot(nxt.x - poly[i].x, nxt.y - poly[i].y));
  }
  const totalPerim = Math.max(1e-6, cumLen[n]);

  const sameTopology =
    baseVertexCount !== undefined &&
    baseVertexCount === n &&
    seg.vIdxA >= 0 &&
    seg.vIdxA < n &&
    seg.vIdxB >= 0 &&
    seg.vIdxB < n;

  let ptA: Point2D;
  let ptB: Point2D;
  let distAlongA: number;
  let distAlongB: number;

  if (
    sameTopology &&
    seg.edgeIdxA !== undefined &&
    seg.edgeFracA !== undefined &&
    seg.edgeIdxB !== undefined &&
    seg.edgeFracB !== undefined
  ) {
    const evalA = evalPointOnPolyByEdge(poly, cumLen, seg.edgeIdxA, seg.edgeFracA);
    const evalB = evalPointOnPolyByEdge(poly, cumLen, seg.edgeIdxB, seg.edgeFracB);
    ptA = evalA.pt;
    ptB = evalB.pt;
    distAlongA = evalA.distAlong;
    distAlongB = evalB.distAlong;
  } else {
    ptA = samplePointOnClosedPoly(poly, seg.tA);
    ptB = samplePointOnClosedPoly(poly, seg.tB);
    distAlongA = (((seg.tA % 1) + 1) % 1) * totalPerim;
    distAlongB = (((seg.tB % 1) + 1) % 1) * totalPerim;
  }

  if (seg.mode === "straight") {
    const distMm = Math.hypot(ptB.x - ptA.x, ptB.y - ptA.y);
    return { valueCm: roundCm(distMm / 10, 2), ptA, ptB };
  }

  // Exact curved arc length along perimeter (supports sub-edge start/end!)
  const fwdMm = (((distAlongB - distAlongA) % totalPerim) + totalPerim) % totalPerim;
  const revMm = Math.max(0, totalPerim - fwdMm);
  const arcMm = seg.curveDir === 1 ? fwdMm : revMm;
  return { valueCm: roundCm(arcMm / 10, 2), ptA, ptB };
}

/**
 * Auto-detect whether a half-pattern piece's straight vertical fold seam sits on its LEFT (`minX`) or RIGHT (`maxX`).
 */
export function detectBestFoldSide(poly: Point2D[]): "left" | "right" {
  if (poly.length < 3) return "left";
  const bb = computeBoundingBoxFromPoints(poly);
  const tol = Math.max(3, bb.width * 0.025);
  let leftLen = 0;
  let rightLen = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dy = Math.abs(b.y - a.y);
    const dx = Math.abs(b.x - a.x);
    if (dy <= dx * 1.5) continue;
    if (Math.abs(a.x - bb.minX) <= tol && Math.abs(b.x - bb.minX) <= tol) {
      leftLen += Math.hypot(dx, dy);
    }
    if (Math.abs(a.x - bb.maxX) <= tol && Math.abs(b.x - bb.maxX) <= tol) {
      rightLen += Math.hypot(dx, dy);
    }
  }
  return rightLen > leftLen * 1.1 ? "right" : "left";
}

/**
 * Construct a single watertight, full-width closed polygon by unfolding a half-pattern cleanly across `side` (`left` = minX, `right` = maxX).
 * Preserves full interactive snapping & measuring across BOTH halves of the unfolded piece!
 */
export function unfoldClosedPolygon(
  poly: Point2D[],
  side: "left" | "right"
): { unfolded: Point2D[]; foldAxis: { start: Point2D; end: Point2D } } {
  const n = poly.length;
  if (n < 3) {
    const p0 = poly[0] ?? { x: 0, y: 0 };
    return { unfolded: poly, foldAxis: { start: p0, end: p0 } };
  }
  const bb = computeBoundingBoxFromPoints(poly);
  const foldX = side === "left" ? bb.minX : bb.maxX;
  const tol = Math.max(3.5, bb.width * 0.025);
  const isOnFold = (p: Point2D) => Math.abs(p.x - foldX) <= tol;

  // Locate the contiguous outer chain (all vertices NOT strictly interior to the fold edge!)
  const onFlags = poly.map(isOnFold);
  const offCount = onFlags.filter((f) => !f).length;

  let outerChain: Point2D[] = [];
  if (offCount === 0) {
    return {
      unfolded: poly,
      foldAxis: { start: { x: foldX, y: bb.minY }, end: { x: foldX, y: bb.maxY } },
    };
  }

  // Find index of a vertex ON the fold whose NEXT vertex is OFF the fold (start of outer chain!)
  let startIdx = -1;
  for (let i = 0; i < n; i++) {
    if (onFlags[i] && !onFlags[(i + 1) % n]) {
      startIdx = i;
      break;
    }
  }

  if (startIdx >= 0) {
    outerChain.push({ x: roundMm(foldX), y: poly[startIdx].y });
    let cur = (startIdx + 1) % n;
    let steps = 0;
    while (steps < n && !onFlags[cur]) {
      outerChain.push(poly[cur]);
      cur = (cur + 1) % n;
      steps++;
    }
    outerChain.push({ x: roundMm(foldX), y: poly[cur].y });
  } else {
    // Fallback when only 1 vertex touches foldX: start at the closest vertex to foldX
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(poly[i].x - foldX);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    outerChain = [{ x: roundMm(foldX), y: poly[bestIdx].y }];
    for (let s = 1; s < n; s++) {
      outerChain.push(poly[(bestIdx + s) % n]);
    }
    outerChain.push({ x: roundMm(foldX), y: poly[bestIdx].y });
  }

  const interiorOuter = outerChain.slice(1, -1);
  const mirroredBack = [...interiorOuter].reverse().map((p) => ({
    x: roundMm(2 * foldX - p.x),
    y: p.y,
  }));

  const unfolded = [...outerChain, ...mirroredBack];
  const startPt = outerChain[0];
  const endPt = outerChain[outerChain.length - 1];
  const minFoldY = Math.min(startPt.y, endPt.y);
  const maxFoldY = Math.max(startPt.y, endPt.y);

  return {
    unfolded,
    foldAxis: {
      start: { x: roundMm(foldX), y: roundMm(minFoldY) },
      end: { x: roundMm(foldX), y: roundMm(maxFoldY) },
    },
  };
}

/**
 * Unfold ONLY the user-selected piece(s) in `unfoldedPieces` across ALL sizes AND auto-reflow
 * all pieces cleanly with generous non-overlapping spacing so NO pieces ever collide!
 */
export function applySelectableUnfoldToDataset(
  dataset: AuditPatternDataset,
  unfoldedPieces: Record<string, "left" | "right">
): AuditPatternDataset {
  const keys = Object.keys(unfoldedPieces);
  if (keys.length === 0) return dataset;

  // Step 1: Unfold selected pieces across all sizes
  const rawBySize: Record<SizeCode, AuditPieceGeometry[]> = {};
  for (const sz of dataset.sizes) {
    rawBySize[sz] = (dataset.piecesBySize[sz] ?? []).map((pc) => {
      const side = unfoldedPieces[pc.pieceKey];
      if (!side) return pc;

      const sewRes = unfoldClosedPolygon(pc.sewPolyMm, side);
      const cutRes = unfoldClosedPolygon(pc.cutPolyMm, side);
      const foldX = sewRes.foldAxis.start.x;
      const mirroredInternals = pc.internalPolysMm.map((ip) =>
        ip.map((p) => ({ x: roundMm(2 * foldX - p.x), y: p.y }))
      );
      const nextBbox = computeBoundingBoxFromPoints(cutRes.unfolded);

      return {
        ...pc,
        cutPolyMm: cutRes.unfolded,
        sewPolyMm: sewRes.unfolded,
        internalPolysMm: [...pc.internalPolysMm, ...mirroredInternals],
        foldAxisMm: sewRes.foldAxis,
        isUnfolded: true,
        bboxMm: nextBbox,
        widthCm: roundCm(nextBbox.width / 10, 2),
        heightCm: roundCm(nextBbox.height / 10, 2),
        perimeterCm: roundCm(polygonPerimeterMm(sewRes.unfolded) / 10, 2),
      };
    });
  }

  // Step 2: Smart collision-free shelf reflow on Base Size (preserving visual row/column flow!)
  const baseList = rawBySize[dataset.baseSize] ?? Object.values(rawBySize)[0] ?? [];
  const totalBaseWidth = baseList.reduce((s, p) => s + p.bboxMm.width, 0);
  const maxRowW = Math.max(1800, Math.min(3200, totalBaseWidth * 0.56));
  const gapX = 115;
  const gapY = 125;

  const offsetsByKey = new Map<string, { dx: number; dy: number }>();
  let curX = 0;
  let curY = 0;
  let rowMaxH = 0;

  for (const bp of baseList) {
    if (curX > 0 && curX + bp.bboxMm.width > maxRowW) {
      curX = 0;
      curY += rowMaxH + gapY;
      rowMaxH = 0;
    }
    offsetsByKey.set(bp.pieceKey, {
      dx: roundMm(curX - bp.bboxMm.minX),
      dy: roundMm(curY - bp.bboxMm.minY),
    });
    curX += bp.bboxMm.width + gapX;
    if (bp.bboxMm.height > rowMaxH) rowMaxH = bp.bboxMm.height;
  }

  const reflowedBySize: Record<SizeCode, AuditPieceGeometry[]> = {};
  for (const sz of dataset.sizes) {
    reflowedBySize[sz] = (rawBySize[sz] ?? []).map((pc) => {
      const off = offsetsByKey.get(pc.pieceKey);
      if (!off) return pc;
      const shift = (pts: Point2D[]) =>
        pts.map((p) => ({ x: roundMm(p.x + off.dx), y: roundMm(p.y + off.dy) }));
      const nextCut = shift(pc.cutPolyMm);
      const nextSew = shift(pc.sewPolyMm);
      return {
        ...pc,
        cutPolyMm: nextCut,
        sewPolyMm: nextSew,
        internalPolysMm: pc.internalPolysMm.map(shift),
        foldAxisMm: pc.foldAxisMm
          ? {
              start: { x: roundMm(pc.foldAxisMm.start.x + off.dx), y: roundMm(pc.foldAxisMm.start.y + off.dy) },
              end: { x: roundMm(pc.foldAxisMm.end.x + off.dx), y: roundMm(pc.foldAxisMm.end.y + off.dy) },
            }
          : undefined,
        bboxMm: computeBoundingBoxFromPoints(nextCut),
      };
    });
  }

  const allBasePts = (reflowedBySize[dataset.baseSize] ?? []).flatMap((p) => p.cutPolyMm);
  const nextBaseBbox =
    allBasePts.length > 0 ? computeBoundingBoxFromPoints(allBasePts) : dataset.baseBboxMm;

  return {
    ...dataset,
    piecesBySize: reflowedBySize,
    baseBboxMm: nextBaseBbox,
  };
}

/**
 * Evaluate a RowMeasurementRule (1..N segments across multiple pieces × fold multiplier)
 * automatically across EVERY size in the loaded dataset!
 */
export function evaluateMeasurementRuleAcrossSizes(
  dataset: AuditPatternDataset,
  rule: RowMeasurementRule
): Record<SizeCode, number | null> {
  const result: Record<SizeCode, number | null> = {};
  if (rule.segments.length === 0) return result;

  const basePieces = dataset.piecesBySize[dataset.baseSize] ?? [];
  const baseCounts = new Map<string, { sew: number; cut: number }>();
  for (const bp of basePieces) {
    baseCounts.set(bp.pieceKey, {
      sew: bp.sewPolyMm.length,
      cut: bp.cutPolyMm.length,
    });
  }

  for (const sz of dataset.sizes) {
    const pieces = dataset.piecesBySize[sz] ?? [];
    if (pieces.length === 0) {
      result[sz] = null;
      continue;
    }
    let sumCm = 0;
    let allFound = true;
    for (const seg of rule.segments) {
      const piece = pieces.find((p) => p.pieceKey === seg.pieceKey);
      if (!piece) {
        allFound = false;
        break;
      }
      const counts = baseCounts.get(seg.pieceKey);
      const baseCount =
        seg.lineType === "sew" ? counts?.sew : counts?.cut;
      const { valueCm } = measureSegmentOnPieceCm(piece, seg, baseCount);
      sumCm += valueCm;
    }
    result[sz] = allFound ? roundCm(sumCm * rule.multiplier, 2) : null;
  }

  return result;
}

/**
 * Convert an active Studio `NestedGradingResult` into a full-geometry `AuditPatternDataset`
 */
export function buildAuditDatasetFromStudioGrading(
  grading: NestedGradingResult,
  sourceName: string,
  templateId?: string
): AuditPatternDataset {
  const piecesBySize: Record<SizeCode, AuditPieceGeometry[]> = {};

  for (const entry of grading.entries) {
    const list: AuditPieceGeometry[] = entry.geometry.pieces.map((pc) => {
      const cutPoly =
        pc.cutPaths[0] ? samplePathPoints(pc.cutPaths[0], 18) : [];
      const sewPoly =
        pc.sewPaths[0] ? samplePathPoints(pc.sewPaths[0], 18) : cutPoly;
      const internalPolys = pc.internalPaths
        .map((ip) => samplePathPoints(ip, 10))
        .filter((pts) => pts.length >= 2);

      return {
        pieceKey: pc.id,
        code: pc.code,
        name: pc.name,
        size: entry.size,
        cutPolyMm: cutPoly,
        sewPolyMm: sewPoly.length >= 3 ? sewPoly : cutPoly,
        internalPolysMm: internalPolys,
        bboxMm: pc.bbox,
        widthCm: roundCm(pc.metrics.widthMm / 10, 2),
        heightCm: roundCm(pc.metrics.heightMm / 10, 2),
        perimeterCm: roundCm(pc.metrics.sewPerimeterMm / 10, 2),
      };
    });
    piecesBySize[entry.size] = list;
  }

  const baseEntry =
    grading.entries.find((e) => e.size === grading.baseSize) ?? grading.entries[0];

  return {
    sourceName,
    sourceType: "studio",
    templateId,
    detectedUnit: "mm",
    baseSize: grading.baseSize,
    sizes: grading.sizes,
    piecesBySize,
    baseBboxMm: baseEntry?.geometry.bbox ?? grading.combinedBbox,
  };
}

/**
 * Extract default POM measurement rows directly from an active Studio `NestedGradingResult`
 */
export function buildAuditRowsFromStudioGrading(
  grading: NestedGradingResult,
  templateId: string
): SpecAuditRow[] {
  const isJean = templateId === "baggy-jean";
  const isTop = templateId === "bomber-jacket" || templateId === "colorblock-polo";
  const isKnitSet = templateId === "knit-lounge-set";

  interface FieldSpec {
    pomKey: string;
    pomName: string;
    defaultAddCm: number;
    read: (e: NestedGradingResult["entries"][number]) => number | null;
  }

  const fields: FieldSpec[] = isJean
    ? [
        { pomKey: "waist", pomName: "Vòng eo / Lưng (Waist @Top)", defaultAddCm: 0, read: (e) => e.measurements.waistCm },
        { pomKey: "hip", pomName: "Vòng mông (Hip)", defaultAddCm: 0, read: (e) => e.measurements.hipCm ?? null },
        { pomKey: "thigh", pomName: "Vòng đùi (Thigh)", defaultAddCm: 0, read: (e) => e.measurements.thighCm ?? null },
        { pomKey: "knee", pomName: "Vòng gối (Knee)", defaultAddCm: 0, read: (e) => e.measurements.kneeCm ?? null },
        { pomKey: "hemOpening", pomName: "Rộng ống lai (Leg Opening)", defaultAddCm: 0, read: (e) => e.measurements.hemOpeningCm ?? null },
        { pomKey: "inseam", pomName: "Dài sườn trong (Inseam)", defaultAddCm: 0, read: (e) => e.measurements.inseamCm ?? null },
        { pomKey: "outseam", pomName: "Dài sườn ngoài (Outseam)", defaultAddCm: 0, read: (e) => e.measurements.outseamCm ?? null },
        { pomKey: "frontRise", pomName: "Hạ đáy trước (Front Rise)", defaultAddCm: 0, read: (e) => e.measurements.frontRiseCm ?? null },
        { pomKey: "backRise", pomName: "Hạ đáy sau (Back Rise)", defaultAddCm: 0, read: (e) => e.measurements.backRiseCm ?? null },
      ]
    : isTop
      ? [
          { pomKey: "chest", pomName: "Vòng ngực (Chest)", defaultAddCm: 2.0, read: (e) => e.measurements.chestCm ?? null },
          { pomKey: "shoulder", pomName: "Ngang vai (Shoulder)", defaultAddCm: 1.0, read: (e) => e.measurements.shoulderCm ?? null },
          { pomKey: "bodyLength", pomName: "Dài áo (Body Length)", defaultAddCm: 2.0, read: (e) => e.measurements.bodyLengthCm ?? null },
          { pomKey: "sleeveLength", pomName: "Dài tay (Sleeve Length)", defaultAddCm: 1.5, read: (e) => e.measurements.sleeveLengthCm ?? null },
          { pomKey: "armholeHalf", pomName: "1/2 Vòng nách (Armhole)", defaultAddCm: 0, read: (e) => e.measurements.armholeHalfCm ?? null },
          { pomKey: "sleeveOpeningHalf", pomName: "1/2 Cửa tay (Cuff)", defaultAddCm: 0, read: (e) => e.measurements.sleeveOpeningHalfCm ?? null },
          { pomKey: "neckWidth", pomName: "Rộng cổ (Neck Width)", defaultAddCm: 0, read: (e) => e.measurements.neckWidthCm ?? null },
        ]
      : isKnitSet
        ? [
            { pomKey: "chest", pomName: "Vòng ngực áo (Top Chest)", defaultAddCm: 2.0, read: (e) => e.measurements.chestCm ?? null },
            { pomKey: "shoulder", pomName: "Ngang vai (Shoulder)", defaultAddCm: 1.0, read: (e) => e.measurements.shoulderCm ?? null },
            { pomKey: "armholeHalf", pomName: "1/2 Vòng nách (Armhole)", defaultAddCm: 0, read: (e) => e.measurements.armholeHalfCm ?? null },
            { pomKey: "bodyLength", pomName: "Dài áo (Top Length)", defaultAddCm: 2.0, read: (e) => e.measurements.bodyLengthCm ?? null },
            { pomKey: "sleeveLength", pomName: "Dài tay (Sleeve Length)", defaultAddCm: 1.5, read: (e) => e.measurements.sleeveLengthCm ?? null },
            { pomKey: "waist", pomName: "Vòng eo quần (Pant Waist)", defaultAddCm: 0, read: (e) => e.measurements.waistCm },
            { pomKey: "hip", pomName: "Vòng mông quần (Pant Hip)", defaultAddCm: 0, read: (e) => e.measurements.hipCm ?? null },
            { pomKey: "outseam", pomName: "Dài quần (Pant Length)", defaultAddCm: 0, read: (e) => e.measurements.outseamCm ?? null },
          ]
        : [
            { pomKey: "waist", pomName: "Vòng eo (Waist)", defaultAddCm: 0, read: (e) => e.measurements.waistCm },
            { pomKey: "skirtLength", pomName: "Dài tùng váy (Skirt Length)", defaultAddCm: 0, read: (e) => e.measurements.skirtLengthCm },
            { pomKey: "rWaist", pomName: "Bán kính eo R1 (cm)", defaultAddCm: 0, read: (e) => e.measurements.rWaistCm },
            { pomKey: "rHem", pomName: "Bán kính lai R2 (cm)", defaultAddCm: 0, read: (e) => e.measurements.rHemCm },
          ];

  const isDigitized = grading.entries[0]?.geometry.pieces.some((p) =>
    p.englishName.includes("Digitized")
  );
  if (isDigitized) {
    const basePieces = grading.entries[0]?.geometry.pieces ?? [];
    return basePieces.flatMap((bp, idx) => {
      const hSpec: Record<SizeCode, number | null> = {};
      const wSpec: Record<SizeCode, number | null> = {};
      const hPat: Record<SizeCode, number | null> = {};
      const wPat: Record<SizeCode, number | null> = {};
      for (const e of grading.entries) {
        const pc = e.geometry.pieces[idx];
        const hCm = pc ? roundCm(pc.metrics.heightMm / 10, 1) : null;
        const wCm = pc ? roundCm(pc.metrics.widthMm / 10, 1) : null;
        hPat[e.size] = hCm;
        wPat[e.size] = wCm;
        hSpec[e.size] = hCm;
        wSpec[e.size] = wCm;
      }
      return [
        {
          id: `dig-h-${bp.id}`,
          pomKey: `${bp.code}_H`,
          pomName: `${bp.code} (${bp.name}) — Dài`,
          toleranceCm: 0.5,
          extraAddCm: 0,
          specBySize: hSpec,
          patternBySize: hPat,
        },
        {
          id: `dig-w-${bp.id}`,
          pomKey: `${bp.code}_W`,
          pomName: `${bp.code} (${bp.name}) — Rộng`,
          toleranceCm: 0.5,
          extraAddCm: 0,
          specBySize: wSpec,
          patternBySize: wPat,
        },
      ];
    });
  }

  return fields.map((f) => {
    const specBySize: Record<SizeCode, number | null> = {};
    const patternBySize: Record<SizeCode, number | null> = {};
    for (const e of grading.entries) {
      const val = f.read(e);
      const rounded = val !== null ? roundCm(val, 2) : null;
      patternBySize[e.size] = rounded;
      specBySize[e.size] = rounded;
    }
    return {
      id: `pom-${f.pomKey}`,
      pomKey: f.pomKey,
      pomName: f.pomName,
      toleranceCm: 0.5,
      extraAddCm: f.defaultAddCm,
      specBySize,
      patternBySize,
    };
  });
}

// Recognize ALL real garment size tokens including Gerber kids/adult 2C..14Y..10XL, odd/even numeric 1..44, slash 0/23
const SIZE_CODE_REGEX =
  /^(?:10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|1X|2X|3X|4X|5X|6X|7X|8X|9X|10X|\d{1,2}[CYM]|\d{1,2}\/\d{2}|(?:[1-9]|[1-4]\d))$/i;

function normalizeSizeToken(raw: string): string {
  return raw.replace(/^Size\s*/i, "").trim().toUpperCase();
}

/**
 * Parse an uploaded AAMA / ASTM D6673 / Gerber AccuMark / Optitex / Lectra / Richpeace / Plotter `.DXF` file!
 * Uses `parseUniversalDxf` with full POLYLINE/LWPOLYLINE/LINE/ARC/SPLINE/BLOCK/INSERT & graph endpoint contour stitching.
 */
export function parseDxfPatternFile(
  dxfText: string,
  filename: string
): ParsedDxfResult {
  const parsed = parseUniversalDxf(dxfText, filename);

  const pieces: ParsedDxfPieceSummary[] = parsed.allPieces.map((p) => ({
    blockName: p.blockName,
    pieceName: p.name,
    size: p.size,
    widthCm: p.widthCm,
    heightCm: p.heightCm,
    perimeterCm: p.perimeterCm,
  }));

  const piecesBySize: Record<SizeCode, AuditPieceGeometry[]> = {};
  for (const sz of parsed.sizes) {
    piecesBySize[sz] = (parsed.piecesBySize[sz] ?? []).map((p) => ({
      pieceKey: p.pieceKey,
      code: p.code,
      name: p.name,
      size: p.size,
      cutPolyMm: p.cutPolyMm,
      sewPolyMm: p.sewPolyMm,
      internalPolysMm: p.internalPolysMm,
      bboxMm: p.bboxMm,
      widthCm: p.widthCm,
      heightCm: p.heightCm,
      perimeterCm: p.perimeterCm,
    }));
  }

  const pomBySize: Record<string, Record<SizeCode, number>> = {};
  for (const pc of pieces) {
    const keyH = `${pc.pieceName} — Dài`;
    const keyW = `${pc.pieceName} — Rộng`;
    if (!pomBySize[keyH]) pomBySize[keyH] = {};
    if (!pomBySize[keyW]) pomBySize[keyW] = {};
    pomBySize[keyH][pc.size] = pc.heightCm;
    pomBySize[keyW][pc.size] = pc.widthCm;
  }

  return {
    filename,
    detectedUnit: parsed.detectedUnit,
    sizes: parsed.sizes,
    pieces,
    pomBySize,
    dataset: {
      sourceName: filename,
      sourceType: "dxf",
      detectedUnit: parsed.detectedUnit,
      baseSize: parsed.baseSize,
      sizes: parsed.sizes,
      piecesBySize,
      baseBboxMm: parsed.baseBboxMm,
    },
  };
}

/**
 * Core smart 2D-grid Spec Sheet parser (works for BOTH SheetJS `.xlsx`/`.xls` grids AND pasted TSV/CSV!).
 * Handles:
 * - Multi-row merged size headers (e.g. row 1: 2,4,6..16 + row 2: S,M,L..6XL -> 17 sizes!)
 * - Up to 30+ sizes (2C..14Y..XS..8XL, 1..13, 25..38, 0/23..11/29)
 * - US fractional inches ("27 1/2", "11 3/4", "3 5/8") + auto unit detection (cm vs in)
 * - Auto Ref Pts & Tolerance (`Tol +/-`) extraction!
 */
export function parseSpecGrid(grid: unknown[][], sheetName = "Sheet1"): ParsedSpecSheet {
  const strGrid: string[][] = grid.map((row) =>
    Array.isArray(row)
      ? row.map((cell) => (cell === null || cell === undefined ? "" : String(cell).trim()))
      : []
  );

  // Detect unit across whole sheet text (inches vs cm)
  const fullText = strGrid.slice(0, 60).flat().join(" ");
  const hasFractionValues = strGrid
    .slice(0, 50)
    .flat()
    .some((c) => /^\d+\s+[1357]\/[248]$|^[1357]\/[248]$/.test(c));
  const explicitInch = /\b(inches|inch|in\s+inches|circumference\s+in\s+inches)\b/i.test(fullText);
  const explicitCm = /\b(\(in\s+cm\)|\(cm\)|centimet)/i.test(fullText);
  const detectedUnit: AuditUnit =
    explicitInch || (hasFractionValues && !explicitCm) ? "in" : "cm";
  const multToCm = detectedUnit === "in" ? 2.54 : 1;

  // Score every row to locate the Size Header row (supports 2 adjacent stacked size rows!)
  const isSizeCell = (cell: string): boolean => {
    const cleaned = normalizeSizeToken(cell);
    if (!cleaned || cleaned.length > 8) return false;
    if (/^(TOL|REF|NO|STT|POM|SIZE|SIZES|SPEC|SELF|LINING|UNIT)$/i.test(cleaned)) {
      return false;
    }
    return SIZE_CODE_REGEX.test(cleaned);
  };

  let bestRowIdx = -1;
  let bestScore = 0;
  const maxScanRow = Math.min(strGrid.length, 45);
  for (let r = 0; r < maxScanRow; r++) {
    const row = strGrid[r];
    let sizeHits = 0;
    const seen = new Set<string>();
    for (let c = 1; c < row.length; c++) {
      if (isSizeCell(row[c])) {
        sizeHits++;
        seen.add(normalizeSizeToken(row[c]));
      }
    }
    // Check if r and r+1 together form a split 2-row size header (like Kids 2..16 on row r & Adult S..6XL on row r+1!)
    let combinedHits = sizeHits;
    if (r + 1 < maxScanRow) {
      const nextRow = strGrid[r + 1];
      let nextDisjointHits = 0;
      for (let c = 1; c < nextRow.length; c++) {
        if (!isSizeCell(row[c]) && isSizeCell(nextRow[c])) {
          nextDisjointHits++;
        }
      }
      if (nextDisjointHits >= 3 && sizeHits >= 2) {
        combinedHits += nextDisjointHits;
      }
    }
    // Skip rows that are actually measurements (e.g. TO FIT CHEST: 56 60 64... where values > 48!)
    const rowLabel = row.slice(0, 4).join(" ").toLowerCase();
    if (/to fit|chest|height|waist|hip|inseam|length|sleeve/i.test(rowLabel)) {
      continue;
    }
    if (combinedHits >= 2 && combinedHits > bestScore && seen.size >= 2) {
      bestScore = combinedHits;
      bestRowIdx = r;
    }
  }

  if (bestRowIdx === -1) {
    return { sheetName, detectedUnit, sizes: [], rows: [] };
  }

  // Merge columns from bestRowIdx and (if disjoint) bestRowIdx + 1!
  const headerRow1 = strGrid[bestRowIdx] ?? [];
  const headerRow2 = strGrid[bestRowIdx + 1] ?? [];
  const row2Label = headerRow2.slice(0, 4).join(" ").toLowerCase();
  const row2HasDisjointSizes =
    bestRowIdx + 1 < strGrid.length &&
    !/to fit|chest|height|waist|hip|inseam|length|sleeve/i.test(row2Label) &&
    headerRow2.filter((cell, c) => c >= 1 && !isSizeCell(headerRow1[c] ?? "") && isSizeCell(cell)).length >= 2;

  const maxCols = Math.max(headerRow1.length, row2HasDisjointSizes ? headerRow2.length : 0);
  const sizeCols: Array<{ col: number; code: SizeCode }> = [];
  const usedSizes = new Set<string>();

  for (let c = 1; c < maxCols; c++) {
    const v1 = headerRow1[c] ?? "";
    const v2 = row2HasDisjointSizes ? headerRow2[c] ?? "" : "";
    const chosen = isSizeCell(v1) ? v1 : isSizeCell(v2) ? v2 : "";
    if (!chosen) continue;
    const code = normalizeSizeToken(chosen);
    if (usedSizes.has(code)) continue;
    usedSizes.add(code);
    sizeCols.push({ col: c, code });
  }

  if (sizeCols.length === 0) {
    return { sheetName, detectedUnit, sizes: [], rows: [] };
  }

  const firstSizeCol = sizeCols[0].col;

  // Detect optional Ref Pts & Tol +/- columns in rows around the header
  let tolCol = -1;
  let refCol = -1;
  for (let r = Math.max(0, bestRowIdx - 1); r <= Math.min(strGrid.length - 1, bestRowIdx + 5); r++) {
    const row = strGrid[r];
    for (let c = 0; c < firstSizeCol; c++) {
      const cell = (row[c] ?? "").toLowerCase();
      if (tolCol === -1 && /tol|dung sai|\+\/-/.test(cell)) tolCol = c;
      if (refCol === -1 && /ref|code|mã/.test(cell)) refCol = c;
    }
  }

  const dataStartRow = row2HasDisjointSizes ? bestRowIdx + 2 : bestRowIdx + 1;
  const rows: ImportedSpecRow[] = [];

  for (let r = dataStartRow; r < strGrid.length; r++) {
    const row = strGrid[r];
    if (!row || row.length === 0) continue;

    // Extract POM name from the leftmost text column(s) before firstSizeCol (skipping pure row number like "1", "2")
    let pomName = "";
    for (let c = 0; c < firstSizeCol; c++) {
      if (c === tolCol || c === refCol) continue;
      const val = (row[c] ?? "").trim();
      if (!val) continue;
      if (/^\d{1,2}\.?$/.test(val)) continue; // skip row index "1", "2", ...
      if (/^[A-Z]\d?$/.test(val) && val.length <= 2) {
        if (refCol === -1) refCol = c;
        continue;
      }
      pomName = pomName ? `${pomName} — ${val}` : val;
    }

    if (!pomName) continue;
    // Skip reference body rows & non-garment rows
    if (
      /^(to fit|number of buttons|general measurements|collar & neck|sleeve measurements|button placement|embroidery|point of measurement|finished garment|sizes?)$/i.test(
        pomName.trim()
      ) ||
      /^to fit\s+/i.test(pomName.trim())
    ) {
      continue;
    }

    const valuesCm: Record<SizeCode, number | null> = {};
    let numericHits = 0;
    for (const sc of sizeCols) {
      const parsed = parseGarmentNumber(row[sc.col]);
      if (parsed !== null) {
        valuesCm[sc.code] = roundCm(parsed * multToCm, 2);
        numericHits++;
      } else {
        valuesCm[sc.code] = null;
      }
    }

    if (numericHits === 0) continue;

    const rawTol = tolCol >= 0 ? parseGarmentNumber(row[tolCol]) : null;
    const toleranceCm =
      rawTol !== null ? roundCm(Math.abs(rawTol) * multToCm, 2) : null;
    const refCode = refCol >= 0 ? (row[refCol] ?? "").trim() || undefined : undefined;

    rows.push({
      refCode,
      pomName,
      toleranceCm,
      valuesCm,
    });
  }

  return {
    sheetName,
    detectedUnit,
    sizes: sizeCols.map((s) => s.code),
    rows,
  };
}

/**
 * Parse ANY uploaded Excel workbook (`.xlsx`, `.xls`, `.xlsm`, `.ods`) via SheetJS!
 * Returns all sheets with parsed sizes & rows, auto-selecting the richest Spec sheet!
 */
export function parseSpecWorkbookBuffer(
  buffer: ArrayBuffer,
  filename: string
): ParsedSpecWorkbook {
  const wb = XLSX.read(buffer, { type: "array", raw: false });
  const sheets: ParsedSpecSheet[] = [];

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: "",
      blankrows: false,
    });
    const parsed = parseSpecGrid(aoa, name);
    sheets.push(parsed);
  }

  // Pick best sheet: prefer sheet named SPEC with rows, otherwise sheet with most rows
  let defaultIdx = 0;
  let bestScore = -1;
  sheets.forEach((sh, idx) => {
    const nameBonus = /spec|thong\s*so|grade|size|measure/i.test(sh.sheetName) ? 50 : 0;
    const score = sh.rows.length * 10 + sh.sizes.length * 2 + (sh.rows.length > 0 ? nameBonus : 0);
    if (score > bestScore) {
      bestScore = score;
      defaultIdx = idx;
    }
  });

  return {
    filename,
    sheets,
    defaultSheetIndex: defaultIdx,
  };
}

/**
 * Backward-compatible helper for `.xlsx` / `.xls` buffer -> single best sheet result
 */
export async function parseSpecXlsxBuffer(buffer: ArrayBuffer): Promise<{
  sizes: SizeCode[];
  rows: Array<{ pomName: string; values: Record<SizeCode, number | null>; toleranceCm?: number | null }>;
  detectedUnit: AuditUnit;
}> {
  const wb = parseSpecWorkbookBuffer(buffer, "spec.xlsx");
  const sh = wb.sheets[wb.defaultSheetIndex];
  if (!sh) return { sizes: [], rows: [], detectedUnit: "cm" };
  return {
    sizes: sh.sizes,
    detectedUnit: sh.detectedUnit,
    rows: sh.rows.map((r) => ({
      pomName: r.pomName,
      values: r.valuesCm,
      toleranceCm: r.toleranceCm,
    })),
  };
}

/**
 * Parse pasted Excel / Google Sheets TSV or CSV text cleanly (with fractional inches & multi-size support!)
 */
export function parseSpecTableText(raw: string): {
  sizes: SizeCode[];
  rows: Array<{ pomName: string; values: Record<SizeCode, number | null>; toleranceCm?: number | null }>;
  detectedUnit: AuditUnit;
} {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { sizes: [], rows: [], detectedUnit: "cm" };

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const grid = lines.map((line) =>
    line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""))
  );
  const parsed = parseSpecGrid(grid, "Pasted");
  return {
    sizes: parsed.sizes,
    detectedUnit: parsed.detectedUnit,
    rows: parsed.rows.map((r) => ({
      pomName: r.pomName,
      values: r.valuesCm,
      toleranceCm: r.toleranceCm,
    })),
  };
}

/**
 * Normalize Vietnamese & English POM text for intelligent auto-matching
 */
export function matchPomNameToKey(
  pomName: string,
  candidates: SpecAuditRow[]
): SpecAuditRow | null {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d");
  const q = norm(pomName);

  const rules: Array<{ keys: string[]; patterns: RegExp[] }> = [
    { keys: ["chest"], patterns: [/nguc|chest|bust/] },
    { keys: ["shoulder"], patterns: [/vai|shoulder/] },
    { keys: ["bodyLength"], patterns: [/dai ao|body len|cb len|front len.*hsp/] },
    { keys: ["sleeveLength"], patterns: [/dai tay|sleeve len/] },
    { keys: ["armholeHalf"], patterns: [/nach|armhole/] },
    { keys: ["sleeveOpeningHalf"], patterns: [/cua tay|cuff|sleeve open|sleeve rib open/] },
    { keys: ["neckWidth"], patterns: [/rong co|neck width/] },
    { keys: ["waist"], patterns: [/vong eo|lung|waist(?!\s*band)/] },
    { keys: ["hip"], patterns: [/mong|hip|seat/] },
    { keys: ["thigh"], patterns: [/dui|thigh/] },
    { keys: ["knee"], patterns: [/goi|knee/] },
    { keys: ["hemOpening"], patterns: [/ong lai|rong ong|leg open|hem open|hem circum/] },
    { keys: ["inseam"], patterns: [/dai trong|suon trong|inseam/] },
    { keys: ["outseam"], patterns: [/dai ngoai|suon ngoai|dai quan|outseam|pant len/] },
    { keys: ["frontRise"], patterns: [/day truoc|front rise/] },
    { keys: ["backRise"], patterns: [/day sau|back rise/] },
    { keys: ["skirtLength"], patterns: [/dai vay|dai tung|skirt len/] },
  ];

  for (const rule of rules) {
    if (rule.patterns.some((re) => re.test(q))) {
      const hit = candidates.find((c) => rule.keys.includes(c.pomKey));
      if (hit) return hit;
    }
  }
  return (
    candidates.find(
      (c) => norm(c.pomName).includes(q) || q.includes(norm(c.pomName))
    ) ?? null
  );
}

/**
 * Generate UTF-8 BOM CSV QC Audit Report ready for Excel & Zalo/Email delivery!
 */
export function generateAuditReportCsv(
  rows: SpecAuditRow[],
  sizes: SizeCode[],
  styleLabel: string,
  applyExtraAdd: boolean,
  displayUnit: AuditUnit = "cm"
): string {
  const uLabel = displayUnit === "in" ? "in" : "cm";
  const conv = (cm: number | null) =>
    cm === null ? "" : (displayUnit === "in" ? cm / 2.54 : cm).toFixed(2);

  const header = [
    "Vị trí đo (POM)",
    "Hệ số đo",
    `Dung sai (±${uLabel})`,
    ...(applyExtraAdd ? [`Cộng thêm (${uLabel})`] : []),
    ...sizes.flatMap((s) => [
      `Tài liệu ${s} (${uLabel})`,
      `Rập ${s} (${uLabel})`,
      `Chênh Δ ${s} (${uLabel})`,
      ...(applyExtraAdd ? [`Mục tiêu mới ${s}`, `Cần chỉnh ${s}`] : []),
    ]),
  ];

  const lines: string[] = [
    `# BÁO CÁO KIỂM TRA KHỚP RẬP VS TÀI LIỆU KỸ THUẬT (FORMCAD) — ${styleLabel}`,
    header.map((h) => `"${h}"`).join(","),
  ];

  for (const row of rows) {
    const multLabel = row.measurementRule
      ? `×${row.measurementRule.multiplier} (${row.measurementRule.segments.length} đoạn)`
      : "Tự động";
    const cells: string[] = [
      `"${row.pomName.replace(/"/g, '""')}"`,
      `"${multLabel}"`,
      conv(row.toleranceCm),
      ...(applyExtraAdd ? [conv(row.extraAddCm)] : []),
    ];
    for (const sz of sizes) {
      const res = computeAuditCell(
        row.specBySize[sz] ?? null,
        row.patternBySize[sz] ?? null,
        row.toleranceCm,
        applyExtraAdd ? row.extraAddCm : 0
      );
      cells.push(
        conv(res.specCm),
        conv(res.patternCm),
        res.diffCm !== null
          ? `${res.diffCm > 0 ? "+" : ""}${conv(res.diffCm)}`
          : "",
        ...(applyExtraAdd
          ? [
              conv(res.targetWithAddCm),
              res.deltaToNewTargetCm !== null
                ? `${res.deltaToNewTargetCm > 0 ? "+" : ""}${conv(res.deltaToNewTargetCm)}`
                : "",
            ]
          : [])
      );
    }
    lines.push(cells.join(","));
  }

  return "\uFEFF" + lines.join("\r\n");
}
