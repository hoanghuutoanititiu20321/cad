import {
  catmullRomChainToBeziers,
  computePathPerimeter,
  computePathsBoundingBox,
  distance2D,
  mergeBoundingBoxes,
  offsetPolylineChain,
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
import {
  parseKnitLoungeSetParams,
  type KnitLoungeSetParams,
} from "./schema";

export interface KnitLoungeGeometryOptions {
  row2AnchorY?: number;
  fixedGrainlines?: Record<string, { start: Point2D; end: Point2D }>;
  autoSmooth?: boolean;
}

function approxPolyArea(pts: Point2D[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    a += p1.x * p2.y - p2.x * p1.y;
  }
  return roundMm(Math.abs(a) / 2);
}

/**
 * Compute exact armhole curve arc length for a given armholeDepthMm on Front or Back bodice.
 */
function measureBodiceArmholeArcMm(
  halfChest: number,
  halfShoulder: number,
  shoulderSlopeMm: number,
  armholeDepthMm: number,
  isFront: boolean
): number {
  const pSh = pt(halfShoulder, shoulderSlopeMm);
  const pMid = pt(
    roundMm(halfShoulder - (isFront ? 14 : 6)),
    roundMm(shoulderSlopeMm + (armholeDepthMm - shoulderSlopeMm) * 0.56)
  );
  const pPit = pt(halfChest, armholeDepthMm);
  const segs = catmullRomChainToBeziers([pSh, pMid, pPit], 0.34);
  return computePathPerimeter({
    id: "tmp-arm-solve",
    kind: "sew",
    closed: false,
    segments: [{ type: "M", to: pSh }, ...segs],
  });
}

/**
 * Binary-search the exact shared armholeDepthMm so that Front Armhole + Back Armhole === targetArmholeMm (0.01 mm exact!).
 */
function solveArmholeDepthMm(
  halfChest: number,
  halfShoulder: number,
  shoulderSlopeMm: number,
  targetArmholeMm: number
): number {
  let lo = Math.max(125, shoulderSlopeMm + 90);
  let hi = Math.max(340, targetArmholeMm * 0.72);
  const evalTotal = (d: number) =>
    measureBodiceArmholeArcMm(halfChest, halfShoulder, shoulderSlopeMm, d, true) +
    measureBodiceArmholeArcMm(halfChest, halfShoulder, shoulderSlopeMm, d, false);

  if (evalTotal(lo) >= targetArmholeMm) return roundMm(lo);
  if (evalTotal(hi) <= targetArmholeMm) return roundMm(hi);
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) * 0.5;
    if (evalTotal(mid) < targetArmholeMm) lo = mid;
    else hi = mid;
  }
  return roundMm((lo + hi) * 0.5);
}

/**
 * PIECE 1 & 2: Full symmetric Knit Top Front (V-Neck or Crew Neck) & Back Bodice
 */
