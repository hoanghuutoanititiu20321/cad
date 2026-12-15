/**
 * Universal Industrial Garment DXF Parser (AAMA / ASTM D6673 / Gerber AccuMark / Optitex / Lectra / Richpeace / Plotter DXF)
 *
 * Key engineering capabilities:
 * - Parses POLYLINE/VERTEX (with bulge arcs code 42), LWPOLYLINE (with bulge), LINE, ARC, SPLINE, CIRCLE, TEXT/MTEXT, BLOCK/ENDBLK, and INSERT (with translate/scale/rotate).
 * - Graph-based endpoint contour stitching (`stitchChainsIntoContours`) so split Gerber/Optitex/Plotter segments (e.g. separate LINEs & open POLYLINEs per edge between grade points) stitch cleanly into airtight closed piece boundaries instead of dropping edges.
 * - True AAMA/ASTM layer classification (Layer 1 = Cut, Layer 14 = Sew, Layer 7 = Grainline, Layer 8/11 = Internal, Layer 4 = Notch) PLUS smart concentric-loop & spatial-clustering fallback for flat/Plotter DXFs.
 * - Supports 1..30+ graded sizes (2XS..10XL, 2C..14Y, numeric 1..44) and shared across /audit QC, 3D Fit Check, and Admin Master Pattern Library!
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
  chains: RawChain[];
  texts: RawText[];
  inserts: RawInsert[];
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
  // Perpendicular to p1->p2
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
 * Evaluate a DXF SPLINE smoothly from fit points or control points (clamped cubic B-spline approximation).
 */
