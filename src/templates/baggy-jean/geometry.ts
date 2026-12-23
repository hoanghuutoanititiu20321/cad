import {
  catmullRomChainToBeziers,
  computePathPerimeter,
  computePathsBoundingBox,
  createAnnularSectorSegments,
  createOffsetAnnularSectorSegments,
  distance2D,
  evalCubicBezier,
  mergeBoundingBoxes,
  offsetPolylineChain,
  polarPoint,
  pt,
  roundCm,
  roundMm,
} from "@/lib/cad/math";
import type {
  FormulaItem,
  Notch,
  ParamValues,
  PathSegment,
  PatternGeometryResult,
  PatternPiece,
  Point2D,
  VectorPath,
} from "@/lib/cad/types";
import { parseBaggyJeanParams, type BaggyJeanParams } from "./schema";

export interface BaggyJeanGeometryOptions {
  /** Shared Y row offset for Back Panel (horizontal Gerber CAD layout) so nested sizes align cleanly */
  backRowY?: number;
  /** Legacy alias kept for compatibility */
  backOriginX?: number;
  /** Shared Y anchor for secondary pieces (Waistband, Yoke, Pockets) below legs */
  auxAnchorY?: number;
  /** Fixed curved waistband TOP sew radius from Base Size for symmetric Gerber grading */
  fixedWaistbandRTopMm?: number;
  /** Legacy alias kept for compatibility */
  fixedWaistbandRBotMm?: number;
  /** Frozen grainlines per piece ID (from Base Size) so Gerber AccuMark keeps all graded sizes locked */
  fixedGrainlines?: Record<string, { start: Point2D; end: Point2D }>;
  /** Apply C1/C2 automatic curve smoothing on side/inseam transitions (default true) */
  autoSmooth?: boolean;
}

/**
 * Standard +4.0 cm (40 mm) Back-over-Front Shift (Chồm sườn thân sau +4 cm):
 * For Waist (Lưng), Hip (Mông), Thigh (Đùi), Knee (Gối), and Hem (Lai):
 *   Back Half-Width - Front Half-Width = 40.00 mm (4.00 cm)
 *   Back Half-Width + Front Half-Width = Exact Target Circumference / 2 (or Leg Circumference)
 */
const BACK_OVER_FRONT_SHIFT_MM = 40;

/**
 * Standard Denim Tailoring Default: Back Inseam is 0.25" (6.35 mm) SHORTER than Front Inseam
 * so the back thigh stretches cleanly over the seat when stitched ("Thân sau ngắn hơn thân trước 0.25\"").
 */
const BACK_INSEAM_SHORTEN_MM = 6.35;

/**
 * Contour Curved Waistband circumference flare (Bottom Sew Edge - Top Sew Edge) at Base Size:
 * Top Sew Edge = EXACT `p.waist` ("Vòng eo lấy theo cạnh trên của lưng");
 * Bottom Sew Edge = `topLen * (rBot / rTop)` which matches `2 × (Front Waist Sew + Back Waist Sew)` to 0.00 mm!
 */
export const CONTOUR_WB_FLARE_MM = 40;

export function computeCurvedWaistbandSpecMm(
  p: BaggyJeanParams,
  fixedRTopMm?: number
): {
  topLenMm: number;
  bottomLenMm: number;
  heightMm: number;
  rTop: number;
  rBot: number;
  sweepRad: number;
} {
  const topLenMm = roundMm(p.waist * 10);
  const heightMm = roundMm(p.waistbandHeight * 10);
  if (p.waistbandType === "straight") {
    return {
      topLenMm,
      bottomLenMm: topLenMm,
      heightMm,
      rTop: 0,
      rBot: 0,
      sweepRad: 0,
    };
  }
  const defaultSweep = CONTOUR_WB_FLARE_MM / Math.max(10, heightMm);
  const rTop = roundMm(Math.max(160, fixedRTopMm ?? topLenMm / defaultSweep));
  const rBot = roundMm(rTop + heightMm);
  const sweepRad = topLenMm / rTop;
  const bottomLenMm = roundMm(rBot * sweepRad);
  return { topLenMm, bottomLenMm, heightMm, rTop, rBot, sweepRad };
}

export function computeTrouserPanelWidthsMm(
  p: BaggyJeanParams,
  waistAttachTotalMm?: number
) {
  const halfShift = BACK_OVER_FRONT_SHIFT_MM / 2; // 20 mm
  const totalWaistSewMm = waistAttachTotalMm ?? roundMm(p.waist * 10);
  const frontWaistW = roundMm(Math.max(40, totalWaistSewMm / 4 - halfShift));
  const backWaistW = roundMm(Math.max(80, totalWaistSewMm / 4 + halfShift));

  const frontHipW = roundMm(Math.max(60, (p.hip * 10) / 4 - halfShift));
  const backHipW = roundMm(Math.max(100, (p.hip * 10) / 4 + halfShift));

  const frontThighW = roundMm(Math.max(80, (p.thigh * 10) / 2 - halfShift));
  const backThighW = roundMm(Math.max(120, (p.thigh * 10) / 2 + halfShift));

  const frontKneeW = roundMm(Math.max(60, (p.knee * 10) / 2 - halfShift));
  const backKneeW = roundMm(Math.max(100, (p.knee * 10) / 2 + halfShift));

  const frontHemW = roundMm(Math.max(60, (p.hemOpening * 10) / 2 - halfShift));
  const backHemW = roundMm(Math.max(100, (p.hemOpening * 10) / 2 + halfShift));

  return {
    frontWaistW,
    backWaistW,
    frontHipW,
    backHipW,
    frontThighW,
    backThighW,
    frontKneeW,
    backKneeW,
    frontHemW,
    backHemW,
  };
}

/**
 * Compute exact outward polygon normal offset for simple polygonal contours (for patch pockets, yoke, belt loop).
 * Supports per-edge custom seam allowance (e.g. wider hem fold at pocket top edge).
 */
function offsetClosedPolygon(
  verts: Point2D[],
  edgeOffsets: number[]
): Point2D[] {
  const n = verts.length;
  // Determine signed area (in Y-down SVG coords: positive = clockwise, negative = CCW)
  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    area2 += a.x * b.y - b.x * a.y;
  }
  const sign = area2 >= 0 ? 1 : -1;

  const lines: Array<{ p: Point2D; d: Point2D }> = [];
  for (let i = 0; i < n; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // Outward normal
    const nx = (sign * dy) / len;
    const ny = (-sign * dx) / len;
    const off = edgeOffsets[i] ?? edgeOffsets[0] ?? 10;
    lines.push({
      p: { x: a.x + nx * off, y: a.y + ny * off },
      d: { x: dx, y: dy },
    });
  }

  const out: Point2D[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n];
    const l2 = lines[i];
    const det = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
    if (Math.abs(det) < 1e-6) {
      out.push(pt(l2.p.x, l2.p.y));
    } else {
      const t =
        ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / det;
      out.push(pt(l1.p.x + t * l1.d.x, l1.p.y + t * l1.d.y));
    }
  }
  return out;
}

function approxPolygonAreaMm2(verts: Point2D[]): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    area2 += a.x * b.y - b.x * a.y;
  }
  return roundMm(Math.abs(area2) / 2);
}

/**
 * Measure exact curved arc length (mm) of an open polyline/Catmull-Rom chain.
 */
function measureOpenChainLengthMm(
  pts: Point2D[],
  autoSmooth: boolean,
  tension = 0.34
): number {
  if (pts.length < 2) return 0;
  const segs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(pts, tension)
    : pts.slice(1).map((v) => ({ type: "L" as const, to: v }));
  return computePathPerimeter({
    id: "tmp-open-arc",
    kind: "sew",
    closed: false,
    segments: [{ type: "M", to: pts[0] }, ...segs],
  });
}

/**
 * Evaluate the exact X coordinate where an open smooth Catmull-Rom chain crosses horizontal line `yTarget`.
 * Used to calibrate Thigh width at exact 1" (25.4 mm) below actual crotch to 0.00 mm!
 */
function sampleOpenChainXAtY(
  pts: Point2D[],
  autoSmooth: boolean,
  tension: number,
  yTarget: number
): number {
  if (pts.length < 2) return pts[0]?.x ?? 0;
  const segs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(pts, tension)
    : pts.slice(1).map((v) => ({ type: "L" as const, to: v }));

  const sampled: Point2D[] = [pts[0]];
  let cur = pts[0];
  for (const seg of segs) {
    if (seg.type === "L") {
      sampled.push(seg.to);
      cur = seg.to;
    } else if (seg.type === "C") {
      for (let i = 1; i <= 28; i++) {
        sampled.push(evalCubicBezier(cur, seg.cp1, seg.cp2, seg.to, i / 28));
      }
      cur = seg.to;
    }
  }

  for (let i = 0; i < sampled.length - 1; i++) {
    const a = sampled[i];
    const b = sampled[i + 1];
    if ((a.y <= yTarget && b.y >= yTarget) || (b.y <= yTarget && a.y >= yTarget)) {
      const dy = b.y - a.y;
      if (Math.abs(dy) < 1e-6) return a.x;
      const t = (yTarget - a.y) / dy;
      return a.x + t * (b.x - a.x);
    }
  }
  return pts[0].x;
}

/**
 * Generic monotone binary solver on [lo, hi] for `evalFn(x) === target`.
 */
function solveScalarMonotone(
  loInit: number,
  hiInit: number,
  target: number,
  evalFn: (x: number) => number,
  iters = 22
): number {
  let lo = loInit;
  let hi = hiInit;
  const vLo = evalFn(lo);
  const vHi = evalFn(hi);
  const increasing = vHi >= vLo;

  if (increasing) {
    if (target <= vLo) return roundMm(lo);
    if (target >= vHi) return roundMm(hi);
  } else {
    if (target >= vLo) return roundMm(lo);
    if (target <= vHi) return roundMm(hi);
  }

  for (let i = 0; i < iters; i++) {
    const mid = (lo + hi) * 0.5;
    const vMid = evalFn(mid);
    if (increasing) {
      if (vMid < target) lo = mid;
      else hi = mid;
    } else {
      if (vMid > target) lo = mid;
      else hi = mid;
    }
  }
  return roundMm((lo + hi) * 0.5);
}

/**
 * Bracketed solver for exact side-seam waist elevation `ySS` (negative Y, above hipY)
 * so that the exact curved Outseam arc length equals `targetOutseamBelowWbMm` to <0.01 mm!
 * Scans upward from `hipY - 30` to stay strictly on the upper monotone branch (immune to U-curve traps
 * when CB waist sits higher than SS waist), and ONLY moves SS waist while locking CF/CB & Inseam.
 */
