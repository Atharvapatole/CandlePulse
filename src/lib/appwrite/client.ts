import { Account, Client, Databases, Realtime } from "appwrite";
import { getAppwritePublicConfig } from "./config";

let browserClient: Client | null = null;
let browserAccount: Account | null = null;
let browserDatabases: Databases | null = null;
let browserRealtime: Realtime | null = null;

/**
 * Returns the browser-safe Appwrite Client configured ONLY with public
 * endpoint & project ID. Never uses APPWRITE_API_KEY.
 */
export function getAppwriteBrowserClient(): Client {
  if (browserClient) return browserClient;

  const cfg = getAppwritePublicConfig();
  if (!cfg.endpoint || !cfg.projectId) {
    throw new Error(
      "Missing NEXT_PUBLIC_APPWRITE_ENDPOINT or NEXT_PUBLIC_APPWRITE_PROJECT_ID"
    );
  }

  browserClient = new Client()
    .setEndpoint(cfg.endpoint)
    .setProject(cfg.projectId);

  return browserClient;
}

export function getAppwriteBrowserAccount(): Account {
  if (!browserAccount) {
    browserAccount = new Account(getAppwriteBrowserClient());
  }
  return browserAccount;
}

export function getAppwriteBrowserDatabases(): Databases {
  if (!browserDatabases) {
    browserDatabases = new Databases(getAppwriteBrowserClient());
  }
  return browserDatabases;
}

export function getAppwriteBrowserRealtime(): Realtime {
  if (!browserRealtime) {
    browserRealtime = new Realtime(getAppwriteBrowserClient());
  }
  return browserRealtime;
}
