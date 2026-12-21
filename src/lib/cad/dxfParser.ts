/**
 * Universal Industrial Garment DXF Parser (AAMA / ASTM D6673 / Gerber AccuMark / Optitex / Lectra / Richpeace / AutoCAD / Plotter DXF)
 *
 * Key engineering capabilities:
 * - Resilient ASCII tokenizer: strips UTF-8 BOM, detects Binary DXF with clear guidance, tolerates stray blank lines & mixed-case keywords.
 * - Parses POLYLINE/VERTEX (with bulge arcs code 42), LWPOLYLINE (with bulge), LINE, ARC, CIRCLE, ELLIPSE, SPLINE, POINT (notches), TEXT/MTEXT, BLOCK/ENDBLK, and INSERT (translate/scale/rotate + wrapper-block unpacking).
 * - Graph-based endpoint contour stitching (`stitchLayerChains`) with proximity-guarded open-loop closing so split Gerber/Optitex/Plotter segments stitch cleanly without ever welding separate pieces together.
 * - Multi-piece extraction INSIDE single blocks (fixes Gerber/AutoCAD "1 block per size containing all pattern pieces" DXFs!), mixed BLOCK+ENTITIES files, Layer-per-Size flat DXFs, Color-per-Size (ACI code 62) flat graded DXFs, and custom-layer DXFs!
 * - Supports 1..30+ graded sizes (4XS..10XL, 2T..14T, 2C..14Y, NB/3M..24M, numeric 1..44, slash 0/23) and shared across /audit QC, 3D Fit Check, and Admin Master Pattern Library!
 */

import { computeBoundingBoxFromPoints, roundCm, roundMm } from "./math";
import type { BoundingBox, Point2D, SizeCode } from "./types";

export interface ParsedDxfPiece {
  pieceKey: string;
  blockName: string;
  code: string;
  name: string;
  size: SizeCode;
  /** Closed outer Cut contour in mm (Y-down SVG coordinates) */
  cutPolyMm: Point2D[];
  /** Closed inner Sew contour in mm (Y-down SVG coordinates; falls back to cutPolyMm) */
  sewPolyMm: Point2D[];
  /** Internal lines (darts, pockets, fold lines, annotations) in mm */
  internalPolysMm: Point2D[][];
  /** Optional grainline segment in mm */
  grainlineMm?: { start: Point2D; end: Point2D };
  /** Notch points in mm */
  notchesMm: Point2D[];
  bboxMm: BoundingBox;
  widthCm: number;
  heightCm: number;
  perimeterCm: number;
  areaCm2: number;
}

export interface UniversalDxfParseResult {
  filename: string;
  detectedUnit: "mm" | "cm" | "in";
  sizes: SizeCode[];
  baseSize: SizeCode;
  piecesBySize: Record<SizeCode, ParsedDxfPiece[]>;
  allPieces: ParsedDxfPiece[];
  baseBboxMm: BoundingBox;
}

interface RawChain {
  layer: string;
  pts: Point2D[];
  closed: boolean;
  color?: number;
}

interface RawText {
  layer: string;
  text: string;
  x: number;
  y: number;
}

interface RawInsert {
  blockName: string;
  x: number;
  y: number;
  sx: number;
  sy: number;
  rotDeg: number;
}

interface RawBlock {
  name: string;
  baseX: number;
  baseY: number;
  chains: RawChain[];
  texts: RawText[];
  inserts: RawInsert[];
  points: Array<{ layer: string; x: number; y: number }>;
}

interface CandidatePieceBlock {
  name: string;
  chains: RawChain[];
  texts: RawText[];
  points: Array<{ layer: string; x: number; y: number }>;
  forcedSize?: string;
}

function dist2(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function polyPerimeter(pts: Point2D[], closed = true): number {
  if (pts.length < 2) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += dist2(pts[i], pts[i + 1]);
  }
  if (closed && pts.length >= 3) {
    sum += dist2(pts[pts.length - 1], pts[0]);
  }
  return sum;
}

function polyAbsArea(pts: Point2D[]): number {
  if (pts.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) * 0.5;
}

function dedupeSequential(pts: Point2D[], eps = 1e-4): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    if (out.length === 0 || dist2(out[out.length - 1], p) > eps) {
      out.push(p);
    }
  }
  if (out.length >= 2 && dist2(out[0], out[out.length - 1]) <= eps) {
    out.pop();
  }
  return out;
}

/**
 * Tessellate a DXF bulge segment between p1 and p2 (bulge = tan(sweepAngle / 4)).
 */
function tessellateBulge(p1: Point2D, p2: Point2D, bulge: number, maxSegs = 12): Point2D[] {
  if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-4) return [p2];
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-5) return [p2];

  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(theta / 2);
  if (Math.abs(sinHalf) < 1e-6) return [p2];
  const radius = Math.abs(chord / (2 * sinHalf));
  const midX = (p1.x + p2.x) * 0.5;
  const midY = (p1.y + p2.y) * 0.5;
  const sagittaSign = bulge >= 0 ? 1 : -1;
  const h = Math.sqrt(Math.max(0, radius * radius - (chord * chord) / 4));
  const nx = -dy / chord;
  const ny = dx / chord;
  const dir = Math.abs(theta) > Math.PI ? -sagittaSign : sagittaSign;
  const cx = midX + nx * h * dir;
  const cy = midY + ny * h * dir;

  const startAng = Math.atan2(p1.y - cy, p1.x - cx);
  const steps = Math.max(2, Math.min(maxSegs, Math.ceil((Math.abs(theta) / Math.PI) * 10)));
  const pts: Point2D[] = [];
  for (let s = 1; s <= steps; s++) {
    const ang = startAng + (theta * s) / steps;
    pts.push({ x: cx + Math.cos(ang) * radius, y: cy + Math.sin(ang) * radius });
  }
  return pts;
}

/**
 * Tessellate a DXF ARC entity (angles in degrees, counter-clockwise).
 */
function tessellateArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number
): Point2D[] {
  if (!Number.isFinite(r) || r <= 1e-6) return [];
  let sweep = endDeg - startDeg;
  while (sweep <= 0) sweep += 360;
  const steps = Math.max(4, Math.min(48, Math.ceil(sweep / 10)));
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const rad = ((startDeg + (sweep * i) / steps) * Math.PI) / 180;
    pts.push({ x: cx + Math.cos(rad) * r, y: cy + Math.sin(rad) * r });
  }
  return pts;
}

/**
 * Tessellate a DXF ELLIPSE entity (major vector relative to center, minorRatio, start/end params in radians).
 */
function tessellateEllipse(
  cx: number,
  cy: number,
  mx: number,
  my: number,
  ratio: number,
  startParam: number,
  endParam: number
): Point2D[] {
  const a = Math.hypot(mx, my);
  if (!Number.isFinite(a) || a <= 1e-6) return [];
  const b = a * Math.max(0.01, Math.min(10, Math.abs(ratio || 1)));
  const rot = Math.atan2(my, mx);
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  let sweep = endParam - startParam;
  if (Math.abs(sweep) < 1e-5) sweep = Math.PI * 2;
  while (sweep <= 0) sweep += Math.PI * 2;
  const steps = Math.max(8, Math.min(48, Math.ceil((sweep / (Math.PI * 2)) * 36)));
  const pts: Point2D[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = startParam + (sweep * i) / steps;
    const lx = a * Math.cos(t);
    const ly = b * Math.sin(t);
    pts.push({
      x: cx + lx * cosR - ly * sinR,
      y: cy + lx * sinR + ly * cosR,
    });
  }
  return pts;
}

/**
 * Evaluate a DXF SPLINE smoothly from fit points or control points (clamped cubic B-spline approximation).
 */
function evaluateSpline(controlPts: Point2D[], fitPts: Point2D[]): Point2D[] {
  const src = fitPts.length >= 2 ? fitPts : controlPts;
  if (src.length <= 2) return src;
  if (fitPts.length >= 2) {
    return dedupeSequential(fitPts, 1e-4);
  }
  const n = src.length;
  const padded = [src[0], src[0], ...src, src[n - 1], src[n - 1]];
  const out: Point2D[] = [src[0]];
  const segSteps = 6;
  for (let i = 0; i <= padded.length - 4; i++) {
    const p0 = padded[i];
    const p1 = padded[i + 1];
    const p2 = padded[i + 2];
    const p3 = padded[i + 3];
    for (let s = 1; s <= segSteps; s++) {
      const t = s / segSteps;
      const t2 = t * t;
      const t3 = t2 * t;
      const b0 = ((1 - t) * (1 - t) * (1 - t)) / 6;
      const b1 = (3 * t3 - 6 * t2 + 4) / 6;
      const b2 = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
      const b3 = t3 / 6;
      out.push({
        x: b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x,
        y: b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y,
      });
    }
  }
  out.push(src[n - 1]);
  return dedupeSequential(out, 1e-4);
}

function transformPoint(p: Point2D, ins: RawInsert): Point2D {
  const sx = p.x * ins.sx;
  const sy = p.y * ins.sy;
  if (Math.abs(ins.rotDeg) < 1e-6) {
    return { x: sx + ins.x, y: sy + ins.y };
  }
  const rad = (ins.rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: sx * c - sy * s + ins.x,
    y: sx * s + sy * c + ins.y,
  };
}

