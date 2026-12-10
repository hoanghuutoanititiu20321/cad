import * as THREE from "three";
import { parseCircleSkirtParams, WAISTBAND_HEIGHT_CM } from "@/templates/circle-skirt/schema";
import { parseBaggyJeanParams } from "@/templates/baggy-jean/schema";
import { parseBomberJacketParams } from "@/templates/bomber-jacket/schema";
import { parseColorblockPoloParams } from "@/templates/colorblock-polo/schema";
import { parseKnitLoungeSetParams } from "@/templates/knit-lounge-set/schema";
import {
  getMannequinBodySpec,
  type BodyMeasurementStandard,
  type MannequinCategory,
} from "./bodyStandards";
import {
  bodyBaseProfileAtY,
  buildRealisticMannequinMeta,
  getMannequinArmSkeleton,
  getMannequinLandmarks,
  getMannequinLegSpec,
  mannequinDrapeEnvelopeAt,
  mannequinSurfaceAt,
  type RealisticMannequinMeta,
} from "./mannequin3d";
import type { ParamValues } from "./types";

export { buildRealisticMannequinMeta, type RealisticMannequinMeta };

export interface FabricDrapePreset {
  id: string;
  name: string;
  color: string;
  seamColor: string;
  roughness: number;
  metalness: number;
  /** 0.75 = soft fluid silk drape, 1.0 = medium cotton, 1.25 = crisp denim/twill */
  stiffness: number;
  category: "general" | "denim" | "fleece" | "polo" | "knit";
}

export const FABRIC_PRESETS: FabricDrapePreset[] = [
  {
    id: "indigo-cotton",
    name: "Indigo Cotton",
    color: "#3B429F",
    seamColor: "#E0E7FF",
    roughness: 0.84,
    metalness: 0.01,
    stiffness: 1.0,
    category: "general",
  },
  {
    id: "ivory-linen",
    name: "Kem Linen (Ivory)",
    color: "#E7DFD3",
    seamColor: "#64748B",
    roughness: 0.88,
    metalness: 0.01,
    stiffness: 1.05,
    category: "general",
  },
  {
    id: "crimson-silk",
    name: "Đỏ Đô Lụa (Satin)",
    color: "#9F1239",
    seamColor: "#FFE4E6",
    roughness: 0.38,
    metalness: 0.08,
    stiffness: 0.78,
    category: "general",
  },
  {
    id: "noir-twill",
    name: "Đen Tuyết Mưa",
    color: "#1E293B",
    seamColor: "#94A3B8",
    roughness: 0.7,
    metalness: 0.03,
    stiffness: 1.2,
    category: "general",
  },
  {
    id: "teal-poplin",
    name: "Xanh Ngọc Poplin",
    color: "#0D9488",
    seamColor: "#CCFBF1",
    roughness: 0.74,
    metalness: 0.02,
    stiffness: 1.0,
    category: "general",
  },
  // Authentic Denim Presets (WV1499LSB-TD — SH3790)
  {
    id: "sh3790-mstone",
    name: "SH3790 M-Stone Denim",
    color: "#36537E",
    seamColor: "#D97706",
    roughness: 0.92,
    metalness: 0.01,
    stiffness: 1.22,
    category: "denim",
  },
  {
    id: "raw-indigo-denim",
    name: "Raw Dark Indigo",
    color: "#1B2A48",
    seamColor: "#EAB308",
    roughness: 0.88,
    metalness: 0.02,
    stiffness: 1.26,
    category: "denim",
  },
  {
    id: "vintage-ice-denim",
    name: "Vintage Stone Light",
    color: "#698BB5",
    seamColor: "#D97706",
    roughness: 0.92,
    metalness: 0.01,
    stiffness: 1.15,
    category: "denim",
  },
  {
    id: "washed-black-denim",
    name: "Washed Black Jean",
    color: "#222226",
    seamColor: "#71717A",
    roughness: 0.9,
    metalness: 0.01,
    stiffness: 1.2,
    category: "denim",
  },
  {
    id: "ecru-denim",
    name: "Ecru Natural Denim",
    color: "#E0D7C8",
    seamColor: "#A16207",
    roughness: 0.92,
    metalness: 0.01,
    stiffness: 1.18,
    category: "denim",
  },
  // Authentic Polyester Cotton Fleece Presets (Style 89865 Bomber Jacket)
  {
    id: "maroon-fleece",
    name: "89865 Maroon Fleece (Mernda)",
    color: "#5C1327",
    seamColor: "#EAB308",
    roughness: 0.95,
    metalness: 0.01,
    stiffness: 1.12,
    category: "fleece",
  },
  {
    id: "navy-fleece",
    name: "School Navy Fleece",
    color: "#152B4D",
    seamColor: "#EAB308",
    roughness: 0.95,
    metalness: 0.01,
    stiffness: 1.12,
    category: "fleece",
  },
  {
    id: "forest-fleece",
    name: "Forest Green Fleece",
    color: "#123228",
    seamColor: "#FACC15",
    roughness: 0.95,
    metalness: 0.01,
    stiffness: 1.12,
    category: "fleece",
  },
  {
    id: "charcoal-fleece",
    name: "Charcoal Heather Fleece",
    color: "#2C3748",
    seamColor: "#CBD5E1",
    roughness: 0.95,
    metalness: 0.01,
    stiffness: 1.12,
    category: "fleece",
  },
  // Authentic LA65V Piqué Polo Presets (Style HAZE026-028 Colorblock Polo)
  {
    id: "haze026-bottle",
    name: "HAZE026 LA65V Dark Bottle",
    color: "#11322A",
    seamColor: "#CBD5E1",
    roughness: 0.88,
    metalness: 0.01,
    stiffness: 1.0,
    category: "polo",
  },
  {
    id: "haze-navy",
    name: "LA65V Classic Navy",
    color: "#162844",
    seamColor: "#CBD5E1",
    roughness: 0.88,
    metalness: 0.01,
    stiffness: 1.0,
    category: "polo",
  },
  {
    id: "haze-maroon",
    name: "LA65V Heritage Maroon",
    color: "#5C1327",
    seamColor: "#E2E8F0",
    roughness: 0.88,
    metalness: 0.01,
    stiffness: 1.0,
    category: "polo",
  },
  // Soft Cotton Knit Loungewear Presets (MẪU E312 — Đồ bộ thun nữ)
  {
    id: "e312-lilac-knit",
    name: "E312 Tím Pastel (Thun Cotton)",
    color: "#9C89B8",
    seamColor: "#F5F0E6",
    roughness: 0.9,
    metalness: 0.01,
    stiffness: 0.86,
    category: "knit",
  },
  {
    id: "e312-sage-knit",
    name: "E312 Xanh Bơ Sage (Borip)",
    color: "#7F9C8B",
    seamColor: "#F7F4EC",
    roughness: 0.9,
    metalness: 0.01,
    stiffness: 0.86,
    category: "knit",
  },
  {
    id: "e312-dusty-rose",
    name: "E312 Hồng Đỗ (Soft Knit)",
    color: "#C48B9F",
    seamColor: "#FFF7F0",
    roughness: 0.9,
    metalness: 0.01,
    stiffness: 0.86,
    category: "knit",
  },
  {
    id: "e312-navy-knit",
    name: "E312 Xanh Than (Cotton 4C)",
    color: "#253958",
    seamColor: "#F5F0E6",
    roughness: 0.9,
    metalness: 0.01,
    stiffness: 0.88,
    category: "knit",
  },
  {
    id: "haze-royal",
    name: "LA65V Royal Blue",
    color: "#1A44B8",
    seamColor: "#E2E8F0",
    roughness: 0.88,
    metalness: 0.01,
    stiffness: 1.0,
    category: "polo",
  },
];

export const WAIST_ELEVATION_CM = 102;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Exact radial collision-clearance solver (CLO3D-style avatar offset):
 * - `bridgeConvex = true` (default for outerwear/tops/jeans): bridges smoothly over cleavage,
 *   under-bust crease, lower-pec line & gluteal cleft so thick fabrics drape naturally like real cloth!
 * - `bridgeConvex = false`: hugs exact bare anatomical skin surface.
 */
function enforceMannequinClearance(
  pt: THREE.Vector3,
  body: BodyMeasurementStandard,
  category: MannequinCategory,
  minGapCm = 0.95,
  bridgeConvex = true
): THREE.Vector3 {
  const lm = getMannequinLandmarks(body, category);

  if (pt.y < lm.yCrotch - 8.0 || pt.y > lm.yChin + 0.5) {
    return pt;
  }

  const clampedY = Math.max(lm.yCrotch - 1.0, pt.y);
  const prof = bodyBaseProfileAtY(clampedY, body, category);
  const dz = pt.z - prof.zOffset;
  const theta = Math.atan2(dz, pt.x);
  const exactSurf = mannequinSurfaceAt(clampedY, theta, body, category);
  const exactDist = Math.hypot(exactSurf.x, exactSurf.z - prof.zOffset);
  let bodyDist = exactDist;
  if (bridgeConvex) {
    const envSurf = mannequinDrapeEnvelopeAt(clampedY, theta, body, category);
    const envDist = Math.hypot(envSurf.x, envSurf.z - prof.zOffset);
    // Strict mathematical guarantee: convex drape envelope NEVER dips inside actual bare skin!
    bodyDist = Math.max(exactDist, envDist);
  }
  const ptDist = Math.hypot(pt.x, dz);
  const reqDist = bodyDist + minGapCm;

  if (ptDist < reqDist) {
    const dirX = ptDist > 1e-4 ? pt.x / ptDist : Math.cos(theta);
    const dirZ = ptDist > 1e-4 ? dz / ptDist : Math.sin(theta);
    return new THREE.Vector3(dirX * reqDist, pt.y, prof.zOffset + dirZ * reqDist);
  }
  return pt;
}

