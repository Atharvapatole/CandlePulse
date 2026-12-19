/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import type * as alerts from "../alerts.js";
import type * as auth from "../auth.js";
import type * as credentials from "../credentials.js";
import type * as health from "../health.js";
import type * as passwordReset from "../passwordReset.js";
import type * as settings from "../settings.js";
import type * as users from "../users.js";
import type * as worker from "../worker.js";

declare const fullApi: ApiFromModules<{
  alerts: typeof alerts;
  auth: typeof auth;
  credentials: typeof credentials;
  health: typeof health;
  passwordReset: typeof passwordReset;
  settings: typeof settings;
  users: typeof users;
  worker: typeof worker;
}>;

export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