interface StitchedLoop {
  pts: Point2D[];
  color?: number;
  layer: string;
}

/**
 * Graph-based contour stitcher: joins disconnected LINE, open POLYLINE, ARC, ELLIPSE, and SPLINE segments
 * (handling both forward & reversed segment orientations!) into complete closed loops.
 * Proximity-guarded: never jumps across empty space to weld separate pattern pieces together!
 */
function stitchLayerChains(chains: RawChain[], scaleRef: number): Point2D[][] {
  return stitchLayerChainsWithMeta(chains, scaleRef).map((l) => l.pts);
}

function stitchLayerChainsWithMeta(chains: RawChain[], scaleRef: number): StitchedLoop[] {
  if (chains.length === 0) return [];

  const closedLoops: StitchedLoop[] = [];
  const openChains: Array<{ pts: Point2D[]; color?: number; layer: string }> = [];

  const tightCloseTol = Math.max(0.25, scaleRef * 0.004);

  for (const ch of chains) {
    const clean = dedupeSequential(ch.pts, 1e-4);
    if (clean.length < 2) continue;
    const isSelfClosed =
      ch.closed || (clean.length >= 3 && dist2(clean[0], clean[clean.length - 1]) <= tightCloseTol);
    if (isSelfClosed && clean.length >= 3) {
      closedLoops.push({ pts: clean, color: ch.color, layer: ch.layer });
    } else {
      openChains.push({ pts: clean, color: ch.color, layer: ch.layer });
    }
  }

  if (openChains.length === 0) return closedLoops;

  // Progressive tolerance stitching: tight first, relaxing modestly for CAD rounding / notch gaps
  const tolerances = [
    Math.max(0.15, scaleRef * 0.0015),
    Math.max(0.8, scaleRef * 0.006),
    Math.max(2.5, scaleRef * 0.015),
    Math.max(6.0, scaleRef * 0.03),
  ];

  const pool = openChains.map((c) => ({ ...c, pts: [...c.pts] }));

  for (const tol of tolerances) {
    let mergedAny = true;
    let safety = 0;
    while (mergedAny && safety < 20000) {
      mergedAny = false;
      safety++;

      for (let i = 0; i < pool.length; i++) {
        const aObj = pool[i];
        const a = aObj?.pts;
        if (!a || a.length < 2) continue;

        // Check if `a` closed on itself
        if (a.length >= 3 && dist2(a[0], a[a.length - 1]) <= tol) {
          closedLoops.push({
            pts: dedupeSequential(a, 1e-4),
            color: aObj.color,
            layer: aObj.layer,
          });
          pool.splice(i, 1);
          i--;
          mergedAny = true;
          continue;
        }

        const aStart = a[0];
        const aEnd = a[a.length - 1];
        let bestJ = -1;
        let bestMode: 0 | 1 | 2 | 3 = 0;
        let bestD = tol;

        for (let j = i + 1; j < pool.length; j++) {
          const bObj = pool[j];
          const b = bObj?.pts;
          if (!b || b.length < 2) continue;
          const bStart = b[0];
          const bEnd = b[b.length - 1];

          const d0 = dist2(aEnd, bStart);
          if (d0 < bestD) { bestD = d0; bestJ = j; bestMode = 0; }
          const d1 = dist2(aEnd, bEnd);
          if (d1 < bestD) { bestD = d1; bestJ = j; bestMode = 1; }
          const d2 = dist2(aStart, bEnd);
          if (d2 < bestD) { bestD = d2; bestJ = j; bestMode = 2; }
          const d3 = dist2(aStart, bStart);
          if (d3 < bestD) { bestD = d3; bestJ = j; bestMode = 3; }
        }

        if (bestJ >= 0) {
          const b = pool[bestJ].pts;
          let joined: Point2D[];
          if (bestMode === 0) joined = [...a, ...b.slice(1)];
          else if (bestMode === 1) joined = [...a, ...b.slice(0, -1).reverse()];
          else if (bestMode === 2) joined = [...b, ...a.slice(1)];
          else joined = [...b.slice(1).reverse(), ...a];
          pool[i] = {
            pts: dedupeSequential(joined, 1e-4),
            color: aObj.color ?? pool[bestJ].color,
            layer: aObj.layer,
          };
          pool.splice(bestJ, 1);
          mergedAny = true;
          break;
        }
      }
    }
  }

  // Proximity-guarded clustering for remaining open chains (handles notch slots without welding distinct pieces!)
  const leftovers = pool.filter((c) => c.pts.length >= 2);
  const maxBridgeDist = Math.max(12, scaleRef * 0.045);

  while (leftovers.length > 0) {
    leftovers.sort((a, b) => polyPerimeter(b.pts, false) - polyPerimeter(a.pts, false));
    const seed = leftovers.shift()!;
    const built = [...seed.pts];
    let extended = true;
    while (extended && leftovers.length > 0) {
      extended = false;
      const head = built[0];
      const tail = built[built.length - 1];
      let bestIdx = -1;
      let bestDist = maxBridgeDist;
      let mode: 0 | 1 | 2 | 3 = 0;
      for (let k = 0; k < leftovers.length; k++) {
        const c = leftovers[k].pts;
        const cs = c[0];
        const ce = c[c.length - 1];
        const d0 = dist2(tail, cs);
        const d1 = dist2(tail, ce);
        const d2 = dist2(head, ce);
        const d3 = dist2(head, cs);
        if (d0 < bestDist) { bestDist = d0; bestIdx = k; mode = 0; }
        if (d1 < bestDist) { bestDist = d1; bestIdx = k; mode = 1; }
        if (d2 < bestDist) { bestDist = d2; bestIdx = k; mode = 2; }
        if (d3 < bestDist) { bestDist = d3; bestIdx = k; mode = 3; }
      }
      if (bestIdx >= 0) {
        const next = leftovers.splice(bestIdx, 1)[0].pts;
        if (mode === 0) built.push(...next);
        else if (mode === 1) built.push(...next.reverse());
        else if (mode === 2) built.unshift(...next);
        else built.unshift(...next.reverse());
        extended = true;
      }
    }
    const cleanBuilt = dedupeSequential(built, 1e-4);
    if (cleanBuilt.length >= 3) {
      closedLoops.push({ pts: cleanBuilt, color: seed.color, layer: seed.layer });
    }
  }

  return closedLoops;
}

function pointInPoly(p: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polyCentroid(pts: Point2D[]): Point2D {
  if (pts.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

function isExplicitCutLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return (
    u === "1" ||
    u.includes("CUT") ||
    u.includes("BOUND") ||
    u.includes("OUTLINE") ||
    u.includes("PERIM") ||
    u.includes("EXT") ||
    u === "PIECE"
  );
}

function isSewLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return u === "14" || u.includes("SEW") || u.includes("SEAM") || u.includes("STITCH");
}

function isGrainLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return u === "7" || u.includes("GRAIN");
}

function isNotchLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return u === "4" || u.includes("NOTCH");
}

function isInternalLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return (
    u === "8" ||
    u === "11" ||
    u === "13" ||
    u === "15" ||
    u === "2" ||
    u.includes("INT") ||
    u.includes("DART") ||
    u.includes("DRILL") ||
    u.includes("FOLD") ||
    u.includes("POCKET") ||
    u.includes("ANNOT") ||
    u.includes("TEXT") ||
    u.includes("DIM")
  );
}

const SIZE_TOKEN_RE =
  /^(?:10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|1X|2X|3X|4X|5X|6X|7X|8X|9X|10X|NB|\d{1,2}[CYMT]|\d{1,2}\/\d{2}|(?:[2-9]|[1-4]\d))$/i;

const BOILERPLATE_TEXT_RE =
  /^(?:Style\s*Name|Sample\s*Size|Author|Grading\s*Rule|Quantity|Qty|Annotation|Material|Fabric|Date|Cut\s*[x×]?\d*|Self|Lining|Interfacing|Fuse|Piece\s*Code)\b/i;

function normalizeSizeToken(raw: string): string {
  return raw.replace(/^Size\s*[:=]?\s*/i, "").trim().toUpperCase();
}

/**
 * Extract a size token from a DXF layer name if the file uses Layer-per-Size convention
 * (e.g., `S`, `M`, `L`, `XL`, `4T`, `6T`, `SIZE_M`, `SIZE-2XL`, `M_CUT`).
 */
function extractSizeFromLayerName(layer: string): string | null {
  const clean = layer.trim().toUpperCase();
  if (!clean || /^\d+$/.test(clean)) return null; // Numeric layers 0, 1, 2, 4, 7, 8, 14 are AAMA semantic layers!
  if (
    /^(?:10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT])$/.test(clean)
  ) {
    return clean;
  }
  const m = clean.match(
    /^(?:SIZE[\s_-]*)?(10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT])(?:[\s_-]*(?:CUT|BOUND|OUTLINE|PERIM|1))?$/
  );
  if (m) return m[1];
  return null;
}

