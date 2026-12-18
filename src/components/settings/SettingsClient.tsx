"use client";

import { useState } from "react";
import Link from "next/link";
import { DateTime } from "luxon";
import {
  Activity,
  Bell,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  MessageCircle,
  Plus,
  Send,
  Settings2,
  Shield,
  Sliders,
  Trash2,
  Wifi,
} from "lucide-react";
import {
  DEFAULT_WHATSAPP_TEMPLATE_PARAMS,
  resolveTemplateParameterValue,
  type BreakoutSignal,
  type TemplateParamMapping,
  type TemplateParamSource,
} from "@candlepulse/core/client";
import type {
  MaskedTelegramSummary,
  MaskedWhatsAppSummary,
} from "@/lib/credentials";
import { DashboardHeader } from "@/components/dashboard/Header";
import type { DashboardMarketPayload } from "@/components/dashboard/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label, Switch } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type SettingsTab =
  | "general"
  | "market"
  | "schedule"
  | "whatsapp"
  | "telegram"
  | "binance"
  | "notifications"
  | "security"
  | "health";

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Settings2 }> = [
  { id: "general", label: "1. General Settings", icon: Settings2 },
  { id: "market", label: "2. Market Config", icon: Sliders },
  { id: "schedule", label: "3. Trading Schedule", icon: CalendarClock },
  { id: "whatsapp", label: "4. WhatsApp API", icon: MessageCircle },
  { id: "telegram", label: "5. Telegram Backup", icon: Send },
  { id: "binance", label: "6. Binance Public", icon: Wifi },
  { id: "notifications", label: "7. Notification Prefs", icon: Bell },
  { id: "security", label: "8. Security", icon: Shield },
  { id: "health", label: "9. System Health", icon: Activity },
];

const PARAM_SOURCES: Array<{ value: TemplateParamSource; label: string }> = [
  { value: "signal_label", label: "Signal Header (BTC BUY BREAKOUT)" },
  { value: "symbol", label: "Symbol (BTCUSDT)" },
  { value: "signal", label: "Signal Direction (BUY / SELL)" },
  { value: "price", label: "Live Breakout Price ($90,500.50)" },
  { value: "previous_high", label: "Previous Candle High ($90,500.00)" },
  { value: "previous_low", label: "Previous Candle Low ($89,800.00)" },
  { value: "exchange", label: "Exchange (Binance Spot)" },
  { value: "timeframe", label: "Timeframe (1 Hour)" },
  { value: "event_time", label: "Event Time (10:35 AM IST)" },
  { value: "candle_open_time", label: "Candle Open Time (IST)" },
  { value: "dashboard_url", label: "Dashboard URL" },
  { value: "static_text", label: "Custom Static Text" },
];

const DAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 7, label: "Sun" },
];

interface SettingsClientProps {
  userEmail: string;
  userRole: "admin" | "viewer";
  initialMarket: DashboardMarketPayload;
  initialWhatsApp: MaskedWhatsAppSummary;
  initialTelegram: MaskedTelegramSummary;
  binanceWsUrl: string;
  webhookCallbackUrl: string;
}

