import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

type RouteContext = { params: Promise<{ segments?: string[] }> };

async function forward(request: NextRequest, { params }: RouteContext) {
  const { segments = [] } = await params;
  const [id, status] = segments;
  const record = Boolean(id && /^\d+$/.test(id));
  const method = request.method;
  const root = segments.length === 0;
  const single = segments.length === 1;
  const valid = (method === "GET" && (root || (single && (record || id === "options")))) ||
    (method === "POST" && root) ||
    (method === "PATCH" && record && (single || (segments.length === 2 && status === "status")));
  const headers = { "Cache-Control": "no-store" };
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !valid) {
    return NextResponse.json({ detail: "Ruta no disponible." }, { status: 404, headers });
  }
  const origin = request.headers.get("origin");
  if (method !== "GET" && !hasSameOrigin(request, origin)) {
    return NextResponse.json({ detail: "Origen de la solicitud no autorizado." }, { status: 403, headers });
  }
  if (method !== "GET" && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({ detail: "Se esperaba un cuerpo JSON." }, { status: 415, headers });
  }
  const path = `/users${root ? "" : "/" + segments.join("/")}${method === "GET" ? request.nextUrl.search : ""}`;
  try {
    const upstream = await requestBackend(path, method, request.cookies.get(WEB_SESSION_COOKIE)?.value,
      method === "GET" || !origin ? undefined : { origin, body: await request.text() });
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ detail: "El servicio de empleados no está disponible." }, { status: 503, headers });
  }
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
