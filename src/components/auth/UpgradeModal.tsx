"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle2,
  Copy,
  Crown,
  ExternalLink,
  Loader2,
  Lock,
  MessageCircle,
  Phone,
  Send,
} from "lucide-react";
import { PLAN_META } from "@/lib/auth/plans";
import { useAuth } from "./AuthProvider";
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

interface UpgradeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  featureLabel?: string;
}

const DURATION_OPTIONS = [
  { days: 30, label: "1 tháng" },
  { days: 90, label: "3 tháng" },
  { days: 180, label: "6 tháng" },
  { days: 365, label: "12 tháng" },
];

export function UpgradeModal({
  open,
  onOpenChange,
  featureLabel,
}: UpgradeModalProps) {
  const { user, contact } = useAuth();
  const [selectedPlan, setSelectedPlan] = useState<"PRO" | "STUDIO">("PRO");
  const [durationDays, setDurationDays] = useState<number>(30);
  const [contactPhone, setContactPhone] = useState<string>("");
  const [message, setMessage] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const effectivePhone = contactPhone || user?.phone || "";
  const hasZaloLink =
    contact.contactZaloUrl &&
    contact.contactZaloUrl.trim().length > "https://zalo.me/".length;

  const handleCopyHotline = async () => {
    try {
      await navigator.clipboard.writeText(contact.contactHotline);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/upgrade-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedPlan: selectedPlan,
          requestedDurationDays: durationDays,
          contactPhone: effectivePhone,
          message,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Không thể gửi yêu cầu lúc này.");
        return;
      }
      setSubmitted(true);
    } catch {
      setError("Lỗi kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setSubmitted(false);
          setError(null);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
            <Crown className="size-3.5" />
            Mở khóa quyền lợi FormCAD
          </div>
          <DialogTitle className="text-lg font-bold text-[#0F172A]">
            {featureLabel
              ? `Nâng cấp gói để sử dụng: ${featureLabel}`
              : "Liên hệ để nâng cấp gói dịch vụ FormCAD"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-slate-600">
            {contact.upgradeInstruction}
          </DialogDescription>
        </DialogHeader>

        {/* Tier Selector Cards (Clean Copy — No Prices) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(["PRO", "STUDIO"] as const).map((tier) => {
            const meta = PLAN_META[tier];
            const active = selectedPlan === tier;
            return (
              <button
                key={tier}
                type="button"
                onClick={() => setSelectedPlan(tier)}
                className={cn(
                  "rounded-xl border p-3.5 text-left transition-all cursor-pointer",
                  active
                    ? "border-[#4F46E5] bg-indigo-50/40 ring-1 ring-[#4F46E5]"
                    : "border-[#E2E8F0] bg-white hover:border-slate-300"
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#0F172A]">
                    {meta.name}
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      meta.badgeClass
                    )}
                  >
                    {meta.shortLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
                  {meta.subtitle}
                </p>
                <ul className="mt-2.5 space-y-1 text-[11px] text-slate-700">
                  {meta.features.slice(0, 4).map((f) => (
                    <li key={f} className="flex items-start gap-1.5">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-[#4F46E5]" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </button>
            );
          })}
        </div>

        {/* Direct Support Contact Card */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-[#0F172A]">
                {contact.contactName}
              </p>
              <p className="flex items-center gap-1.5 text-xs text-slate-600">
                <Phone className="size-3.5 text-[#4F46E5]" />
                <span className="font-mono font-semibold text-[#0F172A]">
                  {contact.contactHotline}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs"
                onClick={handleCopyHotline}
              >
                {copied ? (
                  <>
                    <CheckCircle2 className="size-3.5 text-emerald-600" />
                    Đã sao chép
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" />
                    Sao chép SĐT
                  </>
                )}
              </Button>
              {hasZaloLink && (
                <Button asChild size="sm" className="h-8 text-xs">
                  <a
                    href={contact.contactZaloUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="size-3.5" />
                    Nhắn Zalo hỗ trợ
                    <ExternalLink className="size-3" />
                  </a>
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Request Form or Sign-in Prompt */}
        {!user ? (
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 text-center space-y-3">
            <div className="inline-flex size-9 items-center justify-center rounded-full bg-white text-[#4F46E5] shadow-2xs">
              <Lock className="size-4" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#0F172A]">
                Đăng nhập hoặc tạo tài khoản để gửi yêu cầu kích hoạt gói
              </p>
              <p className="text-[11px] text-slate-600">
                Quản trị viên sẽ kích hoạt quyền lợi gói trực tiếp lên tài khoản
                FormCAD của bạn.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <Button asChild size="sm">
                <Link href="/register" onClick={() => onOpenChange(false)}>
                  Đăng ký tài khoản miễn phí
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href="/login" onClick={() => onOpenChange(false)}>
                  Đăng nhập
                </Link>
              </Button>
            </div>
          </div>
        ) : submitted ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center space-y-2">
            <CheckCircle2 className="mx-auto size-7 text-emerald-600" />
            <p className="text-sm font-bold text-emerald-950">
              Đã gửi yêu cầu nâng cấp gói thành công!
            </p>
            <p className="text-xs text-emerald-800">
              Đội ngũ hỗ trợ FormCAD đã nhận được yêu cầu cho tài khoản{" "}
              <span className="font-semibold">{user.email}</span> và sẽ liên hệ
              hướng dẫn kích hoạt sớm nhất.
            </p>
            <div className="pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Đóng hộp thoại
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitRequest} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">
                  Thời hạn mong muốn
                </Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {DURATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.days}
                      type="button"
                      onClick={() => setDurationDays(opt.days)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                        durationDays === opt.days
                          ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="upgrade-phone"
                  className="text-xs font-semibold text-slate-700"
                >
                  Số điện thoại / Zalo của bạn
                </Label>
                <Input
                  id="upgrade-phone"
                  value={effectivePhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="Nhập SĐT / Zalo để đội ngũ liên hệ"
                  className="h-9 text-xs"
                  required
                />
                <Input
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Ghi chú thêm (tùy chọn, VD: số máy xưởng dùng)"
                  className="h-9 text-xs"
                />
              </div>
            </div>

            {error && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
              >
                Để sau
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                {submitting ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Đang gửi yêu cầu...
                  </>
                ) : (
                  <>
                    <Send className="size-3.5" />
                    Gửi yêu cầu nâng cấp gói
                  </>
                )}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
