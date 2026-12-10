/**
 * Pattern vs Tech Pack Spec QC Audit Engine ("Kiểm tra khớp Rập vs Bảng Thông Số")
 *
 * Supports:
 * 1. Direct measurement extraction from the active Studio pattern (all 5 templates OR digitized 2D image pattern)
 * 2. Direct client-side AAMA / ASTM / Gerber .DXF upload & per-size bounding/POM measurement extraction
 * 3. Excel (.xlsx via JSZip) / CSV / Direct Paste Tech Pack spec table parsing
 * 4. Instant per-size Δ mismatch detection (`KHỚP` vs `CHÊNH ±X.X cm`) against tolerance (±0.5 cm)
 * 5. Conditional Customer Adjustment Rule ("Nếu rập khớp tài liệu -> cộng thêm dài tay +1.5, vai +1.0, dài áo +2.0, ngực +2.0")!
 */

import JSZip from "jszip";
import { roundCm } from "./math";
import type { NestedGradingResult, SizeCode } from "./types";

export interface SpecAuditRow {
  id: string;
  pomKey: string;
  pomName: string;
  toleranceCm: number;
  /** Optional customer adjustment added on top of Spec (e.g. +1.5 cm sleeve, +1.0 cm shoulder, +2.0 cm body/chest) */
  extraAddCm: number;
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
  /** Synthesized POM measurements by pomKey -> size -> cm */
  pomBySize: Record<string, Record<SizeCode, number>>;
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
  const status: AuditCellResult["status"] =
    absDiff <= toleranceCm ? "match" : diffCm > 0 ? "over" : "under";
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

/**
 * Extract full POM measurement rows directly from an active Studio `NestedGradingResult`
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
        { pomKey: "waist", pomName: "Vòng eo / Lưng (Waist)", defaultAddCm: 0, read: (e) => e.measurements.waistCm },
        { pomKey: "hip", pomName: "Vòng mông (Hip)", defaultAddCm: 0, read: (e) => e.measurements.hipCm ?? null },
        { pomKey: "thigh", pomName: "Vòng đùi (Thigh)", defaultAddCm: 0, read: (e) => e.measurements.thighCm ?? null },
        { pomKey: "knee", pomName: "Vòng gối (Knee)", defaultAddCm: 0, read: (e) => e.measurements.kneeCm ?? null },
        { pomKey: "hemOpening", pomName: "Rộng ống lai (Leg Opening)", defaultAddCm: 0, read: (e) => e.measurements.hemOpeningCm ?? null },
        { pomKey: "inseam", pomName: "Dài sườn trong (Inseam)", defaultAddCm: 0, read: (e) => e.measurements.inseamCm ?? null },
        { pomKey: "frontRise", pomName: "Hạ đáy trước (Front Rise)", defaultAddCm: 0, read: (e) => e.measurements.frontRiseCm ?? null },
        { pomKey: "backRise", pomName: "Hạ đáy sau (Back Rise)", defaultAddCm: 0, read: (e) => e.measurements.backRiseCm ?? null },
      ]
    : isTop
      ? [
          { pomKey: "chest", pomName: "Ngang ngực / Vòng ngực (Chest)", defaultAddCm: 2.0, read: (e) => e.measurements.chestCm ?? null },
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

  // If digitized pattern (custom pieces), also add per-piece W & H rows so user can audit ANY uploaded image pattern!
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
      // Initialize Spec equal to Pattern so user can immediately edit or upload Tech Pack Excel/CSV!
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

/**
 * Parse an uploaded AAMA / ASTM / Gerber / AutoCAD .DXF file completely client-side!
 * Extracts every BLOCK (or root ENTITIES) piece contour, detects its unit (mm / cm / in) and size code,
 * and measures Width, Height, and Perimeter per piece per size!
 */
export function parseDxfPatternFile(
  dxfText: string,
  filename: string
): ParsedDxfResult {
  const lines = dxfText.replace(/\r\n/g, "\n").split("\n");
  const pairs: Array<{ code: number; val: string }> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push({ code, val: lines[i + 1].trim() });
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

  interface RawBlock {
    name: string;
    pieceNameText?: string;
    sizeText?: string;
    pts: Array<{ x: number; y: number }>;
  }

  const blocks: RawBlock[] = [];
  let inSection = "";
  let currentBlock: RawBlock | null = null;
  let currentEntity = "";
  let inPolyline = false;
  let curX: number | null = null;
  let curY: number | null = null;
  let curX2: number | null = null;
  let curY2: number | null = null;
  let curLayer = "1";
  const rootPts: Array<{ x: number; y: number }> = [];

  const flushLineOrVertex = (target: Array<{ x: number; y: number }>) => {
    if (curX !== null && curY !== null) {
      target.push({ x: curX, y: curY });
    }
    if (curX2 !== null && curY2 !== null) {
      target.push({ x: curX2, y: curY2 });
    }
    curX = null;
    curY = null;
    curX2 = null;
    curY2 = null;
  };

  for (let i = 0; i < pairs.length; i++) {
    const { code, val } = pairs[i];

    if (code === 0) {
      // Flush pending entity before switching
      const activePts = currentBlock ? currentBlock.pts : rootPts;
      if (
        (currentEntity === "LINE" || currentEntity === "VERTEX") &&
        (curLayer === "1" || curLayer === "0" || curLayer === "14" || curLayer === "CUT")
      ) {
        flushLineOrVertex(activePts);
      } else {
        curX = null;
        curY = null;
        curX2 = null;
        curY2 = null;
      }

      if (val === "SECTION") {
        const next = pairs[i + 1];
        if (next && next.code === 2) inSection = next.val;
        continue;
      }
      if (val === "ENDSEC") {
        inSection = "";
        currentBlock = null;
        continue;
      }
      if (val === "BLOCK" && inSection === "BLOCKS") {
        currentBlock = { name: "", pts: [] };
        currentEntity = "BLOCK";
        continue;
      }
      if (val === "ENDBLK" && currentBlock) {
        if (
          currentBlock.pts.length >= 3 &&
          !currentBlock.name.startsWith("*")
        ) {
          blocks.push(currentBlock);
        }
        currentBlock = null;
        currentEntity = "";
        continue;
      }
      if (val === "POLYLINE") {
        inPolyline = true;
        currentEntity = "POLYLINE";
        curLayer = "1";
        continue;
      }
      if (val === "SEQEND") {
        inPolyline = false;
        currentEntity = "";
        continue;
      }
      currentEntity = val;
      if (val !== "VERTEX") curLayer = "1";
      continue;
    }

    if (currentEntity === "BLOCK" && currentBlock && code === 2) {
      currentBlock.name = val;
    }
    if (code === 8) {
      curLayer = val.toUpperCase();
    }
    if (currentEntity === "TEXT" && code === 1 && currentBlock) {
      if (/^Piece Name:/i.test(val)) {
        currentBlock.pieceNameText = val.replace(/^Piece Name:\s*/i, "").trim();
      } else if (/^Size:/i.test(val)) {
        currentBlock.sizeText = val.replace(/^Size:\s*/i, "").trim();
      }
    }
    if (currentEntity === "LWPOLYLINE") {
      if (code === 10) {
        curX = parseFloat(val);
      } else if (code === 20 && curX !== null) {
        const y = parseFloat(val);
        if (!Number.isNaN(curX) && !Number.isNaN(y)) {
          (currentBlock ? currentBlock.pts : rootPts).push({ x: curX, y });
        }
        curX = null;
      }
    } else if (currentEntity === "VERTEX" && inPolyline) {
      if (code === 10) curX = parseFloat(val);
      else if (code === 20) curY = parseFloat(val);
    } else if (currentEntity === "LINE") {
      if (code === 10) curX = parseFloat(val);
      else if (code === 20) curY = parseFloat(val);
      else if (code === 11) curX2 = parseFloat(val);
      else if (code === 21) curY2 = parseFloat(val);
    }
  }

  if (blocks.length === 0 && rootPts.length >= 3) {
    blocks.push({ name: filename.replace(/\.dxf$/i, ""), pts: rootPts });
  }

  // Estimate unit if header didn't specify: typical garment piece height is 30..120 cm (300..1200 mm, 12..48 in)
  let maxSpan = 0;
  for (const b of blocks) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of b.pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    maxSpan = Math.max(maxSpan, maxX - minX, maxY - minY);
  }
  const detectedUnit: "mm" | "cm" | "in" =
    headerUnit ?? (maxSpan > 220 ? "mm" : maxSpan < 45 ? "in" : "cm");
  const toCm = detectedUnit === "mm" ? 0.1 : detectedUnit === "in" ? 2.54 : 1;

