/**
 * 2D Pattern Image Digitizer & 1:1 Real-World Scaling Engine ("Phóng rập từ hình ảnh 2D")
 *
 * Pure local browser-side computer vision + computational geometry pipeline:
 * 1. Smart background detection (supports white sheets, light/dark backgrounds, split photo+pattern layouts via ROI).
 * 2. Morphological closing (bridges dashed cut lines) + exterior flood-fill (solidifies interiors, ignores inner lines/text).
 * 3. 8-connected component separation -> isolates every pattern piece individually.
 * 4. Moore-Neighbor contour tracing -> exact ordered pixel boundary.
 * 5. Corner-preserving Closed Ramer-Douglas-Peucker simplification + C1 Cubic Bezier fairing.
 * 6. Exact 2-point ruler (or reference dimension) 1:1 mm/pixel scaling, optional Fold Unfold, Seam Allowance offset,
 *    and nested S-M-L-XL grading fully compatible with Studio 2D, Marker Nesting, AAMA DXF, HPGL .PLT & PDF A0/A4!
 */

import {
  catmullRomChainToBeziers,
  computeBoundingBoxFromPoints,
  computePathPerimeter,
  computePathsBoundingBox,
  mergeBoundingBoxes,
  pt,
  roundCm,
  roundMm,
} from "./math";
import type {
  FabricMaterialCode,
  FormulaItem,
  GradedSizeEntry,
  NestedGradingResult,
  Notch,
  ParamValues,
  PathSegment,
  PatternGeometryResult,
  PatternPiece,
  Point2D,
  PointGradingRow,
  SizeCode,
  VectorPath,
} from "./types";
import { SIZE_DEFINITIONS } from "@/templates/circle-skirt/grading";

export interface NormalizedRect {
  /** Normalized 0..1 coordinates relative to source image dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface KnifeCutLine {
  id: string;
  /** Endpoints in full-image pixel coordinates */
  a: Point2D;
  b: Point2D;
}

export interface DigitizeOptions {
  /** Euclidean RGB distance from detected background color to mark as foreground (default 42) */
  threshold: number;
  /** Morphological closing radius in pixels to bridge dashed outlines (0..4, default 0) */
  closeGapPx: number;
  /** Marker-controlled erosion radius (0..3, default 1) to separate touching pieces without shrinking them */
  separateGapPx: number;
  /** Ignore tiny text/noise islands below this % of ROI area (default 0.45) */
  minAreaPct: number;
  /** Ramer-Douglas-Peucker simplification epsilon in pixels (default 1.5) */
  simplifyPx: number;
  /** Convert smooth obtuse chains into C1 cubic Bezier curves while keeping sharp corners crisp */
  smoothCurves: boolean;
  /** Invert foreground/background polarity if needed */
  invertMask: boolean;
  /** Pre-process blurry/low-res source photos with Unsharp Mask + contrast boost */
  enhanceImage?: boolean;
  /** Sharpening strength (0.5 .. 2.5, default 1.2) when enhanceImage is enabled */
  sharpenStrength?: number;
  /** Automatically extract internal dart / princess / pocket lines inside each piece */
  extractInternalLines?: boolean;
  /** Trim thin 1-2px dimension arrow/text spurs protruding from piece borders */
  cleanSpurs?: boolean;
  /** Optional user-drawn knife cut lines to slice touching pieces cleanly apart */
  knifeCuts?: KnifeCutLine[];
}

export const DEFAULT_DIGITIZE_OPTIONS: DigitizeOptions = {
  threshold: 42,
  closeGapPx: 2,
  separateGapPx: 1,
  minAreaPct: 0.45,
  simplifyPx: 1.5,
  smoothCurves: true,
  invertMask: false,
  enhanceImage: false,
  sharpenStrength: 1.2,
  extractInternalLines: true,
  cleanSpurs: true,
  knifeCuts: [],
};

export interface ExtractedRawPiece {
  id: string;
  code: string;
  name: string;
  /** Simplified closed vertices in FULL IMAGE PIXEL coordinates (0..imgW, 0..imgH) */
  polygonPx: Point2D[];
  /** Internal construction lines (darts, princess seams, fold lines, pockets) in FULL IMAGE PIXEL coords */
  internalPathsPx?: Point2D[][];
  /** Vertex indices classified as sharp structural corners (< 135 deg) */
  cornerIndices: number[];
  bboxPx: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    width: number;
    height: number;
  };
  pixelArea: number;
  /** Editable user properties before committing to 1:1 Studio */
  enabled: boolean;
  cutQuantity: number;
  materialCode: FabricMaterialCode;
  unfoldEdge: "none" | "left" | "right";
  /** True when manually traced by user using the Trace (Đồ lại) tool */
  isManualTraced?: boolean;
}

export interface DigitizerBuildConfig {
  styleName: string;
  styleCode: string;
  /** Exact real-world scale factor: millimeters per source-image pixel */
  mmPerPixel: number;
  /** Base size represented by the calibrated 1:1 pattern */
  baseSize: SizeCode;
  /** Seam allowance in cm (e.g. 1.0 cm) */
  seamAllowanceCm: number;
  /** True if the 2D image outline already includes seam allowance (traced = Cut, inward = Sew) */
  imageIncludesSeamAllowance: boolean;
  /** Smooth curve fairing */
  smoothCurves: boolean;
  /** Proportional width grade increment per size step (cm per half-piece width, default 1.0 cm) */
  gradeStepWidthCm: number;
  /** Proportional length grade increment per size step (cm per piece height, default 1.5 cm) */
  gradeStepLengthCm: number;
}

/**
 * Smart Auto-ROI detector for combined product-photo + 2D-pattern-schematic images (like E312 listings!).
 * Scans vertical strips for a clean bright uniform white/off-white background region containing 2D pattern shapes,
 * avoiding dark borders and high-saturation photographic regions.
 */
export function detectSuggestedPatternRoi(imageData: ImageData): NormalizedRect {
  const { width: w, height: h, data } = imageData;
  if (w < 40 || h < 40) return { x: 0, y: 0, w: 1, h: 1 };

  // Compute per-column statistics: ratio of pure white pixels and low-saturation neutral pixels
  const colWhite = new Float32Array(w);
  const colNeutral = new Float32Array(w);
  const colBlack = new Float32Array(w);
  const sampleStepY = Math.max(1, Math.floor(h / 160));

  for (let x = 0; x < w; x++) {
    let whiteCnt = 0;
    let neutralCnt = 0;
    let blackCnt = 0;
    let total = 0;
    for (let y = 0; y < h; y += sampleStepY) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 238 && sat < 18) whiteCnt++;
      if (lum > 110 && sat < 35) neutralCnt++;
      if (lum < 25) blackCnt++;
      total++;
    }
    colWhite[x] = whiteCnt / Math.max(1, total);
    colNeutral[x] = neutralCnt / Math.max(1, total);
    colBlack[x] = blackCnt / Math.max(1, total);
  }

  // Mark sheet columns (allow single thin vertical CAD outlines by smoothing over <= 8px black lines!)
  const rawSheet = new Uint8Array(w);
  for (let x = 0; x < w; x++) {
    rawSheet[x] =
      colBlack[x] < 0.72 && (colWhite[x] > 0.25 || colNeutral[x] > 0.7) ? 1 : 0;
  }
  // Bridge narrow vertical gaps (up to max(10, 2% of width) px) so straight vertical pattern seams never split a white sheet!
  const maxThinLineGap = Math.max(10, Math.round(w * 0.02));
  const isSheet = new Uint8Array(rawSheet);
  let xScan = 0;
  while (xScan < w) {
    if (isSheet[xScan] === 0) {
      const gapStart = xScan;
      while (xScan < w && isSheet[xScan] === 0) xScan++;
      const gapEnd = xScan;
      if (
        gapStart > 0 &&
        gapEnd < w &&
        gapEnd - gapStart <= maxThinLineGap
      ) {
        for (let k = gapStart; k < gapEnd; k++) isSheet[k] = 1;
      }
    } else {
      xScan++;
    }
  }

  // Find longest contiguous horizontal span with high white/neutral ratio (a 2D CAD sheet panel!)
  let bestStart = 0;
  let bestEnd = w - 1;
  let bestScore = -1;
  let runStart = -1;

  for (let x = 0; x <= w; x++) {
    const isSheetCol = x < w && isSheet[x] === 1;
    if (isSheetCol) {
      if (runStart === -1) runStart = x;
    } else if (runStart !== -1) {
      const runLen = x - runStart;
      if (runLen >= w * 0.16) {
        let sumWhite = 0;
        for (let k = runStart; k < x; k++) sumWhite += colWhite[k];
        const avgWhite = sumWhite / runLen;
        // Prefer pure-white schematic columns over whole photo
        const score = avgWhite * Math.sqrt(runLen / w);
        if (score > bestScore) {
          bestScore = score;
          bestStart = runStart;
          bestEnd = x - 1;
        }
      }
      runStart = -1;
    }
  }

  // If the entire image is already a clean 2D pattern sheet (>84% width), return full sheet (minus 1% margin)
  const spanW = bestEnd - bestStart + 1;
  if (bestScore < 0.12 || spanW >= w * 0.84) {
    const rx = Math.max(0.01, bestStart / w);
    const rx2 = Math.min(0.99, (bestEnd + 1) / w);
    return {
      x: roundCm(rx, 4),
      y: 0.01,
      w: roundCm(Math.max(0.2, rx2 - rx), 4),
      h: 0.98,
    };
  }

  // Now trim top screenshot borders & colored title text (e.g. blue "MẪU E312") + bottom taskbar inside [bestStart..bestEnd]
  const yScanMin = Math.round(h * 0.04);
  const yScanMax = Math.round(h * 0.96);
  let topY = yScanMin;
  let botY = yScanMax;

  // Row classifier: true when row sits inside neutral/gray pattern shapes (NOT pure white, NOT saturated title text, NOT solid edge bar)
  const rowHasPatternShape = (y: number): boolean => {
    let neutralShape = 0;
    let coloredText = 0;
    let whiteBg = 0;
    let total = 0;
    const stepX = Math.max(1, Math.floor(spanW / 90));
    for (let x = bestStart; x <= bestEnd; x += stepX) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r + g + b) / 3;
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      if (lum > 238 && sat < 18) whiteBg++;
      else if (lum >= 85 && lum <= 228 && sat < 45) neutralShape++;
      else if (sat >= 55 && lum < 225) coloredText++;
      total++;
    }
    const shapeRatio = neutralShape / Math.max(1, total);
    const whiteRatio = whiteBg / Math.max(1, total);
    return (
      shapeRatio >= 0.08 &&
      whiteRatio >= 0.08 &&
      coloredText <= neutralShape * 0.35
    );
  };

  // Require >= 10 consecutive pattern rows to skip isolated letters or thin horizontal rules!
  let consec = 0;
  for (let y = yScanMin; y <= yScanMax; y++) {
    if (rowHasPatternShape(y)) {
      consec++;
      if (consec >= 10) {
        topY = Math.max(yScanMin, y - consec - Math.round(h * 0.014));
        break;
      }
    } else {
      consec = 0;
    }
  }

  consec = 0;
  for (let y = yScanMax; y > topY; y--) {
    if (rowHasPatternShape(y)) {
      consec++;
      if (consec >= 8) {
        botY = Math.min(yScanMax, y + consec + Math.round(h * 0.014));
        break;
      }
    } else {
      consec = 0;
    }
  }

  const padX = Math.round(w * 0.005);
  const rx = Math.max(0, bestStart + padX) / w;
  const rx2 = Math.min(w, bestEnd - padX) / w;
  const ry = Math.max(0, topY) / h;
  const ry2 = Math.min(h, Math.max(topY + 20, botY)) / h;

  return {
    x: roundCm(rx, 4),
    y: roundCm(ry, 4),
    w: roundCm(Math.max(0.1, rx2 - rx), 4),
    h: roundCm(Math.max(0.1, ry2 - ry), 4),
  };
}

