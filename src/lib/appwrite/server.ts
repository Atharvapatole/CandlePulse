import { Account, Client, Databases, Users } from "node-appwrite";
import { getAppwritePublicConfig } from "./config";

let cachedAdminClient: Client | null = null;

/**
 * Trusted Appwrite Node.js Server SDK client authenticated with APPWRITE_API_KEY.
 * STRICTLY SERVER-SIDE — throws if ever imported or executed in a browser context.
 */
export function getAppwriteAdminClient(): Client {
  if (typeof window !== "undefined") {
    throw new Error("Appwrite server SDK with API key cannot run in the browser");
  }

  if (cachedAdminClient) return cachedAdminClient;

  const cfg = getAppwritePublicConfig();
  const apiKey = process.env.APPWRITE_API_KEY?.trim();

  if (!cfg.endpoint || !cfg.projectId || !apiKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_APPWRITE_ENDPOINT, NEXT_PUBLIC_APPWRITE_PROJECT_ID, or APPWRITE_API_KEY"
    );
  }

  cachedAdminClient = new Client()
    .setEndpoint(cfg.endpoint)
    .setProject(cfg.projectId)
    .setKey(apiKey);

  return cachedAdminClient;
}

export function getAppwriteAdminServices(): {
  client: Client;
  databases: Databases;
  users: Users;
  account: Account;
} {
  const client = getAppwriteAdminClient();
  return {
    client,
    databases: new Databases(client),
    users: new Users(client),
    account: new Account(client),
  };
}

/**
 * Creates a request-scoped Appwrite Client authenticated with a user's session secret.
 * Used to validate user identity directly against Appwrite Account (`account.get()`).
 */
export function createAppwriteSessionClient(sessionSecret: string): {
  client: Client;
  account: Account;
  databases: Databases;
} {
  if (typeof window !== "undefined") {
    throw new Error("Server session client cannot run in the browser");
  }

  const cfg = getAppwritePublicConfig();
  if (!cfg.endpoint || !cfg.projectId) {
    throw new Error(
      "Missing NEXT_PUBLIC_APPWRITE_ENDPOINT or NEXT_PUBLIC_APPWRITE_PROJECT_ID"
    );
  }

  const client = new Client()
    .setEndpoint(cfg.endpoint)
    .setProject(cfg.projectId)
    .setSession(sessionSecret);

  return {
    client,
    account: new Account(client),
    databases: new Databases(client),
  };
}

/**
 * Creates an unauthenticated server-side Account client (no API key, no session)
 * for operations like `createEmailPasswordSession` or `create` on behalf of the caller.
 */
export function createAppwritePublicServerAccount(): Account {
  const cfg = getAppwritePublicConfig();
  if (!cfg.endpoint || !cfg.projectId) {
    throw new Error(
      "Missing NEXT_PUBLIC_APPWRITE_ENDPOINT or NEXT_PUBLIC_APPWRITE_PROJECT_ID"
    );
  }
  const client = new Client()
    .setEndpoint(cfg.endpoint)
    .setProject(cfg.projectId);
  return new Account(client);
}