export function SettingsClient({
  userEmail,
  userRole,
  initialMarket,
  initialWhatsApp,
  initialTelegram,
  binanceWsUrl,
  webhookCallbackUrl,
}: SettingsClientProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("whatsapp");
  const [market, setMarket] = useState(initialMarket);
  const [waSummary, setWaSummary] = useState(initialWhatsApp);
  const [tgSummary, setTgSummary] = useState(initialTelegram);

  // Agent settings state
  const [settingsForm, setSettingsForm] = useState(initialMarket.settings);
  const [savingSettings, setSavingSettings] = useState(false);

  // WhatsApp form state (secret fields stay empty after saving; never prefilled with secrets)
  const [waForm, setWaForm] = useState({
    phoneNumberId: initialWhatsApp.phoneNumberId,
    wabaId: initialWhatsApp.wabaId,
    accessToken: "",
    webhookVerifyToken: "",
    appSecret: "",
    recipientNumber: initialWhatsApp.recipientNumber,
    graphApiVersion: initialWhatsApp.graphApiVersion || "v22.0",
    templateName: initialWhatsApp.templateName,
    templateLanguage: initialWhatsApp.templateLanguage || "en_US",
    templateCategory: initialWhatsApp.templateCategory || "",
  });
  const [waParams, setWaParams] = useState<TemplateParamMapping[]>(
    initialWhatsApp.templateParams?.length
      ? initialWhatsApp.templateParams
      : DEFAULT_WHATSAPP_TEMPLATE_PARAMS
  );
  const [discoveredTemplates, setDiscoveredTemplates] = useState<
    Array<{ name: string; language: string; category: string; status: string }>
  >([]);
  const [waBusy, setWaBusy] = useState(false);

  // Telegram form state
  const [tgForm, setTgForm] = useState({
    botToken: "",
    chatId: initialTelegram.chatId,
  });
  const [tgBusy, setTgBusy] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const isAdmin = userRole === "admin";

  const previewSignal: BreakoutSignal = {
    eventKey: "PREVIEW",
    symbol: settingsForm.symbol,
    exchange: settingsForm.exchange,
    timeframe: settingsForm.timeframe,
    signal: "BUY",
    price: 90500.5,
    previousHigh: 90500.0,
    previousLow: 89800.0,
    candleOpenTime: Date.now() - 1_800_000,
    referenceCandleOpenTime: Date.now() - 5_400_000,
    eventTime: Date.now(),
  };

  async function saveAgentSettings(partial?: Partial<typeof settingsForm>) {
    setSavingSettings(true);
    setFeedback(null);
    const payload = { ...settingsForm, ...partial };
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save settings");
      setSettingsForm(payload);
      setMarket((m) => ({ ...m, settings: payload }));
      setFeedback({ type: "success", message: "Settings saved to Cloud Firestore." });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setSavingSettings(false);
    }
  }

  async function saveWhatsAppCredentials() {
    setWaBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/credentials/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...waForm,
          templateParams: waParams,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to save WhatsApp credentials");
      }
      setWaSummary(json);
      // Clear secret inputs from React memory after saving
      setWaForm((prev) => ({
        ...prev,
        accessToken: "",
        webhookVerifyToken: "",
        appSecret: "",
      }));
      setFeedback({
        type: "success",
        message:
          "WhatsApp credentials encrypted with AES-256-GCM and saved. Run Test Connection to verify.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setWaBusy(false);
    }
  }

  async function testWhatsApp(action: "connection" | "send_test") {
    setWaBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/test/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || json.errorMessage || "WhatsApp test failed");
      }
      if (action === "connection") {
        if (json.templates) setDiscoveredTemplates(json.templates);
        setWaSummary((prev) => ({
          ...prev,
          connected: true,
          status: "connected",
          lastError: null,
        }));
        setFeedback({
          type: "success",
          message: `Connected to Meta Graph API (${json.verifiedName || json.displayPhoneNumber || "Verified"}).`,
        });
      } else {
        setWaSummary((prev) => ({
          ...prev,
          connected: true,
          status: "connected",
          lastError: null,
        }));
        setFeedback({
          type: "success",
          message: `Test WhatsApp template accepted by Meta (Message ID: ${json.providerMessageId || "pending"}).`,
        });
      }
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "WhatsApp test failed",
      });
    } finally {
      setWaBusy(false);
    }
  }

  async function disconnectWhatsApp() {
    setWaBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/credentials/whatsapp", {
        method: "DELETE",
      });
      const json = await res.json();
      setWaSummary(json);
      setWaForm({
        phoneNumberId: "",
        wabaId: "",
        accessToken: "",
        webhookVerifyToken: "",
        appSecret: "",
        recipientNumber: "",
        graphApiVersion: "v22.0",
        templateName: "",
        templateLanguage: "en_US",
        templateCategory: "",
      });
      setFeedback({ type: "success", message: "WhatsApp credentials removed." });
    } finally {
      setWaBusy(false);
    }
  }

  async function saveTelegramCredentials() {
    setTgBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/credentials/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tgForm),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to save Telegram credentials");
      }
      setTgSummary(json);
      setTgForm((prev) => ({ ...prev, botToken: "" }));
      setFeedback({
        type: "success",
        message:
          "Telegram credentials encrypted with AES-256-GCM and saved. Run Test Connection to verify.",
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setTgBusy(false);
    }
  }

  async function testTelegram(action: "connection" | "send_test") {
    setTgBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/test/telegram", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || json.errorMessage || "Telegram test failed");
      }
      setTgSummary((prev) => ({
        ...prev,
        connected: true,
        status: "connected",
        lastError: null,
      }));
      setFeedback({
        type: "success",
        message:
          action === "connection"
            ? `Telegram Bot connected (@${json.botUsername || "verified"}).`
            : `Test Telegram alert delivered (Message ID: ${json.providerMessageId || "sent"}).`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Telegram test failed",
      });
    } finally {
      setTgBusy(false);
    }
  }

  async function disconnectTelegram() {
    setTgBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/credentials/telegram", {
        method: "DELETE",
      });
      const json = await res.json();
      setTgSummary(json);
      setTgForm({ botToken: "", chatId: "" });
      setFeedback({ type: "success", message: "Telegram credentials removed." });
    } finally {
      setTgBusy(false);
    }
  }

  function statusBadge(status: "connected" | "disconnected" | "not_configured") {
    if (status === "connected") return <Badge variant="success">Connected</Badge>;
    if (status === "disconnected")
      return <Badge variant="warning">Disconnected / Unverified</Badge>;
    return <Badge variant="muted">Not Configured</Badge>;
  }

  const binanceHealth = market.systemHealth.find(
    (h) => h.component === "binance_ws"
  );

  return (
    <div className="min-h-screen">
      <DashboardHeader
        userEmail={userEmail}
        userRole={userRole}
        monitoringEnabled={market.settings.monitoringEnabled}
        workerOnline={market.workerOnline}
        sessionStatus={market.schedule.sessionStatus}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-white">
              Settings & Integration Credentials
            </h1>
            <p className="text-xs text-slate-400">
              Configure market schedule, WhatsApp Cloud API templates, Telegram
              backup, and security preferences.
            </p>
          </div>
          {!isAdmin && (
            <Badge variant="warning">Read-only Viewer (Admin required to edit)</Badge>
          )}
        </div>

        {feedback && (
          <div
            className={cn(
              "mb-5 rounded-xl border px-4 py-3 text-xs",
              feedback.type === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                : "border-rose-500/35 bg-rose-500/10 text-rose-200"
            )}
          >
            {feedback.message}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
          {/* Sidebar Navigation */}
          <aside className="space-y-1">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer",
                    active
                      ? "border border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                      : "text-slate-400 hover:bg-slate-900/70 hover:text-slate-200"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </aside>

          {/* Content Area */}
          <div className="lg:col-span-3 space-y-6">
            {activeTab === "general" && (
              <Card>
                <CardHeader>
                  <CardTitle>General Settings</CardTitle>
                  <CardDescription>
                    Control global breakout monitoring and operational mode.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5 text-xs">
                  <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 p-4">
                    <div>
                      <div className="font-medium text-slate-100">
                        Enable Breakout Monitoring
                      </div>
                      <p className="mt-0.5 text-slate-400">
                        Pausing keeps historical alerts intact and stops new
                        signal emission.
                      </p>
                    </div>
                    <Switch
                      checked={settingsForm.monitoringEnabled}
                      disabled={!isAdmin || savingSettings}
                      onCheckedChange={(checked) =>
                        void saveAgentSettings({ monitoringEnabled: checked })
                      }
                    />
                  </div>
                  <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 text-emerald-200">
                    <strong>Alert-Only Guarantee:</strong> CandlePulse never
                    places orders, connects exchange trading accounts, or moves
                    funds.
                  </div>
                </CardContent>
              </Card>
            )}

            {activeTab === "market" && (
              <Card>
                <CardHeader>
                  <CardTitle>Market Configuration</CardTitle>
                  <CardDescription>
                    Binance Spot symbol, exchange source, and 1-hour UTC candle
                    timeframe.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>Trading Pair</Label>
                      <Input
                        value={settingsForm.symbol}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setSettingsForm((s) => ({
                            ...s,
                            symbol: e.target.value.toUpperCase(),
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Exchange</Label>
                      <Input value={settingsForm.exchange} disabled />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Timeframe</Label>
                      <Input value="1h (Binance UTC Boundaries)" disabled />
                    </div>
                  </div>
                  {isAdmin && (
                    <Button
                      onClick={() => void saveAgentSettings()}
                      disabled={savingSettings}
                    >
                      Save Market Configuration
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === "schedule" && (
              <Card>
                <CardHeader>
                  <CardTitle>Trading Schedule (IST)</CardTitle>
                  <CardDescription>
                    Signals are only accepted inside permitted days and hours
                    (start inclusive, end exclusive).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label>Timezone</Label>
                      <Input
                        value={settingsForm.timezone}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setSettingsForm((s) => ({
                            ...s,
                            timezone: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Start Time (Inclusive)</Label>
                      <Input
                        type="time"
                        value={settingsForm.startTime}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setSettingsForm((s) => ({
                            ...s,
                            startTime: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>End Time (Exclusive)</Label>
                      <Input
                        type="time"
                        value={settingsForm.endTime}
                        disabled={!isAdmin}
                        onChange={(e) =>
                          setSettingsForm((s) => ({
                            ...s,
                            endTime: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Active Trading Days</Label>
                    <div className="flex flex-wrap gap-2">
                      {DAYS.map(({ day, label }) => {
                        const active = settingsForm.tradingDays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            disabled={!isAdmin}
                            onClick={() => {
                              const next = active
                                ? settingsForm.tradingDays.filter(
                                    (d) => d !== day
                                  )
                                : [...settingsForm.tradingDays, day].sort();
                              if (next.length > 0) {
                                setSettingsForm((s) => ({
                                  ...s,
                                  tradingDays: next,
                                }));
                              }
                            }}
                            className={cn(
                              "rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer",
                              active
                                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                                : "border-slate-800 bg-slate-950/60 text-slate-400"
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {isAdmin && (
                    <Button
                      onClick={() => void saveAgentSettings()}
                      disabled={savingSettings}
                    >
                      Save Trading Schedule
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === "whatsapp" && (
              <div className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>Meta WhatsApp Cloud API</CardTitle>
                      <CardDescription>
                        Primary notification channel. Secrets are AES-256-GCM
                        encrypted server-side and never returned to the browser.
                      </CardDescription>
                    </div>
                    {statusBadge(waSummary.status)}
                  </CardHeader>

                  <CardContent className="space-y-5">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label>Phone Number ID</Label>
                        <Input
                          value={waForm.phoneNumberId}
                          disabled={!isAdmin}
                          placeholder="e.g. 548291038471234"
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              phoneNumberId: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>WhatsApp Business Account ID (WABA ID)</Label>
                        <Input
                          value={waForm.wabaId}
                          disabled={!isAdmin}
                          placeholder="e.g. 102938475610293"
                          onChange={(e) =>
                            setWaForm((f) => ({ ...f, wabaId: e.target.value }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>
                          Permanent Access Token{" "}
                          {waSummary.hasAccessToken && (
                            <span className="text-emerald-400">
                              (Saved: {waSummary.accessTokenMasked})
                            </span>
                          )}
                        </Label>
                        <Input
                          type="password"
                          value={waForm.accessToken}
                          disabled={!isAdmin}
                          placeholder={
                            waSummary.hasAccessToken
                              ? "Leave blank to keep existing encrypted token"
                              : "EAA..."
                          }
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              accessToken: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>
                          Meta App Secret{" "}
                          {waSummary.hasAppSecret && (
                            <span className="text-emerald-400">
                              (Saved: {waSummary.appSecretMasked})
                            </span>
                          )}
                        </Label>
                        <Input
                          type="password"
                          value={waForm.appSecret}
                          disabled={!isAdmin}
                          placeholder={
                            waSummary.hasAppSecret
                              ? "Leave blank to keep existing app secret"
                              : "Meta App Secret for HMAC-SHA256"
                          }
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              appSecret: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>
                          Webhook Verify Token{" "}
                          {waSummary.hasWebhookVerifyToken && (
                            <span className="text-emerald-400">
                              (Saved: {waSummary.webhookVerifyTokenMasked})
                            </span>
                          )}
                        </Label>
                        <Input
                          type="password"
                          value={waForm.webhookVerifyToken}
                          disabled={!isAdmin}
                          placeholder={
                            waSummary.hasWebhookVerifyToken
                              ? "Leave blank to keep existing verify token"
                              : "Custom random token"
                          }
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              webhookVerifyToken: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Recipient WhatsApp Number (E.164)</Label>
                        <Input
                          value={waForm.recipientNumber}
                          disabled={!isAdmin}
                          placeholder="+919876543210"
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              recipientNumber: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Graph API Version</Label>
                        <Input
                          value={waForm.graphApiVersion}
                          disabled={!isAdmin}
                          placeholder="v22.0"
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              graphApiVersion: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Approved Template Name</Label>
                        <Input
                          value={waForm.templateName}
                          disabled={!isAdmin}
                          placeholder="candlepulse_breakout_alert"
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              templateName: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Template Language</Label>
                        <Input
                          value={waForm.templateLanguage}
                          disabled={!isAdmin}
                          placeholder="en_US"
                          onChange={(e) =>
                            setWaForm((f) => ({
                              ...f,
                              templateLanguage: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label>Webhook Callback URL (Read-Only)</Label>
                        <Input value={webhookCallbackUrl} readOnly />
                      </div>
                    </div>

                    {discoveredTemplates.length > 0 && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
                        <div className="mb-2 font-medium text-slate-200">
                          Approved Templates Discovered from WABA (click to
                          select):
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {discoveredTemplates.map((tpl) => (
                            <button
                              key={`${tpl.name}:${tpl.language}`}
                              type="button"
                              onClick={() =>
                                setWaForm((f) => ({
                                  ...f,
                                  templateName: tpl.name,
                                  templateLanguage: tpl.language,
                                  templateCategory: tpl.category,
                                }))
                              }
                              className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-left hover:border-emerald-500/50 cursor-pointer"
                            >
                              <span className="font-mono text-emerald-300">
                                {tpl.name}
                              </span>{" "}
                              <span className="text-slate-400">
                                ({tpl.language} · {tpl.category})
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Template Body Parameter Mapper */}
                    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-200">
                            Template Body Parameter Mapping (
                            {waParams.length} variables)
                          </div>
                          <p className="text-[11px] text-slate-400">
                            Map positional template placeholders {"{{1}}"}..
                            {"{{N}}"} to live breakout event fields.
                          </p>
                        </div>
                        {isAdmin && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setWaParams((p) => [
                                ...p,
                                {
                                  position: p.length + 1,
                                  source: "price",
                                },
                              ])
                            }
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Add Variable
                          </Button>
                        )}
                      </div>

                      <div className="space-y-2">
                        {waParams.map((param, idx) => (
                          <div
                            key={idx}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <span className="w-12 font-mono text-xs text-emerald-400">
                              {`{{${param.position}}}`}
                            </span>
                            <select
                              disabled={!isAdmin}
                              value={param.source}
                              onChange={(e) => {
                                const next = [...waParams];
                                next[idx] = {
                                  ...param,
                                  source: e.target
                                    .value as TemplateParamSource,
                                };
                                setWaParams(next);
                              }}
                              className="h-9 flex-1 rounded-lg border border-slate-700/80 bg-slate-950 px-3 text-xs text-slate-100"
                            >
                              {PARAM_SOURCES.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            {param.source === "static_text" && (
                              <Input
                                className="w-40"
                                disabled={!isAdmin}
                                placeholder="Static text"
                                value={param.staticValue || ""}
                                onChange={(e) => {
                                  const next = [...waParams];
                                  next[idx] = {
                                    ...param,
                                    staticValue: e.target.value,
                                  };
                                  setWaParams(next);
                                }}
                              />
                            )}
                            <span className="hidden min-w-[150px] truncate rounded bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 sm:inline-block">
                              {resolveTemplateParameterValue(
                                param,
                                previewSignal,
                                typeof window !== "undefined"
                                  ? window.location.origin
                                  : "https://candlepulse.vercel.app"
                              )}
                            </span>
                            {isAdmin && (
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                onClick={() =>
                                  setWaParams((p) =>
                                    p
                                      .filter((_, i) => i !== idx)
                                      .map((item, newIdx) => ({
                                        ...item,
                                        position: newIdx + 1,
                                      }))
                                  )
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <span>
                        Last successful delivery:{" "}
                        <strong className="text-slate-200">
                          {waSummary.lastSuccessDeliveryAt
                            ? DateTime.fromISO(waSummary.lastSuccessDeliveryAt)
                                .setZone("Asia/Kolkata")
                                .toFormat("dd LLL, hh:mm a 'IST'")
                            : "None yet"}
                        </strong>
                      </span>
                      {waSummary.lastError && (
                        <span className="text-rose-300">
                          Last error: {waSummary.lastError}
                        </span>
                      )}
                    </div>

                    {isAdmin && (
                      <div className="flex flex-wrap gap-2.5 pt-2">
                        <Button
                          onClick={() => void saveWhatsAppCredentials()}
                          disabled={waBusy}
                        >
                          Save Credentials
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => void testWhatsApp("connection")}
                          disabled={waBusy || !waSummary.configured}
                        >
                          Test Connection
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() => void testWhatsApp("send_test")}
                          disabled={waBusy || !waSummary.configured}
                        >
                          Send Test Alert
                        </Button>
                        {waSummary.configured && (
                          <Button
                            variant="destructive"
                            onClick={() => void disconnectWhatsApp()}
                            disabled={waBusy}
                          >
                            Disconnect
                          </Button>
                        )}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}

            {activeTab === "telegram" && (
              <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Telegram Bot API (Backup Channel)</CardTitle>
                    <CardDescription>
                      Automatically delivers fallback alerts if WhatsApp fails
                      or times out.
                    </CardDescription>
                  </div>
                  {statusBadge(tgSummary.status)}
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label>
                        Telegram Bot Token{" "}
                        {tgSummary.hasBotToken && (
                          <span className="text-emerald-400">
                            (Saved: {tgSummary.botTokenMasked})
                          </span>
                        )}
                      </Label>
                      <Input
                        type="password"
                        value={tgForm.botToken}
                        disabled={!isAdmin}
                        placeholder={
                          tgSummary.hasBotToken
                            ? "Leave blank to keep existing encrypted token"
                            : "123456789:ABCdef..."
                        }
                        onChange={(e) =>
                          setTgForm((f) => ({ ...f, botToken: e.target.value }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Telegram Chat ID</Label>
                      <Input
                        value={tgForm.chatId}
                        disabled={!isAdmin}
                        placeholder="e.g. -1001234567890 or 987654321"
                        onChange={(e) =>
                          setTgForm((f) => ({ ...f, chatId: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  {tgSummary.lastError && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                      Last error: {tgSummary.lastError}
                    </div>
                  )}

                  {isAdmin && (
                    <div className="flex flex-wrap gap-2.5 pt-2">
                      <Button
                        onClick={() => void saveTelegramCredentials()}
                        disabled={tgBusy}
                      >
                        Save Credentials
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => void testTelegram("connection")}
                        disabled={tgBusy || !tgSummary.configured}
                      >
                        Test Connection
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => void testTelegram("send_test")}
                        disabled={tgBusy || !tgSummary.configured}
                      >
                        Send Test Alert
                      </Button>
                      {tgSummary.configured && (
                        <Button
                          variant="destructive"
                          onClick={() => void disconnectTelegram()}
                          disabled={tgBusy}
                        >
                          Disconnect
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {activeTab === "binance" && (
              <Card>
                <CardHeader>
                  <CardTitle>Binance Public Market Connection</CardTitle>
                  <CardDescription>
                    Uses Binance Spot&apos;s free public WebSocket &amp; REST
                    market data. No Binance API keys or account credentials are
                    ever requested.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex justify-between border-b border-slate-800/70 pb-2">
                    <span className="text-slate-400">Public WebSocket URL</span>
                    <span className="font-mono text-slate-200">
                      {binanceWsUrl}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-slate-800/70 pb-2">
                    <span className="text-slate-400">Trading Pair</span>
                    <span className="font-semibold text-white">
                      {market.settings.symbol}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-slate-800/70 pb-2">
                    <span className="text-slate-400">Connection State</span>
                    <Badge
                      variant={
                        binanceHealth?.effective_status === "healthy"
                          ? "success"
                          : "danger"
                      }
                    >
                      {(binanceHealth?.effective_status || "offline").toUpperCase()}
                    </Badge>
                  </div>
                  <div className="flex justify-between border-b border-slate-800/70 pb-2">
                    <span className="text-slate-400">Current Price</span>
                    <span className="font-mono text-slate-200">
                      {market.workerOnline && market.telemetry?.livePrice
                        ? `$${market.telemetry.livePrice.toLocaleString()}`
                        : "—"}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-slate-800/70 pb-2">
                    <span className="text-slate-400">Reconnection Count</span>
                    <span className="font-mono text-slate-200">
                      {market.workerOnline
                        ? (market.telemetry?.reconnectCount ?? 0)
                        : "—"}
                    </span>
                  </div>
                </CardContent>
              </Card>
            )}

            {activeTab === "notifications" && (
              <Card>
                <CardHeader>
                  <CardTitle>Notification Preferences</CardTitle>
                  <CardDescription>
                    Configure primary WhatsApp and secondary Telegram fallback
                    routing.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 p-4">
                    <div>
                      <div className="font-medium text-slate-100">
                        Enable WhatsApp Primary Notifications
                      </div>
                      <p className="text-slate-400">
                        Send approved Meta WhatsApp templates immediately on
                        breakout.
                      </p>
                    </div>
                    <Switch
                      checked={settingsForm.whatsappEnabled}
                      disabled={!isAdmin || savingSettings}
                      onCheckedChange={(checked) =>
                        void saveAgentSettings({ whatsappEnabled: checked })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 p-4">
                    <div>
                      <div className="font-medium text-slate-100">
                        Enable Telegram Backup Fallback
                      </div>
                      <p className="text-slate-400">
                        Automatically fall back to Telegram if WhatsApp fails or
                        times out.
                      </p>
                    </div>
                    <Switch
                      checked={settingsForm.telegramEnabled}
                      disabled={!isAdmin || savingSettings}
                      onCheckedChange={(checked) =>
                        void saveAgentSettings({ telegramEnabled: checked })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/50 p-4">
                    <div>
                      <div className="font-medium text-slate-100">
                        Always send alerts to Telegram too
                      </div>
                      <p className="text-slate-400">
                        Default OFF. When enabled, sends every breakout alert to
                        both WhatsApp and Telegram independently.
                      </p>
                    </div>
                    <Switch
                      checked={settingsForm.alwaysSendTelegram}
                      disabled={!isAdmin || savingSettings}
                      onCheckedChange={(checked) =>
                        void saveAgentSettings({ alwaysSendTelegram: checked })
                      }
                    />
                  </div>
                </CardContent>
              </Card>
            )}

            {activeTab === "security" && (
              <Card>
                <CardHeader>
                  <CardTitle>Security & Credential Architecture</CardTitle>
                  <CardDescription>
                    Server-side encryption, Row Level Security, and webhook HMAC
                    verification.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                    <KeyRound className="h-4 w-4 text-emerald-400" />
                    <div>
                      <div className="font-medium text-slate-200">
                        AES-256-GCM Server-Side Encryption
                      </div>
                      <div className="text-slate-400">
                        WhatsApp &amp; Telegram tokens are encrypted before
                        writing to Cloud Firestore using <code>APP_ENCRYPTION_KEY</code>
                        .
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    <div>
                      <div className="font-medium text-slate-200">
                        Zero-Trust Meta Webhook Validation
                      </div>
                      <div className="text-slate-400">
                        <code>POST /api/webhooks/meta-whatsapp</code> verifies{" "}
                        <code>X-Hub-Signature-256</code> via constant-time
                        HMAC-SHA256 against raw request bytes.
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                    <Shield className="h-4 w-4 text-sky-400" />
                    <div>
                      <div className="font-medium text-slate-200">
                        Authenticated Session &amp; Role ({userRole})
                      </div>
                      <div className="text-slate-400">
                        Signed in as {userEmail}. Only administrators can save
                        credentials, trigger test alerts, or pause/resume
                        monitoring.
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {activeTab === "health" && (
              <Card>
                <CardHeader>
                  <CardTitle>System Health Overview</CardTitle>
                  <CardDescription>
                    Inspect detailed component diagnostics on the dedicated
                    System Health page.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <Link href="/health">
                    <Button>Open System Health Console →</Button>
                  </Link>
                </CardContent>
              </Card>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