function medianNumber(arr: number[]): number {
  if (arr.length === 0) return 255;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Dilate binary mask (1-pixel border safe) by radius r (Manhattan/Chebyshev box)
 */
function dilateMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return src;
  const tmp = new Uint8Array(w * h);
  const dst = new Uint8Array(w * h);

  // Separable horizontal pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let hit = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++) {
        if (src[row + k]) {
          hit = 1;
          break;
        }
      }
      tmp[row + x] = hit;
    }
  }
  // Separable vertical pass
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let hit = 0;
      for (let k = y0; k <= y1; k++) {
        if (tmp[k * w + x]) {
          hit = 1;
          break;
        }
      }
      dst[y * w + x] = hit;
    }
  }
  return dst;
}

function erodeMask(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return src;
  const tmp = new Uint8Array(w * h);
  const dst = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let all = 1;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++) {
        if (!src[row + k]) {
          all = 0;
          break;
        }
      }
      tmp[row + x] = all;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      let all = 1;
      for (let k = y0; k <= y1; k++) {
        if (!tmp[k * w + x]) {
          all = 0;
          break;
        }
      }
      dst[y * w + x] = all;
    }
  }
  return dst;
}

/**
 * Moore-Neighbor Contour Tracing for a single connected component (`labels[idx] === targetLabel`).
 * Returns clockwise ordered boundary pixel coordinates in ROI space.
 */
function traceComponentBoundary(
  labels: Int32Array,
  w: number,
  h: number,
  targetLabel: number,
  startX: number,
  startY: number
): Point2D[] {
  // 8-neighbor clockwise offsets starting from West (-1, 0):
  // 0:W, 1:NW, 2:N, 3:NE, 4:E, 5:SE, 6:S, 7:SW
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1];
  const dy = [0, -1, -1, -1, 0, 1, 1, 1];

  const isMember = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < w && y < h && labels[y * w + x] === targetLabel;

  const boundary: Point2D[] = [{ x: startX, y: startY }];
  let cx = startX;
  let cy = startY;
  // Came from West (since startX, startY is top-most, left-most pixel of component)
  let enterDir = 0;
  let firstStepX = -1;
  let firstStepY = -1;
  const maxSteps = Math.min(120000, (w + h) * 8 + 4000);

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    for (let k = 1; k <= 8; k++) {
      const dir = (enterDir + k) & 7;
      const nx = cx + dx[dir];
      const ny = cy + dy[dir];
      if (isMember(nx, ny)) {
        // Jacob's stopping criterion: returned to start AND taking the exact same first step
        if (step > 2 && cx === startX && cy === startY && nx === firstStepX && ny === firstStepY) {
          boundary.pop();
          return boundary;
        }
        if (step === 0) {
          firstStepX = nx;
          firstStepY = ny;
        }
        boundary.push({ x: nx, y: ny });
        // Backtrack direction points back toward the previous empty neighbor before `dir`
        const prevDir = (dir + 7) & 7;
        const bx = cx + dx[prevDir];
        const by = cy + dy[prevDir];
        // Direction from (nx, ny) to (bx, by)
        const ddx = bx - nx;
        const ddy = by - ny;
        enterDir = 0;
        for (let d = 0; d < 8; d++) {
          if (dx[d] === ddx && dy[d] === ddy) {
            enterDir = d;
            break;
          }
        }
        cx = nx;
        cy = ny;
        found = true;
        break;
      }
    }
    if (!found) break;
  }

  return boundary;
}

function pointToSegmentDistSq(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return (p.x - px) ** 2 + (p.y - py) ** 2;
}

function rdpOpen(pts: Point2D[], epsSq: number): Point2D[] {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxDistSq = -1;
  let splitIdx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDistSq(pts[i], first, last);
    if (d > maxDistSq) {
      maxDistSq = d;
      splitIdx = i;
    }
  }
  if (maxDistSq > epsSq) {
    const left = rdpOpen(pts.slice(0, splitIdx + 1), epsSq);
    const right = rdpOpen(pts.slice(splitIdx), epsSq);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Reconstruct razor-sharp corners (e.g. 90° hem/cuff/waist corners) when pixel rasterization
 * or JPEG anti-aliasing clipped a corner into a tiny 2–6 px 45° chamfer bevel!
 */
function reconstructSharpCorners(poly: Point2D[]): Point2D[] {
  let pts = [...poly];
  for (let pass = 0; pass < 2; pass++) {
    const n = pts.length;
    if (n < 5) break;

    let perim = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      perim += Math.hypot(b.x - a.x, b.y - a.y);
    }
    const maxChamferLen = Math.max(8, perim * 0.022);

    const removeFlags = new Uint8Array(n);
    const replacements = new Map<number, Point2D>();
    let changed = false;

    for (let i = 0; i < n; i++) {
      if (removeFlags[i] || removeFlags[(i + 1) % n]) continue;
      const pPrev = pts[(i - 1 + n) % n];
      const pA = pts[i];
      const pB = pts[(i + 1) % n];
      const pNext = pts[(i + 2) % n];

      const chamferLen = Math.hypot(pB.x - pA.x, pB.y - pA.y);
      if (chamferLen > maxChamferLen) continue;

      const d1x = pA.x - pPrev.x;
      const d1y = pA.y - pPrev.y;
      const d2x = pNext.x - pB.x;
      const d2y = pNext.y - pB.y;
      const l1 = Math.hypot(d1x, d1y);
      const l2 = Math.hypot(d2x, d2y);
      // Flanking segments must be real straight edges meaningfully longer than the chamfer stub
      if (l1 < Math.max(10, chamferLen * 1.4) || l2 < Math.max(10, chamferLen * 1.4)) {
        continue;
      }

      // Compute angle between flanking edge directions (-d1 vs d2 gives interior corner angle)
      const dot = Math.max(
        -1,
        Math.min(1, ((-d1x) * d2x + (-d1y) * d2y) / (l1 * l2))
      );
      const cornerDeg = (Math.acos(dot) * 180) / Math.PI;
      if (cornerDeg < 45 || cornerDeg > 132) continue;

      // Exact line-line intersection of pPrev->pA and pB->pNext
      const det = d1x * d2y - d1y * d2x;
      if (Math.abs(det) < 1e-4) continue;
      const t = ((pB.x - pPrev.x) * d2y - (pB.y - pPrev.y) * d2x) / det;
      const ix = pPrev.x + t * d1x;
      const iy = pPrev.y + t * d1y;

      const distA = Math.hypot(ix - pA.x, iy - pA.y);
      const distB = Math.hypot(ix - pB.x, iy - pB.y);
      if (distA <= chamferLen * 1.85 + 2 && distB <= chamferLen * 1.85 + 2) {
        replacements.set(i, { x: roundCm(ix, 2), y: roundCm(iy, 2) });
        removeFlags[(i + 1) % n] = 1;
        changed = true;
      }
    }

    if (!changed) break;
    const nextPts: Point2D[] = [];
    for (let i = 0; i < n; i++) {
      if (removeFlags[i]) continue;
      nextPts.push(replacements.get(i) ?? pts[i]);
    }
    pts = nextPts;
  }
  return pts;
}