function extractSizeAndPieceName(
  blockName: string,
  texts: RawText[],
  forcedSize?: string
): { pieceName: string; size: string; explicitSize: boolean } {
  let pieceNameText = "";
  let sizeText = "";
  for (const t of texts) {
    const clean = t.text
      .replace(/\\P/g, " ")
      .replace(/\{[^}]*;/g, "")
      .replace(/[{}]/g, "")
      .trim();
    if (!clean) continue;
    if (/^Piece\s*Name\s*[:=]/i.test(clean)) {
      pieceNameText = clean.replace(/^Piece\s*Name\s*[:=]\s*/i, "").trim();
    } else if (/^Size\s*[:=]/i.test(clean)) {
      sizeText = clean.replace(/^Size\s*[:=]\s*/i, "").trim();
    } else if (
      !pieceNameText &&
      clean.length >= 2 &&
      clean.length <= 42 &&
      !BOILERPLATE_TEXT_RE.test(clean) &&
      !SIZE_TOKEN_RE.test(clean)
    ) {
      pieceNameText = clean;
    }
  }

  let size = forcedSize
    ? normalizeSizeToken(forcedSize)
    : sizeText
      ? normalizeSizeToken(sizeText)
      : "";
  const explicitSize = Boolean(size);

  if (!size) {
    const suf = blockName.match(
      /(?:_|-|\s)(10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT]|\d{1,2}\/\d{2}|\d{1,2})$/i
    );
    if (suf) {
      size = suf[1].toUpperCase();
    } else if (
      /^(?:10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT])$/i.test(blockName.trim())
    ) {
      size = blockName.trim().toUpperCase();
    } else {
      const tokens = blockName.split(/[-_\s]+/);
      for (let k = tokens.length - 1; k >= 1; k--) {
        const tok = tokens[k].toUpperCase();
        if (
          /^(?:10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT])$/.test(tok) &&
          tok !== "SL"
        ) {
          size = tok;
          break;
        }
      }
    }
  }

  const cleanedPieceName = (
    pieceNameText ||
    blockName.replace(
      /(?:_|-|\s)(10X[SL]|[2-9]?X[SL]|XX[SL]|[SML]|NB|\d{1,2}[CYMT]|\d{1,2}\/\d{2}|\d{1,2})$/i,
      ""
    )
  ).trim();

  return {
    pieceName: cleanedPieceName || blockName || "Piece",
    size: size || "M",
    explicitSize,
  };
}

function scoreContourLoop(pts: Point2D[]): number {
  if (pts.length < 3) return 0;
  const bb = computeBoundingBoxFromPoints(pts);
  const area = polyAbsArea(pts);
  const bboxArea = bb.width * bb.height;
  return area + bboxArea * 0.15;
}

/**
 * Resilient DXF ASCII pair tokenizer:
 * - Strips UTF-8 BOM
 * - Rejects AutoCAD Binary DXF clearly
 * - Skips stray blank lines before group codes without ever losing even/odd code/value parity!
 */
function tokenizeDxfPairs(dxfText: string): Array<{ code: number; val: string }> {
  const cleanText = dxfText.replace(/^\uFEFF/, "");
  if (cleanText.startsWith("AutoCAD Binary DXF")) {
    throw new Error(
      "File này là Binary DXF (nhị phân). Vui lòng lưu lại ở định dạng ASCII DXF (AAMA / ASTM / AutoCAD R12 ASCII) rồi tải lên lại."
    );
  }

  const rawLines = cleanText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const pairs: Array<{ code: number; val: string }> = [];

  let i = 0;
  while (i + 1 < rawLines.length) {
    const codeStr = rawLines[i].trim();
    if (codeStr === "") {
      i++;
      continue;
    }
    if (!/^-?\d+$/.test(codeStr)) {
      i++;
      continue;
    }
    const code = parseInt(codeStr, 10);
    const val = rawLines[i + 1].trim();
    pairs.push({ code, val });
    i += 2;
  }

  return pairs;
}

/**
 * Check whether a closed loop is a plain axis-aligned 4-corner bounding rectangle
 * (e.g., a plotter paper frame / marker border drawn around all pattern pieces).
 */
function isAxisAlignedRectFrame(pts: Point2D[]): boolean {
  if (pts.length < 4 || pts.length > 6) return false;
  const bb = computeBoundingBoxFromPoints(pts);
  if (bb.width <= 1e-3 || bb.height <= 1e-3) return false;
  const rectArea = bb.width * bb.height;
  const polyArea = polyAbsArea(pts);
  if (Math.abs(polyArea - rectArea) / rectArea > 0.02) return false;
  const epsX = bb.width * 0.015;
  const epsY = bb.height * 0.015;
  return pts.every(
    (p) =>
      (Math.abs(p.x - bb.minX) <= epsX || Math.abs(p.x - bb.maxX) <= epsX) &&
      (Math.abs(p.y - bb.minY) <= epsY || Math.abs(p.y - bb.maxY) <= epsY)
  );
}

/**
 * Separate stitched candidate loops into:
 * - `outerLoops`: distinct top-level outer pattern piece boundaries (non-nested)
 * - `nestedLoops`: loops whose centroid lies inside a larger outer loop
 * Automatically unwraps enclosing plotter/marker paper border frames that contain >= 2 separate pieces!
 */
function partitionOuterAndNestedLoops(
  loops: StitchedLoop[]
): { outerLoops: StitchedLoop[]; nestedLoops: StitchedLoop[] } {
  const sorted = [...loops]
    .filter((l) => l.pts.length >= 3 && scoreContourLoop(l.pts) > 0.5)
    .sort((a, b) => scoreContourLoop(b.pts) - scoreContourLoop(a.pts));

  const runPartition = (items: StitchedLoop[]) => {
    const outers: StitchedLoop[] = [];
    const nesteds: StitchedLoop[] = [];
    for (const lp of items) {
      const c = polyCentroid(lp.pts);
      const lpArea = polyAbsArea(lp.pts);
      const parent = outers.find(
        (ol) => polyAbsArea(ol.pts) > lpArea * 1.01 && pointInPoly(c, ol.pts)
      );
      if (parent) nesteds.push(lp);
      else outers.push(lp);
    }
    return { outerLoops: outers, nestedLoops: nesteds };
  };

  let res = runPartition(sorted);

  // If an outer loop is a plain axis-aligned rectangle enclosing >= 2 distinct non-nested pieces, strip that frame!
  const framesToStrip = new Set<StitchedLoop>();
  for (const ol of res.outerLoops) {
    if (!isAxisAlignedRectFrame(ol.pts)) continue;
    const olArea = polyAbsArea(ol.pts);
    const children = res.nestedLoops.filter(
      (nl) => pointInPoly(polyCentroid(nl.pts), ol.pts) && polyAbsArea(nl.pts) > olArea * 0.008
    );
    if (children.length >= 2) {
      const subRes = runPartition(children);
      if (subRes.outerLoops.length >= 2) {
        framesToStrip.add(ol);
      }
    }
  }

  if (framesToStrip.size > 0) {
    res = runPartition(sorted.filter((l) => !framesToStrip.has(l)));
  }

  return res;
}

/**
 * Extract CandidatePieceBlocks from a flat list of chains/texts/points (e.g. ENTITIES or *Model_Space).
 * Supports:
 * 1. Layer-per-Size flat DXFs (e.g. layers `S`, `M`, `L`, `XL` or `4T`, `6T`, `8T`)
 * 2. Color-per-Size (ACI code 62) flat graded DXFs (nested concentric sizes colored differently!)
 * 3. Standard flat multi-piece Plotter / AutoCAD DXFs (pieces placed side-by-side)
 */