function buildLoftedTubeGeometry(
  radialSegs: number,
  heightSegs: number,
  sampleFn: (theta: number, v: number) => THREE.Vector3,
  capBottom = false,
  flipWinding = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= heightSegs; j++) {
    const v = j / heightSegs;
    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const theta = u * Math.PI * 2;
      const p = sampleFn(theta, v);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
    }
  }

  const stride = radialSegs + 1;
  // Standard upward-lofted tube (y increases with v, theta CCW in XZ -> d/dtheta = +Z, d/dv = +Y):
  // (b - a) x (d - a) = +Y x +Z = +X (OUTWARD normal!) when flipWinding = false!
  for (let j = 0; j < heightSegs; j++) {
    for (let i = 0; i < radialSegs; i++) {
      const a = j * stride + i;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      if (flipWinding) {
        indices.push(a, d, b);
        indices.push(b, d, c);
      } else {
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }
  }

  if (capBottom) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let i = 0; i < radialSegs; i++) {
      cx += positions[i * 3];
      cy += positions[i * 3 + 1];
      cz += positions[i * 3 + 2];
    }
    const centerIdx = positions.length / 3;
    positions.push(cx / radialSegs, cy / radialSegs, cz / radialSegs);
    uvs.push(0.5, 0);
    for (let i = 0; i < radialSegs; i++) {
      if (flipWinding) {
        indices.push(centerIdx, i + 1, i);
      } else {
        indices.push(centerIdx, i, i + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildSurfacePatchGeometry(
  uSegs: number,
  vSegs: number,
  sampleFn: (u: number, v: number) => THREE.Vector3,
  flipWinding = false
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= vSegs; j++) {
    const v = j / vSegs;
    for (let i = 0; i <= uSegs; i++) {
      const u = i / uSegs;
      const p = sampleFn(u, v);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
    }
  }

  const stride = uSegs + 1;
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = j * stride + i;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      if (flipWinding) {
        indices.push(a, b, d);
        indices.push(b, c, d);
      } else {
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merge BufferGeometries while PRESERVING UV attributes so procedural fabric textures render cleanly!
 */
function mergeSimpleBufferGeometries(
  geometries: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geometries) {
    const pos = g.getAttribute("position");
    totalVerts += pos.count;
    totalIndices += g.index ? g.index.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of geometries) {
    const pos = g.getAttribute("position");
    const uv = g.getAttribute("uv");
    for (let i = 0; i < pos.count; i++) {
      positions[(vOffset + i) * 3] = pos.getX(i);
      positions[(vOffset + i) * 3 + 1] = pos.getY(i);
      positions[(vOffset + i) * 3 + 2] = pos.getZ(i);
      if (uv) {
        uvs[(vOffset + i) * 2] = uv.getX(i);
        uvs[(vOffset + i) * 2 + 1] = uv.getY(i);
      }
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) {
        indices[iOffset + i] = g.index.getX(i) + vOffset;
      }
      iOffset += g.index.count;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }
    vOffset += pos.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeVertexNormals();
  return merged;
}

export interface ExtraPart3D {
  geometry: THREE.BufferGeometry;
  color: string;
  roughness?: number;
  metalness?: number;
  /** Optional procedural texture kind for rich realistic material shading */
  textureKind?: "polo-torso" | "polo-solid" | "rib-striped" | "fleece" | "denim" | "solid";
  /** Optional extra parameters for procedural canvas texture generation */
  textureParams?: Record<string, number | string | boolean>;
}

export interface Garment3DBuildResult {
  primaryGeometry: THREE.BufferGeometry;
  waistbandGeometry: THREE.BufferGeometry;
  seamLinesGeometry: THREE.BufferGeometry;
  hardwareGeometry: THREE.BufferGeometry | null;
  extraParts?: ExtraPart3D[];
  /** Texture style hint for primary & waistband meshes */
  primaryTextureKind?: "woven" | "denim" | "fleece" | "polo-torso" | "polo-solid";
  waistbandTextureKind?: "woven" | "denim" | "rib-striped" | "polo-solid";
  textureParams?: Record<string, number | string | boolean>;
  metrics: {
    waistElevationCm: number;
    hemElevationCm: number;
    detailLabel: string;
  };
}

/**
 * 1. REAL-TIME 3D FLARED CIRCLE SKIRT — TAILORED SNUG ON REAL HUMAN WAIST!
 * - Hugs exact sculpted MakeHuman waist cross-section (ZERO hollow side air gaps!)
 * - Real 3D folded waistband rim turning smoothly inward onto the waist (looks solid from high 3/4 angles!)
 * - Fluid gravity flare over real hips with natural 3D wave creases & turned hem depth!
 */
export function buildCircleSkirt3D(
  rawParams: ParamValues,
  stiffness = 1.0,
  category: MannequinCategory = "women",
  sizeCode = "M"
): Garment3DBuildResult {
  const params = parseCircleSkirtParams(rawParams);
  const body = getMannequinBodySpec(category, sizeCode);
  const lm = getMannequinLandmarks(body, category);

  const waistCm = params.waist;
  const skirtLengthCm = params.skirtLength;
  const flareRatio = params.flareAngle / 360;
  const gatherExtra = Math.max(0, params.gatherRatio - 1);

  const fluteCount =
    params.flareAngle >= 360
      ? 12
      : params.flareAngle >= 270
        ? 10
        : params.flareAngle >= 180
          ? 8
          : params.flareAngle >= 135
            ? 6
            : 4;

  const radialSegs = 180;
  const lengthSegs = 68;
  const yWaist = lm.yWaist;
  const wbHeight = WAISTBAND_HEIGHT_CM;

  const sampleSkirtSurface = (theta: number, v: number): THREE.Vector3 => {
    const s = v * skirtLengthCm;
    const baseSpreadSin =
      (0.14 + 0.42 * Math.pow(flareRatio, 0.88) + 0.06 * gatherExtra) *
      Math.min(1.28, Math.max(0.72, stiffness));
    const clampedSin = Math.min(0.76, baseSpreadSin);
    const cosSlope = Math.sqrt(1 - clampedSin * clampedSin);

    const y = yWaist - s * cosSlope;

    // Anchor v = 0 DIRECTLY to the real sculpted MakeHuman waist (+0.32 cm snug ease — ZERO air gap!)
    const waistSurf = mannequinSurfaceAt(yWaist, theta, body, category);
    const waistZOff = waistSurf.zOff;
    const rWaistHere = Math.hypot(waistSurf.x, waistSurf.z - waistZOff) + 0.34;
    const ux = Math.cos(theta);
    const uz = Math.sin(theta);

    const gatherPuff =
      gatherExtra * 1.45 * Math.sin(Math.min(1, v * 3.2) * Math.PI) * Math.exp(-v * 2.1);

    // Blend smoothly from exact anatomical waist contour into circular flared skirt waves!
    const rCircularTarget = waistCm / (2 * Math.PI) + 0.35 + s * clampedSin + gatherPuff;
    const rAnchorFlare = rWaistHere + s * clampedSin + gatherPuff;
    const flareBlend = smoothstep(0.0, 0.24, v);
    const rBase = lerp(rAnchorFlare, Math.max(rAnchorFlare, rCircularTarget), flareBlend);

    const zShift = lerp(waistZOff, bodyBaseProfileAtY(lm.yHip, body, category).zOffset, Math.min(1, v * 1.4));

    const fluteAmp =
      (0.42 + 4.8 * Math.pow(flareRatio, 1.18) + 1.1 * gatherExtra) *
      Math.pow(v, 1.38) *
      (0.85 + 0.15 * stiffness);

    const primaryWave =
      Math.sin(fluteCount * theta - 0.35) * 0.78 +
      Math.sin((fluteCount / 2) * theta + 1.1) * 0.22;

    const gatherPleatCount = params.gatherRatio >= 2 ? 48 : 36;
    const gatherAmp =
      gatherExtra *
      0.62 *
      Math.pow(Math.min(1, v * 8), 0.6) *
      Math.exp(-v * 3.6);
    const gatherWave = Math.sin(gatherPleatCount * theta);

    // Subtle 0.45 cm turned hem tuck right at bottom edge for realistic cloth finish!
    const rFinal = rBase + fluteAmp * primaryWave + gatherAmp * gatherWave;
    const yDip = -fluteAmp * 0.16 * primaryWave * v;

    return enforceMannequinClearance(
      new THREE.Vector3(rFinal * ux, y + yDip, rFinal * uz + zShift),
      body,
      category,
      0.65,
      true
    );
  };

  const skirtGeometry = buildLoftedTubeGeometry(
    radialSegs,
    lengthSegs,
    sampleSkirtSurface,
    false
  );

  // REAL 3D FOLDED WAISTBAND (Outer wall -> rounded top edge -> tucked inner lining resting snugly on waist skin!)
  // Completely eliminates the hollow floating-ring gap when viewed from high 3/4 angles!
  const isCurvedWb = params.waistbandType === "curved";
  const waistbandGeometry = buildLoftedTubeGeometry(
    108,
    18,
    (theta, v) => {
      const cfFactor = Math.max(0, Math.sin(theta));
      const contourDip = isCurvedWb ? -0.65 * cfFactor * cfFactor : 0;

      // v in [0, 0.72]: Outer sculpted waistband rising from yWaist -> yWaist + wbHeight
      // v in (0.72, 0.86]: Rounded thick 0.55 cm folded top cloth rim curving inward onto the waist
      // v in (0.86, 1.0]: Inner tucked lining descending cleanly behind the waistband!
      let tH = 0;
      let radialThick = 0.52;
      if (v <= 0.72) {
        tH = v / 0.72;
        radialThick = 0.44 + Math.sin(tH * Math.PI) * 0.16;
      } else if (v <= 0.86) {
        const arc = ((v - 0.72) / 0.14) * Math.PI;
        tH = 1.0 + Math.sin(arc) * 0.06;
        radialThick = lerp(0.46, 0.04, (v - 0.72) / 0.14);
      } else {
        const down = (v - 0.86) / 0.14;
        tH = lerp(1.0, 0.45, down);
        radialThick = 0.02;
      }

      const y = yWaist + tH * wbHeight + contourDip;
      const surf = mannequinSurfaceAt(y, theta, body, category);
      const rBody = Math.hypot(surf.x, surf.z - surf.zOff);
      const rWb = rBody + radialThick;
      return new THREE.Vector3(
        rWb * Math.cos(theta),
        y,
        rWb * Math.sin(theta) + surf.zOff
      );
    },
    false
  );

  const seamSegments: number[] = [];
  const pushLine = (pts: THREE.Vector3[]) => {
    for (let k = 0; k < pts.length - 1; k++) {
      seamSegments.push(pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
    }
  };
  const waistRing: THREE.Vector3[] = [];
  for (let i = 0; i <= 120; i++) {
    const p = sampleSkirtSurface((i / 120) * Math.PI * 2, 0.005);
    p.x *= 1.007;
    p.z *= 1.007;
    waistRing.push(p);
  }
  pushLine(waistRing);

  const seamAngles = params.pieceMultiplier === 2 ? [0, Math.PI] : [Math.PI * 1.5];
  for (const angle of seamAngles) {
    const pts: THREE.Vector3[] = [];
    for (let j = 0; j <= lengthSegs; j++) {
      const p = sampleSkirtSurface(angle, j / lengthSegs);
      const rad = Math.hypot(p.x, p.z) || 1;
      p.x += (p.x / rad) * 0.16;
      p.z += (p.z / rad) * 0.16;
      pts.push(p);
    }
    pushLine(pts);
  }

  const seamLinesGeometry = new THREE.BufferGeometry();
  seamLinesGeometry.setAttribute("position", new THREE.Float32BufferAttribute(seamSegments, 3));

  let hardwareGeometry: THREE.BufferGeometry | null = null;
  if (params.includeZipperNotch) {
    const zipAngle = params.pieceMultiplier === 2 ? Math.PI : Math.PI * 1.5;
    const pStop = sampleSkirtSurface(zipAngle, Math.min(0.75, 18 / skirtLengthCm));
    const rad = Math.hypot(pStop.x, pStop.z) || 1;
    const zStopGeo = new THREE.SphereGeometry(0.55, 16, 16);
    zStopGeo.translate(
      pStop.x + (pStop.x / rad) * 0.22,
      pStop.y,
      pStop.z + (pStop.z / rad) * 0.22
    );
    hardwareGeometry = zStopGeo;
  }

  const hemSample = sampleSkirtSurface(Math.PI / 2, 1);
  return {
    primaryGeometry: skirtGeometry,
    waistbandGeometry,
    seamLinesGeometry,
    hardwareGeometry,
    primaryTextureKind: "woven",
    waistbandTextureKind: "woven",
    metrics: {
      waistElevationCm: Math.round(yWaist * 10) / 10,
      hemElevationCm: Math.round(hemSample.y * 10) / 10,
      detailLabel: `${fluteCount} múi sóng rũ tự nhiên`,
    },
  };
}

/**
 * 2. SEAMLESS UNIFIED-SADDLE 3D LOW SUPER BAGGY JEAN (WV1499LSB-TD)
 * Uses continuous bifurcated Left + Right Half-Trouser Topology that zips seamlessly
 * along the anatomical Center-Front Fly, Crotch Saddle Fork, and Center-Back Seat Seam!
 * ZERO horizontal cut ledge under the pockets — ONE real continuous denim silhouette!
 */
export function buildBaggyJean3D(
  rawParams: ParamValues,
  stiffness = 1.22,
  category: MannequinCategory = "women",
  sizeCode = "M"
): Garment3DBuildResult {
  const p = parseBaggyJeanParams(rawParams);
  const body = getMannequinBodySpec(category, sizeCode);
  const lm = getMannequinLandmarks(body, category);
  const legSpec = getMannequinLegSpec(body, category);

  const yNaturalWaist = lm.yWaist;
  const yCrotch = lm.yCrotch;
  const yFrontTop = Math.min(yNaturalWaist - 0.8, yCrotch + p.frontRise * 0.92);
  const yBackTop = Math.min(yNaturalWaist + 2.8, yCrotch + p.backRise * 0.78);
  const wbH = p.waistbandHeight;
  const yHem = Math.max(2.0, yCrotch - p.inseam * 0.92);

  const mHip = bodyBaseProfileAtY(lm.yHip, body, category);
  const mWaistLow = bodyBaseProfileAtY(yFrontTop, body, category);
  const isCurved = p.waistbandType === "curved";

  // Tailored waist fit hugging real mannequin contour (eliminates floating wide ring around slim waist!)
  const waistEaseCm = Math.max(0.28, Math.min(0.85, 0.34 + Math.max(0, p.waist - body.waistCm) * 0.032));
  const rHipJean = Math.max(mHip.rx + 1.0, p.hip / (2 * Math.PI));
  const rxHip = Math.max(mHip.rx + 1.15, rHipJean * 1.1);
  const rzHip = Math.max(mHip.rz + 1.35, rHipJean * 0.88);
  const rxWaist = mWaistLow.rx + waistEaseCm;
  const rzWaist = mWaistLow.rz + waistEaseCm;

  // Shared exact waist seam curve so Waistband & Jean Body share ONE identical zero-gap boundary!
  const waistTopAtTheta = (theta: number): { yTop: number; ySeam: number } => {
    const sinT = Math.sin(theta);
    const contourDip = isCurved ? -0.32 * Math.max(0, sinT) : 0;
    const yTop = (yFrontTop + yBackTop) / 2 - ((yBackTop - yFrontTop) / 2) * sinT + contourDip;
    return { yTop, ySeam: yTop - wbH };
  };

  // Exact snug mannequin-hugging waist outer surface at any height y along the waistband/top-pelvis
  const sampleSnugWaistPoint = (theta: number, y: number, extraR = 0): THREE.Vector3 => {
    const surf = mannequinSurfaceAt(y, theta, body, category);
    const rBody = Math.hypot(surf.x, surf.z - surf.zOff);
    const rFinal = rBody + waistEaseCm + extraR;
    return new THREE.Vector3(
      rFinal * Math.cos(theta),
      y,
      rFinal * Math.sin(theta) + surf.zOff
    );
  };

  // Align wide straight Super Baggy legs DIRECTLY over the real posed MakeHuman leg centers & radii!
  const rThighRaw = p.thigh / (2 * Math.PI);
  const rxThigh = Math.max(legSpec.thigh.rx + 2.0, Math.min(rxHip * 0.58, rThighRaw * 0.98));
  const rzThigh = Math.max(legSpec.thigh.rz + 2.1, Math.min(rzHip * 1.04, Math.max(10.6, rThighRaw * 1.05)));
  const rKneeLeg = Math.max(legSpec.knee.rx + 2.4, (p.knee / (2 * Math.PI)) * 0.98);
  const rHemLeg = Math.max(legSpec.calf.rx + 2.4, (p.hemOpening / (2 * Math.PI)) * 0.98);

  const legCenterCrotchX = Math.max(legSpec.thigh.cx, rxThigh * 0.88);
  const legCenterHemX = Math.max(legSpec.ankle.cx + 0.4, legSpec.calf.cx + 0.2, legCenterCrotchX + 0.8);
  const legZTop = legSpec.thigh.cz;
  const legZMid = legSpec.knee.cz;
  const legZBot = legSpec.calf.cz + 0.5;
  const kneeV = Math.min(0.82, Math.max(0.28, (lm.yKnee - yHem) / Math.max(20, yCrotch - yHem)));
  const baggyFactor = Math.max(0, (p.hemOpening - 38) / 28);

  const vCrotch = 0.72;

  const sampleUnifiedHalfJean = (
    side: 1 | -1,
    theta: number,
    v: number
  ): THREE.Vector3 => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const { ySeam: yTopSeamAtTheta } = waistTopAtTheta(theta);

    if (v <= vCrotch) {
      const legV = v / vCrotch;
      const y = lerp(yHem, yCrotch, legV);

      let rx = rHemLeg;
      let rz = rHemLeg;
      let legZ = legZBot;
      if (legV >= kneeV) {
        const t = (legV - kneeV) / Math.max(0.01, 1 - kneeV);
        const sT = smoothstep(0, 1, t);
        rx = lerp(rKneeLeg, rxThigh, sT);
        rz = lerp(rKneeLeg, rzThigh, sT);
        legZ = lerp(legZMid, legZTop, sT);
      } else {
        const t = legV / Math.max(0.01, kneeV);
        rx = lerp(rHemLeg, rKneeLeg, t);
        rz = lerp(rHemLeg, rKneeLeg, t);
        legZ = lerp(legZBot, legZMid, t);
      }

      const rippleMask = Math.pow(1 - legV, 0.85);
      const drapeRipples =
        (0.24 + 0.62 * baggyFactor) *
        rippleMask *
        (0.65 * Math.sin(4 * theta + side * 0.6) + 0.35 * Math.cos(3 * theta));
      const ankleStack =
        legV < 0.14
          ? 0.36 * baggyFactor * Math.sin((legV / 0.14) * Math.PI) * (0.65 + 0.35 * sinT)
          : 0;

      const cx = lerp(legCenterHemX, legCenterCrotchX, Math.pow(legV, 0.88));
      let x = cx + (rx + drapeRipples + ankleStack) * cosT;
      if (x < 0.08) x = 0.08;
      const z = (rz + drapeRipples + ankleStack) * sinT + legZ;

      return new THREE.Vector3(side * x, y, z);
    }

    // ABOVE CROTCH (v in [vCrotch, 1.0]): SEAMLESS CONTINUOUS PELVIS smoothly converging to exact snug waist seam!
    const s = (v - vCrotch) / (1 - vCrotch);
    const hipCurve = Math.sin(Math.min(1, s * 1.45) * Math.PI * 0.5);
    const rxPelvis = lerp(rxHip * (0.99 + 0.02 * hipCurve), rxWaist, Math.pow(s, 1.1));
    const rzPelvis = lerp(rzHip * (0.99 + 0.02 * hipCurve), rzWaist, Math.pow(s, 1.1));
    const zOff = lerp(legZTop, mWaistLow.zOffset, s);
    // Global angle around waist for seamless snug convergence near top seam (s -> 1.0)
    const worldTheta = Math.atan2(sinT, side * Math.max(0.0001, Math.abs(cosT)));
    const waistSnap = smoothstep(0.62, 1.0, s);

    if (cosT >= 0) {
      const blend = smoothstep(0, 0.34, s);
      const xLegTop = legCenterCrotchX + rxThigh * cosT;
      const zLegTop = rzThigh * sinT + legZTop;

      const xPel = rxPelvis * cosT;
      const seatCurve =
        Math.max(0, -sinT) * 0.42 * Math.sin(Math.min(1, s * 1.1) * Math.PI);
      const zPel = (rzPelvis + seatCurve) * sinT + zOff;

      const xRaw = lerp(xLegTop, xPel, blend);
      const zRaw = lerp(zLegTop, zPel, blend);
      const y = lerp(yCrotch, yTopSeamAtTheta, s);
      const pelPt = enforceMannequinClearance(
        new THREE.Vector3(side * xRaw, y, zRaw),
        body,
        category,
        0.55,
        true
      );
      if (waistSnap > 0.001) {
        const snugPt = sampleSnugWaistPoint(worldTheta, y, 0);
        pelPt.lerp(snugPt, waistSnap);
      }
      return pelPt;
    } else {
      const innerDepth = -cosT;
      const xLegTop = Math.max(0, legCenterCrotchX + rxThigh * cosT);
      const zLegTop = rzThigh * sinT + legZTop;

      const blend = smoothstep(0, 0.2, s);
      const x = lerp(xLegTop, 0.0, blend);

      const riseFactor = Math.pow(1 - innerDepth, 0.35);
      const y = lerp(yCrotch, yTopSeamAtTheta, s * riseFactor);

      const seatCurve =
        Math.max(0, -sinT) * 0.38 * Math.sin(Math.min(1, s * riseFactor * 1.1) * Math.PI);
      const pinchZ = sinT >= 0 ? 0.1 : 0.24;
      const zTarget = (rzPelvis + seatCurve) * sinT * (1 - pinchZ * innerDepth) + zOff;
      const z = lerp(zLegTop, zTarget, blend);

      const innerPt = enforceMannequinClearance(
        new THREE.Vector3(side * x, y, z),
        body,
        category,
        0.58,
        true
      );
      if (waistSnap > 0.001 && innerDepth < 0.25) {
        const snugPt = sampleSnugWaistPoint(sinT >= 0 ? Math.PI / 2 : -Math.PI / 2, y, 0);
        innerPt.z = lerp(innerPt.z, snugPt.z, waistSnap * (1 - innerDepth * 4));
      }
      return innerPt;
    }
  };

  // Build Right Half (+1) & Left Half (-1, flipped winding for outward normals!)
  const rightHalfGeo = buildLoftedTubeGeometry(
    64,
    68,
    (theta, v) => sampleUnifiedHalfJean(1, theta, v),
    false,
    false
  );
  const leftHalfGeo = buildLoftedTubeGeometry(
    64,
    68,
    (theta, v) => sampleUnifiedHalfJean(-1, theta, v),
    false,
    true
  );

  // Smooth 3D raised Pentagonal Back Patch Pockets cleanly proud of buttocks (ZERO z-fighting!)
  const pocketMeshes: THREE.BufferGeometry[] = [];
  if (p.includeFivePockets) {
    for (const side of [-1, 1] as const) {
      const pktGeo = buildSurfacePatchGeometry(
        14,
        14,
        (u, v) => {
          const tInner = -Math.PI / 2 + 0.14;
          const tOuter = -Math.PI / 2 + 0.72;
          const theta = lerp(tInner, tOuter, u);
          const vTop = lerp(0.895, 0.915, u);
          const pointDip = 0.032 * (1 - Math.abs(u * 2 - 1));
          const vBot = 0.785 - pointDip;
          const vPos = lerp(vBot, vTop, v);
          const pt3 = sampleUnifiedHalfJean(side, theta, vPos);
          // Crisp +0.18 cm tailored patch pocket relief (flush edges, ZERO bulky brick protrusion!)
          const borderFade = Math.min(1, u * 12, (1 - u) * 12, v * 12, (1 - v) * 12);
          const push = 0.08 + 0.12 * smoothstep(0, 1, borderFade);
          const rad = Math.hypot(pt3.x, pt3.z) || 1;
          return new THREE.Vector3(
            pt3.x + (pt3.x / rad) * push,
            pt3.y,
            pt3.z + (pt3.z / rad) * push
          );
        },
        side === -1
      );
      // Scale pocket UVs to match jean fabric weave scale (prevents texture compression/dimpling!)
      const pUv = pktGeo.getAttribute("uv");
      for (let k = 0; k < pUv.count; k++) {
        pUv.setXY(k, pUv.getX(k) * 0.18, pUv.getY(k) * 0.14);
      }
      pocketMeshes.push(pktGeo);
    }
  }

  const primaryGeometry = mergeSimpleBufferGeometries([
    rightHalfGeo,
    leftHalfGeo,
    ...pocketMeshes,
  ]);

  // Tailored Thin-Cloth Folded Denim Waistband (ZERO white gap, ZERO thick puffy lifebuoy ring!)
  // Starts 0.35 cm BELOW waist seam (`t = -0.09`) so seam overlap is 100% water-tight!
  const sampleWaistband = (theta: number, t: number, extraR = 0): THREE.Vector3 => {
    const { ySeam } = waistTopAtTheta(theta);
    const y = ySeam + t * wbH;
    const bevel = Math.sin(Math.max(0, Math.min(1, t)) * Math.PI) * 0.04;
    return sampleSnugWaistPoint(theta, y, 0.08 + bevel + extraR);
  };

  const wbParts: THREE.BufferGeometry[] = [
    buildLoftedTubeGeometry(
      96,
      18,
      (theta, v) => {
        if (v <= 0.72) {
          // Outer denim waistband face seamlessly overlapping 0.35 cm below top of jean body
          const tOut = lerp(-0.09, 1.0, v / 0.72);
          return sampleWaistband(theta, tOut, 0);
        }
        // True 2.2 mm double-layer folded top denim edge & inner facing (ZERO fat horizontal shelf!)
        const inT = (v - 0.72) / 0.28;
        const { yTop, ySeam } = waistTopAtTheta(theta);
        if (inT <= 0.25) {
          // Crisp 2.2 mm rounded top rim turning inward
          const rimT = inT / 0.25;
          const y = yTop + Math.sin(rimT * Math.PI) * 0.05;
          return sampleSnugWaistPoint(theta, y, lerp(0.08, -0.14, rimT));
        }
        // Thin inner waistband lining going straight down inside against mannequin waist
        const dropT = (inT - 0.25) / 0.75;
        const y = lerp(yTop, ySeam - 0.25, dropT);
        return sampleSnugWaistPoint(theta, y, -0.14);
      },
      false
    ),
  ];

  // 5 Crisp Flat-Sewn Belt Loops snug against waistband outer face
  const loopAngles = [Math.PI * 0.3, Math.PI * 0.7, -Math.PI * 0.12, -Math.PI * 0.88, -Math.PI * 0.5];
  for (const ang of loopAngles) {
    const halfAng = 0.032;
    const loopGeo = buildSurfacePatchGeometry(4, 8, (u, v) => {
      const th = lerp(ang - halfAng, ang + halfAng, u);
      const arch = Math.sin(v * Math.PI) * 0.14;
      return sampleWaistband(th, lerp(-0.04, 1.02, v), 0.05 + arch);
    });
    wbParts.push(loopGeo);
  }
  const waistbandGeometry = mergeSimpleBufferGeometries(wbParts);

  // Flush Golden Glo Contrast Denim Topstitching (+0.06 cm directly on surface — ZERO floating lines!)
  const seamSegments: number[] = [];
  const pushPoly = (pts: THREE.Vector3[]) => {
    for (let k = 0; k < pts.length - 1; k++) {
      seamSegments.push(pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
    }
  };
  const offsetOut = (v: THREE.Vector3, amt = 0.07): THREE.Vector3 => {
    const rad = Math.hypot(v.x, v.z) || 1;
    return new THREE.Vector3(v.x + (v.x / rad) * amt, v.y, v.z + (v.z / rad) * amt);
  };

  // Waistband top & bottom lockstitch rings
  for (const tWb of [0.1, 0.9]) {
    const wbRing: THREE.Vector3[] = [];
    for (let i = 0; i <= 72; i++) {
      wbRing.push(sampleWaistband((i / 72) * Math.PI * 2, tWb, 0.05));
    }
    pushPoly(wbRing);
  }

  for (const side of [-1, 1] as const) {
    // Outseam from hem all the way to waistband seam (flush +0.06 cm!)
    const outPts: THREE.Vector3[] = [];
    for (let j = 0; j <= 52; j++) {
      const pOut = sampleUnifiedHalfJean(side, 0, j / 52);
      pOut.x += side * 0.06;
      outPts.push(pOut);
    }
    pushPoly(outPts);

    // 5/8" Hem topstitch ring
    const hemRing: THREE.Vector3[] = [];
    for (let i = 0; i <= 48; i++) {
      const pH = sampleUnifiedHalfJean(side, (i / 48) * Math.PI * 2, 0.02);
      const dx = pH.x - side * legCenterHemX;
      const rad = Math.hypot(dx, pH.z) || 1;
      hemRing.push(new THREE.Vector3(pH.x + (dx / rad) * 0.07, pH.y, pH.z + (pH.z / rad) * 0.07));
    }
    pushPoly(hemRing);

    // Back Yoke V-seam (2" @CB -> 3/4" @SS)
    const yokePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 20; i++) {
      const theta = lerp(-Math.PI / 2, 0, i / 20);
      const cbWeight = Math.abs(Math.sin(theta));
      const vYoke = 0.96 - 0.045 * cbWeight;
      yokePts.push(offsetOut(sampleUnifiedHalfJean(side, theta, vYoke), 0.07));
    }
    pushPoly(yokePts);

    // Front Scoop Pocket topstitch curve (flush on denim surface!)
    const scoopPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      const theta = lerp(0.04, 0.68, t);
      const vScoop = 0.992 - 0.088 * Math.pow(1 - t, 1.5);
      scoopPts.push(offsetOut(sampleUnifiedHalfJean(side, theta, vScoop), 0.07));
    }
    pushPoly(scoopPts);

    // Pentagonal Back Patch Pocket topstitch directly on raised pocket surface
    if (p.includeFivePockets) {
      const tInner = -Math.PI / 2 + 0.14;
      const tOuter = -Math.PI / 2 + 0.72;
      const tMid = (tInner + tOuter) / 2;
      const p1 = offsetOut(sampleUnifiedHalfJean(side, tInner, 0.895), 0.24);
      const p2 = offsetOut(sampleUnifiedHalfJean(side, tOuter, 0.915), 0.24);
      const p3 = offsetOut(sampleUnifiedHalfJean(side, tOuter, 0.785), 0.24);
      const p4 = offsetOut(sampleUnifiedHalfJean(side, tMid, 0.753), 0.24);
      const p5 = offsetOut(sampleUnifiedHalfJean(side, tInner, 0.785), 0.24);
      pushPoly([p1, p2, p3, p4, p5, p1]);
    }
  }

  // J-Stitch Front Fly (flush +0.07 cm!)
  const flyPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 18; i++) {
    const t = i / 18;
    const theta = Math.PI / 2 - 0.16 * (1 - Math.pow(t, 4));
    const v = 0.992 - t * 0.168;
    flyPts.push(offsetOut(sampleUnifiedHalfJean(-1, theta, v), 0.07));
  }
  pushPoly(flyPts);

  const seamLinesGeometry = new THREE.BufferGeometry();
  seamLinesGeometry.setAttribute("position", new THREE.Float32BufferAttribute(seamSegments, 3));

  // 27L Antique Copper Front Button + 3x Flush 14L Brass Rivets (seated directly in fabric!)
  const hwParts: THREE.BufferGeometry[] = [];
  const btnPos = sampleWaistband(Math.PI / 2, 0.52, 0.08);
  const btnGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.24, 20);
  btnGeo.rotateX(Math.PI / 2);
  btnGeo.translate(btnPos.x, btnPos.y, btnPos.z);
  hwParts.push(btnGeo);

  for (const [side, th, vPos] of [
    [1, 0.07, 0.91] as const,
    [-1, 0.07, 0.91] as const,
    [1, 0.58, 0.978] as const,
    [-1, 0.58, 0.978] as const,
  ]) {
    const rp = offsetOut(sampleUnifiedHalfJean(side, th, vPos), 0.06);
    const rv = new THREE.SphereGeometry(0.22, 12, 12);
    rv.translate(rp.x, rp.y, rp.z);
    hwParts.push(rv);
  }
  const hardwareGeometry = mergeSimpleBufferGeometries(hwParts);
  void stiffness;

  return {
    primaryGeometry,
    waistbandGeometry,
    seamLinesGeometry,
    hardwareGeometry,
    primaryTextureKind: "denim",
    waistbandTextureKind: "denim",
    metrics: {
      waistElevationCm: Math.round(yFrontTop * 10) / 10,
      hemElevationCm: Math.round(yHem * 10) / 10,
      detailLabel: `WV1499LSB-TD • Liền đáy nguyên khối • Ống rộng ${p.hemOpening} cm`,
    },
  };
}

