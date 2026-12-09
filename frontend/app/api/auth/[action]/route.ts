import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestWebAuth } from "../../../../lib/web-auth-server";

type RouteContext = { params: Promise<{ action: string }> };

async function forward(request: NextRequest, { params }: RouteContext) {
  const { action } = await params;
  const options = { headers: { "Cache-Control": "no-store" } };
  const hasBody = action === "login" || action === "register" || action === "accept-invitation" ||
    action === "recover" || action === "reset-password";
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !(
    (request.method === "GET" && action === "me") ||
    (request.method === "POST" && (hasBody || action === "logout" || action === "activity"))
  )) {
    return NextResponse.json({ detail: "Ruta no disponible." }, { ...options, status: 404 });
  }

  const origin = request.headers.get("origin");
  if (request.method === "POST" && !hasSameOrigin(request, origin)) {
    return NextResponse.json({ detail: "Origen de la solicitud no autorizado." }, { ...options, status: 403 });
  }
  if (hasBody && request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return NextResponse.json({ detail: "Se esperaba un cuerpo JSON." }, { ...options, status: 415 });
  }

  try {
    const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
    const upstream = await requestWebAuth(
      action,
      hasBody ? undefined : token,
      origin && request.method === "POST"
        ? { origin, body: hasBody ? await request.text() : undefined }
        : undefined,
    );
    if (upstream.status === 204) return new NextResponse(null, { ...options, status: 204 });
    const response = NextResponse.json(await upstream.json(), { ...options, status: upstream.status });
    const sessionCookie = upstream.headers.get("set-cookie");
    if (upstream.ok && (action === "login" || action === "logout") && sessionCookie?.startsWith(`${WEB_SESSION_COOKIE}=`)) {
      response.headers.append("Set-Cookie", sessionCookie);
    }
    return response;
  } catch {
    return NextResponse.json({ detail: "El servicio de autenticación no está disponible." }, { ...options, status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