/**
 * Closed-loop Ramer-Douglas-Peucker simplification WITHOUT corner-destroying blur,
 * followed by exact sharp-corner reconstruction so 90° pattern corners stay razor sharp!
 */
function simplifyClosedContour(raw: Point2D[], epsilonPx: number): Point2D[] {
  const n = raw.length;
  if (n < 6) return raw;

  // Find antipodal vertex pair (A, B) directly on RAW pixel contour (zero corner rounding!)
  let idxA = 0;
  let idxB = Math.floor(n / 2);
  let maxD2 = -1;
  const step = Math.max(1, Math.floor(n / 70));
  for (let i = 0; i < n; i += step) {
    for (let j = i + step; j < n; j += step) {
      const d2 = (raw[i].x - raw[j].x) ** 2 + (raw[i].y - raw[j].y) ** 2;
      if (d2 > maxD2) {
        maxD2 = d2;
        idxA = i;
        idxB = j;
      }
    }
  }

  const arc1 = raw.slice(idxA, idxB + 1);
  const arc2 = [...raw.slice(idxB), ...raw.slice(0, idxA + 1)];
  const epsSq = Math.max(0.45, epsilonPx) ** 2;
  const s1 = rdpOpen(arc1, epsSq);
  const s2 = rdpOpen(arc2, epsSq);
  const merged = [...s1.slice(0, -1), ...s2.slice(0, -1)];

  // Remove near-duplicate consecutive vertices
  const clean: Point2D[] = [];
  for (const p of merged) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1.4) {
      clean.push({ x: roundCm(p.x, 2), y: roundCm(p.y, 2) });
    }
  }
  if (
    clean.length > 2 &&
    Math.hypot(
      clean[0].x - clean[clean.length - 1].x,
      clean[0].y - clean[clean.length - 1].y
    ) <= 1.4
  ) {
    clean.pop();
  }

  // Reconstruct any raster-chamfered 90° corners into crisp exact corner vertices!
  return reconstructSharpCorners(clean);
}

/**
 * Identify sharp structural corners & straight-to-curve transition points along a closed polygon.
 * Computed ONCE on Base Size so S, M, L, XL share 100% identical smooth/sharp topology!
 */
function detectCornerIndices(poly: Point2D[], sharpDeg = 148): number[] {
  const n = poly.length;
  if (n < 3) return [];
  const bbox = computeBoundingBoxFromPoints(poly);
  const longEdgeThresh = Math.max(24, Math.max(bbox.width, bbox.height) * 0.22);

  const corners: number[] = [];
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    if (l1 < 1e-4 || l2 < 1e-4) continue;
    const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
    const angle = (Math.acos(dot) * 180) / Math.PI;

    // 1. Definite corner or sleeve-cap / shoulder transition (< 148°)
    // 2. Long straight seam meeting a curved span (< 164°) -> prevents straight edge from bulging!
    const isStraightToCurveBreak =
      (l1 >= longEdgeThresh || l2 >= longEdgeThresh) && angle < 164;
    if (angle < sharpDeg || isStraightToCurveBreak) {
      corners.push(i);
    }
  }
  return corners;
}

/**
 * Pre-process blurry / low-res pattern photos (e.g. Zalo screenshots, phone photos):
 * Applies 3x3 Unsharp Mask sharpening + mild contrast stretch so faint pencil/CAD lines become crisp!
 */
export function enhancePatternImageData(
  src: ImageData,
  strength = 1.2
): ImageData {
  const { width: w, height: h, data } = src;
  const out = new Uint8ClampedArray(data.length);
  const s = Math.max(0.2, Math.min(3.0, strength));

  let lumLo = 255;
  let lumHi = 0;
  for (let i = 0; i < data.length; i += 16) {
    const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
    if (l < lumLo) lumLo = l;
    if (l > lumHi) lumHi = l;
  }
  const lo = Math.min(80, lumLo + 6);
  const hi = Math.max(lo + 40, Math.min(250, lumHi - 4));
  const invRange = 255 / Math.max(1, hi - lo);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        out[idx] = data[idx];
        out[idx + 1] = data[idx + 1];
        out[idx + 2] = data[idx + 2];
        out[idx + 3] = 255;
        continue;
      }

      for (let c = 0; c < 3; c++) {
        const center = data[idx + c];
        const blur =
          (data[((y - 1) * w + (x - 1)) * 4 + c] +
            data[((y - 1) * w + x) * 4 + c] * 2 +
            data[((y - 1) * w + (x + 1)) * 4 + c] +
            data[(y * w + (x - 1)) * 4 + c] * 2 +
            center * 4 +
            data[(y * w + (x + 1)) * 4 + c] * 2 +
            data[((y + 1) * w + (x - 1)) * 4 + c] +
            data[((y + 1) * w + x) * 4 + c] * 2 +
            data[((y + 1) * w + (x + 1)) * 4 + c]) /
          16;

        const sharp = center + s * (center - blur);
        const stretched = (sharp - lo) * invRange;
        out[idx + c] = Math.max(0, Math.min(255, Math.round(stretched)));
      }
      out[idx + 3] = 255;
    }
  }

  return new ImageData(out, w, h);
}

/**
 * Extract clean internal construction lines (darts/ly ben, princess seams, pocket openings, fold lines)
 * strictly inside an extracted pattern piece's interior (immune to outer borders & colored piece fills!).
 */