function buildTopBodicePiece(
  p: KnitLoungeSetParams,
  isFront: boolean,
  centerX: number,
  topY: number,
  armholeDepthMm: number,
  options?: KnitLoungeGeometryOptions
): { piece: PatternPiece; armholeHalfMm: number; neckHalfMm: number } {
  const sa = roundMm(p.seamAllowance * 10);
  const hemSa = roundMm(p.hemAllowance * 10);
  const autoSmooth = options?.autoSmooth ?? true;
  const isCrew = p.neckStyle === "crew-neck";

  const halfChest = roundMm((p.chest * 10) / 4);
  const halfWaist = roundMm(halfChest * 0.94); // gentle relaxed waist ease
  const halfHem = roundMm(halfChest * 1.02);
  const halfShoulder = roundMm((p.shoulder * 10) / 2);
  const halfNeckW = roundMm(Math.max(76, p.shoulder * 10 * (isCrew ? 0.21 : 0.215)));
  const neckDropMm = isFront
    ? roundMm((isCrew ? p.crewNeckDrop : p.vNeckDrop) * 10)
    : 24;
  const shoulderSlopeMm = 26;
  const bodyLenMm = roundMm(p.topLength * 10);
  const waistY = roundMm(topY + bodyLenMm * 0.62);
  const armY = roundMm(topY + armholeDepthMm);
  const hemY = roundMm(topY + bodyLenMm);

  // Right-half points (mirrored cleanly across centerX)
  const pNeckCenter = pt(centerX, roundMm(topY + neckDropMm));
  const pHspR = pt(roundMm(centerX + halfNeckW), topY);
  const pShR = pt(roundMm(centerX + halfShoulder), roundMm(topY + shoulderSlopeMm));
  const pArmMidR = pt(
    roundMm(centerX + halfShoulder - (isFront ? 14 : 6)),
    roundMm(topY + shoulderSlopeMm + (armholeDepthMm - shoulderSlopeMm) * 0.56)
  );
  const pArmPitR = pt(roundMm(centerX + halfChest), armY);
  const pWaistR = pt(roundMm(centerX + halfWaist), waistY);
  const pHemR = pt(roundMm(centerX + halfHem), hemY);

  // Left-half mirror
  const mirror = (q: Point2D): Point2D => pt(roundMm(2 * centerX - q.x), q.y);
  const pHspL = mirror(pHspR);
  const pShL = mirror(pShR);
  const pArmMidL = mirror(pArmMidR);
  const pArmPitL = mirror(pArmPitR);
  const pWaistL = mirror(pWaistR);
  const pHemL = mirror(pHemR);

  // Smooth C1 chains for Armholes & Side Seams
  const armRSegs = catmullRomChainToBeziers([pShR, pArmMidR, pArmPitR], 0.34);
  const sideRSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers([pArmPitR, pWaistR, pHemR], 0.32)
    : [{ type: "L", to: pWaistR }, { type: "L", to: pHemR }];
  const sideLSegs: PathSegment[] = autoSmooth
    ? catmullRomChainToBeziers([pHemL, pWaistL, pArmPitL], 0.32)
    : [{ type: "L", to: pWaistL }, { type: "L", to: pArmPitL }];
  const armLSegs = catmullRomChainToBeziers([pArmPitL, pArmMidL, pShL], 0.34);

  // Front V-Neck (pointed drop) vs Front Crew Neck (smooth U-round tangent at CF) vs Back shallow round scoop
  const isFrontV = isFront && !isCrew;
  const neckLToCenter: PathSegment = isFrontV
    ? {
        type: "C",
        cp1: pt(roundMm(pHspL.x + halfNeckW * 0.36), roundMm(topY + neckDropMm * 0.44)),
        cp2: pt(roundMm(centerX - halfNeckW * 0.2), roundMm(topY + neckDropMm * 0.82)),
        to: pNeckCenter,
      }
    : isFront
      ? {
          type: "C",
          cp1: pt(roundMm(pHspL.x + halfNeckW * 0.08), roundMm(topY + neckDropMm * 0.72)),
          cp2: pt(roundMm(centerX - halfNeckW * 0.56), roundMm(topY + neckDropMm)),
          to: pNeckCenter,
        }
      : {
          type: "C",
          cp1: pt(roundMm(pHspL.x + halfNeckW * 0.25), roundMm(topY + neckDropMm)),
          cp2: pt(roundMm(centerX - halfNeckW * 0.4), roundMm(topY + neckDropMm)),
          to: pNeckCenter,
        };
  const neckCenterToR: PathSegment = isFrontV
    ? {
        type: "C",
        cp1: pt(roundMm(centerX + halfNeckW * 0.2), roundMm(topY + neckDropMm * 0.82)),
        cp2: pt(roundMm(pHspR.x - halfNeckW * 0.36), roundMm(topY + neckDropMm * 0.44)),
        to: pHspR,
      }
    : isFront
      ? {
          type: "C",
          cp1: pt(roundMm(centerX + halfNeckW * 0.56), roundMm(topY + neckDropMm)),
          cp2: pt(roundMm(pHspR.x - halfNeckW * 0.08), roundMm(topY + neckDropMm * 0.72)),
          to: pHspR,
        }
      : {
          type: "C",
          cp1: pt(roundMm(centerX + halfNeckW * 0.4), roundMm(topY + neckDropMm)),
          cp2: pt(roundMm(pHspR.x - halfNeckW * 0.25), roundMm(topY + neckDropMm)),
          to: pHspR,
        };

  const sewPath: VectorPath = {
    id: isFront ? "e312-top-f-sew" : "e312-top-b-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pHspL },
      neckLToCenter,
      neckCenterToR,
      { type: "L", to: pShR },
      ...armRSegs,
      ...sideRSegs,
      { type: "L", to: pt(centerX, hemY) },
      { type: "L", to: pHemL },
      ...sideLSegs,
      ...armLSegs,
      { type: "L", to: pHspL },
      { type: "Z" },
    ],
  };

  // Cut boundary (+SA on neck/shoulder/armhole/side, +hemSa on bottom hem)
  const cutArmRPts = offsetPolylineChain([pShR, pArmMidR, pArmPitR], sa, -1);
  cutArmRPts[0] = pt(pShR.x + sa, pShR.y - sa * 0.8);
  const cutSideRPts = offsetPolylineChain([pArmPitR, pWaistR, pHemR], sa, -1);
  cutSideRPts[0] = cutArmRPts[cutArmRPts.length - 1];
  cutSideRPts[cutSideRPts.length - 1] = pt(pHemR.x + sa, pHemR.y + hemSa);

  const cutSideLPts = cutSideRPts.map(mirror).reverse();
  const cutArmLPts = cutArmRPts.map(mirror).reverse();
  const cutHspR = pt(pHspR.x - sa * 0.4, pHspR.y - sa);
  const cutHspL = mirror(cutHspR);
  const cutNeckC = pt(centerX, roundMm(pNeckCenter.y - sa * 0.6));

  const cutPath: VectorPath = {
    id: isFront ? "e312-top-f-cut" : "e312-top-b-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: cutHspL },
      isFrontV
        ? {
            type: "C",
            cp1: pt(roundMm(cutHspL.x + halfNeckW * 0.36), roundMm(topY + neckDropMm * 0.44 - sa * 0.6)),
            cp2: pt(roundMm(centerX - halfNeckW * 0.2), roundMm(topY + neckDropMm * 0.82 - sa * 0.6)),
            to: cutNeckC,
          }
        : isFront
          ? {
              type: "C",
              cp1: pt(roundMm(cutHspL.x + halfNeckW * 0.08), roundMm(topY + neckDropMm * 0.72 - sa * 0.6)),
              cp2: pt(roundMm(centerX - halfNeckW * 0.56), roundMm(cutNeckC.y)),
              to: cutNeckC,
            }
          : {
              type: "C",
              cp1: pt(roundMm(cutHspL.x + halfNeckW * 0.25), roundMm(cutNeckC.y)),
              cp2: pt(roundMm(centerX - halfNeckW * 0.4), roundMm(cutNeckC.y)),
              to: cutNeckC,
            },
      isFrontV
        ? {
            type: "C",
            cp1: pt(roundMm(centerX + halfNeckW * 0.2), roundMm(topY + neckDropMm * 0.82 - sa * 0.6)),
            cp2: pt(roundMm(cutHspR.x - halfNeckW * 0.36), roundMm(topY + neckDropMm * 0.44 - sa * 0.6)),
            to: cutHspR,
          }
        : isFront
          ? {
              type: "C",
              cp1: pt(roundMm(centerX + halfNeckW * 0.56), roundMm(cutNeckC.y)),
              cp2: pt(roundMm(cutHspR.x - halfNeckW * 0.08), roundMm(topY + neckDropMm * 0.72 - sa * 0.6)),
              to: cutHspR,
            }
          : {
              type: "C",
              cp1: pt(roundMm(centerX + halfNeckW * 0.4), roundMm(cutNeckC.y)),
              cp2: pt(roundMm(cutHspR.x - halfNeckW * 0.25), roundMm(cutNeckC.y)),
              to: cutHspR,
            },
      { type: "L", to: cutArmRPts[0] },
      ...catmullRomChainToBeziers(cutArmRPts, 0.34),
      ...(autoSmooth
        ? catmullRomChainToBeziers(cutSideRPts, 0.32)
        : cutSideRPts.slice(1).map((v) => ({ type: "L" as const, to: v }))),
      { type: "L", to: pt(centerX, hemY + hemSa) },
      { type: "L", to: cutSideLPts[0] },
      ...(autoSmooth
        ? catmullRomChainToBeziers(cutSideLPts, 0.32)
        : cutSideLPts.slice(1).map((v) => ({ type: "L" as const, to: v }))),
      ...catmullRomChainToBeziers(cutArmLPts, 0.34),
      { type: "L", to: cutHspL },
      { type: "Z" },
    ],
  };

  const armholeHalfMm = computePathPerimeter({
    id: "tmp-arm",
    kind: "sew",
    closed: false,
    segments: [{ type: "M", to: pShR }, ...armRSegs],
  });
  const neckHalfMm = computePathPerimeter({
    id: "tmp-neck",
    kind: "sew",
    closed: false,
    segments: [{ type: "M", to: pNeckCenter }, neckCenterToR],
  });

  const id = isFront ? "e312-top-front" : "e312-top-back";
  const defaultGrain = {
    start: pt(centerX, roundMm(topY + neckDropMm + 55)),
    end: pt(centerX, roundMm(hemY - 75)),
  };
  const fixedG = options?.fixedGrainlines?.[id];
  const bbox = computePathsBoundingBox([cutPath]);

  const notches: Notch[] = [
    {
      id: `${id}-n-cf`,
      point: pt(centerX, hemY),
      cutPoint: pt(centerX, hemY + hemSa),
      angle: -Math.PI / 2,
      depth: 5,
      style: "slit",
      label: isFront ? "Giữa trước (CF)" : "Giữa sau (CB)",
    },
    {
      id: `${id}-n-arm-r`,
      point: pArmMidR,
      cutPoint: cutArmRPts[1],
      angle: Math.PI,
      depth: 4,
      style: "slit",
      label: "Dấu khớp nách phải",
    },
    {
      id: `${id}-n-arm-l`,
      point: pArmMidL,
      cutPoint: cutArmLPts[1],
      angle: 0,
      depth: 4,
      style: "slit",
      label: "Dấu khớp nách trái",
    },
  ];

  const piece: PatternPiece = {
    id,
    code: isFront ? "TOP-FRT" : "TOP-BCK",
    name: isFront
      ? isCrew
        ? "Thân trước áo cổ tròn (E312)"
        : "Thân trước áo cổ tim (E312)"
      : "Thân sau áo bộ (E312)",
    englishName: isFront
      ? isCrew
        ? "Crew-Neck Knit Top Front"
        : "V-Neck Knit Top Front"
      : "Knit Top Back",
    cutQuantity: 1,
    cutNote: "Cắt ×1 (Cut 1 — Mở đối xứng)",
    material: "self",
    materialCode: "C",
    fabricGroup: "Vải chính Thun Cotton (C)",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [
      {
        id: `${id}-center-fold`,
        kind: "fold",
        closed: false,
        segments: [
          { type: "M", to: pNeckCenter },
          { type: "L", to: pt(centerX, hemY) },
        ],
      },
    ],
    notches,
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: "Canh sợi dọc (Straight Grain)",
    },
    dimensions: [
      {
        id: `${id}-dim-chest`,
        from: pArmPitL,
        to: pArmPitR,
        label: `1/2 Ngực = ${roundCm(p.chest / 2, 1)} cm`,
        kind: "linear",
        offsetMm: 0,
      },
      {
        id: `${id}-dim-armhole`,
        from: pShR,
        to: pArmPitR,
        label: `${isFront ? "Nách TT" : "Nách TS"} = ${roundCm(armholeHalfMm / 10, 1)} cm`,
        kind: "linear",
        offsetMm: -34,
      },
    ],
    labelAnchor: pt(centerX, roundMm(waistY - 35)),
    keyPoints: [
      { id: `${id}-kp1`, code: isFront ? "TF1" : "TB1", label: "Đỉnh vai HSP", point: pHspR },
      { id: `${id}-kp2`, code: isFront ? "TF2" : "TB2", label: "Đầu vai", point: pShR },
      { id: `${id}-kp3`, code: isFront ? "TF3" : "TB3", label: "Điểm nách", point: pArmPitR },
      { id: `${id}-kp4`, code: isFront ? "TF4" : "TB4", label: "Lai sườn", point: pHemR },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolyArea([pHspL, pHspR, pShR, pArmPitR, pHemR, pHemL, pArmPitL, pShL]),
    },
  };

  return { piece, armholeHalfMm, neckHalfMm };
}

