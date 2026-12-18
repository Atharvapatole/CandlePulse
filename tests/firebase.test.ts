import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BreakoutSignal } from "@candlepulse/core";
import { SESSION_COOKIE_NAME } from "../src/lib/firebase/auth";
import { normalizeFirebasePrivateKey } from "../src/lib/firebase/admin";

const mockVerifyIdToken = vi.fn();
const mockGetUser = vi.fn();
const mockUpdateUser = vi.fn(async () => {});
const mockCreateSessionCookie = vi.fn();
const mockVerifySessionCookie = vi.fn();
const mockRevokeRefreshTokens = vi.fn(async () => {});
const mockSetCustomUserClaims = vi.fn(async () => {});

const mockCookieGet = vi.fn();
const mockHeadersGet = vi.fn();
const mockRunTransaction = vi.fn();
const mockDocGet = vi.fn();
const mockDocUpdate = vi.fn(async () => {});
const mockDocCreate = vi.fn();
const mockQueryGet = vi.fn();

const mockUnsubscribe = vi.fn();
const mockOnSnapshot = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
  headers: vi.fn(async () => ({
    get: mockHeadersGet,
  })),
}));

vi.mock("../src/lib/firebase/admin", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/firebase/admin")>(
    "../src/lib/firebase/admin"
  );
  return {
    ...actual,
    getFirebaseAdminAuth: vi.fn(() => ({
      verifyIdToken: mockVerifyIdToken,
      getUser: mockGetUser,
      updateUser: mockUpdateUser,
      createSessionCookie: mockCreateSessionCookie,
      verifySessionCookie: mockVerifySessionCookie,
      revokeRefreshTokens: mockRevokeRefreshTokens,
      setCustomUserClaims: mockSetCustomUserClaims,
    })),
    getFirebaseAdminFirestore: vi.fn(() => ({
      collection: vi.fn((colName: string) => ({
        doc: vi.fn((id: string) => ({
          id,
          path: `${colName}/${id}`,
          get: mockDocGet,
          update: mockDocUpdate,
          create: mockDocCreate,
        })),
        where: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(() => ({ get: mockQueryGet })),
            orderBy: vi.fn(() => ({
              limit: vi.fn(() => ({ get: mockQueryGet })),
            })),
          })),
          orderBy: vi.fn(() => ({
            limit: vi.fn(() => ({ get: mockQueryGet })),
          })),
          limit: vi.fn(() => ({ get: mockQueryGet })),
        })),
        limit: vi.fn(() => ({ get: mockQueryGet })),
        get: mockQueryGet,
        add: vi.fn(async () => ({ id: "audit-1" })),
      })),
      runTransaction: mockRunTransaction,
    })),
  };
});

vi.mock("../src/lib/firebase/client", () => ({
  isFirebaseClientConfigured: vi.fn(() => true),
  getFirebaseFirestoreClient: vi.fn(() => ({})),
}));

vi.mock("firebase/firestore", async () => {
  const actual = await vi.importActual<typeof import("firebase/firestore")>(
    "firebase/firestore"
  );
  return {
    ...actual,
    collection: vi.fn((_db, name: string) => ({ type: "collection", name })),
    doc: vi.fn((_db, name: string, id: string) => ({ type: "doc", name, id })),
    query: vi.fn((target, ...constraints) => ({ target, constraints })),
    where: vi.fn((f, op, v) => ({ where: [f, op, v] })),
    orderBy: vi.fn((f, dir) => ({ orderBy: [f, dir] })),
    limit: vi.fn((n) => ({ limit: n })),
    onSnapshot: (...args: unknown[]) => {
      mockOnSnapshot(...args);
      return mockUnsubscribe;
    },
  };
});