  const pieces: ParsedDxfPieceSummary[] = [];
  const sizeSet = new Set<SizeCode>();

  for (const b of blocks) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let perim = 0;
    for (let k = 0; k < b.pts.length; k++) {
      const p = b.pts[k];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (k > 0) {
        perim += Math.hypot(p.x - b.pts[k - 1].x, p.y - b.pts[k - 1].y);
      }
    }
    const widthCm = roundCm((maxX - minX) * toCm, 2);
    const heightCm = roundCm((maxY - minY) * toCm, 2);
    if (widthCm < 1 && heightCm < 1) continue;

    // Infer size from AAMA `Size:` text OR suffix like `_M`, `-XL`, `_28`
    let size: SizeCode = b.sizeText || "";
    if (!size) {
      const m = b.name.match(/(?:_|-|\s)(2XS|XS|S|M|L|XL|2XL|3XL|4XL|5XL|6XL|\d{1,2}(?:\/\d{2})?)$/i);
      size = m ? m[1].toUpperCase() : "M";
    }
    sizeSet.add(size);

    const pieceName = (
      b.pieceNameText ||
      b.name.replace(/(?:_|-|\s)(2XS|XS|S|M|L|XL|2XL|3XL|4XL|5XL|6XL|\d{1,2}(?:\/\d{2})?)$/i, "")
    ).trim() || b.name;