/**
 * PIECE 3: Long Set-In Knit Sleeve (E312-SLV) matched to exact Armhole Perimeter!
 */
function buildSleevePiece(
  p: KnitLoungeSetParams,
  centerX: number,
  topY: number,
  targetArmholeFullMm: number,
  options?: KnitLoungeGeometryOptions
): PatternPiece {
  const sa = roundMm(p.seamAllowance * 10);
  const hemSa = roundMm(p.hemAllowance * 10);

  const sleeveLenMm = roundMm(p.sleeveLength * 10);
  // Calibrate sleeve cap curve length to match exact Armhole Perimeter + 1.2 cm knit sleeve ease!
  const targetCapArcMm = targetArmholeFullMm + 12;
  const evalCapArc = (scale: number) => {
    const ch = Math.max(95, targetArmholeFullMm * 0.27 * scale);
    const hb = Math.max(120, targetArmholeFullMm * 0.365 * scale);
    const pts = [
      pt(centerX - hb, topY + ch),
      pt(centerX - hb * 0.56, topY + ch * 0.44),
      pt(centerX, topY),
      pt(centerX + hb * 0.56, topY + ch * 0.44),
      pt(centerX + hb, topY + ch),
    ];
    return computePathPerimeter({
      id: "tmp-slv-cap",
      kind: "sew",
      closed: false,
      segments: [{ type: "M", to: pts[0] }, ...catmullRomChainToBeziers(pts, 0.34)],
    });
  };
  let sLo = 0.72;
  let sHi = 1.45;
  for (let i = 0; i < 16; i++) {
    const mid = (sLo + sHi) * 0.5;
    if (evalCapArc(mid) < targetCapArcMm) sLo = mid;
    else sHi = mid;
  }
  const capScale = (sLo + sHi) * 0.5;
  const capH = roundMm(Math.max(95, targetArmholeFullMm * 0.27 * capScale));
  const halfBicep = roundMm(Math.max(120, targetArmholeFullMm * 0.365 * capScale));
  const halfCuff = roundMm((p.cuffOpening * 10) / 2);

  const pTop = pt(centerX, topY);
  const pCapMidR = pt(roundMm(centerX + halfBicep * 0.56), roundMm(topY + capH * 0.44));
  const pBicepR = pt(roundMm(centerX + halfBicep), roundMm(topY + capH));
  const pCuffR = pt(roundMm(centerX + halfCuff), roundMm(topY + sleeveLenMm));
  const pCuffMid = pt(centerX, roundMm(topY + sleeveLenMm));
  const pCuffL = pt(roundMm(centerX - halfCuff), roundMm(topY + sleeveLenMm));
  const pBicepL = pt(roundMm(centerX - halfBicep), roundMm(topY + capH));
  const pCapMidL = pt(roundMm(centerX - halfBicep * 0.56), roundMm(topY + capH * 0.44));

  const capPts = [pBicepL, pCapMidL, pTop, pCapMidR, pBicepR];
  const capSegs = catmullRomChainToBeziers(capPts, 0.34);
  const sleeveCapArcMm = roundMm(
    computePathPerimeter({
      id: "tmp-slv-cap-final",
      kind: "sew",
      closed: false,
      segments: [{ type: "M", to: pBicepL }, ...capSegs],
    })
  );

  const sewPath: VectorPath = {
    id: "e312-slv-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pBicepL },
      ...capSegs,
      { type: "L", to: pCuffR },
      { type: "L", to: pCuffMid },
      { type: "L", to: pCuffL },
      { type: "L", to: pBicepL },
      { type: "Z" },
    ],
  };

  // Outward offset for sleeve cap (moving left-to-right -> left normal (-dy, dx) points -Y UP = outward -> side = -1 wait:
  // dx > 0, dy = 0 -> (-dy, dx) = (0, +1) = DOWN (inward)! So (dy, -dx) = (0, -1) = UP (outward) -> side = -1!)
  const cutCapPts = offsetPolylineChain(capPts, sa, -1);
  const cutCuffR = pt(pCuffR.x + sa, pCuffR.y + hemSa);
  const cutCuffL = pt(pCuffL.x - sa, pCuffL.y + hemSa);

  const cutPath: VectorPath = {
    id: "e312-slv-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: cutCapPts[0] },
      ...catmullRomChainToBeziers(cutCapPts, 0.34),
      { type: "L", to: cutCuffR },
      { type: "L", to: pt(centerX, pCuffMid.y + hemSa) },
      { type: "L", to: cutCuffL },
      { type: "L", to: cutCapPts[0] },
      { type: "Z" },
    ],
  };

  const defaultGrain = {
    start: pt(centerX, roundMm(topY + capH * 0.7)),
    end: pt(centerX, roundMm(topY + sleeveLenMm - 60)),
  };
  const fixedG = options?.fixedGrainlines?.["e312-sleeve"];
  const bbox = computePathsBoundingBox([cutPath]);

  return {
    id: "e312-sleeve",
    code: "TOP-SLV",
    name: "Tay áo dài bộ thun (E312)",
    englishName: "Long Knit Sleeve",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Pair)",
    material: "self",
    materialCode: "C",
    fabricGroup: "Vải chính Thun Cotton (C)",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [
      {
        id: "e312-slv-n-top",
        point: pTop,
        cutPoint: pt(pTop.x, pTop.y - sa),
        angle: Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Đỉnh đầu tay (Khớp đường vai)",
      },
    ],
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: "Canh sợi dọc tay",
    },
    dimensions: [
      {
        id: "e312-dim-slv-cap",
        from: pBicepL,
        to: pBicepR,
        label: `Đầu tay = ${roundCm(sleeveCapArcMm / 10, 1)} cm`,
        kind: "linear",
        offsetMm: -34,
      },
      {
        id: "e312-dim-slv",
        from: pCuffL,
        to: pCuffR,
        label: `Cửa tay = ${p.cuffOpening} cm`,
        kind: "linear",
        offsetMm: 36,
      },
    ],
    labelAnchor: pt(centerX, roundMm(topY + sleeveLenMm * 0.52)),
    keyPoints: [
      { id: "slv-kp1", code: "S1", label: "Đỉnh tay", point: pTop },
      { id: "slv-kp2", code: "S2", label: "Bắp tay phải", point: pBicepR },
      { id: "slv-kp3", code: "S3", label: "Cửa tay phải", point: pCuffR },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolyArea([pBicepL, pTop, pBicepR, pCuffR, pCuffL]),
    },
  };
}