function extractInternalPolylinesForComp(
  fullData: Uint8ClampedArray,
  fullW: number,
  rx0: number,
  ry0: number,
  labels: Int32Array,
  rw: number,
  rh: number,
  comp: { label: number; minX: number; minY: number; maxX: number; maxY: number },
  simplifyPx: number
): Point2D[][] {
  const bw = comp.maxX - comp.minX + 1;
  const bh = comp.maxY - comp.minY + 1;
  if (bw < 24 || bh < 24) return [];

  const localMask = new Uint8Array(bw * bh);
  const interiorLums: number[] = [];

  for (let ly = 0; ly < bh; ly++) {
    const ry = comp.minY + ly;
    for (let lx = 0; lx < bw; lx++) {
      const rx = comp.minX + lx;
      if (labels[ry * rw + rx] === comp.label) {
        localMask[ly * bw + lx] = 1;
      }
    }
  }

  // Erode inward by 7px so outer perimeter border strokes are strictly excluded
  const safeInterior = erodeMask(localMask, bw, bh, 7);
  for (let ly = 0; ly < bh; ly += 2) {
    const gy = ry0 + comp.minY + ly;
    for (let lx = 0; lx < bw; lx += 2) {
      if (!safeInterior[ly * bw + lx]) continue;
      const gx = rx0 + comp.minX + lx;
      const idx = (gy * fullW + gx) * 4;
      interiorLums.push((fullData[idx] + fullData[idx + 1] + fullData[idx + 2]) / 3);
    }
  }
  if (interiorLums.length < 30) return [];

  const medLum = medianNumber(interiorLums);
  const darkThresh = Math.max(25, medLum - 28);

  const inkMask = new Uint8Array(bw * bh);
  for (let ly = 0; ly < bh; ly++) {
    const gy = ry0 + comp.minY + ly;
    for (let lx = 0; lx < bw; lx++) {
      if (!safeInterior[ly * bw + lx]) continue;
      const gx = rx0 + comp.minX + lx;
      const idx = (gy * fullW + gx) * 4;
      const lum = (fullData[idx] + fullData[idx + 1] + fullData[idx + 2]) / 3;
      if (lum < darkThresh) {
        inkMask[ly * bw + lx] = 1;
      }
    }
  }

  const visited = new Uint8Array(bw * bh);
  const minLineSpan = Math.max(18, Math.min(bw, bh) * 0.16);
  const polylines: Point2D[][] = [];
  const bfsQueue = new Int32Array(bw * bh);
  const bfsDist = new Int32Array(bw * bh);
  const bfsParent = new Int32Array(bw * bh);
  const eps = Math.max(1.8, simplifyPx * 1.15);
  const epsSq = eps * eps;

  for (let sy = 0; sy < bh; sy++) {
    for (let sx = 0; sx < bw; sx++) {
      const start = sy * bw + sx;
      if (!inkMask[start] || visited[start]) continue;

      const pixels: number[] = [];
      let qh = 0;
      let qt = 0;
      visited[start] = 1;
      bfsQueue[qt++] = start;
      let minLx = sx;
      let maxLx = sx;
      let minLy = sy;
      let maxLy = sy;

      while (qh < qt) {
        const cur = bfsQueue[qh++];
        pixels.push(cur);
        const cx = cur % bw;
        const cy = (cur - cx) / bw;
        if (cx < minLx) minLx = cx;
        if (cx > maxLx) maxLx = cx;
        if (cy < minLy) minLy = cy;
        if (cy > maxLy) maxLy = cy;

        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            const nx = cx + ox;
            const ny = cy + oy;
            if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
            const nIdx = ny * bw + nx;
            if (inkMask[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              bfsQueue[qt++] = nIdx;
            }
          }
        }
      }

      const spanW = maxLx - minLx + 1;
      const spanH = maxLy - minLy + 1;
      const diagSpan = Math.hypot(spanW, spanH);
      if (diagSpan < minLineSpan || pixels.length < 14) continue;
      const density = pixels.length / Math.max(1, spanW * spanH);
      if (density > 0.62 && Math.min(spanW, spanH) > 8) continue;

      const runBfs = (srcIdx: number): number => {
        for (const px of pixels) {
          bfsDist[px] = -1;
          bfsParent[px] = -1;
        }
        let h2 = 0;
        let t2 = 0;
        bfsDist[srcIdx] = 0;
        bfsQueue[t2++] = srcIdx;
        let farthest = srcIdx;
        while (h2 < t2) {
          const cur = bfsQueue[h2++];
          farthest = cur;
          const cx = cur % bw;
          const cy = (cur - cx) / bw;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              const nx = cx + ox;
              const ny = cy + oy;
              if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
              const nIdx = ny * bw + nx;
              if (inkMask[nIdx] && bfsDist[nIdx] === -1) {
                bfsDist[nIdx] = bfsDist[cur] + 1;
                bfsParent[nIdx] = cur;
                bfsQueue[t2++] = nIdx;
              }
            }
          }
        }
        return farthest;
      };

      const endA = runBfs(pixels[0]);
      const endB = runBfs(endA);
      const chain: Point2D[] = [];
      let trace = endB;
      while (trace !== -1) {
        const cx = trace % bw;
        const cy = (trace - cx) / bw;
        chain.push({
          x: roundCm(rx0 + comp.minX + cx, 2),
          y: roundCm(ry0 + comp.minY + cy, 2),
        });
        trace = bfsParent[trace];
      }

      if (chain.length >= 6) {
        const simplified = rdpOpen(chain, epsSq);
        if (simplified.length >= 2) {
          polylines.push(simplified);
        }
      }
    }
  }

  return polylines.slice(0, 12);
}

/**
 * Extract all individual 2D pattern pieces inside `roi` from an ImageData buffer!
 */
