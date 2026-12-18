"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { DateTime } from "luxon";
import {
  Activity,
  Clock,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Pause,
  Play,
  Settings,
  User,
} from "lucide-react";
import { signOut } from "firebase/auth";
import { getFirebaseClientAuth } from "@/lib/firebase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface HeaderProps {
  userEmail: string;
  userRole: "admin" | "viewer";
  monitoringEnabled: boolean;
  workerOnline: boolean;
  sessionStatus: "SESSION OPEN" | "SESSION CLOSED";
  onToggleMonitoring?: () => Promise<void>;
  toggling?: boolean;
}

export function DashboardHeader({
  userEmail,
  userRole,
  monitoringEnabled,
  workerOnline,
  sessionStatus,
  onToggleMonitoring,
  toggling,
}: HeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [istClock, setIstClock] = useState<string>("");

  useEffect(() => {
    const update = () => {
      const now = DateTime.now().setZone("Asia/Kolkata");
      setIstClock(`${now.toFormat("ccc dd LLL · HH:mm:ss")} IST`);
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);

  async function handleSignOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      await signOut(getFirebaseClientAuth()).catch(() => {});
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  const agentBadge = !workerOnline ? (
    <Badge variant="danger">
      <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
      WORKER OFFLINE
    </Badge>
  ) : monitoringEnabled ? (
    <Badge variant="success">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
      AGENT ACTIVE
    </Badge>
  ) : (
    <Badge variant="warning">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
      AGENT PAUSED
    </Badge>
  );

  const navItems = [
    { href: "/", label: "Terminal", icon: LayoutDashboard },
    { href: "/health", label: "System Health", icon: HeartPulse },
    { href: "/settings", label: "Settings", icon: Settings },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/35 bg-emerald-500/15">
              <Activity className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-white">
                  CandlePulse
                </span>
                <span className="rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                  BTC 1H
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Binance Spot Breakout Alerts
              </p>
            </div>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-slate-800/90 text-white"
                      : "text-slate-400 hover:bg-slate-800/40 hover:text-slate-200"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1 text-xs font-mono tabular-nums text-slate-300 lg:flex">
            <Clock className="h-3.5 w-3.5 text-sky-400" />
            <span>{istClock || "--:--:-- IST"}</span>
          </div>

          {agentBadge}

          <Badge
            variant={sessionStatus === "SESSION OPEN" ? "info" : "muted"}
          >
            {sessionStatus}
          </Badge>

          {onToggleMonitoring && userRole === "admin" && (
            <Button
              size="sm"
              variant={monitoringEnabled ? "outline" : "default"}
              onClick={onToggleMonitoring}
              disabled={toggling}
            >
              {monitoringEnabled ? (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </>
              )}
            </Button>
          )}

          <div className="flex items-center gap-2 border-l border-slate-800 pl-2.5">
            <div className="hidden items-center gap-1.5 text-xs text-slate-300 sm:flex">
              <User className="h-3.5 w-3.5 text-slate-400" />
              <span className="max-w-[140px] truncate">{userEmail}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
                {userRole}
              </span>
            </div>
            <Button
              size="icon"
              variant="ghost"
              onClick={handleSignOut}
              title="Sign Out"
            >
              <LogOut className="h-4 w-4 text-slate-400" />
            </Button>
          </div>
        </div>
      </div>

      {/* Mobile navigation bar */}
      <div className="flex items-center gap-1 border-t border-slate-800/70 px-4 py-1.5 md:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium",
                active
                  ? "bg-slate-800 text-white"
                  : "text-slate-400 hover:text-slate-200"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Link>
          );
        })}
      </div>
    </header>
  );
}