function extractCandidateBlocksFromFlatGeometry(
  flatChains: RawChain[],
  flatTexts: RawText[],
  flatPoints: Array<{ layer: string; x: number; y: number }>,
  baseLabel: string
): CandidatePieceBlock[] {
  if (flatChains.length === 0) return [];

  const allPts = flatChains.flatMap((c) => c.pts);
  if (allPts.length < 3) return [];
  const allBb = computeBoundingBoxFromPoints(allPts);
  const scaleRef = Math.max(allBb.width, allBb.height, 10);

  // Group chains by layer
  const byLayer = new Map<string, RawChain[]>();
  for (const ch of flatChains) {
    const list = byLayer.get(ch.layer) ?? [];
    list.push(ch);
    byLayer.set(ch.layer, list);
  }

  // Case 1: Check for Layer-per-Size DXF (at least 2 layers named like garment sizes!)
  const sizeLayerMap = new Map<string, RawChain[]>();
  const sharedAuxChains: RawChain[] = [];
  for (const [layer, list] of byLayer.entries()) {
    const sz = extractSizeFromLayerName(layer);
    if (sz) {
      const existing = sizeLayerMap.get(sz) ?? [];
      existing.push(...list);
      sizeLayerMap.set(sz, existing);
    } else if (isGrainLayerName(layer) || isNotchLayerName(layer) || isInternalLayerName(layer)) {
      sharedAuxChains.push(...list);
    }
  }

  if (sizeLayerMap.size >= 2) {
    const out: CandidatePieceBlock[] = [];
    for (const [sz, szChains] of sizeLayerMap.entries()) {
      const loops = stitchLayerChainsWithMeta(szChains, scaleRef);
      const { outerLoops, nestedLoops } = partitionOuterAndNestedLoops(loops);
      // Sort pieces spatially (left-to-right, top-to-bottom) so piece indices align across sizes!
      outerLoops.sort((a, b) => {
        const ca = polyCentroid(a.pts);
        const cb = polyCentroid(b.pts);
        const rowDiff = Math.round(ca.y / (scaleRef * 0.25)) - Math.round(cb.y / (scaleRef * 0.25));
        return rowDiff !== 0 ? rowDiff : ca.x - cb.x;
      });
      outerLoops.forEach((outer, idx) => {
        const bb = computeBoundingBoxFromPoints(outer.pts);
        const pad = Math.max(bb.width, bb.height) * 0.08 + 5;
        const pChains: RawChain[] = [{ layer: "1", pts: outer.pts, closed: true, color: outer.color }];
        for (const nl of nestedLoops) {
          if (pointInPoly(polyCentroid(nl.pts), outer.pts)) {
            const ratio = polyAbsArea(nl.pts) / Math.max(1e-6, polyAbsArea(outer.pts));
            pChains.push({ layer: ratio > 0.55 ? "14" : "8", pts: nl.pts, closed: true });
          }
        }
        for (const oc of sharedAuxChains) {
          if (oc.pts.length >= 2) {
            const mid = oc.pts[Math.floor(oc.pts.length / 2)];
            if (mid.x >= bb.minX - pad && mid.x <= bb.maxX + pad && mid.y >= bb.minY - pad && mid.y <= bb.maxY + pad) {
              pChains.push(oc);
            }
          }
        }
        const pTexts = flatTexts.filter(
          (t) => t.x >= bb.minX - pad && t.x <= bb.maxX + pad && t.y >= bb.minY - pad && t.y <= bb.maxY + pad
        );
        const pPoints = flatPoints.filter(
          (pt) => pt.x >= bb.minX - pad && pt.x <= bb.maxX + pad && pt.y >= bb.minY - pad && pt.y <= bb.maxY + pad
        );
        out.push({
          name: `${baseLabel}_P${idx + 1}_${sz}`,
          chains: pChains,
          texts: pTexts,
          points: pPoints,
          forcedSize: sz,
        });
      });
    }
    if (out.length > 0) return out;
  }

  // Case 2: Standard flat multi-piece DXF (stitched per primary layer so custom layer names never get lost!)
  const explicitCutLayers: string[] = [];
  const sewChainsAll: RawChain[] = [];
  const otherChainsAll: RawChain[] = [];
  const genericPrimaryLayers: string[] = [];

  for (const [layer, list] of byLayer.entries()) {
    if (isExplicitCutLayerName(layer)) explicitCutLayers.push(layer);
    else if (isSewLayerName(layer)) sewChainsAll.push(...list);
    else if (isGrainLayerName(layer) || isNotchLayerName(layer) || isInternalLayerName(layer)) {
      otherChainsAll.push(...list);
    } else {
      genericPrimaryLayers.push(layer);
    }
  }

  const primaryLayerNames =
    explicitCutLayers.length > 0 || genericPrimaryLayers.length > 0
      ? [...explicitCutLayers, ...genericPrimaryLayers]
      : Array.from(byLayer.keys());

  const stitchedLoops: StitchedLoop[] = [];
  for (const ln of primaryLayerNames) {
    const list = byLayer.get(ln) ?? [];
    if (list.length === 0) continue;
    // If multiple non-default ACI colors exist on the same layer, stitch per color so nested graded sizes don't merge!
    const distinctColors = new Set(list.map((c) => c.color ?? 7));
    if (distinctColors.size >= 2 && distinctColors.size <= 16) {
      for (const col of distinctColors) {
        const sub = list.filter((c) => (c.color ?? 7) === col);
        stitchedLoops.push(...stitchLayerChainsWithMeta(sub, scaleRef));
      }
    } else {
      stitchedLoops.push(...stitchLayerChainsWithMeta(list, scaleRef));
    }
  }

  const { outerLoops, nestedLoops } = partitionOuterAndNestedLoops(stitchedLoops);
  const sewStitched = sewChainsAll.length > 0 ? stitchLayerChains(sewChainsAll, scaleRef) : [];

  // Check if nestedLoops represent Color-per-Size graded nests (distinct ACI colors concentric inside outerLoops!)
  const colorToSizeMap = new Map<number, string>();
  const ACI_TO_STD_SIZE: Record<number, string> = {
    3: "S",
    5: "M",
    30: "L",
    1: "XL",
    6: "2XL",
    4: "XS",
    2: "3XL",
  };

  // Detect concentric color-graded nests: outer loop + >=1 nested loop with DIFFERENT ACI color & area ratio 0.45..0.98
  const colorGradedColors = new Set<number>();
  for (const outer of outerLoops) {
    const oCol = outer.color ?? 7;
    const oArea = polyAbsArea(outer.pts);
    const sameNestCols = new Set<number>([oCol]);
    for (const nl of nestedLoops) {
      const nCol = nl.color ?? 7;
      if (nCol === oCol) continue;
      if (pointInPoly(polyCentroid(nl.pts), outer.pts)) {
        const ratio = polyAbsArea(nl.pts) / Math.max(1e-6, oArea);
        if (ratio >= 0.45 && ratio <= 0.985) {
          sameNestCols.add(nCol);
        }
      }
    }
    if (sameNestCols.size >= 2) {
      for (const c of sameNestCols) colorGradedColors.add(c);
    }
  }

  const hasColorGradedNests = colorGradedColors.size >= 2 && sewStitched.length === 0;
  if (hasColorGradedNests) {
    // Order colors from smallest average area -> largest average area and assign S, M, L, XL...
    const colorAvgArea = Array.from(colorGradedColors).map((col) => {
      const matching = stitchedLoops.filter((l) => (l.color ?? 7) === col);
      const avg =
        matching.reduce((s, l) => s + polyAbsArea(l.pts), 0) / Math.max(1, matching.length);
      return { col, avg };
    });
    colorAvgArea.sort((a, b) => a.avg - b.avg);
    const defaultSizeLabels = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL"];
    const startIdx = colorAvgArea.length <= 4 ? 1 : 0;
    colorAvgArea.forEach((item, idx) => {
      const mapped = ACI_TO_STD_SIZE[item.col] ?? defaultSizeLabels[startIdx + idx] ?? `SZ${idx + 1}`;
      colorToSizeMap.set(item.col, mapped);
    });
  }

  const out: CandidatePieceBlock[] = [];

  outerLoops.forEach((outer, idx) => {
    const bb = computeBoundingBoxFromPoints(outer.pts);
    const pad = Math.max(bb.width, bb.height) * 0.08 + 5;
    const pTexts = flatTexts.filter(
      (t) => t.x >= bb.minX - pad && t.x <= bb.maxX + pad && t.y >= bb.minY - pad && t.y <= bb.maxY + pad
    );
    const pPoints = flatPoints.filter(
      (pt) => pt.x >= bb.minX - pad && pt.x <= bb.maxX + pad && pt.y >= bb.minY - pad && pt.y <= bb.maxY + pad
    );
    const localAux = otherChainsAll.filter((oc) => {
      if (oc.pts.length < 2) return false;
      const mid = oc.pts[Math.floor(oc.pts.length / 2)];
      return mid.x >= bb.minX - pad && mid.x <= bb.maxX + pad && mid.y >= bb.minY - pad && mid.y <= bb.maxY + pad;
    });

    if (hasColorGradedNests && colorToSizeMap.has(outer.color ?? 7)) {
      const nestMembers: StitchedLoop[] = [
        outer,
        ...nestedLoops.filter(
          (nl) =>
            pointInPoly(polyCentroid(nl.pts), outer.pts) &&
            colorToSizeMap.has(nl.color ?? 7) &&
            polyAbsArea(nl.pts) / Math.max(1e-6, polyAbsArea(outer.pts)) >= 0.42
        ),
      ];
      // Emit one piece per graded color in this nest!
      const seenSizesInNest = new Set<string>();
      for (const mem of nestMembers) {
        const sz = colorToSizeMap.get(mem.color ?? 7) ?? "M";
        if (seenSizesInNest.has(sz)) continue;
        seenSizesInNest.add(sz);
        out.push({
          name: `${baseLabel}_P${idx + 1}_${sz}`,
          chains: [{ layer: "1", pts: mem.pts, closed: true, color: mem.color }, ...localAux],
          texts: pTexts,
          points: pPoints,
          forcedSize: sz,
        });
      }
      return;
    }

    const pChains: RawChain[] = [{ layer: "1", pts: outer.pts, closed: true, color: outer.color }];
    for (const sl of sewStitched) {
      if (pointInPoly(polyCentroid(sl), outer.pts)) {
        pChains.push({ layer: "14", pts: sl, closed: true });
      }
    }
    for (const nl of nestedLoops) {
      if (pointInPoly(polyCentroid(nl.pts), outer.pts)) {
        const ratio = polyAbsArea(nl.pts) / Math.max(1e-6, polyAbsArea(outer.pts));
        pChains.push({
          layer: ratio > 0.55 ? "14" : "8",
          pts: nl.pts,
          closed: true,
        });
      }
    }
    pChains.push(...localAux);

    out.push({
      name: `${baseLabel}_P${idx + 1}`,
      chains: pChains,
      texts: pTexts,
      points: pPoints,
    });
  });

  return out;
}