/**
 * PIECE 4: Neck Trim — Contrast V-Neck Bow Binding OR Crew-Neck Ribbed Neckband
 */
function buildNeckBowBindingPiece(
  totalNeckPerimeterMm: number,
  neckStyle: KnitLoungeSetParams["neckStyle"],
  sa: number,
  centerX: number,
  topY: number
): PatternPiece {
  const isCrew = neckStyle === "crew-neck";
  // Crew neck: 1× stretch-calibrated circular rib neckband (88% of neck perimeter, 4.0 cm unfold = 2.0 cm finished)
  // V-Neck: 2× half-neck binding + 32 cm bow tie extension each side
  const tieExtMm = isCrew ? 0 : 320;
  const lenMm = isCrew
    ? roundMm(totalNeckPerimeterMm * 0.88)
    : roundMm(totalNeckPerimeterMm * 0.5 + tieExtMm);
  const stripW = isCrew ? 40 : 36;
  const xL = roundMm(centerX - lenMm / 2);
  const xR = roundMm(centerX + lenMm / 2);
  const yB = roundMm(topY + stripW);

  const sewPath: VectorPath = {
    id: "e312-bnd-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pt(xL, topY) },
      { type: "L", to: pt(xR, topY) },
      { type: "L", to: pt(xR, yB) },
      { type: "L", to: pt(xL, yB) },
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: "e312-bnd-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: pt(xL - sa, topY - sa) },
      { type: "L", to: pt(xR + sa, topY - sa) },
      { type: "L", to: pt(xR + sa, yB + sa) },
      { type: "L", to: pt(xL - sa, yB + sa) },
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: "e312-neck-bow",
    code: isCrew ? "TOP-NK" : "TOP-BND",
    name: isCrew
      ? "Bo cổ tròn thun gập đôi (E312)"
      : "Viền cổ tim & Dây nơ phối (E312)",
    englishName: isCrew
      ? "Crew Neck Rib Band"
      : "Contrast V-Neck Binding & Tie",
    cutQuantity: isCrew ? 1 : 2,
    cutNote: isCrew
      ? "Cắt ×1 (Cut 1 — Bo cổ 88% co giãn)"
      : "Cắt ×2 (Cut 2 — Vải phối)",
    material: "self",
    materialCode: isCrew ? "C" : "P",
    fabricGroup: isCrew ? "Vải chính / Bo cổ (C)" : "Vải phối Viền cổ / Nơ (P)",
    displayColor: isCrew ? undefined : "#F5F0E6",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [
      {
        id: "e312-bnd-fold",
        kind: "fold",
        closed: false,
        segments: [
          { type: "M", to: pt(xL, roundMm(topY + stripW / 2)) },
          { type: "L", to: pt(xR, roundMm(topY + stripW / 2)) },
        ],
      },
    ],
    notches: isCrew
      ? [
          {
            id: "e312-nk-cf",
            point: pt(centerX, yB),
            cutPoint: pt(centerX, yB + sa),
            angle: -Math.PI / 2,
            depth: 4,
            style: "slit",
            label: "Giữa cổ trước (CF)",
          },
        ]
      : [
          {
            id: "e312-bnd-n-tie",
            point: pt(roundMm(xR - tieExtMm), yB),
            cutPoint: pt(roundMm(xR - tieExtMm), yB + sa),
            angle: -Math.PI / 2,
            depth: 4,
            style: "slit",
            label: "Điểm tách dây nơ cổ tim",
          },
        ],
    grainline: {
      start: pt(roundMm(centerX - lenMm * 0.35), roundMm(topY + stripW / 2)),
      end: pt(roundMm(centerX + lenMm * 0.35), roundMm(topY + stripW / 2)),
      label: "Canh sợi ngang viền",
    },
    dimensions: [
      {
        id: "e312-dim-nk",
        from: pt(xL, yB),
        to: pt(xR, yB),
        label: isCrew
          ? `Bo cổ = ${roundCm(lenMm / 10, 1)} cm (88% vòng cổ ${roundCm(totalNeckPerimeterMm / 10, 1)} cm)`
          : `Viền + Nơ = ${roundCm(lenMm / 10, 1)} cm`,
        kind: "linear",
        offsetMm: 28,
      },
    ],
    labelAnchor: pt(centerX, roundMm(topY + stripW / 2)),
    keyPoints: [
      { id: "bnd-kp1", code: "NB1", label: "Đầu viền", point: pt(xL, topY) },
      { id: "bnd-kp2", code: "NB2", label: isCrew ? "Cuối bo cổ" : "Đầu dây nơ", point: pt(xR, topY) },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: roundMm((lenMm + 2 * sa) * (stripW + 2 * sa)),
    },
  };
}