/**
 * SHARED ANATOMICAL UPPER-BODY TORSO SAMPLER (Full-Shoulder Coverage — ZERO Mannequin Poke-Through!)
 * Smoothly spans from Hem (v=0) -> Waist -> Chest/Armpit (v=0.66) -> Outer Shoulder Tip (v=0.84)
 * -> Real Anatomical Sloped Shoulder Roof -> Collar Neckline Ring (v=1.0).
 */
interface UpperTorsoConfig {
  yBottom: number;
  yArmpit: number;
  yShoulderTip: number;
  yHSP: number;
  frontNeckDrop: number;
  backNeckDrop: number;
  rxBottom: number;
  rzBottom: number;
  rxChest: number;
  rzChest: number;
  halfShoulder: number;
  shoulderDepth: number;
  rNeckX: number;
  rNeckZ: number;
  blousonPuff: number; // >0 for Bomber rib hem gather, 0 for straight Polo
  body: BodyMeasurementStandard;
  category: MannequinCategory;
}

/**
 * C2-SMOOTH FULL-SHOULDER TORSO SAMPLER — STRAIGHT TAILORED GRAVITY FALL!
 * Hangs straight & crisp from the fullest chest/shoulder blades down to the hem
 * (NO protruding belly, NO hunched back, ZERO mannequin poke-through!).
 */
