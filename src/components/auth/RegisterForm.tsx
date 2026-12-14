"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useAuth();

  const nextUrl = searchParams.get("next") || "/studio";

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, email, phone, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Đăng ký không thành công.");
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
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50/70 px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center space-y-2">
          <Logo href="/" />
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A] pt-2">
            Tạo tài khoản FormCAD miễn phí
          </h1>
          <p className="text-xs text-slate-500">
            Trải nghiệm dựng rập 2D/3D và lưu bản mẫu trên Cloud miễn phí
          </p>
        </div>

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="reg-name" className="text-xs font-semibold text-slate-700">
                Họ và tên / Tên xưởng
              </Label>
              <Input
                id="reg-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="VD: Nguyễn Văn An"
                className="h-10 text-sm"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-email" className="text-xs font-semibold text-slate-700">
                Email
              </Label>
              <Input
                id="reg-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@example.com"
                className="h-10 text-sm"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="reg-phone" className="text-xs font-semibold text-slate-700">
                Số điện thoại / Zalo (khuyên nhập để hỗ trợ nhanh)
              </Label>
              <Input
                id="reg-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09xx xxx xxx"
                className="h-10 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="reg-pw" className="text-xs font-semibold text-slate-700">
                  Mật khẩu
                </Label>
                <Input
                  id="reg-pw"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự"
                  className="h-10 text-sm"
                  minLength={6}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reg-pw2" className="text-xs font-semibold text-slate-700">
                  Nhập lại mật khẩu
                </Label>
                <Input
                  id="reg-pw2"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Xác nhận mật khẩu"
                  className="h-10 text-sm"
                  minLength={6}
                  required
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <div className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600 space-y-1">
              <p className="flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-emerald-600 shrink-0" />
                Gói Cơ bản miễn phí: trải nghiệm 2D/3D, nhảy size &amp; lưu 2 bản rập
              </p>
              <p className="flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 text-[#4F46E5] shrink-0" />
                Liên hệ đội ngũ hỗ trợ bất kỳ lúc nào để nâng cấp gói Pro / Xưởng
              </p>
            </div>

            <Button
              type="submit"
              size="lg"
              className="w-full"
              disabled={loading}
            >
              {loading ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Đang tạo tài khoản...
                </>
              ) : (
                <>
                  <UserPlus className="size-4" />
                  Đăng ký tài khoản
                  <ArrowRight className="size-4" />
                </>
              )}
            </Button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
            Đã có tài khoản?{" "}
            <Link
              href={`/login?next=${encodeURIComponent(nextUrl)}`}
              className="font-semibold text-[#4F46E5] hover:underline"
            >
              Đăng nhập ngay
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
