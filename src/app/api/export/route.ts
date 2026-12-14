import { NextResponse } from "next/server";
import JSZip from "jszip";
import { requireApiPro } from "@/lib/auth/session";
import { logUsage } from "@/lib/db";
import { generatePatternDxf, type DxfUnit } from "@/lib/cad/dxf";
import { generatePatternPdfA0, generatePatternPdfA4Tiled } from "@/lib/cad/pdf";
import { generatePatternPlt } from "@/lib/cad/plt";
import { generateTechPackCsv } from "@/lib/cad/techpack";
import type {
  GradingOverrides,
  NestedGradingResult,
  ParamValues,
  SizeCode,
} from "@/lib/cad/types";
import { getTemplateById } from "@/templates/registry";

export type ExportFormat = "dxf" | "plt" | "pdf-a0" | "pdf-a4" | "zip";

interface ExportRequestBody {
  templateId?: string;
  params?: ParamValues;
  baseSize?: SizeCode;
  sizes?: SizeCode[];
  format?: ExportFormat;
  unit?: DxfUnit;
  includeSeamLines?: boolean;
  includeMarkings?: boolean;
  gradingOverrides?: GradingOverrides;
  /** Optional custom digitized NestedGradingResult (e.g. from Phóng rập từ ảnh 2D) */
  customGrading?: NestedGradingResult;
  customTemplateName?: string;
}

const VALID_SIZES: SizeCode[] = ["S", "M", "L", "XL"];

