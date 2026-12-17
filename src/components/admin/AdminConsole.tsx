"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Download,
  FolderPlus,
  Globe,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Unlock,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import {
  formatPlanExpiry,
  getDaysRemaining,
  PLAN_META,
  type ContactSettings,
  type PlanTier,
} from "@/lib/auth/plans";
import { useAuth } from "@/components/auth/AuthProvider";
import { UserNavMenu } from "@/components/auth/UserNavMenu";
import { Logo } from "@/components/brand/Logo";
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
import { MasterTemplatesManager } from "./MasterTemplatesManager";
import { cn } from "@/lib/utils";

type AdminTab = "overview" | "requests" | "users" | "masters" | "settings";

interface OverviewStats {
  totalUsers: number;
  proActiveCount: number;
  studioActiveCount: number;
  freeCount: number;
  expiredPaidCount: number;
  expiringSoonCount: number;
  suspiciousCount: number;
  pendingRequestsCount: number;
  activeSessionsCount: number;
  exports30dCount: number;
}

interface ExpiringSoonItem {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  plan: "PRO" | "STUDIO";
  planExpiresAt: string;
  daysLeft: number;
}

interface SuspiciousUserItem {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  effectivePlan: PlanTier;
  maxDevices: number;
  activeSessions: number;
  distinctIps7d: number;
  kickedCount7d: number;
  sharingRisk: "medium" | "high";
}

interface UserSessionDetail {
  id: string;
  deviceLabel: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedReason: string | null;
  isOnline: boolean;
}

interface RecentLogItem {
  id: string;
  action: string;
  meta: Record<string, unknown> | null;
  createdAt: string;
  userEmail: string;
  userName: string;
}

interface AdminUserItem {
  id: string;
  email: string;
  phone: string | null;
  fullName: string;
  role: "USER" | "ADMIN";
  rawPlan: PlanTier;
  effectivePlan: PlanTier;
  isExpired: boolean;
  isExpiringSoon: boolean;
  planExpiresAt: string | null;
  maxDevices: number;
  isActive: boolean;
  adminNote: string | null;
  activeSessions: number;
  distinctIps7d: number;
  kickedCount7d: number;
  sharingRisk: "none" | "medium" | "high";
  savedPatternsCount: number;
  createdAt: string;
}

interface AdminUpgradeRequestItem {
  id: string;
  userId: string;
  requestedPlan: "PRO" | "STUDIO";
  requestedDurationDays: number;
  contactPhone: string | null;
  message: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  adminNote: string | null;
  handledAt: string | null;
  createdAt: string;
  userEmail: string;
  userName: string;
  userPhone: string | null;
  currentPlan: PlanTier;
  currentExpiresAt: string | null;
}

const ACTION_LABELS: Record<string, string> = {
  REGISTER: "Đăng ký tài khoản",
  LOGIN: "Đăng nhập",
  EXPORT_DXF: "Xuất AAMA .DXF",
  EXPORT_PLT: "Xuất HPGL .PLT",
  EXPORT_PDF_A0: "Xuất PDF A0",
  EXPORT_PDF_A4: "Xuất PDF A4",
  EXPORT_ZIP: "Xuất Tech Pack .ZIP",
  EXPORT_MARKER: "Xuất Giác sơ đồ",
  UPGRADE_REQUEST: "Gửi yêu cầu nâng gói",
  UPGRADE_APPROVED: "Admin kích hoạt gói",
  ADMIN_CREATE_USER: "Admin tạo tài khoản",
  ADMIN_UPDATE_USER: "Admin cập nhật tài khoản",
  ADMIN_REVOKE_DEVICE: "Admin đá 1 thiết bị",
};

const REVOKED_REASON_LABELS: Record<string, string> = {
  NEW_DEVICE_LOGIN: "Bị đá do đăng nhập máy mới",
  DEVICE_LIMIT_REDUCED: "Bị đá do giảm giới hạn thiết bị",
  ADMIN_REVOKE: "Admin đăng xuất thủ công",
  USER_LOGOUT: "Người dùng tự đăng xuất",
};

function formatZaloUrlFromPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 9) return null;
  const normalized = digits.startsWith("84") ? `0${digits.slice(2)}` : digits;
  return `https://zalo.me/${normalized}`;
}

function buildRenewalZaloText(
  fullName: string,
  planLabel: string,
  planExpiresAt: string | null
): string {
  const expiryStr = planExpiresAt ? formatPlanExpiry(planExpiresAt) : "sắp tới";
  return `Chào ${fullName}, tài khoản FormCAD (${planLabel}) của anh/chị trên formcad.vn sẽ hết hạn vào ngày ${expiryStr}. Nhắn lại Zalo này nếu anh/chị muốn gia hạn tiếp để dùng liền mạch không bị gián đoạn nhé!`;
}