function solveSideWaistYForOutseam(
  targetOutseamBelowWbMm: number,
  hipY: number,
  evalArcForY: (ySS: number) => number
): number {
  const hi = Math.min(-45, hipY - 30);
  const lo = -Math.max(540, targetOutseamBelowWbMm);

  // Coarse scan from hi downward to lo (more negative = taller outseam) to find upper monotone bracket
  const steps = 36;
  let prevY = hi;
  let prevV = evalArcForY(hi);
  for (let i = 1; i <= steps; i++) {
    const curY = hi + ((lo - hi) * i) / steps;
    const curV = evalArcForY(curY);
    if (curV >= targetOutseamBelowWbMm && prevV <= targetOutseamBelowWbMm && curV > prevV) {
      return solveScalarMonotone(curY, prevY, targetOutseamBelowWbMm, evalArcForY, 22);
    }
    prevY = curY;
    prevV = curV;
  }

  // Fallback: locate minimum-arc Y and solve on the upper branch [lo, yAtMin]
  let minY = hi;
  let minV = evalArcForY(hi);
  for (let i = 1; i <= steps; i++) {
    const curY = hi + ((lo - hi) * i) / steps;
    const curV = evalArcForY(curY);
    if (curV < minV) {
      minV = curV;
      minY = curY;
    }
  }
  return solveScalarMonotone(lo, minY, targetOutseamBelowWbMm, evalArcForY, 24);
}

/**
 * PIECE 1: FRT-01 — THÂN TRƯỚC QUẦN JEAN SUPER BAGGY (Front Panel — Cut ×2)
 * Coordinate system:
 * - Center crease / Grainline along X = 0
 * - Front Crotch Point anchored strictly at Y = 0 (so Hip 3" = -76.2, Thigh 1" = +25.4, Knee 13" = +330.2!)
 * - Right side (+X) = Center Front / Fly / Inseam
 * - Left side (-X) = Side Seam (Outseam)
 */
function buildFrontPanel(
  p: BaggyJeanParams,
  waistAttachTotalMm: number,
  options?: BaggyJeanGeometryOptions
): {
  piece: PatternPiece;
  waistSewLenMm: number;
  outseamArcMm: number;
  inseamArcMm: number;
  frontRiseArcMm: number;
  yHemMm: number;
} {
  const sa = roundMm(p.seamAllowance * 10);
  const hemSa = roundMm(p.hemAllowance * 10 * 2); // Clean finished double-turn hem (5/8" x 2 = 31.75 mm)
  const autoSmooth = options?.autoSmooth ?? true;

  const frontTargetInseamMm = roundMm(p.inseam * 10);
  const targetFrontPanelRiseMm = roundMm(
    Math.max(120, (p.frontRise - p.waistbandHeight) * 10)
  );
  const targetOutseamBelowWbMm = roundMm(
    Math.max(frontTargetInseamMm + 110, (p.outseam - p.waistbandHeight) * 10)
  );

  // Anchor Front Crotch at Y = 0 so Hip (3" above), Thigh (1" below), Knee (13" below) are 100% exact!
  const yCrotch = 0;
  const hipY = -76.2; // Exact 3" above actual crotch
  const thighY = 25.4; // Exact 1" below actual crotch
  const kneeY = roundMm(Math.min(330.2, frontTargetInseamMm * 0.45)); // Exact 13" below actual crotch

  // Exact +4.0 cm Back-over-Front Balance (Back - Front = 40.00 mm on Waist, Hip, Thigh, Knee, Hem!)
  const w = computeTrouserPanelWidthsMm(p, waistAttachTotalMm);
  const { frontWaistW, frontHipW, frontThighW, frontKneeW, frontHemW } = w;

  const kneeSideX = roundMm(-frontKneeW * 0.5);
  const kneeInseamX = roundMm(frontKneeW * 0.5);
  const hemSideX = roundMm(-frontHemW * 0.5);
  const hemInseamX = roundMm(frontHemW * 0.5);

  // Grainline-centered 2-sided expansion ("Lấy đường canh sợi làm điểm 0 rồi chạy ra 2 bên"):
  // Hem, Knee, Thigh & Hip ALL expand symmetrically out from Grainline X = 0 — zero 1-sided distortion!
  const thighSideX = roundMm(-frontThighW * 0.5);
  const targetThighInseamX = roundMm(frontThighW * 0.5);

  // Hip split centered around grainline 0 (58% outseam / 42% CF fly), smoothly ensuring authentic Front Fork >= 36 mm
  const minOutRatioForFork =
    frontHipW > 1 ? 1 - (targetThighInseamX - 36) / frontHipW : 0.58;
  const frontHipOutRatio = Math.min(0.68, Math.max(0.58, minOutRatioForFork));
  const hipSideX = roundMm(-frontHipW * frontHipOutRatio);
  const cfFlyX = roundMm(hipSideX + frontHipW); // Exact frontHipW = cfFlyX - hipSideX

  // Coupled exact solve for Front Crotch Tip X & Front Hem Y:
  // 1) Exact curved Front Inseam Sew Arc === p.inseam * 10 (0.00 mm!)
  // 2) Exact horizontal Front Sew Width at 1" below crotch === frontThighW (0.00 mm!)
  const pKneeIn = pt(kneeInseamX, kneeY);
  let yHem = frontTargetInseamMm;
  let crotchPtX = roundMm(Math.max(cfFlyX + 36, targetThighInseamX));
  for (let pass = 0; pass < 3; pass++) {
    const hemInCand = pt(hemInseamX, yHem);
    crotchPtX = solveScalarMonotone(
      Math.max(cfFlyX + 36, targetThighInseamX - 24),
      targetThighInseamX + 48,
      targetThighInseamX,
      (cx) =>
        sampleOpenChainXAtY(
          [pt(cx, yCrotch), pKneeIn, hemInCand],
          autoSmooth,
          0.3,
          thighY
        ),
      18
    );
    const pCrCand = pt(crotchPtX, yCrotch);
    yHem = solveScalarMonotone(
      frontTargetInseamMm - 45,
      frontTargetInseamMm + 15,
      frontTargetInseamMm,
      (yh) =>
        measureOpenChainLengthMm(
          [pCrCand, pKneeIn, pt(hemInseamX, yh)],
          autoSmooth,
          0.3
        ),
      20
    );
  }

  const pCrotchPt = pt(crotchPtX, yCrotch);
  const pHemIn = pt(hemInseamX, yHem);
  const pHemMid = pt(0, yHem);
  const pHemSS = pt(hemSideX, yHem);
  const pKneeSS = pt(kneeSideX, kneeY);
  const pThighSS = pt(thighSideX, thighY);
  const pHipSS = pt(hipSideX, hipY);

  // Front crotch J-curve (shallower & crisp compared to deeper Back seat scoop).
  // Fly curve starts BELOW Hip line (-76.2 mm) so CF is strictly vertical at Hip 3" -> EXACT frontHipW!
  const crotchHookMm = roundMm(Math.max(36, crotchPtX - cfFlyX));
  const flyCurveH = roundMm(Math.min(64, Math.max(38, crotchHookMm * 0.68)));
  const pFlyCurveStart = pt(cfFlyX, roundMm(yCrotch - flyCurveH));
  const c1Fly = pt(cfFlyX, roundMm(yCrotch - flyCurveH * 0.22));
  const c2Fly = pt(roundMm(cfFlyX + crotchHookMm * 0.36), yCrotch);

  const frontHookArcMm = computePathPerimeter({
    id: "tmp-frt-hook",
    kind: "sew",
    closed: false,
    segments: [
      { type: "M", to: pFlyCurveStart },
      { type: "C", cp1: c1Fly, cp2: c2Fly, to: pCrotchPt },
    ],
  });
  // Exact straight fly height so Curved Front Rise Sew Arc === (p.frontRise - p.waistbandHeight) * 10 (0.00 mm!)
  const straightFlyLenMm = Math.max(24, targetFrontPanelRiseMm - frontHookArcMm);
  const yWaistCF = roundMm(pFlyCurveStart.y - straightFlyLenMm);
  const cfWaistTopX = cfFlyX;
  const pWaistCF = pt(cfWaistTopX, yWaistCF);

  const frontRiseArcMm = roundMm(distance2D(pWaistCF, pFlyCurveStart) + frontHookArcMm);

  const computeWaistSSForY = (ySS: number): Point2D => {
    const dy = Math.max(-frontWaistW * 0.82, Math.min(frontWaistW * 0.82, yWaistCF - ySS));
    const dx = Math.sqrt(Math.max(400, frontWaistW * frontWaistW - dy * dy));
    return pt(roundMm(cfWaistTopX - dx), roundMm(ySS));
  };

  // Solve EXACT yWaistSS so Front Outseam curved arc length === targetOutseamBelowWbMm (0.00 mm exact!)
  const yWaistSS = solveSideWaistYForOutseam(targetOutseamBelowWbMm, hipY, (yCand) => {
    const pW = computeWaistSSForY(yCand);
    return measureOpenChainLengthMm([pHemSS, pKneeSS, pThighSS, pHipSS, pW], autoSmooth, 0.34);
  });
  const pWaistSS = computeWaistSSForY(yWaistSS);
  const pThighInExact = pt(targetThighInseamX, thighY);
  const pHipCF = pt(cfFlyX, hipY);

  const waistSewLenMm = distance2D(pWaistSS, pWaistCF);
  const outseamArcMm = roundMm(
    measureOpenChainLengthMm([pHemSS, pKneeSS, pThighSS, pHipSS, pWaistSS], autoSmooth, 0.34)
  );
  const inseamArcMm = roundMm(
    measureOpenChainLengthMm([pCrotchPt, pKneeIn, pHemIn], autoSmooth, 0.3)
  );

  // Smooth C1 chains for Inseam & Side Seam (eliminates hip-to-thigh & knee kinks at ALL slider settings!)
  const inseamPts = [pCrotchPt, pKneeIn, pHemIn];
  const sideSeamPts = [pHemSS, pKneeSS, pThighSS, pHipSS, pWaistSS];

  const inseamSewSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(inseamPts, 0.3)
    : [
        { type: "L", to: pKneeIn },
        { type: "L", to: pHemIn },
      ];

  const sideSewSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(sideSeamPts, 0.34)
    : [
        { type: "L", to: pKneeSS },
        { type: "L", to: pThighSS },
        { type: "L", to: pHipSS },
        { type: "L", to: pWaistSS },
      ];

  const sewPath: VectorPath = {
    id: "frt-sew-main",
    kind: "sew",
    closed: true,
    label: "Đường may thân trước (Front Sew)",
    segments: [
      { type: "M", to: pWaistSS },
      { type: "L", to: pWaistCF },
      { type: "L", to: pFlyCurveStart },
      { type: "C", cp1: c1Fly, cp2: c2Fly, to: pCrotchPt },
      ...inseamSewSegs,
      { type: "L", to: pHemMid },
      { type: "L", to: pHemSS },
      ...sideSewSegs,
      { type: "Z" },
    ],
  };

  // Cut boundary (+ seam allowance cleanly offset along smooth normals, + hem fold at bottom)
  // For Front Inseam (moving +Y down), right-hand normal (side = -1) points +X (outward).
  // For Front Side Seam (moving -Y up), right-hand normal (side = -1) points -X (outward).
  const cutInseamPts = offsetPolylineChain(inseamPts, sa, -1);
  cutInseamPts[0] = pt(pCrotchPt.x + sa, pCrotchPt.y - sa * 0.4);
  cutInseamPts[cutInseamPts.length - 1] = pt(pHemIn.x + sa, pHemIn.y + hemSa);

  const cutSidePts = offsetPolylineChain(sideSeamPts, sa, -1);
  cutSidePts[0] = pt(pHemSS.x - sa, pHemSS.y + hemSa);
  cutSidePts[cutSidePts.length - 1] = pt(pWaistSS.x - sa, pWaistSS.y - sa);

  const cutInseamSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(cutInseamPts, 0.3)
    : cutInseamPts.slice(1).map((v) => ({ type: "L" as const, to: v }));

  const cutSideSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(cutSidePts, 0.34)
    : cutSidePts.slice(1).map((v) => ({ type: "L" as const, to: v }));

  const cutPath: VectorPath = {
    id: "frt-cut-main",
    kind: "cut",
    closed: true,
    label: "Đường cắt thân trước (Front Cut)",
    segments: [
      { type: "M", to: cutSidePts[cutSidePts.length - 1] },
      { type: "L", to: pt(pWaistCF.x + sa, pWaistCF.y - sa) },
      { type: "L", to: pt(pFlyCurveStart.x + sa, pFlyCurveStart.y) },
      {
        type: "C",
        cp1: pt(c1Fly.x + sa, c1Fly.y - sa * 0.8),
        cp2: pt(c2Fly.x, c2Fly.y - sa),
        to: cutInseamPts[0],
      },
      ...cutInseamSegs,
      { type: "L", to: pt(pHemMid.x, pHemMid.y + hemSa) },
      { type: "L", to: cutSidePts[0] },
      ...cutSideSegs,
      { type: "Z" },
    ],
  };

  // Internal Construction Details from WV1499LSB-TD PDF Tech Pack + Exact Horizontal Measurement Lines:
  // 1. Front Scoop Pocket Opening: 4 1/4" (107.95mm) across top × 2 1/2" (63.5mm) down Side Seam
  const pktTopPt = pt(roundMm(pWaistSS.x + 107.95), roundMm(pWaistSS.y + 4));
  const pktSidePt = pt(roundMm(pWaistSS.x - 2), roundMm(pWaistSS.y + 63.5));
  // 2. J-Stitch Fly Line: 5" (127mm) length × 1 1/2" (38.1mm) width
  const jTop = pt(roundMm(pWaistCF.x - 38.1), pWaistCF.y);
  const jMid = pt(roundMm(pWaistCF.x - 38.1), roundMm(pWaistCF.y + 102));
  const jEnd = pt(pWaistCF.x, roundMm(pWaistCF.y + 127));
  // 3. Exact Horizontal Measurement Reference Lines (Hip 3" above crotch, Thigh 1" below, Knee 13" below)
  const internalPaths: VectorPath[] = [
    {
      id: "frt-pocket-scoop",
      kind: "internal",
      closed: false,
      label: 'Miệng túi trước (4 1/4" × 2 1/2")',
      segments: [
        { type: "M", to: pktTopPt },
        {
          type: "C",
          cp1: pt(roundMm(pktTopPt.x - 16), roundMm(pktTopPt.y + 42)),
          cp2: pt(roundMm(pktSidePt.x + 36), roundMm(pktSidePt.y + 2)),
          to: pktSidePt,
        },
      ],
    },
    {
      id: "frt-j-stitch",
      kind: "internal",
      closed: false,
      label: 'Đường diễu J-Stitch (5" × 1 1/2")',
      segments: [
        { type: "M", to: jTop },
        { type: "L", to: jMid },
        {
          type: "C",
          cp1: pt(jMid.x, roundMm(jEnd.y + 2)),
          cp2: pt(roundMm(jEnd.x - 12), jEnd.y),
          to: jEnd,
        },
      ],
    },
    {
      id: "frt-hip-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang mông (Hip 3" above crotch)',
      segments: [
        { type: "M", to: pHipSS },
        { type: "L", to: pHipCF },
      ],
    },
    {
      id: "frt-thigh-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang đùi (Thigh 1" below crotch)',
      segments: [
        { type: "M", to: pThighSS },
        { type: "L", to: pThighInExact },
      ],
    },
    {
      id: "frt-knee-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang gối (Knee 13" below crotch)',
      segments: [
        { type: "M", to: pKneeSS },
        { type: "L", to: pKneeIn },
      ],
    },
  ];

  // Notches: Zipper stop (4.5" = 114.3mm), Pocket scoop top, Hip SS, Knee Inseam & Side Seam
  const zipY = roundMm(Math.min(pFlyCurveStart.y - 8, pWaistCF.y + 114.3));
  const notches: Notch[] = [
    {
      id: "frt-notch-zipper",
      point: pt(cfFlyX, zipY),
      cutPoint: pt(cfFlyX + sa, zipY),
      angle: Math.PI, // inward left
      depth: 6,
      style: "T",
      label: 'Dấu dừng khóa kéo (4 1/2")',
    },
    {
      id: "frt-notch-pkt-top",
      point: pktTopPt,
      cutPoint: pt(pktTopPt.x, pWaistSS.y - sa),
      angle: Math.PI / 2,
      depth: 5,
      style: "slit",
      label: 'Dấu bấm miệng túi trên (4 1/4")',
    },
    {
      id: "frt-notch-hip-ss",
      point: pHipSS,
      cutPoint: pt(pHipSS.x - sa, pHipSS.y),
      angle: 0,
      depth: 5,
      style: "slit",
      label: 'Dấu bấm vị trí đo mông (3" trên đáy)',
    },
    {
      id: "frt-notch-knee-ss",
      point: pKneeSS,
      cutPoint: pt(pKneeSS.x - sa, pKneeSS.y),
      angle: 0,
      depth: 5,
      style: "slit",
      label: "Dấu bấm gối sườn ngoài",
    },
    {
      id: "frt-notch-knee-in",
      point: pKneeIn,
      cutPoint: pt(pKneeIn.x + sa, pKneeIn.y),
      angle: Math.PI,
      depth: 5,
      style: "slit",
      label: "Dấu bấm gối sườn trong",
    },
  ];

  const defaultGrain = {
    start: pt(0, roundMm(thighY + 90)),
    end: pt(0, roundMm(yHem - 140)),
  };
  const fixedG = options?.fixedGrainlines?.["front-panel"];

  const bbox = computePathsBoundingBox([cutPath]);
  const areaVerts = [
    pt(pWaistSS.x - sa, pWaistSS.y - sa),
    pt(pWaistCF.x + sa, pWaistCF.y - sa),
    pt(pCrotchPt.x + sa, pCrotchPt.y),
    pt(pHemIn.x + sa, pHemIn.y + hemSa),
    pt(pHemSS.x - sa, pHemSS.y + hemSa),
    pt(thighSideX - sa, thighY),
  ];

  const piece: PatternPiece = {
    id: "front-panel",
    code: "FRT-01",
    name: "Thân trước quần Jean",
    englishName: "Front Leg Panel",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Self Pair)",
    material: "self",
    materialCode: "C",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths,
    notches,
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [
      {
        id: "dim-frt-outseam",
        from: pWaistSS,
        to: pHemSS,
        label: `Outseam TT = ${roundCm(outseamArcMm / 10 + p.waistbandHeight, 1)} cm`,
        kind: "linear",
        offsetMm: 56,
      },
      {
        id: "dim-frt-inseam",
        from: pThighInExact,
        to: pHemIn,
        label: `Inseam TT = ${roundCm(inseamArcMm / 10, 2)} cm`,
        kind: "linear",
        offsetMm: 28,
      },
      {
        id: "dim-frt-hem",
        from: pHemSS,
        to: pHemIn,
        label: `Ống trước = ${roundCm(frontHemW / 10, 1)} cm`,
        kind: "linear",
        offsetMm: 46,
      },
    ],
    labelAnchor: pt(0, roundMm(kneeY - 70)),
    keyPoints: [
      { id: "f-kp-1", code: "F1", label: "Eo sườn trước (Front Waist SS)", point: pWaistSS },
      { id: "f-kp-2", code: "F2", label: "Eo giữa trước (Front Waist CF)", point: pWaistCF },
      { id: "f-kp-3", code: "F3", label: "Đầu đáy trước (Front Crotch Pt)", point: pCrotchPt },
      { id: "f-kp-4", code: "F4", label: "Gối sườn trong (Front Knee In)", point: pKneeIn },
      { id: "f-kp-5", code: "F5", label: "Lai giữa ống (Front Hem Mid)", point: pHemMid },
      { id: "f-kp-6", code: "F6", label: "Mông sườn ngoài (Front Hip SS)", point: pHipSS },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolygonAreaMm2(areaVerts),
    },
  };

  return { piece, waistSewLenMm, outseamArcMm, inseamArcMm, frontRiseArcMm, yHemMm: yHem };
}

