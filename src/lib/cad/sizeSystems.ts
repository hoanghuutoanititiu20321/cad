/**
 * Flexible Garment Size System & Universal Custom-Size Grading Engine
 * Supports:
 * - Alpha Standard: S, M, L, XL
 * - Alpha Extended (Đầm/Váy/Áo): 2XS, XS, S, M, L, XL, 2XL, 3XL, 4XL, 5XL, 6XL
 * - Trouser Numeric (Quần số): 25..38
 * - US Export Dual (e.g. KC9130M): 0/23, 1/24, 3/25, 5/26, 7/27, 9/28, 11/29
 * - US Export Odd (e.g. WV9426LTD): 1, 3, 5, 7, 9, 11, 13
 * - Kids Numeric (Trẻ em): 1..18
 * - Arbitrary user-typed custom sizes ("thích gì nhập đấy")!
 */

import {
  computePathPerimeter,
  computePathsBoundingBox,
  mergeBoundingBoxes,
  pt,
  roundCm,
  roundMm,
} from "./math";
import type {
  GradedSizeEntry,
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
  PathSegment,
  PatternGeometryResult,
  PatternPiece,
  PatternTemplate,
  Point2D,
  SizeCode,
  VectorPath,
} from "./types";

export type SizeSystemKind = "alpha" | "numeric" | "custom";

export interface SizeSystemPreset {
  id: string;
  label: string;
  shortLabel: string;
  kind: SizeSystemKind;
  sizes: SizeCode[];
  defaultBase: SizeCode;
  description: string;
}

export const SIZE_SYSTEM_PRESETS: SizeSystemPreset[] = [
  {
    id: "alpha-std",
    label: "Chữ chuẩn (S – XL)",
    shortLabel: "S – XL",
    kind: "alpha",
    sizes: ["S", "M", "L", "XL"],
    defaultBase: "M",
    description: "4 size chữ tiêu chuẩn phổ biến",
  },
  {
    id: "alpha-ext",
    label: "Đầm / Áo mở rộng (2XS – 6XL)",
    shortLabel: "2XS – 6XL",
    kind: "alpha",
    sizes: ["2XS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL"],
    defaultBase: "M",
    description: "Hàng chợ / shop mở rộng đầy đủ 2XS đến 6XL",
  },
  {
    id: "jean-num",
    label: "Quần Jean / Tây số (25 – 38)",
    shortLabel: "25 – 38",
    kind: "numeric",
    sizes: ["25", "26", "27", "28", "29", "30", "31", "32", "34", "36", "38"],
    defaultBase: "28",
    description: "Size quần số phổ biến 26–32 và mở rộng 25–38",
  },
  {
    id: "us-dual",
    label: "Quần xuất Mỹ kép (0/23 – 11/29)",
    shortLabel: "0/23 – 11/29",
    kind: "numeric",
    sizes: ["0/23", "1/24", "3/25", "5/26", "7/27", "9/28", "11/29"],
    defaultBase: "5/26",
    description: "Đơn hàng xuất khẩu Mỹ dạng kép (VD: KC9130M)",
  },
  {
    id: "us-odd",
    label: "Quần xuất Mỹ lẻ (1 – 13)",
    shortLabel: "1 – 13",
    kind: "numeric",
    sizes: ["1", "3", "5", "7", "9", "11", "13"],
    defaultBase: "7",
    description: "Đơn hàng xuất khẩu Mỹ size lẻ (VD: WV9426LTD)",
  },
  {
    id: "kids-num",
    label: "Hàng trẻ em (1 – 18)",
    shortLabel: "Trẻ em 1–18",
    kind: "numeric",
    sizes: ["1", "2", "4", "6", "8", "10", "12", "14", "16", "18"],
    defaultBase: "8",
    description: "Dải size quần áo trẻ em 1–18",
  },
];

export const SIZE_COLOR_PALETTE = [
  "#059669", // Emerald
  "#4F46E5", // Royal Indigo
  "#D97706", // Amber
  "#E11D48", // Rose
  "#7C3AED", // Violet
  "#0284C7", // Sky
  "#EA580C", // Orange
  "#DB2777", // Pink
  "#0D9488", // Teal
  "#65A30D", // Lime
  "#2563EB", // Blue
  "#DC2626", // Red
];

export function getSizeColor(size: SizeCode, index: number): string {
  if (size === "S") return "#059669";
  if (size === "M") return "#4F46E5";
  if (size === "L") return "#D97706";
  if (size === "XL") return "#E11D48";
  return SIZE_COLOR_PALETTE[Math.abs(index) % SIZE_COLOR_PALETTE.length];
}

