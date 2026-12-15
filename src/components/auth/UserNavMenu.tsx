"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  Crown,
  FolderOpen,
  LogOut,
  ShieldCheck,
  User,
} from "lucide-react";
import { PLAN_META } from "@/lib/auth/plans";
import { useAuth } from "./AuthProvider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface UserNavMenuProps {
  compact?: boolean;
}

export function UserNavMenu({ compact = false }: UserNavMenuProps) {
  const router = useRouter();
  const { user, loading, isPro, isAdmin, logout, openUpgradeModal } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  if (loading) {
    return (
      <div className="h-8 w-24 animate-pulse rounded-md bg-slate-100" />
    );
  }

  if (!user) {
    return (
      <div className="flex items-center gap-1.5">
        <Button
          asChild
          variant="outline"
          size="sm"
          className={cn(
            "border-[#E2E8F0] text-xs font-semibold whitespace-nowrap",
            compact ? "h-8 px-2" : "h-9 px-3"
          )}
        >
          <Link href="/login">Đăng nhập</Link>
        </Button>
        {!compact && (
          <Button
            asChild
            size="sm"
            className="h-9 px-3 text-xs font-semibold whitespace-nowrap"
          >
            <Link href="/register">Đăng ký miễn phí</Link>
          </Button>
        )}
      </div>
    );
  }

  const planMeta = PLAN_META[user.effectivePlan];

  const handleLogout = async () => {
    setOpen(false);
    await logout();
    router.refresh();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={`${user.fullName} (${isAdmin ? "Quản trị viên" : planMeta.name})`}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] transition-colors hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0",
          compact ? "h-8 px-1.5" : "h-9 px-2.5"
        )}
      >
        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-[#4F46E5]">
          {user.fullName.charAt(0).toUpperCase()}
        </span>
        <span
          className={cn(
            "truncate",
            compact
              ? "hidden min-[1680px]:inline max-w-[104px]"
              : "hidden sm:inline max-w-[110px]"
          )}
        >
          {user.fullName}
        </span>
        <span
          className={cn(
            "rounded border px-1.5 py-0.5 text-[10px] font-bold leading-none shrink-0",
            isAdmin
              ? "border-amber-300 bg-amber-50 text-amber-800"
              : planMeta.badgeClass
          )}
        >
          {isAdmin ? "ADMIN" : planMeta.shortLabel}
        </span>
        <ChevronDown className="size-3 shrink-0 text-slate-400" />
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 w-60 rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-xl z-50">
          <div className="border-b border-slate-100 px-2.5 py-2">
            <p className="truncate text-xs font-bold text-[#0F172A]">
              {user.fullName}
            </p>
            <p className="truncate text-[11px] text-slate-500">{user.email}</p>
            <div className="mt-1.5 flex items-center gap-1.5">
              <span
                className={cn(
                  "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                  planMeta.badgeClass
                )}
              >
                {planMeta.name}
              </span>
            </div>
          </div>

          <div className="py-1 space-y-0.5">
            <Link
              href="/account"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <FolderOpen className="size-3.5 text-slate-500" />
              Tài khoản &amp; Rập đã lưu
            </Link>

            {!isPro && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openUpgradeModal();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#4F46E5] hover:bg-indigo-50 cursor-pointer"
              >
                <Crown className="size-3.5" />
                Liên hệ nâng cấp gói Pro
              </button>
            )}

            {isAdmin && (
              <Link
                href="/admin"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"
              >
                <ShieldCheck className="size-3.5" />
                Trang Quản trị (/admin)
              </Link>
            )}

            <Link
              href="/account#security"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <User className="size-3.5 text-slate-500" />
              Thiết bị &amp; Bảo mật
            </Link>
          </div>

          <div className="border-t border-slate-100 pt-1">
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
            >
              <LogOut className="size-3.5" />
              Đăng xuất
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