/**
 * PIECE 2: BCK-01 — THÂN SAU QUẦN JEAN (Back Panel — Cut ×2)
 * Positioned cleanly to the right of Front Panel along crease X = originX.
 * Left side (-X relative to originX) = Center Back / Deep Curved Seat Hook / Inseam
 * Right side (+X relative to originX) = Side Seam (Outseam)
 */
function buildBackPanel(
  p: BaggyJeanParams,
  originX: number,
  waistAttachTotalMm: number,
  yHemSharedMm: number,
  options?: BaggyJeanGeometryOptions
): {
  piece: PatternPiece;
  yokeSeamCB: Point2D;
  yokeSeamSS: Point2D;
  topWaistCB: Point2D;
  topWaistSS: Point2D;
  waistSewLenMm: number;
  outseamArcMm: number;
  inseamArcMm: number;
  backRiseArcMm: number;
} {
  const sa = roundMm(p.seamAllowance * 10);
  const hemSa = roundMm(p.hemAllowance * 10 * 2);
  const autoSmooth = options?.autoSmooth ?? true;

  const yokeCBMm = p.includeBackYoke ? roundMm(p.backYokeCenter * 10) : 0;
  const yokeSSMm = p.includeBackYoke ? roundMm(p.backYokeSide * 10) : 0;
  const frontTargetInseamMm = roundMm(p.inseam * 10);
  // Default tailoring rule: Back Inseam is EXACTLY 0.25" (6.35 mm) SHORTER than Front Inseam!
  const backTargetInseamMm = roundMm(Math.max(300, frontTargetInseamMm - BACK_INSEAM_SHORTEN_MM));
  const targetBackPanelRiseMm = roundMm(
    Math.max(170, (p.backRise - p.waistbandHeight) * 10)
  );
  // EXACT same target outseam as Front Panel so Front Outseam === Back Outseam to 0.00 mm!
  const targetOutseamBelowWbMm = roundMm(
    Math.max(frontTargetInseamMm + 110, (p.outseam - p.waistbandHeight) * 10)
  );

  // Exact +4.0 cm Back-over-Front Balance (Back - Front = 40.00 mm on Waist, Hip, Thigh, Knee, Hem!)
  const w = computeTrouserPanelWidthsMm(p, waistAttachTotalMm);
  const { backWaistW, backHipW, backThighW, backKneeW, backHemW } = w;

  const kneeInseamX = roundMm(originX - backKneeW * 0.5);
  const kneeSideX = roundMm(originX + backKneeW * 0.5);
  const hemInseamX = roundMm(originX - backHemW * 0.5);
  const hemSideX = roundMm(originX + backHemW * 0.5);

  // Grainline-centered 2-sided expansion ("Lấy đường canh sợi làm điểm 0 rồi chạy ra 2 bên"):
  // Hem, Knee, Thigh & Hip ALL expand symmetrically out from Back Grainline X = originX!
  const thighSideX = roundMm(originX + backThighW * 0.49);
  const targetThighInseamX = roundMm(thighSideX - backThighW); // Exact backThighW = thighSideX - targetThighInseamX

  // Back Hip split around grainline originX (66% outseam / 34% CB seat), ensuring deep Back Seat Fork >= 68 mm
  const minBackHipOutRatio =
    backHipW > 1 ? 1 - (originX - targetThighInseamX - 68) / backHipW : 0.66;
  const backHipOutRatio = Math.min(0.74, Math.max(0.66, minBackHipOutRatio));
  const ssHipX = roundMm(originX + backHipW * backHipOutRatio);
  const cbHipX = roundMm(ssHipX - backHipW); // Exact backHipW = ssHipX - cbHipX

  const yHem = yHemSharedMm;
  const pHemIn = pt(hemInseamX, yHem);
  const pHemMid = pt(originX, yHem);
  const pHemSS = pt(hemSideX, yHem);

  // Coupled exact solve for yCrotchBack (deeper than Front!) & crotchBackX:
  // 1) Exact curved Back Inseam Sew Arc === Front Inseam - 0.25" (-6.35 mm) to <0.01 mm!
  // 2) Exact horizontal Back Sew Width at 1" below actual Back crotch === backThighW to <0.01 mm!
  const kneeOffsetBelowCrotchMm = roundMm(Math.min(330.2, backTargetInseamMm * 0.45));
  let yCrotchBack = 8;
  let hipY = roundMm(yCrotchBack - 76.2);
  let thighY = roundMm(yCrotchBack + 25.4);
  let kneeY = roundMm(yCrotchBack + kneeOffsetBelowCrotchMm);
  let crotchBackX = roundMm(Math.min(cbHipX - 68, targetThighInseamX));

  for (let pass = 0; pass < 3; pass++) {
    hipY = roundMm(yCrotchBack - 76.2);
    thighY = roundMm(yCrotchBack + 25.4);
    kneeY = roundMm(yCrotchBack + kneeOffsetBelowCrotchMm);

    const pKneeInCand = pt(kneeInseamX, kneeY);
    crotchBackX = solveScalarMonotone(
      targetThighInseamX - 58,
      Math.min(cbHipX - 68, targetThighInseamX + 24),
      targetThighInseamX,
      (cx) =>
        sampleOpenChainXAtY(
          [pHemIn, pKneeInCand, pt(cx, yCrotchBack)],
          autoSmooth,
          0.34,
          thighY
        ),
      18
    );

    yCrotchBack = solveScalarMonotone(
      -40,
      70,
      backTargetInseamMm,
      (yc) =>
        measureOpenChainLengthMm(
          [pHemIn, pt(kneeInseamX, roundMm(yc + kneeOffsetBelowCrotchMm)), pt(crotchBackX, yc)],
          autoSmooth,
          0.34
        ),
      20
    );
  }

  hipY = roundMm(yCrotchBack - 76.2); // Exact 3" above actual Back crotch
  thighY = roundMm(yCrotchBack + 25.4); // Exact 1" below actual Back crotch
  kneeY = roundMm(yCrotchBack + kneeOffsetBelowCrotchMm); // Exact 13" below actual Back crotch

  const pCrotchBack = pt(crotchBackX, yCrotchBack);
  const pKneeIn = pt(kneeInseamX, kneeY);
  const pKneeSS = pt(kneeSideX, kneeY);
  const pThighSS = pt(thighSideX, thighY);
  const pHipSS = pt(ssHipX, hipY);
  const pCbHip = pt(cbHipX, hipY); // Sits EXACTLY on Hip 3" line -> Back Hip width === EXACT backHipW!
  const pThighInExact = pt(targetThighInseamX, thighY);
  const backHookMm = roundMm(Math.max(68, cbHipX - crotchBackX));

  // Build C1-continuous DEEPER & MORE CURVED Back Seat Scoop (matching reference TS vs TT):
  // Given candidate yTopWaistCB, compute CB top X (anatomical seat tilt) & exact curved Back Rise arc!
  const buildSeatGeometryForTopY = (yTopCB: number) => {
    const riseAboveHip = Math.max(40, hipY - yTopCB);
    const seatTiltMm = roundMm(Math.min(54, Math.max(22, riseAboveHip * 0.18)));
    const topCB = pt(roundMm(cbHipX + seatTiltMm), roundMm(yTopCB));

    const cbDx = pCbHip.x - topCB.x;
    const cbDy = pCbHip.y - topCB.y;
    const cbLen = Math.hypot(cbDx, cbDy) || 1;
    const downUx = cbDx / cbLen;
    const downUy = cbDy / cbLen;

    // Deep, curvy denim back crotch scoop ("Đáy sau khoét sâu hơn cong hơn đáy trước"):
    // c1Seat continues deeply down along the CB seat angle near crotch level;
    // c2Seat pulls smoothly inward and deeper (+10 mm) before sweeping out to pCrotchBack!
    const seatHandle = Math.min(78, Math.max(60, (yCrotchBack - hipY) * 0.94));
    const c1Seat = pt(
      roundMm(pCbHip.x + downUx * seatHandle),
      roundMm(pCbHip.y + downUy * seatHandle)
    );
    const c2Seat = pt(
      roundMm(crotchBackX + backHookMm * 0.42),
      roundMm(yCrotchBack + 10)
    );

    const hookArcMm = computePathPerimeter({
      id: "tmp-bck-hook",
      kind: "sew",
      closed: false,
      segments: [
        { type: "M", to: pCrotchBack },
        { type: "C", cp1: c2Seat, cp2: c1Seat, to: pCbHip },
      ],
    });
    const totalRiseArcMm = cbLen + hookArcMm;
    return { topCB, c1Seat, c2Seat, cbLen, totalRiseArcMm };
  };

  // Solve EXACT yTopWaistCB so Curved Back Rise Sew Arc === (p.backRise - p.waistbandHeight) * 10 (0.00 mm!)
  const yTopWaistCB = solveScalarMonotone(
    -520,
    hipY - 38,
    targetBackPanelRiseMm,
    (ycand) => buildSeatGeometryForTopY(ycand).totalRiseArcMm,
    24
  );
  const {
    topCB: topWaistCB,
    c1Seat,
    c2Seat,
    cbLen: fullCbUpperLenMm,
    totalRiseArcMm: backRiseArcMm,
  } = buildSeatGeometryForTopY(yTopWaistCB);

  const computeBackTopSSForY = (ySS: number): Point2D => {
    const dy = Math.max(-backWaistW * 0.82, Math.min(backWaistW * 0.82, yTopWaistCB - ySS));
    const dx = Math.sqrt(Math.max(600, backWaistW * backWaistW - dy * dy));
    return pt(roundMm(topWaistCB.x + dx), roundMm(ySS));
  };

  const computeYokeSSFromTop = (topSS: Point2D): Point2D => {
    if (!p.includeBackYoke) return topSS;
    const spanY = Math.max(20, hipY - topSS.y);
    const frac = Math.min(0.65, yokeSSMm / spanY);
    return pt(
      roundMm(topSS.x + (ssHipX - topSS.x) * frac),
      roundMm(topSS.y + yokeSSMm)
    );
  };

  // Solve EXACT yTopWaistSS so Total Back Outseam === Front Outseam === targetOutseamBelowWbMm (0.00 mm exact!)
  const yTopWaistSS = solveSideWaistYForOutseam(targetOutseamBelowWbMm, hipY, (yCand) => {
    const tSS = computeBackTopSSForY(yCand);
    if (p.includeBackYoke) {
      const ykSS = computeYokeSSFromTop(tSS);
      return (
        distance2D(tSS, ykSS) +
        measureOpenChainLengthMm([ykSS, pHipSS, pThighSS, pKneeSS, pHemSS], autoSmooth, 0.34)
      );
    }
    return measureOpenChainLengthMm([tSS, pHipSS, pThighSS, pKneeSS, pHemSS], autoSmooth, 0.34);
  });

  const topWaistSS = computeBackTopSSForY(yTopWaistSS);
  const waistSewLenMm = distance2D(topWaistCB, topWaistSS);

  // Active top edge of Back Panel (Full Waist when yoke hidden, or Yoke Seam along CB line when enabled)
  const yokeCbFrac = Math.min(0.65, yokeCBMm / Math.max(40, fullCbUpperLenMm));
  const yokeSeamCB = p.includeBackYoke
    ? pt(
        roundMm(topWaistCB.x + (pCbHip.x - topWaistCB.x) * yokeCbFrac),
        roundMm(topWaistCB.y + (pCbHip.y - topWaistCB.y) * yokeCbFrac)
      )
    : topWaistCB;
  const yokeSeamSS = computeYokeSSFromTop(topWaistSS);

  const outseamArcMm = roundMm(
    (p.includeBackYoke ? distance2D(topWaistSS, yokeSeamSS) : 0) +
      measureOpenChainLengthMm([yokeSeamSS, pHipSS, pThighSS, pKneeSS, pHemSS], autoSmooth, 0.34)
  );
  const inseamArcMm = roundMm(
    measureOpenChainLengthMm([pHemIn, pKneeIn, pCrotchBack], autoSmooth, 0.34)
  );

  // Smooth C1 Side Seam & Back Inner Seam (ZERO kinks at hip/thigh/inner knee even at extreme sliders!)
  const backSidePts = [yokeSeamSS, pHipSS, pThighSS, pKneeSS, pHemSS];
  const backInseamPts = [pHemIn, pKneeIn, pCrotchBack];

  const backSideSewSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(backSidePts, 0.34)
    : [
        { type: "L", to: pHipSS },
        { type: "L", to: pThighSS },
        { type: "L", to: pKneeSS },
        { type: "L", to: pHemSS },
      ];

  const backInseamSewSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(backInseamPts, 0.34)
    : [
        { type: "L", to: pKneeIn },
        { type: "L", to: pCrotchBack },
      ];

  const sewPath: VectorPath = {
    id: "bck-sew-main",
    kind: "sew",
    closed: true,
    label: "Đường may thân sau (Back Sew)",
    segments: [
      { type: "M", to: yokeSeamCB },
      { type: "L", to: yokeSeamSS },
      ...backSideSewSegs,
      { type: "L", to: pHemMid },
      { type: "L", to: pHemIn },
      ...backInseamSewSegs,
      { type: "C", cp1: c2Seat, cp2: c1Seat, to: pCbHip },
      { type: "L", to: yokeSeamCB },
      { type: "Z" },
    ],
  };

  // Cut boundary (+ seam allowance cleanly offset along smooth normals)
  // Back Side Seam moves +Y down -> right-hand normal (side = -1) points +X (outward).
  // Back Inseam moves -Y up -> right-hand normal (side = -1) points -X (outward).
  const cutBackSidePts = offsetPolylineChain(backSidePts, sa, -1);
  cutBackSidePts[0] = pt(yokeSeamSS.x + sa, yokeSeamSS.y - sa);
  cutBackSidePts[cutBackSidePts.length - 1] = pt(pHemSS.x + sa, pHemSS.y + hemSa);

  const cutBackInseamPts = offsetPolylineChain(backInseamPts, sa, -1);
  cutBackInseamPts[0] = pt(pHemIn.x - sa, pHemIn.y + hemSa);
  cutBackInseamPts[cutBackInseamPts.length - 1] = pt(pCrotchBack.x - sa, pCrotchBack.y - sa * 0.4);

  const cutBackSideSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(cutBackSidePts, 0.34)
    : cutBackSidePts.slice(1).map((v) => ({ type: "L" as const, to: v }));

  const cutBackInseamSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers(cutBackInseamPts, 0.34)
    : cutBackInseamPts.slice(1).map((v) => ({ type: "L" as const, to: v }));

  const cutCbTop = pt(yokeSeamCB.x - sa, yokeSeamCB.y - sa);
  const cutCbHip = pt(pCbHip.x - sa, pCbHip.y);

  const cutPath: VectorPath = {
    id: "bck-cut-main",
    kind: "cut",
    closed: true,
    label: "Đường cắt thân sau (Back Cut)",
    segments: [
      { type: "M", to: cutCbTop },
      { type: "L", to: cutBackSidePts[0] },
      ...cutBackSideSegs,
      { type: "L", to: pt(pHemMid.x, pHemMid.y + hemSa) },
      { type: "L", to: cutBackInseamPts[0] },
      ...cutBackInseamSegs,
      {
        type: "C",
        cp1: pt(roundMm(c2Seat.x - sa * 0.35), roundMm(c2Seat.y - sa)),
        cp2: pt(roundMm(c1Seat.x - sa), roundMm(c1Seat.y - sa * 0.25)),
        to: cutCbHip,
      },
      { type: "L", to: cutCbTop },
      { type: "Z" },
    ],
  };

  // Back Patch Pocket Placement Outline from WV1499LSB-TD PP FIT RECORD:
  // 1 5/8" (41.3mm) from CB, 1 3/8" (34.9mm) below Yoke @CB, 1 5/8" (41.3mm) below Yoke @SS
  const bpTopW = 158.75; // 6 1/4"
  const bpBotW = 133.35; // 5 1/4"
  const bpSideL = 133.35; // 5 1/4"
  const bpPointL = 158.75; // 6 1/4"
  const bpTL = pt(roundMm(yokeSeamCB.x + 41.3), roundMm(yokeSeamCB.y + 34.9));
  const bpTR = pt(roundMm(bpTL.x + bpTopW), roundMm(yokeSeamSS.y + 41.3));
  const bpMidX = roundMm((bpTL.x + bpTR.x) / 2);
  const bpTopYMid = roundMm((bpTL.y + bpTR.y) / 2);
  const bpBR = pt(roundMm(bpMidX + bpBotW / 2), roundMm(bpTR.y + bpSideL));
  const bpBL = pt(roundMm(bpMidX - bpBotW / 2), roundMm(bpTL.y + bpSideL));
  const bpTip = pt(bpMidX, roundMm(bpTopYMid + bpPointL));

  const internalPaths: VectorPath[] = [
    {
      id: "bck-pkt-placement",
      kind: "internal",
      closed: true,
      label: 'Vị trí dán túi sau (1 5/8" fm CB • 1 3/8" fm Yoke)',
      segments: [
        { type: "M", to: bpTL },
        { type: "L", to: bpTR },
        { type: "L", to: bpBR },
        { type: "L", to: bpTip },
        { type: "L", to: bpBL },
        { type: "Z" },
      ],
    },
    {
      id: "bck-hip-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang mông (Hip 3" above crotch)',
      segments: [
        { type: "M", to: pCbHip },
        { type: "L", to: pHipSS },
      ],
    },
    {
      id: "bck-thigh-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang đùi (Thigh 1" below crotch)',
      segments: [
        { type: "M", to: pThighInExact },
        { type: "L", to: pThighSS },
      ],
    },
    {
      id: "bck-knee-line",
      kind: "internal",
      closed: false,
      label: 'Đường ngang gối (Knee 13" below crotch)',
      segments: [
        { type: "M", to: pKneeIn },
        { type: "L", to: pKneeSS },
      ],
    },
  ];

  const yokeMidPt = pt(
    roundMm((yokeSeamCB.x + yokeSeamSS.x) / 2),
    roundMm((yokeSeamCB.y + yokeSeamSS.y) / 2)
  );

  const notches: Notch[] = [
    {
      id: "bck-notch-yoke-mid",
      point: yokeMidPt,
      cutPoint: pt(yokeMidPt.x, yokeMidPt.y - sa),
      angle: Math.PI / 2,
      depth: 5,
      style: "slit",
      label: "Dấu bấm khớp đô sau (Back Yoke Match)",
    },
    {
      id: "bck-notch-hip-ss",
      point: pHipSS,
      cutPoint: pt(pHipSS.x + sa, pHipSS.y),
      angle: Math.PI,
      depth: 5,
      style: "slit",
      label: 'Dấu bấm vị trí đo mông (3" trên đáy)',
    },
    {
      id: "bck-notch-knee-in",
      point: pKneeIn,
      cutPoint: pt(pKneeIn.x - sa, pKneeIn.y),
      angle: 0,
      depth: 5,
      style: "slit",
      label: "Dấu bấm gối sườn trong",
    },
    {
      id: "bck-notch-knee-ss",
      point: pKneeSS,
      cutPoint: pt(pKneeSS.x + sa, pKneeSS.y),
      angle: Math.PI,
      depth: 5,
      style: "slit",
      label: "Dấu bấm gối sườn ngoài",
    },
  ];

  const defaultGrain = {
    start: pt(originX, roundMm(thighY + 90)),
    end: pt(originX, roundMm(yHem - 140)),
  };
  const fixedG = options?.fixedGrainlines?.["back-panel"];

  const bbox = computePathsBoundingBox([cutPath]);
  const areaVerts = [
    pt(yokeSeamCB.x - sa, yokeSeamCB.y - sa),
    pt(yokeSeamSS.x + sa, yokeSeamSS.y - sa),
    pt(pThighSS.x + sa, pThighSS.y),
    pt(pHemSS.x + sa, pHemSS.y + hemSa),
    pt(pHemIn.x - sa, pHemIn.y + hemSa),
    pt(pCrotchBack.x - sa, pCrotchBack.y),
  ];

  const piece: PatternPiece = {
    id: "back-panel",
    code: "BCK-01",
    name: "Thân sau quần Jean",
    englishName: "Back Leg Panel",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Self Pair)",
    material: "self",
    materialCode: "C",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths,
    notches,
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [
      {
        id: "dim-bck-outseam",
        from: topWaistSS,
        to: pHemSS,
        label: `Outseam TS = ${roundCm(outseamArcMm / 10 + p.waistbandHeight, 1)} cm`,
        kind: "linear",
        offsetMm: -56,
      },
      {
        id: "dim-bck-hem",
        from: pHemIn,
        to: pHemSS,
        label: `Ống sau = ${roundCm(backHemW / 10, 1)} cm`,
        kind: "linear",
        offsetMm: 46,
      },
    ],
    labelAnchor: pt(originX, roundMm(kneeY - 70)),
    keyPoints: [
      { id: "b-kp-1", code: "B1", label: p.includeBackYoke ? "Đường đô giữa sau (Back Yoke CB)" : "Eo giữa sau (Back Waist CB)", point: yokeSeamCB },
      { id: "b-kp-2", code: "B2", label: p.includeBackYoke ? "Đường đô sườn (Back Yoke SS)" : "Eo sườn sau (Back Waist SS)", point: yokeSeamSS },
      { id: "b-kp-3", code: "B3", label: "Mông sườn ngoài (Back Hip SS)", point: pHipSS },
      { id: "b-kp-4", code: "B4", label: "Lai giữa ống sau (Back Hem Mid)", point: pHemMid },
      { id: "b-kp-5", code: "B5", label: "Gối sườn trong (Back Knee In)", point: pKneeIn },
      { id: "b-kp-6", code: "B6", label: "Đầu đáy sau (Back Crotch Pt)", point: pCrotchBack },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolygonAreaMm2(areaVerts),
    },
  };

  return {
    piece,
    yokeSeamCB,
    yokeSeamSS,
    topWaistCB,
    topWaistSS,
    waistSewLenMm,
    outseamArcMm,
    inseamArcMm,
    backRiseArcMm: roundMm(backRiseArcMm),
  };
}