export function AdminConsole() {
  const router = useRouter();
  const { user, loading, isAdmin, refresh: refreshAuth } = useAuth();

  const [tab, setTab] = useState<AdminTab>("overview");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // Overview state
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [expiringSoonList, setExpiringSoonList] = useState<ExpiringSoonItem[]>([]);
  const [suspiciousList, setSuspiciousList] = useState<SuspiciousUserItem[]>([]);
  const [recentLogs, setRecentLogs] = useState<RecentLogItem[]>([]);

  // Per-device session inspection modal state
  const [sessionsModalTarget, setSessionsModalTarget] = useState<{
    id: string;
    fullName: string;
    email: string;
    maxDevices: number;
  } | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsData, setSessionsData] = useState<UserSessionDetail[]>([]);
  const [sessionsDistinctIps, setSessionsDistinctIps] = useState(0);

  // Users state
  const [usersList, setUsersList] = useState<AdminUserItem[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [userFilter, setUserFilter] = useState<string>("ALL");

  // Requests state
  const [requestsList, setRequestsList] = useState<AdminUpgradeRequestItem[]>([]);

  // Settings state
  const [settingsForm, setSettingsForm] = useState<ContactSettings>({
    contactName: "",
    contactHotline: "",
    contactZaloUrl: "",
    upgradeInstruction: "",
  });
  const [savingSettings, setSavingSettings] = useState(false);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    password: "",
    plan: "PRO" as PlanTier,
    durationDays: 30,
    maxDevices: 1,
    adminNote: "",
  });

  // Edit user modal
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [editForm, setEditForm] = useState({
    plan: "FREE" as PlanTier,
    addDays: 0,
    maxDevices: 1,
    isActive: true,
    adminNote: "",
    resetPassword: "",
  });

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const loadAll = useCallback(async () => {
    setBusy(true);
    try {
      const [ovRes, uRes, rRes, sRes] = await Promise.all([
        fetch("/api/admin/overview", { cache: "no-store" }),
        fetch(
          `/api/admin/users?q=${encodeURIComponent(searchQ)}&filter=${encodeURIComponent(userFilter)}`,
          { cache: "no-store" }
        ),
        fetch("/api/admin/upgrade-requests", { cache: "no-store" }),
        fetch("/api/admin/settings", { cache: "no-store" }),
      ]);

      if (ovRes.ok) {
        const d = (await ovRes.json()) as {
          stats: OverviewStats;
          expiringSoonUsers?: ExpiringSoonItem[];
          suspiciousUsers?: SuspiciousUserItem[];
          recentLogs: RecentLogItem[];
        };
        setStats(d.stats);
        setExpiringSoonList(d.expiringSoonUsers ?? []);
        setSuspiciousList(d.suspiciousUsers ?? []);
        setRecentLogs(d.recentLogs ?? []);
      }
      if (uRes.ok) {
        const d = (await uRes.json()) as { users: AdminUserItem[] };
        setUsersList(d.users ?? []);
      }
      if (rRes.ok) {
        const d = (await rRes.json()) as {
          requests: AdminUpgradeRequestItem[];
        };
        setRequestsList(d.requests ?? []);
      }
      if (sRes.ok) {
        const d = (await sRes.json()) as { contact: ContactSettings };
        if (d.contact) setSettingsForm(d.contact);
      }
    } finally {
      setBusy(false);
    }
  }, [searchQ, userFilter]);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login?next=/admin");
      return;
    }
    if (!user || !isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const [ovRes, uRes, rRes, sRes] = await Promise.all([
          fetch("/api/admin/overview", { cache: "no-store" }),
          fetch(
            `/api/admin/users?q=${encodeURIComponent(searchQ)}&filter=${encodeURIComponent(userFilter)}`,
            { cache: "no-store" }
          ),
          fetch("/api/admin/upgrade-requests", { cache: "no-store" }),
          fetch("/api/admin/settings", { cache: "no-store" }),
        ]);
        if (cancelled) return;
        if (ovRes.ok) {
          const d = (await ovRes.json()) as {
            stats: OverviewStats;
            expiringSoonUsers?: ExpiringSoonItem[];
            suspiciousUsers?: SuspiciousUserItem[];
            recentLogs: RecentLogItem[];
          };
          setStats(d.stats);
          setExpiringSoonList(d.expiringSoonUsers ?? []);
          setSuspiciousList(d.suspiciousUsers ?? []);
          setRecentLogs(d.recentLogs ?? []);
        }
        if (uRes.ok) {
          const d = (await uRes.json()) as { users: AdminUserItem[] };
          setUsersList(d.users ?? []);
        }
        if (rRes.ok) {
          const d = (await rRes.json()) as {
            requests: AdminUpgradeRequestItem[];
          };
          setRequestsList(d.requests ?? []);
        }
        if (sRes.ok) {
          const d = (await sRes.json()) as { contact: ContactSettings };
          if (d.contact) setSettingsForm(d.contact);
        }
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, user, isAdmin, router, searchQ, userFilter]);

  const openEditModal = (u: AdminUserItem) => {
    setEditingUser(u);
    setEditForm({
      plan: u.rawPlan,
      addDays: 0,
      maxDevices: u.maxDevices,
      isActive: u.isActive,
      adminNote: u.adminNote ?? "",
      resetPassword: "",
    });
  };

  const handleQuickExtend = async (u: AdminUserItem, days: number, plan: PlanTier = "PRO") => {
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, addDays: days }),
    });
    if (res.ok) {
      showToast("ok", `Đã kích hoạt/gia hạn +${days} ngày (${plan}) cho ${u.fullName}.`);
      await loadAll();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      showToast("err", d.error ?? "Cập nhật thất bại.");
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    const res = await fetch(`/api/admin/users/${editingUser.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        plan: editForm.plan,
        addDays: editForm.addDays > 0 ? editForm.addDays : undefined,
        maxDevices: editForm.maxDevices,
        isActive: editForm.isActive,
        adminNote: editForm.adminNote,
        resetPassword: editForm.resetPassword.trim() || undefined,
      }),
    });
    const d = (await res.json().catch(() => ({}))) as {
      error?: string;
      kickedSessions?: number;
    };
    if (!res.ok) {
      showToast("err", d.error ?? "Lưu thay đổi thất bại.");
      return;
    }
    const kickedInfo =
      d.kickedSessions && d.kickedSessions > 0
        ? ` (đã tự động đăng xuất ${d.kickedSessions} thiết bị vượt giới hạn)`
        : "";
    setEditingUser(null);
    showToast("ok", `Đã cập nhật tài khoản ${editingUser.email}${kickedInfo}.`);
    await loadAll();
  };

  const handleRevokeUserSessions = async (u: { id: string; email: string }) => {
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revokeSessions: true }),
    });
    if (res.ok) {
      showToast("ok", `Đã đăng xuất toàn bộ thiết bị của ${u.email}.`);
      await loadAll();
      if (sessionsModalTarget?.id === u.id) {
        await openSessionsModal(sessionsModalTarget);
      }
    }
  };

  const handleCopyRenewalMessage = async (
    fullName: string,
    plan: PlanTier,
    planExpiresAt: string | null
  ) => {
    const label = PLAN_META[plan]?.name ?? plan;
    const msg = buildRenewalZaloText(fullName, label, planExpiresAt);
    try {
      await navigator.clipboard.writeText(msg);
      showToast("ok", `Đã copy tin nhắn nhắc gia hạn Zalo cho ${fullName}!`);
    } catch {
      showToast("err", "Trình duyệt chặn copy tự động, hãy thử lại.");
    }
  };

  const handleQuickExtendById = async (
    target: { id: string; fullName: string },
    days: number,
    plan: "PRO" | "STUDIO"
  ) => {
    const res = await fetch(`/api/admin/users/${target.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, addDays: days }),
    });
    if (res.ok) {
      showToast("ok", `Đã gia hạn +${days} ngày gói ${plan} cho ${target.fullName}!`);
      await loadAll();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      showToast("err", d.error ?? "Gia hạn thất bại.");
    }
  };

  const openSessionsModal = async (target: {
    id: string;
    fullName: string;
    email: string;
    maxDevices: number;
  }) => {
    setSessionsModalTarget(target);
    setSessionsLoading(true);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/sessions`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Không thể tải danh sách thiết bị.");
      const data = (await res.json()) as {
        distinctIps: number;
        sessions: UserSessionDetail[];
      };
      setSessionsDistinctIps(data.distinctIps ?? 0);
      setSessionsData(data.sessions ?? []);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "Lỗi tải phiên đăng nhập.");
    } finally {
      setSessionsLoading(false);
    }
  };

  const handleKickSingleSession = async (sessionId: string) => {
    if (!sessionsModalTarget) return;
    const res = await fetch(
      `/api/admin/users/${sessionsModalTarget.id}/sessions?sessionId=${encodeURIComponent(sessionId)}`,
      { method: "DELETE" }
    );
    if (res.ok) {
      showToast("ok", "Đã đăng xuất thiết bị khỏi hệ thống.");
      await Promise.all([openSessionsModal(sessionsModalTarget), loadAll()]);
    } else {
      showToast("err", "Đăng xuất thiết bị thất bại.");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(createForm),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      showToast("err", d.error ?? "Tạo tài khoản thất bại.");
      return;
    }
    setCreateOpen(false);
    setCreateForm({
      fullName: "",
      email: "",
      phone: "",
      password: "",
      plan: "PRO",
      durationDays: 30,
      maxDevices: 1,
      adminNote: "",
    });
    showToast("ok", "Đã tạo tài khoản mới thành công!");
    await loadAll();
  };

  const handleRequestAction = async (
    reqItem: AdminUpgradeRequestItem,
    action: "APPROVE" | "REJECT",
    durationDays?: number,
    plan?: "PRO" | "STUDIO"
  ) => {
    const res = await fetch(`/api/admin/upgrade-requests/${reqItem.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        plan: plan ?? reqItem.requestedPlan,
        durationDays: durationDays ?? reqItem.requestedDurationDays,
      }),
    });
    if (res.ok) {
      showToast(
        "ok",
        action === "APPROVE"
          ? `Đã duyệt & kích hoạt gói ${plan ?? reqItem.requestedPlan} cho ${reqItem.userName}!`
          : `Đã đóng yêu cầu của ${reqItem.userName}.`
      );
      await loadAll();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      showToast("err", d.error ?? "Xử lý yêu cầu thất bại.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settingsForm),
      });
      if (res.ok) {
        showToast("ok", "Đã lưu cấu hình thông tin liên hệ nâng cấp!");
        await refreshAuth();
      } else {
        showToast("err", "Không thể lưu cấu hình.");
      }
    } finally {
      setSavingSettings(false);
    }
  };

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
        <Loader2 className="mr-2 size-4 animate-spin" />
        Đang kiểm tra quyền quản trị...
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 p-6 text-center space-y-4">
        <div className="flex size-12 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600">
          <ShieldAlert className="size-6" />
        </div>
        <h1 className="text-lg font-bold text-[#0F172A]">
          Khu vực dành riêng cho Quản trị viên
        </h1>
        <p className="max-w-sm text-xs text-slate-600">
          Tài khoản <span className="font-semibold">{user.email}</span> không có
          quyền truy cập trang quản trị FormCAD.
        </p>
        <Button asChild size="sm">
          <Link href="/studio">Quay lại Studio CAD</Link>
        </Button>
      </div>
    );
  }

  const pendingRequests = requestsList.filter((r) => r.status === "PENDING");

  return (
    <div className="min-h-screen bg-slate-50/70 text-[#0F172A] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Logo compact href="/" />
            <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
              ADMIN CONSOLE
            </span>
            <Link
              href="/studio"
              className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-[#4F46E5]"
            >
              <ArrowLeft className="size-3.5" />
              Về Studio
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs"
              onClick={() => void loadAll()}
              disabled={busy}
            >
              <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
              <span className="hidden sm:inline">Làm mới</span>
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => setCreateOpen(true)}
            >
              <UserPlus className="size-3.5" />
              Tạo tài khoản khách
            </Button>
            <UserNavMenu compact />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {toast && (
          <div
            className={cn(
              "flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-sm",
              toast.type === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                : "border-rose-200 bg-rose-50 text-rose-800"
            )}
          >
            {toast.type === "ok" ? (
              <CheckCircle2 className="size-4 text-emerald-600" />
            ) : (
              <XCircle className="size-4 text-rose-600" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {/* Tab Navigation */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-3">
          {(
            [
              { id: "overview", label: "Tổng quan", icon: Activity, count: null },
              {
                id: "requests",
                label: "Yêu cầu nâng cấp",
                icon: BellRing,
                count: pendingRequests.length,
              },
              {
                id: "users",
                label: "Quản lý Tài khoản",
                icon: Users,
                count: usersList.length,
              },
              {
                id: "masters",
                label: "Kho Rập Gốc (Nạp Mẫu)",
                icon: FolderPlus,
                count: null,
              },
              {
                id: "settings",
                label: "Cấu hình Liên hệ",
                icon: Settings,
                count: null,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer",
                  active
                    ? "bg-[#4F46E5] text-white shadow-xs"
                    : "border border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50"
                )}
              >
                <Icon className="size-3.5" />
                <span>{item.label}</span>
                {item.count !== null && item.count > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.2 text-[10px] font-bold",
                      active
                        ? "bg-white/20 text-white"
                        : item.id === "requests"
                          ? "bg-rose-100 text-rose-700"
                          : "bg-slate-100 text-slate-600"
                    )}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* TAB 1: OVERVIEW */}
        {tab === "overview" && stats && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
                <p className="text-xs font-medium text-slate-500">
                  Tổng tài khoản khách
                </p>
                <p className="mt-1.5 font-mono text-2xl font-bold text-[#0F172A]">
                  {stats.totalUsers}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Cơ bản: {stats.freeCount} • Hết hạn: {stats.expiredPaidCount}
                </p>
              </div>

              <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-2xs">
                <p className="text-xs font-medium text-[#4F46E5]">
                  Đang hoạt động Pro / Studio
                </p>
                <p className="mt-1.5 font-mono text-2xl font-bold text-[#4F46E5]">
                  {stats.proActiveCount + stats.studioActiveCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-600">
                  Pro: {stats.proActiveCount} • Studio: {stats.studioActiveCount} • Sắp hết hạn (≤7d):{" "}
                  <strong>{stats.expiringSoonCount}</strong>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setTab("requests")}
                className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-left shadow-2xs transition-colors hover:bg-amber-50 cursor-pointer"
              >
                <p className="text-xs font-medium text-amber-800">
                  Yêu cầu nâng cấp chờ duyệt
                </p>
                <p className="mt-1.5 font-mono text-2xl font-bold text-amber-900">
                  {stats.pendingRequestsCount}
                </p>
                <p className="mt-1 text-[11px] text-amber-700">
                  Bấm để duyệt &amp; kích hoạt ngay →
                </p>
              </button>

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
                <p className="text-xs font-medium text-slate-500">
                  Lượt xuất file (30 ngày)
                </p>
                <p className="mt-1.5 font-mono text-2xl font-bold text-emerald-700">
                  {stats.exports30dCount}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Phiên đang online: <strong>{stats.activeSessionsCount}</strong>
                  {stats.suspiciousCount > 0 && (
                    <>
                      {" "}•{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setUserFilter("SUSPICIOUS");
                          setTab("users");
                        }}
                        className="font-bold text-rose-600 underline cursor-pointer"
                      >
                        {stats.suspiciousCount} nghi share
                      </button>
                    </>
                  )}
                </p>
              </div>
            </div>

            {/* Actionable Radars: Expiring Soon (<=7d) & Anti-Sharing Alerts */}
            {(expiringSoonList.length > 0 || suspiciousList.length > 0) && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Radar 1: Expiring Soon <= 7 days */}
                <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
                      <Clock className="size-4 text-amber-600" />
                      Radar sắp hết hạn (≤ 7 ngày)
                      <Badge className="bg-amber-100 text-amber-800 border border-amber-300 text-[10px]">
                        {expiringSoonList.length}
                      </Badge>
                    </h2>
                    {expiringSoonList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setUserFilter("EXPIRING");
                          setTab("users");
                        }}
                        className="text-[11px] font-semibold text-[#4F46E5] hover:underline cursor-pointer"
                      >
                        Xem tất cả →
                      </button>
                    )}
                  </div>

                  {expiringSoonList.length === 0 ? (
                    <p className="py-4 text-center text-xs text-slate-400">
                      Không có tài khoản Pro/Studio nào sắp hết hạn trong 7 ngày tới.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {expiringSoonList.slice(0, 6).map((item) => {
                        const zaloUrl = formatZaloUrlFromPhone(item.phone);
                        return (
                          <div
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-[#0F172A] truncate">
                                  {item.fullName}
                                </span>
                                <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800">
                                  Còn {item.daysLeft}d
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {item.plan} • Hạn {formatPlanExpiry(item.planExpiresAt)}
                                {item.phone ? ` • ${item.phone}` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 gap-1 px-2 text-[11px]"
                                onClick={() =>
                                  handleCopyRenewalMessage(
                                    item.fullName,
                                    item.plan,
                                    item.planExpiresAt
                                  )
                                }
                                title="Copy tin nhắn nhắc gia hạn gửi Zalo"
                              >
                                <Copy className="size-3 text-[#4F46E5]" />
                                Copy nhắc
                              </Button>
                              {zaloUrl && (
                                <Button
                                  asChild
                                  variant="outline"
                                  size="sm"
                                  className="h-7 gap-1 px-2 text-[11px] border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100"
                                >
                                  <a href={zaloUrl} target="_blank" rel="noreferrer">
                                    <MessageCircle className="size-3" />
                                    Zalo
                                  </a>
                                </Button>
                              )}
                              <Button
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                onClick={() =>
                                  handleQuickExtendById(item, 30, item.plan)
                                }
                              >
                                +30d
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Radar 2: Anti-Sharing Risk Monitor */}
                <div className="rounded-2xl border border-rose-200 bg-white p-4 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="flex items-center gap-1.5 text-sm font-bold text-rose-900">
                      <AlertTriangle className="size-4 text-rose-600" />
                      Cảnh báo nghi share tài khoản (7 ngày)
                      <Badge className="bg-rose-100 text-rose-800 border border-rose-300 text-[10px]">
                        {suspiciousList.length}
                      </Badge>
                    </h2>
                    {suspiciousList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setUserFilter("SUSPICIOUS");
                          setTab("users");
                        }}
                        className="text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
                      >
                        Lọc danh sách →
                      </button>
                    )}
                  </div>

                  {suspiciousList.length === 0 ? (
                    <p className="py-4 text-center text-xs text-emerald-700">
                      Tuyệt vời! Chưa phát hiện tài khoản nào bất thường về IP hoặc đá thiết bị trong 7 ngày qua.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {suspiciousList.slice(0, 6).map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[#0F172A] truncate">
                                {item.fullName}
                              </span>
                              <span
                                className={cn(
                                  "rounded border px-1.5 py-0.5 text-[10px] font-bold",
                                  item.sharingRisk === "high"
                                    ? "border-rose-300 bg-rose-50 text-rose-700"
                                    : "border-amber-300 bg-amber-50 text-amber-800"
                                )}
                              >
                                {item.sharingRisk === "high" ? "Nguy cơ cao" : "Theo dõi"}
                              </span>
                            </div>
                            <p className="font-mono text-[11px] text-slate-500">
                              {item.distinctIps7d} IP khác nhau • {item.kickedCount7d} lần đá máy • {item.activeSessions}/{item.maxDevices} online
                            </p>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px] border-rose-200 text-rose-700 hover:bg-rose-50 shrink-0"
                            onClick={() =>
                              openSessionsModal({
                                id: item.id,
                                fullName: item.fullName,
                                email: item.email,
                                maxDevices: item.maxDevices,
                              })
                            }
                          >
                            <Laptop className="size-3" />
                            Xem IP &amp; Đá máy
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Recent Usage Logs */}
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
                  <Download className="size-4 text-[#4F46E5]" />
                  Nhật ký hoạt động gần đây
                </h2>
                <span className="text-[11px] text-slate-400">
                  30 sự kiện mới nhất
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] text-slate-500">
                      <th className="pb-2 pr-4 font-semibold">Thời gian</th>
                      <th className="pb-2 pr-4 font-semibold">Tài khoản</th>
                      <th className="pb-2 pr-4 font-semibold">Hoạt động</th>
                      <th className="pb-2 font-semibold">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-2 pr-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {new Date(l.createdAt).toLocaleString("vi-VN")}
                        </td>
                        <td className="py-2 pr-4">
                          <span className="font-semibold text-[#0F172A]">
                            {l.userName}
                          </span>{" "}
                          <span className="text-slate-400">({l.userEmail})</span>
                        </td>
                        <td className="py-2 pr-4">
                          <Badge variant="secondary" className="text-[10px]">
                            {ACTION_LABELS[l.action] ?? l.action}
                          </Badge>
                        </td>
                        <td className="py-2 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                          {l.meta ? JSON.stringify(l.meta) : "—"}
                        </td>
                      </tr>
                    ))}
                    {recentLogs.length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-6 text-center text-slate-400"
                        >
                          Chưa có nhật ký hoạt động nào.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: UPGRADE REQUESTS */}
        {tab === "requests" && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  Danh sách yêu cầu nâng cấp từ người dùng
                </h2>
                <p className="text-xs text-slate-500">
                  Sau khi liên hệ khách hàng qua Zalo / SĐT và xác nhận xong,
                  bấm <strong>Duyệt &amp; Kích hoạt</strong> để mở khóa gói Pro
                  hoặc Studio ngay lập tức.
                </p>
              </div>

              {requestsList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                  Chưa có yêu cầu nâng cấp nào.
                </div>
              ) : (
                <div className="space-y-3">
                  {requestsList.map((r) => (
                    <div
                      key={r.id}
                      className={cn(
                        "rounded-xl border p-4",
                        r.status === "PENDING"
                          ? "border-amber-200 bg-amber-50/40"
                          : "border-slate-200 bg-white"
                      )}
                    >
                      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#0F172A]">
                              {r.userName}
                            </span>
                            <span className="text-xs text-slate-500">
                              ({r.userEmail})
                            </span>
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[10px] font-bold",
                                r.requestedPlan === "STUDIO"
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                  : "border-indigo-300 bg-indigo-50 text-[#4F46E5]"
                              )}
                            >
                              Yêu cầu: {r.requestedPlan} ·{" "}
                              {Math.round(r.requestedDurationDays / 30)} tháng (
                              {r.requestedDurationDays} ngày)
                            </Badge>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10px] font-bold",
                                r.status === "PENDING"
                                  ? "bg-amber-200 text-amber-900"
                                  : r.status === "APPROVED"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-slate-200 text-slate-700"
                              )}
                            >
                              {r.status === "PENDING"
                                ? "Chờ duyệt"
                                : r.status === "APPROVED"
                                  ? "Đã kích hoạt"
                                  : "Đã từ chối"}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700">
                            SĐT / Zalo liên hệ:{" "}
                            <strong className="font-mono">
                              {r.contactPhone || r.userPhone || "Chưa nhập"}
                            </strong>{" "}
                            • Gửi lúc:{" "}
                            {new Date(r.createdAt).toLocaleString("vi-VN")}
                          </p>
                          {r.message && (
                            <p className="text-xs text-slate-600 italic">
                              &ldquo;{r.message}&rdquo;
                            </p>
                          )}
                        </div>

                        {r.status === "PENDING" && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <Button
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() =>
                                handleRequestAction(
                                  r,
                                  "APPROVE",
                                  r.requestedDurationDays,
                                  r.requestedPlan
                                )
                              }
                            >
                              <CheckCircle2 className="size-3.5" />
                              Duyệt &amp; Kích hoạt ({r.requestedDurationDays}d)
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() =>
                                handleRequestAction(r, "APPROVE", 30, "PRO")
                              }
                            >
                              +30d Pro
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs text-rose-600 hover:bg-rose-50"
                              onClick={() => handleRequestAction(r, "REJECT")}
                            >
                              <XCircle className="size-3.5" />
                              Từ chối
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: USERS MANAGEMENT */}
        {tab === "users" && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1 max-w-md">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-slate-400" />
                <Input
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Tìm theo tên, email, SĐT hoặc ghi chú nội bộ..."
                  className="h-9 pl-8 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "ALL", label: "Tất cả" },
                  { id: "PRO", label: "Pro" },
                  { id: "STUDIO", label: "Studio" },
                  { id: "EXPIRING", label: "Sắp hết hạn ≤7d" },
                  { id: "SUSPICIOUS", label: "Nghi share" },
                  { id: "FREE", label: "Cơ bản" },
                  { id: "EXPIRED", label: "Hết hạn" },
                  { id: "LOCKED", label: "Đang khóa" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setUserFilter(f.id)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                      userFilter === f.id
                        ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                    <th className="pb-2.5 pr-3 font-semibold">Khách hàng</th>
                    <th className="pb-2.5 pr-3 font-semibold">Gói &amp; Hạn dùng</th>
                    <th className="pb-2.5 pr-3 font-semibold">Thiết bị / Rập</th>
                    <th className="pb-2.5 pr-3 font-semibold">Ghi chú nội bộ</th>
                    <th className="pb-2.5 text-right font-semibold">Thao tác nhanh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersList.map((u) => {
                    const meta = PLAN_META[u.effectivePlan];
                    const daysLeft = getDaysRemaining(u.planExpiresAt);
                    const zaloUrl = formatZaloUrlFromPhone(u.phone);
                    const targetPlan: "PRO" | "STUDIO" =
                      u.effectivePlan === "STUDIO" ? "STUDIO" : "PRO";
                    return (
                      <tr
                        key={u.id}
                        className={cn(
                          !u.isActive && "bg-rose-50/40 opacity-80",
                          u.isActive && u.sharingRisk === "high" && "bg-rose-50/25"
                        )}
                      >
                        <td className="py-3 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[#0F172A]">
                              {u.fullName}
                            </span>
                            {u.role === "ADMIN" && (
                              <Badge className="bg-amber-500 text-[9px]">
                                ADMIN
                              </Badge>
                            )}
                            {!u.isActive && (
                              <Badge
                                variant="outline"
                                className="border-rose-300 bg-rose-50 text-[9px] text-rose-700"
                              >
                                Đã khóa
                              </Badge>
                            )}
                            {u.sharingRisk !== "none" && (
                              <button
                                type="button"
                                onClick={() =>
                                  openSessionsModal({
                                    id: u.id,
                                    fullName: u.fullName,
                                    email: u.email,
                                    maxDevices: u.maxDevices,
                                  })
                                }
                                className={cn(
                                  "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-bold cursor-pointer",
                                  u.sharingRisk === "high"
                                    ? "border-rose-300 bg-rose-50 text-rose-700"
                                    : "border-amber-300 bg-amber-50 text-amber-800"
                                )}
                                title="Bấm xem chi tiết các IP & thiết bị đăng nhập"
                              >
                                <AlertTriangle className="size-2.5" />
                                {u.sharingRisk === "high" ? "Nghi share cao" : "Cảnh báo share"} ({u.distinctIps7d} IP / {u.kickedCount7d} đá)
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500">{u.email}</p>
                          {u.phone && (
                            <p className="font-mono text-[11px] text-slate-600">
                              {u.phone}
                            </p>
                          )}
                        </td>

                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "rounded border px-1.5 py-0.5 text-[10px] font-bold",
                                meta.badgeClass
                              )}
                            >
                              {meta.shortLabel}
                            </span>
                            {u.isExpired && (
                              <span className="text-[10px] font-semibold text-rose-600">
                                (Hết hạn)
                              </span>
                            )}
                            {u.isExpiringSoon && (
                              <span className="rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[9.5px] font-bold text-amber-800">
                                Sắp hết hạn
                              </span>
                            )}
                          </div>
                          <p className="mt-1 flex items-center gap-1 text-[11px] text-slate-600">
                            <Clock className="size-3 text-slate-400" />
                            {u.planExpiresAt
                              ? formatPlanExpiry(u.planExpiresAt)
                              : u.effectivePlan === "FREE"
                                ? "Miễn phí"
                                : "Vĩnh viễn"}
                            {daysLeft !== null &&
                              daysLeft > 0 &&
                              u.effectivePlan !== "FREE" && (
                                <span
                                  className={cn(
                                    "font-mono text-[10px] font-bold",
                                    daysLeft <= 7 ? "text-amber-700" : "text-[#4F46E5]"
                                  )}
                                >
                                  ({daysLeft}d)
                                </span>
                              )}
                          </p>
                        </td>

                        <td className="py-3 pr-3 font-mono text-[11px] text-slate-600">
                          <button
                            type="button"
                            onClick={() =>
                              openSessionsModal({
                                id: u.id,
                                fullName: u.fullName,
                                email: u.email,
                                maxDevices: u.maxDevices,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-[#4F46E5] cursor-pointer"
                            title="Xem chi tiết thiết bị, địa chỉ IP và đá từng máy"
                          >
                            <Laptop className="size-3" />
                            {u.activeSessions}/{u.maxDevices} máy
                          </button>
                          <div className="mt-1 text-slate-400">
                            {u.savedPatternsCount} rập Cloud
                          </div>
                        </td>

                        <td className="py-3 pr-3 max-w-[190px] truncate text-[11px] text-slate-600">
                          {u.adminNote || "—"}
                        </td>

                        <td className="py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1">
                            {zaloUrl && (
                              <Button
                                asChild
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-[11px] border-sky-200 bg-sky-50/70 text-sky-700 hover:bg-sky-100"
                                title={`Mở Zalo khách (${u.phone})`}
                              >
                                <a href={zaloUrl} target="_blank" rel="noreferrer">
                                  <MessageCircle className="size-3" />
                                  Zalo
                                </a>
                              </Button>
                            )}
                            {u.role !== "ADMIN" && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                onClick={() =>
                                  handleCopyRenewalMessage(
                                    u.fullName,
                                    u.effectivePlan,
                                    u.planExpiresAt
                                  )
                                }
                                title="Copy tin nhắn nhắc gia hạn Zalo 1 chạm"
                              >
                                <Copy className="size-3 text-[#4F46E5]" />
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px] border-indigo-200 text-[#4F46E5] hover:bg-indigo-50"
                              onClick={() => handleQuickExtend(u, 30, targetPlan)}
                              title={`Cộng nhanh +30 ngày gói ${targetPlan}`}
                            >
                              +30d
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px] border-indigo-200 text-[#4F46E5] hover:bg-indigo-50"
                              onClick={() => handleQuickExtend(u, 90, targetPlan)}
                              title={`Cộng nhanh +90 ngày gói ${targetPlan}`}
                            >
                              +90d
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => openEditModal(u)}
                            >
                              <Sliders className="size-3" />
                              Sửa
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {usersList.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-8 text-center text-slate-400"
                      >
                        Không tìm thấy tài khoản nào khớp bộ lọc.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 4: MASTER PATTERN LIBRARY PORTAL */}
        {tab === "masters" && <MasterTemplatesManager onToast={showToast} />}

        {/* TAB 5: CONTACT SETTINGS */}
        {tab === "settings" && (
          <div className="max-w-2xl rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xs space-y-5">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-[#0F172A]">
                <Settings className="size-4.5 text-[#4F46E5]" />
                Cấu hình thông tin Liên hệ nâng cấp gói
              </h2>
              <p className="text-xs text-slate-500">
                Thông tin này hiển thị cho khách hàng khi họ bấm &ldquo;Liên hệ
                để nâng cấp gói&rdquo; trên trang web và trong Studio CAD.
              </p>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">
                  Tên bộ phận / Người hỗ trợ
                </Label>
                <Input
                  value={settingsForm.contactName}
                  onChange={(e) =>
                    setSettingsForm((s) => ({ ...s, contactName: e.target.value }))
                  }
                  placeholder="VD: Đội ngũ hỗ trợ FormCAD — Mr. Tùng"
                  className="h-9 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-700">
                    Số điện thoại / Zalo hiển thị
                  </Label>
                  <Input
                    value={settingsForm.contactHotline}
                    onChange={(e) =>
                      setSettingsForm((s) => ({
                        ...s,
                        contactHotline: e.target.value,
                      }))
                    }
                    placeholder="VD: 09xx xxx xxx"
                    className="h-9 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-700">
                    Đường dẫn Zalo trực tiếp
                  </Label>
                  <Input
                    value={settingsForm.contactZaloUrl}
                    onChange={(e) =>
                      setSettingsForm((s) => ({
                        ...s,
                        contactZaloUrl: e.target.value,
                      }))
                    }
                    placeholder="VD: https://zalo.me/09xxxxxxxx"
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold text-slate-700">
                  Lời hướng dẫn hiển thị trong hộp thoại nâng cấp
                </Label>
                <textarea
                  value={settingsForm.upgradeInstruction}
                  onChange={(e) =>
                    setSettingsForm((s) => ({
                      ...s,
                      upgradeInstruction: e.target.value,
                    }))
                  }
                  rows={3}
                  className="w-full rounded-md border border-[#E2E8F0] px-3 py-2 text-xs focus:border-[#4F46E5] focus:outline-none"
                />
              </div>

              <Button type="submit" size="sm" disabled={savingSettings}>
                {savingSettings ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Đang lưu...
                  </>
                ) : (
                  <>
                    <Save className="size-3.5" />
                    Lưu cấu hình liên hệ
                  </>
                )}
              </Button>
            </form>
          </div>
        )}
      </main>

      {/* MODAL 1: ADMIN CREATE USER */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <UserPlus className="size-4.5 text-[#4F46E5]" />
              Tạo tài khoản mới cho khách hàng
            </DialogTitle>
            <DialogDescription className="text-xs">
              Tạo sẵn tài khoản và kích hoạt gói ngay để gửi thông tin đăng nhập
              cho khách qua Zalo.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateUser} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Họ tên / Xưởng</Label>
                <Input
                  value={createForm.fullName}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, fullName: e.target.value }))
                  }
                  className="h-9 text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">SĐT / Zalo</Label>
                <Input
                  value={createForm.phone}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, phone: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Email đăng nhập</Label>
                <Input
                  type="email"
                  value={createForm.email}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, email: e.target.value }))
                  }
                  className="h-9 text-xs"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Mật khẩu khởi tạo</Label>
                <Input
                  value={createForm.password}
                  onChange={(e) =>
                    setCreateForm((f) => ({ ...f, password: e.target.value }))
                  }
                  placeholder="Tối thiểu 6 ký tự"
                  className="h-9 text-xs font-mono"
                  minLength={6}
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Gói dịch vụ</Label>
                <select
                  value={createForm.plan}
                  onChange={(e) => {
                    const nextPlan = e.target.value as PlanTier;
                    setCreateForm((f) => ({
                      ...f,
                      plan: nextPlan,
                      maxDevices: nextPlan === "STUDIO" ? 3 : 1,
                    }));
                  }}
                  className="h-9 w-full rounded-md border border-[#E2E8F0] bg-white px-2 text-xs font-semibold"
                >
                  <option value="FREE">Cơ bản (Free)</option>
                  <option value="PRO">Chuyên nghiệp (Pro)</option>
                  <option value="STUDIO">Xưởng (Studio)</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Số ngày dùng</Label>
                <Input
                  type="number"
                  min={0}
                  max={3650}
                  value={createForm.durationDays}
                  onChange={(e) =>
                    setCreateForm((f) => ({
                      ...f,
                      durationDays: Number(e.target.value),
                    }))
                  }
                  className="h-9 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Số thiết bị</Label>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  value={createForm.maxDevices}
                  onChange={(e) =>
                    setCreateForm((f) => ({
                      ...f,
                      maxDevices: Number(e.target.value),
                    }))
                  }
                  className="h-9 text-xs font-mono"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-semibold">Ghi chú nội bộ (chỉ Admin thấy)</Label>
              <Input
                value={createForm.adminNote}
                onChange={(e) =>
                  setCreateForm((f) => ({ ...f, adminNote: e.target.value }))
                }
                placeholder="VD: Khách anh Tùng giới thiệu — gói 3 tháng"
                className="h-9 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateOpen(false)}
              >
                Hủy
              </Button>
              <Button type="submit" size="sm">
                <ShieldCheck className="size-3.5" />
                Tạo tài khoản ngay
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* MODAL 2: ADMIN EDIT USER */}
      <Dialog
        open={Boolean(editingUser)}
        onOpenChange={(open) => !open && setEditingUser(null)}
      >
        <DialogContent className="max-w-lg">
          {editingUser && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <Crown className="size-4.5 text-[#4F46E5]" />
                  Quản lý tài khoản: {editingUser.fullName}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {editingUser.email}
                  {editingUser.phone ? ` • ${editingUser.phone}` : ""}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveUserEdit} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">Gói dịch vụ</Label>
                    <select
                      value={editForm.plan}
                      onChange={(e) =>
                        setEditForm((f) => ({
                          ...f,
                          plan: e.target.value as PlanTier,
                        }))
                      }
                      className="h-9 w-full rounded-md border border-[#E2E8F0] bg-white px-2 text-xs font-semibold"
                    >
                      <option value="FREE">Cơ bản (Free)</option>
                      <option value="PRO">Chuyên nghiệp (Pro)</option>
                      <option value="STUDIO">Xưởng (Studio)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-semibold">
                      Số thiết bị tối đa cùng lúc
                    </Label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      value={editForm.maxDevices}
                      onChange={(e) =>
                        setEditForm((f) => ({
                          ...f,
                          maxDevices: Number(e.target.value),
                        }))
                      }
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold">
                    Cộng thêm thời hạn sử dụng (hiện tại:{" "}
                    {editingUser.planExpiresAt
                      ? formatPlanExpiry(editingUser.planExpiresAt)
                      : "Chưa có hạn"}
                    )
                  </Label>
                  <div className="flex flex-wrap gap-1.5">
                    {[0, 7, 30, 90, 180, 365].map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() =>
                          setEditForm((f) => ({ ...f, addDays: days }))
                        }
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-xs font-semibold cursor-pointer",
                          editForm.addDays === days
                            ? "border-[#4F46E5] bg-indigo-50 text-[#4F46E5]"
                            : "border-slate-200 bg-white text-slate-700"
                        )}
                      >
                        {days === 0 ? "Giữ nguyên" : `+${days} ngày`}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">
                    Ghi chú nội bộ (chỉ Admin xem)
                  </Label>
                  <Input
                    value={editForm.adminNote}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, adminNote: e.target.value }))
                    }
                    className="h-9 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="flex items-center gap-1.5 text-xs font-semibold">
                    <KeyRound className="size-3.5 text-slate-400" />
                    Đặt lại mật khẩu mới (để trống nếu không đổi)
                  </Label>
                  <Input
                    value={editForm.resetPassword}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        resetPassword: e.target.value,
                      }))
                    }
                    placeholder="Nhập mật khẩu mới tối thiểu 6 ký tự..."
                    className="h-9 text-xs font-mono"
                  />
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <div className="text-xs">
                    <p className="font-semibold text-[#0F172A]">
                      Trạng thái tài khoản
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {editForm.isActive
                        ? "Đang hoạt động bình thường"
                        : "Đang tạm khóa (không thể đăng nhập)"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(
                      "h-8 text-xs",
                      editForm.isActive
                        ? "border-rose-200 text-rose-700 hover:bg-rose-50"
                        : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                    )}
                    onClick={() =>
                      setEditForm((f) => ({ ...f, isActive: !f.isActive }))
                    }
                  >
                    {editForm.isActive ? (
                      <>
                        <Lock className="size-3.5" />
                        Khóa tài khoản
                      </>
                    ) : (
                      <>
                        <Unlock className="size-3.5" />
                        Mở khóa
                      </>
                    )}
                  </Button>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingUser(null)}
                  >
                    Hủy
                  </Button>
                  <Button type="submit" size="sm">
                    <Save className="size-3.5" />
                    Lưu thay đổi
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* MODAL 3: PER-DEVICE SESSION INSPECTOR & ANTI-SHARING KICK */}
      <Dialog
        open={Boolean(sessionsModalTarget)}
        onOpenChange={(v) => {
          if (!v) setSessionsModalTarget(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          {sessionsModalTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <Laptop className="size-4.5 text-[#4F46E5]" />
                  Thiết bị &amp; Phiên đăng nhập: {sessionsModalTarget.fullName}
                </DialogTitle>
                <DialogDescription className="text-xs">
                  {sessionsModalTarget.email} • Giới hạn hiện tại:{" "}
                  <strong>{sessionsModalTarget.maxDevices} thiết bị</strong> •{" "}
                  <strong>{sessionsDistinctIps} địa chỉ IP</strong> trong 14 ngày gần nhất
                </DialogDescription>
              </DialogHeader>

              <div className="max-h-[420px] overflow-y-auto space-y-2 py-1">
                {sessionsLoading ? (
                  <div className="flex items-center justify-center py-10 text-xs text-slate-500">
                    <Loader2 className="mr-2 size-4 animate-spin" />
                    Đang tải danh sách thiết bị...
                  </div>
                ) : sessionsData.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-400">
                    Chưa có phiên đăng nhập nào trong 14 ngày gần nhất.
                  </p>
                ) : (
                  sessionsData.map((s) => (
                    <div
                      key={s.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs",
                        s.isOnline
                          ? "border-emerald-200 bg-emerald-50/40"
                          : "border-slate-200 bg-slate-50/60 opacity-80"
                      )}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[#0F172A]">
                            {s.deviceLabel}
                          </span>
                          {s.isOnline ? (
                            <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[9.5px] font-bold text-white">
                              Đang online
                            </span>
                          ) : (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600">
                              {s.revokedReason
                                ? REVOKED_REASON_LABELS[s.revokedReason] ?? s.revokedReason
                                : "Hết hạn"}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1 text-slate-700 font-semibold">
                            <Globe className="size-3 text-[#4F46E5]" />
                            IP: {s.ipAddress}
                          </span>
                          <span>
                            Online cuối:{" "}
                            {new Date(s.lastActiveAt).toLocaleString("vi-VN")}
                          </span>
                        </div>
                      </div>

                      {s.isOnline && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 gap-1 px-2.5 text-[11px] border-rose-200 text-rose-700 hover:bg-rose-50 shrink-0"
                          onClick={() => handleKickSingleSession(s.id)}
                        >
                          <LogOut className="size-3" />
                          Đá máy này
                        </Button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1 text-xs border-rose-200 text-rose-700 hover:bg-rose-50"
                  onClick={() =>
                    handleRevokeUserSessions({
                      id: sessionsModalTarget.id,
                      email: sessionsModalTarget.email,
                    })
                  }
                >
                  <LogOut className="size-3.5" />
                  Đăng xuất toàn bộ thiết bị
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setSessionsModalTarget(null)}
                >
                  Đóng
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