function sampleFullShoulderTorso(
  cfg: UpperTorsoConfig,
  theta: number,
  v: number,
  extraR = 0
): THREE.Vector3 {
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const frontW = Math.max(0, sinT);
  const backW = Math.max(0, -sinT);

  const yNeckAtTheta =
    cfg.yHSP -
    cfg.frontNeckDrop * Math.pow(frontW, 1.55) -
    cfg.backNeckDrop * Math.pow(backW, 1.55);

  // C2-SMOOTH QUARTER-ELLIPSE SHOULDER ROOF (ZERO boxy 90-deg shoulder corner, ZERO exposed shoulder skin!)
  // Body rises smoothly from yBottom -> yArmpit (v in [0, 0.72]), then sweeps along a continuous
  // quarter-ellipse shoulder dome (phi in [0, PI/2]) seamlessly over the deltoid & trapezius into the neck ring!
  const vDomeStart = 0.72;
  const chestW = smoothstep(0.0, 0.48, v);
  const blouson =
    cfg.blousonPuff > 0
      ? cfg.blousonPuff * 0.3 * Math.sin(Math.min(1, v * 3.8) * Math.PI) * Math.exp(-v * 2.8)
      : 0;

  const rxMid = lerp(cfg.rxBottom, cfg.rxChest, chestW) + blouson;
  const rzMid = lerp(cfg.rzBottom, cfg.rzChest, chestW) + blouson * 0.22;

  let y = 0;
  let rx = rxMid;
  let rz = rzMid;

  if (v <= vDomeStart) {
    const tBody = v / vDomeStart;
    const ySideAnchor = cfg.yArmpit + (cfg.yShoulderTip - cfg.yArmpit) * 0.42;
    const yFrontBackAnchor = lerp(ySideAnchor, yNeckAtTheta - 7.5, frontW * 0.52 + backW * 0.32);
    y = lerp(cfg.yBottom, yFrontBackAnchor, tBody);
    const shBlend = smoothstep(0.45, 1.0, tBody);
    rx = lerp(rxMid, cfg.halfShoulder, shBlend);
    rz = lerp(rzMid, cfg.shoulderDepth + backW * 1.1, shBlend);
  } else {
    // Smooth natural downward-sloping shoulder-to-neck fillet (ZERO puffed shoulder pillow, ZERO back-shoulder sliver!)
    const tDome = (v - vDomeStart) / (1 - vDomeStart);
    const phi = tDome * Math.PI * 0.5;
    const cosPhi = Math.cos(phi);

    const ySideAnchor = cfg.yArmpit + (cfg.yShoulderTip - cfg.yArmpit) * 0.42;
    const yStart = lerp(ySideAnchor, yNeckAtTheta - 7.5, frontW * 0.52 + backW * 0.32);
    // Monotonically rises along true human shoulder slope from shoulder tip up to HSP neckline (NEVER above neckline!)
    y = lerp(yStart, yNeckAtTheta, Math.pow(tDome, 0.62));

    rx = lerp(cfg.rNeckX, cfg.halfShoulder, Math.pow(cosPhi, 0.85));
    rz = lerp(cfg.rNeckZ, cfg.shoulderDepth + backW * 1.1, Math.pow(cosPhi, 0.8));
  }

  // Straight vertical gravity centerline aligned cleanly between waist & neck (eliminates pregnant belly curve!)
  const lm = getMannequinLandmarks(cfg.body, cfg.category);
  const zMidBody = bodyBaseProfileAtY(lm.yWaist, cfg.body, cfg.category).zOffset;
  const zNeck = bodyBaseProfileAtY(lm.yNeckMid, cfg.body, cfg.category).zOffset;
  const zOff = lerp(zMidBody, zNeck, Math.pow(v, 1.3));

  const foldMask = (1 - smoothstep(0.55, 0.82, v)) * (0.25 + 0.75 * Math.sin(v * Math.PI));
  const softFold = 0.14 * foldMask * (0.65 * Math.sin(5 * theta + 0.3) + 0.35 * Math.cos(3 * theta));

  const rawPt = new THREE.Vector3(
    (rx + softFold) * cosT,
    y,
    (rz + softFold * 0.65) * sinT + zOff
  );
  // Guarantee clean drape outside the real sculpted MakeHuman body (straight gravity fall over hips!)
  const drapeCheckPt =
    rawPt.y < lm.yHip && sinT < -0.15
      ? new THREE.Vector3(rawPt.x, lm.yHip, rawPt.z)
      : rawPt;
  const clearedAtCheck = enforceMannequinClearance(drapeCheckPt, cfg.body, cfg.category, 0.85, true);
  const cleared = new THREE.Vector3(clearedAtCheck.x, rawPt.y, clearedAtCheck.z);
  if (extraR !== 0) {
    const rad = Math.hypot(cleared.x, cleared.z - zOff) || 1;
    cleared.x += (cleared.x / rad) * extraR;
    cleared.z += ((cleared.z - zOff) / rad) * extraR;
  }
  return cleared;
}