/**
 * PIECE 5 & 6: Relaxed Straight Knit Lounge Pants Front & Back
 * Follows exact +4.0 cm Back-over-Front Shift (TS - TT = 40.00 mm) on Waist, Hip, Thigh, Knee, Hem!
 */
function buildLoungePantPanel(
  p: KnitLoungeSetParams,
  isFront: boolean,
  originX: number,
  crotchY: number,
  options?: KnitLoungeGeometryOptions
): { piece: PatternPiece; waistSewLenMm: number } {
  const sa = roundMm(p.seamAllowance * 10);
  const hemSa = roundMm(p.hemAllowance * 10);
  const autoSmooth = options?.autoSmooth ?? true;

  const shiftSign = isFront ? -1 : 1;
  const halfShift = 20; // TS - TT = 40.00 mm (4.00 cm) exact!
  const waistW = roundMm(Math.max(60, (p.waist * 10) / 4 + shiftSign * halfShift));
  const hipW = roundMm(Math.max(80, (p.hip * 10) / 4 + shiftSign * halfShift));
  const thighW = roundMm(Math.max(100, (p.thigh * 10) / 2 + shiftSign * halfShift));
  const kneeAvg = (p.thigh + p.hemOpening) * 0.5;
  const kneeW = roundMm(Math.max(80, (kneeAvg * 10) / 2 + shiftSign * halfShift));
  const hemW = roundMm(Math.max(70, (p.hemOpening * 10) / 2 + shiftSign * halfShift));

  const riseMm = roundMm(
    Math.max(160, (p.crotchDepth - p.waistbandHeight) * 10 + (isFront ? 0 : 42))
  );
  const inseamMm = roundMm(Math.max(360, (p.pantLength - p.crotchDepth) * 10));
  const hipY = roundMm(crotchY - Math.min(72, riseMm * 0.38));
  const thighY = roundMm(crotchY + 25);
  const kneeY = roundMm(crotchY + inseamMm * 0.44);
  const hemY = roundMm(crotchY + inseamMm);

  let sewPath: VectorPath;
  let cutPath: VectorPath;
  let waistSewLenMm = waistW;
  let keyPoints: PatternPiece["keyPoints"];
  let pHemLeft: Point2D;
  let pHemRight: Point2D;
  let pWaistLeft: Point2D;
  let pWaistRight: Point2D;

  if (isFront) {
    const crotchHook = roundMm(Math.max(36, thighW * 0.17));
    const thighInX = roundMm(originX + thighW * 0.5);
    const thighSSX = roundMm(originX - thighW * 0.5);
    const cfX = roundMm(thighInX - crotchHook);
    const dropY = 6;
    const dxW = Math.sqrt(Math.max(400, waistW * waistW - dropY * dropY));
    const pWaistSS = pt(roundMm(cfX - dxW), roundMm(crotchY - riseMm));
    const pWaistCF = pt(cfX, roundMm(crotchY - riseMm + dropY));
    const pHipSS = pt(roundMm(cfX - hipW), hipY);
    const pThighSS = pt(thighSSX, thighY);
    const pKneeSS = pt(roundMm(originX - kneeW * 0.5), kneeY);
    const pHemSS = pt(roundMm(originX - hemW * 0.5), hemY);
    const pHemMid = pt(originX, hemY);
    const pHemIn = pt(roundMm(originX + hemW * 0.5), hemY);
    const pKneeIn = pt(roundMm(originX + kneeW * 0.5), kneeY);
    const pCrotch = pt(thighInX, crotchY);
    const pFlyStart = pt(cfX, roundMm(hipY + 12));
    waistSewLenMm = distance2D(pWaistSS, pWaistCF);

    const inseamPts = [pCrotch, pKneeIn, pHemIn];
    const sidePts = [pHemSS, pKneeSS, pThighSS, pHipSS, pWaistSS];
    const c1 = pt(cfX, roundMm(crotchY - 6));
    const c2 = pt(roundMm(cfX + crotchHook * 0.52), crotchY);

    sewPath = {
      id: "e312-pnt-f-sew",
      kind: "sew",
      closed: true,
      segments: [
        { type: "M", to: pWaistSS },
        { type: "L", to: pWaistCF },
        { type: "L", to: pFlyStart },
        { type: "C", cp1: c1, cp2: c2, to: pCrotch },
        ...(autoSmooth
          ? catmullRomChainToBeziers(inseamPts, 0.32)
          : [{ type: "L" as const, to: pKneeIn }, { type: "L" as const, to: pHemIn }]),
        { type: "L", to: pHemMid },
        { type: "L", to: pHemSS },
        ...(autoSmooth
          ? catmullRomChainToBeziers(sidePts, 0.34)
          : sidePts.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "Z" },
      ],
    };

    const cutIn = offsetPolylineChain(inseamPts, sa, -1);
    cutIn[0] = pt(pCrotch.x + sa, pCrotch.y - sa * 0.4);
    cutIn[cutIn.length - 1] = pt(pHemIn.x + sa, pHemIn.y + hemSa);
    const cutSide = offsetPolylineChain(sidePts, sa, -1);
    cutSide[0] = pt(pHemSS.x - sa, pHemSS.y + hemSa);
    cutSide[cutSide.length - 1] = pt(pWaistSS.x - sa, pWaistSS.y - sa);

    cutPath = {
      id: "e312-pnt-f-cut",
      kind: "cut",
      closed: true,
      segments: [
        { type: "M", to: cutSide[cutSide.length - 1] },
        { type: "L", to: pt(pWaistCF.x + sa, pWaistCF.y - sa) },
        { type: "L", to: pt(pFlyStart.x + sa, pFlyStart.y) },
        {
          type: "C",
          cp1: pt(c1.x + sa, c1.y - sa * 0.8),
          cp2: pt(c2.x, c2.y - sa),
          to: cutIn[0],
        },
        ...(autoSmooth
          ? catmullRomChainToBeziers(cutIn, 0.32)
          : cutIn.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "L", to: pt(pHemMid.x, pHemMid.y + hemSa) },
        { type: "L", to: cutSide[0] },
        ...(autoSmooth
          ? catmullRomChainToBeziers(cutSide, 0.34)
          : cutSide.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "Z" },
      ],
    };
    pWaistLeft = pWaistSS;
    pWaistRight = pWaistCF;
    pHemLeft = pHemSS;
    pHemRight = pHemIn;
    keyPoints = [
      { id: "epf-kp1", code: "PF1", label: "Eo sườn trước", point: pWaistSS },
      { id: "epf-kp2", code: "PF2", label: "Eo giữa trước", point: pWaistCF },
      { id: "epf-kp3", code: "PF3", label: "Đầu đáy trước", point: pCrotch },
      { id: "epf-kp4", code: "PF4", label: "Lai giữa ống", point: pHemMid },
    ];
  } else {
    const backHook = roundMm(Math.max(66, thighW * 0.235));
    const thighInX = roundMm(originX - thighW * 0.5);
    const thighSSX = roundMm(originX + thighW * 0.5);
    const cbHipX = roundMm(thighInX + backHook);
    const cbTopX = roundMm(cbHipX + 20);
    const dropY = 18;
    const dxW = Math.sqrt(Math.max(600, waistW * waistW - dropY * dropY));
    const pWaistCB = pt(cbTopX, roundMm(crotchY - riseMm));
    const pWaistSS = pt(roundMm(cbTopX + dxW), roundMm(crotchY - riseMm + dropY));
    const pHipSS = pt(roundMm(cbHipX + hipW), hipY);
    const pThighSS = pt(thighSSX, thighY);
    const pKneeSS = pt(roundMm(originX + kneeW * 0.5), kneeY);
    const pHemSS = pt(roundMm(originX + hemW * 0.5), hemY);
    const pHemMid = pt(originX, hemY);
    const pHemIn = pt(roundMm(originX - hemW * 0.5), hemY);
    const pKneeIn = pt(roundMm(originX - kneeW * 0.5), kneeY);
    const pCrotch = pt(thighInX, roundMm(crotchY + 6));
    const pCbHip = pt(cbHipX, hipY);
    waistSewLenMm = distance2D(pWaistCB, pWaistSS);

    const sidePts = [pWaistSS, pHipSS, pThighSS, pKneeSS, pHemSS];
    const inseamPts = [pHemIn, pKneeIn, pCrotch];

    const seatDx = pWaistCB.x - pCbHip.x;
    const seatDy = pWaistCB.y - pCbHip.y;
    const seatL = Math.hypot(seatDx, seatDy) || 1;
    const sh = Math.min(48, seatL * 0.45);
    const c1Seat = pt(roundMm(pCbHip.x - (seatDx / seatL) * sh), roundMm(pCbHip.y - (seatDy / seatL) * sh));
    const c2Seat = pt(roundMm(thighInX + backHook * 0.46), roundMm(crotchY + 6));

    sewPath = {
      id: "e312-pnt-b-sew",
      kind: "sew",
      closed: true,
      segments: [
        { type: "M", to: pWaistCB },
        { type: "L", to: pWaistSS },
        ...(autoSmooth
          ? catmullRomChainToBeziers(sidePts, 0.34)
          : sidePts.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "L", to: pHemMid },
        { type: "L", to: pHemIn },
        ...(autoSmooth
          ? catmullRomChainToBeziers(inseamPts, 0.34)
          : inseamPts.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "C", cp1: c2Seat, cp2: c1Seat, to: pCbHip },
        { type: "L", to: pWaistCB },
        { type: "Z" },
      ],
    };

    const cutSide = offsetPolylineChain(sidePts, sa, -1);
    cutSide[0] = pt(pWaistSS.x + sa, pWaistSS.y - sa);
    cutSide[cutSide.length - 1] = pt(pHemSS.x + sa, pHemSS.y + hemSa);
    const cutIn = offsetPolylineChain(inseamPts, sa, -1);
    cutIn[0] = pt(pHemIn.x - sa, pHemIn.y + hemSa);
    cutIn[cutIn.length - 1] = pt(pCrotch.x - sa, pCrotch.y - sa * 0.4);
    const cutCbTop = pt(pWaistCB.x - sa, pWaistCB.y - sa);

    cutPath = {
      id: "e312-pnt-b-cut",
      kind: "cut",
      closed: true,
      segments: [
        { type: "M", to: cutCbTop },
        { type: "L", to: cutSide[0] },
        ...(autoSmooth
          ? catmullRomChainToBeziers(cutSide, 0.34)
          : cutSide.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        { type: "L", to: pt(pHemMid.x, pHemMid.y + hemSa) },
        { type: "L", to: cutIn[0] },
        ...(autoSmooth
          ? catmullRomChainToBeziers(cutIn, 0.34)
          : cutIn.slice(1).map((v) => ({ type: "L" as const, to: v }))),
        {
          type: "C",
          cp1: pt(c2Seat.x, c2Seat.y - sa),
          cp2: pt(c1Seat.x - sa, c1Seat.y),
          to: pt(pCbHip.x - sa, pCbHip.y),
        },
        { type: "L", to: cutCbTop },
        { type: "Z" },
      ],
    };
    pWaistLeft = pWaistCB;
    pWaistRight = pWaistSS;
    pHemLeft = pHemIn;
    pHemRight = pHemSS;
    keyPoints = [
      { id: "epb-kp1", code: "PB1", label: "Eo giữa sau", point: pWaistCB },
      { id: "epb-kp2", code: "PB2", label: "Eo sườn sau", point: pWaistSS },
      { id: "epb-kp3", code: "PB3", label: "Đầu đáy sau", point: pCrotch },
      { id: "epb-kp4", code: "PB4", label: "Lai giữa ống sau", point: pHemMid },
    ];
  }

  const id = isFront ? "e312-pant-front" : "e312-pant-back";
  const defaultGrain = {
    start: pt(originX, roundMm(crotchY + 70)),
    end: pt(originX, roundMm(hemY - 110)),
  };
  const fixedG = options?.fixedGrainlines?.[id];
  const bbox = computePathsBoundingBox([cutPath]);

  const piece: PatternPiece = {
    id,
    code: isFront ? "PNT-FRT" : "PNT-BCK",
    name: isFront ? "Thân trước quần bộ (E312)" : "Thân sau quần bộ (E312)",
    englishName: isFront ? "Lounge Pant Front" : "Lounge Pant Back",
    cutQuantity: 2,
    cutNote: "Cắt ×2 (Cut 2 — Pair)",
    material: "self",
    materialCode: "C",
    fabricGroup: "Vải chính Thun Cotton (C)",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [
      {
        id: `${id}-n-knee`,
        point: pt(originX, kneeY),
        cutPoint: pt(originX + (isFront ? -kneeW * 0.5 - sa : kneeW * 0.5 + sa), kneeY),
        angle: isFront ? 0 : Math.PI,
        depth: 4,
        style: "slit",
        label: "Dấu bấm gối sườn ngoài",
      },
    ],
    grainline: {
      start: fixedG?.start ?? defaultGrain.start,
      end: fixedG?.end ?? defaultGrain.end,
      label: "Canh sợi dọc quần",
    },
    dimensions: [
      {
        id: `${id}-dim-hem`,
        from: pHemLeft,
        to: pHemRight,
        label: `${isFront ? "Ống TT" : "Ống TS"} = ${roundCm(hemW / 10, 1)} cm`,
        kind: "linear",
        offsetMm: 42,
      },
    ],
    labelAnchor: pt(originX, roundMm(kneeY - 50)),
    keyPoints,
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: approxPolyArea([pWaistLeft, pWaistRight, pHemRight, pHemLeft]),
    },
  };

  return { piece, waistSewLenMm };
}

