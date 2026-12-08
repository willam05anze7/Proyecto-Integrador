import { NextResponse, type NextRequest } from "next/server";
import { ROLE_COOKIE } from "./lib/constants";
import { accessLevel, identifyRole, isModule, roles, type Role } from "./lib/permissions";

const customerRoutes = ["/reservar", "/mis-reservas", "/mi-perfil"];

function matches(pathname: string, route: string) {
  return pathname === route || pathname.startsWith(`${route}/`);
}

/** Acepta la clave interna (`owner`) y el nombre del rol (`Administrador`). */
function readRole(value: string | undefined): Role | undefined {
  if (!value) return undefined;
  if (Object.hasOwn(roles, value)) return value as Role;
  return identifyRole(value);
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const isPanel = matches(pathname, "/panel");
  const isCustomerRoute = customerRoutes.some((route) => matches(pathname, route));
  if (!isPanel && !isCustomerRoute) return NextResponse.next();

  const role = readRole(request.cookies.get(ROLE_COOKIE)?.value);
  if (!role) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("redirect", pathname + search);
    return NextResponse.redirect(url);
  }

  if (isPanel) {
    if (role === "customer") return NextResponse.redirect(new URL("/catalogo", request.url));
    const segment = pathname.split("/")[2] ?? "";
    if (segment && (!isModule(segment) || accessLevel(role, segment) === "none")) {
      return NextResponse.redirect(new URL("/panel", request.url));
    }
    return NextResponse.next();
  }

  if (role !== "customer") return NextResponse.redirect(new URL("/panel", request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/panel/:path*", "/reservar", "/mis-reservas", "/mi-perfil"],
};
