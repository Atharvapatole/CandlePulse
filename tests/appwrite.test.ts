import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BreakoutSignal } from "@candlepulse/core";
import { SESSION_COOKIE_NAME } from "../src/lib/appwrite/config";

const mockUsersCreate = vi.fn();
const mockUsersCreateSession = vi.fn();
const mockUsersGet = vi.fn();
const mockPublicCreateEmailSession = vi.fn();
const mockSessionAccountGet = vi.fn();
const mockSessionAccountDelete = vi.fn();

const mockCreateDocument = vi.fn();
const mockGetDocument = vi.fn();
const mockListDocuments = vi.fn();
const mockUpdateDocument = vi.fn();
const mockDatabasesGet = vi.fn();
const mockCookieGet = vi.fn();

const mockRealtimeUnsubscribe = vi.fn(async () => {});
const mockRealtimeSubscribe = vi.fn<
  (
    channels: string[],
    cb: (event: {
      channels: string[];
      events: string[];
      payload: unknown;
      timestamp: string;
    }) => void
  ) => Promise<{
    unsubscribe: typeof mockRealtimeUnsubscribe;
    update: ReturnType<typeof vi.fn>;
    close: typeof mockRealtimeUnsubscribe;
  }>
>(async () => ({
  unsubscribe: mockRealtimeUnsubscribe,
  update: vi.fn(),
  close: mockRealtimeUnsubscribe,
}));
const mockRealtimeOnOpen = vi.fn();
const mockRealtimeOnClose = vi.fn();
const mockRealtimeOnError = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: mockCookieGet,
  })),
}));

vi.mock("../src/lib/appwrite/server", () => ({
  getAppwriteAdminServices: vi.fn(() => ({
    users: {
      create: mockUsersCreate,
      createSession: mockUsersCreateSession,
      get: mockUsersGet,
    },
    databases: {
      get: mockDatabasesGet,
      createDocument: mockCreateDocument,
      getDocument: mockGetDocument,
      listDocuments: mockListDocuments,
      updateDocument: mockUpdateDocument,
    },
  })),
  createAppwritePublicServerAccount: vi.fn(() => ({
    createEmailPasswordSession: mockPublicCreateEmailSession,
  })),
  createAppwriteSessionClient: vi.fn(() => ({
    account: {
      get: mockSessionAccountGet,
      deleteSession: mockSessionAccountDelete,
    },
  })),
}));

vi.mock("../src/lib/appwrite/client", () => ({
  getAppwriteBrowserRealtime: vi.fn(() => ({
    subscribe: mockRealtimeSubscribe,
    onOpen: mockRealtimeOnOpen,
    onClose: mockRealtimeOnClose,
    onError: mockRealtimeOnError,
  })),
}));