/**
 * PIECE 3: YKE-01 — ĐÔ SAU (Back Yoke — Cut ×2, Optional Advanced Sub-Detail)
 * Top edge length matches Back Waist Sew Edge exactly.
 */
function buildBackYokePiece(
  p: BaggyJeanParams,
  originX: number,
  topY: number,
  exactBackWaistSewMm: number,
  options?: BaggyJeanGeometryOptions
): PatternPiece {
  const sa = roundMm(p.seamAllowance * 10);
  const yokeW = roundMm(exactBackWaistSewMm);
  const hCB = roundMm(p.backYokeCenter * 10);
  const hSS = roundMm(p.backYokeSide * 10);

  // Exact top sew edge length = exactBackWaistSewMm
  const topSlope = 10;
  const dxTop = Math.sqrt(Math.max(400, yokeW * yokeW - topSlope * topSlope));
  const xL = roundMm(originX - dxTop / 2);
  const xR = roundMm(originX + dxTop / 2);
  const v0 = pt(xL, topY); // Top CB
  const v1 = pt(xR, roundMm(topY + topSlope)); // Top SS
  const v2 = pt(xR, roundMm(topY + topSlope + hSS)); // Bot SS
  const v3 = pt(xL, roundMm(topY + hCB)); // Bot CB

  const sewVerts = [v0, v1, v2, v3];
  const cutVerts = offsetClosedPolygon(sewVerts, [sa, sa, sa, sa]);

  const sewPath: VectorPath = {
    id: "yke-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: sewVerts[0] },
      { type: "L", to: sewVerts[1] },
      { type: "L", to: sewVerts[2] },
      { type: "L", to: sewVerts[3] },
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: "yke-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: cutVerts[0] },
      { type: "L", to: cutVerts[1] },
      { type: "L", to: cutVerts[2] },
      { type: "L", to: cutVerts[3] },
      { type: "Z" },
    ],
  };

  const midY = roundMm(topY + (hCB + hSS) / 3);
  const defaultGrain = p.revisedGrainlines
    ? {
        // *Change Grainlines R&D Note: cross-grain along yoke width
        start: pt(roundMm(originX - yokeW * 0.32), midY),
        end: pt(roundMm(originX + yokeW * 0.32), midY),
      }
    : {
        start: pt(originX, roundMm(topY + 6)),
        end: pt(originX, roundMm(topY + hCB - 6)),
      };
  const fixedG = options?.fixedGrainlines?.["back-yoke"];

  const botMid = pt(originX, roundMm((v2.y + v3.y) / 2));
  const bbox = computePathsBoundingBox([cutPath]);

  return {
    id: "back-yoke",
    code: "YKE-01",
    name: 'Đô sau (2" / 3/4")',
    englishName: "Back Yoke",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Self Pair)",
    material: "self",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [
      {
        id: "yke-notch-mid",
        point: botMid,
        cutPoint: pt(botMid.x, botMid.y + sa),
        angle: -Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Dấu bấm khớp thân sau",
      },
    ],
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: p.revisedGrainlines
        ? "Canh sợi ngang (*Change Grainlines R&D)"
        : "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [],
    labelAnchor: pt(originX, midY),
    keyPoints: [
      { id: "y-kp-1", code: "Y1", label: "Đô giữa sau trên (Yoke CB Top)", point: v0 },
      { id: "y-kp-2", code: "Y2", label: "Đô sườn trên (Yoke SS Top)", point: v1 },
      { id: "y-kp-3", code: "Y3", label: "Đô giữa sau dưới (Yoke CB Bot)", point: v3 },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolygonAreaMm2(cutVerts),
    },
  };
}

