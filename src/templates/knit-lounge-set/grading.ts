import { mergeBoundingBoxes, roundCm, roundMm } from "@/lib/cad/math";
import type {
  GradedSizeEntry,
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
  Point2D,
  PointGradingRow,
  SizeCode,
} from "@/lib/cad/types";
import { SIZE_DEFINITIONS } from "@/templates/circle-skirt/grading";
import { generateKnitLoungeSetGeometry } from "./geometry";
import { parseKnitLoungeSetParams } from "./schema";

export const E312_GRADE_RULES = {
  chestStepCm: 4.0,
  shoulderStepCm: 1.5,
  armholeStepCm: 2.0,
  topLengthStepCm: 2.0,
  sleeveStepCm: 1.5,
  waistStepCm: 4.0,
  hipStepCm: 4.0,
  thighStepCm: 2.5,
  hemStepCm: 2.0,
  pantLengthStepCm: 2.0,
  crotchStepCm: 1.0,
} as const;

const SIZE_INDEX: Record<SizeCode, number> = { S: 0, M: 1, L: 2, XL: 3 };

export function generateKnitLoungeSetGrading(
  rawBaseParams: ParamValues,
  baseSize: SizeCode = "M",
  overrides?: GradingOverrides
): NestedGradingResult {
  const base = parseKnitLoungeSetParams(rawBaseParams);
  const baseIdx = SIZE_INDEX[baseSize];
  const autoSmooth = overrides?.autoSmooth ?? true;

  const girthStep = overrides?.waistStepCm ?? E312_GRADE_RULES.chestStepCm;
  const hipStep = overrides?.hipStepCm ?? E312_GRADE_RULES.hipStepCm;
  const thighStep = overrides?.thighStepCm ?? E312_GRADE_RULES.thighStepCm;
  const hemStep = overrides?.hemOpeningStepCm ?? E312_GRADE_RULES.hemStepCm;
  const shoulderStep = overrides?.shoulderStepCm ?? E312_GRADE_RULES.shoulderStepCm;
  const sleeveStep = overrides?.sleeveLengthStepCm ?? E312_GRADE_RULES.sleeveStepCm;
  const lengthStep = overrides?.skirtLengthStepCm ?? E312_GRADE_RULES.topLengthStepCm;
  const pantLengthStep = overrides?.pantLengthStepCm ?? E312_GRADE_RULES.pantLengthStepCm;
  const crotchStep = overrides?.frontRiseStepCm ?? E312_GRADE_RULES.crotchStepCm;

  const xlDelta = SIZE_INDEX.XL - baseIdx;
  const xlProbe = generateKnitLoungeSetGeometry(
    {
      ...rawBaseParams,
      chest: roundCm(base.chest + xlDelta * girthStep, 1),
      topLength: roundCm(base.topLength + xlDelta * lengthStep, 1),
    },
    { autoSmooth }
  );
  const sharedRow2Y = roundMm(
    Math.max(xlProbe.pieces[0].bbox.maxY, xlProbe.pieces[1].bbox.maxY, xlProbe.pieces[2].bbox.maxY) + 340
  );

  const baseProbe = generateKnitLoungeSetGeometry(rawBaseParams, {
    row2AnchorY: sharedRow2Y,
    autoSmooth,
  });
  const fixedGrainlines: Record<string, { start: Point2D; end: Point2D }> = {};
  for (const pc of baseProbe.pieces) {
    fixedGrainlines[pc.id] = {
      start: pc.grainline.start,
      end: pc.grainline.end,
    };
  }

  const entries: GradedSizeEntry[] = SIZE_DEFINITIONS.map((def) => {
    const step = SIZE_INDEX[def.code] - baseIdx;
    const chest = roundCm(Math.max(80, base.chest + step * girthStep), 1);
    const shoulder = roundCm(Math.max(33, base.shoulder + step * shoulderStep), 1);
    const armhole = roundCm(Math.max(34, base.armhole + step * E312_GRADE_RULES.armholeStepCm), 1);
    const topLength = roundCm(Math.max(48, base.topLength + step * lengthStep), 1);
    const sleeveLength = roundCm(Math.max(20, base.sleeveLength + step * sleeveStep), 1);
    const waist = roundCm(Math.max(60, base.waist + step * girthStep), 1);
    const hip = roundCm(Math.max(82, base.hip + step * hipStep), 1);
    const thigh = roundCm(Math.max(46, base.thigh + step * thighStep), 1);
    const hemOpening = roundCm(Math.max(28, base.hemOpening + step * hemStep), 1);
    const pantLength = roundCm(Math.max(60, base.pantLength + step * pantLengthStep), 1);
    const crotchDepth = roundCm(Math.max(20, base.crotchDepth + step * crotchStep), 1);

    const sizeParams: ParamValues = {
      ...rawBaseParams,
      chest,
      shoulder,
      armhole,
      topLength,
      sleeveLength,
      waist,
      hip,
      thigh,
      hemOpening,
      pantLength,
      crotchDepth,
    };

    const geometry = generateKnitLoungeSetGeometry(sizeParams, {
      row2AnchorY: sharedRow2Y,
      fixedGrainlines,
      autoSmooth,
    });

    return {
      size: def.code,
      isBase: def.code === baseSize,
      color: def.color,
      params: sizeParams,
      measurements: {
        waistCm: waist,
        effectiveWaistCm: waist,
        skirtLengthCm: pantLength,
        rWaistCm: chest,
        rWaistMm: roundMm(chest * 10),
        rHemCm: hip,
        rHemMm: roundMm(hip * 10),
        deltaRWaistMm: roundMm((chest - base.chest) * 10),
        deltaRHemMm: roundMm((hip - base.hip) * 10),
        pieceArcWaistCm: topLength,
        pieceArcHemCm: pantLength,
        chestCm: chest,
        shoulderCm: shoulder,
        armholeHalfCm: roundCm(armhole / 2, 1),
        bodyLengthCm: topLength,
        sleeveLengthCm: sleeveLength,
        hipCm: hip,
        thighCm: thigh,
        hemOpeningCm: hemOpening,
        outseamCm: pantLength,
        inseamCm: roundCm(pantLength - crotchDepth, 1),
      },
      geometry,
    };
  });

  const baseEntry = entries.find((e) => e.size === baseSize) ?? entries[1];
  const pointTable: PointGradingRow[] = [];
  for (const basePiece of baseEntry.geometry.pieces) {
    if (
      ![
        "e312-top-front",
        "e312-top-back",
        "e312-pant-front",
        "e312-pant-back",
      ].includes(basePiece.id)
    ) {
      continue;
    }
    for (const kp of basePiece.keyPoints) {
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
    baseSize,
    sizes: SIZE_DEFINITIONS.map((d) => d.code),
    entries,
    pointTable,
    combinedBbox: mergeBoundingBoxes(entries.map((e) => e.geometry.bbox)),
  };
}
