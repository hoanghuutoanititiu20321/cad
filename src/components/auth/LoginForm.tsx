"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ArrowRight, Loader2, LogIn } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useAuth();

  const nextUrl = searchParams.get("next") || "/studio";
  const reason = searchParams.get("reason");

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const data = (await res.json()) as {
        error?: string;
        user?: { role: string };
      };
      if (!res.ok) {
        setError(data.error ?? "Đăng nhập không thành công.");
        return;
      }
      await refresh();
      const target =
        nextUrl.startsWith("/") && !nextUrl.startsWith("//")
          ? nextUrl
          : "/studio";
      router.push(target);
      router.refresh();
    } catch {
      setError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50/70 px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <Logo href="/" />
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A] pt-2">
            Đăng nhập tài khoản FormCAD
          </h1>
          <p className="text-xs text-slate-500">
            Đồng bộ thư viện rập Cloud và mở khóa quyền truy cập Studio CAD
          </p>
        </div>

        {reason === "kicked" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>
              Tài khoản của bạn vừa được đăng nhập trên thiết bị khác. Đăng nhập
              lại tại đây sẽ tự động kết thúc phiên ở thiết bị cũ.
            </span>
          </div>
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-id" className="text-xs font-semibold text-slate-700">
                Email hoặc Số điện thoại
              </Label>
              <Input
                id="login-id"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="email@example.com hoặc 09xx..."
                className="h-10 text-sm"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-pw" className="text-xs font-semibold text-slate-700">
                Mật khẩu
              </Label>
              <Input
                id="login-pw"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu của bạn"
                className="h-10 text-sm"
                required
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Đang đăng nhập...
                </>
              ) : (
                <>
                  <LogIn className="size-4" />
                  Đăng nhập
                  <ArrowRight className="size-4" />
                </>
              )}
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
            Chưa có tài khoản FormCAD?{" "}
            <Link
              href={`/register?next=${encodeURIComponent(nextUrl)}`}
              className="font-semibold text-[#4F46E5] hover:underline"
            >
              Đăng ký miễn phí ngay
            </Link>
          </div>
        </div>

        <p className="text-center text-[11px] text-slate-400">
          <Link href="/studio" className="hover:text-slate-600 underline-offset-2 hover:underline">
            Hoặc tiếp tục trải nghiệm Studio ở chế độ khách
          </Link>
        </p>
      </div>
    </div>
  );
}