    pieces.push({
      blockName: b.name,
      pieceName,
      size,
      widthCm,
      heightCm,
      perimeterCm: roundCm(perim * toCm, 2),
    });
  }

  const sizes = Array.from(sizeSet);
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
    detectedUnit,
    sizes: sizes.length > 0 ? sizes : ["M"],
    pieces,
    pomBySize,
  };
}

/**
 * Parse pasted Excel/Google-Sheets TSV or uploaded CSV spec table:
 * Expected header row: `Vị trí đo | S | M | L | XL` (or numeric sizes `26 | 28 | 30...`)
 */
export function parseSpecTableText(raw: string): {
  sizes: SizeCode[];
  rows: Array<{ pomName: string; values: Record<SizeCode, number | null> }>;
} {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return { sizes: [], rows: [] };

  const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
  const headerCells = lines[0].split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
  // First column is POM name; remaining non-empty columns are Size headers
  const sizeCols: Array<{ idx: number; code: SizeCode }> = [];
  for (let c = 1; c < headerCells.length; c++) {
    const label = headerCells[c];
    if (!label) continue;
    if (/^(tol|dung sai|unit|đơn vị|ghi chú|note|cộng|add)/i.test(label)) continue;
    sizeCols.push({ idx: c, code: label.replace(/^Size\s*/i, "").trim() });
  }
  if (sizeCols.length === 0) return { sizes: [], rows: [] };

  const rows: Array<{ pomName: string; values: Record<SizeCode, number | null> }> = [];
  for (let r = 1; r < lines.length; r++) {
    const cells = lines[r].split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
    const pomName = cells[0];
    if (!pomName) continue;
    const values: Record<SizeCode, number | null> = {};
    let hasNum = false;
    for (const sc of sizeCols) {
      const rawNum = (cells[sc.idx] ?? "").replace(",", ".");
      const num = parseFloat(rawNum);
      if (!Number.isNaN(num)) {
        values[sc.code] = roundCm(num, 2);
        hasNum = true;
      } else {
        values[sc.code] = null;
      }
    }
    if (hasNum) {
      rows.push({ pomName, values });
    }
  }

  return {
    sizes: sizeCols.map((s) => s.code),
    rows,
  };
}