/**
 * PIECE 7: Elastic Casing Waistband (PNT-WB — Exact 0.00 mm match to 2 × (Front + Back))
 */
function buildElasticWaistbandPiece(
  p: KnitLoungeSetParams,
  exactWaistLenMm: number,
  centerX: number,
  topY: number
): PatternPiece {
  const sa = roundMm(p.seamAllowance * 10);
  const fullBandH = roundMm(p.waistbandHeight * 20); // Double-fold elastic casing
  const xL = roundMm(centerX - exactWaistLenMm / 2);
  const xR = roundMm(centerX + exactWaistLenMm / 2);
  const yB = roundMm(topY + fullBandH);

  const sewPath: VectorPath = {
    id: "e312-wb-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pt(xL, topY) },
      { type: "L", to: pt(xR, topY) },
      { type: "L", to: pt(xR, yB) },
      { type: "L", to: pt(xL, yB) },
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: "e312-wb-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: pt(xL - sa, topY - sa) },
      { type: "L", to: pt(xR + sa, topY - sa) },
      { type: "L", to: pt(xR + sa, yB + sa) },
      { type: "L", to: pt(xL - sa, yB + sa) },
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: "e312-pant-wb",
    code: "PNT-WB",
    name: "Cạp chun lưng quần (E312)",
    englishName: "Folded Elastic Waistband",
    cutQuantity: 1,
    cutNote: "Cắt ×1 (Gập đôi luồn chun)",
    material: "self",
    materialCode: "C",
    fabricGroup: "Vải chính Thun Cotton (C)",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [
      {
        id: "e312-wb-fold",
        kind: "fold",
        closed: false,
        segments: [
          { type: "M", to: pt(xL, roundMm(topY + fullBandH / 2)) },
          { type: "L", to: pt(xR, roundMm(topY + fullBandH / 2)) },
        ],
      },
    ],
    notches: [
      {
        id: "e312-wb-n-mid",
        point: pt(centerX, yB),
        cutPoint: pt(centerX, yB + sa),
        angle: -Math.PI / 2,
        depth: 5,
        style: "slit",
        label: "Giữa sau (CB)",
      },
    ],
    grainline: {
      start: pt(roundMm(centerX - exactWaistLenMm * 0.32), roundMm(topY + fullBandH / 2)),
      end: pt(roundMm(centerX + exactWaistLenMm * 0.32), roundMm(topY + fullBandH / 2)),
      label: "Canh sợi ngang cạp",
    },
    dimensions: [],
    labelAnchor: pt(centerX, roundMm(topY + fullBandH / 2)),
    keyPoints: [
      { id: "ewb-kp1", code: "W1", label: "Đầu cạp trái", point: pt(xL, topY) },
      { id: "ewb-kp2", code: "W2", label: "Đầu cạp phải", point: pt(xR, topY) },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: roundMm((exactWaistLenMm + 2 * sa) * (fullBandH + 2 * sa)),
    },
  };
}

