"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Cloud,
  Crown,
  FolderOpen,
  Loader2,
  Lock,
  Save,
  Trash2,
} from "lucide-react";
import type {
  GradingOverrides,
  ParamValues,
  SizeCode,
} from "@/lib/cad/types";
import { TEMPLATE_CATALOG } from "@/templates/registry";
import type { DigitizedPatternPayload } from "./ImageDigitizerModal";
import { useAuth } from "@/components/auth/AuthProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export interface LoadedCloudPattern {
  id: string;
  name: string;
  templateId: string;
  baseSize: SizeCode;
  sizeList: SizeCode[];
  params: ParamValues;
  gradingOverrides: GradingOverrides;
  customDigitized: DigitizedPatternPayload | null;
  note: string | null;
}

interface PatternSummary {
  id: string;
  name: string;
  templateId: string;
  baseSize: string;
  sizeList: string[];
  note: string | null;
  hasCustomDigitized: boolean;
  updatedAt: string;
}

interface CloudPatternsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentPatternId: string | null;
  currentPatternName: string;
  templateId: string;
  templateName: string;
  baseSize: SizeCode;
  sizeList: SizeCode[];
  params: ParamValues;
  gradingOverrides: GradingOverrides;
  digitizedPattern: DigitizedPatternPayload | null;
  onSaved: (id: string, name: string) => void;
  onLoadPattern: (pattern: LoadedCloudPattern) => void;
}

