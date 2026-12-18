import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminAuth, getFirebaseAdminFirestore } from "./admin";

export const SESSION_COOKIE_NAME = "cp_firebase_session";
export const SESSION_COOKIE_MAX_AGE_MS = 5 * 24 * 60 * 60 * 1000; // 5 days

export interface AuthenticatedContext {
  userId: string;
  email: string;
  name: string;
  role: "admin" | "viewer";
}

export const FIRESTORE_COLLECTIONS = {
  users: "users",
  settings: "agent_settings",
  credentials: "integration_credentials",
  alerts: "alerts",
  deliveries: "notification_deliveries",
  webhookEvents: "webhook_events",
  health: "system_health",
  auditLogs: "audit_logs",
} as const;

/**
 * Atomically ensures a Firestore `users/{uid}` document exists.
 * The first user created in an empty `users` collection is assigned `admin`;
 * subsequent users default to `viewer` unless already promoted via Admin SDK.
 */
export async function ensureUserProfile(params: {
  uid: string;
  email: string;
  name?: string;
  customClaimsRole?: string;
}): Promise<{ role: "admin" | "viewer"; email: string; name: string }> {
  const db = getFirebaseAdminFirestore();
  const auth = getFirebaseAdminAuth();
  const userRef = db.collection(FIRESTORE_COLLECTIONS.users).doc(params.uid);
  const displayName =
    params.name?.trim() || params.email.split("@")[0] || "Operator";

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (snap.exists) {
      const data = snap.data() || {};
      const role: "admin" | "viewer" =
        data.role === "admin" || params.customClaimsRole === "admin"
          ? "admin"
          : "viewer";
      return {
        role,
        email: String(data.email || params.email),
        name: String(data.name || displayName),
      };
    }

    const existingAdminSnap = await tx.get(
      db
        .collection(FIRESTORE_COLLECTIONS.users)
        .where("role", "==", "admin")
        .limit(1)
    );
    const assignedRole: "admin" | "viewer" =
      existingAdminSnap.empty || params.customClaimsRole === "admin"
        ? "admin"
        : "viewer";

    const now = Timestamp.now();
    tx.set(userRef, {
      uid: params.uid,
      email: params.email,
      name: displayName,
      role: assignedRole,
      createdAt: now,
      updatedAt: now,
    });

    return {
      role: assignedRole,
      email: params.email,
      name: displayName,
    };
  });

  // Sync Firebase Custom Claims if out of sync so Firestore Rules can also check `token.role`
  if (params.customClaimsRole !== result.role) {
    await auth
      .setCustomUserClaims(params.uid, { role: result.role })
      .catch(() => {});
  }

  return result;
}

/**
 * Verifies the caller's Firebase authentication token server-side via Firebase Admin SDK.
 * Supports both `httpOnly` Firebase session cookies (`verifySessionCookie`) and
 * `Authorization: Bearer <idToken>` headers (`verifyIdToken`).
 */
export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  try {
    const adminAuth = getFirebaseAdminAuth();
    let decoded:
      | { uid: string; email?: string; name?: string; role?: string }
      | null = null;

    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    if (sessionCookie) {
      decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
    } else {
      const hdrs = await headers();
      const authHeader = hdrs.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const idToken = authHeader.slice(7).trim();
        if (idToken) {
          decoded = await adminAuth.verifyIdToken(idToken, true);
        }
      }
    }

    if (!decoded || !decoded.uid) {
      return null;
    }

    const email = decoded.email || "";
    const profile = await ensureUserProfile({
      uid: decoded.uid,
      email,
      name: decoded.name,
      customClaimsRole: decoded.role,
    });

    return {
      userId: decoded.uid,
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
    const db = getFirebaseAdminFirestore();
    await db.collection(FIRESTORE_COLLECTIONS.auditLogs).add({
      userId: params.userId ?? "system",
      action: params.action,
      resource: params.resource,
      metadata: params.metadata ?? {},
      createdAt: Timestamp.now(),
    });
  } catch {
    // Non-fatal audit log failure
  }
}
