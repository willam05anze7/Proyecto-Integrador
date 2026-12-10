import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { boundedBody, hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

const record = "[1-9][0-9]{0,9}";
const read = new RegExp(
  `^(?:reservations/${record}/(?:payments|finance-summary|guarantee(?:/(?:movements|disbursements))?)|payments/${record}/(?:receipt|refunds|refund-entitlement|disbursements)|rentals/${record}/settlement(?:-plan)?|invoices(?:/${record})?|receivables|cash-closings(?:/preview)?)$`,
);
const movement = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const write = new RegExp(
  `^(?:reservations/${record}/(?:payments(?:/${record}/accreditation)?|guarantee/(?:movements(?:/${movement}/accreditation)?|deductions|refunds))|payments/${record}/refunds|rentals/${record}/(?:internal-invoice|settlement(?:-plan/(?:charge-resolutions|approvals))?)|receivables/${movement}/payments|company-(?:credit|invoices)/${record}|invoices|cash-closings)$`,
);
type Context = { params: Promise<{ segments: string[] }> };

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const path = segments.join("/");
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, code: string) => NextResponse.json({ detail: { code } }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" ||
    segments.some((segment) => !segment || /[^a-z0-9-]/.test(segment)) ||
    !(method === "GET" && read.test(path) || method === "POST" && write.test(path))) {
    return fail(404, "ruta_financiera_no_disponible");
  }
  const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
  if (!token) return fail(401, "sesion_requerida");
  const origin = request.headers.get("origin");
  if (method === "POST" && !hasSameOrigin(request, origin)) return fail(403, "origen_no_autorizado");
  const contentType = request.headers.get("content-type")?.split(";")[0];
  if (method === "POST" && contentType !== "application/json") return fail(415, "formato_no_admitido");
  try {
    const bodyLimit = path.endsWith("/settlement") ? 1900 * 1024
      : (/\/(?:accreditation|refunds)$/.test(path) || path.startsWith("receivables/")) ? 176 * 1024 : 16 * 1024;
    const body = method === "POST" ? await boundedBody(request.body, bodyLimit) : undefined;
    if (body === null) return fail(413, "solicitud_demasiado_grande");
    const query = method === "GET" ? request.nextUrl.search : "";
    const result = await requestBackend(`/${path}${query}`, method, token,
      method === "POST" && origin ? { origin, body, contentType } : undefined);
    const data: unknown = await result.json();
    return NextResponse.json(data, { status: result.status, headers });
  } catch {
    return fail(503, "operacion_financiera_no_verificable");
  }
}

export { forward as GET, forward as POST };
