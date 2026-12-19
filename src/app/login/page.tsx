"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthActions } from "@convex-dev/auth/react";
import { Activity, KeyRound, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export default function LoginPage() {
  const router = useRouter();
  const { signIn } = useAuthActions();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.set("email", email.trim().toLowerCase());
      formData.set("password", password);
      formData.set("flow", mode === "signin" ? "signIn" : "signUp");
      if (mode === "signup" && name.trim()) {
        formData.set("name", name.trim());
      }

      const result = await signIn("password", formData);
      if (!result.signingIn) {
        setError("Verification required before signing in.");
        return;
      }

      router.push("/");
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Authentication failed. Verify your email and password."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="mb-8 flex items-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/15 shadow-lg shadow-emerald-500/10">
          <Activity className="h-6 w-6 text-emerald-400" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight text-white">
            CandlePulse
          </h1>
          <p className="text-xs text-slate-400">
            BTCUSDT 1H Breakout Alert Terminal
          </p>
        </div>
      </div>

      <Card className="w-full max-w-md border-slate-800/90">
        <CardHeader>
          <CardTitle className="text-base">
            {mode === "signin"
              ? "Administrator Sign In"
              : "Create CandlePulse Account"}
          </CardTitle>
          <CardDescription>
            {mode === "signin"
              ? "Authenticate with Convex Auth to access live monitoring and encrypted integration settings."
              : "The first registered user in a fresh Convex deployment is assigned the admin role."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "signup" && (
              <div className="space-y-1.5">
                <Label htmlFor="name">Full Name</Label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                  <Input
                    id="name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Trader / Admin"
                    className="pl-9"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="email">Email Address</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <Input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@candlepulse.io"
                  className="pl-9"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="pl-9"
                />
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? "Authenticating..."
                : mode === "signin"
                  ? "Sign In to Terminal"
                  : "Register Account"}
            </Button>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Alert-only — no trading keys
            </span>
            <div className="flex items-center gap-3">
              <Link
                href="/reset-password"
                className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200"
              >
                <KeyRound className="h-3 w-3" />
                Forgot password
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMode(mode === "signin" ? "signup" : "signin");
                  setError(null);
                }}
                className="font-medium text-emerald-400 hover:text-emerald-300 cursor-pointer"
              >
                {mode === "signin" ? "Create account" : "Back to sign in"}
              </button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
