import type { NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "./web-auth";

export async function boundedBody(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Blob | null> {
  const reader = body?.getReader();
  if (!reader) return new Blob();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return new Blob(chunks);
      size += chunk.value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(new Uint8Array(chunk.value));
    }
  } finally {
    reader.releaseLock();
  }
}

type AuthAction = "login" | "me" | "logout" | "register" | "accept-invitation" |
  "recover" | "reset-password" | "activity";

export function hasSameOrigin(request: NextRequest, origin: string | null) {
  const { hostname, port, protocol } = request.nextUrl;
  const host = request.headers.get("host")?.toLowerCase();
  const localHost = /^(localhost|127\.0\.0\.1)(?::([0-9]+))?$/.exec(host ?? "");
  // Next normalizes loopback URLs to localhost. Compare the original HTTP host in local development.
  if (process.env.NODE_ENV === "development" && protocol === "http:" &&
    (hostname === "localhost" || hostname === "127.0.0.1") && localHost &&
    (localHost[2] || "80") === (port || "80")) {
    return origin === `http://${host}`;
  }
  return origin === request.nextUrl.origin;
}

export function requestWebAuth(action: AuthAction, token?: string, mutation?: { origin: string; body?: string }) {
  return requestBackend(`/auth/${action}`, action === "me" ? "GET" : "POST", token, mutation);
}

export function requestBackend(path: string, method: string, token?: string, mutation?: { origin: string; body?: string | Blob; contentType?: string }) {
  const apiUrl = (process.env.API_SERVER_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000")
    .replace(/\/+$/, "");
  const headers = new Headers();
  if (token && (/^s1_[A-Za-z0-9_-]{43}$/.test(token) || /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))) {
    headers.set("Cookie", `${WEB_SESSION_COOKIE}=${token}`);
  }
  if (mutation) headers.set("Origin", mutation.origin);
  if (typeof mutation?.body === "string") headers.set("Content-Type", "application/json");
  if (mutation?.contentType) headers.set("Content-Type", mutation.contentType);
  return fetch(`${apiUrl}/api/v1${path}`, {
    method,
    headers,
    body: mutation?.body,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
}