function evaluateSpline(controlPts: Point2D[], fitPts: Point2D[]): Point2D[] {
  const src = fitPts.length >= 2 ? fitPts : controlPts;
  if (src.length <= 2) return src;
  // For fit points, return smooth points directly (or light Catmull-Rom)
  if (fitPts.length >= 2) {
    return dedupeSequential(fitPts, 1e-4);
  }
  // Uniform clamped cubic B-spline evaluation over control points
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

/**
 * Graph-based contour stitcher: joins disconnected LINE, open POLYLINE, ARC, and SPLINE segments
 * (handling both forward & reversed segment orientations!) into complete closed loops.
 */
function stitchLayerChains(chains: RawChain[], scaleRef: number): Point2D[][] {
  if (chains.length === 0) return [];

  const closedLoops: Point2D[][] = [];
  const openChains: Point2D[][] = [];

  const tightCloseTol = Math.max(0.25, scaleRef * 0.004);

  for (const ch of chains) {
    const clean = dedupeSequential(ch.pts, 1e-4);
    if (clean.length < 2) continue;
    const isSelfClosed =
      ch.closed || (clean.length >= 3 && dist2(clean[0], clean[clean.length - 1]) <= tightCloseTol);
    if (isSelfClosed && clean.length >= 3) {
      closedLoops.push(clean);
    } else {
      openChains.push(clean);
    }
  }

  if (openChains.length === 0) return closedLoops;

  // Progressive tolerance stitching: tight first, relaxing slightly for minor CAD rounding gaps
  const tolerances = [
    Math.max(0.15, scaleRef * 0.0015),
    Math.max(0.8, scaleRef * 0.006),
    Math.max(2.5, scaleRef * 0.018),
    Math.max(6.0, scaleRef * 0.04),
  ];

  const pool = openChains.map((c) => [...c]);

  for (const tol of tolerances) {
    let mergedAny = true;
    let safety = 0;
    while (mergedAny && safety < 4000) {
      mergedAny = false;
      safety++;

      for (let i = 0; i < pool.length; i++) {
        const a = pool[i];
        if (!a || a.length < 2) continue;

        // Check if `a` closed on itself
        if (a.length >= 3 && dist2(a[0], a[a.length - 1]) <= tol) {
          closedLoops.push(dedupeSequential(a, 1e-4));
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
          const b = pool[j];
          if (!b || b.length < 2) continue;
          const bStart = b[0];
          const bEnd = b[b.length - 1];

          const d0 = dist2(aEnd, bStart);
          if (d0 < bestD) {
            bestD = d0;
            bestJ = j;
            bestMode = 0;
          }
          const d1 = dist2(aEnd, bEnd);
          if (d1 < bestD) {
            bestD = d1;
            bestJ = j;
            bestMode = 1;
          }
          const d2 = dist2(aStart, bEnd);
          if (d2 < bestD) {
            bestD = d2;
            bestJ = j;
            bestMode = 2;
          }
          const d3 = dist2(aStart, bStart);
          if (d3 < bestD) {
            bestD = d3;
            bestJ = j;
            bestMode = 3;
          }
        }

        if (bestJ >= 0) {
          const b = pool[bestJ];
          let joined: Point2D[];
          if (bestMode === 0) {
            joined = [...a, ...b.slice(1)];
          } else if (bestMode === 1) {
            joined = [...a, ...b.slice(0, -1).reverse()];
          } else if (bestMode === 2) {
            joined = [...b, ...a.slice(1)];
          } else {
            joined = [...b.slice(1).reverse(), ...a];
          }
          pool[i] = dedupeSequential(joined, 1e-4);
          pool.splice(bestJ, 1);
          mergedAny = true;
          break;
        }
      }
    }
  }

  // Final check: any remaining long open chains (e.g. a piece with a small gap/notch slot)
  // If we have NO closed loops yet and multiple open chains belong to the same piece block,
  // greedily link them nearest-end-to-end into a continuous boundary so we never lose half the piece!
  const leftovers = pool.filter((c) => c.length >= 2);
  if (closedLoops.length === 0 && leftovers.length > 1) {
    // Sort longest first and chain nearest neighbor endpoints
    leftovers.sort((a, b) => polyPerimeter(b, false) - polyPerimeter(a, false));
    const built: Point2D[] = [...leftovers.shift()!];
    while (leftovers.length > 0) {
      const head = built[0];
      const tail = built[built.length - 1];
      let bestIdx = 0;
      let bestDist = Infinity;
      let mode: 0 | 1 | 2 | 3 = 0;
      for (let k = 0; k < leftovers.length; k++) {
        const c = leftovers[k];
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
      const next = leftovers.splice(bestIdx, 1)[0];
      if (mode === 0) built.push(...next);
      else if (mode === 1) built.push(...next.reverse());
      else if (mode === 2) built.unshift(...next);
      else built.unshift(...next.reverse());
    }
    const cleanBuilt = dedupeSequential(built, 1e-4);
    if (cleanBuilt.length >= 3) {
      closedLoops.push(cleanBuilt);
    }
  } else {
    for (const rem of leftovers) {
      if (rem.length >= 3) {
        closedLoops.push(rem);
      }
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

function isCutLayerName(l: string): boolean {
  const u = l.toUpperCase();
  return (
    u === "1" ||
    u === "0" ||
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
    u.includes("INT") ||
    u.includes("DART") ||
    u.includes("DRILL") ||
    u.includes("FOLD") ||
    u.includes("POCKET")
  );
}

const SIZE_TOKEN_RE =
  /^(?:[1-9]?[0]?X[SL]|XX[SL]|[SML]|1X|2X|3X|4X|5X|6X|7X|8X|9X|10X|\d{1,2}[CYM]|\d{1,2}\/\d{2}|(?:[2-9]|[1-4]\d))$/i;

function normalizeSizeToken(raw: string): string {
  return raw.replace(/^Size\s*[:=]?\s*/i, "").trim().toUpperCase();
}

function extractSizeAndPieceName(
  blockName: string,
  texts: RawText[]
): { pieceName: string; size: string; explicitSize: boolean } {
  let pieceNameText = "";
  let sizeText = "";
  for (const t of texts) {
    const clean = t.text.replace(/\\P/g, " ").replace(/\{[^}]*;/g, "").replace(/[{}]/g, "").trim();
    if (/^Piece\s*Name\s*:/i.test(clean)) {
      pieceNameText = clean.replace(/^Piece\s*Name\s*:\s*/i, "").trim();
    } else if (/^Size\s*:/i.test(clean)) {
      sizeText = clean.replace(/^Size\s*:\s*/i, "").trim();
    } else if (!pieceNameText && clean.length >= 2 && clean.length <= 40 && !/^Style\s*Name:/i.test(clean) && !/^Sample\s*Size:/i.test(clean) && !/^Author:/i.test(clean)) {
      pieceNameText = clean;
    }
  }

  let size = sizeText ? normalizeSizeToken(sizeText) : "";
  const explicitSize = Boolean(size);

  if (!size) {
    // Check suffix like `_M`, `-2XL`, `-10XL`, `_14Y`
    const suf = blockName.match(
      /(?:_|-|\s)(10XL|[2-9]?X[SL]|XX[SL]|[SML]|\d{1,2}[CYM]|\d{1,2}\/\d{2}|\d{1,2})$/i
    );
    if (suf) {
      size = suf[1].toUpperCase();
    } else {
      // Check mid-token Gerber style e.g. `105-LSL-1-M-SL` or `105-FRT-2XL-CUT`
      const tokens = blockName.split(/[-_\s]+/);
      for (let k = tokens.length - 1; k >= 1; k--) {
        const tok = tokens[k].toUpperCase();
        if (
          /^(?:10XL|[2-9]?X[SL]|XX[SL]|[SML]|\d{1,2}[CYM])$/.test(tok) &&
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
      /(?:_|-|\s)(10XL|[2-9]?X[SL]|XX[SL]|[SML]|\d{1,2}[CYM]|\d{1,2}\/\d{2}|\d{1,2})$/i,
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
  // Combine actual polygon area with bounding area so closed polygons beat thin sliver lines
  return area + bboxArea * 0.15;
}

/**
 * Parse ANY DXF text (AAMA, ASTM D6673, Gerber AccuMark, Optitex, Lectra, Richpeace, AutoCAD, Plotter DXF)
 */
export function parseUniversalDxf(
  dxfText: string,
  filename: string
): UniversalDxfParseResult {
  const rawLines = dxfText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = parseInt(rawLines[i].trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, val: rawLines[i + 1].trim() });
    }
  }

  // Detect $INSUNITS from HEADER (1 = inches, 4 = mm, 5 = cm)
  let headerUnit: "mm" | "cm" | "in" | null = null;
  for (let i = 0; i < pairs.length - 1; i++) {
    if (pairs[i].code === 9 && pairs[i].val === "$INSUNITS") {
      const u = parseInt(pairs[i + 1].val, 10);
      if (u === 1) headerUnit = "in";
      else if (u === 4) headerUnit = "mm";
      else if (u === 5) headerUnit = "cm";
      break;
    }
  }

  const blockMap = new Map<string, RawBlock>();
  const blockOrder: RawBlock[] = [];
  const rootBlock: RawBlock = { name: "__ROOT__", chains: [], texts: [], inserts: [] };

  let inSection = "";
  let currentBlock: RawBlock | null = null;
  let currentEntity = "";
  let inPolyline = false;
  let polylineClosed = false;
  let polyLayer = "1";
  let polyVerts: Array<{ x: number; y: number; bulge: number }> = [];

  // LWPOLYLINE state
  let lwLayer = "1";
  let lwClosed = false;
  let lwVerts: Array<{ x: number; y: number; bulge: number }> = [];
  let lwPendingX: number | null = null;

  // Generic single-entity fields
  let curLayer = "1";
  let x1: number | null = null;
  let y1: number | null = null;
  let x2: number | null = null;
  let y2: number | null = null;
  let radius: number | null = null;
  let angStart: number | null = null;
  let angEnd: number | null = null;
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
          owner.chains.push({ layer: lwLayer, pts, closed: lwClosed });
        }
      }
      lwVerts = [];
      lwClosed = false;
      lwPendingX = null;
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
        owner.chains.push({ layer: curLayer, pts, closed: false });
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
        owner.chains.push({ layer: curLayer, pts, closed: true });
      }
    } else if (currentEntity === "SPLINE") {
      const pts = evaluateSpline(splineCtrl, splineFit);
      if (pts.length >= 2) {
        owner.chains.push({ layer: curLayer, pts, closed: false });
      }
      splineCtrl = [];
      splineFit = [];
      spCtrlX = null;
      spFitX = null;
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
    curBulge = 0;
    curText = "";
    curInsertName = "";
    curSx = 1;
    curSy = 1;
    curRot = 0;
  };

  for (let i = 0; i < pairs.length; i++) {
    const { code, val } = pairs[i];

    if (code === 0) {
      flushCurrentEntity();

      if (val === "SECTION") {
        const next = pairs[i + 1];
        if (next && next.code === 2) inSection = next.val.toUpperCase();
        currentEntity = "";
        continue;
      }
      if (val === "ENDSEC") {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            getOwner().chains.push({ layer: polyLayer, pts, closed: polylineClosed });
          }
        }
        inPolyline = false;
        polyVerts = [];
        inSection = "";
        currentBlock = null;
        currentEntity = "";
        continue;
      }
      if (val === "BLOCK" && inSection === "BLOCKS") {
        currentBlock = { name: "", chains: [], texts: [], inserts: [] };
        currentEntity = "BLOCK";
        continue;
      }
      if (val === "ENDBLK" && currentBlock) {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            currentBlock.chains.push({ layer: polyLayer, pts, closed: polylineClosed });
          }
          inPolyline = false;
          polyVerts = [];
        }
        if (currentBlock.name) {
          blockMap.set(currentBlock.name, currentBlock);
          blockOrder.push(currentBlock);
        }
        currentBlock = null;
        currentEntity = "";
        continue;
      }
      if (val === "POLYLINE") {
        inPolyline = true;
        polylineClosed = false;
        polyLayer = "1";
        polyVerts = [];
        currentEntity = "POLYLINE";
        continue;
      }
      if (val === "SEQEND") {
        if (inPolyline && polyVerts.length >= 2) {
          const pts = flushVertexBulges(polyVerts, polylineClosed);
          if (pts.length >= 2) {
            getOwner().chains.push({ layer: polyLayer, pts, closed: polylineClosed });
          }
        }
        inPolyline = false;
        polylineClosed = false;
        polyVerts = [];
        currentEntity = "";
        continue;
      }
      if (val === "LWPOLYLINE") {
        lwLayer = "1";
        lwClosed = false;
        lwVerts = [];
        lwPendingX = null;
        currentEntity = "LWPOLYLINE";
        continue;
      }
      if (val === "SPLINE") {
        curLayer = "1";
        splineCtrl = [];
        splineFit = [];
        spCtrlX = null;
        spFitX = null;
        currentEntity = "SPLINE";
        continue;
      }

      currentEntity = val;
      if (val !== "VERTEX") curLayer = "1";
      continue;
    }

    if (currentEntity === "BLOCK" && currentBlock && code === 2) {
      currentBlock.name = val;
      continue;
    }

    if (code === 8) {
      curLayer = val.toUpperCase();
      if (currentEntity === "POLYLINE") polyLayer = curLayer;
      if (currentEntity === "LWPOLYLINE") lwLayer = curLayer;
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
      else if (code === 8 && polyLayer === "1") polyLayer = val.toUpperCase();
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
  const expandBlock = (blk: RawBlock, depth = 0): { chains: RawChain[]; texts: RawText[] } => {
    const chains: RawChain[] = blk.chains.map((c) => ({ ...c, pts: [...c.pts] }));
    const texts: RawText[] = [...blk.texts];
    if (depth >= 4) return { chains, texts };
    for (const ins of blk.inserts) {
      const ref = blockMap.get(ins.blockName);
      if (!ref || ref.name === blk.name) continue;
      const sub = expandBlock(ref, depth + 1);
      for (const ch of sub.chains) {
        chains.push({
          layer: ch.layer,
          closed: ch.closed,
          pts: ch.pts.map((p) => transformPoint(p, ins)),
        });
      }
      for (const tx of sub.texts) {
        const tp = transformPoint({ x: tx.x, y: tx.y }, ins);
        texts.push({ layer: tx.layer, text: tx.text, x: tp.x, y: tp.y });
      }
    }
    return { chains, texts };
  };

  // Build candidate piece blocks:
  // Case A: Named non-system BLOCKS with geometry (standard AAMA/ASTM/Gerber/Optitex!)
  //   If ENTITIES has INSERTs pointing to named blocks, preserve each INSERT's world placement too!
  const pieceBlocks: Array<{ name: string; chains: RawChain[]; texts: RawText[] }> = [];

  const nonSystemBlocks = blockOrder.filter(
    (b) => !b.name.startsWith("*") && (b.chains.length > 0 || b.inserts.length > 0)
  );

  if (rootBlock.inserts.length > 0) {
    // Check if root ENTITIES places pieces via INSERT (including multi-instance placement!)
    const usedBlocks = new Set<string>();
    for (const ins of rootBlock.inserts) {
      const ref = blockMap.get(ins.blockName);
      if (!ref || ref.name.startsWith("*")) continue;
      const expanded = expandBlock(ref);
      if (expanded.chains.length === 0) continue;
      usedBlocks.add(ref.name);
      pieceBlocks.push({
        name: ref.name,
        chains: expanded.chains.map((c) => ({
          layer: c.layer,
          closed: c.closed,
          pts: c.pts.map((p) => transformPoint(p, ins)),
        })),
        texts: expanded.texts.map((t) => {
          const tp = transformPoint({ x: t.x, y: t.y }, ins);
          return { layer: t.layer, text: t.text, x: tp.x, y: tp.y };
        }),
      });
    }
    // Also add any remaining non-system blocks not referenced by INSERT (common in graded AAMA DXF where only base size is INSERTed!)
    for (const b of nonSystemBlocks) {
      if (usedBlocks.has(b.name)) continue;
      const expanded = expandBlock(b);
      if (expanded.chains.length > 0) {
        pieceBlocks.push({ name: b.name, ...expanded });
      }
    }
  } else if (nonSystemBlocks.length > 0) {
    for (const b of nonSystemBlocks) {
      const expanded = expandBlock(b);
      if (expanded.chains.length > 0) {
        pieceBlocks.push({ name: b.name, ...expanded });
      }
    }
  }

  // Case B: Flat DXF with geometry directly in ENTITIES (or inside *Model_Space)
  if (pieceBlocks.length === 0) {
    const modelBlk = blockMap.get("*Model_Space") || blockMap.get("*MODEL_SPACE");
    const flatChains = [
      ...rootBlock.chains,
      ...(modelBlk ? expandBlock(modelBlk).chains : []),
    ];
    const flatTexts = [
      ...rootBlock.texts,
      ...(modelBlk ? expandBlock(modelBlk).texts : []),
    ];

    if (flatChains.length > 0) {
      // Estimate span for stitching tolerance
      const allPts = flatChains.flatMap((c) => c.pts);
      const allBb = computeBoundingBoxFromPoints(allPts);
      const scaleRef = Math.max(allBb.width, allBb.height, 10);

      // Group flat chains by layer and stitch each layer into contours
      const byLayer = new Map<string, RawChain[]>();
      for (const ch of flatChains) {
        const list = byLayer.get(ch.layer) ?? [];
        list.push(ch);
        byLayer.set(ch.layer, list);
      }

      const cutChainsAll: RawChain[] = [];
      const sewChainsAll: RawChain[] = [];
      const otherChainsAll: RawChain[] = [];
      for (const [layer, list] of byLayer.entries()) {
        if (isCutLayerName(layer)) cutChainsAll.push(...list);
        else if (isSewLayerName(layer)) sewChainsAll.push(...list);
        else otherChainsAll.push(...list);
      }

      const primaryChains = cutChainsAll.length > 0 ? cutChainsAll : flatChains;
      const stitchedLoops = stitchLayerChains(primaryChains, scaleRef).filter(
        (l) => l.length >= 3 && scoreContourLoop(l) > 1
      );

      // Sort largest first and identify top-level outer loops (each outer loop = 1 pattern piece!)
      stitchedLoops.sort((a, b) => scoreContourLoop(b) - scoreContourLoop(a));
      const outerLoops: Point2D[][] = [];
      const nestedInnerLoops: Point2D[][] = [];

      for (const lp of stitchedLoops) {
        const c = polyCentroid(lp);
        const parent = outerLoops.find((ol) => pointInPoly(c, ol));
        if (parent) {
          nestedInnerLoops.push(lp);
        } else {
          outerLoops.push(lp);
        }
      }

      const sewStitched = sewChainsAll.length > 0 ? stitchLayerChains(sewChainsAll, scaleRef) : [];

      outerLoops.forEach((outer, idx) => {
        const bb = computeBoundingBoxFromPoints(outer);
        const pad = Math.max(bb.width, bb.height) * 0.08 + 5;
        const pChains: RawChain[] = [{ layer: "1", pts: outer, closed: true }];

        // Attach nested sew/inner loops inside this outer contour
        for (const sl of sewStitched) {
          if (pointInPoly(polyCentroid(sl), outer)) {
            pChains.push({ layer: "14", pts: sl, closed: true });
          }
        }
        for (const nl of nestedInnerLoops) {
          if (pointInPoly(polyCentroid(nl), outer)) {
            const ratio = polyAbsArea(nl) / Math.max(1e-6, polyAbsArea(outer));
            pChains.push({
              layer: ratio > 0.55 ? "14" : "8",
              pts: nl,
              closed: true,
            });
          }
        }
        for (const oc of otherChainsAll) {
          if (oc.pts.length >= 2) {
            const mid = oc.pts[Math.floor(oc.pts.length / 2)];
            if (
              mid.x >= bb.minX - pad &&
              mid.x <= bb.maxX + pad &&
              mid.y >= bb.minY - pad &&
              mid.y <= bb.maxY + pad
            ) {
              pChains.push(oc);
            }
          }
        }

        const pTexts = flatTexts.filter(
          (t) =>
            t.x >= bb.minX - pad &&
            t.x <= bb.maxX + pad &&
            t.y >= bb.minY - pad &&
            t.y <= bb.maxY + pad
        );

        pieceBlocks.push({
          name: `${filename.replace(/\.dxf$/i, "")}_P${idx + 1}`,
          chains: pChains,
          texts: pTexts,
        });
      });
    }
  }

  // Estimate global DXF unit (mm, cm, in) from stitched piece spans
  let maxBlockSpan = 0;
  for (const b of pieceBlocks) {
    const pts = b.chains.flatMap((c) => c.pts);
    if (pts.length === 0) continue;
    const bb = computeBoundingBoxFromPoints(pts);
    maxBlockSpan = Math.max(maxBlockSpan, bb.width, bb.height);
  }
  const detectedUnit: "mm" | "cm" | "in" =
    headerUnit ?? (maxBlockSpan > 220 ? "mm" : maxBlockSpan < 48 ? "in" : "cm");
  const toMm = detectedUnit === "mm" ? 1 : detectedUnit === "in" ? 25.4 : 10;

  const allPieces: ParsedDxfPiece[] = [];
  const piecesBySize: Record<SizeCode, ParsedDxfPiece[]> = {};
  const sizeOrder: SizeCode[] = [];

  for (let bIdx = 0; bIdx < pieceBlocks.length; bIdx++) {
    const b = pieceBlocks[bIdx];
    const allPts = b.chains.flatMap((c) => c.pts);
    if (allPts.length < 3) continue;
    const blkBb = computeBoundingBoxFromPoints(allPts);
    const scaleRef = Math.max(blkBb.width, blkBb.height, 10);

    // Bucket chains by semantic role
    const cutRaw = b.chains.filter((c) => isCutLayerName(c.layer));
    const sewRaw = b.chains.filter((c) => isSewLayerName(c.layer));
    const grainRaw = b.chains.filter((c) => isGrainLayerName(c.layer));
    const notchRaw = b.chains.filter((c) => isNotchLayerName(c.layer));
    const intRaw = b.chains.filter((c) => isInternalLayerName(c.layer));
    const fallbackRaw = b.chains.filter(
      (c) =>
        !isGrainLayerName(c.layer) &&
        !isNotchLayerName(c.layer) &&
        !isInternalLayerName(c.layer)
    );

    // Stitch disconnected segments on Cut & Sew layers into complete closed contours!
    const cutLoops = stitchLayerChains(
      cutRaw.length > 0 ? cutRaw : fallbackRaw.length > 0 ? fallbackRaw : b.chains,
      scaleRef
    );
    const sewLoops = sewRaw.length > 0 ? stitchLayerChains(sewRaw, scaleRef) : [];

    cutLoops.sort((a, bLoop) => scoreContourLoop(bLoop) - scoreContourLoop(a));
    sewLoops.sort((a, bLoop) => scoreContourLoop(bLoop) - scoreContourLoop(a));

    const bestCut = cutLoops[0] ?? [];
    if (bestCut.length < 3) continue;

    // If no dedicated Layer 14 Sew loop exists, check if cutLoops[1] is a nested concentric seam loop
    let bestSew = sewLoops[0] ?? [];
    if (bestSew.length < 3 && cutLoops.length >= 2) {
      const outerArea = polyAbsArea(bestCut);
      for (let k = 1; k < cutLoops.length; k++) {
        const cand = cutLoops[k];
        const ratio = polyAbsArea(cand) / Math.max(1e-6, outerArea);
        if (ratio >= 0.55 && ratio <= 0.97 && pointInPoly(polyCentroid(cand), bestCut)) {
          bestSew = cand;
          break;
        }
      }
    }

    // Flip DXF Y-up -> CAD SVG Y-down in exact mm
    const flipToMm = (pts: Point2D[]): Point2D[] =>
      pts.map((p) => ({ x: roundMm(p.x * toMm), y: roundMm(-p.y * toMm) }));

    const cutPolyMm = flipToMm(bestCut);
    const sewPolyMm = bestSew.length >= 3 ? flipToMm(bestSew) : cutPolyMm;

    const internalPolysMm: Point2D[][] = [];
    for (const ic of intRaw) {
      if (ic.pts.length >= 2) internalPolysMm.push(flipToMm(ic.pts));
    }
    // Also keep any smaller cutLoops (e.g. pockets/darts drawn on Layer 1) as internals
    for (let k = 1; k < cutLoops.length; k++) {
      if (cutLoops[k] === bestSew) continue;
      internalPolysMm.push(flipToMm(cutLoops[k]));
    }

    let grainlineMm: { start: Point2D; end: Point2D } | undefined;
    if (grainRaw.length > 0 && grainRaw[0].pts.length >= 2) {
      const gPts = flipToMm(grainRaw[0].pts);
      grainlineMm = { start: gPts[0], end: gPts[gPts.length - 1] };
    }

    const notchesMm: Point2D[] = [];
    for (const nc of notchRaw) {
      if (nc.pts.length > 0) {
        const np = flipToMm([nc.pts[0]])[0];
        notchesMm.push(np);
      }
    }

    const bboxMm = computeBoundingBoxFromPoints(cutPolyMm);
    const widthCm = roundCm(bboxMm.width / 10, 2);
    const heightCm = roundCm(bboxMm.height / 10, 2);
    if (widthCm < 0.8 && heightCm < 0.8) continue;

    const { pieceName, size } = extractSizeAndPieceName(b.name, b.texts);
    if (!sizeOrder.includes(size)) sizeOrder.push(size);

    const existingForSize = piecesBySize[size] ?? [];
    const basePieceKey = pieceName.toLowerCase().replace(/\s+/g, "_");
    // Ensure distinct pieces within the SAME size never collide on pieceKey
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
  }

  // Sort sizes cleanly in standard garment order when possible
  const STD_ORDER = [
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
