"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AlertTriangle, LogIn, X } from "lucide-react";
import Link from "next/link";
import {
  DEFAULT_CONTACT_SETTINGS,
  hasProAccess,
  type ContactSettings,
  type PublicUser,
} from "@/lib/auth/plans";
import { UpgradeModal } from "./UpgradeModal";
import { Button } from "@/components/ui/button";

interface AuthContextValue {
  user: PublicUser | null;
  sessionId: string | null;
  loading: boolean;
  isPro: boolean;
  isAdmin: boolean;
  contact: ContactSettings;
  kickedReason: string | null;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  openUpgradeModal: (featureLabel?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [contact, setContact] = useState<ContactSettings>(
    DEFAULT_CONTACT_SETTINGS
  );
  const [loading, setLoading] = useState(true);
  const [kickedReason, setKickedReason] = useState<string | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeFeature, setUpgradeFeature] = useState<string | undefined>(
    undefined
  );

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (!res.ok) {
        setUser(null);
        setSessionId(null);
        return;
      }
      const data = (await res.json()) as {
        user: PublicUser | null;
        sessionId: string | null;
        kicked?: boolean;
        kickedReason?: string | null;
        contact?: ContactSettings;
      };
      setUser(data.user ?? null);
      setSessionId(data.sessionId ?? null);
      if (data.contact) {
        setContact(data.contact);
      }
      if (data.kicked) {
        setKickedReason(data.kickedReason ?? "NEW_DEVICE_LOGIN");
      }
    } catch {
      // Keep existing state on transient network errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) {
          setUser(null);
          setSessionId(null);
          return;
        }
        const data = (await res.json()) as {
          user: PublicUser | null;
          sessionId: string | null;
          kicked?: boolean;
          kickedReason?: string | null;
          contact?: ContactSettings;
        };
        if (cancelled) return;
        setUser(data.user ?? null);
        setSessionId(data.sessionId ?? null);
        if (data.contact) {
          setContact(data.contact);
        }
        if (data.kicked) {
          setKickedReason(data.kickedReason ?? "NEW_DEVICE_LOGIN");
        }
      } catch {
        // Keep existing state on transient network errors
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Periodic background session heartbeat (every 60s when logged in) to enforce anti-sharing promptly
  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refresh();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [user, refresh]);

  const logout = useCallback(async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setSessionId(null);
      setKickedReason(null);
    }
  }, []);

  const openUpgradeModal = useCallback((featureLabel?: string) => {
    setUpgradeFeature(featureLabel);
    setUpgradeOpen(true);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      sessionId,
      loading,
      isPro: hasProAccess(user),
      isAdmin: user?.role === "ADMIN",
      contact,
      kickedReason,
      refresh,
      logout,
      openUpgradeModal,
    }),
    [user, sessionId, loading, contact, kickedReason, refresh, logout, openUpgradeModal]
  );

  return (
    <AuthContext value={value}>
      {children}

      {/* Anti-sharing / session kicked notification banner */}
      {kickedReason && (
        <div className="fixed right-4 bottom-4 z-50 max-w-md rounded-xl border border-amber-300 bg-amber-50 p-4 shadow-xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div className="flex-1 space-y-2 text-xs text-amber-950">
              <p className="font-semibold">
                {kickedReason === "ACCOUNT_DISABLED"
                  ? "Tài khoản đang tạm khóa"
                  : "Phiên đăng nhập đã kết thúc"}
              </p>
              <p className="leading-relaxed text-amber-900">
                {kickedReason === "ACCOUNT_DISABLED"
                  ? "Tài khoản của bạn hiện đang tạm ngưng hoạt động. Vui lòng liên hệ đội ngũ hỗ trợ FormCAD."
                  : "Tài khoản này vừa được đăng nhập trên một thiết bị khác hoặc đã bị đăng xuất từ xa."}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <Button asChild size="sm" className="h-7 text-xs">
                  <Link
                    href="/login"
                    onClick={() => setKickedReason(null)}
                  >
                    <LogIn className="size-3.5" />
                    Đăng nhập lại
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs text-amber-900"
                  onClick={() => setKickedReason(null)}
                >
                  Đóng
                </Button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setKickedReason(null)}
              className="text-amber-700 hover:text-amber-950 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
      )}

      <UpgradeModal
        open={upgradeOpen}
        onOpenChange={setUpgradeOpen}
        featureLabel={upgradeFeature}
      />
    </AuthContext>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