export function extractPiecesFromImageData(
  sourceImageData: ImageData,
  roi: NormalizedRect,
  options: DigitizeOptions = DEFAULT_DIGITIZE_OPTIONS
): ExtractedRawPiece[] {
  const imageData = options.enhanceImage
    ? enhancePatternImageData(sourceImageData, options.sharpenStrength ?? 1.2)
    : sourceImageData;
  const { width: fullW, height: fullH, data } = imageData;
  const rx0 = Math.max(0, Math.min(fullW - 4, Math.round(roi.x * fullW)));
  const ry0 = Math.max(0, Math.min(fullH - 4, Math.round(roi.y * fullH)));
  const rw = Math.max(4, Math.min(fullW - rx0, Math.round(roi.w * fullW)));
  const rh = Math.max(4, Math.min(fullH - ry0, Math.round(roi.h * fullH)));

  // 1. Auto-detect background RGB from ROI border pixels (skip pure black scanner margins)
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const sampleBorder = (gx: number, gy: number) => {
    const idx = (gy * fullW + gx) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    if (r + g + b > 60) {
      borderR.push(r);
      borderG.push(g);
      borderB.push(b);
    }
  };
  for (let x = rx0; x < rx0 + rw; x += 2) {
    sampleBorder(x, ry0);
    sampleBorder(x, ry0 + rh - 1);
  }
  for (let y = ry0; y < ry0 + rh; y += 2) {
    sampleBorder(rx0, y);
    sampleBorder(rx0 + rw - 1, y);
  }
  const bgR = medianNumber(borderR);
  const bgG = medianNumber(borderG);
  const bgB = medianNumber(borderB);

  // 2. Build foreground binary mask inside ROI
  const rawMask = new Uint8Array(rw * rh);
  const threshSq = Math.max(8, options.threshold) ** 2;
  for (let y = 0; y < rh; y++) {
    const gy = ry0 + y;
    const row = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = (gy * fullW + (rx0 + x)) * 4;
      const dr = data[idx] - bgR;
      const dg = data[idx + 1] - bgG;
      const db = data[idx + 2] - bgB;
      const distSq = dr * dr + dg * dg + db * db;
      let isFg = distSq > threshSq;
      if (options.invertMask) isFg = !isFg;
      rawMask[row + x] = isFg ? 1 : 0;
    }
  }

  // 3. Smart dashed-outline bridging (morphological closing)
  // Bridges dashed cut lines (e.g. outer hem allowance lines with 2-3px dash gaps) so exterior flood-fill
  // traces the TRUE outermost cut hem instead of leaking into inner seam lines!
  const closeR = Math.max(0, Math.min(4, Math.round(options.closeGapPx)));
  const closedMask =
    closeR > 0 ? erodeMask(dilateMask(rawMask, rw, rh, closeR), rw, rh, closeR) : rawMask;

  // 4. Exterior flood-fill on padded (rw+2) x (rh+2) grid to solidify interior of EVERY piece!
  const pw = rw + 2;
  const ph = rh + 2;
  const extBg = new Uint8Array(pw * ph);
  const queue = new Int32Array(pw * ph);
  let qHead = 0;
  let qTail = 0;
  extBg[0] = 1;
  queue[qTail++] = 0;

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % pw;
    const cy = (cur - cx) / pw;
    const neighbors = [
      [cx - 1, cy],
      [cx + 1, cy],
      [cx, cy - 1],
      [cx, cy + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
      const nIdx = ny * pw + nx;
      if (extBg[nIdx]) continue;
      const isInteriorFg =
        nx >= 1 && nx <= rw && ny >= 1 && ny <= rh && closedMask[(ny - 1) * rw + (nx - 1)] === 1;
      if (!isInteriorFg) {
        extBg[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
  }

  const solidRaw = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      solidRaw[y * rw + x] = extBg[(y + 1) * pw + (x + 1)] ? 0 : 1;
    }
  }
  const solid = options.cleanSpurs
    ? (() => {
        const opened = dilateMask(erodeMask(solidRaw, rw, rh, 1), rw, rh, 1);
        const out = new Uint8Array(rw * rh);
        for (let i = 0; i < rw * rh; i++) {
          out[i] = solidRaw[i] && opened[i] ? 1 : 0;
        }
        return out;
      })()
    : solidRaw;

  // 4B. Rasterize user-drawn Knife Split barrier lines cleanly into `solid` (3px barrier splits touching pieces!)
  if (options.knifeCuts && options.knifeCuts.length > 0) {
    for (const cut of options.knifeCuts) {
      const ax = cut.a.x - rx0;
      const ay = cut.a.y - ry0;
      const bx = cut.b.x - rx0;
      const by = cut.b.y - ry0;
      const dist = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(2, Math.ceil(dist * 2));
      for (let s = 0; s <= steps; s++) {
        const px = Math.round(ax + ((bx - ax) * s) / steps);
        const py = Math.round(ay + ((by - ay) * s) / steps);
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const tx = px + ox;
            const ty = py + oy;
            if (tx >= 0 && tx < rw && ty >= 0 && ty < rh) {
              solid[ty * rw + tx] = 0;
            }
          }
        }
      }
    }
  }

  // 5. Marker-Controlled Watershed Separation (separates closely-spaced pieces like Yoke + Body WITHOUT shrinking!)
  const sepR = Math.max(0, Math.min(3, Math.round(options.separateGapPx ?? 0)));
  const seedMask = sepR > 0 ? erodeMask(solid, rw, rh, sepR) : solid;

  const labels = new Int32Array(rw * rh);
  const compQueue = new Int32Array(rw * rh);
  const minAreaPx = Math.max(80, Math.round(rw * rh * (options.minAreaPct / 100)));
  let nextLabel = 1;

  // Step 5A: Label disconnected seed cores cleanly
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const idx = y * rw + x;
      if (!seedMask[idx] || labels[idx] !== 0) continue;

      const lbl = nextLabel++;
      let head = 0;
      let tail = 0;
      labels[idx] = lbl;
      compQueue[tail++] = idx;

      while (head < tail) {
        const cur = compQueue[head++];
        const cx = cur % rw;
        const cy = (cur - cx) / rw;
        const nbs = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of nbs) {
          if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
          const nIdx = ny * rw + nx;
          if (seedMask[nIdx] && labels[nIdx] === 0) {
            labels[nIdx] = lbl;
            compQueue[tail++] = nIdx;
          }
        }
      }
    }
  }

  // Step 5B: Expand seed labels simultaneously (multi-source BFS) back into `solid` so exact piece boundaries are restored 100%!
  if (sepR > 0) {
    let qH = 0;
    let qT = 0;
    const expandQ = new Int32Array(rw * rh);
    for (let i = 0; i < rw * rh; i++) {
      if (labels[i] > 0) {
        expandQ[qT++] = i;
      }
    }
    while (qH < qT) {
      const cur = expandQ[qH++];
      const lbl = labels[cur];
      const cx = cur % rw;
      const cy = (cur - cx) / rw;
      const nbs = [
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy - 1],
        [cx, cy + 1],
      ];
      for (const [nx, ny] of nbs) {
        if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
        const nIdx = ny * rw + nx;
        if (solid[nIdx] && labels[nIdx] === 0) {
          labels[nIdx] = lbl;
          expandQ[qT++] = nIdx;
        }
      }
    }

    // Also recover thin strips (like narrow neck binding <= 2*sepR px tall) that eroded completely away!
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const idx = y * rw + x;
        if (!solid[idx] || labels[idx] !== 0) continue;
        const lbl = nextLabel++;
        let head = 0;
        let tail = 0;
        labels[idx] = lbl;
        compQueue[tail++] = idx;
        while (head < tail) {
          const cur = compQueue[head++];
          const cx = cur % rw;
          const cy = (cur - cx) / rw;
          const nbs = [
            [cx - 1, cy],
            [cx + 1, cy],
            [cx, cy - 1],
            [cx, cy + 1],
          ];
          for (const [nx, ny] of nbs) {
            if (nx < 0 || ny < 0 || nx >= rw || ny >= rh) continue;
            const nIdx = ny * rw + nx;
            if (solid[nIdx] && labels[nIdx] === 0) {
              labels[nIdx] = lbl;
              compQueue[tail++] = nIdx;
            }
          }
        }
      }
    }
  }

  // Step 5C: Collect exact stats per surviving label
  interface CompInfo {
    label: number;
    startX: number;
    startY: number;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    area: number;
  }
  const compMap = new Map<number, CompInfo>();
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const lbl = labels[y * rw + x];
      if (lbl === 0) continue;
      const existing = compMap.get(lbl);
      if (!existing) {
        compMap.set(lbl, {
          label: lbl,
          startX: x,
          startY: y,
          minX: x,
          minY: y,
          maxX: x,
          maxY: y,
          area: 1,
        });
      } else {
        existing.area++;
        if (x < existing.minX) existing.minX = x;
        if (x > existing.maxX) existing.maxX = x;
        if (y < existing.minY) existing.minY = y;
        if (y > existing.maxY) existing.maxY = y;
      }
    }
  }

  const comps: CompInfo[] = [];
  for (const c of compMap.values()) {
    const bw = c.maxX - c.minX + 1;
    const bh = c.maxY - c.minY + 1;
    const isThinEdgeBar =
      (c.minY <= 1 || c.maxY >= rh - 2) && bw > rw * 0.88 && bh < rh * 0.08;
    if (
      !isThinEdgeBar &&
      c.area >= minAreaPx &&
      c.area < rw * rh * 0.88 &&
      bw >= 8 &&
      bh >= 8
    ) {
      comps.push(c);
    }
  }

  // Sort pieces cleanly in reading order (rows top-to-bottom, then left-to-right)
  const rowBand = Math.max(24, rh * 0.14);
  comps.sort((a, b) => {
    const rowA = Math.floor(a.minY / rowBand);
    const rowB = Math.floor(b.minY / rowBand);
    if (rowA !== rowB) return rowA - rowB;
    return a.minX - b.minX;
  });

  // 6. Trace boundary + simplify + map back to full-image pixel coordinates
  const results: ExtractedRawPiece[] = [];
  comps.forEach((comp, idx) => {
    const rawBoundary = traceComponentBoundary(
      labels,
      rw,
      rh,
      comp.label,
      comp.startX,
      comp.startY
    );
    if (rawBoundary.length < 8) return;

    const simplified = simplifyClosedContour(rawBoundary, options.simplifyPx);
    if (simplified.length < 3) return;

    // Convert ROI-local pixel coords to full-image pixel coords
    const fullPoly = simplified.map((p) => ({
      x: roundCm(p.x + rx0, 2),
      y: roundCm(p.y + ry0, 2),
    }));
    const corners = detectCornerIndices(fullPoly, 138);
    const bbox = computeBoundingBoxFromPoints(fullPoly);

    // Heuristic smart naming by aspect ratio & size
    const aspect = bbox.width / Math.max(1, bbox.height);
    const defaultName =
      aspect > 3.2
        ? `Nẹp / Viền / Cạp #${idx + 1}`
        : aspect < 0.42
          ? `Thân quần / Dài #${idx + 1}`
          : `Mảnh rập #${idx + 1}`;

    const internalPathsPx =
      options.extractInternalLines !== false
        ? extractInternalPolylinesForComp(
            data,
            fullW,
            rx0,
            ry0,
            labels,
            rw,
            rh,
            comp,
            options.simplifyPx
          )
        : [];

    results.push({
      id: `img-piece-${idx + 1}`,
      code: `P-${String(idx + 1).padStart(2, "0")}`,
      name: defaultName,
      polygonPx: fullPoly,
      internalPathsPx,
      cornerIndices: corners,
      bboxPx: bbox,
      pixelArea: comp.area,
      enabled: true,
      cutQuantity: aspect > 3.2 ? 1 : 2,
      materialCode: "C",
      unfoldEdge: "none",
    });
  });

  return results;
}

/**
 * Unfold a 1/2-pattern polygon cleanly across its straight left (`minX`) or right (`maxX`) fold edge!
 */
function unfoldPolygonHorizontal(
  poly: Point2D[],
  edge: "left" | "right"
): Point2D[] {
  if (poly.length < 3) return poly;
  const bbox = computeBoundingBoxFromPoints(poly);
  const foldX = edge === "left" ? bbox.minX : bbox.maxX;
  const tol = Math.max(3, bbox.width * 0.045);

  // Identify fold-edge vertices lying close to foldX
  const isOnFold = (p: Point2D) => Math.abs(p.x - foldX) <= tol;
  const foldIndices: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    if (isOnFold(poly[i])) foldIndices.push(i);
  }
  if (foldIndices.length < 2) {
    // Fallback: mirror entire hull cleanly across foldX
    return poly;
  }

  // Find topmost & bottommost fold vertices
  let topIdx = foldIndices[0];
  let botIdx = foldIndices[0];
  for (const idx of foldIndices) {
    if (poly[idx].y < poly[topIdx].y) topIdx = idx;
    if (poly[idx].y > poly[botIdx].y) botIdx = idx;
  }

  // Walk the two arcs between topIdx and botIdx; pick the OUTER arc (not lying on foldX)
  const n = poly.length;
  const walkArc = (start: number, end: number): Point2D[] => {
    const pts: Point2D[] = [];
    let cur = start;
    for (let k = 0; k <= n; k++) {
      pts.push(poly[cur]);
      if (cur === end) break;
      cur = (cur + 1) % n;
    }
    return pts;
  };

  const arcFwd = walkArc(topIdx, botIdx);
  const arcRev = walkArc(botIdx, topIdx).reverse();
  const avgDist = (arc: Point2D[]) =>
    arc.reduce((s, p) => s + Math.abs(p.x - foldX), 0) / Math.max(1, arc.length);

  const outerArc = avgDist(arcFwd) >= avgDist(arcRev) ? arcFwd : arcRev;
  // Snap start & end cleanly onto foldX
  const cleanOuter = outerArc.map((p, i) =>
    i === 0 || i === outerArc.length - 1 ? pt(foldX, p.y) : p
  );
  const mirrored = cleanOuter
    .slice(1, -1)
    .reverse()
    .map((p) => pt(2 * foldX - p.x, p.y));

  return [...cleanOuter, ...mirrored];
}

function signedPolygonArea2(verts: Point2D[]): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return area2;
}

function ensureClockwiseWinding(verts: Point2D[]): Point2D[] {
  if (verts.length < 3) return verts;
  return signedPolygonArea2(verts) >= 0 ? [...verts] : [...verts].reverse();
}

/**
 * Clean micro-edges and near-collinear jags (< minEdgeMm) before offsetting so tiny raster steps
 * never invert normals or cause bow-tie loops during inward seam allowance offset!
 */