/**
 * Parse a free-form user size string like "26, 27, 28, 29, 30" or "2XS XS S M L XL 2XL"
 * into clean, unique ordered size codes.
 */
export function parseCustomSizeList(raw: string): SizeCode[] {
  const tokens = raw
    .split(/[,;\n\r\t|]+|\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 12);
  const seen = new Set<string>();
  const out: SizeCode[] = [];
  for (const t of tokens) {
    if (!seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

function isStandardFourSizes(sizes: SizeCode[]): boolean {
  return (
    sizes.length === 4 &&
    sizes[0] === "S" &&
    sizes[1] === "M" &&
    sizes[2] === "L" &&
    sizes[3] === "XL"
  );
}

/**
 * Linearly extrapolate a VectorPath between Base (step 0) and Step+1 geometry for arbitrary delta!
 */
function extrapolateVectorPath(
  basePath: VectorPath,
  nextPath: VectorPath | undefined,
  delta: number
): VectorPath {
  if (!nextPath || nextPath.segments.length !== basePath.segments.length || delta === 0) {
    return basePath;
  }
  const interpPt = (a: Point2D, b: Point2D): Point2D =>
    pt(roundMm(a.x + (b.x - a.x) * delta), roundMm(a.y + (b.y - a.y) * delta));

  const segs: PathSegment[] = basePath.segments.map((seg, i) => {
    const nSeg = nextPath.segments[i];
    if (!nSeg || nSeg.type !== seg.type) return seg;
    if (seg.type === "M" && nSeg.type === "M") {
      return { type: "M", to: interpPt(seg.to, nSeg.to) };
    }
    if (seg.type === "L" && nSeg.type === "L") {
      return { type: "L", to: interpPt(seg.to, nSeg.to) };
    }
    if (seg.type === "C" && nSeg.type === "C") {
      return {
        type: "C",
        cp1: interpPt(seg.cp1, nSeg.cp1),
        cp2: interpPt(seg.cp2, nSeg.cp2),
        to: interpPt(seg.to, nSeg.to),
      };
    }
    if (seg.type === "A" && nSeg.type === "A") {
      return {
        ...seg,
        rx: roundMm(Math.max(5, seg.rx + (nSeg.rx - seg.rx) * delta)),
        ry: roundMm(Math.max(5, seg.ry + (nSeg.ry - seg.ry) * delta)),
        radius:
          seg.radius !== undefined && nSeg.radius !== undefined
            ? roundMm(Math.max(5, seg.radius + (nSeg.radius - seg.radius) * delta))
            : seg.radius,
        center:
          seg.center && nSeg.center ? interpPt(seg.center, nSeg.center) : seg.center,
        to: interpPt(seg.to, nSeg.to),
      };
    }
    return seg;
  });

  return { ...basePath, segments: segs };
}

function extrapolateGeometryFromTwoEntries(
  baseGeom: PatternGeometryResult,
  nextGeom: PatternGeometryResult,
  delta: number
): PatternGeometryResult {
  if (delta === 0) return baseGeom;
  const interpPt = (a: Point2D, b: Point2D): Point2D =>
    pt(roundMm(a.x + (b.x - a.x) * delta), roundMm(a.y + (b.y - a.y) * delta));

  const pieces: PatternPiece[] = baseGeom.pieces.map((bp, pIdx) => {
    const np = nextGeom.pieces[pIdx];
    if (!np) return bp;

    const cutPaths = bp.cutPaths.map((cp, i) =>
      extrapolateVectorPath(cp, np.cutPaths[i], delta)
    );
    const sewPaths = bp.sewPaths.map((sp, i) =>
      extrapolateVectorPath(sp, np.sewPaths[i], delta)
    );
    const internalPaths = bp.internalPaths.map((ip, i) =>
      extrapolateVectorPath(ip, np.internalPaths[i], delta)
    );
    const bbox = computePathsBoundingBox(cutPaths.length > 0 ? cutPaths : sewPaths);
    const scaleFactor = Math.max(
      0.25,
      (bbox.width * bbox.height) / Math.max(1, bp.bbox.width * bp.bbox.height)
    );

    return {
      ...bp,
      cutPaths,
      sewPaths,
      internalPaths,
      notches: bp.notches.map((n, i) => {
        const nn = np.notches[i];
        if (!nn) return n;
        return {
          ...n,
          point: interpPt(n.point, nn.point),
          cutPoint:
            n.cutPoint && nn.cutPoint ? interpPt(n.cutPoint, nn.cutPoint) : n.cutPoint,
        };
      }),
      keyPoints: bp.keyPoints.map((kp, i) => {
        const nkp = np.keyPoints[i];
        return nkp ? { ...kp, point: interpPt(kp.point, nkp.point) } : kp;
      }),
      dimensions: bp.dimensions.map((d, i) => {
        const nd = np.dimensions[i];
        return nd
          ? {
              ...d,
              from: interpPt(d.from, nd.from),
              to: interpPt(d.to, nd.to),
            }
          : d;
      }),
      labelAnchor: interpPt(bp.labelAnchor, np.labelAnchor),
      bbox,
      metrics: {
        widthMm: bbox.width,
        heightMm: bbox.height,
        perimeterMm: cutPaths.reduce((s, cp) => s + computePathPerimeter(cp), 0),
        sewPerimeterMm: sewPaths.reduce((s, sp) => s + computePathPerimeter(sp), 0),
        areaMm2: roundMm(bp.metrics.areaMm2 * scaleFactor),
      },
    };
  });

  const bbox = mergeBoundingBoxes(pieces.map((p) => p.bbox));
  return {
    ...baseGeom,
    pieces,
    bbox,
  };
}

function extrapolateMeasurements(
  baseM: GradedSizeEntry["measurements"],
  nextM: GradedSizeEntry["measurements"],
  delta: number
): GradedSizeEntry["measurements"] {
  const ex = (a: number, b: number, minVal = 1) =>
    roundCm(Math.max(minVal, a + (b - a) * delta), 2);
  const exOpt = (a?: number, b?: number) =>
    a !== undefined && b !== undefined ? ex(a, b, 0.5) : a;

  return {
    waistCm: ex(baseM.waistCm, nextM.waistCm, 25),
    effectiveWaistCm: ex(baseM.effectiveWaistCm, nextM.effectiveWaistCm, 25),
    skirtLengthCm: ex(baseM.skirtLengthCm, nextM.skirtLengthCm, 12),
    rWaistCm: ex(baseM.rWaistCm, nextM.rWaistCm, 3),
    rWaistMm: roundMm(Math.max(30, baseM.rWaistMm + (nextM.rWaistMm - baseM.rWaistMm) * delta)),
    rHemCm: ex(baseM.rHemCm, nextM.rHemCm, 10),
    rHemMm: roundMm(Math.max(100, baseM.rHemMm + (nextM.rHemMm - baseM.rHemMm) * delta)),
    deltaRWaistMm: roundMm((nextM.rWaistMm - baseM.rWaistMm) * delta),
    deltaRHemMm: roundMm((nextM.rHemMm - baseM.rHemMm) * delta),
    pieceArcWaistCm: ex(baseM.pieceArcWaistCm, nextM.pieceArcWaistCm, 5),
    pieceArcHemCm: ex(baseM.pieceArcHemCm, nextM.pieceArcHemCm, 10),
    hipCm: exOpt(baseM.hipCm, nextM.hipCm),
    thighCm: exOpt(baseM.thighCm, nextM.thighCm),
    kneeCm: exOpt(baseM.kneeCm, nextM.kneeCm),
    hemOpeningCm: exOpt(baseM.hemOpeningCm, nextM.hemOpeningCm),
    inseamCm: exOpt(baseM.inseamCm, nextM.inseamCm),
    frontRiseCm: exOpt(baseM.frontRiseCm, nextM.frontRiseCm),
    backRiseCm: exOpt(baseM.backRiseCm, nextM.backRiseCm),
    outseamCm: exOpt(baseM.outseamCm, nextM.outseamCm),
    chestCm: exOpt(baseM.chestCm, nextM.chestCm),
    hemCm: exOpt(baseM.hemCm, nextM.hemCm),
    ribHemHalfCm: exOpt(baseM.ribHemHalfCm, nextM.ribHemHalfCm),
    shoulderCm: exOpt(baseM.shoulderCm, nextM.shoulderCm),
    armholeHalfCm: exOpt(baseM.armholeHalfCm, nextM.armholeHalfCm),
    bodyLengthCm: exOpt(baseM.bodyLengthCm, nextM.bodyLengthCm),
    neckWidthCm: exOpt(baseM.neckWidthCm, nextM.neckWidthCm),
    frontNeckDropCm: exOpt(baseM.frontNeckDropCm, nextM.frontNeckDropCm),
    backNeckDropCm: exOpt(baseM.backNeckDropCm, nextM.backNeckDropCm),
    sleeveLengthCm: exOpt(baseM.sleeveLengthCm, nextM.sleeveLengthCm),
    sleeveOpeningHalfCm: exOpt(baseM.sleeveOpeningHalfCm, nextM.sleeveOpeningHalfCm),
  };
}

/**
 * Expand ANY 4-size NestedGradingResult (parametric template OR digitized 2D image pattern!)
 * to ANY arbitrary custom size range (`2XS..6XL`, `25..38`, `0/23..11/29`, `1..18`, or free-form labels!)
 * with true graded geometry per size step!
 */
export function buildCustomSizeGrading(
  standardGrading: NestedGradingResult,
  targetSizes: SizeCode[],
  targetBaseSize: SizeCode,
  options?: {
    template?: PatternTemplate;
    overrides?: GradingOverrides;
  }
): NestedGradingResult {
  const cleanSizes = targetSizes.length > 0 ? targetSizes : ["S", "M", "L", "XL"];
  const effectiveBase = cleanSizes.includes(targetBaseSize)
    ? targetBaseSize
    : cleanSizes[Math.floor(cleanSizes.length / 2)];

  // Fast path: standard 4 sizes with matching base -> return exact template output untouched!
  if (isStandardFourSizes(cleanSizes) && effectiveBase === standardGrading.baseSize) {
    return standardGrading;
  }

  // Locate Base (step 0) and Next (step +1) entries inside standardGrading to derive exact per-step increments
  const baseIdxStd = Math.max(
    0,
    standardGrading.entries.findIndex((e) => e.size === standardGrading.baseSize)
  );
  const entryBase = standardGrading.entries[baseIdxStd] ?? standardGrading.entries[0];
  let entryNext = standardGrading.entries[baseIdxStd + 1];
  let stepSign = 1;
  if (!entryNext && baseIdxStd > 0) {
    entryNext = standardGrading.entries[baseIdxStd - 1];
    stepSign = -1;
  }
  if (!entryNext) entryNext = entryBase;

  const baseIdxTarget = cleanSizes.indexOf(effectiveBase);
  const autoSmooth = options?.overrides?.autoSmooth ?? true;

  // For parametric templates: extract exact per-step parameter deltas (next - base)
  const paramDeltas: Record<string, number> = {};
  for (const [k, v] of Object.entries(entryBase.params)) {
    if (typeof v === "number" && typeof entryNext.params[k] === "number") {
      paramDeltas[k] = ((entryNext.params[k] as number) - v) * stepSign;
    }
  }

  // Freeze grainlines from base geometry so Gerber AccuMark keeps grain aligned across ALL custom sizes
  const fixedGrainlines: Record<string, { start: Point2D; end: Point2D }> = {};
  for (const pc of entryBase.geometry.pieces) {
    fixedGrainlines[pc.id] = {
      start: pc.grainline.start,
      end: pc.grainline.end,
    };
  }

  const entries: GradedSizeEntry[] = cleanSizes.map((sz, idx) => {
    const delta = idx - baseIdxTarget;
    const isBase = sz === effectiveBase;
    const color = getSizeColor(sz, idx);

    // Compute exact graded params for this size step
    const sizeParams: ParamValues = { ...entryBase.params };
    for (const [k, stepVal] of Object.entries(paramDeltas)) {
      const baseVal = entryBase.params[k] as number;
      if (Math.abs(stepVal) > 1e-6) {
        sizeParams[k] = roundCm(Math.max(baseVal * 0.45, baseVal + delta * stepVal), 2);
      }
    }

    // Use real parametric geometry when template is available AND within safe reasonable delta;
    // otherwise use exact Gerber linear vertex grading extrapolation (works for digitized patterns & extreme 6XL!)
    let geometry: PatternGeometryResult;
    if (options?.template && delta === 0) {
      geometry = entryBase.geometry;
    } else if (options?.template && Math.abs(delta) <= 4) {
      try {
        geometry = options.template.generateGeometry(sizeParams, {
          autoSmooth,
          fixedGrainlines,
        });
      } catch {
        geometry = extrapolateGeometryFromTwoEntries(
          entryBase.geometry,
          entryNext.geometry,
          delta * stepSign
        );
      }
    } else {
      geometry = extrapolateGeometryFromTwoEntries(
        entryBase.geometry,
        entryNext.geometry,
        delta * stepSign
      );
    }

    return {
      size: sz,
      isBase,
      color,
      params: sizeParams,
      measurements: extrapolateMeasurements(
        entryBase.measurements,
        entryNext.measurements,
        delta * stepSign
      ),
      geometry,
    };
  });

  const combinedBbox = mergeBoundingBoxes(entries.map((e) => e.geometry.bbox));

  return {
    baseSize: effectiveBase,
    sizes: cleanSizes,
    entries,
    pointTable: [],
    combinedBbox,
  };
}