/**
 * SCULPTED CLOSED-DOME SET-IN SLEEVE SYNCHRONIZED WITH REAL HUMAN ARM SKELETON!
 * Follows `getMannequinArmSkeleton(body, category, side)` smoothly across the deltoid shoulder cap,
 * upper arm, natural elbow bend, and forearm down to the exact wrist (long sleeve) or mid-bicep (short sleeve),
 * guaranteeing ZERO bare-arm clipping while sculpted forearms & 5-finger hands emerge cleanly!
 */
function buildSculptedSetInSleeve(params: {
  side: -1 | 1;
  body: BodyMeasurementStandard;
  category: MannequinCategory;
  halfShoulder: number;
  yShoulderTip: number;
  yArmpit: number;
  sleeveLengthCm: number;
  rBicepCm: number;
  rEndCm: number;
  isShortSleeve: boolean;
  radialSegs?: number;
  lengthSegs?: number;
}): {
  geometry: THREE.BufferGeometry;
  endCenter: THREE.Vector3;
  endDir: THREE.Vector3;
  endOrtho1: THREE.Vector3;
  endOrtho2: THREE.Vector3;
  rEndFinal: number;
} {
  const {
    side,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm,
    rBicepCm,
    rEndCm,
    isShortSleeve,
    radialSegs = 40,
    lengthSegs = 44,
  } = params;

  const sk = getMannequinArmSkeleton(body, category, side);
  const worldZ = new THREE.Vector3(0, 0, 1);

  // Anchor shoulder cap cleanly ABOVE the real sculpted acromion roof so ZERO bare shoulder shows!
  const shoulderAnchor = new THREE.Vector3(
    side * Math.min(halfShoulder - 4.2, Math.abs(sk.shoulderOrigin.x)),
    Math.max(yShoulderTip + 1.05, sk.shoulderOrigin.y),
    sk.shoulderOrigin.z
  );

  // For long sleeves: reach right to the wrist minus cuff allowance; for short sleeves: mid-bicep
  const maxArmReach = sk.upperLen + sk.forearmLen;
  const tubeLen = isShortSleeve
    ? Math.max(8, Math.min(sk.upperLen - 4.0, sleeveLengthCm * 0.62))
    : Math.max(24, Math.min(maxArmReach - 3.0, sleeveLengthCm));

  const capFrac = isShortSleeve ? 0.36 : 0.2;
  const minClearance = isShortSleeve ? 1.25 : 1.35;

  const eX0 = new THREE.Vector3().crossVectors(worldZ, sk.upperDir).normalize();
  const eZ0 = new THREE.Vector3().crossVectors(sk.upperDir, eX0).normalize();

  const sampleSleeveRing = (theta: number, v: number): THREE.Vector3 => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // For short sleeve: add a realistic 1.2 cm turned-in hem wall at very bottom (v > 0.94)!
    const hemTuck = isShortSleeve && v > 0.94 ? (v - 0.94) / 0.06 : 0;
    const effV = isShortSleeve ? Math.min(1, v / 0.94) : v;

    if (effV <= capFrac) {
      // SMOOTH TAILORED DELTOID SHOULDER DOME (ZERO boxy football-shoulder corner!)
      const s = effV / capFrac;
      const domeAngle = s * Math.PI * 0.5;
      const radScale = Math.max(0.02, Math.sin(domeAngle));
      const dropT = 1 - Math.cos(domeAngle);

      const c = new THREE.Vector3(
        lerp(shoulderAnchor.x, sk.deltoidOuter.x, Math.pow(s, 0.7)),
        lerp(shoulderAnchor.y, sk.deltoidOuter.y, Math.pow(dropT, 0.94)),
        lerp(shoulderAnchor.z, sk.deltoidOuter.z, s)
      );

      const tiltBlend = smoothstep(0.12, 1.0, s);
      const axX = new THREE.Vector3(1, 0, 0).lerp(eX0, tiltBlend).normalize();
      const axZ = new THREE.Vector3(0, 0, 1).lerp(eZ0, tiltBlend).normalize();

      const bare0 = sk.sampleRadiusAtDist(0);
      const rxTop = Math.max(rBicepCm * 0.96, bare0.rx + minClearance);
      const rzTop = Math.max(rBicepCm * 1.04, bare0.rz + minClearance);
      const isInnerSide = side * cosT < 0;
      const innerTuck = isInnerSide ? 1 - 0.16 * (1 - s) : 1.0;

      void yArmpit;
      return c
        .addScaledVector(axX, rxTop * radScale * innerTuck * cosT)
        .addScaledVector(axZ, rzTop * radScale * sinT);
    }

    // ARTICULATED SLEEVE TUBE FOLLOWING REAL MANNEQUIN ARM + ELBOW CURVE!
    const uArm = (effV - capFrac) / Math.max(0.01, 1 - capFrac);
    const sDist = Math.max(0, uArm * tubeLen - hemTuck * 1.1);
    const center = sk.sampleCenterAtDist(sDist);
    const tang = sk.sampleTangentAtDist(sDist);
    const eX = new THREE.Vector3().crossVectors(worldZ, tang).normalize();
    const eZ = new THREE.Vector3().crossVectors(tang, eX).normalize();

    const bare = sk.sampleRadiusAtDist(sDist);
    const rDesign = lerp(rBicepCm, rEndCm, Math.pow(uArm, 0.86));
    const crease =
      0.18 * Math.sin(3 * theta + side * 0.5) * Math.sin(uArm * Math.PI) * (1 - hemTuck);

    const rx = Math.max(rDesign * 0.96, bare.rx + minClearance) * (1 - 0.08 * hemTuck) + crease;
    const rz = Math.max(rDesign * 1.04, bare.rz + minClearance) * (1 - 0.08 * hemTuck) + crease;

    return center
      .addScaledVector(eX, rx * cosT)
      .addScaledVector(eZ, rz * sinT);
  };

  const geometry = buildLoftedTubeGeometry(
    radialSegs,
    lengthSegs,
    sampleSleeveRing,
    false,
    true
  );

  const endCenter = sk.sampleCenterAtDist(tubeLen);
  const endDir = sk.sampleTangentAtDist(tubeLen);
  const endOrtho1 = new THREE.Vector3().crossVectors(worldZ, endDir).normalize();
  const endOrtho2 = new THREE.Vector3().crossVectors(endDir, endOrtho1).normalize();
  const bareEnd = sk.sampleRadiusAtDist(tubeLen);
  const rEndFinal = Math.max(rEndCm, Math.max(bareEnd.rx, bareEnd.rz) + minClearance);

  return {
    geometry,
    endCenter,
    endDir,
    endOrtho1,
    endOrtho2,
    rEndFinal,
  };
}