function cleanPolygonVertices(verts: Point2D[], minEdgeMm = 3.0): Point2D[] {
  let pts = ensureClockwiseWinding(verts);
  for (let pass = 0; pass < 3; pass++) {
    if (pts.length <= 4) break;
    const next: Point2D[] = [];
    for (let i = 0; i < pts.length; i++) {
      const prev = next.length > 0 ? next[next.length - 1] : pts[pts.length - 1];
      const curr = pts[i];
      const nxt = pts[(i + 1) % pts.length];
      const dPrev = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      if (dPrev < minEdgeMm * 0.65 && next.length > 0) continue;

      // Drop nearly collinear micro-steps (> 173 deg) when both flanking edges are short
      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = nxt.x - curr.x;
      const v2y = nxt.y - curr.y;
      const l1 = Math.hypot(v1x, v1y);
      const l2 = Math.hypot(v2x, v2y);
      if (l1 > 1e-4 && l2 > 1e-4) {
        const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
        const angleDeg = (Math.acos(dot) * 180) / Math.PI;
        if (angleDeg > 173 && Math.min(l1, l2) < minEdgeMm * 3) {
          continue;
        }
      }
      next.push(curr);
    }
    if (
      next.length > 3 &&
      Math.hypot(
        next[0].x - next[next.length - 1].x,
        next[0].y - next[next.length - 1].y
      ) <
        minEdgeMm * 0.65
    ) {
      next.pop();
    }
    if (next.length === pts.length || next.length < 3) break;
    pts = next;
  }
  return pts;
}

function segmentIntersectionStrict(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): Point2D | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const qpX = c.x - a.x;
  const qpY = c.y - a.y;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  if (t > 1e-4 && t < 1 - 1e-4 && u > 1e-4 && u < 1 - 1e-4) {
    return pt(a.x + t * rX, a.y + t * rY);
  }
  return null;
}

/**
 * Remove every self-intersection bow-tie loop from a closed polygon (keeps the larger main contour!).
 * Eliminates Gerber/Optitex "SWAP BỊ LỖI" twisted corner loops 100%!
 */
function removePolygonSelfIntersections(poly: Point2D[]): Point2D[] {
  let pts = [...poly];
  for (let iter = 0; iter < 24; iter++) {
    const n = pts.length;
    if (n < 4) break;
    let found = false;
    for (let i = 0; i < n && !found; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue; // adjacent wrap-around edges
        const c = pts[j];
        const d = pts[(j + 1) % n];
        const inter = segmentIntersectionStrict(a, b, c, d);
        if (!inter) continue;

        // Split into 2 closed sub-loops at intersection point and keep the larger area main body!
        const loopA: Point2D[] = [inter, ...pts.slice(i + 1, j + 1)];
        const loopB: Point2D[] = [inter, ...pts.slice(j + 1), ...pts.slice(0, i + 1)];
        const areaA = Math.abs(signedPolygonArea2(loopA));
        const areaB = Math.abs(signedPolygonArea2(loopB));
        pts = areaA >= areaB ? loopA : loopB;
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  return ensureClockwiseWinding(pts);
}

/**
 * Find closest point on a closed polygon boundary to target point `q`.
 */
function closestPointOnPolygon(poly: Point2D[], q: Point2D): Point2D {
  let best = poly[0];
  let bestD2 = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t =
      lenSq < 1e-9
        ? 0
        : Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / lenSq));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    const d2 = (q.x - px) ** 2 + (q.y - py) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = pt(px, py);
    }
  }
  return best;
}

/**
 * Exact loop-free miter offset (+offsetMm = outward, -offsetMm = inward):
 * 1. Cleans micro-edges and ensures consistent winding.
 * 2. Prevents miter spikes on shallow curves / acute corners.
 * 3. Collapses inverted edges where inward offset exceeds local width.
 * 4. Snips all self-intersection bow-tie loops so Gerber/Optitex SWAP works 100% cleanly!
 */
function offsetClosedPolygonSafe(verts: Point2D[], offsetMm: number): Point2D[] {
  const cleaned = cleanPolygonVertices(verts, 2.5);
  const n = cleaned.length;
  if (n < 3 || Math.abs(offsetMm) < 0.05) return cleaned;

  const sign = signedPolygonArea2(cleaned) >= 0 ? 1 : -1;

  const shiftedLines: Array<{
    p: Point2D;
    d: Point2D;
    u: Point2D;
    nrm: Point2D;
    len: number;
  }> = [];
  for (let i = 0; i < n; i++) {
    const a = cleaned[i];
    const b = cleaned[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const nx = sign * uy;
    const ny = -sign * ux;
    shiftedLines.push({
      p: { x: a.x + nx * offsetMm, y: a.y + ny * offsetMm },
      d: { x: dx, y: dy },
      u: { x: ux, y: uy },
      nrm: { x: nx, y: ny },
      len,
    });
  }

  const maxMiterDist = Math.abs(offsetMm) * 1.9;
  const rawOut: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = shiftedLines[(i - 1 + n) % n];
    const l2 = shiftedLines[i];
    const sinTheta = l1.u.x * l2.u.y - l1.u.y * l2.u.x;
    if (Math.abs(sinTheta) < 0.08) {
      // Nearly collinear: average outward/inward normal smoothly (zero miter shooting!)
      const nx = (l1.nrm.x + l2.nrm.x) * 0.5;
      const ny = (l1.nrm.y + l2.nrm.y) * 0.5;
      const nl = Math.hypot(nx, ny) || 1;
      rawOut.push(
        pt(
          cleaned[i].x + (nx / nl) * offsetMm,
          cleaned[i].y + (ny / nl) * offsetMm
        )
      );
      continue;
    }

    const det = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
    const t =
      ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / det;
    const ix = l1.p.x + t * l1.d.x;
    const iy = l1.p.y + t * l1.d.y;
    const dist = Math.hypot(ix - cleaned[i].x, iy - cleaned[i].y);
    if (dist <= maxMiterDist) {
      rawOut.push(pt(ix, iy));
    } else {
      const vx = ix - cleaned[i].x;
      const vy = iy - cleaned[i].y;
      const scale = maxMiterDist / (dist || 1);
      rawOut.push(pt(cleaned[i].x + vx * scale, cleaned[i].y + vy * scale));
    }
  }

  // Collapse any edges whose direction reversed relative to the source edge (typical bow-tie trigger!)
  let working = rawOut;
  let origRefs = cleaned;
  for (let pass = 0; pass < 6; pass++) {
    const m = working.length;
    if (m <= 3) break;
    let invertedIdx = -1;
    for (let i = 0; i < m; i++) {
      const a = working[i];
      const b = working[(i + 1) % m];
      const oa = origRefs[i];
      const ob = origRefs[(i + 1) % m];
      const dot = (b.x - a.x) * (ob.x - oa.x) + (b.y - a.y) * (ob.y - oa.y);
      if (dot <= 0) {
        invertedIdx = i;
        break;
      }
    }
    if (invertedIdx === -1) break;
    const nextIdx = (invertedIdx + 1) % m;
    const mid = pt(
      (working[invertedIdx].x + working[nextIdx].x) * 0.5,
      (working[invertedIdx].y + working[nextIdx].y) * 0.5
    );
    const midOrig = pt(
      (origRefs[invertedIdx].x + origRefs[nextIdx].x) * 0.5,
      (origRefs[invertedIdx].y + origRefs[nextIdx].y) * 0.5
    );
    const nextW: Point2D[] = [];
    const nextO: Point2D[] = [];
    for (let i = 0; i < m; i++) {
      if (i === invertedIdx) {
        nextW.push(mid);
        nextO.push(midOrig);
      } else if (i !== nextIdx) {
        nextW.push(working[i]);
        nextO.push(origRefs[i]);
      }
    }
    working = nextW;
    origRefs = nextO;
  }

  // Final guaranteed self-intersection loop removal + micro-edge cleanup
  const noLoops = removePolygonSelfIntersections(working);
  return cleanPolygonVertices(noLoops, 2.0);
}

/**
 * Convert a closed vertex ring into a corner-preserving C1 smooth VectorPath (Lines at corners, Cubic Beziers on curves!).
 * Accepts `fixedCornerIndices` computed ONCE on Base Size so S, M, L, XL share 100% identical curve/corner topology!
 */
