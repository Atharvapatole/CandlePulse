import { NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import { requireAdmin } from "@/lib/convex/auth";
import { fetchMutation } from "@/lib/convex/server";

export const dynamic = "force-dynamic";

const retrySchema = z.object({
  deliveryId: z.string().min(4).max(128),
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await request.json().catch(() => null);
  const parsed = retrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid deliveryId" }, { status: 400 });
  }

  try {
    const res = await fetchMutation(
      api.alerts.retryDelivery,
      { deliveryId: parsed.data.deliveryId },
      { token: auth.ctx.token }
    );
    return NextResponse.json(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to queue retry";
    const status = msg.includes("Forbidden")
      ? 403
      : msg.includes("not found")
        ? 404
        : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
