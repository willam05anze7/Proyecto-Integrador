import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

const kinds = new Set([
  "dashboard", "financial", "revenue", "costs", "vehicle-profitability", "fleet", "reservations",
  "rentals", "customers", "receivables", "maintenance", "incidents", "cash-closings", "monthly-summary",
]);
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Context = { params: Promise<{ segments: string[] }> };

function allowed(segments: string[], method: string) {
  const [domain, item, action] = segments;
  if (domain === "reports") return method === "GET" && kinds.has(item) &&
    (segments.length === 2 || segments.length === 3 && action === "export");
  if (domain !== "notifications") return false;
  if (method === "GET") return segments.length === 1 ||
    segments.length === 2 && (item === "unread-count" || uuid.test(item));
  return method === "POST" && (segments.length === 2 && item === "read-all" ||
    segments.length === 3 && action === "read" && uuid.test(item));
}

async function forward(request: NextRequest, context: Context) {
  const { segments } = await context.params;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number) => NextResponse.json({ detail: { code: "solicitud_no_disponible" } }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" ||
      segments.some((item) => !item || /[^a-z0-9-]/.test(item)) || !allowed(segments, request.method)) return fail(404);
  const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
  if (!token) return fail(401);
  const origin = request.headers.get("origin");
  if (request.method === "POST" && !hasSameOrigin(request, origin)) return fail(403);
  try {
    const query = request.method === "GET" ? request.nextUrl.search : "";
    const upstream = await requestBackend(`/${segments.join("/")}${query}`, request.method, token,
      request.method === "POST" && origin ? { origin } : undefined);
    if (segments[2] === "export" && upstream.ok && upstream.headers.get("Content-Type") === "application/pdf") {
      return new NextResponse(upstream.body, { headers: {
        ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="autoruta-${segments[1]}.pdf"`,
      } });
    }
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return fail(503);
  }
}

export { forward as GET, forward as POST };
