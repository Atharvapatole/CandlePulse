import { NextResponse } from "next/server";
import { requireAdmin, writeAuditLog } from "@/lib/firebase/auth";
import { upsertAgentSettingsForUser } from "@/lib/firebase/firestore";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  await upsertAgentSettingsForUser(auth.ctx.userId, {
    monitoringEnabled: true,
  });

  await writeAuditLog({
    userId: auth.ctx.userId,
    action: "RESUME_MONITORING",
    resource: "agent_settings",
  });

  return NextResponse.json({ ok: true, monitoringEnabled: true });
}
