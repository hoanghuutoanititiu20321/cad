"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Crown,
  FolderOpen,
  KeyRound,
  Laptop,
  Loader2,
  LogOut,
  Scissors,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  formatPlanExpiry,
  getDaysRemaining,
  PLAN_META,
} from "@/lib/auth/plans";
import { TEMPLATE_CATALOG } from "@/templates/registry";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNavMenu } from "@/components/auth/UserNavMenu";
import { Logo } from "@/components/brand/Logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface SavedPatternSummary {
  id: string;
  name: string;
  templateId: string;
  baseSize: string;
  sizeList: string[];
  note: string | null;
  hasCustomDigitized: boolean;
  createdAt: string;
  updatedAt: string;
}

interface ActiveSessionInfo {
  id: string;
  deviceLabel: string;
  ipAddress: string | null;
  createdAt: string;
  lastActiveAt: string;
  isCurrent: boolean;
}

interface UpgradeRequestInfo {
  id: string;
  requestedPlan: "PRO" | "STUDIO";
  requestedDurationDays: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  handledAt: string | null;
}

export function AccountDashboard() {
  const router = useRouter();
  const { user, loading, isPro, isAdmin, openUpgradeModal, refresh } = useAuth();

  const [patterns, setPatterns] = useState<SavedPatternSummary[]>([]);
  const [patternLimit, setPatternLimit] = useState<number>(2);
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [requests, setRequests] = useState<UpgradeRequestInfo[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  const loadAccountData = useCallback(async () => {
    setDataLoading(true);
    try {
      const [patRes, sesRes, reqRes] = await Promise.all([
        fetch("/api/patterns", { cache: "no-store" }),
        fetch("/api/auth/sessions", { cache: "no-store" }),
        fetch("/api/upgrade-requests", { cache: "no-store" }),
      ]);
      if (patRes.ok) {
        const d = (await patRes.json()) as {
          patterns: SavedPatternSummary[];
          limit: number;
        };
        setPatterns(d.patterns ?? []);
        setPatternLimit(d.limit ?? 2);
      }
      if (sesRes.ok) {
        const d = (await sesRes.json()) as { sessions: ActiveSessionInfo[] };
        setSessions(d.sessions ?? []);
      }
      if (reqRes.ok) {
        const d = (await reqRes.json()) as { requests: UpgradeRequestInfo[] };
        setRequests(d.requests ?? []);
      }
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login?next=/account");
      return;
    }
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        const [patRes, sesRes, reqRes] = await Promise.all([
          fetch("/api/patterns", { cache: "no-store" }),
          fetch("/api/auth/sessions", { cache: "no-store" }),
          fetch("/api/upgrade-requests", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (patRes.ok) {
          const d = (await patRes.json()) as {
            patterns: SavedPatternSummary[];
            limit: number;
          };
          setPatterns(d.patterns ?? []);
          setPatternLimit(d.limit ?? 2);
        }
        if (sesRes.ok) {
          const d = (await sesRes.json()) as { sessions: ActiveSessionInfo[] };
          setSessions(d.sessions ?? []);
        }
        if (reqRes.ok) {
          const d = (await reqRes.json()) as { requests: UpgradeRequestInfo[] };
          setRequests(d.requests ?? []);
        }
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, user, router]);

  const handleDeletePattern = async (id: string) => {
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

  const handleKickOtherDevices = async () => {
    const res = await fetch("/api/auth/sessions", { method: "DELETE" });
    if (res.ok) {
      await loadAccountData();
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    setPwSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setPwMsg({ type: "err", text: data.error ?? "Đổi mật khẩu thất bại." });
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setPwMsg({
        type: "ok",
        text: "Đã cập nhật mật khẩu và đăng xuất các thiết bị khác.",
      });
      await loadAccountData();
      await refresh();
    } catch {
      setPwMsg({ type: "err", text: "Lỗi kết nối máy chủ." });
    } finally {
      setPwSaving(false);
    }
  };

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Đang tải thông tin tài khoản...
      </div>
    );
  }

  const planMeta = PLAN_META[user.effectivePlan];
  const daysLeft = getDaysRemaining(user.planExpiresAt);

  const templateNameMap = new Map(
    TEMPLATE_CATALOG.map((t) => [t.id, t.name])
  );

  return (
    <div className="min-h-screen bg-slate-50/60 text-[#0F172A] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Logo compact href="/" />
            <div className="h-4 w-px bg-[#E2E8F0]" />
            <Link
              href="/studio"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#4F46E5]"
            >
              <ArrowLeft className="size-3.5" />
              Quay lại Studio CAD
            </Link>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <Button asChild variant="outline" size="sm" className="h-8 text-xs">
                <Link href="/admin">
                  <ShieldCheck className="size-3.5 text-amber-600" />
                  Trang Quản trị
                </Link>
              </Button>
            )}
            <UserNavMenu compact />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        {/* Top Plan Status Banner */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xs">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold text-[#0F172A]">
                  {user.fullName}
                </h1>
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs font-bold",
                    planMeta.badgeClass
                  )}
                >
                  {planMeta.name}
                </span>
                {user.isExpired && (
                  <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[11px]">
                    Gói trước đã hết hạn
                  </Badge>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {user.email}
                {user.phone ? ` • ${user.phone}` : ""}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="size-3.5 text-slate-400" />
                  Thời hạn:{" "}
                  <strong className="text-[#0F172A]">
                    {user.effectivePlan === "FREE"
                      ? "Miễn phí không giới hạn"
                      : formatPlanExpiry(user.planExpiresAt)}
                  </strong>
                  {daysLeft !== null && daysLeft > 0 && user.effectivePlan !== "FREE" && (
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#4F46E5]">
                      còn {daysLeft} ngày
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Laptop className="size-3.5 text-slate-400" />
                  Giới hạn thiết bị:{" "}
                  <strong className="text-[#0F172A]">
                    {user.maxDevices} thiết bị cùng lúc
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button asChild variant="outline" size="sm">
                <Link href="/studio">
                  <Scissors className="size-3.5" />
                  Mở Studio CAD
                </Link>
              </Button>
              {!isPro ? (
                <Button size="sm" onClick={() => openUpgradeModal()}>
                  <Crown className="size-3.5" />
                  Liên hệ để nâng cấp gói
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openUpgradeModal("Gia hạn hoặc mở rộng gói")}
                >
                  <Crown className="size-3.5 text-[#4F46E5]" />
                  Liên hệ gia hạn / mở rộng gói
                </Button>
              )}
            </div>
          </div>

          {/* Upgrade Requests History if any */}
          {requests.length > 0 && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold text-slate-700 mb-2">
                Yêu cầu nâng cấp gần đây của bạn
              </p>
              <div className="space-y-1.5">
                {requests.slice(0, 3).map((r) => (
                  <div
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-slate-700">
                      Gói {r.requestedPlan} ({Math.round(r.requestedDurationDays / 30)} tháng) • Gửi ngày{" "}
                      {new Date(r.createdAt).toLocaleDateString("vi-VN")}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        r.status === "APPROVED"
                          ? "bg-emerald-100 text-emerald-800"
                          : r.status === "REJECTED"
                            ? "bg-rose-100 text-rose-800"
                            : "bg-amber-100 text-amber-800"
                      )}
                    >
                      {r.status === "APPROVED"
                        ? "Đã kích hoạt"
                        : r.status === "REJECTED"
                          ? "Đã đóng"
                          : "Đang chờ hỗ trợ xử lý"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Cloud Saved Patterns Library */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
                <FolderOpen className="size-4.5 text-[#4F46E5]" />
                Thư viện rập đã lưu trên Cloud
              </h2>
              <p className="text-xs text-slate-500">
                Đang sử dụng{" "}
                <strong className="font-mono text-[#0F172A]">
                  {patterns.length} / {patternLimit}
                </strong>{" "}
                bản lưu. Mở lại ngay trên bất kỳ máy tính nào.
              </p>
            </div>
            <Button asChild size="sm">
              <Link href="/studio">
                Tạo rập mới trong Studio
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </div>

          {dataLoading ? (
            <div className="py-10 text-center text-xs text-slate-500">
              <Loader2 className="mx-auto mb-2 size-5 animate-spin text-slate-400" />
              Đang tải thư viện rập...
            </div>
          ) : patterns.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700">
                Bạn chưa lưu bản rập nào trên Cloud
              </p>
              <p className="text-xs text-slate-500">
                Trong Studio CAD, bấm nút <strong>Lưu rập</strong> trên thanh công cụ để lưu bộ thông số và bảng nhảy size của bạn.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {patterns.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-white p-4 transition-colors hover:border-indigo-300"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#0F172A] line-clamp-1">
                        {p.name}
                      </h3>
                      {p.hasCustomDigitized && (
                        <Badge variant="secondary" className="text-[10px] shrink-0">
                          Rập số hóa
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      Phom: {templateNameMap.get(p.templateId) ?? p.templateId}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Cỡ gốc: {p.baseSize} • Dải size: {p.sizeList.join(", ")}
                    </p>
                    {p.note && (
                      <p className="text-[11px] text-slate-500 line-clamp-2">
                        {p.note}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-400 pt-1">
                      Cập nhật: {new Date(p.updatedAt).toLocaleString("vi-VN")}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center gap-2 pt-3 border-t border-slate-100">
                    <Button asChild size="sm" className="h-8 flex-1 text-xs">
                      <Link href={`/studio?pattern=${p.id}`}>
                        Mở trong Studio
                        <ArrowRight className="size-3.5" />
                      </Link>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 px-2.5 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                      disabled={deletingId === p.id}
                      onClick={() => handleDeletePattern(p.id)}
                      title="Xóa bản rập này"
                    >
                      {deletingId === p.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="size-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Security & Active Devices */}
        <section
          id="security"
          className="grid grid-cols-1 gap-6 lg:grid-cols-2"
        >
          {/* Active Devices */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <Laptop className="size-4 text-[#4F46E5]" />
                  Thiết bị đang đăng nhập ({sessions.length}/{user.maxDevices})
                </h2>
                <p className="text-xs text-slate-500">
                  Khi vượt quá số thiết bị cho phép, phiên cũ nhất sẽ tự động đăng xuất.
                </p>
              </div>
              {sessions.length > 1 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs text-rose-600"
                  onClick={handleKickOtherDevices}
                >
                  <LogOut className="size-3.5" />
                  Đăng xuất máy khác
                </Button>
              )}
            </div>

            <div className="space-y-2">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-[#0F172A]">
                      {s.deviceLabel}
                      {s.isCurrent && (
                        <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                          Thiết bị hiện tại
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Hoạt động gần nhất:{" "}
                      {new Date(s.lastActiveAt).toLocaleString("vi-VN")}
                      {s.ipAddress ? ` • IP: ${s.ipAddress}` : ""}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Change Password */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xs space-y-4">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                <KeyRound className="size-4 text-[#4F46E5]" />
                Đổi mật khẩu tài khoản
              </h2>
              <p className="text-xs text-slate-500">
                Đổi mật khẩu sẽ tự động đăng xuất tất cả các thiết bị khác.
              </p>
            </div>

            <form onSubmit={handleChangePassword} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="cur-pw" className="text-xs font-semibold text-slate-700">
                  Mật khẩu hiện tại
                </Label>
                <Input
                  id="cur-pw"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="new-pw" className="text-xs font-semibold text-slate-700">
                  Mật khẩu mới (tối thiểu 6 ký tự)
                </Label>
                <Input
                  id="new-pw"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-9 text-xs"
                  minLength={6}
                  required
                />
              </div>

              {pwMsg && (
                <div
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs",
                    pwMsg.type === "ok"
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-rose-200 bg-rose-50 text-rose-700"
                  )}
                >
                  {pwMsg.type === "ok" && <CheckCircle2 className="size-3.5" />}
                  <span>{pwMsg.text}</span>
                </div>
              )}

              <Button type="submit" size="sm" disabled={pwSaving}>
                {pwSaving ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Đang cập nhật...
                  </>
                ) : (
                  "Cập nhật mật khẩu"
                )}
              </Button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