function closedPolygonToVectorPath(
  id: string,
  kind: "cut" | "sew",
  verts: Point2D[],
  smoothCurves: boolean,
  fixedCornerIndices?: number[]
): VectorPath {
  const n = verts.length;
  if (n < 3) {
    return { id, kind, closed: true, segments: [] };
  }

  if (!smoothCurves) {
    return {
      id,
      kind,
      closed: true,
      segments: [
        { type: "M", to: verts[0] },
        ...verts.slice(1).map((v) => ({ type: "L" as const, to: v })),
        { type: "Z" },
      ],
    };
  }

  const corners = (
    fixedCornerIndices ?? detectCornerIndices(verts, 148)
  ).filter((idx) => idx >= 0 && idx < n);
  // If no sharp corners (e.g. oval/circle), wrap smoothly all the way around
  if (corners.length === 0) {
    const chain = [...verts, verts[0]];
    return {
      id,
      kind,
      closed: true,
      segments: [
        { type: "M", to: verts[0] },
        ...catmullRomChainToBeziers(chain, 0.28),
        { type: "Z" },
      ],
    };
  }

  // Walk from each sharp corner to the next sharp corner, fairing intermediate curve vertices via C1 Catmull-Rom!
  const segments: PathSegment[] = [{ type: "M", to: verts[corners[0]] }];
  for (let c = 0; c < corners.length; c++) {
    const startIdx = corners[c];
    const endIdx = corners[(c + 1) % corners.length];
    const chain: Point2D[] = [];
    let cur = startIdx;
    for (let step = 0; step <= n; step++) {
      chain.push(verts[cur]);
      if (cur === endIdx && step > 0) break;
      cur = (cur + 1) % n;
    }
    if (chain.length === 2) {
      segments.push({ type: "L", to: chain[1] });
    } else {
      segments.push(...catmullRomChainToBeziers(chain, 0.28));
    }
  }
  segments.push({ type: "Z" });

  return { id, kind, closed: true, segments };
}

function approxPolygonAreaMm2(verts: Point2D[]): number {
  let a = 0;
  for (let i = 0; i < verts.length; i++) {
    const p1 = verts[i];
    const p2 = verts[(i + 1) % verts.length];
    a += p1.x * p2.y - p2.x * p1.y;
  }
  return roundMm(Math.abs(a) / 2);
}

/**
 * Build a complete 1:1 Studio-ready `NestedGradingResult` (S – M – L – XL) from extracted 2D image pieces!
 * Works natively with CadCanvas, MarkerModal (Giác sơ đồ + PLT/HPGL), ExportModal (DXF/PLT/PDF A0/A4/ZIP) & WorkOrderModal!
 */