/**
 * Parse an uploaded `.xlsx` Excel Tech Pack file completely client-side using JSZip + DOMParser!
 */
export async function parseSpecXlsxBuffer(buffer: ArrayBuffer): Promise<{
  sizes: SizeCode[];
  rows: Array<{ pomName: string; values: Record<SizeCode, number | null> }>;
}> {
  const zip = await JSZip.loadAsync(buffer);
  const sstFile = zip.file("xl/sharedStrings.xml");
  const sst: string[] = [];
  const parser = new DOMParser();

  if (sstFile) {
    const sstXml = await sstFile.async("string");
    const doc = parser.parseFromString(sstXml, "application/xml");
    const sis = Array.from(doc.getElementsByTagName("si"));
    for (const si of sis) {
      const ts = Array.from(si.getElementsByTagName("t"));
      sst.push(ts.map((t) => t.textContent ?? "").join(""));
    }
  }

  // Read first worksheet
  const sheetFile = zip.file("xl/worksheets/sheet1.xml");
  if (!sheetFile) return { sizes: [], rows: [] };
  const sheetXml = await sheetFile.async("string");
  const sdoc = parser.parseFromString(sheetXml, "application/xml");
  const rowEls = Array.from(sdoc.getElementsByTagName("row"));

  const colLetterToIdx = (ref: string): number => {
    const letters = ref.replace(/[0-9]/g, "");
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
      idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return Math.max(0, idx - 1);
  };

  const grid: string[][] = [];
  for (const rEl of rowEls) {
    const cells = Array.from(rEl.getElementsByTagName("c"));
    const rowArr: string[] = [];
    for (const cEl of cells) {
      const ref = cEl.getAttribute("r") ?? "A1";
      const col = colLetterToIdx(ref);
      const t = cEl.getAttribute("t") ?? "";
      const vEl = cEl.getElementsByTagName("v")[0];
      const isEl = cEl.getElementsByTagName("is")[0];
      let val = "";
      if (t === "s" && vEl?.textContent) {
        val = sst[parseInt(vEl.textContent, 10)] ?? "";
      } else if (t === "inlineStr" && isEl) {
        val = isEl.textContent ?? "";
      } else if (vEl?.textContent) {
        val = vEl.textContent;
      }
      rowArr[col] = val.trim();
    }
    if (rowArr.some((x) => x && x.length > 0)) {
      grid.push(rowArr);
    }
  }

  // Locate header row containing size codes (e.g. S, M, L, XL or 26, 28, 30)
  const headerIdx = grid.findIndex((row) =>
    row.some((c) => /^(2XS|XS|S|M|L|XL|2XL|3XL|26|28|30|32|0\/23|Size\s+M)$/i.test(c ?? ""))
  );
  if (headerIdx === -1) {
    const tsv = grid.map((r) => r.join("\t")).join("\n");
    return parseSpecTableText(tsv);
  }
  const tsv = grid
    .slice(headerIdx)
    .map((r) => r.map((c) => c ?? "").join("\t"))
    .join("\n");
  return parseSpecTableText(tsv);
}

/**
 * Normalize Vietnamese text for fuzzy matching between Excel Spec POM names & Studio Pattern POM keys
 */