/**
 * PIECE 4: WBD-01 — CẠP LƯNG CONG / THẲNG (Contour / Straight Waistband — Cut ×2)
 * Bottom sew-attachment edge matches `2 × (Front Waist Sew + Back Waist Sew)` to 0.00 mm across ALL sizes!
 */
function buildJeanWaistbandPiece(
  p: BaggyJeanParams,
  centerX: number,
  anchorTopY: number,
  frontWaistSewMm: number,
  backWaistSewMm: number,
  options?: BaggyJeanGeometryOptions
): PatternPiece {
  const sa = roundMm(p.seamAllowance * 10);
  // Exact 1:1 bottom sew attachment length matching 2 × (Front Waist Sew + Back Waist Sew) — 0.00 cm discrepancy!
  const halfAttachMm = roundMm(frontWaistSewMm + backWaistSewMm);
  const totalLenMm = roundMm(halfAttachMm * 2);
  const heightMm = roundMm(p.waistbandHeight * 10);
  const ssRatio = frontWaistSewMm / Math.max(1, totalLenMm);

  const sewPaths: VectorPath[] = [];
  const cutPaths: VectorPath[] = [];
  const internalPaths: VectorPath[] = [];
  const notches: Notch[] = [];
  let grainline = {
    start: pt(centerX - 110, anchorTopY + heightMm / 2),
    end: pt(centerX + 110, anchorTopY + heightMm / 2),
    label: "Canh sợi ngang cạp (Waistband Grain)",
  };
  let labelAnchor = pt(centerX, anchorTopY + heightMm / 2);
  let areaMm2 = 0;
  let keyPoints: PatternPiece["keyPoints"] = [];

  if (p.waistbandType === "straight") {
    const halfW = roundMm(totalLenMm / 2);
    const yT = roundMm(anchorTopY);
    const yB = roundMm(anchorTopY + heightMm);

    sewPaths.push({
      id: "wbd-sew-straight",
      kind: "sew",
      closed: true,
      segments: [
        { type: "M", to: pt(centerX - halfW, yT) },
        { type: "L", to: pt(centerX, yT) },
        { type: "L", to: pt(centerX + halfW, yT) },
        { type: "L", to: pt(centerX + halfW, yB) },
        { type: "L", to: pt(centerX, yB) },
        { type: "L", to: pt(centerX - halfW, yB) },
        { type: "Z" },
      ],
    });

    cutPaths.push({
      id: "wbd-cut-straight",
      kind: "cut",
      closed: true,
      segments: [
        { type: "M", to: pt(centerX - halfW - sa, yT - sa) },
        { type: "L", to: pt(centerX, yT - sa) },
        { type: "L", to: pt(centerX + halfW + sa, yT - sa) },
        { type: "L", to: pt(centerX + halfW + sa, yB + sa) },
        { type: "L", to: pt(centerX, yB + sa) },
        { type: "L", to: pt(centerX - halfW - sa, yB + sa) },
        { type: "Z" },
      ],
    });

    const ssLeftX = roundMm(centerX - halfW + frontWaistSewMm);
    const ssRightX = roundMm(centerX + halfW - frontWaistSewMm);
    notches.push(
      {
        id: "wbd-notch-cb",
        point: pt(centerX, yB),
        cutPoint: pt(centerX, yB + sa),
        angle: -Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Giữa sau (CB)",
      },
      {
        id: "wbd-notch-ss-l",
        point: pt(ssLeftX, yB),
        cutPoint: pt(ssLeftX, yB + sa),
        angle: -Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Khớp sườn trái (Side Seam L)",
      },
      {
        id: "wbd-notch-ss-r",
        point: pt(ssRightX, yB),
        cutPoint: pt(ssRightX, yB + sa),
        angle: -Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Khớp sườn phải (Side Seam R)",
      }
    );

    keyPoints = [
      { id: "w-kp-1", code: "W1", label: "Đầu cạp trái (WB Left)", point: pt(centerX - halfW, yT) },
      { id: "w-kp-2", code: "W2", label: "Giữa cạp (WB CB)", point: pt(centerX, yT) },
      { id: "w-kp-3", code: "W3", label: "Đầu cạp phải (WB Right)", point: pt(centerX + halfW, yT) },
    ];
    areaMm2 = roundMm((totalLenMm + 2 * sa) * (heightMm + 2 * sa));
  } else {
    // Low-rise contour waistband:
    // TOP sew edge (`rTop * sweepRad`) === EXACT `p.waist * 10` ("Vòng eo lấy theo cạnh trên của lưng")!
    // BOTTOM sew edge (`rBot * sweepRad`) === EXACT `2 × (Front Waist Sew + Back Waist Sew)` (0.00 mm match!)
    const wbSpec = computeCurvedWaistbandSpecMm(
      p,
      options?.fixedWaistbandRTopMm ??
        (options?.fixedWaistbandRBotMm !== undefined
          ? Math.max(160, options.fixedWaistbandRBotMm - heightMm)
          : undefined)
    );
    const { rTop, rBot, sweepRad } = wbSpec;
    const arcCenter = pt(centerX, roundMm(anchorTopY - rTop));
    const midAngle = Math.PI / 2;
    const startAngle = midAngle - sweepRad / 2;
    const endAngle = midAngle + sweepRad / 2;

    sewPaths.push({
      id: "wbd-sew-curved",
      kind: "sew",
      closed: true,
      segments: createAnnularSectorSegments({
        center: arcCenter,
        innerRadius: rTop,
        outerRadius: rBot,
        startAngle,
        endAngle,
      }),
    });

    const offsetRes = createOffsetAnnularSectorSegments({
      center: arcCenter,
      innerRadius: rTop,
      outerRadius: rBot,
      startAngle,
      endAngle,
      innerSa: sa,
      outerSa: sa,
      sideSa: sa,
    });

    cutPaths.push({
      id: "wbd-cut-curved",
      kind: "cut",
      closed: true,
      segments: offsetRes.segments,
    });

    internalPaths.push({
      id: "wbd-cb-line",
      kind: "internal",
      closed: false,
      segments: [
        { type: "M", to: polarPoint(arcCenter, rTop, midAngle) },
        { type: "L", to: polarPoint(arcCenter, rBot, midAngle) },
      ],
    });

    notches.push(
      {
        id: "wbd-notch-cb",
        point: polarPoint(arcCenter, rBot, midAngle),
        cutPoint: polarPoint(arcCenter, offsetRes.outerCutRadius, midAngle),
        angle: midAngle + Math.PI,
        depth: 5,
        style: "slit",
        label: "Giữa sau (CB)",
      },
      {
        id: "wbd-notch-ss-r",
        point: polarPoint(arcCenter, rBot, startAngle + sweepRad * ssRatio),
        cutPoint: polarPoint(
          arcCenter,
          offsetRes.outerCutRadius,
          startAngle + sweepRad * ssRatio
        ),
        angle: startAngle + sweepRad * ssRatio + Math.PI,
        depth: 5,
        style: "slit",
        label: "Khớp sườn phải (Side Seam R)",
      },
      {
        id: "wbd-notch-ss-l",
        point: polarPoint(arcCenter, rBot, endAngle - sweepRad * ssRatio),
        cutPoint: polarPoint(
          arcCenter,
          offsetRes.outerCutRadius,
          endAngle - sweepRad * ssRatio
        ),
        angle: endAngle - sweepRad * ssRatio + Math.PI,
        depth: 5,
        style: "slit",
        label: "Khớp sườn trái (Side Seam L)",
      }
    );

    keyPoints = [
      { id: "w-kp-1", code: "W1", label: "Đầu cạp phải (WB Start)", point: polarPoint(arcCenter, rTop, startAngle) },
      { id: "w-kp-2", code: "W2", label: "Giữa cạp (WB CB)", point: polarPoint(arcCenter, rTop, midAngle) },
      { id: "w-kp-3", code: "W3", label: "Đầu cạp trái (WB End)", point: polarPoint(arcCenter, rTop, endAngle) },
    ];

    labelAnchor = polarPoint(arcCenter, roundMm(rTop + heightMm / 2), midAngle);
    areaMm2 = roundMm(
      0.5 *
        sweepRad *
        (offsetRes.outerCutRadius ** 2 - offsetRes.innerCutRadius ** 2)
    );
  }

  const fixedG = options?.fixedGrainlines?.["waistband"];
  grainline = {
    start: fixedG?.start ?? pt(centerX - 110, roundMm(anchorTopY + heightMm / 2)),
    end: fixedG?.end ?? pt(centerX + 110, roundMm(anchorTopY + heightMm / 2)),
    label: "Canh sợi cạp (Contour Waistband Grain)",
  };

  const bbox = computePathsBoundingBox(cutPaths);

  return {
    id: "waistband",
    code: "WBD-01",
    name:
      p.waistbandType === "curved"
        ? `Cạp lưng cong (${roundCm(p.waistbandHeight, 1)} cm)`
        : `Cạp lưng thẳng (${roundCm(p.waistbandHeight, 1)} cm)`,
    englishName:
      p.waistbandType === "curved"
        ? 'Contour Waistband (1 5/8")'
        : 'Straight Waistband (1 5/8")',
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Outer + Inner Band)",
    material: "self",
    materialCode: "C",
    sewPaths,
    cutPaths,
    internalPaths,
    notches,
    grainline,
    dimensions: [],
    labelAnchor,
    keyPoints,
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: roundMm(
        cutPaths.reduce((s, cp) => s + computePathPerimeter(cp), 0)
      ),
      sewPerimeterMm: roundMm(
        sewPaths.reduce((s, sp) => s + computePathPerimeter(sp), 0)
      ),
      areaMm2,
    },
  };
}

