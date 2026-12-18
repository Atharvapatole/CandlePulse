import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { Permission, Query, Role } from "node-appwrite";
import { getAppwritePublicConfig, SESSION_COOKIE_NAME } from "./config";
import {
  createAppwriteSessionClient,
  getAppwriteAdminServices,
} from "./server";

export interface AuthenticatedContext {
  userId: string;
  email: string;
  name: string;
  role: "admin" | "viewer";
}

/**
 * Ensures a corresponding document exists in the Appwrite `users` collection.
 * The very first user provisioned into an empty `users` collection receives the
 * `admin` role; subsequent registrations default to `viewer`.
 */
export async function ensureUserProfile(params: {
  userId: string;
  email: string;
  name?: string;
  labels?: string[];
}): Promise<{ role: "admin" | "viewer"; email: string; name: string }> {
  const cfg = getAppwritePublicConfig();
  const { databases } = getAppwriteAdminServices();

  try {
    const existing = await databases.getDocument(
      cfg.databaseId,
      cfg.collections.users,
      params.userId
    );
    const role =
      existing.role === "admin" || params.labels?.includes("admin")
        ? "admin"
        : "viewer";
    return {
      role,
      email: String(existing.email || params.email),
      name: String(existing.name || params.name || ""),
    };
  } catch (err) {
    const code = (err as { code?: number })?.code;
    if (code !== 404) {
      throw err;
    }
  }

  // First user check (or Appwrite 'admin' label)
  const existingAdmins = await databases.listDocuments(
    cfg.databaseId,
    cfg.collections.users,
    [Query.equal("role", "admin"), Query.limit(1)]
  );
  const assignedRole: "admin" | "viewer" =
    existingAdmins.total === 0 || params.labels?.includes("admin")
      ? "admin"
      : "viewer";

  const nowIso = new Date().toISOString();
  const displayName =
    params.name?.trim() || params.email.split("@")[0] || "Operator";

  try {
    await databases.createDocument(
      cfg.databaseId,
      cfg.collections.users,
      params.userId,
      {
        userId: params.userId,
        email: params.email,
        name: displayName,
        role: assignedRole,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      [Permission.read(Role.user(params.userId))]
    );
  } catch (err) {
    // Handle concurrent first-request race safely if document was just created
    const code = (err as { code?: number })?.code;
    if (code === 409) {
      const doc = await databases.getDocument(
        cfg.databaseId,
        cfg.collections.users,
        params.userId
      );
      return {
        role: doc.role === "admin" ? "admin" : "viewer",
        email: String(doc.email || params.email),
        name: String(doc.name || displayName),
      };
    }
    throw err;
  }

  return {
    role: assignedRole,
    email: params.email,
    name: displayName,
  };
}

/**
 * Validates the Appwrite session cookie on the server via `account.get()`.
 * Never relies on client-side assertions or unverified cookies.
 */
export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  try {
    const cookieStore = await cookies();
    const sessionSecret = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!sessionSecret) return null;

    const { account } = createAppwriteSessionClient(sessionSecret);
    const user = await account.get();
    if (!user || !user.$id) return null;

    const profile = await ensureUserProfile({
      userId: user.$id,
      email: user.email,
      name: user.name,
      labels: Array.isArray(user.labels) ? user.labels : [],
    });

    return {
      userId: user.$id,
      email: profile.email,
      name: profile.name,
      role: profile.role,
    };
  } catch {
    return null;
  }
}

export async function requireUser(): Promise<
  { ok: true; ctx: AuthenticatedContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }
  return { ok: true, ctx };
}

export async function requireAdmin(): Promise<
  { ok: true; ctx: AuthenticatedContext } | { ok: false; response: NextResponse }
> {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }
  if (ctx.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Administrator privileges required" },
        { status: 403 }
      ),
    };
  }
  return { ok: true, ctx };
}

export async function writeAuditLog(params: {
  userId: string | null;
  action: string;
  resource: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const cfg = getAppwritePublicConfig();
    const { databases } = getAppwriteAdminServices();
    const metadataJson = JSON.stringify(params.metadata ?? {}).slice(0, 2000);

    await databases.createDocument(
      cfg.databaseId,
      cfg.collections.audit,
      "unique()",
      {
        userId: params.userId ?? "system",
        action: params.action,
        resource: params.resource,
        metadataJson,
        createdAt: new Date().toISOString(),
      },
      [] // Server-only audit log
    );
  } catch {
    // Non-fatal audit log failure
  }
}