export function buildDigitizedGradingResult(
  rawPieces: ExtractedRawPiece[],
  cfg: DigitizerBuildConfig
): NestedGradingResult {
  const activePieces = rawPieces.filter((p) => p.enabled);
  const saMm = roundMm(Math.max(0, cfg.seamAllowanceCm * 10));
  const mmPerPx = Math.max(0.05, cfg.mmPerPixel);
  const sizeIndex: Record<SizeCode, number> = { S: 0, M: 1, L: 2, XL: 3 };
  const baseIdx = sizeIndex[cfg.baseSize];

  // First build each piece in exact 1:1 mm dimensions, then neatly pack into clean Studio rows
  // with generous 110 mm spacing so S-M-L-XL nested grading rings NEVER collide!
  interface PreparedPiece {
    raw: ExtractedRawPiece;
    baseCutMm: Point2D[];
    baseSewMm: Point2D[];
    /** Per-vertex anchor on `baseCutMm` + exact perpendicular offset vector so ALL graded sizes keep constant SA & 0 loops! */
    sewAnchors: Array<{ anchor: Point2D; offsetVec: Point2D }>;
    baseInternalsMm: Point2D[][];
    /** Frozen corner indices for Cut & Sew independently so Gerber/Optitex SWAP stays 100% consistent across S–XL! */
    baseCutCorners: number[];
    baseSewCorners: number[];
    centroidMm: Point2D;
    widthMm: number;
    heightMm: number;
    grainHorizontal: boolean;
  }

  const normalizedLocal = activePieces.map((raw) => {
    const rawB = computeBoundingBoxFromPoints(raw.polygonPx);
    let polyMm = raw.polygonPx.map((p) =>
      pt((p.x - rawB.minX) * mmPerPx, (p.y - rawB.minY) * mmPerPx)
    );
    const internalsLocalMm = (raw.internalPathsPx ?? [])
      .filter((line) => line.length >= 2)
      .map((line) =>
        line.map((p) =>
          pt((p.x - rawB.minX) * mmPerPx, (p.y - rawB.minY) * mmPerPx)
        )
      );
    if (raw.unfoldEdge !== "none") {
      polyMm = unfoldPolygonHorizontal(polyMm, raw.unfoldEdge);
    }
    const localB = computeBoundingBoxFromPoints(polyMm);
    polyMm = polyMm.map((q) => pt(q.x - localB.minX, q.y - localB.minY));
    const shiftedInternals = internalsLocalMm.map((line) =>
      line.map((q) => pt(q.x - localB.minX, q.y - localB.minY))
    );
    return {
      raw,
      polyMm,
      internalsMm: shiftedInternals,
      w: Math.max(10, localB.width),
      h: Math.max(10, localB.height),
    };
  });

  // Pack cleanly into balanced Studio rows (~1450 mm target row width, 120 mm X/Y clearance!)
  const gapX = 120;
  const gapY = 140;
  const maxRowW = Math.max(
    1450,
    normalizedLocal.reduce((m, it) => Math.max(m, it.w), 600) * 2.2
  );
  let cursorX = 0;
  let cursorY = 0;
  let rowMaxH = 0;

  const prepared: PreparedPiece[] = [];
  for (const item of normalizedLocal) {
    if (cursorX > 0 && cursorX + item.w > maxRowW) {
      cursorX = 0;
      cursorY += rowMaxH + gapY;
      rowMaxH = 0;
    }
    const placedRaw = cleanPolygonVertices(
      item.polyMm.map((q) => pt(q.x + cursorX, q.y + cursorY)),
      2.5
    );
    const placedInternals = item.internalsMm.map((line) =>
      line.map((q) => pt(q.x + cursorX, q.y + cursorY))
    );
    let baseCutMm: Point2D[];
    let baseSewMm: Point2D[];
    if (cfg.imageIncludesSeamAllowance) {
      baseCutMm = placedRaw;
      baseSewMm = saMm > 0 ? offsetClosedPolygonSafe(placedRaw, -saMm) : placedRaw;
    } else {
      baseSewMm = placedRaw;
      baseCutMm = saMm > 0 ? offsetClosedPolygonSafe(placedRaw, saMm) : placedRaw;
    }

    const sewAnchors = baseSewMm.map((sv) => {
      const anchor = closestPointOnPolygon(baseCutMm, sv);
      return {
        anchor,
        offsetVec: pt(sv.x - anchor.x, sv.y - anchor.y),
      };
    });

    const bbox = computeBoundingBoxFromPoints(baseCutMm);
    const centroidMm = pt(
      (bbox.minX + bbox.maxX) / 2,
      (bbox.minY + bbox.maxY) / 2
    );
    prepared.push({
      raw: item.raw,
      baseCutMm,
      baseSewMm,
      sewAnchors,
      baseInternalsMm: placedInternals,
      baseCutCorners: detectCornerIndices(baseCutMm, 148),
      baseSewCorners: detectCornerIndices(baseSewMm, 148),
      centroidMm,
      widthMm: item.w,
      heightMm: item.h,
      grainHorizontal: item.w > item.h * 2.2,
    });
    cursorX += item.w + gapX;
    if (item.h > rowMaxH) rowMaxH = item.h;
  }

  // Build frozen grainlines from Base Size so all nested S-M-L-XL sizes stay locked concentrically!
  const fixedGrainlines: Record<string, { start: Point2D; end: Point2D }> = {};
  for (const prep of prepared) {
    const cx = prep.centroidMm.x;
    const cy = prep.centroidMm.y;
    if (prep.grainHorizontal) {
      const span = Math.min(prep.widthMm * 0.34, 180);
      fixedGrainlines[prep.raw.id] = {
        start: pt(cx - span, cy),
        end: pt(cx + span, cy),
      };
    } else {
      const span = Math.min(prep.heightMm * 0.32, 220);
      fixedGrainlines[prep.raw.id] = {
        start: pt(cx, cy - span),
        end: pt(cx, cy + span),
      };
    }
  }

  const entries: GradedSizeEntry[] = SIZE_DEFINITIONS.map((def) => {
    const step = sizeIndex[def.code] - baseIdx;
    const deltaWmm = step * cfg.gradeStepWidthCm * 10;
    const deltaHmm = step * cfg.gradeStepLengthCm * 10;

    const pieces: PatternPiece[] = prepared.map((prep) => {
      const scaleX = Math.max(0.65, (prep.widthMm + deltaWmm) / prep.widthMm);
      const scaleY = Math.max(0.7, (prep.heightMm + deltaHmm) / prep.heightMm);

      const cutVerts = prep.baseCutMm.map((v) =>
        pt(
          prep.centroidMm.x + (v.x - prep.centroidMm.x) * scaleX,
          prep.centroidMm.y + (v.y - prep.centroidMm.y) * scaleY
        )
      );
      const sewVerts =
        saMm > 0
          ? prep.sewAnchors.map(({ anchor, offsetVec }) =>
              pt(
                prep.centroidMm.x +
                  (anchor.x - prep.centroidMm.x) * scaleX +
                  offsetVec.x,
                prep.centroidMm.y +
                  (anchor.y - prep.centroidMm.y) * scaleY +
                  offsetVec.y
              )
            )
          : cutVerts;

      const sewPath = closedPolygonToVectorPath(
        `${prep.raw.id}-sew`,
        "sew",
        sewVerts,
        cfg.smoothCurves,
        prep.baseSewCorners
      );
      const cutPath = closedPolygonToVectorPath(
        `${prep.raw.id}-cut`,
        "cut",
        cutVerts,
        cfg.smoothCurves,
        prep.baseCutCorners
      );

      const bbox = computePathsBoundingBox([cutPath]);
      const corners = prep.baseSewCorners;
      const keyPtsIdx =
        corners.length >= 2
          ? corners.slice(0, 4)
          : [0, Math.floor(sewVerts.length / 3), Math.floor((sewVerts.length * 2) / 3)];
      const keyPoints = keyPtsIdx.map((vi, k) => ({
        id: `${prep.raw.id}-kp-${k + 1}`,
        code: `${prep.raw.code.replace(/[^A-Z0-9]/g, "")}-${k + 1}`,
        label: `Điểm góc #${k + 1} (${prep.raw.name})`,
        point: sewVerts[vi] ?? sewVerts[0],
      }));

      // Top-mid registration notch
      const topNotchPt = pt((bbox.minX + bbox.maxX) / 2, bbox.minY);
      const notches: Notch[] = [
        {
          id: `${prep.raw.id}-n-top`,
          point: pt(topNotchPt.x, topNotchPt.y + saMm),
          cutPoint: topNotchPt,
          angle: Math.PI / 2,
          depth: 4,
          style: "slit",
          label: "Dấu bấm định vị đỉnh mảnh",
        },
      ];

      const matMap: Record<FabricMaterialCode, "self" | "lining" | "interfacing"> = {
        C: "self",
        L: "lining",
        T: "interfacing",
        P: "self",
      };

      const internalPaths: VectorPath[] = prep.baseInternalsMm
        .filter((line) => line.length >= 2)
        .map((line, lIdx) => {
          const gradedLine = line.map((v) =>
            pt(
              prep.centroidMm.x + (v.x - prep.centroidMm.x) * scaleX,
              prep.centroidMm.y + (v.y - prep.centroidMm.y) * scaleY
            )
          );
          return {
            id: `${prep.raw.id}-int-${lIdx + 1}`,
            kind: "internal" as const,
            closed: false,
            label: `Đường nội vi #${lIdx + 1}`,
            segments: [
              { type: "M" as const, to: gradedLine[0] },
              ...gradedLine.slice(1).map((to) => ({ type: "L" as const, to })),
            ],
          };
        });

      const g = fixedGrainlines[prep.raw.id];

      return {
        id: prep.raw.id,
        code: prep.raw.code,
        name: prep.raw.name,
        englishName: `${cfg.styleCode} Digitized Piece`,
        cutQuantity: prep.raw.cutQuantity,
        cutNote: `Cắt ×${prep.raw.cutQuantity} (Phóng từ ảnh 1:1)`,
        material: matMap[prep.raw.materialCode],
        materialCode: prep.raw.materialCode,
        fabricGroup:
          prep.raw.materialCode === "C"
            ? "Vải chính (C)"
            : prep.raw.materialCode === "L"
              ? "Vải lót (L)"
              : prep.raw.materialCode === "T"
                ? "Keo dựng (T)"
                : "Vải phối (P)",
        sewPaths: [sewPath],
        cutPaths: [cutPath],
        internalPaths,
        notches,
        grainline: {
          start: g.start,
          end: g.end,
          label: prep.grainHorizontal ? "Canh sợi ngang" : "Canh sợi dọc",
        },
        dimensions: [
          {
            id: `${prep.raw.id}-dim-h`,
            from: pt(bbox.maxX, bbox.minY),
            to: pt(bbox.maxX, bbox.maxY),
            label: `${roundCm(bbox.height / 10, 1)} cm`,
            kind: "linear",
            offsetMm: 22,
          },
        ],
        labelAnchor: prep.centroidMm,
        keyPoints,
        bbox,
        metrics: {
          widthMm: bbox.width,
          heightMm: bbox.height,
          perimeterMm: computePathPerimeter(cutPath),
          sewPerimeterMm: computePathPerimeter(sewPath),
          areaMm2: approxPolygonAreaMm2(cutVerts),
        },
      };
    });

    const bbox = mergeBoundingBoxes(pieces.map((pc) => pc.bbox));
    const totalCutPieces = pieces.reduce((acc, pc) => acc + pc.cutQuantity, 0);
    const totalAreaM2 = roundCm(
      pieces.reduce((acc, pc) => acc + pc.metrics.areaMm2 * pc.cutQuantity, 0) /
        1_000_000,
      3
    );
    const maxPieceH = pieces.reduce((m, pc) => Math.max(m, pc.metrics.heightMm), 0);
    const maxPieceW = pieces.reduce((m, pc) => Math.max(m, pc.metrics.widthMm), 0);

    const formulas: FormulaItem[] = [
      {
        id: "img-scale",
        symbol: "Tỷ lệ 1:1",
        label: "Hệ số phóng chuẩn từ ảnh 2D sang kích thước thật",
        expression: "mm / pixel",
        substitution: `${mmPerPx.toFixed(3)} mm/px (${(mmPerPx / 10).toFixed(4)} cm/px)`,
        valueCm: roundCm(mmPerPx / 10, 4),
        valueMm: roundMm(mmPerPx),
        displayValue: `${mmPerPx.toFixed(3)} mm/px`,
      },
      {
        id: "img-count",
        symbol: "Số mảnh",
        label: "Tổng số mảnh vector đã tách & phóng 1:1",
        expression: "Mảnh tách / Tổng mảnh cắt",
        substitution: `${pieces.length} mẫu rập • ${totalCutPieces} mảnh cắt`,
        valueCm: pieces.length,
        valueMm: totalCutPieces,
        displayValue: `${pieces.length} mẫu (×${totalCutPieces} mảnh)`,
      },
      {
        id: "img-max-dim",
        symbol: "Mảnh lớn nhất",
        label: "Kích thước bao tối đa sau khi phóng 1:1",
        expression: "Max(W) × Max(H)",
        substitution: `${roundCm(maxPieceW / 10, 1)} × ${roundCm(maxPieceH / 10, 1)} cm`,
        valueCm: roundCm(maxPieceH / 10, 1),
        valueMm: roundMm(maxPieceH),
        displayValue: `${roundCm(maxPieceW / 10, 1)} × ${roundCm(maxPieceH / 10, 1)} cm`,
      },
    ];

    const geometry: PatternGeometryResult = {
      pieces,
      formulas,
      warnings: [],
      bbox,
      summary: {
        totalCutPieces,
        estimatedFabricWidthCm: 150,
        estimatedFabricLengthCm: roundCm((totalAreaM2 / 1.44) * 1.18 * 100, 1),
        totalAreaM2,
        metadata: {
          styleCode: cfg.styleCode,
          source: "image-digitizer",
        },
      },
    };

    const dummyParams: ParamValues = {
      seamAllowance: cfg.seamAllowanceCm,
    };

    return {
      size: def.code,
      isBase: def.code === cfg.baseSize,
      color: def.color,
      params: dummyParams,
      measurements: {
        waistCm: roundCm(maxPieceW / 10, 1),
        effectiveWaistCm: roundCm(maxPieceW / 10, 1),
        skirtLengthCm: roundCm(maxPieceH / 10, 1),
        rWaistCm: roundCm(maxPieceW / 10, 1),
        rWaistMm: roundMm(maxPieceW),
        rHemCm: roundCm(maxPieceH / 10, 1),
        rHemMm: roundMm(maxPieceH),
        deltaRWaistMm: roundMm(deltaWmm),
        deltaRHemMm: roundMm(deltaHmm),
        pieceArcWaistCm: roundCm(maxPieceW / 10, 1),
        pieceArcHemCm: roundCm(maxPieceH / 10, 1),
      },
      geometry,
    };
  });

  // Build Key-Point Grading Table
  const baseEntry = entries.find((e) => e.isBase) ?? entries[1];
  const pointTable: PointGradingRow[] = [];
  for (const basePiece of baseEntry.geometry.pieces.slice(0, 6)) {
    for (const kp of basePiece.keyPoints.slice(0, 3)) {
      const bySize = {} as PointGradingRow["bySize"];
      for (const entry of entries) {
        const mp = entry.geometry.pieces.find((p) => p.id === basePiece.id);
        const mkp = mp?.keyPoints.find((k) => k.id === kp.id);
        const ptVal = mkp?.point ?? kp.point;
        bySize[entry.size] = {
          x: roundMm(ptVal.x),
          y: roundMm(ptVal.y),
          dx: roundMm(ptVal.x - kp.point.x),
          dy: roundMm(ptVal.y - kp.point.y),
        };
      }
      pointTable.push({
        pieceId: basePiece.id,
        pieceName: basePiece.name,
        pointCode: kp.code,
        pointLabel: kp.label,
        bySize,
      });
    }
  }

  return {
    baseSize: cfg.baseSize,
    sizes: SIZE_DEFINITIONS.map((d) => d.code),
    entries,
    pointTable,
    combinedBbox: mergeBoundingBoxes(entries.map((e) => e.geometry.bbox)),
  };
}
