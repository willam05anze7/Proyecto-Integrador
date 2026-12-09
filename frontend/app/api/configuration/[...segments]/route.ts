import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

type Context = { params: Promise<{ segments: string[] }> };
const id = /^[1-9]\d*$/;

function allowed(parts: string[], method: string) {
  const [kind, parent, resource, item] = parts;
  const main = kind === "branches" || kind === "categories";
  if (!main) return false;
  if (parts.length === 1) return method === "GET" || method === "POST";
  if (!id.test(parent)) return false;
  if (parts.length === 2) return method === "GET" || method === "PATCH";
  if (kind !== "branches") return false;
  if (parts.length === 3 && resource === "phones") return method === "GET" || method === "POST";
  if (parts.length === 3 && resource === "schedules") return method === "GET" || method === "PUT";
  return parts.length === 4 && resource === "phones" && id.test(item) && ["PATCH", "DELETE"].includes(method);
}

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const options = { headers: { "Cache-Control": "no-store" } };
  const method = request.method;
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !allowed(segments, method)) {
    return NextResponse.json({ detail: "Ruta no disponible." }, { ...options, status: 404 });
  }

  const origin = request.headers.get("origin");
  const hasBody = method !== "GET" && method !== "DELETE";
  if (method !== "GET" && !hasSameOrigin(request, origin)) {
    return NextResponse.json({ detail: "Origen de la solicitud no autorizado." }, { ...options, status: 403 });
  }
  if (hasBody && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({ detail: "Se esperaba un cuerpo JSON." }, { ...options, status: 415 });
  }

  try {
    const query = method === "GET" ? request.nextUrl.search : "";
    const upstream = await requestBackend(
      `/${segments.join("/")}${query}`, method,
      request.cookies.get(WEB_SESSION_COOKIE)?.value,
      origin && method !== "GET" ? { origin, body: hasBody ? await request.text() : undefined } : undefined,
    );
    if (upstream.status === 204) return new NextResponse(null, { ...options, status: 204 });
    return NextResponse.json(await upstream.json(), { ...options, status: upstream.status });
  } catch {
    return NextResponse.json({ detail: "No se pudo conectar con el servicio de configuración." }, { ...options, status: 503 });
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