/**
 * Helper for standard 5-Pocket Denim Detail Pieces (Back Patch Pocket, Coin Pocket, Fly Shield, Belt Loop)
 */
function buildPentagonPocketPiece(cfg: {
  id: string;
  code: string;
  name: string;
  englishName: string;
  cutQuantity: number;
  cutNote: string;
  centerX: number;
  topY: number;
  topW: number;
  botW: number;
  sideL: number;
  pointL: number;
  sa: number;
  topTurnMm: number;
}): PatternPiece {
  const halfT = roundMm(cfg.topW / 2);
  const halfB = roundMm(cfg.botW / 2);
  const v0 = pt(cfg.centerX - halfT, cfg.topY);
  const v1 = pt(cfg.centerX + halfT, cfg.topY);
  const v2 = pt(cfg.centerX + halfB, roundMm(cfg.topY + cfg.sideL));
  const v3 = pt(cfg.centerX, roundMm(cfg.topY + cfg.pointL));
  const v4 = pt(cfg.centerX - halfB, roundMm(cfg.topY + cfg.sideL));

  const sewVerts = [v0, v1, v2, v3, v4];
  const cutVerts = offsetClosedPolygon(sewVerts, [
    cfg.topTurnMm,
    cfg.sa,
    cfg.sa,
    cfg.sa,
    cfg.sa,
  ]);

  const sewPath: VectorPath = {
    id: `${cfg.id}-sew`,
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: sewVerts[0] },
      ...sewVerts.slice(1).map((p) => ({ type: "L" as const, to: p })),
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: `${cfg.id}-cut`,
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: cutVerts[0] },
      ...cutVerts.slice(1).map((p) => ({ type: "L" as const, to: p })),
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: cfg.id,
    code: cfg.code,
    name: cfg.name,
    englishName: cfg.englishName,
    cutQuantity: cfg.cutQuantity,
    cutNote: cfg.cutNote,
    material: "self",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [
      {
        id: `${cfg.id}-fold`,
        kind: "fold",
        closed: false,
        segments: [
          { type: "M", to: v0 },
          { type: "L", to: v1 },
        ],
      },
    ],
    notches: [
      {
        id: `${cfg.id}-notch-l`,
        point: v0,
        cutPoint: pt(v0.x - cfg.sa, v0.y),
        angle: 0,
        depth: 4,
        style: "slit",
        label: "Đường gấp miệng túi",
      },
      {
        id: `${cfg.id}-notch-r`,
        point: v1,
        cutPoint: pt(v1.x + cfg.sa, v1.y),
        angle: Math.PI,
        depth: 4,
        style: "slit",
        label: "Đường gấp miệng túi",
      },
    ],
    grainline: {
      start: pt(cfg.centerX, roundMm(cfg.topY + 20)),
      end: pt(cfg.centerX, roundMm(cfg.topY + cfg.pointL - 22)),
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [],
    labelAnchor: pt(cfg.centerX, roundMm(cfg.topY + cfg.sideL * 0.52)),
    keyPoints: [
      { id: `${cfg.id}-kp1`, code: `${cfg.code.slice(0, 1)}1`, label: "Góc trên trái", point: v0 },
      { id: `${cfg.id}-kp2`, code: `${cfg.code.slice(0, 1)}2`, label: "Đỉnh nhọn đáy túi", point: v3 },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolygonAreaMm2(cutVerts),
    },
  };
}