export async function POST(request: Request) {
  const auth = await requireApiPro();
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error, code: auth.code },
      { status: auth.status }
    );
  }

  try {
    const body = (await request.json()) as ExportRequestBody;

    const template = getTemplateById(body.templateId ?? "circle-skirt");
    const params: ParamValues = {
      ...template.getDefaultParams(),
      ...(body.params ?? {}),
    };

    const isCustom =
      Boolean(body.customGrading) &&
      Array.isArray(body.customGrading?.entries) &&
      body.customGrading.entries.length > 0;

    const baseSize: SizeCode =
      typeof body.baseSize === "string" && body.baseSize.trim().length > 0
        ? body.baseSize.trim()
        : "M";

    const grading: NestedGradingResult = isCustom
      ? (body.customGrading as NestedGradingResult)
      : template.generateGrading(
          params,
          VALID_SIZES.includes(baseSize) ? baseSize : "M",
          body.gradingOverrides
        );

    const availableSizes = grading.sizes;
    const requestedSizes = Array.isArray(body.sizes)
      ? body.sizes.filter((s): s is SizeCode => availableSizes.includes(s))
      : [grading.baseSize];
    const sizes: SizeCode[] =
      requestedSizes.length > 0 ? requestedSizes : [grading.baseSize];

    const format: ExportFormat = body.format ?? "dxf";
    const unit: DxfUnit = body.unit === "cm" ? "cm" : "mm";
    const includeSeamLines = body.includeSeamLines ?? true;
    const includeMarkings = body.includeMarkings ?? true;
    const exportBaseName = body.customTemplateName ?? template.name;
    const templateLabel = body.customTemplateName
      ? body.customTemplateName
      : `${template.name} (${template.englishName})`;

    if (format === "dxf") {
      const dxf = generatePatternDxf(grading, {
        sizes,
        unit,
        includeSeamLines,
        includeGrainlines: includeMarkings,
        includeNotches: includeMarkings,
        includeAnnotations: includeMarkings,
        templateName: exportBaseName,
      });

      await logUsage(auth.user.id, "EXPORT_DXF", {
        templateId: template.id,
        sizes,
        filename: dxf.filename,
      });

      return new NextResponse(dxf.content, {
        status: 200,
        headers: {
          "Content-Type": "application/dxf; charset=utf-8",
          "Content-Disposition": `attachment; filename="${dxf.filename}"`,
          "X-Export-Filename": dxf.filename,
          "X-Export-Format": "dxf",
          "X-Export-Entities": String(dxf.entityCount),
          "X-Export-Bytes": String(dxf.byteSize),
        },
      });
    }

    if (format === "plt") {
      const plt = generatePatternPlt(grading, {
        sizes,
        includeSeamLines,
        includeGrainlines: includeMarkings,
        includeNotches: includeMarkings,
        includeAnnotations: includeMarkings,
        templateName: exportBaseName,
      });

      await logUsage(auth.user.id, "EXPORT_PLT", {
        templateId: template.id,
        sizes,
        filename: plt.filename,
      });

      return new NextResponse(plt.content, {
        status: 200,
        headers: {
          "Content-Type": "application/vnd.hp-hpgl; charset=utf-8",
          "Content-Disposition": `attachment; filename="${plt.filename}"`,
          "X-Export-Filename": plt.filename,
          "X-Export-Format": "plt",
          "X-Export-Entities": String(plt.commandCount),
          "X-Export-Bytes": String(plt.byteSize),
        },
      });
    }

    if (format === "pdf-a0") {
      const pdf = await generatePatternPdfA0(grading, {
        sizes,
        includeSeamLines,
        includeGrainlines: includeMarkings,
        includeNotches: includeMarkings,
        includeAnnotations: includeMarkings,
        templateName: templateLabel,
      });

      await logUsage(auth.user.id, "EXPORT_PDF_A0", {
        templateId: template.id,
        sizes,
        filename: pdf.filename,
      });

      return new NextResponse(Buffer.from(pdf.bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${pdf.filename}"`,
          "X-Export-Filename": pdf.filename,
          "X-Export-Format": "pdf-a0",
          "X-Export-Pages": String(pdf.pageCount),
          "X-Export-Bytes": String(pdf.bytes.byteLength),
        },
      });
    }

    if (format === "pdf-a4") {
      const pdf = await generatePatternPdfA4Tiled(grading, {
        sizes,
        includeSeamLines,
        includeGrainlines: includeMarkings,
        includeNotches: includeMarkings,
        includeAnnotations: includeMarkings,
        templateName: templateLabel,
      });

      await logUsage(auth.user.id, "EXPORT_PDF_A4", {
        templateId: template.id,
        sizes,
        filename: pdf.filename,
      });

      return new NextResponse(Buffer.from(pdf.bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${pdf.filename}"`,
          "X-Export-Filename": pdf.filename,
          "X-Export-Format": "pdf-a4",
          "X-Export-Pages": String(pdf.pageCount),
          "X-Export-Bytes": String(pdf.bytes.byteLength),
        },
      });
    }

    // Complete Production Tech Pack ZIP Bundle (DXF + PLT/HPGL + PDF A0 + PDF A4 Tiled + CSV Spec)
    const dxf = generatePatternDxf(grading, {
      sizes,
      unit,
      includeSeamLines,
      includeGrainlines: includeMarkings,
      includeNotches: includeMarkings,
      includeAnnotations: includeMarkings,
      templateName: exportBaseName,
    });
    const plt = generatePatternPlt(grading, {
      sizes,
      includeSeamLines,
      includeGrainlines: includeMarkings,
      includeNotches: includeMarkings,
      includeAnnotations: includeMarkings,
      templateName: exportBaseName,
    });
    const pdfA0 = await generatePatternPdfA0(grading, {
      sizes,
      includeSeamLines,
      includeGrainlines: includeMarkings,
      includeNotches: includeMarkings,
      includeAnnotations: includeMarkings,
      templateName: templateLabel,
    });
    const pdfA4 = await generatePatternPdfA4Tiled(grading, {
      sizes,
      includeSeamLines,
      includeGrainlines: includeMarkings,
      includeNotches: includeMarkings,
      includeAnnotations: includeMarkings,
      templateName: templateLabel,
    });
    const specCsv = generateTechPackCsv(grading, templateLabel, sizes);

    const zip = new JSZip();
    zip.file(dxf.filename, dxf.content);
    zip.file(plt.filename, plt.content);
    zip.file(pdfA0.filename, pdfA0.bytes);
    zip.file(pdfA4.filename, pdfA4.bytes);
    zip.file(`tech-pack-grading-${sizes.join("-")}.csv`, specCsv);

    const zipBytes = await zip.generateAsync({
      type: "uint8array",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });

    const zipFilename = `tech-pack-${template.id}-${sizes.join("-")}.zip`;

    await logUsage(auth.user.id, "EXPORT_ZIP", {
      templateId: template.id,
      sizes,
      filename: zipFilename,
    });

    return new NextResponse(Buffer.from(zipBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${zipFilename}"`,
        "X-Export-Filename": zipFilename,
        "X-Export-Format": "zip",
        "X-Export-Entities": String(dxf.entityCount),
        "X-Export-Pages": String(pdfA4.pageCount),
        "X-Export-Bytes": String(zipBytes.byteLength),
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Lỗi xuất file sản xuất";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