/**
 * Parse ANY DXF text (AAMA, ASTM D6673, Gerber AccuMark, Optitex, Lectra, Richpeace, AutoCAD, Plotter DXF)
 */
export function parseUniversalDxf(
  dxfText: string,
  filename: string
): UniversalDxfParseResult {
  const pairs = tokenizeDxfPairs(dxfText);

  // Detect $INSUNITS (1 = in, 4 = mm, 5 = cm) and $MEASUREMENT (0 = imperial, 1 = metric) from HEADER
  let headerUnit: "mm" | "cm" | "in" | null = null;
  let headerMeasurement: number | null = null;
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].code === 9) {
      const key = pairs[i].val.toUpperCase();
      if (key === "$INSUNITS") {
        const u = parseInt(pairs[i + 1].val, 10);
        if (u === 1) headerUnit = "in";
        else if (u === 4) headerUnit = "mm";
        else if (u === 5) headerUnit = "cm";
      } else if (key === "$MEASUREMENT") {
        const m = parseInt(pairs[i + 1].val, 10);
        if (!Number.isNaN(m)) headerMeasurement = m;
      }
    }
  }

  const blockMap = new Map<string, RawBlock>();
  const blockMapUpper = new Map<string, RawBlock>();
  const blockOrder: RawBlock[] = [];
  const rootBlock: RawBlock = {
    name: "__ROOT__",
    baseX: 0,
    baseY: 0,
    chains: [],
    texts: [],
    inserts: [],
    points: [],
  };

  let inSection = "";
  let currentBlock: RawBlock | null = null;
  let currentEntity = "";
  let inPolyline = false;
  let polylineClosed = false;
  let polyLayer = "1";
  let polyColor: number | undefined = undefined;
  let polyVerts: Array<{ x: number; y: number; bulge: number }> = [];

  // LWPOLYLINE state
  let lwLayer = "1";
  let lwColor: number | undefined = undefined;
  let lwClosed = false;
  let lwVerts: Array<{ x: number; y: number; bulge: number }> = [];
  let lwPendingX: number | null = null;

  // Generic single-entity fields
  let curLayer = "1";
  let curColor: number | undefined = undefined;
  let x1: number | null = null;
  let y1: number | null = null;
  let x2: number | null = null;
  let y2: number | null = null;
  let radius: number | null = null;
  let angStart: number | null = null;
  let angEnd: number | null = null;
  let elParamStart: number | null = null;
  let elParamEnd: number | null = null;
  let curBulge = 0;
  let curText = "";
  let curInsertName = "";
  let curSx = 1;
  let curSy = 1;
  let curRot = 0;

  // SPLINE buffers
  let splineCtrl: Point2D[] = [];
  let splineFit: Point2D[] = [];
  let spCtrlX: number | null = null;
  let spFitX: number | null = null;

  const getOwner = (): RawBlock => currentBlock ?? rootBlock;
  const lookupBlock = (name: string): RawBlock | undefined =>
    blockMap.get(name) ?? blockMapUpper.get(name.toUpperCase());

  const flushVertexBulges = (
    verts: Array<{ x: number; y: number; bulge: number }>,
    closed: boolean
  ): Point2D[] => {
    if (verts.length < 2) return verts.map((v) => ({ x: v.x, y: v.y }));
    const pts: Point2D[] = [{ x: verts[0].x, y: verts[0].y }];
    for (let k = 0; k < verts.length - 1; k++) {
      const a = verts[k];
      const b = verts[k + 1];
      if (Math.abs(a.bulge) > 1e-4) {
        pts.push(...tessellateBulge(a, b, a.bulge));
      } else {
        pts.push({ x: b.x, y: b.y });
      }
    }
    if (closed && verts.length >= 3) {
      const last = verts[verts.length - 1];
      const first = verts[0];
      if (Math.abs(last.bulge) > 1e-4) {
        pts.push(...tessellateBulge(last, first, last.bulge));
      }
    }
    return dedupeSequential(pts, 1e-4);
  };

  const flushCurrentEntity = () => {
    const owner = getOwner();

    if (currentEntity === "VERTEX" && inPolyline && x1 !== null && y1 !== null) {
      polyVerts.push({ x: x1, y: y1, bulge: curBulge });
    } else if (currentEntity === "LWPOLYLINE") {
      if (lwVerts.length >= 2) {
        const pts = flushVertexBulges(lwVerts, lwClosed);
        if (pts.length >= 2) {
          owner.chains.push({ layer: lwLayer, pts, closed: lwClosed, color: lwColor });
        }
      }
      lwVerts = [];
      lwClosed = false;
      lwPendingX = null;
      lwColor = undefined;
    } else if (
      currentEntity === "LINE" &&
      x1 !== null &&
      y1 !== null &&
      x2 !== null &&
      y2 !== null
    ) {
      owner.chains.push({
        layer: curLayer,
        pts: [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
        closed: false,
        color: curColor,
      });
    } else if (
      currentEntity === "ARC" &&
      x1 !== null &&
      y1 !== null &&
      radius !== null &&
      angStart !== null &&
      angEnd !== null
    ) {
      const pts = tessellateArc(x1, y1, radius, angStart, angEnd);
      if (pts.length >= 2) {
        owner.chains.push({ layer: curLayer, pts, closed: false, color: curColor });
      }
    } else if (
      currentEntity === "CIRCLE" &&
      x1 !== null &&
      y1 !== null &&
      radius !== null &&
      radius > 0
    ) {
      const pts = tessellateArc(x1, y1, radius, 0, 360);
      if (pts.length >= 3) {
        owner.chains.push({ layer: curLayer, pts, closed: true, color: curColor });
      }
    } else if (
      currentEntity === "ELLIPSE" &&
      x1 !== null &&
      y1 !== null &&
      x2 !== null &&
      y2 !== null
    ) {
      const sParam = elParamStart ?? 0;
      const eParam = elParamEnd ?? Math.PI * 2;
      const pts = tessellateEllipse(x1, y1, x2, y2, radius ?? 1, sParam, eParam);
      if (pts.length >= 2) {
        const isClosedEllipse = Math.abs(eParam - sParam) >= Math.PI * 1.99;
        owner.chains.push({ layer: curLayer, pts, closed: isClosedEllipse, color: curColor });
      }
    } else if (currentEntity === "SPLINE") {
      const pts = evaluateSpline(splineCtrl, splineFit);
      if (pts.length >= 2) {
        owner.chains.push({ layer: curLayer, pts, closed: false, color: curColor });
      }
      splineCtrl = [];
      splineFit = [];
      spCtrlX = null;
      spFitX = null;
    } else if (currentEntity === "POINT" && x1 !== null && y1 !== null) {
      owner.points.push({ layer: curLayer, x: x1, y: y1 });
    } else if (
      (currentEntity === "TEXT" || currentEntity === "MTEXT") &&
      curText.trim()
    ) {
      owner.texts.push({
        layer: curLayer,
        text: curText.trim(),
        x: x1 ?? 0,
        y: y1 ?? 0,
      });
    } else if (currentEntity === "INSERT" && curInsertName) {
      owner.inserts.push({
        blockName: curInsertName,
        x: x1 ?? 0,
        y: y1 ?? 0,
        sx: curSx || 1,
        sy: curSy || 1,
        rotDeg: curRot || 0,
      });
    }

    x1 = null;
    y1 = null;
    x2 = null;
    y2 = null;
    radius = null;
    angStart = null;
    angEnd = null;
    elParamStart = null;
    elParamEnd = null;
    curBulge = 0;
    curText = "";
    curInsertName = "";
    curSx = 1;
    curSy = 1;
    curRot = 0;
    curColor = undefined;
  };

  for (let i = 0; i < pairs.length; i++) {
    const { code, val } = pairs[i];

    if (code === 0) {
      flushCurrentEntity();
      const kw = val.toUpperCase();

      if (kw === "SECTION") {
        const next = pairs[i + 1];
        if (next && next.code === 2) inSection = next.val.toUpperCase();
        currentEntity = "";
        continue;
      }
      if (kw === "ENDSEC") {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            getOwner().chains.push({
              layer: polyLayer,
              pts,
              closed: polylineClosed,
              color: polyColor,
            });
          }
        }
        inPolyline = false;
        polyVerts = [];
        polyColor = undefined;
        inSection = "";
        currentBlock = null;
        currentEntity = "";
        continue;
      }
      if (kw === "BLOCK" && inSection === "BLOCKS") {
        currentBlock = {
          name: "",
          baseX: 0,
          baseY: 0,
          chains: [],
          texts: [],
          inserts: [],
          points: [],
        };
        currentEntity = "BLOCK";
        continue;
      }
      if (kw === "ENDBLK" && currentBlock) {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            currentBlock.chains.push({
              layer: polyLayer,
              pts,
              closed: polylineClosed,
              color: polyColor,
            });
          }
          inPolyline = false;
          polyVerts = [];
          polyColor = undefined;
        }
        if (currentBlock.name) {
          blockMap.set(currentBlock.name, currentBlock);
          blockMapUpper.set(currentBlock.name.toUpperCase(), currentBlock);
          blockOrder.push(currentBlock);
        }
        currentBlock = null;
        currentEntity = "";
        continue;
      }
      if (kw === "POLYLINE") {
        inPolyline = true;
        polylineClosed = false;
        polyLayer = "1";
        polyColor = undefined;
        polyVerts = [];
        currentEntity = "POLYLINE";
        continue;
      }
      if (kw === "SEQEND") {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            getOwner().chains.push({
              layer: polyLayer,
              pts,
              closed: polylineClosed,
              color: polyColor,
            });
          }
        }
        inPolyline = false;
        polylineClosed = false;
        polyVerts = [];
        polyColor = undefined;
        currentEntity = "";
        continue;
      }
      if (kw === "LWPOLYLINE") {
        lwLayer = "1";
        lwColor = undefined;
        lwClosed = false;
        lwVerts = [];
        lwPendingX = null;
        currentEntity = "LWPOLYLINE";
        continue;
      }
      if (kw === "SPLINE") {
        curLayer = "1";
        curColor = undefined;
        splineCtrl = [];
        splineFit = [];
        spCtrlX = null;
        spFitX = null;
        currentEntity = "SPLINE";
        continue;
      }

      currentEntity = kw;
      if (kw !== "VERTEX") {
        curLayer = "1";
        curColor = undefined;
      }
      continue;
    }

    if (currentEntity === "BLOCK" && currentBlock) {
      if (code === 2) currentBlock.name = val;
      else if (code === 10) currentBlock.baseX = parseFloat(val) || 0;
      else if (code === 20) currentBlock.baseY = parseFloat(val) || 0;
      continue;
    }

    if (code === 8) {
      curLayer = val.toUpperCase();
      if (currentEntity === "POLYLINE") polyLayer = curLayer;
      if (currentEntity === "LWPOLYLINE") lwLayer = curLayer;
      continue;
    }

    if (code === 62) {
      const col = parseInt(val, 10);
      if (!Number.isNaN(col)) {
        curColor = col;
        if (currentEntity === "POLYLINE") polyColor = col;
        if (currentEntity === "LWPOLYLINE") lwColor = col;
      }
      continue;
    }

    if (currentEntity === "POLYLINE" && code === 70) {
      const flags = parseInt(val, 10);
      if (!Number.isNaN(flags) && (flags & 1) === 1) polylineClosed = true;
      continue;
    }

    if (currentEntity === "VERTEX" && inPolyline) {
      if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      else if (code === 42) curBulge = parseFloat(val) || 0;
      else if (code === 8 && (polyLayer === "1" || polyLayer === "0")) {
        polyLayer = val.toUpperCase();
      }
      continue;
    }

    if (currentEntity === "LWPOLYLINE") {
      if (code === 70) {
        const flags = parseInt(val, 10);
        if (!Number.isNaN(flags) && (flags & 1) === 1) lwClosed = true;
      } else if (code === 10) {
        lwPendingX = parseFloat(val);
      } else if (code === 20 && lwPendingX !== null) {
        const y = parseFloat(val);
        if (!Number.isNaN(lwPendingX) && !Number.isNaN(y)) {
          lwVerts.push({ x: lwPendingX, y, bulge: 0 });
        }
        lwPendingX = null;
      } else if (code === 42 && lwVerts.length > 0) {
        lwVerts[lwVerts.length - 1].bulge = parseFloat(val) || 0;
      }
      continue;
    }

    if (currentEntity === "LINE") {
      if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      else if (code === 11) x2 = parseFloat(val);
      else if (code === 21) y2 = parseFloat(val);
      continue;
    }

    if (currentEntity === "ARC" || currentEntity === "CIRCLE") {
      if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      else if (code === 40) radius = parseFloat(val);
      else if (code === 50) angStart = parseFloat(val);
      else if (code === 51) angEnd = parseFloat(val);
      continue;
    }

    if (currentEntity === "ELLIPSE") {
      if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      else if (code === 11) x2 = parseFloat(val);
      else if (code === 21) y2 = parseFloat(val);
      else if (code === 40) radius = parseFloat(val);
      else if (code === 41) elParamStart = parseFloat(val);
      else if (code === 42) elParamEnd = parseFloat(val);
      continue;
    }

    if (currentEntity === "POINT") {
      if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      continue;
    }

    if (currentEntity === "SPLINE") {
      if (code === 10) spCtrlX = parseFloat(val);
      else if (code === 20 && spCtrlX !== null) {
        const y = parseFloat(val);
        if (!Number.isNaN(spCtrlX) && !Number.isNaN(y)) splineCtrl.push({ x: spCtrlX, y });
        spCtrlX = null;
      } else if (code === 11) spFitX = parseFloat(val);
      else if (code === 21 && spFitX !== null) {
        const y = parseFloat(val);
        if (!Number.isNaN(spFitX) && !Number.isNaN(y)) splineFit.push({ x: spFitX, y });
        spFitX = null;
      }
      continue;
    }

    if (currentEntity === "TEXT" || currentEntity === "MTEXT") {
      if (code === 1 || code === 3) curText += val;
      else if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      continue;
    }

    if (currentEntity === "INSERT") {
      if (code === 2) curInsertName = val;
      else if (code === 10) x1 = parseFloat(val);
      else if (code === 20) y1 = parseFloat(val);
      else if (code === 41) curSx = parseFloat(val) || 1;
      else if (code === 42) curSy = parseFloat(val) || 1;
      else if (code === 50) curRot = parseFloat(val) || 0;
      continue;
    }
  }
  flushCurrentEntity();

  // Resolve nested INSERTs recursively inside a block
  const expandBlock = (
    blk: RawBlock,
    depth = 0
  ): {
    chains: RawChain[];
    texts: RawText[];
    points: Array<{ layer: string; x: number; y: number }>;
  } => {
    const chains: RawChain[] = blk.chains.map((c) => ({ ...c, pts: [...c.pts] }));
    const texts: RawText[] = [...blk.texts];
    const points = [...blk.points];
    if (depth >= 4) return { chains, texts, points };
    for (const ins of blk.inserts) {
      const ref = lookupBlock(ins.blockName);
      if (!ref || ref.name.toUpperCase() === blk.name.toUpperCase()) continue;
      const sub = expandBlock(ref, depth + 1);
      const mapPt = (p: Point2D) =>
        transformPoint({ x: p.x - ref.baseX, y: p.y - ref.baseY }, ins);
      for (const ch of sub.chains) {
        chains.push({
          layer: ch.layer,
          closed: ch.closed,
          color: ch.color,
          pts: ch.pts.map(mapPt),
        });
      }
      for (const tx of sub.texts) {
        const tp = mapPt({ x: tx.x, y: tx.y });
        texts.push({ layer: tx.layer, text: tx.text, x: tp.x, y: tp.y });
      }
      for (const pt of sub.points) {
        const tp = mapPt({ x: pt.x, y: pt.y });
        points.push({ layer: pt.layer, x: tp.x, y: tp.y });
      }
    }
    return { chains, texts, points };
  };

  // Helper: unpack a wrapper block (e.g., `K303_S` containing 5 child piece INSERTs!) into separate CandidatePieceBlocks
  const pushBlockOrUnpackWrapper = (
    ref: RawBlock,
    outerInsert: RawInsert | null,
    target: CandidatePieceBlock[]
  ) => {
    const validChildInserts = ref.inserts.filter((ci) => {
      const child = lookupBlock(ci.blockName);
      return child && !child.name.startsWith("*") && child.name.toUpperCase() !== ref.name.toUpperCase();
    });

    // If this block is a pure wrapper holding >=2 child piece INSERTs (e.g., 1 size wrapper containing Front+Back+Sleeve!)
    if (validChildInserts.length >= 2 && ref.chains.length <= 2) {
      const parentInfo = extractSizeAndPieceName(ref.name, ref.texts);
      const inheritedSize = parentInfo.explicitSize || parentInfo.size !== "M" ? parentInfo.size : undefined;
      for (const ci of validChildInserts) {
        const child = lookupBlock(ci.blockName)!;
        const expanded = expandBlock(child);
        if (expanded.chains.length === 0) continue;
        const applyTransforms = (p: Point2D): Point2D => {
          const p1 = transformPoint({ x: p.x - child.baseX, y: p.y - child.baseY }, ci);
          return outerInsert
            ? transformPoint({ x: p1.x - ref.baseX, y: p1.y - ref.baseY }, outerInsert)
            : p1;
        };
        const childInfo = extractSizeAndPieceName(child.name, expanded.texts);
        target.push({
          name: child.name,
          chains: expanded.chains.map((c) => ({
            layer: c.layer,
            closed: c.closed,
            color: c.color,
            pts: c.pts.map(applyTransforms),
          })),
          texts: expanded.texts.map((t) => {
            const tp = applyTransforms({ x: t.x, y: t.y });
            return { layer: t.layer, text: t.text, x: tp.x, y: tp.y };
          }),
          points: expanded.points.map((pt) => {
            const tp = applyTransforms({ x: pt.x, y: pt.y });
            return { layer: pt.layer, x: tp.x, y: tp.y };
          }),
          forcedSize: childInfo.explicitSize ? undefined : inheritedSize,
        });
      }
      return;
    }

    const expanded = expandBlock(ref);
    if (expanded.chains.length === 0) return;
    const applyOuter = (p: Point2D): Point2D =>
      outerInsert
        ? transformPoint({ x: p.x - ref.baseX, y: p.y - ref.baseY }, outerInsert)
        : p;
    target.push({
      name: ref.name,
      chains: outerInsert
        ? expanded.chains.map((c) => ({
            layer: c.layer,
            closed: c.closed,
            color: c.color,
            pts: c.pts.map(applyOuter),
          }))
        : expanded.chains,
      texts: outerInsert
        ? expanded.texts.map((t) => {
            const tp = applyOuter({ x: t.x, y: t.y });
            return { layer: t.layer, text: t.text, x: tp.x, y: tp.y };
          })
        : expanded.texts,
      points: outerInsert
        ? expanded.points.map((pt) => {
            const tp = applyOuter({ x: pt.x, y: pt.y });
            return { layer: pt.layer, x: tp.x, y: tp.y };
          })
        : expanded.points,
    });
  };

  const pieceBlocks: CandidatePieceBlock[] = [];

  const nonSystemBlocks = blockOrder.filter(
    (b) => !b.name.startsWith("*") && (b.chains.length > 0 || b.inserts.length > 0)
  );

  // Track which blocks are used as children of wrapper blocks so we don't duplicate them later
  const referencedChildBlocks = new Set<string>();
  for (const b of nonSystemBlocks) {
    for (const ci of b.inserts) {
      referencedChildBlocks.add(ci.blockName.toUpperCase());
    }
  }

  if (rootBlock.inserts.length > 0) {
    const usedBlocksUpper = new Set<string>();
    for (const ins of rootBlock.inserts) {
      const ref = lookupBlock(ins.blockName);
      if (!ref || ref.name.startsWith("*")) continue;
      usedBlocksUpper.add(ref.name.toUpperCase());
      pushBlockOrUnpackWrapper(ref, ins, pieceBlocks);
    }
    // Also add any remaining top-level non-system blocks not referenced by INSERT
    // (common in graded AAMA DXF where only base size is INSERTed!)
    for (const b of nonSystemBlocks) {
      const up = b.name.toUpperCase();
      if (usedBlocksUpper.has(up) || referencedChildBlocks.has(up)) continue;
      pushBlockOrUnpackWrapper(b, null, pieceBlocks);
    }
  } else if (nonSystemBlocks.length > 0) {
    for (const b of nonSystemBlocks) {
      if (referencedChildBlocks.has(b.name.toUpperCase())) continue;
      pushBlockOrUnpackWrapper(b, null, pieceBlocks);
    }
  }

  // ALWAYS ALSO inspect direct geometry in ENTITIES / *Model_Space!
  // (Fixes mixed DXFs that have a stray title/logo BLOCK plus actual garment pieces drawn directly in ENTITIES!)
  const modelBlk = lookupBlock("*Model_Space");
  const directChains = [
    ...rootBlock.chains,
    ...(modelBlk ? expandBlock(modelBlk).chains : []),
  ];
  const directTexts = [
    ...rootBlock.texts,
    ...(modelBlk ? expandBlock(modelBlk).texts : []),
  ];
  const directPoints = [
    ...rootBlock.points,
    ...(modelBlk ? expandBlock(modelBlk).points : []),
  ];

  if (directChains.length > 0) {
    const directCandidates = extractCandidateBlocksFromFlatGeometry(
      directChains,
      directTexts,
      directPoints,
      filename.replace(/\.dxf$/i, "")
    );
    if (pieceBlocks.length === 0) {
      pieceBlocks.push(...directCandidates);
    } else if (directCandidates.length > 0) {
      // Only append direct ENTITIES pieces if they contain substantial geometry (not just a page border)
      for (const dc of directCandidates) {
        const dcPts = dc.chains.flatMap((c) => c.pts);
        if (dcPts.length >= 3) {
          pieceBlocks.push(dc);
        }
      }
    }
  }

  // Estimate global DXF unit (mm, cm, in) from candidate spans
  let maxBlockSpan = 0;
  for (const b of pieceBlocks) {
    const pts = b.chains.flatMap((c) => c.pts);
    if (pts.length === 0) continue;
    const bb = computeBoundingBoxFromPoints(pts);
    maxBlockSpan = Math.max(maxBlockSpan, bb.width, bb.height);
  }
  const detectedUnit: "mm" | "cm" | "in" =
    headerUnit ??
    (headerMeasurement === 0
      ? "in"
      : maxBlockSpan > 220
        ? "mm"
        : headerMeasurement === 1
          ? "cm"
          : maxBlockSpan < 38
            ? "in"
            : "cm");
  const toMm = detectedUnit === "mm" ? 1 : detectedUnit === "in" ? 25.4 : 10;

  const allPieces: ParsedDxfPiece[] = [];
  const piecesBySize: Record<SizeCode, ParsedDxfPiece[]> = {};
  const sizeOrder: SizeCode[] = [];

  const flipToMm = (pts: Point2D[]): Point2D[] =>
    pts.map((p) => ({ x: roundMm(p.x * toMm), y: roundMm(-p.y * toMm) }));

  for (let bIdx = 0; bIdx < pieceBlocks.length; bIdx++) {
    const b = pieceBlocks[bIdx];
    const allPts = b.chains.flatMap((c) => c.pts);
    if (allPts.length < 3) continue;
    const blkBb = computeBoundingBoxFromPoints(allPts);
    const scaleRef = Math.max(blkBb.width, blkBb.height, 10);

    // Bucket chains by semantic role (never let Layer 0 hide custom-layer pattern pieces!)
    const explicitCutRaw = b.chains.filter((c) => isExplicitCutLayerName(c.layer));
    const sewRaw = b.chains.filter((c) => isSewLayerName(c.layer));
    const grainRaw = b.chains.filter((c) => isGrainLayerName(c.layer));
    const notchRaw = b.chains.filter((c) => isNotchLayerName(c.layer));
    const intRaw = b.chains.filter((c) => isInternalLayerName(c.layer));
    const customPrimaryRaw = b.chains.filter(
      (c) =>
        !isExplicitCutLayerName(c.layer) &&
        !isSewLayerName(c.layer) &&
        !isGrainLayerName(c.layer) &&
        !isNotchLayerName(c.layer) &&
        !isInternalLayerName(c.layer)
    );

    // Prefer explicit AAMA/CAD Cut layers (Layer 1, CUT, BOUNDARY, OUTLINE...) cleanly first;
    // only stitch custom/Layer 0 geometry if no explicit Cut contour exists (avoids Layer 0 border frames)!
    const stitchByLayer = (chainsToStitch: RawChain[]): StitchedLoop[] => {
      const grouped = new Map<string, RawChain[]>();
      for (const c of chainsToStitch) {
        const list = grouped.get(c.layer) ?? [];
        list.push(c);
        grouped.set(c.layer, list);
      }
      const res: StitchedLoop[] = [];
      for (const list of grouped.values()) {
        res.push(...stitchLayerChainsWithMeta(list, scaleRef));
      }
      return res;
    };

    const extractValidOuters = (chainsToUse: RawChain[]) => {
      const loopsMeta = stitchByLayer(chainsToUse);
      const part = partitionOuterAndNestedLoops(loopsMeta);
      const valid = part.outerLoops.filter((ol) => {
        const obb = computeBoundingBoxFromPoints(ol.pts);
        const wCm = (obb.width * toMm) / 10;
        const hCm = (obb.height * toMm) / 10;
        return wCm >= 1.2 || hCm >= 1.2;
      });
      return { validOuterLoops: valid, nestedLoops: part.nestedLoops };
    };

    let { validOuterLoops, nestedLoops } =
      explicitCutRaw.length > 0
        ? extractValidOuters(explicitCutRaw)
        : { validOuterLoops: [] as StitchedLoop[], nestedLoops: [] as StitchedLoop[] };

    if (validOuterLoops.length === 0 && customPrimaryRaw.length > 0) {
      ({ validOuterLoops, nestedLoops } = extractValidOuters(customPrimaryRaw));
    }
    if (validOuterLoops.length === 0) {
      ({ validOuterLoops, nestedLoops } = extractValidOuters(b.chains));
    }

    const sewLoops = sewRaw.length > 0 ? stitchLayerChains(sewRaw, scaleRef) : [];
    sewLoops.sort((a, bLoop) => scoreContourLoop(bLoop) - scoreContourLoop(a));

    if (validOuterLoops.length === 0) continue;

    // Sort multi-piece outer loops spatially so sub-piece #1..#N stay aligned across S, M, L, XL!
    if (validOuterLoops.length > 1) {
      validOuterLoops.sort((a, bLoop) => {
        const ca = polyCentroid(a.pts);
        const cb = polyCentroid(bLoop.pts);
        const rowDiff =
          Math.round(ca.y / Math.max(10, scaleRef * 0.25)) -
          Math.round(cb.y / Math.max(10, scaleRef * 0.25));
        return rowDiff !== 0 ? rowDiff : ca.x - cb.x;
      });
    }

    const blockMeta = extractSizeAndPieceName(b.name, b.texts, b.forcedSize);
    const isMultiPieceInBlock = validOuterLoops.length > 1;

    validOuterLoops.forEach((outerObj, subIdx) => {
      const bestCut = outerObj.pts;
      if (bestCut.length < 3) return;
      const outerArea = polyAbsArea(bestCut);
      const outerBb = computeBoundingBoxFromPoints(bestCut);
      const pad = Math.max(outerBb.width, outerBb.height) * 0.08 + 4;

      const inOuterBounds = (p: Point2D) =>
        p.x >= outerBb.minX - pad &&
        p.x <= outerBb.maxX + pad &&
        p.y >= outerBb.minY - pad &&
        p.y <= outerBb.maxY + pad;

      // Match Sew loop belonging to THIS outer contour
      let bestSew: Point2D[] = [];
      for (const sl of sewLoops) {
        if (!isMultiPieceInBlock || pointInPoly(polyCentroid(sl), bestCut)) {
          bestSew = sl;
          break;
        }
      }
      // Fallback: check nested concentric loop inside this outer contour
      const localNested = nestedLoops.filter((nl) => pointInPoly(polyCentroid(nl.pts), bestCut));
      if (bestSew.length < 3 && localNested.length > 0) {
        for (const cand of localNested) {
          const ratio = polyAbsArea(cand.pts) / Math.max(1e-6, outerArea);
          if (ratio >= 0.55 && ratio <= 0.97) {
            bestSew = cand.pts;
            break;
          }
        }
      }

      const cutPolyMm = flipToMm(bestCut);
      const sewPolyMm = bestSew.length >= 3 ? flipToMm(bestSew) : cutPolyMm;

      const internalPolysMm: Point2D[][] = [];
      for (const ic of intRaw) {
        if (ic.pts.length < 2) continue;
        if (!isMultiPieceInBlock || inOuterBounds(ic.pts[Math.floor(ic.pts.length / 2)])) {
          internalPolysMm.push(flipToMm(ic.pts));
        }
      }
      for (const nl of localNested) {
        if (nl.pts === bestSew) continue;
        internalPolysMm.push(flipToMm(nl.pts));
      }

      let grainlineMm: { start: Point2D; end: Point2D } | undefined;
      for (const gc of grainRaw) {
        if (gc.pts.length < 2) continue;
        if (!isMultiPieceInBlock || inOuterBounds(gc.pts[Math.floor(gc.pts.length / 2)])) {
          const gPts = flipToMm(gc.pts);
          grainlineMm = { start: gPts[0], end: gPts[gPts.length - 1] };
          break;
        }
      }

      const notchesMm: Point2D[] = [];
      for (const nc of notchRaw) {
        if (nc.pts.length > 0 && (!isMultiPieceInBlock || inOuterBounds(nc.pts[0]))) {
          notchesMm.push(flipToMm([nc.pts[0]])[0]);
        }
      }
      for (const ptEnt of b.points) {
        if (isNotchLayerName(ptEnt.layer) && (!isMultiPieceInBlock || inOuterBounds(ptEnt))) {
          notchesMm.push(flipToMm([{ x: ptEnt.x, y: ptEnt.y }])[0]);
        }
      }

      const bboxMm = computeBoundingBoxFromPoints(cutPolyMm);
      const widthCm = roundCm(bboxMm.width / 10, 2);
      const heightCm = roundCm(bboxMm.height / 10, 2);
      if (widthCm < 0.8 && heightCm < 0.8) return;

      // For multi-piece blocks, prefer local TEXT inside this piece's contour; otherwise suffix `#subIdx+1`
      let pieceName = blockMeta.pieceName;
      let size = blockMeta.size;
      if (isMultiPieceInBlock) {
        const localTexts = b.texts.filter((t) => inOuterBounds({ x: t.x, y: t.y }));
        if (localTexts.length > 0) {
          const localInfo = extractSizeAndPieceName(
            `${b.name}_P${subIdx + 1}`,
            localTexts,
            b.forcedSize ?? (blockMeta.explicitSize ? blockMeta.size : undefined)
          );
          pieceName = localInfo.pieceName;
          if (localInfo.explicitSize) size = localInfo.size;
        } else {
          pieceName = `${blockMeta.pieceName} #${subIdx + 1}`;
        }
      }

      if (!sizeOrder.includes(size)) sizeOrder.push(size);

      const existingForSize = piecesBySize[size] ?? [];
      const basePieceKey = pieceName.toLowerCase().replace(/\s+/g, "_");
      const sameKeyCount = existingForSize.filter(
        (p) => p.pieceKey === basePieceKey || p.pieceKey.startsWith(`${basePieceKey}__`)
      ).length;
      const pieceKey =
        sameKeyCount === 0 ? basePieceKey : `${basePieceKey}__${sameKeyCount + 1}`;

      const perimCm = roundCm(polyPerimeter(sewPolyMm, true) / 10, 2);
      const areaCm2 = roundCm(polyAbsArea(cutPolyMm) / 100, 1);

      const piece: ParsedDxfPiece = {
        pieceKey,
        blockName: b.name,
        code: `P-${String(existingForSize.length + 1).padStart(2, "0")}`,
        name: sameKeyCount === 0 ? pieceName : `${pieceName} #${sameKeyCount + 1}`,
        size,
        cutPolyMm,
        sewPolyMm,
        internalPolysMm,
        grainlineMm,
        notchesMm,
        bboxMm,
        widthCm,
        heightCm,
        perimeterCm: perimCm,
        areaCm2,
      };

      allPieces.push(piece);
      if (!piecesBySize[size]) piecesBySize[size] = [];
      piecesBySize[size].push(piece);
    });
  }

  // Sort sizes cleanly in standard garment order (including kids 2T..14T & 2C..14Y & adult 4XS..10XL!)
  const STD_ORDER = [
    "NB", "3M", "6M", "9M", "12M", "18M", "24M",
    "1T", "2T", "3T", "4T", "5T", "6T", "7T", "8T", "10T", "12T", "14T",
    "4XS", "3XS", "2XS", "XXS", "XS", "S", "M", "L", "XL",
    "2XL", "XXL", "3XL", "4XL", "5XL", "6XL", "7XL", "8XL", "9XL", "10XL",
  ];
  const sizes = (sizeOrder.length > 0 ? sizeOrder : ["M"]).sort((a, b) => {
    const ia = STD_ORDER.indexOf(a);
    const ib = STD_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    const na = parseFloat(a);
    const nb = parseFloat(b);
    if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
    return 0;
  });

  const baseSize = sizes.includes("M")
    ? "M"
    : sizes[Math.floor(sizes.length / 2)] ?? sizes[0];

  // Auto-pack overlapping pieces cleanly across ALL sizes using Base Size layout
  const baseList = piecesBySize[baseSize] ?? [];
  const shouldAutoPack =
    baseList.length > 1 &&
    baseList.every(
      (pc) =>
        Math.abs(pc.bboxMm.minX - baseList[0].bboxMm.minX) < 90 &&
        Math.abs(pc.bboxMm.minY - baseList[0].bboxMm.minY) < 90
    );

  if (shouldAutoPack) {
    const offsetsByKey = new Map<string, { dx: number; dy: number }>();
    let curX = 0;
    let curY = 0;
    let rowMaxH = 0;
    const maxRowW = 2200;
    for (const bp of baseList) {
      if (curX > 0 && curX + bp.bboxMm.width > maxRowW) {
        curX = 0;
        curY += rowMaxH + 120;
        rowMaxH = 0;
      }
      offsetsByKey.set(bp.pieceKey, {
        dx: curX - bp.bboxMm.minX,
        dy: curY - bp.bboxMm.minY,
      });
      curX += bp.bboxMm.width + 110;
      if (bp.bboxMm.height > rowMaxH) rowMaxH = bp.bboxMm.height;
    }

    for (const sz of sizes) {
      for (const pc of piecesBySize[sz] ?? []) {
        const off = offsetsByKey.get(pc.pieceKey);
        if (!off) continue;
        const shift = (pts: Point2D[]) =>
          pts.map((p) => ({ x: roundMm(p.x + off.dx), y: roundMm(p.y + off.dy) }));
        pc.cutPolyMm = shift(pc.cutPolyMm);
        pc.sewPolyMm = shift(pc.sewPolyMm);
        pc.internalPolysMm = pc.internalPolysMm.map(shift);
        if (pc.grainlineMm) {
          pc.grainlineMm = {
            start: { x: roundMm(pc.grainlineMm.start.x + off.dx), y: roundMm(pc.grainlineMm.start.y + off.dy) },
            end: { x: roundMm(pc.grainlineMm.end.x + off.dx), y: roundMm(pc.grainlineMm.end.y + off.dy) },
          };
        }
        pc.notchesMm = shift(pc.notchesMm);
        pc.bboxMm = computeBoundingBoxFromPoints(pc.cutPolyMm);
      }
    }
  }

  const allBasePts = (piecesBySize[baseSize] ?? []).flatMap((p) => p.cutPolyMm);
  const baseBboxMm =
    allBasePts.length > 0
      ? computeBoundingBoxFromPoints(allBasePts)
      : { minX: 0, minY: 0, maxX: 500, maxY: 500, width: 500, height: 500 };

  return {
    filename,
    detectedUnit,
    sizes,
    baseSize,
    piecesBySize,
    allPieces,
    baseBboxMm,
  };
}

export { SIZE_TOKEN_RE };
