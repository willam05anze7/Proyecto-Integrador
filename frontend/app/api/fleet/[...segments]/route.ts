import { NextResponse, type NextRequest } from "next/server";
import { WEB_SESSION_COOKIE } from "../../../../lib/web-auth";
import { hasSameOrigin, requestBackend } from "../../../../lib/web-auth-server";

const id = /^[1-9]\d{0,9}$/;
const plate = /^[A-Za-z0-9-]{1,20}$/;
type Context = { params: Promise<{ segments: string[] }> };

function allowed(parts: string[], method: string) {
  const [group, item, child, sub] = parts;
  const length = parts.length;
  if (group === "catalog") return method === "GET" && (
    (length === 2 && ["vehicles", "options"].includes(item)) ||
    (item === "vehicles" && ((length === 3 && id.test(child)) || (length === 4 && child === "by-plate" && plate.test(sub))))
  );
  if (!["vehicles", "models", "transfers"].includes(group)) return false;
  if (length === 1) return ["GET", "POST"].includes(method);
  if (group === "vehicles" && item === "id") return length === 4 && id.test(child) && sub === "image" && method === "POST";
  if (group === "vehicles" && item === "options") return length === 2 && method === "GET";
  if (!id.test(item)) return false;
  if (length === 2) return method === "GET" || (method === "PATCH" && group !== "transfers");
  if (group === "transfers") return length === 3 && child === "complete" && method === "POST";
  if (group !== "vehicles") return false;
  if (length === 3) {
    if (child === "history" || child === "expirations" || child === "surcharges") return method === "GET";
    if (child === "tracker") return ["GET", "PUT"].includes(method);
    return ["insurance", "accessories", "documents"].includes(child) && ["GET", "POST"].includes(method);
  }
  return length === 4 && id.test(sub) && (
    (child === "accessories" && ["PATCH", "DELETE"].includes(method)) || (child === "insurance" && method === "PATCH")
  );
}

async function forward(request: NextRequest, { params }: Context) {
  const { segments } = await params;
  const method = request.method;
  const headers = { "Cache-Control": "no-store" };
  const failure = (status: number, detail: string) => NextResponse.json({ detail }, { status, headers });
  if (process.env.NEXT_PUBLIC_USE_MOCKS !== "false" || !allowed(segments, method)) return failure(404, "Ruta no disponible.");
  const origin = request.headers.get("origin");
  const isImage = segments.at(-1) === "image";
  if (method !== "GET" && !hasSameOrigin(request, origin)) return failure(403, "Origen de la solicitud no autorizado.");
  const type = request.headers.get("content-type")?.split(";")[0];
  const optionalCompletion = segments.at(-1) === "complete";
  const hasBody = !["GET", "DELETE"].includes(method) && (!optionalCompletion || type === "application/json");
  if (hasBody && type !== (isImage ? "multipart/form-data" : "application/json")) return failure(415, "Formato de solicitud no admitido.");

  try {
    let body: string | Blob | undefined;
    if (isImage) {
      const limit = 5 * 1024 * 1024 + 16 * 1024;
      const reader = request.body?.getReader();
      if (!reader) return failure(422, "Selecciona una imagen.");
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          size += chunk.value.byteLength;
          if (size > limit) {
            await reader.cancel().catch(() => undefined);
            return failure(413, "La imagen no puede superar los 5 MiB.");
          }
          chunks.push(new Uint8Array(chunk.value));
        }
      } finally {
        reader.releaseLock();
      }
      body = new Blob(chunks);
    } else if (hasBody) body = await request.text();
    const query = method === "GET" ? request.nextUrl.search : "";
    const token = segments[0] === "catalog" ? undefined : request.cookies.get(WEB_SESSION_COOKIE)?.value;
    const upstream = await requestBackend(`/${segments.join("/")}${query}`, method, token,
      origin && method !== "GET" ? { origin, body, contentType: isImage ? request.headers.get("content-type") ?? undefined : undefined } : undefined);
    if (upstream.status === 204) return new NextResponse(null, { status: 204, headers });
    return NextResponse.json(await upstream.json(), { status: upstream.status, headers });
  } catch {
    return failure(503, "No se pudo confirmar la operación de flota.");
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
