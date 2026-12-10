import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { boundedBody, hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

type Context = { params: Promise<{ segments?: string[] }> };

async function forward(request: NextRequest, context: Context) {
  const { segments = [] } = await context.params;
  const method = request.method;
  const profile = segments.length === 1 && segments[0] === "me";
  const company = segments.length === 2 && /^[1-9][0-9]{0,9}$/.test(segments[0]) && segments[1] === "company";
  const license = segments.length === 2 && /^[1-9][0-9]{0,9}$/.test(segments[0]) && segments[1] === "license";
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number) => NextResponse.json({ detail: "Operación de clientes no disponible." }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" ||
      !(method === "GET" && (segments.length === 0 || profile) || method === "PATCH" && (profile || company || license))) return fail(404);
  const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
  if (!token) return fail(401);
  const origin = request.headers.get("origin");
  if (method === "PATCH" && !hasSameOrigin(request, origin)) return fail(403);
  if (method === "PATCH" && request.headers.get("content-type")?.split(";")[0] !== "application/json") return fail(415);
  try {
    const body = method === "PATCH" ? await boundedBody(request.body, 4096) : undefined;
    if (body === null) return fail(413);
    const query = method === "GET" && !profile ? request.nextUrl.search : "";
    const suffix = profile ? "/me" : company ? `/${segments[0]}/company` : license ? `/${segments[0]}/license` : "";
    const upstream = await requestBackend(`/customers${suffix}${query}`, method, token,
      method === "PATCH" && origin ? { origin, body, contentType: "application/json" } : undefined);
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch { return fail(503); }
}

export { forward as GET, forward as PATCH };
