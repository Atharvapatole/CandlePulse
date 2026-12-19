import {
  convexAuthNextjsMiddleware,
  createRouteMatcher,
  nextjsMiddlewareRedirect,
} from "@convex-dev/auth/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  "/login",
  "/reset-password",
  "/api/webhooks/(.*)",
  "/api/health",
]);

const isAuthPage = createRouteMatcher(["/login", "/reset-password"]);

const baseAuthMiddleware = convexAuthNextjsMiddleware(
  async (request, { convexAuth }) => {
    const pathname = request.nextUrl.pathname;
    if (pathname.startsWith("/api/")) {
      return;
    }

    const authenticated = await convexAuth.isAuthenticated();

    if (!isPublicRoute(request) && !authenticated) {
      return nextjsMiddlewareRedirect(request, "/login");
    }

    if (isAuthPage(request) && authenticated) {
      return nextjsMiddlewareRedirect(request, "/");
    }
  }
);

export default function middleware(
  request: Parameters<typeof baseAuthMiddleware>[0],
  event: Parameters<typeof baseAuthMiddleware>[1]
) {
  if (!process.env.NEXT_PUBLIC_CONVEX_URL?.trim()) {
    return NextResponse.next();
  }
  return baseAuthMiddleware(request, event);
}

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
