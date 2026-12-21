"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderPlus,
  ImagePlus,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  buildMasterPreviewPolys,
  buildMasterTemplateDraftFromUpload,
  type MasterAccessTier,
  type MasterSpecAxis,
  type MasterSpecField,
  type MasterSpecScope,
  type MasterTemplateRecord,
  type MasterTemplateSummary,
  type StoredMasterPiece,
} from "@/lib/cad/masterTemplateEngine";
import {
  parseSpecWorkbookBuffer,
  type ImportedSpecRow,
  type ParsedSpecWorkbook,
} from "@/lib/cad/specAudit";
import { MasterPatternPreviewSvg } from "@/components/templates/MasterPatternPreviewSvg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const CATEGORIES = [
  "Áo & Khoác",
  "Quần",
  "Váy & Đầm",
  "Đồ bộ",
  "Áo Polo / Thun",
  "Áo sơ mi",
  "Trẻ em",
  "Khác",
];

interface DraftState {
  dxfFilename: string;
  code: string;
  name: string;
  englishName: string;
  category: string;
  description: string;
  baseSize: string;
  sizes: string[];
  specFields: MasterSpecField[];
  dxfPiecesBySize: Record<string, StoredMasterPiece[]>;
  specTableRows: ImportedSpecRow[] | null;
  previewImageUrl: string | null;
  accessTier: MasterAccessTier;
  isPublished: boolean;
}

/**
 * Compress an uploaded product photo cleanly client-side (max 840px, JPEG 0.82 -> ~60-110 KB)
 * so it displays sharply on `/templates` cards while keeping PostgreSQL storage lean.
 */
async function compressProductImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không thể đọc file ảnh."));
      el.src = objectUrl;
    });
    const maxDim = 840;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.82);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface MasterTemplatesManagerProps {
  onToast: (type: "ok" | "err", text: string) => void;
}

