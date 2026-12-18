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
  profileSynced: boolean;
  dbWarning?: string | null;
}

export interface ProfileSyncResult {
  role: "admin" | "viewer";
  email: string;
  name: string;
  profileSynced: boolean;
  dbWarning: string | null;
}

export function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim().length > 0) return msg;
  }
  return fallback;
}

export function isDatabaseOrCollectionMissingError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: number; type?: string; message?: string };
  if (
    e.type === "database_not_found" ||
    e.type === "collection_not_found"
  ) {
    return true;
  }
  const msg = String(e.message || "");
  return (
    /database with the requested id/i.test(msg) ||
    /collection with the requested id/i.test(msg)
  );
}

/**
 * Loads or creates the user's profile document in the Appwrite `users` collection.
 * Never throws or blocks authentication if the Appwrite database or `users`
 * collection has not been initialized yet or is temporarily unavailable.
 */
export async function ensureUserProfile(params: {
  userId: string;
  email: string;
  name?: string;
  labels?: string[];
}): Promise<ProfileSyncResult> {
  const cfg = getAppwritePublicConfig();
  const displayName =
    params.name?.trim() || params.email.split("@")[0] || "Operator";
  const fallbackRole: "admin" | "viewer" = params.labels?.includes("admin")
    ? "admin"
    : "viewer";

  try {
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
        name: String(existing.name || displayName),
        profileSynced: true,
        dbWarning: null,
      };
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code !== 404 || isDatabaseOrCollectionMissingError(err)) {
        const msg = extractErrorMessage(
          err,
          "Appwrite database unavailable during profile lookup"
        );
        console.warn("[candlepulse][auth] Profile lookup deferred:", msg);
        return {
          role: fallbackRole,
          email: params.email,
          name: displayName,
          profileSynced: false,
          dbWarning: msg,
        };
      }
    }

    // `users` document does not exist yet — create it securely for this user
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
          profileSynced: true,
          dbWarning: null,
        };
      }
      throw err;
    }

    return {
      role: assignedRole,
      email: params.email,
      name: displayName,
      profileSynced: true,
      dbWarning: null,
    };
  } catch (err) {
    const msg = extractErrorMessage(
      err,
      "Appwrite database unavailable during profile sync"
    );
    console.warn("[candlepulse][auth] Profile sync failed gracefully:", msg);
    return {
      role: fallbackRole,
      email: params.email,
      name: displayName,
      profileSynced: false,
      dbWarning: msg,
    };
  }
}

/**
 * Validates the Appwrite session cookie on the server via `account.get()`.
 * Authentication succeeds independently of database initialization; profile
 * lookup degrades gracefully with `dbWarning` if the configured database is missing.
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
      profileSynced: profile.profileSynced,
      dbWarning: profile.dbWarning,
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
      []
    );
  } catch {
    // Non-fatal audit log failure
  }
}