/**
 * PIECE 8: In-Seam Side Pocket Bag (PNT-PKT — Material Group L: Vải lót / túi mềm!)
 */
function buildSidePocketPiece(
  centerX: number,
  topY: number,
  sa: number
): PatternPiece {
  const w = 155;
  const h = 245;
  const xL = roundMm(centerX - w / 2);
  const xR = roundMm(centerX + w / 2);
  const yB = roundMm(topY + h);

  const sewPath: VectorPath = {
    id: "e312-pkt-sew",
    kind: "sew",
    closed: true,
    segments: [
      { type: "M", to: pt(xL, topY) },
      { type: "L", to: pt(roundMm(xR - 20), topY) },
      {
        type: "C",
        cp1: pt(xR, roundMm(topY + 35)),
        cp2: pt(xR, roundMm(yB - 55)),
        to: pt(roundMm(xR - 35), yB),
      },
      {
        type: "C",
        cp1: pt(roundMm(centerX - 10), roundMm(yB + 12)),
        cp2: pt(xL, roundMm(yB - 28)),
        to: pt(xL, roundMm(yB - 75)),
      },
      { type: "L", to: pt(xL, topY) },
      { type: "Z" },
    ],
  };

  const cutPath: VectorPath = {
    id: "e312-pkt-cut",
    kind: "cut",
    closed: true,
    segments: [
      { type: "M", to: pt(xL - sa, topY - sa) },
      { type: "L", to: pt(roundMm(xR - 20 + sa), topY - sa) },
      {
        type: "C",
        cp1: pt(xR + sa, roundMm(topY + 35)),
        cp2: pt(xR + sa, roundMm(yB - 55)),
        to: pt(roundMm(xR - 35 + sa), yB + sa),
      },
      {
        type: "C",
        cp1: pt(roundMm(centerX - 10), roundMm(yB + 12 + sa)),
        cp2: pt(xL - sa, roundMm(yB - 28)),
        to: pt(xL - sa, roundMm(yB - 75)),
      },
      { type: "L", to: pt(xL - sa, topY - sa) },
      { type: "Z" },
    ],
  };

  const bbox = computePathsBoundingBox([cutPath]);
  return {
    id: "e312-pant-pocket",
    code: "PNT-PKT",
    name: "Túi sườn quần bộ (E312)",
    englishName: "In-Seam Side Pocket Bag",
    cutQuantity: 4,
    cutNote: "Cắt ×4 (2 cặp túi sườn)",
    material: "lining",
    materialCode: "L",
    fabricGroup: "Vải lót túi sườn (L)",
    sewPaths: [sewPath],
    cutPaths: [cutPath],
    internalPaths: [],
    notches: [],
    grainline: {
      start: pt(centerX, roundMm(topY + 45)),
      end: pt(centerX, roundMm(yB - 55)),
      label: "Canh sợi dọc túi",
    },
    dimensions: [],
    labelAnchor: pt(centerX, roundMm(topY + h * 0.48)),
    keyPoints: [
      { id: "epk-kp1", code: "K1", label: "Miệng túi trên", point: pt(xL, topY) },
    ],
    bbox,
    metrics: {
      widthMm: bbox.width,
      heightMm: bbox.height,
      perimeterMm: computePathPerimeter(cutPath),
      sewPerimeterMm: computePathPerimeter(sewPath),
      areaMm2: roundMm((w + 2 * sa) * (h + 2 * sa) * 0.86),
    },
  };
}

