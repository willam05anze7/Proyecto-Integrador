import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { boundedBody, hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

const id = /^[1-9]\d{0,9}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
type Context = { params: Promise<{ segments: string[] }> };

function allowed([domain, item, action, extra]: string[], size: number, method: string) {
  if (domain === "deliveries") return method === "GET"
    ? (item === "candidates" && (size === 2 || size === 3 && id.test(action))) || (item === "history" && size === 2)
    : size === 1 || size === 2 && item === "preparations";
  if (domain === "rentals") return method === "GET"
    ? size === 1 || size === 2 && (["late", "history"].includes(item) || id.test(item))
    : id.test(item) && action === "return" && (size === 3 || size === 4 && extra === "preparations");
  if (domain === "cleaning-tasks") return method === "GET" ? size === 1 : size === 3 && uuid.test(item) && action === "complete";
  return domain === "operation-evidence" && (method === "GET" ? size === 3 && uuid.test(item) && action === "access" : size === 1);
}

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, detail: string) => NextResponse.json({ detail }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !["GET", "POST"].includes(method) ||
    !allowed(segments, segments.length, method)) {
    return fail(404, "Ruta no disponible.");
  }
  const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
  if (!token) return fail(401, "Inicia sesión para continuar.");
  const origin = request.headers.get("origin");
  if (method === "POST" && !hasSameOrigin(request, origin)) return fail(403, "Origen de la solicitud no autorizado.");
  const multipart = segments[0] === "operation-evidence" && method === "POST";
  const contentType = request.headers.get("content-type") ?? "";
  if (method === "POST" && contentType.split(";")[0] !== (multipart ? "multipart/form-data" : "application/json")) {
    return fail(415, "Formato de solicitud no admitido.");
  }
  try {
    const body = method === "POST" ? await boundedBody(request.body, multipart ? 5 * 1024 * 1024 + 16384 : 256 * 1024) : undefined;
    if (body === null) return fail(413, "La evidencia supera el límite permitido.");
    const query = method === "GET" ? request.nextUrl.search : "";
    const upstream = await requestBackend(`/${segments.join("/")}${query}`, method, token,
      method === "POST" && origin ? { origin, body, contentType } : undefined);
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return fail(503, "No se pudo verificar la operación.");
  }
}

export { forward as GET, forward as POST };