/**
 * 3. REAL-TIME 3D STYLE 89865 BOMBER FLEECE JACKET (BEARE & LEY / Mernda Primary)
 * Seamless Full-Shoulder Fleece Torso + Closed Deltoid-Dome Long Sleeves
 * + Textured 1x1 Vertical Rib Knit Collar / Basque / Cuffs with 2 Crisp Gold Stripes
 * + 3D Angled Welt Pockets + 6x 11mm Press Studs!
 */
export function buildBomberJacket3D(
  rawParams: ParamValues,
  stiffness = 1.12,
  category: MannequinCategory = "women",
  sizeCode = "M"
): Garment3DBuildResult {
  const p = parseBomberJacketParams(rawParams);
  const body = getMannequinBodySpec(category, sizeCode);
  const lm = getMannequinLandmarks(body, category);

  const yNeckBase = lm.yNeckBase;
  const yHSP = yNeckBase + 0.5;
  const yShoulderTip = lm.yShoulder;
  const yArmpit = lm.yArmpit;

  const totalLen = Math.min(76, Math.max(44, p.frontLength * 0.9));
  const ribH = p.ribHeight;
  const yRibBottom = yHSP - totalLen;
  const yRibTop = yRibBottom + ribH;

  // Measure real MakeHuman chest, waist, shoulder, AND true narrow mid-neck radii!
  const mBust = bodyBaseProfileAtY(lm.yBust, body, category);
  const mWaist = bodyBaseProfileAtY(lm.yWaist, body, category);
  const mSh = bodyBaseProfileAtY(lm.yShoulder - 1.5, body, category);
  const mNeck = bodyBaseProfileAtY(lm.yNeckMid, body, category);

  // Sleek tailored Bomber silhouette (straight side fall, rounded shoulders flowing into sleeves, snug neck collar!)
  const skRef = getMannequinArmSkeleton(body, category, 1);
  const rxChest = Math.max(mBust.rx + 2.2, (p.chest / (2 * Math.PI)) * 1.08);
  const rzChest = Math.max(mBust.rz + 2.2, Math.min(mBust.rz + 2.9, (p.chest / (2 * Math.PI)) * 0.72));
  const rxRib = Math.max(mWaist.rx + 2.2, ((p.ribHemHalf * 2) / (2 * Math.PI)) * 1.05);
  const rzRib = Math.max(mWaist.rz + 1.6, Math.min(rzChest * 0.94, ((p.ribHemHalf * 2) / (2 * Math.PI)) * 0.69));
  // Align shoulder width right to the deltoid insertion so torso shoulder blends smoothly into sleeves (NO overhang wings!)
  const halfShoulder = Math.min(rxChest + 1.2, Math.max(mSh.rx + 1.5, Math.abs(skRef.deltoidOuter.x) + 0.6));
  const shoulderDepth = Math.max(mSh.rz + 2.0, rzChest * 0.86);
  const rNeckX = Math.max(mNeck.rx + 0.75, Math.min(mNeck.rx + 1.35, p.neckWidth * 0.31));
  const rNeckZ = Math.max(mNeck.rz + 0.75, rNeckX * 0.98);

  const torsoCfg: UpperTorsoConfig = {
    yBottom: yRibTop,
    yArmpit,
    yShoulderTip,
    yHSP,
    frontNeckDrop: Math.min(7.2, p.frontNeckDrop * 0.65),
    backNeckDrop: 1.0,
    rxBottom: rxRib,
    rzBottom: rzRib,
    rxChest,
    rzChest,
    halfShoulder,
    shoulderDepth,
    rNeckX,
    rNeckZ,
    blousonPuff: 1.1,
    body,
    category,
  };

  // 1. Continuous Full-Shoulder Fleece Torso
  const torsoGeo = buildLoftedTubeGeometry(
    84,
    48,
    (theta, v) => sampleFullShoulderTorso(torsoCfg, theta, v),
    false
  );

  // 2. Articulated Closed-Dome Long Sleeves synced to real mannequin arm skeleton (ends right above wrist!)
  const skL = getMannequinArmSkeleton(body, category, -1);
  const cuffLen = ribH * 0.88;
  const sleeveFabLen = Math.max(26, skL.upperLen + skL.forearmLen - cuffLen + 0.6);
  const rBicep = Math.max(skL.rBicep + 1.8, Math.min(7.4, (p.armholeHalf * 0.76) / Math.PI));
  const rSleeveWrist = Math.max(skL.rWrist + 1.6, (p.sleeveOpeningHalf * 2) / (2 * Math.PI) * 0.84);

  const leftSleeve = buildSculptedSetInSleeve({
    side: -1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: sleeveFabLen,
    rBicepCm: rBicep,
    rEndCm: rSleeveWrist,
    isShortSleeve: false,
  });
  const rightSleeve = buildSculptedSetInSleeve({
    side: 1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: sleeveFabLen,
    rBicepCm: rBicep,
    rEndCm: rSleeveWrist,
    isShortSleeve: false,
  });

  // 3. Subtle 3D Center-Front Placket Overlap + 3D Angled Welt Pocket Strips (Fleece)
  const cfPlacket = buildSurfacePatchGeometry(4, 24, (u, v) => {
    const theta = Math.PI / 2 + lerp(-0.06, 0.06, u);
    const vPos = lerp(0.0, 0.99, v);
    const bevel = Math.sin(u * Math.PI) * 0.28;
    return sampleFullShoulderTorso(torsoCfg, theta, vPos, 0.16 + bevel);
  });

  const weltParts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1] as const) {
    const tBot = Math.PI / 2 + side * 0.78;
    const tTop = Math.PI / 2 + side * 0.48;
    const weltGeo = buildSurfacePatchGeometry(
      4,
      10,
      (u, v) => {
        const thetaBase = lerp(tBot, tTop, v);
        const theta = thetaBase - side * 0.11 * u;
        const vPos = lerp(0.11, 0.36, v) - 0.015 * u;
        const bevel = Math.sin(u * Math.PI) * 0.34;
        return sampleFullShoulderTorso(torsoCfg, theta, vPos, 0.14 + bevel);
      },
      side === 1
    );
    weltParts.push(weltGeo);
  }

  // 4. Self-Fabric Front Hem Square Panels (G: 8x6 cm on either side of CF press-studs per 89865 SPEC!)
  const frontHemSquares = buildSurfacePatchGeometry(12, 8, (u, v) => {
    const theta = Math.PI / 2 + lerp(-0.34, 0.34, u);
    const y = lerp(yRibBottom, yRibTop + 0.25, v);
    const topAnchor = sampleFullShoulderTorso(torsoCfg, theta, 0.0, 0.22);
    const pinch = lerp(0.96, 1.0, v);
    return enforceMannequinClearance(
      new THREE.Vector3(topAnchor.x * pinch, y, topAnchor.z * pinch),
      body,
      category,
      1.25
    );
  });

  const primaryGeometry = mergeSimpleBufferGeometries([
    torsoGeo,
    leftSleeve.geometry,
    rightSleeve.geometry,
    cfPlacket,
    frontHemSquares,
    ...weltParts,
  ]);

  // 5. 1×1 Striped Rib Knit Trims (Basque + Thick Stand-Up Rib Collar + Both Rib Cuffs!)
  // Uses UV v in [0, 1] cleanly mapped to `createStripedRibTextures` (2 Gold Stripes + 1x1 vertical rib wales!)
  const basqueGeo = buildLoftedTubeGeometry(
    72,
    12,
    (theta, v) => {
      const y = lerp(yRibBottom, yRibTop + 0.25, v);
      // Smoothly connect top of rib basque (v=1) to exact cleared bottom of torso (v=0)!
      const topAnchor = sampleFullShoulderTorso(torsoCfg, theta, 0.0, 0.0);
      const pinch = lerp(0.95, 1.0, v) + 0.01 * Math.sin(v * Math.PI);
      const raw = new THREE.Vector3(topAnchor.x * pinch, y, topAnchor.z * pinch);
      return enforceMannequinClearance(raw, body, category, 1.05);
    },
    false
  );

  // Plush snug bomber stand-up rib collar hugging the real sculpted neck 360° (ZERO flaring back ears!)
  const neckCenterZ = mNeck.zOffset;
  const collarGeo = buildLoftedTubeGeometry(
    64,
    14,
    (theta, v) => {
      const basePt = sampleFullShoulderTorso(torsoCfg, theta, 1.0, 0.08);
      const frontW = Math.max(0, Math.sin(theta));
      const yRimTarget = yHSP + Math.min(3.5, ribH * 0.6) - Math.min(4.8, torsoCfg.frontNeckDrop * 0.68) * Math.pow(frontW, 1.65);
      const roll = v > 0.85 ? (v - 0.85) / 0.15 : 0;
      const riseT = Math.min(1, v / 0.85);
      const y = lerp(basePt.y - 0.35, yRimTarget, riseT) - roll * 0.45;
      // Pull upper rib collar smoothly onto exact sculpted neck radius + 0.65 cm elastic rib fit!
      const neckSurf = mannequinSurfaceAt(y, theta, body, category);
      const rNeckReal = Math.hypot(neckSurf.x, neckSurf.z - neckSurf.zOff);
      const rBase = Math.hypot(basePt.x, basePt.z - neckCenterZ);
      const rTarget = Math.min(rBase, rNeckReal + 0.72) - 0.18 * roll;
      const rHere = lerp(rBase + 0.12, rTarget, smoothstep(0, 1, riseT));
      return new THREE.Vector3(
        rHere * Math.cos(theta),
        y,
        lerp(neckCenterZ, neckSurf.zOff, riseT) + rHere * Math.sin(theta)
      );
    },
    false
  );

  // Seamless Rib Cuffs continuing directly off the wrist rings (sculpted hands emerge right out of cuffs!)
  const buildRibCuff = (slv: typeof leftSleeve, side: -1 | 1): THREE.BufferGeometry => {
    const sk = getMannequinArmSkeleton(body, category, side);
    const rCuffEnd = Math.max(sk.rWrist * 1.18 + 0.65, slv.rEndFinal * 0.78);
    return buildLoftedTubeGeometry(
      32,
      10,
      (theta, v) => {
        const s = v * cuffLen;
        const r = lerp(slv.rEndFinal * 0.96, rCuffEnd, Math.pow(v, 0.75)) + 0.12 * Math.sin(v * Math.PI);
        const center = slv.endCenter.clone().addScaledVector(slv.endDir, s - 0.35);
        return center
          .addScaledVector(slv.endOrtho1, r * 0.92 * Math.cos(theta))
          .addScaledVector(slv.endOrtho2, r * 1.08 * Math.sin(theta));
      },
      false,
      true
    );
  };

  const waistbandGeometry = mergeSimpleBufferGeometries([
    basqueGeo,
    collarGeo,
    buildRibCuff(leftSleeve, -1),
    buildRibCuff(rightSleeve, 1),
  ]);

  // Keep seam lines clean (no bright yellow zipper line — real 89865 uses DTM Maroon press-stud placket!)
  const seamLinesGeometry = new THREE.BufferGeometry();
  seamLinesGeometry.setAttribute("position", new THREE.Float32BufferAttribute([], 3));

  // 6x 11mm Press Studs cleanly aligned down Center Front (including bottom square panel!)
  const studParts: THREE.BufferGeometry[] = [];
  const cfBottom = sampleFullShoulderTorso(torsoCfg, Math.PI / 2, 0.0, 0.42);
  for (let s = 0; s < 6; s++) {
    const pos =
      s === 0
        ? new THREE.Vector3(0, yRibBottom + ribH * 0.5, cfBottom.z + 0.05)
        : sampleFullShoulderTorso(torsoCfg, Math.PI / 2, 0.08 + ((s - 1) / 4) * 0.84, 0.48);
    const stud = new THREE.CylinderGeometry(0.55, 0.55, 0.25, 16);
    stud.rotateX(Math.PI / 2);
    stud.translate(pos.x, pos.y, pos.z);
    studParts.push(stud);
  }
  const hardwareGeometry = mergeSimpleBufferGeometries(studParts);
  void stiffness;

  return {
    primaryGeometry,
    waistbandGeometry,
    seamLinesGeometry,
    hardwareGeometry,
    primaryTextureKind: "fleece",
    waistbandTextureKind: "rib-striped",
    metrics: {
      waistElevationCm: Math.round(yHSP * 10) / 10,
      hemElevationCm: Math.round(yRibBottom * 10) / 10,
      detailLabel: `89865 Bomber Fleece • Ngực ${p.chest} cm • Bo 1×1 2 sọc Gold`,
    },
  };
}