function buildFlyShieldPiece(
  centerX: number,
  topY: number,
  sa: number
): PatternPiece {
  // J-Stitch Fly Shield: 5" (127mm) L × 1 1/2" (38.1mm) W + 8mm ease
  const w = 46;
  const h = 132;
  const xL = roundMm(centerX - w / 2);
  const xR = roundMm(centerX + w / 2);
  const yB = roundMm(topY + h);

  const sewPath: VectorPath = {
    id: "fly-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pt(xL, topY) },
      { type: "L", to: pt(xR, topY) },
      { type: "L", to: pt(xR, yB) },
      {
        type: "C",
        cp1: pt(roundMm(xR - 22), yB),
        cp2: pt(xL, roundMm(yB - 14)),
        to: pt(xL, roundMm(yB - 34)),
      },
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: "fly-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: pt(xL - sa, topY - sa) },
      { type: "L", to: pt(xR + sa, topY - sa) },
      { type: "L", to: pt(xR + sa, yB + sa) },
      {
        type: "C",
        cp1: pt(roundMm(xR - 22), yB + sa),
        cp2: pt(xL - sa, roundMm(yB - 14)),
        to: pt(xL - sa, roundMm(yB - 34)),
      },
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: "fly-shield",
    code: "FLY-01",
    name: 'Mo-guết khóa kéo (5" × 1.5")',
    englishName: "J-Fly Shield & Facing",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Fly Facing + Shield)",
    material: "self",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [],
    grainline: {
      start: pt(centerX, roundMm(topY + 18)),
      end: pt(centerX, roundMm(yB - 24)),
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [],
    labelAnchor: pt(centerX, roundMm(topY + h / 2)),
    keyPoints: [
      { id: "fly-kp1", code: "J1", label: "Đỉnh đáp khóa", point: pt(xR, topY) },
      { id: "fly-kp2", code: "J2", label: "Đáy đáp khóa", point: pt(xR, yB) },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: roundMm((w + 2 * sa) * (h + 2 * sa) * 0.92),
    },
  };
}

function buildBeltLoopPiece(centerX: number, topY: number): PatternPiece {
  // <BELTLOOP>: 2 1/2"(L) × 5/8"(W) finished -> 63.5mm × 15.88mm (cut folded 3x width ≈ 42mm × 82mm)
  const cutW = 42;
  const cutH = 82;
  const xL = roundMm(centerX - cutW / 2);
  const xR = roundMm(centerX + cutW / 2);
  const yB = roundMm(topY + cutH);

  const cutPath: VectorPath = {
    id: "blp-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: pt(xL, topY) },
      { type: "L", to: pt(xR, topY) },
      { type: "L", to: pt(xR, yB) },
      { type: "L", to: pt(xL, yB) },
      { type: "Z" },
    ],
  };

  const sewPath: VectorPath = {
    id: "blp-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pt(roundMm(centerX - 8), roundMm(topY + 9)) },
      { type: "L", to: pt(roundMm(centerX + 8), roundMm(topY + 9)) },
      { type: "L", to: pt(roundMm(centerX + 8), roundMm(yB - 9)) },
      { type: "L", to: pt(roundMm(centerX - 8), roundMm(yB - 9)) },
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: "belt-loop",
    code: "BLP-01",
    name: 'Đỉa quần (2 1/2" × 5/8")',
    englishName: "Belt Loop (5 PCS)",
    cutQuantity: 5,
    cutNote: "Cắt ×5 (Cut 5 — 2 Front, 2 Side, 1 CB)",
    material: "self",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [],
    grainline: {
      start: pt(centerX, roundMm(topY + 14)),
      end: pt(centerX, roundMm(yB - 14)),
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [],
    labelAnchor: pt(centerX, roundMm(topY + cutH / 2)),
    keyPoints: [
      { id: "blp-kp1", code: "L1", label: "Đầu đỉa", point: pt(centerX, topY) },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: roundMm(cutW * cutH),
    },
  };
}

/**
 * Rigid isometric 90° CCW rotation into standard industrial horizontal CAD orientation
 * (Gerber AccuMark / Optitex / Lectra: Waist on LEFT, Hem on RIGHT, Grainline HORIZONTAL `←→`!).
 * Maps local vertical point `(x, y)` -> `(y, -x + shiftY)` with 0.0000 mm metric distortion!
 */
function rotatePieceToHorizontalCad(
  piece: PatternPiece,
  shiftY: number,
  fixedGrain?: { start: Point2D; end: Point2D }
): PatternPiece {
  const rotPt = (p: Point2D): Point2D => pt(p.y, -p.x + shiftY);
  const rotSeg = (seg: PathSegment): PathSegment => {
    if (seg.type === "M" || seg.type === "L") {
      return { ...seg, to: rotPt(seg.to) };
    }
    if (seg.type === "C") {
      return {
        ...seg,
        cp1: rotPt(seg.cp1),
        cp2: rotPt(seg.cp2),
        to: rotPt(seg.to),
      };
    }
    if (seg.type === "A") {
      return {
        ...seg,
        to: rotPt(seg.to),
        center: seg.center ? rotPt(seg.center) : undefined,
        startAngle:
          seg.startAngle !== undefined ? seg.startAngle - Math.PI / 2 : undefined,
        endAngle:
          seg.endAngle !== undefined ? seg.endAngle - Math.PI / 2 : undefined,
      };
    }
    return seg;
  };
  const rotPath = (vp: VectorPath): VectorPath => ({
    ...vp,
    segments: vp.segments.map(rotSeg),
  });

  const sewPaths = piece.sewPaths.map(rotPath);
  const cutPaths = piece.cutPaths.map(rotPath);
  const internalPaths = piece.internalPaths.map(rotPath);
  const notches: Notch[] = piece.notches.map((n) => ({
    ...n,
    point: rotPt(n.point),
    cutPoint: n.cutPoint ? rotPt(n.cutPoint) : undefined,
    angle: n.angle - Math.PI / 2,
  }));
  const grainline = {
    ...piece.grainline,
    start: fixedGrain?.start ?? rotPt(piece.grainline.start),
    end: fixedGrain?.end ?? rotPt(piece.grainline.end),
    label: "Canh sợi ngang chuẩn CAD (Horizontal Grain)",
  };
  const dimensions = piece.dimensions.map((d) => ({
    ...d,
    from: rotPt(d.from),
    to: rotPt(d.to),
  }));
  const keyPoints = piece.keyPoints.map((kp) => ({
    ...kp,
    point: rotPt(kp.point),
  }));
  const bbox = computePathsBoundingBox(cutPaths);

  return {
    ...piece,
    sewPaths,
    cutPaths,
    internalPaths,
    notches,
    grainline,
    dimensions,
    labelAnchor: rotPt(piece.labelAnchor),
    keyPoints,
    bbox,
    metrics: {
      ...piece.metrics,
      widthMm: bbox.width,
      heightMm: bbox.height,
    },
  };
}

/**
 * Generate full 2D CAD Geometry for WV1499LSB-TD — 9 1/2" Low Super Baggy Jean.
 * Oriented HORIZONTALLY (Waist Left -> Hem Right, Horizontal Grainline) matching Gerber/Optitex/Lectra!
 */