export function MasterTemplatesManager({ onToast }: MasterTemplatesManagerProps) {
  const [list, setList] = useState<MasterTemplateSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);

  const [rawDxfText, setRawDxfText] = useState<string>("");
  const [rawDxfName, setRawDxfName] = useState<string>("");
  const [workbook, setWorkbook] = useState<ParsedSpecWorkbook | null>(null);
  const [sheetIdx, setSheetIdx] = useState<number>(0);
  const [draft, setDraft] = useState<DraftState | null>(null);

  const dxfRef = useRef<HTMLInputElement>(null);
  const specRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const editorTopRef = useRef<HTMLDivElement>(null);

  const refreshList = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/master-templates", { cache: "no-store" });
      if (!res.ok) throw new Error("Không thể tải danh sách kho rập gốc.");
      const data = (await res.json()) as { templates: MasterTemplateSummary[] };
      setList(data.templates ?? []);
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lỗi tải kho rập gốc.");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/master-templates", { cache: "no-store" });
        if (!res.ok) throw new Error("Không thể tải danh sách kho rập gốc.");
        const data = (await res.json()) as { templates: MasterTemplateSummary[] };
        if (!cancelled) setList(data.templates ?? []);
      } catch (err) {
        if (!cancelled) {
          onToast("err", err instanceof Error ? err.message : "Lỗi tải kho rập gốc.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onToast]);

  const handleDxfFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const activeSheet = workbook?.sheets[sheetIdx] ?? null;
      const built = buildMasterTemplateDraftFromUpload(text, file.name, activeSheet);
      const baseCount = built.dxfPiecesBySize[built.baseSize]?.length ?? 0;
      if (baseCount === 0) {
        onToast("err", `Không đọc được mảnh rập nào trong file "${file.name}".`);
        return;
      }
      setRawDxfText(text);
      setRawDxfName(file.name);
      if (editingId && draft) {
        // Keep existing metadata & product photo while replacing DXF geometry
        setDraft({
          ...draft,
          dxfFilename: file.name,
          baseSize: built.baseSize,
          sizes: built.sizes,
          dxfPiecesBySize: built.dxfPiecesBySize,
        });
        onToast(
          "ok",
          `Đã thay hình học DXF "${file.name}" (${baseCount} mảnh × ${built.sizes.length} size) cho mẫu đang sửa.`
        );
      } else {
        setDraft({
          dxfFilename: file.name,
          ...built,
        });
        onToast(
          "ok",
          `Đã đọc "${file.name}": ${baseCount} mảnh × ${built.sizes.length} size (${built.sizes.join(", ")}).`
        );
      }
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Không thể đọc file DXF.");
    }
  };

  const handleSpecFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = parseSpecWorkbookBuffer(buf, file.name);
      setWorkbook(wb);
      setSheetIdx(wb.defaultSheetIndex);
      const activeSheet = wb.sheets[wb.defaultSheetIndex];

      if (rawDxfText && rawDxfName) {
        const rebuilt = buildMasterTemplateDraftFromUpload(
          rawDxfText,
          rawDxfName,
          activeSheet
        );
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                specFields: rebuilt.specFields,
                specTableRows: rebuilt.specTableRows,
              }
            : { dxfFilename: rawDxfName, ...rebuilt }
        );
      } else if (draft && activeSheet) {
        // Re-map spec fields onto currently edited master template
        const mapped: MasterSpecField[] = activeSheet.rows
          .slice(0, 10)
          .map((row, idx) => {
            const baseVal =
              row.valuesCm[draft.baseSize] ??
              Object.values(row.valuesCm).find((v): v is number => typeof v === "number" && v > 2) ??
              50;
            return {
              key: `spec_${idx + 1}_${Date.now()}`,
              label: row.pomName,
              shortLabel: row.pomName.slice(0, 14),
              axis: /len|dai|outseam|inseam|armhole/i.test(row.pomName) ? "y" : "x",
              scope: /sleeve|tay/i.test(row.pomName)
                ? "sleeve"
                : /collar|neck|rib|cuff/i.test(row.pomName)
                  ? "trim"
                  : "body",
              defaultValue: Math.round(baseVal * 10) / 10,
              min: Math.max(4, Math.round(baseVal * 6.5) / 10),
              max: Math.round(baseVal * 14.5) / 10,
              step: 0.5,
              unit: "cm" as const,
              specBySize: row.valuesCm,
            };
          });
        setDraft({
          ...draft,
          specFields: mapped.length > 0 ? mapped : draft.specFields,
          specTableRows: activeSheet.rows,
        });
      }
      onToast(
        "ok",
        `Đã nạp bảng thông số "${file.name}" (${activeSheet?.rows.length ?? 0} vị trí đo • ${activeSheet?.sizes.length ?? 0} size).`
      );
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Không thể đọc file Excel.");
    }
  };

  const handlePhotoFile = async (file: File | undefined) => {
    if (!file) return;
    if (!draft) {
      onToast("err", "Hãy chọn file .DXF trước hoặc bấm Chỉnh sửa 1 mẫu rồi đính ảnh mẫu thật.");
      return;
    }
    try {
      const dataUrl = await compressProductImageFile(file);
      setDraft({ ...draft, previewImageUrl: dataUrl });
      onToast("ok", `Đã đính ảnh sản phẩm "${file.name}" (đã tối ưu dung lượng tự động).`);
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Không thể tải ảnh mẫu.");
    }
  };

  const handleSwitchSheet = (idx: number) => {
    setSheetIdx(idx);
    if (!workbook || !rawDxfText || !rawDxfName) return;
    const activeSheet = workbook.sheets[idx];
    const rebuilt = buildMasterTemplateDraftFromUpload(rawDxfText, rawDxfName, activeSheet);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            specFields: rebuilt.specFields,
            specTableRows: rebuilt.specTableRows,
          }
        : null
    );
  };

  const handleStartEdit = async (item: MasterTemplateSummary) => {
    setLoadingEditId(item.id);
    try {
      const res = await fetch(`/api/admin/master-templates/${item.id}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Không thể tải chi tiết mẫu để chỉnh sửa.");
      const data = (await res.json()) as { template: MasterTemplateRecord };
      const t = data.template;
      setEditingId(t.id);
      setRawDxfText("");
      setRawDxfName("");
      setWorkbook(null);
      setDraft({
        dxfFilename: `${t.code}.dxf (đã lưu)`,
        code: t.code,
        name: t.name,
        englishName: t.englishName,
        category: t.category,
        description: t.description,
        baseSize: t.baseSize,
        sizes: t.sizes,
        specFields: t.specFields,
        dxfPiecesBySize: t.dxfPiecesBySize,
        specTableRows: t.specTableRows,
        previewImageUrl: t.previewImageUrl ?? null,
        accessTier: t.accessTier ?? "PRO",
        isPublished: t.isPublished,
      });
      editorTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lỗi tải dữ liệu mẫu.");
    } finally {
      setLoadingEditId(null);
    }
  };

  const updateSpecField = (idx: number, patch: Partial<MasterSpecField>) => {
    setDraft((prev) => {
      if (!prev) return null;
      const next = prev.specFields.map((sf, i) => (i === idx ? { ...sf, ...patch } : sf));
      return { ...prev, specFields: next };
    });
  };

  const addSpecField = () => {
    setDraft((prev) => {
      if (!prev) return null;
      const n = prev.specFields.length + 1;
      const nextField: MasterSpecField = {
        key: `custom_spec_${Date.now()}`,
        label: `Thông số tùy chỉnh ${n}`,
        shortLabel: `TS ${n}`,
        axis: "x",
        scope: "body",
        defaultValue: 50,
        min: 30,
        max: 80,
        step: 0.5,
        unit: "cm",
      };
      return { ...prev, specFields: [...prev.specFields, nextField] };
    });
  };

  const removeSpecField = (idx: number) => {
    setDraft((prev) => {
      if (!prev) return null;
      return { ...prev, specFields: prev.specFields.filter((_, i) => i !== idx) };
    });
  };

  const resetEditor = () => {
    setEditingId(null);
    setDraft(null);
    setRawDxfText("");
    setRawDxfName("");
    setWorkbook(null);
  };

  const handleSaveMaster = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const url = editingId
        ? `/api/admin/master-templates/${editingId}`
        : "/api/admin/master-templates";
      const method = editingId ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: draft.code,
          name: draft.name,
          englishName: draft.englishName,
          category: draft.category,
          description: draft.description,
          baseSize: draft.baseSize,
          sizes: draft.sizes,
          specFields: draft.specFields,
          dxfPiecesBySize: draft.dxfPiecesBySize,
          specTableRows: draft.specTableRows,
          previewImageUrl: draft.previewImageUrl,
          accessTier: draft.accessTier,
          isPublished: draft.isPublished,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "Lưu rập gốc thất bại.");
      onToast(
        "ok",
        editingId
          ? `Đã cập nhật mẫu "${draft.name}" (${draft.code}) thành công!`
          : `Đã nạp thành công mẫu "${draft.name}" (${draft.code}) lên Kho Rập Gốc!`
      );
      resetEditor();
      await refreshList();
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lưu rập gốc thất bại.");
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (item: MasterTemplateSummary) => {
    try {
      const res = await fetch(`/api/admin/master-templates/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublished: !item.isPublished }),
      });
      if (!res.ok) throw new Error("Cập nhật trạng thái thất bại.");
      onToast(
        "ok",
        !item.isPublished
          ? `Đã công khai mẫu "${item.name}" lên Thư viện & Studio.`
          : `Đã chuyển mẫu "${item.name}" về chế độ Nháp.`
      );
      await refreshList();
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lỗi cập nhật.");
    }
  };

  const handleToggleTier = async (item: MasterTemplateSummary) => {
    const nextTier: MasterAccessTier = item.accessTier === "PRO" ? "FREE" : "PRO";
    try {
      const res = await fetch(`/api/admin/master-templates/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessTier: nextTier }),
      });
      if (!res.ok) throw new Error("Cập nhật quyền gói thất bại.");
      onToast(
        "ok",
        `Đã chuyển mẫu "${item.name}" sang chế độ ${nextTier === "FREE" ? "Miễn phí (Free)" : "Chỉ Gói Pro"}.`
      );
      await refreshList();
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lỗi cập nhật.");
    }
  };

  const handleDelete = async (item: MasterTemplateSummary) => {
    if (!window.confirm(`Xóa vĩnh viễn rập gốc "${item.name}" (${item.code})?`)) return;
    try {
      const res = await fetch(`/api/admin/master-templates/${item.id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Xóa rập gốc thất bại.");
      if (editingId === item.id) resetEditor();
      onToast("ok", `Đã xóa mẫu "${item.name}".`);
      await refreshList();
    } catch (err) {
      onToast("err", err instanceof Error ? err.message : "Lỗi xóa mẫu.");
    }
  };

  const draftPreviewPolys = draft
    ? buildMasterPreviewPolys(draft.dxfPiecesBySize, draft.baseSize)
    : [];

  return (
    <div ref={editorTopRef} className="space-y-6">
      <input
        ref={dxfRef}
        type="file"
        accept=".dxf,.DXF"
        className="hidden"
        onChange={(e) => {
          void handleDxfFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={specRef}
        type="file"
        accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv"
        className="hidden"
        onChange={(e) => {
          void handleSpecFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input
        ref={photoRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          void handlePhotoFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {/* Upload & Direct Edit Portal Card */}
      <div
        className={cn(
          "rounded-2xl border bg-white p-5 shadow-xs space-y-4",
          editingId ? "border-amber-300 ring-2 ring-amber-100" : "border-indigo-200/80"
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-[#4F46E5]">
                <FolderPlus className="size-3.5" />
                {editingId
                  ? "ĐANG CHỈNH SỬA MẪU RẬP GỐC"
                  : "CỔNG NẠP RẬP GỐC & BẢNG THÔNG SỐ CHUẨN"}
              </div>
              {editingId && (
                <button
                  type="button"
                  onClick={resetEditor}
                  className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                >
                  (Thoát sửa &amp; tạo mẫu mới)
                </button>
              )}
            </div>
            <h2 className="text-base font-bold text-[#0F172A]">
              {editingId
                ? `Chỉnh sửa trực tiếp: ${draft?.name ?? ""} (${draft?.code ?? ""})`
                : "Nạp mẫu rập gốc (.DXF) + Ảnh sản phẩm thật + Bảng thông số"}
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl">
              Nạp file <strong>.DXF</strong> (1 size hoặc full nhảy size), đính kèm <strong>ảnh chụp sản phẩm mặc thật</strong> để hiển thị đẹp mắt trên thư viện, gắn nhãn <strong>Free / Pro</strong> và cấu hình thông số cho khách chỉnh trực tiếp.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => dxfRef.current?.click()}
              className="h-9 gap-1.5 text-xs font-semibold"
            >
              <Upload className="size-3.5" />
              {editingId ? "Thay file .DXF" : "1. Chọn file .DXF"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => specRef.current?.click()}
              className="h-9 gap-1.5 text-xs font-semibold border-emerald-300 bg-emerald-50/80 text-emerald-800 hover:bg-emerald-100/80"
            >
              <FileSpreadsheet className="size-3.5" />
              2. Bảng thông số (.XLSX)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => photoRef.current?.click()}
              disabled={!draft}
              className="h-9 gap-1.5 text-xs font-semibold border-indigo-200 bg-indigo-50/60 text-[#4F46E5] hover:bg-indigo-100/70"
              title="Đính ảnh chụp sản phẩm mặc thật hiển thị trên Thư viện mẫu"
            >
              <ImagePlus className="size-3.5" />
              3. Ảnh mẫu thật
            </Button>
          </div>
        </div>

        {workbook && workbook.sheets.length > 1 && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-xs">
            <span className="font-semibold text-emerald-900">
              File Excel &ldquo;{workbook.filename}&rdquo; có nhiều Sheet — Chọn Sheet thông số:
            </span>
            <select
              value={sheetIdx}
              onChange={(e) => handleSwitchSheet(Number(e.target.value))}
              className="h-7 rounded-md border border-emerald-300 bg-white px-2 text-xs font-semibold text-emerald-900"
            >
              {workbook.sheets.map((sh, i) => (
                <option key={sh.sheetName} value={i}>
                  {sh.sheetName} ({sh.rows.length} dòng • {sh.sizes.length} size)
                </option>
              ))}
            </select>
          </div>
        )}

        {draft ? (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Live DXF + Real Photo Preview */}
              <div className="lg:col-span-5 flex flex-col rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] overflow-hidden">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-white px-3 py-2 text-xs">
                  <span className="font-bold text-[#0F172A] truncate">
                    {draft.dxfFilename}
                  </span>
                  <Badge variant="success" className="text-[10px]">
                    {draft.dxfPiecesBySize[draft.baseSize]?.length ?? 0} mảnh ×{" "}
                    {draft.sizes.length} size
                  </Badge>
                </div>

                {draft.previewImageUrl ? (
                  <div className="grid grid-cols-2 h-60 divide-x divide-[#E2E8F0] bg-white">
                    <div className="relative h-full w-full bg-slate-50 overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={draft.previewImageUrl}
                        alt={draft.name}
                        className="h-full w-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, previewImageUrl: null })}
                        className="absolute top-2 right-2 rounded-full bg-slate-900/75 p-1 text-white hover:bg-rose-600 cursor-pointer"
                        title="Xóa ảnh mẫu thật"
                      >
                        <X className="size-3" />
                      </button>
                      <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9.5px] font-semibold text-white">
                        Ảnh mẫu thật
                      </span>
                    </div>
                    <div className="relative h-full w-full p-2 cad-grid-bg">
                      <MasterPatternPreviewSvg polys={draftPreviewPolys} />
                      <span className="absolute bottom-1.5 right-1.5 rounded bg-white/90 border border-slate-200 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#4F46E5]">
                        Nét rập DXF
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="relative h-60 p-3 bg-white cad-grid-bg">
                    <MasterPatternPreviewSvg polys={draftPreviewPolys} />
                    <button
                      type="button"
                      onClick={() => photoRef.current?.click()}
                      className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#4F46E5] shadow-xs hover:bg-indigo-50 cursor-pointer"
                    >
                      <ImagePlus className="size-3.5" />
                      Thêm ảnh sản phẩm mặc thật
                    </button>
                  </div>
                )}

                <div className="border-t border-[#E2E8F0] bg-slate-50 px-3 py-2 text-[11px] text-slate-600 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold">Size gốc: {draft.baseSize}</span>
                  <span>•</span>
                  <span className="truncate">
                    Size: {draft.sizes.join(", ")}
                  </span>
                </div>
              </div>

              {/* Metadata Form */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 content-start">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Mã hàng (Style Code)</Label>
                  <Input
                    value={draft.code}
                    onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                    placeholder="VD: MS-105"
                    className="h-9 text-xs font-mono uppercase"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Danh mục</Label>
                  <select
                    value={draft.category}
                    onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                    className="h-9 w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 text-xs font-medium text-[#0F172A]"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Tên mẫu hiển thị cho khách</Label>
                  <Input
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="VD: Áo Hoodie Oversize Form Rộng 105"
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Tên tiếng Anh / Mã phụ</Label>
                  <Input
                    value={draft.englishName}
                    onChange={(e) => setDraft({ ...draft, englishName: e.target.value })}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs font-semibold">Mô tả ngắn</Label>
                  <textarea
                    rows={2}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                    className="w-full rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs focus:border-[#4F46E5] focus:outline-none"
                  />
                </div>

                {/* Access Tier: FREE vs PRO */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">Quyền truy cập gói</Label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, accessTier: "PRO" })}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold cursor-pointer",
                        draft.accessTier === "PRO"
                          ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      )}
                    >
                      <Crown className="size-3.5" />
                      Chỉ Gói Pro
                    </button>
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, accessTier: "FREE" })}
                      className={cn(
                        "flex items-center justify-center gap-1.5 rounded-lg border py-1.5 text-xs font-semibold cursor-pointer",
                        draft.accessTier === "FREE"
                          ? "border-emerald-500 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      )}
                    >
                      <CheckCircle2 className="size-3.5" />
                      Miễn phí (Free)
                    </button>
                  </div>
                </div>

                <div className="flex items-end pb-1.5">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.isPublished}
                      onChange={(e) => setDraft({ ...draft, isPublished: e.target.checked })}
                      className="size-4 accent-[#4F46E5]"
                    />
                    Công khai trên Thư viện &amp; Studio
                  </label>
                </div>
              </div>
            </div>

            {/* Editable Parametric Spec Sliders Table */}
            <div className="rounded-xl border border-[#E2E8F0] overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-slate-50 px-3.5 py-2">
                <span className="text-xs font-bold text-[#0F172A]">
                  Bảng Thông số cho khách chỉnh trực tiếp ({draft.specFields.length} thanh trượt)
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addSpecField}
                  className="h-7 gap-1 px-2 text-[11px]"
                >
                  <Plus className="size-3" />
                  Thêm thông số
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-white border-b border-slate-100 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Tên thông số hiển thị</th>
                      <th className="px-2 py-2 font-semibold">Vùng chi tiết</th>
                      <th className="px-2 py-2 font-semibold">Hướng co giãn</th>
                      <th className="px-2 py-2 font-semibold w-24">Gốc (cm)</th>
                      <th className="px-2 py-2 font-semibold w-20">Min</th>
                      <th className="px-2 py-2 font-semibold w-20">Max</th>
                      <th className="px-2 py-2 w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {draft.specFields.map((sf, idx) => (
                      <tr key={sf.key}>
                        <td className="px-3 py-1.5">
                          <Input
                            value={sf.label}
                            onChange={(e) =>
                              updateSpecField(idx, {
                                label: e.target.value,
                                shortLabel: e.target.value.slice(0, 14),
                              })
                            }
                            className="h-7 text-xs"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            value={sf.scope}
                            onChange={(e) =>
                              updateSpecField(idx, {
                                scope: e.target.value as MasterSpecScope,
                              })
                            }
                            className="h-7 rounded border border-[#E2E8F0] bg-white px-1.5 text-xs"
                          >
                            <option value="body">Thân chính</option>
                            <option value="sleeve">Tay áo</option>
                            <option value="trim">Cổ / Bo / Phụ</option>
                            <option value="all">Toàn bộ rập</option>
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            value={sf.axis}
                            onChange={(e) =>
                              updateSpecField(idx, {
                                axis: e.target.value as MasterSpecAxis,
                              })
                            }
                            className="h-7 rounded border border-[#E2E8F0] bg-white px-1.5 text-xs"
                          >
                            <option value="x">Ngang / Rộng (X)</option>
                            <option value="y">Dọc / Dài (Y)</option>
                            <option value="both">Đều 2 chiều</option>
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            step="0.5"
                            value={sf.defaultValue}
                            onChange={(e) => {
                              const v = parseFloat(e.target.value) || 10;
                              updateSpecField(idx, { defaultValue: v });
                            }}
                            className="h-7 text-xs font-mono"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            step="1"
                            value={sf.min}
                            onChange={(e) =>
                              updateSpecField(idx, { min: parseFloat(e.target.value) || 5 })
                            }
                            className="h-7 text-xs font-mono"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <Input
                            type="number"
                            step="1"
                            value={sf.max}
                            onChange={(e) =>
                              updateSpecField(idx, { max: parseFloat(e.target.value) || 150 })
                            }
                            className="h-7 text-xs font-mono"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-center">
                          <button
                            type="button"
                            onClick={() => removeSpecField(idx)}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            title="Xóa thông số này"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <Button variant="outline" size="sm" onClick={resetEditor}>
                {editingId ? "Hủy chỉnh sửa" : "Hủy bản nháp"}
              </Button>
              <Button
                size="sm"
                disabled={saving}
                onClick={handleSaveMaster}
                className="gap-1.5 font-semibold"
              >
                {saving ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}
                {editingId ? "Lưu cập nhật mẫu rập gốc" : "Lưu & Xuất bản lên Kho Rập Gốc"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-8 text-center">
            <Layers className="mx-auto size-7 text-indigo-400" />
            <p className="mt-2 text-xs font-semibold text-slate-700">
              Chọn file <span className="font-mono text-[#4F46E5]">.DXF</span> rập gốc (kèm tùy chọn bảng thông số <span className="font-mono text-emerald-700">.XLSX</span> và ảnh chụp sản phẩm) để nạp mẫu mới, hoặc bấm <strong>Chỉnh sửa</strong> trên mẫu đã có bên dưới.
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Hỗ trợ chuẩn Gerber AccuMark, Optitex, Lectra, Richpeace, AAMA/ASTM (1 size hoặc nhiều size 2XS–10XL).
            </p>
          </div>
        )}
      </div>

      {/* Existing Uploaded Master Patterns List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F172A]">
            Danh sách Rập Gốc đã nạp ({list.length} mẫu)
          </h3>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-slate-500">
            <Loader2 className="mr-2 size-4 animate-spin" />
            Đang tải kho rập gốc...
          </div>
        ) : list.length === 0 ? (
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center text-xs text-slate-500">
            Chưa có mẫu rập gốc nào được nạp qua cổng Admin. Hãy tải lên file .DXF đầu tiên ở khung phía trên!
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {list.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "flex flex-col overflow-hidden rounded-xl border bg-white shadow-2xs transition-all",
                  editingId === item.id
                    ? "border-amber-400 ring-2 ring-amber-100"
                    : "border-[#E2E8F0]"
                )}
              >
                <div className="relative h-44 border-b border-[#E2E8F0] bg-white cad-grid-bg overflow-hidden">
                  {item.previewImageUrl ? (
                    <div className="grid grid-cols-2 h-full divide-x divide-slate-200/80">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewImageUrl}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                      <div className="p-2.5 h-full w-full bg-white cad-grid-bg">
                        <MasterPatternPreviewSvg polys={item.previewPolys} />
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 h-full w-full">
                      <MasterPatternPreviewSvg polys={item.previewPolys} />
                    </div>
                  )}

                  <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1">
                    <Badge
                      variant={item.isPublished ? "success" : "secondary"}
                      className="text-[10px]"
                    >
                      {item.isPublished ? "Công khai" : "Nháp"}
                    </Badge>
                    <button
                      type="button"
                      onClick={() => handleToggleTier(item)}
                      className={cn(
                        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold cursor-pointer border shadow-2xs",
                        item.accessTier === "PRO"
                          ? "border-indigo-300 bg-[#4F46E5] text-white"
                          : "border-emerald-300 bg-emerald-600 text-white"
                      )}
                      title="Bấm để chuyển đổi giữa Miễn phí (Free) và Chỉ Gói Pro"
                    >
                      {item.accessTier === "PRO" && <Crown className="size-2.5" />}
                      {item.accessTier === "PRO" ? "PRO" : "FREE"}
                    </button>
                    <span className="rounded bg-slate-900/85 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                      {item.code}
                    </span>
                  </div>
                  <span className="absolute bottom-2 right-2.5 rounded border border-[#E2E8F0] bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                    {item.category}
                  </span>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 gap-3">
                  <div className="space-y-1">
                    <h4 className="text-sm font-bold text-[#0F172A] line-clamp-1">
                      {item.name}
                    </h4>
                    <p className="text-[11px] text-slate-500 line-clamp-2">
                      {item.description || item.englishName}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10.5px] font-medium text-slate-600">
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[#4F46E5]">
                        {item.pieceCount} mảnh
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5">
                        {item.sizes.length} size ({item.sizes[0]}–{item.sizes[item.sizes.length - 1]})
                      </span>
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700">
                        {item.specCount} thông số
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-2.5">
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={loadingEditId === item.id}
                        onClick={() => handleStartEdit(item)}
                        className="h-7 gap-1 px-2 text-[11px] border-indigo-200 text-[#4F46E5] hover:bg-indigo-50"
                      >
                        {loadingEditId === item.id ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <Pencil className="size-3" />
                        )}
                        Chỉnh sửa
                      </Button>
                      <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[11px]">
                        <Link href={`/studio?master=${item.id}`}>
                          <ExternalLink className="size-3" />
                          Studio
                        </Link>
                      </Button>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleTogglePublish(item)}
                        className={cn(
                          "h-7 px-2 text-[11px]",
                          item.isPublished
                            ? "text-slate-600"
                            : "border-emerald-300 text-emerald-700 bg-emerald-50/70"
                        )}
                        title={item.isPublished ? "Ẩn tạm về bản nháp" : "Công khai lên thư viện"}
                      >
                        {item.isPublished ? (
                          <EyeOff className="size-3" />
                        ) : (
                          <Eye className="size-3" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleDelete(item)}
                        className="h-7 px-2 text-[11px] text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        title="Xóa rập gốc"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