describe("Firebase Auth, Firestore Transactions, Security & Realtime", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Normalizes multiline and escaped FIREBASE_PRIVATE_KEY values", () => {
    const escaped = '"-----BEGIN PRIVATE KEY-----\\nABC\\nDEF\\n-----END PRIVATE KEY-----\\n"';
    expect(normalizeFirebasePrivateKey(escaped)).toBe(
      "-----BEGIN PRIVATE KEY-----\nABC\nDEF\n-----END PRIVATE KEY-----\n"
    );
  });

  it("2. Session exchange verifies Firebase ID token, assigns first-user admin role, and sets httpOnly cookie", async () => {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: "firebase-uid-1",
      email: "admin@candlepulse.io",
      name: "Admin",
    });
    mockGetUser.mockResolvedValueOnce({
      uid: "firebase-uid-1",
      email: "admin@candlepulse.io",
      displayName: "Admin",
    });
    mockRunTransaction.mockImplementationOnce(async (fn) =>
      fn({
        get: vi
          .fn()
          .mockResolvedValueOnce({ exists: false }) // users/{uid} doesn't exist
          .mockResolvedValueOnce({ empty: true, docs: [] }), // no existing admin -> first user becomes admin
        set: vi.fn(),
      })
    );
    mockCreateSessionCookie.mockResolvedValueOnce("fb-session-cookie-abc");

    const { POST: postSession } = await import("../src/app/api/auth/session/route");
    const res = await postSession(
      new Request("http://localhost/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idToken: "mock.firebase.id.token.value.1234567890",
        }),
      })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.user.userId).toBe("firebase-uid-1");
    expect(json.user.role).toBe("admin");
    expect(mockSetCustomUserClaims).toHaveBeenCalledWith("firebase-uid-1", {
      role: "admin",
    });
    expect(res.headers.get("set-cookie")).toContain(
      `${SESSION_COOKIE_NAME}=fb-session-cookie-abc`
    );
  });

  it("3. Logout revokes Firebase refresh tokens and clears session cookie", async () => {
    mockCookieGet.mockReturnValueOnce({ value: "fb-session-cookie-abc" });
    mockVerifySessionCookie.mockResolvedValueOnce({ uid: "firebase-uid-1" });

    const { POST: logout } = await import("../src/app/api/auth/logout/route");
    const res = await logout();

    expect(res.status).toBe(200);
    expect(mockRevokeRefreshTokens).toHaveBeenCalledWith("firebase-uid-1");
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=;`);
  });

  it("4. Cross-user delivery retry is rejected with 403 even for an admin", async () => {
    mockCookieGet.mockReturnValueOnce({ value: "admin-session" });
    mockVerifySessionCookie.mockResolvedValueOnce({
      uid: "admin-A",
      email: "a@candlepulse.io",
      role: "admin",
    });
    mockRunTransaction.mockImplementationOnce(async (fn) =>
      fn({
        get: vi.fn(async () => ({
          exists: true,
          data: () => ({
            uid: "admin-A",
            email: "a@candlepulse.io",
            role: "admin",
          }),
        })),
        set: vi.fn(),
      })
    );
    mockDocGet.mockResolvedValueOnce({
      exists: true,
      id: "del-owned-by-B",
      data: () => ({ userId: "admin-B", channel: "whatsapp" }),
    });

    const { POST: retryPost } = await import(
      "../src/app/api/admin/deliveries/retry/route"
    );
    const res = await retryPost(
      new Request("http://localhost/api/admin/deliveries/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId: "del-owned-by-B" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("5. Atomic breakout alert persistence uses deterministic SHA-256 ID inside Firestore transaction", async () => {
    const {
      deterministicAlertDocId,
      recordBreakoutAlertAtomic,
    } = await import("../src/lib/firebase/firestore");

    const signal: BreakoutSignal = {
      eventKey: "BINANCE_SPOT:BTCUSDT:1h:2026-12-18T05:00:00.000Z:BUY",
      symbol: "BTCUSDT",
      exchange: "BINANCE_SPOT",
      timeframe: "1h",
      signal: "BUY",
      price: 90500.5,
      previousHigh: 90500,
      previousLow: 89800,
      candleOpenTime: Date.UTC(2026, 11, 18, 5, 0, 0),
      referenceCandleOpenTime: Date.UTC(2026, 11, 18, 4, 0, 0),
      eventTime: Date.UTC(2026, 11, 18, 5, 2, 0),
    };

    const expectedId = deterministicAlertDocId(signal.eventKey);
    const txCreate = vi.fn();

    // First transaction: alert does not exist -> creates alert + whatsapp delivery
    mockRunTransaction.mockImplementationOnce(async (fn) =>
      fn({
        get: vi.fn(async () => ({ exists: false })),
        create: txCreate,
      })
    );

    const first = await recordBreakoutAlertAtomic({
      userId: "firebase-uid-1",
      signal,
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(first).toEqual({ inserted: true, alertId: expectedId });
    expect(txCreate).toHaveBeenCalledTimes(2);

    // Second transaction: alert already exists -> rejects duplicate atomically
    mockRunTransaction.mockImplementationOnce(async (fn) =>
      fn({
        get: vi.fn(async () => ({ exists: true })),
        create: vi.fn(),
      })
    );

    const second = await recordBreakoutAlertAtomic({
      userId: "firebase-uid-1",
      signal,
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(second).toEqual({ inserted: false, alertId: null });
  });

  it("6. WorkerDatabase prevents duplicate Telegram fallback via atomic create ALREADY_EXISTS", async () => {
    const { WorkerDatabase } = await import("../worker/src/database");
    const mockCreate = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ code: 6, message: "ALREADY_EXISTS" });

    const mockFirestore = {
      collection: vi.fn((colName: string) => ({
        where: vi.fn(() => ({
          limit: vi.fn(() => ({
            get: vi.fn(async () =>
              colName === "users"
                ? {
                    empty: false,
                    docs: [{ id: "admin-1", data: () => ({ uid: "admin-1" }) }],
                  }
                : { empty: true, docs: [] }
            ),
          })),
        })),
        doc: vi.fn(() => ({ create: mockCreate })),
      })),
    };

    const workerDb = new WorkerDatabase(
      "proj",
      "email",
      "key",
      mockFirestore as never
    );

    const first = await workerDb.queueTelegramFallback("alert-1", "WA failed");
    const second = await workerDb.queueTelegramFallback("alert-1", "Duplicate");
    expect(first).toBe(true);
    expect(second).toBe(false);
  });

  it("7. Firestore Realtime subscribes to user-scoped queries, ignores initial snapshot, fires on updates, and unsubscribes", async () => {
    const { subscribeToDashboardRealtime } = await import(
      "../src/lib/firebase/realtime"
    );

    const onAlertEvent = vi.fn();
    const onDeliveryEvent = vi.fn();
    const onHealthEvent = vi.fn();

    const cleanup = subscribeToDashboardRealtime({
      userId: "firebase-uid-1",
      onAlertEvent,
      onDeliveryEvent,
      onHealthEvent,
    });

    expect(mockOnSnapshot).toHaveBeenCalledTimes(4); // alerts, deliveries, agent_settings, system_health

    // First call is alerts listener
    const alertsCallback = mockOnSnapshot.mock.calls[0][1] as () => void;
    alertsCallback(); // initial snapshot ignored
    expect(onAlertEvent).not.toHaveBeenCalled();

    alertsCallback(); // subsequent live update triggers callback
    expect(onAlertEvent).toHaveBeenCalledTimes(1);

    cleanup();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(4);
  });

  it("8. Health endpoint reports firestoreDb healthy and worker offline when heartbeat is stale", async () => {
    const staleDate = new Date(Date.now() - 120_000);
    mockQueryGet.mockResolvedValueOnce({
      docs: [
        {
          id: "market_worker",
          data: () => ({
            component: "market_worker",
            status: "healthy",
            lastHeartbeat: staleDate,
            lastSuccessAt: staleDate,
            lastError: null,
            metadata: {},
            updatedAt: staleDate,
          }),
        },
      ],
    });

    const { GET: getHealth } = await import("../src/app/api/health/route");
    const res = await getHealth();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.firestoreDb).toBe("healthy");
    expect(json.marketWorker).toBe("offline");
  });
});