describe("Appwrite Auth, Atomic Alerts, Isolation & Realtime (Migration Suite)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT = "https://cloud.appwrite.io/v1";
    process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID = "test-project";
    process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID = "6b2522970033e7d4a268";
  });

  it("1. Appwrite registration creates user, assigns first admin role, and sets httpOnly session cookie", async () => {
    mockUsersCreate.mockResolvedValueOnce({
      $id: "user-admin-1",
      email: "admin@candlepulse.io",
      name: "Admin",
      labels: [],
    });
    mockGetDocument.mockRejectedValueOnce({ code: 404 });
    mockListDocuments.mockResolvedValueOnce({ total: 0, documents: [] }); // No existing admins -> becomes admin
    mockCreateDocument.mockResolvedValueOnce({ $id: "user-admin-1" });
    mockUsersCreateSession.mockResolvedValueOnce({
      $id: "sess-1",
      secret: "appwrite-secret-123",
    });

    const { POST: register } = await import("../src/app/api/auth/register/route");
    const req = new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@candlepulse.io",
        password: "StrongPassword123",
        name: "Admin",
      }),
    });

    const res = await register(req);
    const json = await res.json();

    expect(res.status).toBe(201);
    expect(json.user.role).toBe("admin");
    expect(res.headers.get("set-cookie")).toContain(
      `${SESSION_COOKIE_NAME}=appwrite-secret-123`
    );
  });

  it("2 & 3. Appwrite login sets session cookie and logout deletes session and clears cookie", async () => {
    mockPublicCreateEmailSession.mockResolvedValueOnce({
      $id: "sess-2",
      userId: "user-1",
      secret: "login-secret-xyz",
    });
    mockUsersGet.mockResolvedValueOnce({
      $id: "user-1",
      email: "user@candlepulse.io",
      name: "User",
      labels: [],
    });
    mockGetDocument.mockResolvedValueOnce({
      $id: "user-1",
      email: "user@candlepulse.io",
      name: "User",
      role: "viewer",
    });

    const { POST: login } = await import("../src/app/api/auth/login/route");
    const loginRes = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "user@candlepulse.io",
          password: "StrongPassword123",
        }),
      })
    );
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get("set-cookie")).toContain(
      `${SESSION_COOKIE_NAME}=login-secret-xyz`
    );

    mockCookieGet.mockReturnValueOnce({ value: "login-secret-xyz" });
    mockSessionAccountDelete.mockResolvedValueOnce({});
    const { POST: logout } = await import("../src/app/api/auth/logout/route");
    const logoutRes = await logout();
    expect(logoutRes.status).toBe(200);
    expect(mockSessionAccountDelete).toHaveBeenCalledWith("current");
    expect(logoutRes.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=;`);
  });

  it("5. User permission isolation scopes alert queries to authenticated userId and blocks cross-user retries", async () => {
    const { listUserAlertsWithDeliveries } = await import(
      "../src/lib/appwrite/database"
    );
    mockListDocuments.mockResolvedValueOnce({ total: 0, documents: [] });

    await listUserAlertsWithDeliveries({
      userId: "user-isolated-42",
      role: "viewer",
      limit: 20,
    });

    const queryArgs = mockListDocuments.mock.calls[0]?.[2] as string[];
    expect(queryArgs.some((q) => q.includes("user-isolated-42"))).toBe(true);

    // Cross-user delivery retry attempt rejected with 403
    mockCookieGet.mockReturnValueOnce({ value: "admin-secret" });
    mockSessionAccountGet.mockResolvedValueOnce({
      $id: "admin-A",
      email: "a@candlepulse.io",
      name: "Admin A",
      labels: ["admin"],
    });
    mockGetDocument
      .mockResolvedValueOnce({
        $id: "admin-A",
        role: "admin",
        email: "a@candlepulse.io",
        name: "Admin A",
      })
      .mockResolvedValueOnce({
        $id: "del-owned-by-B",
        userId: "admin-B",
        channel: "whatsapp",
      });

    const { POST: retryPost } = await import(
      "../src/app/api/admin/deliveries/retry/route"
    );
    const retryRes = await retryPost(
      new Request("http://localhost/api/admin/deliveries/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryId: "del-owned-by-B" }),
      })
    );
    expect(retryRes.status).toBe(403);
  });

  it("8 & 9. Atomic alert creation & duplicate prevention using deterministic Appwrite document IDs", async () => {
    const { recordBreakoutAlertAtomic, deterministicAlertDocId } = await import(
      "../src/lib/appwrite/database"
    );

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

    const expectedDocId = deterministicAlertDocId(signal.eventKey);

    // First insert succeeds + creates whatsapp delivery doc
    mockCreateDocument.mockResolvedValueOnce({ $id: expectedDocId });
    mockCreateDocument.mockResolvedValueOnce({ $id: "del-wa" });

    const first = await recordBreakoutAlertAtomic({
      userId: "user-1",
      signal,
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(first).toEqual({ inserted: true, alertId: expectedDocId });

    // Second concurrent insert collides with Appwrite 409 Conflict -> rejected safely
    mockCreateDocument.mockRejectedValueOnce({ code: 409 });
    const second = await recordBreakoutAlertAtomic({
      userId: "user-1",
      signal,
      queueWhatsapp: true,
      queueTelegram: false,
    });
    expect(second).toEqual({ inserted: false, alertId: null });
  });

  it("10 & 11 & 12. Appwrite Realtime subscribes to authorized channels, routes events, and cleans up", async () => {
    const { subscribeToDashboardRealtime } = await import(
      "../src/lib/appwrite/realtime"
    );

    const onAlertEvent = vi.fn();
    const onDeliveryEvent = vi.fn();
    const onHealthEvent = vi.fn();

    const cleanup = subscribeToDashboardRealtime({
      onAlertEvent,
      onDeliveryEvent,
      onHealthEvent,
    });

    // Wait microtask for subscribe promise resolution
    await Promise.resolve();

    expect(mockRealtimeSubscribe).toHaveBeenCalledTimes(1);
    const [channels, callback] = mockRealtimeSubscribe.mock.calls[0];
    expect(channels).toContain(
      "databases.6b2522970033e7d4a268.collections.alerts.documents"
    );
    expect(channels).toContain(
      "databases.6b2522970033e7d4a268.collections.notification_deliveries.documents"
    );
    expect(channels).toContain(
      "databases.6b2522970033e7d4a268.collections.system_health.documents"
    );

    callback({
      channels: ["databases.6b2522970033e7d4a268.collections.alerts.documents"],
      events: ["databases.*.collections.*.documents.*.create"],
      payload: {},
      timestamp: new Date().toISOString(),
    });
    callback({
      channels: [
        "databases.6b2522970033e7d4a268.collections.notification_deliveries.documents",
      ],
      events: ["databases.*.collections.*.documents.*.update"],
      payload: {},
      timestamp: new Date().toISOString(),
    });

    expect(onAlertEvent).toHaveBeenCalledTimes(1);
    expect(onDeliveryEvent).toHaveBeenCalledTimes(1);
    expect(onHealthEvent).not.toHaveBeenCalled();

    cleanup();
    expect(mockRealtimeUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it("13. Health endpoint reports worker OFFLINE when Appwrite heartbeat is stale", async () => {
    const staleTimestamp = new Date(Date.now() - 120_000).toISOString();
    mockDatabasesGet.mockResolvedValueOnce({ $id: "6b2522970033e7d4a268" });
    mockListDocuments.mockResolvedValueOnce({
      total: 1,
      documents: [
        {
          $id: "market_worker",
          component: "market_worker",
          status: "healthy",
          lastHeartbeat: staleTimestamp,
          lastSuccessAt: staleTimestamp,
          lastError: null,
          metadataJson: "{}",
          updatedAt: staleTimestamp,
        },
      ],
    });

    const { GET: getHealth } = await import("../src/app/api/health/route");
    const res = await getHealth();
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.appwriteDb).toBe("healthy");
    expect(json.marketWorker).toBe("offline");
  });

  it("14. Login succeeds and sets session cookie even when database is unavailable", async () => {
    mockPublicCreateEmailSession.mockResolvedValueOnce({
      $id: "sess-db-missing",
      userId: "user-auth-only",
      secret: "auth-only-secret",
    });
    mockUsersGet.mockResolvedValueOnce({
      $id: "user-auth-only",
      email: "trader@candlepulse.io",
      name: "Trader",
      labels: ["admin"],
    });
    mockGetDocument.mockRejectedValueOnce({
      code: 404,
      type: "database_not_found",
      message: "Database with the requested ID '6b2522970033e7d4a268' could not be found.",
    });

    const { POST: login } = await import("../src/app/api/auth/login/route");
    const res = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "trader@candlepulse.io",
          password: "StrongPassword123",
        }),
      })
    );
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.user.userId).toBe("user-auth-only");
    expect(json.user.role).toBe("admin");
    expect(json.databaseWarning).toContain("6b2522970033e7d4a268");
    expect(res.headers.get("set-cookie")).toContain(
      `${SESSION_COOKIE_NAME}=auth-only-secret`
    );
  });

  it("15. getAuthenticatedContext remains authenticated when DB is uninitialized and creates missing user doc when DB exists", async () => {
    const { getAuthenticatedContext } = await import("../src/lib/appwrite/auth");

    // Case A: DB missing -> still authenticated, reports dbWarning
    mockCookieGet.mockReturnValueOnce({ value: "auth-only-secret" });
    mockSessionAccountGet.mockResolvedValueOnce({
      $id: "user-auth-only",
      email: "trader@candlepulse.io",
      name: "Trader",
      labels: [],
    });
    mockGetDocument.mockRejectedValueOnce({
      code: 404,
      type: "database_not_found",
      message: "Database with the requested ID '6b2522970033e7d4a268' could not be found.",
    });

    const ctxMissingDb = await getAuthenticatedContext();
    expect(ctxMissingDb).not.toBeNull();
    expect(ctxMissingDb?.userId).toBe("user-auth-only");
    expect(ctxMissingDb?.profileSynced).toBe(false);
    expect(ctxMissingDb?.dbWarning).toContain("6b2522970033e7d4a268");

    // Case B: DB exists, user profile doc missing -> creates doc securely
    mockCookieGet.mockReturnValueOnce({ value: "valid-secret" });
    mockSessionAccountGet.mockResolvedValueOnce({
      $id: "user-new-doc",
      email: "newuser@candlepulse.io",
      name: "New User",
      labels: [],
    });
    mockGetDocument.mockRejectedValueOnce({
      code: 404,
      type: "document_not_found",
      message: "Document with the requested ID could not be found.",
    });
    mockListDocuments.mockResolvedValueOnce({ total: 1, documents: [{ $id: "existing-admin" }] });
    mockCreateDocument.mockResolvedValueOnce({ $id: "user-new-doc" });

    const ctxCreatedDoc = await getAuthenticatedContext();
    expect(ctxCreatedDoc).not.toBeNull();
    expect(ctxCreatedDoc?.profileSynced).toBe(true);
    expect(ctxCreatedDoc?.role).toBe("viewer");
    expect(mockCreateDocument).toHaveBeenCalledTimes(1);
  });

  it("16. Centralized Appwrite config and WorkerDatabase default to database ID 6b2522970033e7d4a268", async () => {
    delete process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID;
    const { getAppwritePublicConfig } = await import("../src/lib/appwrite/config");
    const { WorkerDatabase } = await import("../worker/src/database");

    expect(getAppwritePublicConfig().databaseId).toBe("6b2522970033e7d4a268");
    const workerDb = new WorkerDatabase("https://cloud.appwrite.io/v1", "proj", "key");
    expect(workerDb.cols.databaseId).toBe("6b2522970033e7d4a268");
  });
});
