import { ConvexHttpClient } from "convex/browser";
import { fetchMutation, fetchQuery } from "convex/nextjs";

export function getConvexUrl(): string {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL?.trim();
  if (!url) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL is not configured");
  }
  return url;
}

export function getWorkerSecret(): string {
  const secret = process.env.WORKER_SECRET?.trim();
  if (!secret) {
    throw new Error("WORKER_SECRET is not configured");
  }
  return secret;
}

export function getAppPublicUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL?.trim()?.replace(/\/+$/, "") ||
    "https://candlepulse.vercel.app"
  );
}

export function createServerConvexHttpClient(): ConvexHttpClient {
  if (typeof window !== "undefined") {
    throw new Error("Server Convex HTTP client cannot run in the browser");
  }
  return new ConvexHttpClient(getConvexUrl());
}

export { fetchMutation, fetchQuery };
