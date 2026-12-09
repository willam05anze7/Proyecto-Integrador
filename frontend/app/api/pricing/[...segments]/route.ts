import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { boundedBody, hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

type Context = { params: Promise<{ segments: string[] }> };
const integerId = /^[1-9]\d{0,9}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowed(parts: string[], method: string) {
  const [group, resource, item] = parts;
  if (group === "options") return parts.length === 1 && method === "GET";
  if (group === "quote") return parts.length === 1 && method === "POST" ||
    parts.length === 2 && resource === "staff" && method === "POST";
  if (group === "rates" && resource === "categories") {
    return parts.length === 2 && method === "GET" ||
      parts.length === 3 && integerId.test(item) && ["PUT", "DELETE"].includes(method);
  }
  if (["seasons", "extras"].includes(group)) {
    return parts.length === 1 && ["GET", "POST"].includes(method) ||
      parts.length === 2 && integerId.test(resource) && ["PATCH", "DELETE"].includes(method);
  }
  if (["mileage-plans", "discounts"].includes(group)) {
    return parts.length === 1 && ["GET", "POST"].includes(method) ||
      parts.length === 2 && uuid.test(resource) && ["PATCH", "DELETE"].includes(method);
  }
  if (group === "discount-requests") {
    return parts.length === 1 && ["GET", "POST"].includes(method) ||
      parts.length === 2 && uuid.test(resource) && method === "PATCH";
  }
  return false;
}

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, detail: string) => NextResponse.json({ detail }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" ||
      segments.some((segment) => !segment || /[^a-z0-9-]/i.test(segment)) || !allowed(segments, method)) {
    return fail(404, "Ruta de tarifas no disponible.");
  }
  const origin = request.headers.get("origin");
  if (method !== "GET" && !hasSameOrigin(request, origin)) {
    return fail(403, "Origen de la solicitud no autorizado.");
  }
  const hasBody = !["GET", "DELETE"].includes(method);
  if (hasBody && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return fail(415, "Se esperaba un cuerpo JSON.");
  }
  try {
    const query = method === "GET" ? request.nextUrl.search : "";
    const isPublic = segments[0] === "options" || segments[0] === "quote" && segments[1] !== "staff";
    const token = isPublic ? undefined : request.cookies.get(WEB_SESSION_COOKIE)?.value;
    if (!isPublic && !token) return fail(401, "Se requiere una sesión autentificada.");
    const body = hasBody ? await boundedBody(request.body, 32 * 1024) : undefined;
    if (body === null) return fail(413, "La solicitud de tarifas supera el tamaño permitido.");
    const upstream = await requestBackend(
      `/pricing/${segments.join("/")}${query}`,
      method,
      token,
      origin && method !== "GET"
        ? { origin, body, contentType: hasBody ? "application/json" : undefined }
        : undefined,
    );
    if (upstream.status === 204) return new NextResponse(null, { status: 204, headers });
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return fail(503, "No se pudo confirmar la operación de tarifas.");
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