/**
 * 4. REAL-TIME 3D STYLE HAZE026-028 COLORBLOCK POLO SHIRT (AFW)
 * - ONE 100% Continuous Smooth Full-Shoulder Torso Mesh UV-mapped with a razor-sharp
 *   1024x1024 Piqué Colorblock Texture (White FRT-1 / Black FRT-2 / Silver FRT-3 / Dark Bottle FRT-4)!
 * - Closed Deltoid-Dome Short Set-In Sleeves with turned-in 1.2 cm hem walls (ZERO floating pipes!)
 * - Sculpted Rolled Turned-Down Polo Collar + 3D Dark Bottle Placket + 2/3 Buttons!
 */
export function buildColorblockPolo3D(
  rawParams: ParamValues,
  stiffness = 1.0,
  category: MannequinCategory = "women",
  sizeCode = "M"
): Garment3DBuildResult {
  const p = parseColorblockPoloParams(rawParams);
  const body = getMannequinBodySpec(category, sizeCode);
  const lm = getMannequinLandmarks(body, category);

  const yNeckBase = lm.yNeckBase;
  const yHSP = yNeckBase + 0.45;
  const yShoulderTip = lm.yShoulder;
  const yArmpit = lm.yArmpit;

  const bodyLen = Math.min(76, Math.max(42, (p.cbLength + p.backNeckDrop) * 0.9));
  const yHem = yHSP - bodyLen;

  const mBust = bodyBaseProfileAtY(lm.yBust, body, category);
  const mSh = bodyBaseProfileAtY(lm.yShoulder - 1.5, body, category);
  const mNeck = bodyBaseProfileAtY(lm.yNeckMid, body, category);

  // Sleek tailored Polo cross-section (rounded shoulder flowing into sleeves, snug human neck!)
  const skRef = getMannequinArmSkeleton(body, category, 1);
  const rxChest = Math.max(mBust.rx + 2.0, (p.chest / (2 * Math.PI)) * 1.06);
  const rzChest = Math.max(mBust.rz + 2.0, Math.min(mBust.rz + 2.6, (p.chest / (2 * Math.PI)) * 0.71));
  const halfShoulder = Math.min(rxChest + 0.9, Math.max(mSh.rx + 1.3, Math.abs(skRef.deltoidOuter.x) + 0.35));
  const shoulderDepth = Math.max(mSh.rz + 1.8, rzChest * 0.86);
  const rNeckX = Math.max(mNeck.rx + 0.68, Math.min(mNeck.rx + 1.25, p.neckWidth * 0.3));
  const rNeckZ = Math.max(mNeck.rz + 0.68, rNeckX * 0.98);

  const torsoCfg: UpperTorsoConfig = {
    yBottom: yHem,
    yArmpit,
    yShoulderTip,
    yHSP,
    frontNeckDrop: Math.min(6.8, p.frontNeckDrop * 0.68),
    backNeckDrop: p.backNeckDrop * 0.85,
    rxBottom: rxChest * 0.99,
    rzBottom: rzChest * 0.99,
    rxChest,
    rzChest,
    halfShoulder,
    shoulderDepth,
    rNeckX,
    rNeckZ,
    blousonPuff: 0,
    body,
    category,
  };

  // 1. Continuous Full-Shoulder Polo Torso (mapped cleanly to 1024x1024 Colorblock Piqué Texture!)
  const primaryGeometry = buildLoftedTubeGeometry(
    96,
    52,
    (theta, v) => sampleFullShoulderTorso(torsoCfg, theta, v),
    false
  );

  // 2. Sculpted Closed-Dome Short Set-In Sleeves synced to upper-arm skeleton (bare forearms & hands emerge cleanly!)
  const skL = getMannequinArmSkeleton(body, category, -1);
  const shortLen = Math.max(15, p.sleeveLength * 0.86);
  const rBicep = Math.max(skL.rBicep + 1.45, Math.min(6.8, (p.armholeHalf * 0.72) / Math.PI));
  const rOpen = Math.max(skL.rBicep + 1.15, Math.min(rBicep * 0.94, (p.sleeveOpeningHalf * 2) / (2 * Math.PI) * 0.78));

  const leftSleeve = buildSculptedSetInSleeve({
    side: -1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: shortLen,
    rBicepCm: rBicep,
    rEndCm: rOpen,
    isShortSleeve: true,
    lengthSegs: 28,
  });
  const rightSleeve = buildSculptedSetInSleeve({
    side: 1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: shortLen,
    rBicepCm: rBicep,
    rEndCm: rOpen,
    isShortSleeve: true,
    lengthSegs: 28,
  });

  // 3. REAL FLUSH-DRAPING FLAT-KNIT POLO COLLAR (NO floating cone/lampshade from side view!)
  // Stand hugs neck cleanly -> soft rolled fold -> collar leaf lies 100% FLUSH on torso chest/shoulders/back!
  const collarGeo = buildSurfacePatchGeometry(72, 20, (u, v) => {
    const theta = Math.PI * 0.555 + u * Math.PI * 1.89;
    const neckPt = sampleFullShoulderTorso(torsoCfg, theta, 1.0, 0.08);
    const rad = Math.hypot(neckPt.x, neckPt.z) || 1;
    const ux = neckPt.x / rad;
    const uz = neckPt.z / rad;

    const standH = 2.1;
    // Tip slightly longer at front collar points (u near 0 or 1)
    const tipBoost = 1 + 0.22 * Math.pow(Math.abs(u * 2 - 1), 2.5);
    // Exact target end point lying FLUSH on the actual torso shoulder/chest/back surface!
    const vLeafEnd = Math.max(0.84, 1.0 - (0.092 * (p.collarDepth / 8.0) * tipBoost));
    const leafTargetPt = sampleFullShoulderTorso(torsoCfg, theta, vLeafEnd, 0.65);
    const rollPeakPt = new THREE.Vector3(
      neckPt.x + ux * 0.62,
      neckPt.y + standH + 0.55,
      neckPt.z + uz * 0.62
    );

    if (v <= 0.34) {
      // Snug upright collar stand hugging the sculpted neck cleanly
      const t = v / 0.34;
      return enforceMannequinClearance(
        new THREE.Vector3(
          neckPt.x + ux * (0.1 + 0.14 * t),
          neckPt.y - 0.25 + (standH + 0.25) * t,
          neckPt.z + uz * (0.1 + 0.14 * t)
        ),
        body,
        category,
        0.65
      );
    } else if (v <= 0.52) {
      // Soft rolled top fold turning gracefully over the collar stand
      const t = (v - 0.34) / 0.18;
      const p0 = new THREE.Vector3(neckPt.x + ux * 0.24, neckPt.y + standH, neckPt.z + uz * 0.24);
      const pEnd = new THREE.Vector3(neckPt.x + ux * 0.92, neckPt.y + standH + 0.22, neckPt.z + uz * 0.92);
      const omt = 1 - t;
      return enforceMannequinClearance(
        new THREE.Vector3(
          omt * omt * p0.x + 2 * omt * t * rollPeakPt.x + t * t * pEnd.x,
          omt * omt * p0.y + 2 * omt * t * rollPeakPt.y + t * t * pEnd.y,
          omt * omt * p0.z + 2 * omt * t * rollPeakPt.z + t * t * pEnd.z
        ),
        body,
        category,
        0.75
      );
    } else {
      // Turned-down flat-knit collar leaf lying FLUSH & cleanly proud along curved shoulders/chest (ZERO white speck clip!)
      const t = (v - 0.52) / 0.48;
      const pStart = new THREE.Vector3(neckPt.x + ux * 0.92, neckPt.y + standH + 0.22, neckPt.z + uz * 0.92);
      const vMid = lerp(0.995, vLeafEnd, t);
      const surfPt = sampleFullShoulderTorso(torsoCfg, theta, vMid, 0.68);
      const smoothT = smoothstep(0, 1, t);
      return new THREE.Vector3(
        lerp(pStart.x, surfPt.x, smoothT),
        lerp(pStart.y, surfPt.y, smoothT) + Math.sin(t * Math.PI) * 0.28,
        lerp(pStart.z, surfPt.z, smoothT)
      ).lerp(leafTargetPt, Math.pow(t, 4) * 0.15);
    }
  });

  // 4. Authentic full-length 3D Dark Bottle Front Placket (17.5 cm adult / 14 cm youth!)
  const frontTorsoSpan = Math.max(30, yHSP - torsoCfg.frontNeckDrop - yHem);
  const plkHalfAngle = Math.min(0.11, (p.placketWidth * 0.54) / Math.max(10, rxChest));
  const plkStartV = Math.max(0.5, Math.min(0.72, 0.72 * (1 - (p.placketLength * 0.62) / frontTorsoSpan)));
  const placketGeo = buildSurfacePatchGeometry(8, 18, (u, v) => {
    const theta = Math.PI / 2 + lerp(-plkHalfAngle, plkHalfAngle, u);
    const vPos = lerp(plkStartV, 0.998, v);
    const bevel = Math.sin(u * Math.PI) * 0.28;
    return sampleFullShoulderTorso(torsoCfg, theta, vPos, 0.22 + bevel);
  });

  // Merge Sleeves + Collar + Placket into `waistbandGeometry` (all share solid Main LA65V Dark Bottle Piqué!)
  const waistbandGeometry = mergeSimpleBufferGeometries([
    leftSleeve.geometry,
    rightSleeve.geometry,
    collarGeo,
    placketGeo,
  ]);

  // Subtle placket edge topstitch & box stitch at bottom of placket
  const seamSegments: number[] = [];
  const pushPoly = (pts: THREE.Vector3[]) => {
    for (let k = 0; k < pts.length - 1; k++) {
      seamSegments.push(pts[k].x, pts[k].y, pts[k].z, pts[k + 1].x, pts[k + 1].y, pts[k + 1].z);
    }
  };
  const plkOutline: THREE.Vector3[] = [];
  for (let j = 0; j <= 14; j++) {
    plkOutline.push(sampleFullShoulderTorso(torsoCfg, Math.PI / 2 - plkHalfAngle, lerp(plkStartV, 0.995, j / 14), 0.36));
  }
  const plkOutlineR: THREE.Vector3[] = [];
  for (let j = 0; j <= 14; j++) {
    plkOutlineR.push(sampleFullShoulderTorso(torsoCfg, Math.PI / 2 + plkHalfAngle, lerp(plkStartV, 0.995, j / 14), 0.36));
  }
  pushPoly(plkOutline);
  pushPoly(plkOutlineR);
  pushPoly([plkOutline[0], plkOutlineR[0]]);

  const seamLinesGeometry = new THREE.BufferGeometry();
  seamLinesGeometry.setAttribute("position", new THREE.Float32BufferAttribute(seamSegments, 3));

  // 2 or 3 Polo Placket Buttons evenly spaced down the full placket!
  const buttonCount = p.chest <= 99 ? 2 : 3;
  const btnParts: THREE.BufferGeometry[] = [];
  for (let b = 0; b < buttonCount; b++) {
    const vBtn = lerp(0.955, plkStartV + 0.035, b / Math.max(1, buttonCount - 1));
    const pos = sampleFullShoulderTorso(torsoCfg, Math.PI / 2, vBtn, 0.56);
    const btn = new THREE.CylinderGeometry(0.45, 0.45, 0.22, 16);
    btn.rotateX(Math.PI / 2);
    btn.translate(pos.x, pos.y, pos.z);
    btnParts.push(btn);
  }
  const hardwareGeometry = mergeSimpleBufferGeometries(btnParts);
  void stiffness;

  return {
    primaryGeometry,
    waistbandGeometry,
    seamLinesGeometry,
    hardwareGeometry,
    primaryTextureKind: "polo-torso",
    waistbandTextureKind: "polo-solid",
    textureParams: {
      diagonalColorblock: p.diagonalColorblock,
      stripeWidthRatio: p.stripeWidth / Math.max(40, p.cbLength),
      placketWidthRatio: p.placketWidth / Math.max(60, p.chest),
      placketLengthRatio: p.placketLength / Math.max(40, p.cbLength),
    },
    metrics: {
      waistElevationCm: Math.round(yHSP * 10) / 10,
      hemElevationCm: Math.round(yHem * 10) / 10,
      detailLabel: p.diagonalColorblock
        ? `HAZE026-028 • Phối chéo 4 màu liền vai (${buttonCount} nút trụ)`
        : `HAZE026 Polo • Ngực ${p.chest} cm (${buttonCount} nút trụ)`,
    },
  };
}

