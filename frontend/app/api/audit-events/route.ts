import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../lib/web-auth";
import { requestBackend } from "../../../lib/web-auth-server";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false") {
    return NextResponse.json({ detail: "Ruta no disponible." }, { status: 404, headers });
  }
  try {
    const path = `/audit-events${request.nextUrl.search}`;
    const upstream = await requestBackend(path, "GET", request.cookies.get(WEB_SESSION_COOKIE)?.value);
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return NextResponse.json({ detail: "No se pudo consultar la bitácora." }, { status: 503, headers });
  }
}