export function CloudPatternsModal({
  open,
  onOpenChange,
  currentPatternId,
  currentPatternName,
  templateId,
  templateName,
  baseSize,
  sizeList,
  params,
  gradingOverrides,
  digitizedPattern,
  onSaved,
  onLoadPattern,
}: CloudPatternsModalProps) {
  const { user, openUpgradeModal } = useAuth();
  const defaultPatternName =
    currentPatternName ||
    (digitizedPattern
      ? `${digitizedPattern.styleName} (${digitizedPattern.styleCode})`
      : `${templateName} — ${new Date().toLocaleDateString("vi-VN")}`);

  const [tab, setTab] = useState<"save" | "list">("save");
  const [name, setName] = useState(defaultPatternName);
  const [note, setNote] = useState("");
  const [saveMode, setSaveMode] = useState<"overwrite" | "new">(
    currentPatternId ? "overwrite" : "new"
  );
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitReached, setLimitReached] = useState(false);

  const [patterns, setPatterns] = useState<PatternSummary[]>([]);
  const [limit, setLimit] = useState(2);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchList = useCallback(async () => {
    if (!user) return;
    setLoadingList(true);
    try {
      const res = await fetch("/api/patterns", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          patterns: PatternSummary[];
          limit: number;
        };
        setPatterns(data.patterns ?? []);
        setLimit(data.limit ?? 2);
      }
    } finally {
      setLoadingList(false);
    }
  }, [user]);

  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/patterns", { cache: "no-store" });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          patterns: PatternSummary[];
          limit: number;
        };
        if (cancelled) return;
        setPatterns(data.patterns ?? []);
        setLimit(data.limit ?? 2);
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, user]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaveMsg(null);
    setLimitReached(false);
    setSaving(true);
    try {
      const res = await fetch("/api/patterns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id:
            saveMode === "overwrite" && currentPatternId
              ? currentPatternId
              : undefined,
          name,
          templateId,
          baseSize,
          sizeList,
          params,
          gradingOverrides,
          customDigitized: digitizedPattern,
          note,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        code?: string;
        pattern?: { id: string; name: string };
      };
      if (!res.ok) {
        setError(data.error ?? "Lưu rập không thành công.");
        if (data.code === "LIMIT_REACHED") {
          setLimitReached(true);
        }
        return;
      }
      if (data.pattern) {
        onSaved(data.pattern.id, data.pattern.name);
        setSaveMsg(`Đã lưu "${data.pattern.name}" lên Cloud thành công!`);
        await fetchList();
      }
    } catch {
      setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  };

  const handleOpenSaved = async (id: string) => {
    setLoadingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/patterns/${id}`, { cache: "no-store" });
      if (!res.ok) {
        setError("Không thể tải bản rập này.");
        return;
      }
      const data = (await res.json()) as { pattern: LoadedCloudPattern };
      onLoadPattern(data.pattern);
      onOpenChange(false);
    } finally {
      setLoadingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/patterns/${id}`, { method: "DELETE" });
      if (res.ok) {
        setPatterns((prev) => prev.filter((p) => p.id !== id));
      }
    } finally {
      setDeletingId(null);
    }
  };

  const templateMap = new Map(TEMPLATE_CATALOG.map((t) => [t.id, t.name]));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
            <Cloud className="size-4.5 text-[#4F46E5]" />
            Thư viện rập Cloud (FormCAD)
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600">
            Lưu thông số thiết kế, bước nhảy size và mở lại trên mọi máy tính.
          </DialogDescription>
        </DialogHeader>

        {!user ? (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-6 text-center space-y-3">
            <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-white text-[#4F46E5] shadow-2xs">
              <Lock className="size-4.5" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-bold text-[#0F172A]">
                Đăng nhập để lưu rập lên Cloud
              </p>
              <p className="text-xs text-slate-600">
                Tài khoản miễn phí được lưu sẵn 2 bản rập mẫu trên Cloud. Gói
                Pro lưu trữ lên đến 100 bản rập.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <Button asChild size="sm">
                <Link href="/register?next=/studio" onClick={() => onOpenChange(false)}>
                  Đăng ký miễn phí
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/login?next=/studio" onClick={() => onOpenChange(false)}>
                  Đăng nhập
                </Link>
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Tab Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-slate-100 p-0.5">
                <button
                  type="button"
                  onClick={() => setTab("save")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer",
                    tab === "save"
                      ? "bg-white text-[#4F46E5] shadow-2xs"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  <Save className="size-3.5" />
                  Lưu rập hiện tại
                </button>
                <button
                  type="button"
                  onClick={() => setTab("list")}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer",
                    tab === "list"
                      ? "bg-white text-[#4F46E5] shadow-2xs"
                      : "text-slate-600 hover:text-[#0F172A]"
                  )}
                >
                  <FolderOpen className="size-3.5" />
                  Rập đã lưu ({patterns.length}/{limit})
                </button>
              </div>
              <Link
                href="/account"
                onClick={() => onOpenChange(false)}
                className="text-[11px] font-semibold text-[#4F46E5] hover:underline"
              >
                Quản lý thư viện
              </Link>
            </div>

            {tab === "save" ? (
              <form onSubmit={handleSave} className="space-y-3.5">
                {currentPatternId && (
                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSaveMode("overwrite")}
                      className={cn(
                        "flex-1 rounded-md px-2.5 py-1.5 font-semibold cursor-pointer",
                        saveMode === "overwrite"
                          ? "bg-white text-[#4F46E5] shadow-2xs border border-indigo-200"
                          : "text-slate-600"
                      )}
                    >
                      Cập nhật bản đang mở
                    </button>
                    <button
                      type="button"
                      onClick={() => setSaveMode("new")}
                      className={cn(
                        "flex-1 rounded-md px-2.5 py-1.5 font-semibold cursor-pointer",
                        saveMode === "new"
                          ? "bg-white text-[#4F46E5] shadow-2xs border border-indigo-200"
                          : "text-slate-600"
                      )}
                    >
                      Lưu thành bản mới
                    </button>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="pat-name" className="text-xs font-semibold text-slate-700">
                    Tên bản rập / Mã hàng
                  </Label>
                  <Input
                    id="pat-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="VD: Jean Baggy WV1499 — Khách A"
                    className="h-9 text-xs"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pat-note" className="text-xs font-semibold text-slate-700">
                    Ghi chú kỹ thuật (tùy chọn)
                  </Label>
                  <Input
                    id="pat-note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="VD: Co rút ngang 2%, chừa đường may 1.2cm"
                    className="h-9 text-xs"
                  />
                </div>

                <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  Phom mẫu: <strong>{templateName}</strong> • Cỡ gốc:{" "}
                  <strong>{baseSize}</strong> • Dải size:{" "}
                  <strong className="font-mono">{sizeList.join(", ")}</strong>
                </div>

                {error && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 space-y-2">
                    <p>{error}</p>
                    {limitReached && (
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          onOpenChange(false);
                          openUpgradeModal("Lưu trữ Cloud không giới hạn");
                        }}
                      >
                        <Crown className="size-3.5" />
                        Liên hệ để nâng cấp gói Pro
                      </Button>
                    )}
                  </div>
                )}

                {saveMsg && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                    <span>{saveMsg}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                  >
                    Đóng
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" />
                        Đang lưu...
                      </>
                    ) : (
                      <>
                        <Save className="size-3.5" />
                        Lưu lên Cloud
                      </>
                    )}
                  </Button>
                </div>
              </form>
            ) : loadingList ? (
              <div className="py-10 text-center text-xs text-slate-500">
                <Loader2 className="mx-auto mb-2 size-5 animate-spin text-slate-400" />
                Đang tải danh sách rập...
              </div>
            ) : patterns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
                Chưa có bản rập nào được lưu. Chuyển sang tab &ldquo;Lưu rập hiện
                tại&rdquo; để lưu bản đầu tiên.
              </div>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {patterns.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] p-3 hover:border-indigo-300"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-bold text-[#0F172A]">
                          {p.name}
                        </p>
                        {p.hasCustomDigitized && (
                          <Badge variant="secondary" className="text-[9px]">
                            Ảnh 2D
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {templateMap.get(p.templateId) ?? p.templateId} • Size:{" "}
                        {p.sizeList.join(", ")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={loadingId === p.id}
                        onClick={() => handleOpenSaved(p.id)}
                      >
                        {loadingId === p.id ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          "Mở rập"
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-rose-600 hover:bg-rose-50"
                        disabled={deletingId === p.id}
                        onClick={() => handleDelete(p.id)}
                        title="Xóa"
                      >
                        {deletingId === p.id ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <Trash2 className="size-3" />
                        )}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
