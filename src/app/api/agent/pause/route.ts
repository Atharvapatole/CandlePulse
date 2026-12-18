import { NextResponse } from "next/server";
import { requireAdmin, writeAuditLog } from "@/lib/firebase/auth";
import { upsertAgentSettingsForUser } from "@/lib/firebase/firestore";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  await upsertAgentSettingsForUser(auth.ctx.userId, {
    monitoringEnabled: false,
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "PAUSE_MONITORING",
    resource: "agent_settings",
  });

  return NextResponse.json({ ok: true, monitoringEnabled: false });
}
