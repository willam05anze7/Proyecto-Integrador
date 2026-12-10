import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { boundedBody, hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

const record = "[1-9][0-9]{0,9}";
const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const read = new RegExp(
  `^(?:workshop-parts|workshops(?:/${record})?|maintenances(?:/${record})?|incidents(?:/${record}(?:/(?:charges|evidence(?:/${uuid}/access)?))?)?|vehicles/${record}/(?:maintenances|fitness|incidents|oil-service)|rentals/${record}/incidents)$`,
);
const write = new RegExp(
  `^(?:workshop-parts(?:/${record}/use)?|workshops|maintenances(?:/${record}/(?:authorize-entry|start|complete|release))?|incidents(?:/fines|/${record}/(?:resolve|charges|charge-approval|evidence))?)$`,
);
const patch = new RegExp(`^(?:workshops|maintenances|incidents)/${record}$`);
type Context = { params: Promise<{ segments: string[] }> };

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const path = segments.join("/");
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, code: string) => NextResponse.json({ detail: { code } }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" ||
    segments.some((segment) => !segment || /[^a-z0-9-]/.test(segment)) ||
    !(method === "GET" && read.test(path) || method === "POST" && write.test(path) || method === "PATCH" && patch.test(path))) {
    return fail(404, "ruta_operativa_no_disponible");
  }
  const token = request.cookies.get(WEB_SESSION_COOKIE)?.value;
  if (!token) return fail(401, "sesion_requerida");
  const origin = request.headers.get("origin");
  if (method !== "GET" && !hasSameOrigin(request, origin)) return fail(403, "origen_no_autorizado");
  const upload = method === "POST" && segments[0] === "incidents" && segments[2] === "evidence";
  const contentType = request.headers.get("content-type") ?? "";
  if (method !== "GET" && contentType.split(";")[0] !== (upload ? "multipart/form-data" : "application/json")) {
    return fail(415, "formato_no_admitido");
  }
  try {
    const body = method !== "GET" ? await boundedBody(request.body, (upload ? 5 * 1024 * 1024 : 0) + 16 * 1024) : undefined;
    if (body === null) return fail(413, "solicitud_demasiado_grande");
    const query = method === "GET" ? request.nextUrl.search : "";
    const result = await requestBackend(`/${path}${query}`, method, token,
      method !== "GET" && origin ? { origin, body, contentType } : undefined);
    const data: unknown = await result.json();
    return NextResponse.json(data, { status: result.status, headers });
  } catch {
    return fail(503, "fuente_operativa_no_disponible");
  }
}

export { forward as GET, forward as POST, forward as PATCH };