export function generateBaggyJeanGeometry(
  rawParams: ParamValues,
  options?: BaggyJeanGeometryOptions
): PatternGeometryResult {
  const p = parseBaggyJeanParams(rawParams);
  const sa = roundMm(p.seamAllowance * 10);
  const fixedRTopMm =
    options?.fixedWaistbandRTopMm ??
    (options?.fixedWaistbandRBotMm !== undefined
      ? Math.max(160, options.fixedWaistbandRBotMm - p.waistbandHeight * 10)
      : undefined);

  // Curved waistband TOP sew edge = EXACT p.waist; trouser waist attachment = waistband BOTTOM sew edge!
  const wbSpec = computeCurvedWaistbandSpecMm(p, fixedRTopMm);
  const widths = computeTrouserPanelWidthsMm(p, wbSpec.bottomLenMm);

  // Build Front & Back panels in clean local grainline=0 coordinates, then rigidly rotate 90° CCW to Horizontal CAD!
  const localOpts = options ? { ...options, fixedGrainlines: undefined } : undefined;
  const {
    piece: frontVert,
    waistSewLenMm: frontWaistSewMm,
    outseamArcMm: frontOutseamArcMm,
    yHemMm: sharedYHemMm,
  } = buildFrontPanel(p, wbSpec.bottomLenMm, localOpts);

  const {
    piece: backVert,
    waistSewLenMm: backWaistSewMm,
    outseamArcMm: backOutseamArcMm,
  } = buildBackPanel(p, 0, wbSpec.bottomLenMm, sharedYHemMm, localOpts);

  const frontPiece = rotatePieceToHorizontalCad(
    frontVert,
    0,
    options?.fixedGrainlines?.["front-panel"]
  );

  // Stack Back Panel neatly directly BELOW Front Panel (aligned X columns, generous vertical gap!)
  const backRowY =
    options?.backRowY ??
    roundMm(frontPiece.bbox.maxY + Math.max(widths.backThighW, widths.backHipW) * 0.62 + 135);
  const backPiece = rotatePieceToHorizontalCad(
    backVert,
    backRowY,
    options?.fixedGrainlines?.["back-panel"]
  );

  // Secondary pieces (Waistband, optional Yoke & 5 Pockets) cleanly aligned horizontally below Back Panel
  const midLayoutX = roundMm(
    (Math.min(frontPiece.bbox.minX, backPiece.bbox.minX) +
      Math.max(frontPiece.bbox.maxX, backPiece.bbox.maxX)) /
      2
  );
  const auxBaseY =
    options?.auxAnchorY ??
    roundMm(Math.max(frontPiece.bbox.maxY, backPiece.bbox.maxY) + 125);

  // Exact bottom-edge waistband length = 2 × (Front Waist Sew + Back Waist Sew) -> 0.00 mm diff!
  const wbTotalLenMm = roundMm(2 * (frontWaistSewMm + backWaistSewMm));
  const wbRise =
    p.waistbandType === "curved"
      ? roundMm(wbSpec.rTop * (1 - Math.cos(wbSpec.sweepRad / 2)) + sa)
      : sa;

  const waistbandPiece = buildJeanWaistbandPiece(
    p,
    midLayoutX,
    roundMm(auxBaseY + wbRise),
    frontWaistSewMm,
    backWaistSewMm,
    options
  );

  const pieces: PatternPiece[] = [frontPiece, backPiece, waistbandPiece];

  const row2Y = roundMm(waistbandPiece.bbox.maxY + 85);
  let cursorRow2X = roundMm(Math.min(frontPiece.bbox.minX, backPiece.bbox.minX) + 140);

  if (p.includeBackYoke) {
    const backYokePiece = buildBackYokePiece(
      p,
      cursorRow2X,
      row2Y,
      backWaistSewMm,
      options
    );
    pieces.push(backYokePiece);
    cursorRow2X = roundMm(backYokePiece.bbox.maxX + 135);
  }

  if (p.includeFivePockets) {
    const backPocketPiece = buildPentagonPocketPiece({
      id: "back-pocket",
      code: "BPK-01",
      name: 'Túi sau ngũ giác (6 1/4" × 6 1/4")',
      englishName: "Back Patch Pocket",
      cutQuantity: 2,
      cutNote: "Cắt ×2 (Cut 2 — Back Left & Right)",
      centerX: cursorRow2X,
      topY: row2Y,
      topW: 158.75, // 6 1/4"
      botW: 133.35, // 5 1/4"
      sideL: 133.35, // 5 1/4"
      pointL: 158.75, // 6 1/4"
      sa: 10,
      topTurnMm: 22, // 7/8" top double-turn hem
    });

    const coinPocketPiece = buildPentagonPocketPiece({
      id: "coin-pocket",
      code: "CPK-01",
      name: 'Túi đồng hồ (3" × 3")',
      englishName: "Coin Pocket",
      cutQuantity: 1,
      cutNote: "Cắt ×1 (Cut 1 — Right Front)",
      centerX: roundMm(backPocketPiece.bbox.maxX + 95),
      topY: row2Y,
      topW: 76.2, // 3"
      botW: 69.85, // 2 3/4"
      sideL: 66.68, // 2 5/8"
      pointL: 76.2, // 3"
      sa: 10,
      topTurnMm: 16,
    });

    const flyShieldPiece = buildFlyShieldPiece(
      roundMm(coinPocketPiece.bbox.maxX + 85),
      row2Y,
      sa
    );

    const beltLoopPiece = buildBeltLoopPiece(
      roundMm(flyShieldPiece.bbox.maxX + 75),
      row2Y
    );

    pieces.push(backPocketPiece, coinPocketPiece, flyShieldPiece, beltLoopPiece);
  }

  const bbox = mergeBoundingBoxes(pieces.map((pc) => pc.bbox));
  const outseamCm = roundCm(p.outseam, 1);
  const totalRiseCurveCm = roundCm(p.frontRise + p.backRise, 1);

  const formulas: FormulaItem[] = [
    {
      id: "waist-shift",
      symbol: "Lưng T/S (+4)",
      label: "Thân sau chồm thân trước chuẩn +4.0 cm (Lưng = Mông = Đùi = Gối = Lai)",
      expression: "TT = Eo/4 − 2cm | TS = Eo/4 + 2cm",
      substitution: `TT ${roundCm(widths.frontWaistW / 10, 2)} cm | TS ${roundCm(widths.backWaistW / 10, 2)} cm`,
      valueCm: roundCm((widths.backWaistW - widths.frontWaistW) / 10, 2),
      valueMm: roundMm(widths.backWaistW - widths.frontWaistW),
      displayValue: `${roundCm(widths.frontWaistW / 10, 1)} / ${roundCm(widths.backWaistW / 10, 1)} cm (+4.0)`,
    },
    {
      id: "wbd-match",
      symbol: "Khớp Cạp",
      label: "Chiều dài mép may Cạp lưng WBD-01 khớp 100% (TT + TS)",
      expression: "2 × (Lưng TT + Lưng TS) = L_cạp",
      substitution: `2 × (${roundCm(frontWaistSewMm / 10, 2)} + ${roundCm(backWaistSewMm / 10, 2)}) = ${roundCm(wbTotalLenMm / 10, 2)} cm`,
      valueCm: roundCm(wbTotalLenMm / 10, 2),
      valueMm: wbTotalLenMm,
      displayValue: `${roundCm(wbTotalLenMm / 10, 2)} cm (Δ 0.00)`,
    },
    {
      id: "thigh-split",
      symbol: "Đùi T/S (+4)",
      label: "Phân bổ đùi Trước / Sau (TS chồm TT đúng 4.0 cm)",
      expression: "TT = Đùi/2 − 2cm | TS = Đùi/2 + 2cm",
      substitution: `${roundCm(widths.frontThighW / 10, 2)} cm / ${roundCm(widths.backThighW / 10, 2)} cm`,
      valueCm: roundCm(p.thigh, 1),
      valueMm: roundMm(p.thigh * 10),
      displayValue: `${roundCm(widths.frontThighW / 10, 1)} / ${roundCm(widths.backThighW / 10, 1)} cm`,
    },
    {
      id: "hem-ratio",
      symbol: "Gối / Lai (+4)",
      label: "Phân bổ Ống lai Trước / Sau (TS chồm TT đúng 4.0 cm)",
      expression: "TT = Ống/2 − 2cm | TS = Ống/2 + 2cm",
      substitution: `${roundCm(widths.frontHemW / 10, 2)} + ${roundCm(widths.backHemW / 10, 2)} cm`,
      valueCm: roundCm(p.hemOpening, 1),
      valueMm: roundMm(p.hemOpening * 10),
      displayValue: `${roundCm(widths.frontHemW / 10, 1)} / ${roundCm(widths.backHemW / 10, 1)} cm`,
    },
    {
      id: "outseam-len",
      symbol: "Dài sườn ngoài",
      label: "Sườn ngoài TT = Sườn ngoài TS (chỉ chạy trên sườn ngoài, Δ 0.00 mm)",
      expression: "Outseam TT = Outseam TS = targetOutseam",
      substitution: `TT ${roundCm(frontOutseamArcMm / 10 + p.waistbandHeight, 2)} cm = TS ${roundCm(backOutseamArcMm / 10 + p.waistbandHeight, 2)} cm (Δ ${roundMm(Math.abs(frontOutseamArcMm - backOutseamArcMm))} mm)`,
      valueCm: outseamCm,
      valueMm: roundMm(outseamCm * 10),
    },
    {
      id: "total-crotch",
      symbol: "Vòng đáy",
      label: "Tổng vòng đáy trước + sau (Total Rise Curve)",
      expression: "frontRise + backRise",
      substitution: `${p.frontRise} + ${p.backRise}`,
      valueCm: totalRiseCurveCm,
      valueMm: roundMm(totalRiseCurveCm * 10),
    },
  ];

  const totalCutPieces = pieces.reduce((acc, pc) => acc + pc.cutQuantity, 0);
  const totalAreaM2 = roundCm(
    pieces.reduce((acc, pc) => acc + pc.metrics.areaMm2 * pc.cutQuantity, 0) /
      1_000_000,
    3
  );
  const estimatedFabricWidthCm = 150;
  const estimatedFabricLengthCm = roundCm((totalAreaM2 / 1.44) * 1.15 * 100, 1);

  const warnings: string[] = [];
  const riseSpanCm = p.outseam - p.inseam;
  if (riseSpanCm > p.frontRise + 7.5) {
    warnings.push(
      `Dài sườn ngoài (Outseam = ${roundCm(p.outseam, 1)} cm) đang lớn hơn Dài sườn trong + Đáy trước (${roundCm(p.inseam + p.frontRise, 1)} cm) tới ${roundCm(riseSpanCm - p.frontRise, 1)} cm. Hãy kiểm tra lại thông số Outseam để cạnh lưng không bị kéo dốc.`
    );
  } else if (riseSpanCm < p.frontRise - 3.5) {
    warnings.push(
      `Dài sườn ngoài (Outseam = ${roundCm(p.outseam, 1)} cm) đang nhỏ hơn Dài sườn trong + Đáy trước (${roundCm(p.inseam + p.frontRise, 1)} cm). Hãy tăng Outseam cho khớp bảng thông số.`
    );
  }

  return {
    pieces,
    formulas,
    warnings,
    bbox,
    summary: {
      totalCutPieces,
      estimatedFabricWidthCm,
      estimatedFabricLengthCm,
      totalAreaM2,
      metadata: {
        styleCode: "WV1499LSB-TD",
        outseamCm,
        totalRiseCurveCm,
        inseamCm: p.inseam,
      },
    },
  };
}
