import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

type Context = { params: Promise<{ segments?: string[] }> };

function allowed(parts: string[], method: string) {
  const [first, action] = parts;
  if (!first) return ["GET", "POST"].includes(method);
  if (parts.length === 1 && first === "quote") return method === "POST";
  if (parts.length === 1 && first === "terms") return ["GET", "POST"].includes(method);
  if (parts.length === 1 && ["availability", "customers", "scope"].includes(first)) return method === "GET";
  if (!/^[1-9]\d{0,9}$/.test(first)) return false;
  if (parts.length === 1) return ["GET", "PATCH"].includes(method);
  if (parts.length === 2 && action === "close") return ["GET", "POST"].includes(method);
  return parts.length === 2 && ["confirm", "cancel", "no-show", "qr-payment", "notify"].includes(action) && method === "POST";
}

async function forward(request: NextRequest, { params }: Context) {
  const { segments = [] } = await params;
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, detail: string) => NextResponse.json({ detail }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !allowed(segments, method)) {
    return fail(404, "Ruta de reservas no disponible.");
  }
  const origin = request.headers.get("origin");
  if (method !== "GET" && !hasSameOrigin(request, origin)) return fail(403, "Origen no autorizado.");
  if (method !== "GET" && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return fail(415, "Se esperaba un cuerpo JSON.");
  }
  const path = segments[0] === "customers" ? "/customers" : ["/reservations", ...segments].join("/");
  const token = segments[0] === "availability" ? undefined : request.cookies.get(WEB_SESSION_COOKIE)?.value;
  try {
    let body: string | undefined;
    if (method !== "GET") {
      const reader = request.body?.getReader();
      if (!reader) return fail(422, "Completa los datos de la solicitud.");
      const decoder = new TextDecoder();
      const bodyLimit = segments[0] === "terms" ? 128 * 1024 : 8192;
      body = "";
      let bytes = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > bodyLimit) {
            await reader.cancel().catch(() => undefined);
            return fail(413, "Solicitud demasiado grande.");
          }
          body += decoder.decode(chunk.value, { stream: true });
        }
        body += decoder.decode();
      } finally {
        reader.releaseLock();
      }
    }
    const upstream = await requestBackend(
      path + (method === "GET" ? request.nextUrl.search : ""), method, token, body !== undefined && origin ? { origin, body } : undefined,
    );
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return fail(503, "No se pudo consultar el servicio de reservas.");
  }
}

export { forward as GET, forward as POST, forward as PATCH };