export function matchPomNameToKey(pomName: string, candidates: SpecAuditRow[]): SpecAuditRow | null {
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
    { keys: ["bodyLength"], patterns: [/dai ao|body len|cb len|front len/] },
    { keys: ["sleeveLength"], patterns: [/dai tay|sleeve len/] },
    { keys: ["armholeHalf"], patterns: [/nach|armhole/] },
    { keys: ["sleeveOpeningHalf"], patterns: [/cua tay|cuff|sleeve open/] },
    { keys: ["neckWidth"], patterns: [/rong co|neck width/] },
    { keys: ["waist"], patterns: [/vong eo|lung|waist/] },
    { keys: ["hip"], patterns: [/mong|hip|seat/] },
    { keys: ["thigh"], patterns: [/dui|thigh/] },
    { keys: ["knee"], patterns: [/goi|knee/] },
    { keys: ["hemOpening"], patterns: [/ong lai|rong ong|leg open|hem open/] },
    { keys: ["inseam"], patterns: [/dai trong|suon trong|inseam/] },
    { keys: ["frontRise"], patterns: [/day truoc|front rise/] },
    { keys: ["backRise"], patterns: [/day sau|back rise/] },
    { keys: ["outseam"], patterns: [/dai quan|outseam|pant len/] },
    { keys: ["skirtLength"], patterns: [/dai vay|dai tung|skirt len/] },
  ];

  for (const rule of rules) {
    if (rule.patterns.some((re) => re.test(q))) {
      const hit = candidates.find((c) => rule.keys.includes(c.pomKey));
      if (hit) return hit;
    }
  }
  return candidates.find((c) => norm(c.pomName).includes(q) || q.includes(norm(c.pomName))) ?? null;
}

/**
 * Generate UTF-8 BOM CSV QC Audit Report ready for Excel & Zalo/Email delivery!
 */
export function generateAuditReportCsv(
  rows: SpecAuditRow[],
  sizes: SizeCode[],
  styleLabel: string,
  applyExtraAdd: boolean
): string {
  const header = [
    "Vị trí đo (POM)",
    "Dung sai (±cm)",
    ...(applyExtraAdd ? ["Cộng thêm (cm)"] : []),
    ...sizes.flatMap((s) => [
      `Tài liệu ${s} (cm)`,
      `Rập ${s} (cm)`,
      `Chênh Δ ${s} (cm)`,
      ...(applyExtraAdd ? [`Mục tiêu mới ${s}`, `Cần chỉnh ${s}`] : []),
    ]),
  ];

  const lines: string[] = [
    `# BÁO CÁO KIỂM TRA KHỚP RẬP VS TÀI LIỆU KỸ THUẬT — ${styleLabel}`,
    header.map((h) => `"${h}"`).join(","),
  ];

  for (const row of rows) {
    const cells: string[] = [
      `"${row.pomName.replace(/"/g, '""')}"`,
      String(row.toleranceCm),
      ...(applyExtraAdd ? [String(row.extraAddCm)] : []),
    ];
    for (const sz of sizes) {
      const res = computeAuditCell(
        row.specBySize[sz] ?? null,
        row.patternBySize[sz] ?? null,
        row.toleranceCm,
        applyExtraAdd ? row.extraAddCm : 0
      );
      cells.push(
        res.specCm !== null ? res.specCm.toFixed(2) : "",
        res.patternCm !== null ? res.patternCm.toFixed(2) : "",
        res.diffCm !== null ? (res.diffCm > 0 ? `+${res.diffCm.toFixed(2)}` : res.diffCm.toFixed(2)) : "",
        ...(applyExtraAdd
          ? [
              res.targetWithAddCm !== null ? res.targetWithAddCm.toFixed(2) : "",
              res.deltaToNewTargetCm !== null
                ? res.deltaToNewTargetCm > 0
                  ? `+${res.deltaToNewTargetCm.toFixed(2)}`
                  : res.deltaToNewTargetCm.toFixed(2)
                : "",
            ]
          : [])
      );
    }
    lines.push(cells.join(","));
  }

  return "\uFEFF" + lines.join("\r\n");
}
