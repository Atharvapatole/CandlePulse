import { NextResponse } from "next/server";
import { agentSettingsUpdateSchema } from "@candlepulse/core";
import { requireAdmin, requireUser, writeAuditLog } from "@/lib/firebase/auth";
import {
  getAgentSettingsForUser,
  upsertAgentSettingsForUser,
} from "@/lib/firebase/firestore";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;

  const { settings } = await getAgentSettingsForUser(auth.ctx.userId);
  return NextResponse.json({ settings });
}

export async function PATCH(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = agentSettingsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  try {
    const saved = await upsertAgentSettingsForUser(auth.ctx.userId, parsed.data);
    await writeAuditLog({
      userId: auth.ctx.userId,
      action: "UPDATE_AGENT_SETTINGS",
      resource: "agent_settings",
      metadata: parsed.data,
    });
    return NextResponse.json({ settings: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save settings" },
      { status: 500 }
    );
  }
}