/**
 * Generate full 2D CAD Geometry for MẪU E312 — Women's Knit Loungewear Set
 */
export function generateKnitLoungeSetGeometry(
  rawParams: ParamValues,
  options?: KnitLoungeGeometryOptions
): PatternGeometryResult {
  const p = parseKnitLoungeSetParams(rawParams);
  const sa = roundMm(p.seamAllowance * 10);

  // Solve exact armholeDepthMm so Front Armhole + Back Armhole === p.armhole * 10 (0.01 mm exact!)
  const halfChest = roundMm((p.chest * 10) / 4);
  const halfShoulder = roundMm((p.shoulder * 10) / 2);
  const armholeDepthMm = solveArmholeDepthMm(halfChest, halfShoulder, 26, p.armhole * 10);

  // ROW 1: Top Front, Top Back, Long Sleeve
  const topF = buildTopBodicePiece(p, true, 0, 0, armholeDepthMm, options);
  const backCenterX = roundMm(topF.piece.bbox.maxX + topF.piece.bbox.width * 0.5 + 110);
  const topB = buildTopBodicePiece(p, false, backCenterX, 0, armholeDepthMm, options);

  const fullArmholeMm = topF.armholeHalfMm + topB.armholeHalfMm;
  const fullNeckMm = 2 * (topF.neckHalfMm + topB.neckHalfMm);

  const slvCenterX = roundMm(topB.piece.bbox.maxX + 260);
  const sleevePiece = buildSleevePiece(p, slvCenterX, 0, fullArmholeMm, options);

  // ROW 2: Lounge Pants Front, Lounge Pants Back (+4.0 cm shift), Elastic Waistband, Neck Trim, Side Pockets
  const row2TopY =
    options?.row2AnchorY ??
    roundMm(Math.max(topF.piece.bbox.maxY, topB.piece.bbox.maxY, sleevePiece.bbox.maxY) + 340);

  const pntF = buildLoungePantPanel(p, true, 0, row2TopY, options);
  const pntBackX = roundMm(pntF.piece.bbox.maxX + p.thigh * 10 * 0.34 + 145);
  const pntB = buildLoungePantPanel(p, false, pntBackX, row2TopY, options);

  const exactPantWaistMm = roundMm(2 * (pntF.waistSewLenMm + pntB.waistSewLenMm));
  const auxX = roundMm(pntB.piece.bbox.maxX + exactPantWaistMm * 0.5 + 110);
  const auxTopY = roundMm(Math.min(pntF.piece.bbox.minY, pntB.piece.bbox.minY) + 30);

  const wbPiece = buildElasticWaistbandPiece(p, exactPantWaistMm, auxX, auxTopY);
  const bndPiece = buildNeckBowBindingPiece(
    fullNeckMm,
    p.neckStyle,
    sa,
    auxX,
    roundMm(wbPiece.bbox.maxY + 70)
  );

  const pieces: PatternPiece[] = [
    topF.piece,
    topB.piece,
    sleevePiece,
    bndPiece,
    pntF.piece,
    pntB.piece,
    wbPiece,
  ];

  if (p.includeSidePockets) {
    const pktPiece = buildSidePocketPiece(
      roundMm(auxX - 120),
      roundMm(bndPiece.bbox.maxY + 80),
      sa
    );
    pieces.push(pktPiece);
  }

  const bbox = mergeBoundingBoxes(pieces.map((pc) => pc.bbox));
  const totalCutPieces = pieces.reduce((acc, pc) => acc + pc.cutQuantity, 0);
  const totalAreaM2 = roundCm(
    pieces.reduce((acc, pc) => acc + pc.metrics.areaMm2 * pc.cutQuantity, 0) /
      1_000_000,
    3
  );

  const formulas: FormulaItem[] = [
    {
      id: "e312-top-chest",
      symbol: "1/2 Ngực Áo",
      label:
        p.neckStyle === "crew-neck"
          ? "Bản rộng thân áo E312 dáng vừa (Cổ tròn)"
          : "Bản rộng thân áo E312 dáng vừa (Cổ tim nơ)",
      expression: "chest / 2",
      substitution: `${p.chest} / 2`,
      valueCm: roundCm(p.chest / 2, 1),
      valueMm: roundMm((p.chest * 10) / 2),
    },
    {
      id: "e312-armhole",
      symbol: "Vòng nách",
      label: "Tổng vòng nách (Nách trước + Nách sau) khớp đầu tay dài (+1.2 cm cầm)",
      expression: "Nách trước + Nách sau = armhole",
      substitution: `${roundCm(topF.armholeHalfMm / 10, 1)} + ${roundCm(topB.armholeHalfMm / 10, 1)} = ${roundCm(fullArmholeMm / 10, 1)} cm`,
      valueCm: roundCm(fullArmholeMm / 10, 1),
      valueMm: roundMm(fullArmholeMm),
    },
    {
      id: "e312-pant-shift",
      symbol: "Quần T/S (+4)",
      label: "Thân sau quần chồm thân trước chuẩn +4.0 cm",
      expression: "TS − TT = 4.0 cm (Lưng/Mông/Đùi/Lai)",
      substitution: `TT ${roundCm(pntF.waistSewLenMm / 10, 1)} cm | TS ${roundCm(pntB.waistSewLenMm / 10, 1)} cm`,
      valueCm: 4.0,
      valueMm: 40,
      displayValue: `${roundCm(pntF.waistSewLenMm / 10, 1)} / ${roundCm(pntB.waistSewLenMm / 10, 1)} cm (+4.0)`,
    },
    {
      id: "e312-wb-match",
      symbol: "Cạp chun",
      label: "Mép may cạp chun khớp 100% lưng quần",
      expression: "2 × (Lưng TT + Lưng TS)",
      substitution: `${roundCm(exactPantWaistMm / 10, 2)} cm (Δ 0.00)`,
      valueCm: roundCm(exactPantWaistMm / 10, 2),
      valueMm: exactPantWaistMm,
    },
  ];

  return {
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
        styleCode: "E312",
        chestCm: p.chest,
        hipCm: p.hip,
        pantLengthCm: p.pantLength,
      },
    },
  };
}