/**
 * 5. REAL-TIME 3D MẪU E312 — WOMEN'S KNIT LOUNGEWEAR SET (Full Top + Lounge Pants Simultaneously!)
 * - Soft V-neck long-sleeve knit top with cream contrast neck binding & delicate front bow tie
 * - Matching relaxed straight elastic-waist knit lounge pants draped smoothly down both legs
 */
export function buildKnitLoungeSet3D(
  rawParams: ParamValues,
  stiffness = 0.86,
  category: MannequinCategory = "women",
  sizeCode = "M"
): Garment3DBuildResult {
  const p = parseKnitLoungeSetParams(rawParams);
  const body = getMannequinBodySpec(category, sizeCode);
  const lm = getMannequinLandmarks(body, category);

  // 1. V-Neck Long-Sleeve Knit Top
  const yHSP = lm.yNeckBase + 0.4;
  const yShoulderTip = lm.yShoulder;
  const yArmpit = lm.yArmpit;
  const topLen = Math.min(72, Math.max(46, p.topLength * 0.94));
  const yTopHem = yHSP - topLen;

  const mBust = bodyBaseProfileAtY(lm.yBust, body, category);
  const mHip = bodyBaseProfileAtY(lm.yHip, body, category);
  const mSh = bodyBaseProfileAtY(lm.yShoulder - 1.5, body, category);
  const mNeck = bodyBaseProfileAtY(lm.yNeckMid, body, category);
  const skRef = getMannequinArmSkeleton(body, category, 1);

  const rxChest = Math.max(mBust.rx + 2.3, (p.chest / (2 * Math.PI)) * 1.06);
  const rzChest = Math.max(mBust.rz + 2.2, Math.min(mBust.rz + 2.9, (p.chest / (2 * Math.PI)) * 0.74));
  // Ensure the lounge top hem glides cleanly OVER the elastic-waist pants hip with zero poke-through!
  const rxBottom = Math.max(rxChest * 1.08, mHip.rx + 3.8);
  const rzBottom = Math.max(rzChest * 1.1, mHip.rz + 3.8);
  const halfShoulder = Math.min(rxChest + 0.8, Math.max(mSh.rx + 1.2, Math.abs(skRef.deltoidOuter.x) + 0.35));
  const shoulderDepth = Math.max(mSh.rz + 1.7, rzChest * 0.85);
  const rNeckX = Math.max(mNeck.rx + 1.1, Math.min(mNeck.rx + 2.2, p.shoulder * 0.21));
  const rNeckZ = Math.max(mNeck.rz + 0.9, rNeckX * 0.96);

  const torsoCfg: UpperTorsoConfig = {
    yBottom: yTopHem,
    yArmpit,
    yShoulderTip,
    yHSP,
    frontNeckDrop: Math.min(13.5, Math.max(7.0, p.vNeckDrop * 0.74)),
    backNeckDrop: 2.0,
    rxBottom,
    rzBottom,
    rxChest,
    rzChest,
    halfShoulder,
    shoulderDepth,
    rNeckX,
    rNeckZ,
    blousonPuff: 0.4,
    body,
    category,
  };

  const topTorsoGeo = buildLoftedTubeGeometry(
    96,
    48,
    (theta, v) => sampleFullShoulderTorso(torsoCfg, theta, v),
    false
  );

  const skL = getMannequinArmSkeleton(body, category, -1);
  const fullArmLen = skL.upperLen + skL.forearmLen;
  const sleeveLen = Math.min(fullArmLen * 0.98, Math.max(22, p.sleeveLength * 0.94));
  const rBicep = Math.max(skL.rBicep + 1.55, Math.min(6.8, (p.chest * 0.16) / Math.PI));
  const rCuff = Math.max(skL.rWrist + 1.1, Math.min(rBicep * 0.85, p.cuffOpening / (2 * Math.PI)));

  const leftSleeve = buildSculptedSetInSleeve({
    side: -1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: sleeveLen,
    rBicepCm: rBicep,
    rEndCm: rCuff,
    isShortSleeve: false,
    lengthSegs: 36,
  });
  const rightSleeve = buildSculptedSetInSleeve({
    side: 1,
    body,
    category,
    halfShoulder,
    yShoulderTip,
    yArmpit,
    sleeveLengthCm: sleeveLen,
    rBicepCm: rBicep,
    rEndCm: rCuff,
    isShortSleeve: false,
    lengthSegs: 36,
  });

  // 2. Matching Relaxed Straight Elastic-Waist Knit Lounge Pants (tucked smoothly inside top hem with zero clipping!)
  const pantParams: ParamValues = {
    waist: Math.max(60, p.waist * 0.92),
    hip: Math.max(82, p.hip * 0.92),
    thigh: p.thigh,
    knee: (p.thigh + p.hemOpening) * 0.5,
    hemOpening: p.hemOpening,
    inseam: Math.max(58, p.pantLength - p.crotchDepth),
    frontRise: Math.max(20, p.crotchDepth * 0.92),
    backRise: Math.max(28, p.crotchDepth * 0.92 + 9),
    waistbandHeight: p.waistbandHeight,
    waistbandType: "straight",
  };
  const pants3D = buildBaggyJean3D(pantParams, stiffness, category, sizeCode);

  // Merge Top Torso + Sleeves + Lounge Pants into unified soft-knit primary garment
  const primaryGeometry = mergeSimpleBufferGeometries([
    topTorsoGeo,
    leftSleeve.geometry,
    rightSleeve.geometry,
    pants3D.primaryGeometry,
  ]);

  // 3. Contrast Cream V-Neck Binding Trim & Front Bow Tie Ribbon (`extraParts`)
  const neckBindGeo = buildLoftedTubeGeometry(
    64,
    8,
    (theta, v) => {
      const basePt = sampleFullShoulderTorso(torsoCfg, theta, 1.0 - v * 0.024, 0.36);
      return basePt;
    },
    false
  );

  // Delicate Front V-Neck Bow Tie Ribbons (2 small symmetric ribbon loops + hanging tails at V-point!)
  const vPt = sampleFullShoulderTorso(torsoCfg, Math.PI / 2, 0.985, 0.52);
  const bowParts: THREE.BufferGeometry[] = [neckBindGeo];
  for (const s of [-1, 1]) {
    const loop = new THREE.TorusGeometry(1.5, 0.34, 8, 18);
    loop.scale(1.35, 0.65, 0.55);
    loop.rotateZ(s * 0.25);
    loop.translate(vPt.x + s * 1.9, vPt.y - 0.3, vPt.z + 0.45);
    bowParts.push(loop);

    const tail = new THREE.BoxGeometry(0.65, 6.2, 0.2);
    tail.rotateZ(s * -0.18);
    tail.translate(vPt.x + s * 0.9, vPt.y - 3.2, vPt.z + 0.5);
    bowParts.push(tail);
  }
  const knot = new THREE.SphereGeometry(0.62, 12, 10);
  knot.translate(vPt.x, vPt.y - 0.2, vPt.z + 0.6);
  bowParts.push(knot);

  const contrastTrimGeo = mergeSimpleBufferGeometries(bowParts);

  // Clean subtle top-hem stitch line (keeps hidden waistband lines under shirt clean!)
  const topHemPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 64; i++) {
    topHemPts.push(sampleFullShoulderTorso(torsoCfg, (i / 64) * Math.PI * 2, 0.015, 0.14));
  }
  const hemSegs: number[] = [];
  for (let i = 0; i < topHemPts.length - 1; i++) {
    hemSegs.push(
      topHemPts[i].x, topHemPts[i].y, topHemPts[i].z,
      topHemPts[i + 1].x, topHemPts[i + 1].y, topHemPts[i + 1].z
    );
  }
  const seamLinesGeometry = new THREE.BufferGeometry();
  seamLinesGeometry.setAttribute("position", new THREE.Float32BufferAttribute(hemSegs, 3));

  return {
    primaryGeometry,
    waistbandGeometry: new THREE.BufferGeometry(),
    extraParts: [
      {
        geometry: contrastTrimGeo,
        color: "#F7F3EA",
        roughness: 0.82,
        metalness: 0.01,
      },
    ],
    seamLinesGeometry,
    hardwareGeometry: null,
    primaryTextureKind: "woven",
    waistbandTextureKind: "woven",
    metrics: {
      waistElevationCm: Math.round(lm.yWaist * 10) / 10,
      hemElevationCm: pants3D.metrics.hemElevationCm,
      detailLabel: `MẪU E312 Đồ bộ thun nữ • Áo cổ tim nơ (Ngực ${p.chest} cm) + Quần suông (Dài ${p.pantLength} cm)`,
    },
  };
}
