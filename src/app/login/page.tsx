"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from "firebase/auth";
import { Activity, KeyRound, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { getFirebaseClientAuth } from "@/lib/firebase/client";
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
  const [mode, setMode] = useState<"signin" | "signup" | "reset">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function exchangeServerSession(idToken: string, displayName?: string) {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        idToken,
        ...(displayName ? { name: displayName } : {}),
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || "Failed to establish server session");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setInfo(null);

    try {
      const auth = getFirebaseClientAuth();

      if (mode === "reset") {
        await sendPasswordResetEmail(auth, email.trim());
        setInfo(
          "If an account exists for that email, a Firebase password reset link has been sent."
        );
        return;
      }

      if (mode === "signin") {
        const cred = await signInWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        const idToken = await cred.user.getIdToken(true);
        await exchangeServerSession(idToken);
        router.push("/");
        router.refresh();
      } else {
        const cred = await createUserWithEmailAndPassword(
          auth,
          email.trim(),
          password
        );
        const displayName = name.trim();
        if (displayName) {
          await updateProfile(cred.user, { displayName }).catch(() => {});
        }
        const idToken = await cred.user.getIdToken(true);
        await exchangeServerSession(idToken, displayName || undefined);
        router.push("/");
        router.refresh();
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === "auth/invalid-credential" || code === "auth/user-not-found") {
        setError(
          "Invalid email or password. If you migrated from a previous account system, create a Firebase account with your email first."
        );
      } else if (code === "auth/email-already-in-use") {
        setError("An account with this email already exists. Sign in or reset password.");
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed");
      }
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
              : mode === "signup"
                ? "Create Firebase Account"
                : "Reset Password"}
          </CardTitle>
          <CardDescription>
            {mode === "signin"
              ? "Authenticate with Firebase Auth to access live monitoring and encrypted integration settings."
              : mode === "signup"
                ? "The first registered user in a fresh CandlePulse instance is assigned the admin role."
                : "Enter your email to receive a Firebase password reset link."}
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

            {mode !== "reset" && (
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
            )}

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </div>
            )}

            {info && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {info}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading
                ? "Authenticating..."
                : mode === "signin"
                  ? "Sign In to Terminal"
                  : mode === "signup"
                    ? "Register Account"
                    : "Send Reset Link"}
            </Button>
          </form>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-4 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Alert-only — no trading keys
            </span>
            <div className="flex items-center gap-3">
              {mode !== "reset" && (
                <button
                  type="button"
                  onClick={() => {
                    setMode("reset");
                    setError(null);
                    setInfo(null);
                  }}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 cursor-pointer"
                >
                  <KeyRound className="h-3 w-3" />
                  Forgot password
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode(mode === "signin" ? "signup" : "signin");
                  setError(null);
                  setInfo(null);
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
