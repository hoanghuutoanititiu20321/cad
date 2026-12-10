"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileUp,
  Plus,
  RotateCcw,
  Wand2,
} from "lucide-react";
import { roundCm } from "@/lib/cad/math";
import {
  buildAuditRowsFromStudioGrading,
  computeAuditCell,
  generateAuditReportCsv,
  matchPomNameToKey,
  parseDxfPatternFile,
  parseSpecTableText,
  parseSpecXlsxBuffer,
  type ParsedDxfResult,
  type SpecAuditRow,
} from "@/lib/cad/specAudit";
import type {
  NestedGradingResult,
  ParamValues,
  SizeCode,
} from "@/lib/cad/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

interface SpecAuditModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templateId: string;
  templateName: string;
  grading: NestedGradingResult;
  onApplyParamAdjustments?: (patch: Partial<ParamValues>) => void;
}

export function SpecAuditModal({
  open,
  onOpenChange,
  templateId,
  templateName,
  grading,
  onApplyParamAdjustments,
}: SpecAuditModalProps) {
  const dxfInputRef = useRef<HTMLInputElement>(null);
  const specInputRef = useRef<HTMLInputElement>(null);

  const [sourceMode, setSourceMode] = useState<"studio" | "dxf">("studio");
  const [parsedDxf, setParsedDxf] = useState<ParsedDxfResult | null>(null);
  const [auditSizes, setAuditSizes] = useState<SizeCode[]>(() => [...grading.sizes]);
  const [rows, setRows] = useState<SpecAuditRow[]>(() =>
    buildAuditRowsFromStudioGrading(grading, templateId)
  );
  const [toleranceCm, setToleranceCm] = useState<number>(0.5);
  const [applyExtraAdd, setApplyExtraAdd] = useState<boolean>(false);
  const [showPasteBox, setShowPasteBox] = useState<boolean>(false);
  const [pasteText, setPasteText] = useState<string>("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Re-sync cleanly from Studio pattern when clicking "Đọc lại từ Studio"
  const resetFromStudio = () => {
    setSourceMode("studio");
    setParsedDxf(null);
    setAuditSizes([...grading.sizes]);
    setRows(buildAuditRowsFromStudioGrading(grading, templateId));
    setStatusNotice("Đã nạp lại toàn bộ thông số đo thực tế từ rập Studio.");
  };

  // Upload .DXF pattern file -> parse pieces & sizes automatically
  const handleUploadDxf = async (file: File | null | undefined) => {
    if (!file) return;
    const text = await file.text();
    const res = parseDxfPatternFile(text, file.name);
    if (res.pieces.length === 0) {
      setStatusNotice("Không tìm thấy đường bao mảnh rập hợp lệ trong file DXF này.");
      return;
    }
    setParsedDxf(res);
    setSourceMode("dxf");
    setAuditSizes(res.sizes);

    const newRows: SpecAuditRow[] = Object.entries(res.pomBySize).map(
      ([pomName, bySize], idx) => {
        const specBySize: Record<SizeCode, number | null> = {};
        const patternBySize: Record<SizeCode, number | null> = {};
        for (const sz of res.sizes) {
          const val = bySize[sz] ?? null;
          patternBySize[sz] = val;
          specBySize[sz] = val;
        }
        return {
          id: `dxf-pom-${idx + 1}`,
          pomKey: `dxf_${idx + 1}`,
          pomName,
          toleranceCm,
          extraAddCm: 0,
          specBySize,
          patternBySize,
        };
      }
    );
    setRows(newRows);
    setStatusNotice(
      `Đã đọc file DXF "${file.name}" (${res.pieces.length} mảnh, đơn vị ${res.detectedUnit}, ${res.sizes.length} size: ${res.sizes.join(", ")}).`
    );
  };

  // Merge imported Excel/CSV/Pasted Spec Table into existing Pattern rows
  const mergeImportedSpec = (
    importedSizes: SizeCode[],
    importedRows: Array<{ pomName: string; values: Record<SizeCode, number | null> }>,
    label: string
  ) => {
    if (importedRows.length === 0) {
      setStatusNotice("Không đọc được dòng thông số hợp lệ từ bảng tài liệu.");
      return;
    }

    const mergedSizes = Array.from(new Set([...auditSizes, ...importedSizes]));
    setAuditSizes(mergedSizes);

    setRows((prev) => {
      const next = prev.map((r) => ({
        ...r,
        specBySize: { ...r.specBySize },
        patternBySize: { ...r.patternBySize },
      }));

      let matchedCount = 0;
      for (const imp of importedRows) {
        const matched = matchPomNameToKey(imp.pomName, next);
        if (matched) {
          matchedCount++;
          for (const [sz, val] of Object.entries(imp.values)) {
            if (val !== null) matched.specBySize[sz] = val;
          }
        } else {
          const emptyPat: Record<SizeCode, number | null> = {};
          for (const sz of mergedSizes) emptyPat[sz] = null;
          next.push({
            id: `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            pomKey: imp.pomName,
            pomName: imp.pomName,
            toleranceCm,
            extraAddCm: 0,
            specBySize: { ...imp.values },
            patternBySize: emptyPat,
          });
        }
      }

      setStatusNotice(
        `Đã nạp ${importedRows.length} vị trí đo từ ${label} (tự khớp ${matchedCount} vị trí với rập).`
      );
      return next;
    });
  };

  const handleUploadSpecFile = async (file: File | null | undefined) => {
    if (!file) return;
    if (file.name.toLowerCase().endsWith(".xlsx")) {
      const buf = await file.arrayBuffer();
      const parsed = await parseSpecXlsxBuffer(buf);
      mergeImportedSpec(parsed.sizes, parsed.rows, `Excel "${file.name}"`);
    } else {
      const text = await file.text();
      const parsed = parseSpecTableText(text);
      mergeImportedSpec(parsed.sizes, parsed.rows, `CSV "${file.name}"`);
    }
  };

  // Demo real customer email scenario from `form_client_07_12` (Mã hàng 83795: +1.5 tay, +1.0 vai, +2.0 dài áo, +2.0 ngực!)
  const handleDemoEmail83795 = () => {
    const baseRows = buildAuditRowsFromStudioGrading(grading, templateId);
    const simulated = baseRows.map((row, idx) => {
      const specCopy: Record<SizeCode, number | null> = { ...row.specBySize };
      // Inject a realistic 1.2cm mismatch on row #1 size L/XL so user immediately sees red delta detection!
      if (idx === 0 && auditSizes.length >= 3) {
        const szCheck = auditSizes[auditSizes.length - 1];
        const cur = specCopy[szCheck];
        if (cur !== null) specCopy[szCheck] = roundCm(cur - 1.2, 2);
      }
      // Apply the exact conditional adjustment values from customer email 83795
      const addMap: Record<string, number> = {
        chest: 2.0,
        shoulder: 1.0,
        bodyLength: 2.0,
        sleeveLength: 1.5,
        waist: 2.0,
        inseam: 1.5,
      };
      return {
        ...row,
        specBySize: specCopy,
        extraAddCm: addMap[row.pomKey] ?? row.extraAddCm,
      };
    });
    setSourceMode("studio");
    setAuditSizes([...grading.sizes]);
    setRows(simulated);
    setApplyExtraAdd(true);
    setStatusNotice(
      "Đã nạp kịch bản kiểm hàng mẫu (Mã 83795): kiểm tra chênh rập vs tài liệu + quy tắc cộng thêm (Dài tay +1.5, Vai +1.0, Dài áo +2.0, Ngực +2.0 cm)."
    );
  };

  // Summary Audit Metrics across all cells
  const summary = useMemo(() => {
    let totalCells = 0;
    let matchCount = 0;
    let mismatchCount = 0;
    let maxAbsDiff = 0;

    for (const row of rows) {
      for (const sz of auditSizes) {
        const res = computeAuditCell(
          row.specBySize[sz] ?? null,
          row.patternBySize[sz] ?? null,
          toleranceCm,
          applyExtraAdd ? row.extraAddCm : 0
        );
        if (res.status === "missing") continue;
        totalCells++;
        if (res.status === "match") matchCount++;
        else mismatchCount++;
        if (res.diffCm !== null) {
          maxAbsDiff = Math.max(maxAbsDiff, Math.abs(res.diffCm));
        }
      }
    }
    return {
      totalCells,
      matchCount,
      mismatchCount,
      maxAbsDiff: roundCm(maxAbsDiff, 2),
      allMatched: totalCells > 0 && mismatchCount === 0,
    };
  }, [applyExtraAdd, auditSizes, rows, toleranceCm]);

  const handleExportCsv = () => {
    const csv = generateAuditReportCsv(
      rows,
      auditSizes,
      sourceMode === "dxf" && parsedDxf ? parsedDxf.filename : templateName,
      applyExtraAdd
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `kiem-tra-rap-vs-thong-so-${templateId}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Apply conditional customer adjustment (`extraAddCm`) directly onto active Studio template Base Size!
  const handleApplyAddsToStudio = () => {
    if (!onApplyParamAdjustments || sourceMode !== "studio") return;
    const baseEntry =
      grading.entries.find((e) => e.size === grading.baseSize) ??
      grading.entries[0];
    if (!baseEntry) return;

    const paramKeyByPom: Record<string, string[]> = {
      chest: ["chest", "topChest"],
      shoulder: ["shoulder", "topShoulder"],
      bodyLength: ["frontLength", "cbLength", "topLength"],
      sleeveLength: ["sleeveLength", "topSleeveLength"],
      waist: ["waist", "pantWaist"],
      hip: ["hip", "pantHip"],
      thigh: ["thigh", "pantThigh"],
      knee: ["knee"],
      hemOpening: ["hemOpening", "pantHem"],
      inseam: ["inseam"],
      frontRise: ["frontRise"],
      backRise: ["backRise"],
      outseam: ["pantLength"],
      skirtLength: ["skirtLength"],
    };

    const patch: Partial<ParamValues> = {};
    let applied = 0;
    for (const row of rows) {
      if (!row.extraAddCm || Math.abs(row.extraAddCm) < 0.01) continue;
      const candidates = paramKeyByPom[row.pomKey] ?? [];
      for (const pk of candidates) {
        const cur = baseEntry.params[pk];
        if (typeof cur === "number") {
          patch[pk] = roundCm(cur + row.extraAddCm, 2);
          applied++;
          break;
        }
      }
    }

    if (applied > 0) {
      onApplyParamAdjustments(patch);
      setStatusNotice(
        `Đã tự động cộng thêm thông số cho ${applied} vị trí trực tiếp vào rập Studio!`
      );
      onOpenChange(false);
    } else {
      setStatusNotice(
        "Chưa có vị trí nào có giá trị cộng thêm (> 0 cm) khớp với tham số mẫu hiện tại."
      );
    }
  };

  const addCustomRow = () => {
    const empty: Record<SizeCode, number | null> = {};
    for (const sz of auditSizes) empty[sz] = null;
    setRows((prev) => [
      ...prev,
      {
        id: `custom-${Date.now()}`,
        pomKey: `custom_${prev.length + 1}`,
        pomName: `Vị trí đo #${prev.length + 1}`,
        toleranceCm,
        extraAddCm: 0,
        specBySize: { ...empty },
        patternBySize: { ...empty },
      },
    ]);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl p-0">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                <ClipboardCheck className="size-4" />
              </span>
              <div>
                <DialogTitle>
                  Kiểm Tra Khớp Rập vs Bảng Thông Số Kỹ Thuật (Pattern vs Spec QC)
                </DialogTitle>
                <DialogDescription>
                  Tải rập (.DXF / rập Studio) &amp; bảng thông số (Excel .xlsx / CSV / dán trực tiếp) → Tự báo khớp hay chênh bao nhiêu cm từng vị trí theo từng size
                </DialogDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={dxfInputRef}
                type="file"
                accept=".dxf"
                className="hidden"
                onChange={(e) => handleUploadDxf(e.target.files?.[0])}
              />
              <input
                ref={specInputRef}
                type="file"
                accept=".xlsx,.csv,.tsv,.txt"
                className="hidden"
                onChange={(e) => handleUploadSpecFile(e.target.files?.[0])}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => dxfInputRef.current?.click()}
                className="h-8 gap-1.5 text-xs"
              >
                <FileUp className="size-3.5 text-[#4F46E5]" />
                Tải rập .DXF
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => specInputRef.current?.click()}
                className="h-8 gap-1.5 text-xs border-emerald-300 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100"
              >
                <FileSpreadsheet className="size-3.5" />
                Tải bảng thông số (.xlsx/.csv)
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowPasteBox((v) => !v)}
                className="h-8 gap-1.5 text-xs"
              >
                Dán từ Excel
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleDemoEmail83795}
                className="h-8 gap-1.5 text-xs border-indigo-200 bg-indigo-50/70 text-[#4F46E5] font-semibold"
              >
                <Wand2 className="size-3.5" />
                Thử mẫu 83795
              </Button>
            </div>
          </div>
        </DialogHeader>

        <div className="max-h-[80vh] overflow-y-auto p-4 space-y-3.5 bg-[#F8FAFC]">
          {/* Status / KPI Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5">
              <div className="text-[10.5px] text-slate-500">Nguồn rập đang kiểm</div>
              <div className="text-xs font-bold text-[#0F172A] truncate mt-0.5">
                {sourceMode === "dxf" && parsedDxf
                  ? `DXF: ${parsedDxf.filename}`
                  : `Studio: ${templateName}`}
              </div>
              <button
                type="button"
                onClick={resetFromStudio}
                className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-[#4F46E5] hover:underline cursor-pointer"
              >
                <RotateCcw className="size-2.5" />
                Đọc lại từ rập Studio
              </button>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
              <div className="text-[10.5px] text-emerald-800 font-medium">
                Vị trí KHỚP (≤ ±{toleranceCm} cm)
              </div>
              <div className="font-mono text-lg font-extrabold text-emerald-700 mt-0.5">
                {summary.matchCount} / {summary.totalCells}
              </div>
            </div>

            <div
              className={cn(
                "rounded-xl border px-3.5 py-2.5",
                summary.mismatchCount > 0
                  ? "border-rose-200 bg-rose-50/70"
                  : "border-[#E2E8F0] bg-white"
              )}
            >
              <div className="text-[10.5px] font-medium text-slate-600">
                Vị trí CHÊNH vượt dung sai
              </div>
              <div
                className={cn(
                  "font-mono text-lg font-extrabold mt-0.5",
                  summary.mismatchCount > 0 ? "text-rose-600" : "text-emerald-700"
                )}
              >
                {summary.mismatchCount} ô
                {summary.maxAbsDiff > 0 && (
                  <span className="ml-1.5 text-xs font-semibold">
                    (Max ±{summary.maxAbsDiff} cm)
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold text-indigo-950">
                  Dung sai (±cm)
                </span>
                <Input
                  type="number"
                  step={0.1}
                  min={0}
                  max={3}
                  value={toleranceCm}
                  onChange={(e) =>
                    setToleranceCm(Math.max(0, parseFloat(e.target.value) || 0))
                  }
                  className="h-6 w-16 bg-white font-mono text-xs text-right font-bold"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-semibold text-indigo-950">
                  Bật cộng thêm (+cm)
                </span>
                <Switch
                  checked={applyExtraAdd}
                  onCheckedChange={setApplyExtraAdd}
                />
              </div>
            </div>
          </div>

          {statusNotice && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/80 px-3 py-2 text-xs text-indigo-950">
              <span className="inline-flex items-center gap-1.5 font-medium">
                {summary.allMatched ? (
                  <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertTriangle className="size-4 text-amber-600 shrink-0" />
                )}
                {statusNotice}
              </span>
              {applyExtraAdd && sourceMode === "studio" && onApplyParamAdjustments && (
                <Button
                  size="sm"
                  onClick={handleApplyAddsToStudio}
                  className="h-7 px-2.5 text-[11px] bg-emerald-600 hover:bg-emerald-700 shrink-0"
                >
                  Áp dụng cột (+cm) vào rập Studio
                </Button>
              )}
            </div>
          )}

          {/* Optional Direct Paste Box from Excel / Google Sheets */}
          {showPasteBox && (
            <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#0F172A]">
                  Dán bảng thông số trực tiếp từ Excel / Google Sheet (dòng đầu là tên Size):
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  VD: Ngang ngực [Tab] 112 [Tab] 117 [Tab] 122 [Tab] 127
                </span>
              </div>
              <textarea
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                rows={4}
                placeholder={`Vị trí đo\tS\tM\tL\tXL\nNgang ngực\t112\t117\t122\t127\nNgang vai\t45\t47\t49\t51\nDài áo\t71\t73\t75\t77\nDài tay\t64\t64.5\t65\t65.5`}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs focus:border-[#4F46E5] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPasteBox(false)}
                  className="h-7 text-xs"
                >
                  Đóng
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const parsed = parseSpecTableText(pasteText);
                    mergeImportedSpec(parsed.sizes, parsed.rows, "bảng dán trực tiếp");
                    setShowPasteBox(false);
                  }}
                  className="h-7 text-xs"
                >
                  Nạp &amp; So khớp ngay
                </Button>
              </div>
            </div>
          )}

          {/* MAIN SIDE-BY-SIDE SPEC vs PATTERN AUDIT TABLE */}
          <div className="rounded-xl border border-slate-300 bg-white overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-300">
                    <th className="px-3 py-2 text-left font-bold min-w-[200px] border-r border-slate-200">
                      Vị trí đo (POM)
                    </th>
                    {applyExtraAdd && (
                      <th className="px-2 py-2 text-center font-bold w-24 border-r border-slate-200 bg-indigo-50/70 text-[#4F46E5]">
                        Cộng thêm
                        <div className="text-[9.5px] font-normal">(cm)</div>
                      </th>
                    )}
                    {auditSizes.map((sz) => (
                      <th
                        key={sz}
                        className="px-2 py-2 text-center font-mono font-bold min-w-[138px] border-r border-slate-200"
                      >
                        Size {sz}
                        <div className="text-[9.5px] font-normal text-slate-500">
                          Tài liệu | Rập → Chênh Δ
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/60">
                      <td className="px-2.5 py-2 border-r border-slate-200">
                        <input
                          value={row.pomName}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) =>
                                r.id === row.id
                                  ? { ...r, pomName: e.target.value }
                                  : r
                              )
                            )
                          }
                          className="w-full bg-transparent text-xs font-semibold text-[#0F172A] focus:bg-white focus:outline-none rounded px-1"
                        />
                      </td>

                      {applyExtraAdd && (
                        <td className="px-2 py-1.5 border-r border-slate-200 bg-indigo-50/30">
                          <input
                            type="number"
                            step={0.5}
                            value={row.extraAddCm}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r) =>
                                  r.id === row.id
                                    ? {
                                        ...r,
                                        extraAddCm: parseFloat(e.target.value) || 0,
                                      }
                                    : r
                                )
                              )
                            }
                            className="h-7 w-full rounded border border-indigo-200 bg-white px-1.5 font-mono text-xs font-bold text-right text-[#4F46E5]"
                          />
                        </td>
                      )}

                      {auditSizes.map((sz) => {
                        const res = computeAuditCell(
                          row.specBySize[sz] ?? null,
                          row.patternBySize[sz] ?? null,
                          toleranceCm,
                          applyExtraAdd ? row.extraAddCm : 0
                        );
                        return (
                          <td
                            key={`${row.id}-${sz}`}
                            className={cn(
                              "px-2 py-1.5 border-r border-slate-200 font-mono text-[11px]",
                              res.status === "over" || res.status === "under"
                                ? "bg-rose-50/60"
                                : res.status === "match"
                                  ? "bg-emerald-50/35"
                                  : ""
                            )}
                          >
                            <div className="flex items-center justify-between gap-1">
                              {/* Editable Spec Input */}
                              <input
                                type="number"
                                step={0.1}
                                value={row.specBySize[sz] ?? ""}
                                placeholder="TL"
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const v = raw === "" ? null : parseFloat(raw);
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? {
                                            ...r,
                                            specBySize: {
                                              ...r.specBySize,
                                              [sz]:
                                                v !== null && !Number.isNaN(v)
                                                  ? v
                                                  : null,
                                            },
                                          }
                                        : r
                                    )
                                  );
                                }}
                                title={`Số đo tài liệu kỹ thuật Size ${sz} (cm)`}
                                className="h-6 w-14 rounded border border-slate-200 bg-white px-1 text-right text-[11px] font-semibold text-slate-700"
                              />
                              <span className="text-slate-300">|</span>
                              {/* Measured Pattern Value */}
                              <span
                                className="w-12 text-right font-bold text-[#0F172A]"
                                title={`Số đo thực tế trên rập Size ${sz} (cm)`}
                              >
                                {res.patternCm !== null
                                  ? res.patternCm.toFixed(1)
                                  : "—"}
                              </span>
                            </div>

                            {/* Live Mismatch / Match Pill + New Target if Extra Add Enabled */}
                            <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                              {res.status === "match" ? (
                                <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">
                                  ✓ KHỚP
                                  {res.diffCm !== null && Math.abs(res.diffCm) > 0.01
                                    ? ` (${res.diffCm > 0 ? "+" : ""}${res.diffCm})`
                                    : ""}
                                </span>
                              ) : res.status === "over" || res.status === "under" ? (
                                <span className="rounded bg-rose-600 px-1.5 py-0.5 font-bold text-white">
                                  LỆCH {res.diffCm! > 0 ? `+${res.diffCm}` : res.diffCm} cm
                                </span>
                              ) : (
                                <span className="text-slate-400">Chưa có số</span>
                              )}

                              {applyExtraAdd &&
                                row.extraAddCm !== 0 &&
                                res.targetWithAddCm !== null && (
                                  <span
                                    className="font-semibold text-[#4F46E5]"
                                    title="Mục tiêu mới sau khi cộng thêm"
                                  >
                                    →{res.targetWithAddCm.toFixed(1)}
                                  </span>
                                )}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3.5 py-2.5">
              <Button
                variant="outline"
                size="sm"
                onClick={addCustomRow}
                className="h-7 gap-1 text-xs"
              >
                <Plus className="size-3.5" />
                Thêm vị trí đo
              </Button>

              <div className="flex items-center gap-2">
                {applyExtraAdd && sourceMode === "studio" && onApplyParamAdjustments && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleApplyAddsToStudio}
                    className="h-8 gap-1.5 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold"
                  >
                    <CheckCircle2 className="size-3.5" />
                    Cộng bù trực tiếp vào Studio
                  </Button>
                )}
                <Button size="sm" onClick={handleExportCsv} className="h-8 gap-1.5 text-xs">
                  <Download className="size-3.5" />
                  Xuất báo cáo chênh lệch (.CSV / Excel)
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
