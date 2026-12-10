const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (testModule, filename) => {
  const source = readFileSync(filename, "utf8");
  const result = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  testModule._compile(result.outputText, filename);
};

const { identifyRole, canAccess, accessLevel, puedeGestionar, modules, permissions } = require("../lib/permissions.ts");
const { validateDates, isOfAge } = require("../lib/validations.ts");
const { quoteRental } = require("../lib/quotation.ts");
const { advanceExpiresAt, advanceIsExpired, calculateAdvance, demoBookingAdvance } = require("../lib/advance.ts");
const { safeRedirect } = require("../lib/navigation.ts");
const { filterCatalog, readSearch } = require("../lib/catalog-filters.ts");
const { isUserProfile, profileRole } = require("../lib/web-auth.ts");

test("the finance proxy accepts the original loopback origin when Next normalizes the URL", async (context) => {
  const { NextRequest } = require("next/server");
  const { hasSameOrigin } = require("../lib/web-auth-server.ts");
  const previous = process.env.NODE_ENV;
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
  });
  process.env.NODE_ENV = "development";
  const request = new NextRequest("http://localhost:3000/api/auth/register", {
    headers: { Host: "127.0.0.1:3000" },
  });
  assert.equal(hasSameOrigin(request, "http://127.0.0.1:3000"), true);
  assert.equal(hasSameOrigin(request, "http://localhost:3000"), false);
  assert.equal(hasSameOrigin(request, "http://127.0.0.1:3001"), false);
  assert.equal(hasSameOrigin(request, "https://external.example.test"), false);
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const { POST } = require("../app/api/finance/[...segments]/route.ts");
  const fetcher = context.mock.method(global, "fetch", async () => Response.json({ ok: true }));
  const submit = (origin) => POST(new NextRequest("http://localhost:3000/api/finance/cash-closings", {
    method: "POST", body: "{}", headers: { Host: "127.0.0.1:3000", Origin: origin,
      Cookie: `autoruta_session=s1_${"a".repeat(43)}`, "Content-Type": "application/json" },
  }), { params: Promise.resolve({ segments: ["cash-closings"] }) });
  assert.equal((await submit("http://127.0.0.1:3000")).status, 200);
  assert.equal((await submit("http://localhost:3000")).status, 403);
  assert.equal(fetcher.mock.callCount(), 1);
  process.env.NODE_ENV = "production";
  assert.equal(hasSameOrigin(request, "http://127.0.0.1:3000"), false);
});

test("remote operations read candidate and rental contracts and preserve backend outages", async (context) => {
  const { remoteOperations } = require("../app/services/remote-operations.service.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const candidate = {
    reservation_id: 9, vehicle_id: 7, revision: "r1", starts_at: "2026-12-08T12:00:00Z",
    ends_at: "2026-12-09T12:00:00Z",
    requirements: [
      { code: "licencia", status: "incumplido" },
      { code: "garantia", status: "no_verificable" },
    ],
  };
  const rental = {
    rental_id: 3, reservation_id: 9, vehicle_id: 7, revision: "r2",
    due_at: candidate.ends_at, state: "activo", contract: null, original_inspection: null,
  };
  const responses = new Map([
    ["/api/operations/deliveries/candidates", [candidate]],
    ["/api/operations/rentals?active=true", [rental]],
    ["/api/operations/rentals/3", rental],
  ]);
  global.fetch = async (path, options) => {
    assert.equal(options.cache, "no-store");
    assert.ok(responses.has(path), `Unexpected operation URL ${path}`);
    return Response.json(responses.get(path));
  };
  assert.deepEqual(await remoteOperations.candidates(), [candidate]);
  assert.deepEqual(await remoteOperations.rentals(), [rental]);
  assert.deepEqual(await remoteOperations.rental(3), rental);

  global.fetch = async () => Response.json({ detail: "Dependencia pendiente" }, { status: 503 });
  await assert.rejects(remoteOperations.candidates(), { status: 503 });
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  global.fetch = () => assert.fail("The remote service must stay isolated in demo mode");
  await assert.rejects(remoteOperations.rentals(), { status: 404 });
});

test("remote operations reject incomplete receipts and preserve pending amounts", async (context) => {
  const { remoteOperations } = require("../app/services/remote-operations.service.ts");
  context.mock.method(global, "fetch", async () => Response.json(response));
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const pending = { concept: "danos", status: "pendiente", amount: null, currency: "BOB",
    quantity: "1", unit: "observacion", rate: null, reason: "requiere_determinacion_autorizada" };
  const receipt = { return_id: 7, rental_id: 3, received_at: "2026-12-08T12:00:00Z",
    financial_status: "no_liquidado", vehicle_status: "en taller", charges: [pending] };
  let response = receipt;
  assert.deepEqual((await remoteOperations.confirmReturn(3, {})).charges, [pending]);
  response = { ...receipt, charges: [{ ...pending, amount: "0" }] };
  await assert.rejects(remoteOperations.confirmReturn(3, {}), { status: 502 });
  response = { ...receipt, financial_status: "liquidado" };
  await assert.rejects(remoteOperations.confirmReturn(3, {}), { status: 502 });
  response = { ...receipt, rental_id: 4 };
  await assert.rejects(remoteOperations.confirmReturn(3, {}), { status: 502 });
  response = { released: false, vehicle_status: "en taller", task: { id: "id", vehicle_id: 5,
    state: "pendiente", next_pickup_at: null } };
  await assert.rejects(remoteOperations.completeCleaning("id", "key"), { status: 502 });
});

test("the operations proxy keeps session, origins, multipart limits and 503 responses", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, POST } = require("../app/api/operations/[...segments]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const site = "https://web.example.test";
  const session = `autoruta_session=s1_${"a".repeat(43)}`;
  const cookie = `${session}; auto-card.role=owner`;
  const contentType = "multipart/form-data; boundary=EvidenceBoundary";
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const fetcher = context.mock.method(global, "fetch", async (url, init) => {
    assert.equal(init.headers.get("Cookie"), session);
    const route = new URL(url);
    if (init.method === "GET") {
      assert.equal(route.pathname + route.search, "/api/v1/rentals?active=true&limit=26");
    } else {
      assert.equal(route.pathname, "/api/v1/operation-evidence");
      assert.equal(init.headers.get("Content-Type"), contentType);
      assert.equal(await init.body.text(), "--EvidenceBoundary--");
    }
    return Response.json({ detail: "Autoridad no disponible" }, { status: 503 });
  });
  const rentalUrl = site + "/api/operations/rentals?active=true&limit=26";
  assert.equal((await GET(new NextRequest(rentalUrl), params("rentals"))).status, 401);
  assert.equal((await GET(new NextRequest(rentalUrl, { headers: { Cookie: cookie } }), params("rentals", "unknown"))).status, 404);
  const upstream = await GET(new NextRequest(rentalUrl, { headers: { Cookie: cookie } }), params("rentals"));
  assert.equal(upstream.status, 503);
  assert.equal(upstream.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await upstream.json(), { detail: "Autoridad no disponible" });
  const evidence = (body, origin = site) => new NextRequest(site + "/api/operations/operation-evidence", {
    method: "POST", body, headers: { Cookie: cookie, Origin: origin, "Content-Type": contentType },
  });
  assert.equal((await POST(evidence("--EvidenceBoundary--", "https://other.test"), params("operation-evidence"))).status, 403);
  assert.equal((await POST(evidence(new Uint8Array(5 * 1024 * 1024 + 16385)), params("operation-evidence"))).status, 413);
  assert.equal((await POST(evidence("--EvidenceBoundary--"), params("operation-evidence"))).status, 503);
  assert.equal(fetcher.mock.callCount(), 2);
});

test("real operation presentation grants consultation and writes to the corresponding roles", (context) => {
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  assert.equal(accessLevel("owner", "handover"), "consulta");
  assert.equal(accessLevel("owner", "cleaning"), "consulta");
  assert.equal(canAccess("handover", "handover", "payment"), false);
  assert.equal(puedeGestionar("handover", "returns"), true);
  assert.equal(accessLevel("handover", "cleaning"), "none");
  assert.equal(puedeGestionar("maintenance", "cleaning"), true);
  assert.equal(accessLevel("billing", "handover"), "none");
});

test("real profiles use the API contract and separate employee and customer roles", () => {
  const profile = { id_perfil: 7, nombre: "Ana", email: "ana@example.test", estado: "activo" };
  const employee = { ...profile, tipo_perfil: "empleado", rol: "Dueño", sucursal: "Sucre" };
  const customer = { ...profile, tipo_perfil: "cliente", rol: null, sucursal: null };

  assert.equal(isUserProfile(employee), true);
  assert.equal(profileRole(employee), "owner");
  assert.equal(isUserProfile(customer), true);
  assert.equal(profileRole(customer), "customer");
  assert.equal(isUserProfile({ ...customer, rol: "Administrador" }), false);
  assert.equal(profileRole({ ...employee, rol: "Cliente" }), undefined);
  assert.equal(isUserProfile({ id_usuario: 7, usuario: "ana", rol: "Administrador" }), false);
});

test("real middleware ignores the demo role and uses the verified backend profile", async (context) => {
  const { NextRequest } = require("next/server");
  const { middleware } = require("../middleware.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  const request = (cookie) => new NextRequest("https://web.example.test/panel", { headers: { Cookie: cookie } });
  global.fetch = () => { throw new Error("No backend request expected for the demo cookie"); };
  const demo = await middleware(request("auto-card.role=owner"));
  assert.equal(new URL(demo.headers.get("location")).pathname, "/login");

  global.fetch = async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/v1/auth/me");
    assert.equal(init.headers.get("Cookie"), "autoruta_session=test.access.token");
    return Response.json({
      id_perfil: 2, nombre: "Cliente", email: "client@example.test",
      tipo_perfil: "cliente", estado: "activo", rol: null, sucursal: null,
    });
  };
  const customer = await middleware(request("auto-card.role=owner; autoruta_session=test.access.token"));
  assert.equal(new URL(customer.headers.get("location")).pathname, "/catalogo");
});

test("the Next auth route forwards only same-origin login and preserves the HttpOnly cookie", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/auth/[action]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  const origin = "https://web.example.test";
  const body = JSON.stringify({ email: "ana@example.test", password: "example-password" });
  const request = (requestOrigin) => new NextRequest(origin + "/api/auth/login", {
    method: "POST", body, headers: { Origin: requestOrigin, "Content-Type": "application/json" },
  });
  const params = { params: Promise.resolve({ action: "login" }) };
  global.fetch = () => { throw new Error("Cross-origin requests must not reach FastAPI"); };
  assert.equal((await POST(request("https://other.example.test"), params)).status, 403);

  const cookie = "autoruta_session=test.access.token; Path=/; HttpOnly; Secure; SameSite=lax";
  global.fetch = async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/v1/auth/login");
    assert.equal(init.headers.get("Origin"), origin);
    assert.equal(init.body, body);
    return Response.json({ user: { id_perfil: 1 } }, { headers: { "Set-Cookie": cookie } });
  };
  const result = await POST(request(origin), params);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("set-cookie"), cookie);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(await result.json(), { user: { id_perfil: 1 } });
});

test("catalog combines fuel, daily price and branch with inclusive limits", () => {
  const fleet = [
    { placa: "A", model: { marca: "Nissan", nombre_modelo: "Leaf" }, tipo_combustible: "electrico", id_sucursal: 1, tarifa_dia: 440 },
    { placa: "B", model: { marca: "Suzuki", nombre_modelo: "Swift" }, tipo_combustible: "gasolina", id_sucursal: 1, tarifa_dia: 240 },
    { placa: "C", model: { marca: "Nissan", nombre_modelo: "Leaf" }, tipo_combustible: "electrico", id_sucursal: 1 },
    { placa: "D", model: { marca: "Nissan", nombre_modelo: "Leaf" }, tipo_combustible: "electrico", id_sucursal: 2, tarifa_dia: 440 },
  ];
  const matches = (query) => filterCatalog(fleet, readSearch(new URLSearchParams(query))).map(({ placa }) => placa);
  assert.deepEqual(matches("fuel=electrico&branch=1&minPrice=440&maxPrice=440"), ["A"]);
  assert.deepEqual(matches("maxPrice=300"), ["B"]);
  assert.deepEqual(matches("minPrice=450"), []);
  assert.deepEqual(matches("minPrice=500&maxPrice=300"), []);
  assert.deepEqual(matches("fuel=electrico&branch=1"), ["A", "C"]);
});

test("every module belongs to exactly one group of the matrix", () => {
  const { groups } = require("../lib/permissions.ts");
  const assigned = Object.values(groups).flat();
  assert.deepEqual([...assigned].sort(), Object.keys(modules).sort());
});

test("Dueño and Administrador manage admin modules and only consult operations", () => {
  assert.equal(identifyRole(" Dueño "), identifyRole("Administrador"));
  for (const moduleName of Object.keys(modules)) assert.equal(accessLevel("owner", moduleName) !== "none", true);
  for (const moduleName of ["reservations", "clients", "fleet", "pricing", "incidents", "reports", "employees"]) {
    assert.equal(puedeGestionar("owner", moduleName), true, moduleName);
  }
  for (const moduleName of ["handover", "returns", "late", "cleaning", "billing", "invoices", "receivables", "register", "workshop", "parts"]) {
    assert.equal(accessLevel("owner", moduleName), "consulta", moduleName);
    assert.equal(canAccess("owner", moduleName, "read"), true, moduleName);
    assert.equal(canAccess("owner", moduleName, "payment"), false, moduleName);
  }
  assert.equal(canAccess("owner", "audit", "edit"), false);
});

test("Mostrador manages reservations, clients and payments, and consults fleet and pricing", () => {
  assert.equal(identifyRole("Vendedor"), "counter");
  for (const moduleName of ["reservations", "availability", "clients", "billing", "invoices"]) {
    assert.equal(puedeGestionar("counter", moduleName), true, moduleName);
  }
  for (const moduleName of ["fleet", "pricing"]) assert.equal(accessLevel("counter", moduleName), "consulta", moduleName);
  for (const moduleName of ["employees", "reports", "decisions", "incidents", "cleaning", "workshop"]) {
    assert.equal(accessLevel("counter", moduleName), "none", moduleName);
  }
  assert.equal(canAccess("counter", "reservations", "replace"), true);
  assert.equal(canAccess("counter", "fleet", "edit"), false);
});

test("Entrega y recepción manages delivery and cleaning and consults three modules", () => {
  for (const moduleName of ["handover", "returns", "cleaning"]) assert.equal(puedeGestionar("handover", moduleName), true, moduleName);
  assert.equal(canAccess("handover", "handover", "payment"), true);
  for (const moduleName of ["reservations", "clients", "fleet"]) assert.equal(accessLevel("handover", moduleName), "consulta", moduleName);
  assert.equal(accessLevel("handover", "billing"), "none");
});

test("Mantenimiento manages workshop and incidents and only consults fleet", () => {
  for (const moduleName of ["workshop", "parts", "incidents"]) assert.equal(puedeGestionar("maintenance", moduleName), true, moduleName);
  assert.equal(accessLevel("maintenance", "fleet"), "consulta");
  assert.equal(accessLevel("maintenance", "cleaning"), "none");
  assert.equal(canAccess("maintenance", "incidents", "report"), true);
});

test("Cajero manages payments and cash and consults five modules", () => {
  for (const moduleId of ["billing", "invoices", "receivables", "register"]) {
    assert.equal(puedeGestionar("billing", moduleId), true, moduleId);
  }
  for (const moduleId of ["reservations", "handover", "clients", "incidents", "pricing"]) {
    assert.equal(accessLevel("billing", moduleId), "consulta", moduleId);
  }
  assert.equal(canAccess("billing", "billing", "discount"), true);
  assert.equal(canAccess("billing", "billing", "fine"), true);
  assert.equal(canAccess("billing", "pricing", "discount"), true);
  assert.equal(canAccess("billing", "pricing", "edit"), false);
  assert.equal(accessLevel("billing", "fleet"), "none");
  assert.deepEqual(Object.keys(permissions.customer), []);
  assert.equal(identifyRole("unknown"), undefined);
});

test("consulta only allows read and gestiona enables every module action", () => {
  assert.equal(canAccess("counter", "pricing", "read"), true);
  assert.equal(canAccess("counter", "pricing", "edit"), false);
  assert.equal(canAccess("counter", "clients", "create"), true);
  assert.equal(canAccess("handover", "fleet", "read"), true);
  assert.equal(canAccess("handover", "fleet", "create"), false);
});

test("date validation applies La Paz time and rejects past or reversed dates", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  assert.equal(validateDates("2026-12-01T07:59", "2026-12-01T10:00", now), "pastDates");
  assert.equal(validateDates("2026-12-01T08:00", "2026-12-01T08:00", now), "dateOrder");
  assert.equal(validateDates("", "", now), "missingDates");
  assert.equal(validateDates("2026-12-01T08:00", "2026-12-01T08:01", now), undefined);
});

test("minimum age uses the local birthday", () => {
  const now = new Date("2026-12-02T01:00:00Z");
  assert.equal(isOfAge("2005-12-01", now), true);
  assert.equal(isOfAge("2005-12-02", now), false);
});

test("quotation itemizes the lower weekly rate and excludes the guarantee", () => {
  const quote = quoteRental({ pickup: "2026-12-01T08:00", dropoff: "2026-12-08T08:00",
    day: 100, week: 500, extras: 40, guarantee: 900, season: 50, charges: 20, discount: 10 });
  assert.deepEqual(quote, { days: 7, base: 500, extras: 40, guarantee: 900, season: 50, charges: 20, discount: 10, total: 600, advance: 180 });
});

test("only allowed local redirects preserve booking selection", () => {
  assert.equal(safeRedirect("/reservar?placa=4821ABC"), "/reservar?placa=4821ABC");
  assert.equal(safeRedirect("//example.com"), undefined);
  assert.equal(safeRedirect("/\\example.com"), undefined);
});

test("advance rounds up only fractional cents and preserves booked amounts", () => {
  for (const [total, required] of [[100, 30], [100.01, 30.01], [857.25, 257.18], [1500, 450]]) {
    assert.equal(calculateAdvance(total), required);
  }
  assert.equal(demoBookingAdvance({ costo_total: 100.01, anticipo_requerido: 30 }), 30);
  assert.equal(demoBookingAdvance({ costo_total: 400 }), 100);
});

test("advance expires at the demo deadline", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const deadline = advanceExpiresAt(now);
  assert.equal(advanceIsExpired(deadline, deadline - 1), false);
  assert.equal(advanceIsExpired(deadline, deadline), true);
});

test("customer and staff area permissions remain independent of the catalog", () => {
  const { canEnterArea } = require("../lib/permissions.ts");
  assert.equal(canEnterArea("customer", "staff"), false);
  assert.equal(canEnterArea("customer", "customer"), true);
  assert.equal(canEnterArea("billing", "customer"), false);
  assert.equal(canEnterArea("billing", "staff"), true);
});

test("advance confirms once and prevents a second overlapping confirmation", async (context) => {
  const { createReservation, getReservations, isVehicleAvailable, recordPayment } = require("../app/services/rental.service.ts");
  const values = new Map();
  const previousWindow = global.window;
  global.window = { localStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } };
  context.after(() => { global.window = previousWindow; });
  const dates = { pickup: "2099-02-01T08:00", dropoff: "2099-02-03T08:00" };
  const booking = { canal: "web", estado: "pendiente de adelanto", id_temporada: null, descuento: 0,
    costo_total: 400, precio_aplicado: 400, id_cliente: 1, id_vehiculo: 1 };
  const first = await createReservation(booking, dates, []);
  const second = await createReservation(booking, dates, []);
  const payment = { metodo_pago: "QR", tipo_pago: "adelanto", concepto: "Adelanto" };
  await assert.rejects(recordPayment({ ...payment, id_reserva: first, monto: 30 }), /advanceTooLow/);
  await recordPayment({ ...payment, id_reserva: first, monto: 120 });
  assert.equal(await isVehicleAvailable(booking.id_vehiculo, dates), false);
  await assert.rejects(recordPayment({ ...payment, id_reserva: second, monto: 120 }), /unavailable/);
  const remaining = await getReservations();
  assert.equal(remaining.find(({ id_reserva }) => id_reserva === first).estado, "confirmada");
  assert.equal(remaining.find(({ id_reserva }) => id_reserva === second).estado, "pendiente de adelanto");
});

test("return charges apply grace period, included distance and recorded vehicle condition", () => {
  const { calculateReturnCharges, demoChargeRates } = require("../lib/return-charges.ts");
  const deliveryTime = Date.parse("2026-12-01T12:00:00Z");
  const scheduledReturn = Date.parse("2026-12-02T12:00:00Z");
  const actualReturn = Date.parse("2026-12-02T13:30:00Z");
  assert.deepEqual(calculateReturnCharges({ deliveryTime, scheduledReturn, actualReturn, deliveryMileage: 500,
    returnMileage: 750, deliveryFuel: 100, returnFuel: 98, cleanliness: "needsCleaning", damage: 0 }, demoChargeRates),
  { cargo_retraso: 35, cargo_km_extra: 75, cargo_combustible: 10, cargo_limpieza: 80, cargo_danos: 0 });
});

test("Excel download contains a valid ZIP structure and treats text as text", async () => {
  const { buildReportFile } = require("../app/services/export.service.ts");
  const file = buildReportFile([{ name: "Reportes", rows: [{ label: "=4<5", value: 12 }] }], (name) => name);
  const buffer = Buffer.from(await file.arrayBuffer());
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054b50);
  assert.equal(buffer.readUInt16LE(buffer.length - 12), 5);
  assert.match(buffer.toString(), /t="inlineStr".*=4&lt;5/);
  assert.match(buffer.toString(), /<v>12<\/v>/);
});

function mockLocalStorage(context) {
  const values = new Map();
  const previousWindow = global.window;
  global.window = { localStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
  context.after(() => { global.window = previousWindow; });
  return values;
}

test("season percentage is applied over the base rate", () => {
  const quote = quoteRental({ pickup: "2026-12-01T08:00", dropoff: "2026-12-08T08:00",
    day: 100, week: 500, extras: 0, guarantee: 0, seasonPercent: 20 });
  assert.equal(quote.base, 500);
  assert.equal(quote.season, 100);
  assert.equal(quote.total, 600);
});

test("seasons cover the pickup date and configuration rejects invalid rows", (context) => {
  mockLocalStorage(context);
  const { findSeasonForDate, createConfiguration } = require("../app/services/configuration.service.ts");
  assert.equal(findSeasonForDate("2027-01-01T09:00")?.id_temporada, 1);
  assert.equal(findSeasonForDate("2027-04-10")?.id_temporada, 2);
  assert.equal(findSeasonForDate("2027-06-01"), undefined);
  assert.equal(findSeasonForDate("01/06/2027"), undefined);
  assert.throws(() => createConfiguration("seasons", {
    nombre: "Inválida", fecha_inicio: "2027-05-10", fecha_fin: "2027-05-01", porcentaje_incremento: 10,
  }), /invalidSeason/);
  assert.throws(() => createConfiguration("seasons", {
    nombre: "Negativa", fecha_inicio: "2027-05-01", fecha_fin: "2027-05-10", porcentaje_incremento: -5,
  }), /invalidSeason/);
  assert.throws(() => createConfiguration("phones", { id_sucursal: 1, telefono: "  " }), /invalidConfiguration/);
});

test("vehicle extras persist insurance and accessories per vehicle", (context) => {
  mockLocalStorage(context);
  const { getVehicleExtras, addInsurance, removeInsurance, addAccessory, removeAccessory } = require("../app/services/vehicle-extras.service.ts");
  assert.equal(getVehicleExtras(1).insurance.length, 1);
  assert.throws(() => addInsurance({ id_vehiculo: 1, tipo_seguro: " ", aseguradora: "Demo", deducible: null, fecha_vencimiento: "2027-01-01" }), /invalidInsurance/);
  assert.throws(() => addInsurance({ id_vehiculo: 1, tipo_seguro: "Todo riesgo", aseguradora: "Demo", deducible: null, fecha_vencimiento: "" }), /invalidInsurance/);
  addInsurance({ id_vehiculo: 1, tipo_seguro: "Terceros", aseguradora: "Nueva", deducible: 150, fecha_vencimiento: "2027-08-31" });
  const added = getVehicleExtras(1).insurance.find(({ aseguradora }) => aseguradora === "Nueva");
  assert.ok(added);
  assert.equal(getVehicleExtras(2).insurance.some(({ aseguradora }) => aseguradora === "Nueva"), false);
  removeInsurance(added.id_seguro);
  assert.equal(getVehicleExtras(1).insurance.some(({ aseguradora }) => aseguradora === "Nueva"), false);
  assert.throws(() => addAccessory({ id_vehiculo: 1, nombre_accesorio: " " }), /invalidAccessory/);
  addAccessory({ id_vehiculo: 1, nombre_accesorio: "Portaequipaje" });
  const accessory = getVehicleExtras(1).accessories.find(({ nombre_accesorio }) => nombre_accesorio === "Portaequipaje");
  assert.ok(accessory);
  removeAccessory(accessory.id_accesorio);
  assert.equal(getVehicleExtras(1).accessories.some(({ nombre_accesorio }) => nombre_accesorio === "Portaequipaje"), false);
});

test("transfers require different branches and move the vehicle on arrival", (context) => {
  mockLocalStorage(context);
  const { createTransfer, completeTransfer, getTransfers } = require("../app/services/transfer.service.ts");
  const { getDemoFleet } = require("../app/services/catalog.service.ts");
  const base = { id_vehiculo: 3, id_usuario: 4, fecha_salida: "2027-02-01T08:00" };
  assert.throws(() => createTransfer({ ...base, id_sucursal_origen: 2, id_sucursal_destino: 2 }), /invalidTransfer/);
  assert.throws(() => createTransfer({ ...base, id_vehiculo: 99, id_sucursal_origen: 2, id_sucursal_destino: 1 }), /invalidTransfer/);
  assert.throws(() => createTransfer({ ...base, fecha_salida: "", id_sucursal_origen: 2, id_sucursal_destino: 1 }), /invalidTransfer/);
  const id = createTransfer({ ...base, id_sucursal_origen: 2, id_sucursal_destino: 1 });
  assert.equal(getTransfers().find(({ id_traslado }) => id_traslado === id).estado, "en_traslado");
  assert.equal(getDemoFleet().find(({ id_vehiculo }) => id_vehiculo === 3).estado, "en traslado");
  assert.throws(() => createTransfer({ ...base, id_sucursal_origen: 2, id_sucursal_destino: 1 }), /invalidTransfer/);
  completeTransfer(id, "2027-02-01T12:00:00");
  const transfer = getTransfers().find(({ id_traslado }) => id_traslado === id);
  assert.equal(transfer.estado, "completado");
  assert.equal(transfer.fecha_llegada, "2027-02-01T12:00:00");
  const vehicle = getDemoFleet().find(({ id_vehiculo }) => id_vehiculo === 3);
  assert.equal(vehicle.id_sucursal, 1);
  assert.equal(vehicle.estado, "disponible");
  assert.throws(() => completeTransfer(id), /invalidTransfer/);
});

test("real employee proxy preserves the session, rejects foreign changes and keeps demo local", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, PATCH } = require("../app/api/users/[[...segments]]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  const origin = "https://web.example.test";
  const request = new NextRequest(origin + "/api/users?q=Ana", {
    headers: { Cookie: "autoruta_session=test.access.token; auto-card.role=owner", "X-Role": "owner" },
  });
  let calls = 0;
  global.fetch = async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname + new URL(url).search, "/api/v1/users?q=Ana");
    assert.equal(init.headers.get("Cookie"), "autoruta_session=test.access.token");
    assert.equal(init.headers.get("X-Role"), null);
    return Response.json([{ id_usuario: 9 }]);
  };

  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  assert.equal((await GET(request, { params: Promise.resolve({}) })).status, 404);
  assert.equal(calls, 0);
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  assert.equal((await GET(request, { params: Promise.resolve({}) })).status, 200);
  const foreign = new NextRequest(origin + "/api/users/9/status", {
    method: "PATCH", body: JSON.stringify({ estado: "inactivo" }),
    headers: { Origin: "https://foreign.example.test", "Content-Type": "application/json" },
  });
  assert.equal((await PATCH(foreign, { params: Promise.resolve({ segments: ["9", "status"] }) })).status, 403);
  assert.equal(calls, 1);
});

test("registration forwards the form without creating a session and preserves conflicts", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/auth/[action]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const body = JSON.stringify({ nombre: "Cliente", email: "client@example.test", tipo_cliente: "local" });
  const submit = () => POST(new NextRequest(origin + "/api/auth/register", {
    method: "POST", body,
    headers: { Origin: origin, "Content-Type": "application/json", Cookie: "autoruta_session=test.access.token" },
  }), { params: Promise.resolve({ action: "register" }) });
  global.fetch = async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/v1/auth/register");
    assert.equal(init.body, body);
    assert.equal(init.headers.get("Cookie"), null);
    return Response.json({ message: "Revisa tu correo." }, {
      status: 201, headers: { "Set-Cookie": "autoruta_session=unexpected" },
    });
  };
  const response = await submit();
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Set-Cookie"), null);
  global.fetch = async () => Response.json({ detail: "La cuenta ya está registrada." }, { status: 409 });
  const conflict = await submit();
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), { detail: "La cuenta ya está registrada." });
});

test("employee services validate real response and surface authorization errors", async (context) => {
  const { createManagedUser, listManagedUsers, updateEmployeeStatus } = require("../app/services/auth.service.ts");
  const previousFetch = global.fetch;
  context.after(() => { global.fetch = previousFetch; });
  const employee = {
    id_usuario: 8, usuario: "ana", nombre: "Ana", email: "ana@example.test",
    rol: "Vendedor", sucursal: "Centro", id_rol: 3, id_sucursal: 5, estado: "activo",
  };
  global.fetch = async (url, init) => {
    assert.equal(init.credentials, "include");
    if (url.startsWith("/api/users?")) {
      assert.equal(new URL(url, "https://web.example.test").searchParams.get("q"), "Ana");
      return Response.json([employee]);
    }
    if (init.method === "POST") {
      assert.deepEqual(JSON.parse(init.body), {
        usuario: "ana", nombre: "Ana", email: "ana@example.test", id_rol: 3, id_sucursal: 5,
      });
      return Response.json(employee, { status: 201 });
    }
    assert.equal(url, "/api/users/8/status");
    assert.deepEqual(JSON.parse(init.body), { estado: "inactivo" });
    return Response.json({ detail: "No tienes permiso para esta operación." }, { status: 403 });
  };
  assert.deepEqual(await listManagedUsers("Ana"), [employee]);
  assert.deepEqual(await createManagedUser({
    usuario: "ana", nombre: "Ana", email: "ana@example.test", id_rol: 3, id_sucursal: 5,
  }), employee);
  await assert.rejects(updateEmployeeStatus(8, "inactivo"), {
    name: "AuthApiError", message: "No tienes permiso para esta operación.", status: 403,
  });
  global.fetch = async () => Response.json([{ id_usuario: 8 }]);
  await assert.rejects(listManagedUsers(), { name: "AuthApiError", status: 502 });
});

test("only administrators see employee operation permissions", () => {
  for (const action of ["read", "create", "edit", "assign", "status"]) {
    assert.equal(canAccess("owner", "employees", action), true);
    for (const role of ["billing", "counter", "handover", "maintenance", "customer"]) {
      assert.equal(canAccess(role, "employees", action), false);
    }
  }
  assert.equal(canAccess("owner", "employees", "delete"), false);
});

test("recovery proxies proof without forwarding a session or accepting a foreign origin", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/auth/[action]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const action = "reset-password";
  const params = { params: Promise.resolve({ action }) };
  const body = JSON.stringify({ token_hash: "test-recovery-proof", password: "example-new-password" });
  const request = (requestOrigin) => new NextRequest(origin + "/api/auth/" + action, {
    method: "POST", body, headers: {
      Origin: requestOrigin, "Content-Type": "application/json", Cookie: "autoruta_session=test.access.token",
    },
  });
  let calls = 0;
  global.fetch = async (url, init) => {
    calls += 1;
    assert.equal(new URL(url).pathname, "/api/v1/auth/reset-password");
    assert.equal(init.headers.get("Cookie"), null);
    assert.equal(init.body, body);
    return Response.json({ detail: "El enlace venció." }, { status: 401 });
  };
  assert.equal((await POST(request("https://foreign.test"), params)).status, 403);
  const response = await POST(request(origin), params);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Set-Cookie"), null);
  assert.equal(calls, 1);
});

test("activity forwards an opaque session handle and preserves the empty response", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/auth/[action]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const cookie = "autoruta_session=s1_" + "a".repeat(43);
  global.fetch = async (url, init) => {
    assert.equal(new URL(url).pathname, "/api/v1/auth/activity");
    assert.equal(init.headers.get("Cookie"), cookie);
    return new Response(null, { status: 204 });
  };
  const response = await POST(new NextRequest(origin + "/api/auth/activity", {
    method: "POST", headers: { Origin: origin, Cookie: cookie },
  }), { params: Promise.resolve({ action: "activity" }) });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
});

test("audit is demo-isolated and forwards server-side query filters in real mode", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET } = require("../app/api/audit-events/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  const path = "/audit-events?module=employees&result=success";
  const request = new NextRequest("https://web.example.test/api" + path);
  let calls = 0;
  global.fetch = async (url) => {
    calls += 1;
    const target = new URL(url);
    assert.equal(target.pathname + target.search, "/api/v1" + path);
    return Response.json({ detail: "No tienes permiso." }, { status: 403 });
  };
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  assert.equal((await GET(request)).status, 404);
  assert.equal(calls, 0);
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  assert.equal((await GET(request)).status, 403);
  assert.equal(calls, 1);
});

test("configuration proxy keeps demo isolated and only forwards supported same-origin changes", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, PUT, DELETE } = require("../app/api/configuration/[...segments]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  const origin = "https://web.example.test";
  const token = "s1_" + "a".repeat(43);
  const route = (segments) => ({ params: Promise.resolve({ segments }) });
  const header = { Cookie: "autoruta_session=" + token + "; auto-card.role=owner", "X-Role": "owner" };
  const payload = { revision: [9], horarios: [{ dia_semana: 2, cerrado: true }] };
  const put = (requestOrigin) => new NextRequest(origin + "/api/configuration/branches/2/schedules", {
    method: "PUT", body: JSON.stringify(payload),
    headers: { ...header, Origin: requestOrigin, "Content-Type": "application/json" },
  });

  const calls = [];
  global.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push([path, init.method]);
    assert.equal(init.headers.get("Cookie"), "autoruta_session=" + token);
    assert.equal(init.headers.get("X-Role"), null);
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    assert.deepEqual(JSON.parse(init.body), payload);
    return Response.json({ revision: [11], horarios: [] });
  };
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  assert.equal((await GET(new NextRequest(origin + "/api/configuration/branches"), route(["branches"]))).status, 404);
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const target = route(["branches", "2", "schedules"]);
  assert.equal((await PUT(put("https://foreign.test"), target)).status, 403);
  assert.equal((await PUT(put(origin), target)).status, 200);
  const del = (path) => new NextRequest(origin + "/api/configuration/" + path, {
    method: "DELETE", headers: { ...header, Origin: origin },
  });
  assert.equal((await DELETE(del("categories/5"), route(["categories", "5"]))).status, 404);
  assert.equal((await DELETE(del("branches/2/phones/7"), route(["branches", "2", "phones", "7"]))).status, 204);
  assert.deepEqual(calls, [
    ["/api/v1/branches/2/schedules", "PUT"], ["/api/v1/branches/2/phones/7", "DELETE"],
  ]);
});

test("real schedules submit the full visible set and keep other intervals on update", async (context) => {
  const { loadConfiguration, saveRemoteConfiguration } = require("../app/services/remote-configuration.service.ts");
  const previousFetch = global.fetch;
  context.after(() => { global.fetch = previousFetch; });
  const branch = { id_sucursal: 2, nombre: "Centro", direccion: "Prueba", horario_atencion: null, telefonos: [], horarios: [
    { id_horario: 7, id_sucursal: 2, dia_semana: 1, hora_apertura: "08:00", hora_cierre: "12:00", cerrado: false },
    { id_horario: 9, id_sucursal: 2, dia_semana: 2, hora_apertura: "08:00", hora_cierre: "18:00", cerrado: false },
  ] };
  global.fetch = async (url) => {
    assert.match(url, /^\/api\/configuration\/branches\?/);
    return Response.json([branch]);
  };
  const source = await loadConfiguration("hours");
  await assert.rejects(saveRemoteConfiguration("hours", source, {
    id_sucursal: 2, dia_semana: 1, hora_apertura: "14:00", hora_cierre: "18:00",
  }), { message: "Solo se admite un horario por día." });
  global.fetch = async (url, init) => {
    assert.equal(url, "/api/configuration/branches/2/schedules");
    assert.equal(init.method, "PUT");
    assert.deepEqual(JSON.parse(init.body), {
      revision: [7, 9], horarios: [
        { dia_semana: 1, hora_apertura: "08:00", hora_cierre: "12:00", cerrado: false },
        { dia_semana: 2, hora_apertura: null, hora_cierre: null, cerrado: true },
      ],
    });
    return Response.json({ detail: "Los horarios cambiaron." }, { status: 409 });
  };
  await assert.rejects(saveRemoteConfiguration("hours", source, { id_sucursal: 2, dia_semana: 2, cerrado: true }, 9), { status: 409 });
});

test("configuration errors never fall back to the demo or confirm writes", async (context) => {
  const { loadConfiguration, saveRemoteConfiguration } = require("../app/services/remote-configuration.service.ts");
  const previousFetch = global.fetch;
  context.after(() => { global.fetch = previousFetch; });
  global.fetch = async () => Response.json({ detail: "Servicio pendiente." }, { status: 503 });
  await assert.rejects(loadConfiguration("categories"), { status: 503, message: "Servicio pendiente." });
  await assert.rejects(saveRemoteConfiguration("categories", { rows: [], branches: [] },
    { nombre: "Prueba", experiencia_minima_anos: 2 }), { status: 503 });
});

test("fleet proxy separates public reads from authenticated writes and validates origins", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, PATCH } = require("../app/api/fleet/[...segments]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const cookie = "autoruta_session=test.access.token; auto-card.role=owner";
  const params = (segments) => ({ params: Promise.resolve({ segments }) });
  const calls = [];
  global.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.includes("/catalog/")) {
      assert.equal(init.headers.get("Cookie"), null);
      return Response.json([]);
    }
    assert.equal(init.headers.get("Cookie"), "autoruta_session=test.access.token");
    assert.deepEqual(JSON.parse(init.body), { kilometraje_actual: 5 });
    return Response.json({ detail: "Pendiente." }, { status: 503 });
  };
  const read = new NextRequest(origin + "/api/fleet/catalog/vehicles?id_sucursal=2", { headers: { Cookie: cookie } });
  assert.equal((await GET(read, params(["catalog", "vehicles"]))).status, 200);
  const change = (requestOrigin) => new NextRequest(origin + "/api/fleet/vehicles/3", {
    method: "PATCH", body: JSON.stringify({ kilometraje_actual: 5 }),
    headers: { Cookie: cookie, Origin: requestOrigin, "Content-Type": "application/json" },
  });
  assert.equal((await PATCH(change("https://foreign.test"), params(["vehicles", "3"]))).status, 403);
  assert.equal((await PATCH(change(origin), params(["vehicles", "3"]))).status, 503);
  assert.deepEqual(calls, ["/api/v1/catalog/vehicles", "/api/v1/vehicles/3"]);
});

test("vehicle surcharges are read only through the authenticated fleet proxy and validated", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, POST } = require("../app/api/fleet/[...segments]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const cookie = "autoruta_session=test.access.token";
  const params = (segments) => ({ params: Promise.resolve({ segments }) });
  const version = { version: 2, vigente_desde: "2026-12-09T14:00:00Z", recargo_diario_joven: "15.50",
    cargo_llenado: "40.00", recargo_atraso_hora: "25.00", horas_atraso_dia_completo: 4 };
  const calls = [];
  context.mock.method(global, "fetch", async (url, init) => {
    calls.push(new URL(url).pathname);
    assert.equal(init.headers.get("Cookie"), cookie);
    return Response.json(version);
  });
  const request = new NextRequest(origin + "/api/fleet/vehicles/3/surcharges", { headers: { Cookie: cookie } });
  assert.equal((await GET(request, params(["vehicles", "3", "surcharges"]))).status, 200);
  const write = new NextRequest(origin + "/api/fleet/vehicles/3/surcharges", {
    method: "POST", body: "{}", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" } });
  assert.equal((await POST(write, params(["vehicles", "3", "surcharges"]))).status, 404);
  assert.deepEqual(calls, ["/api/v1/vehicles/3/surcharges"]);

  const { getVehicleSurcharges } = require("../app/services/vehicle.service.ts");
  const replies = [version, null, { ...version, cargo_llenado: 40 }];
  context.mock.method(global, "fetch", async () => Response.json(replies.shift()));
  assert.deepEqual(await getVehicleSurcharges(3), version);
  assert.equal(await getVehicleSurcharges(3), null);
  await assert.rejects(getVehicleSurcharges(3), { status: 502 });
});

test("fleet upload forwards the original multipart boundary and caps streamed bytes", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/fleet/[...segments]/route.ts");
  const previousMode = process.env.NEXT_PUBLIC_USE_MOCKS;
  const previousFetch = global.fetch;
  context.after(() => {
    if (previousMode === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = previousMode;
    global.fetch = previousFetch;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const origin = "https://web.example.test";
  const url = origin + "/api/fleet/vehicles/id/3/image";
  const params = { params: Promise.resolve({ segments: ["vehicles", "id", "3", "image"] }) };
  const contentType = "multipart/form-data; boundary=MixedCaseBoundary";
  let calls = 0;
  global.fetch = async (_url, init) => {
    calls += 1;
    assert.equal(init.headers.get("Content-Type"), contentType);
    assert.equal(await init.body.text(), "--MixedCaseBoundary--");
    return Response.json({});
  };
  const request = (body) => new NextRequest(url, {
    method: "POST", body, duplex: "half", headers: { Origin: origin, "Content-Type": contentType },
  });
  assert.equal((await POST(request("--MixedCaseBoundary--"), params)).status, 200);
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < 6; i += 1) controller.enqueue(new Uint8Array(1024 * 1024));
      controller.close();
    },
  });
  assert.equal((await POST(request(stream), params)).status, 413);
  assert.equal(calls, 1);
});

test("the public fleet service preserves failures and does not synthesize availability", async (context) => {
  const { getPublicVehicles, getPublicVehicle } = require("../app/services/vehicle.service.ts");
  const previousFetch = global.fetch;
  context.after(() => { global.fetch = previousFetch; });
  const row = {
    id_vehiculo: 1, placa: "AB12", anio: 2021, color: null, id_modelo: 2, id_categoria: 3, id_sucursal: 8,
    imagen_url: null, tarifa_dia: 20, tarifa_semana: 100, tarifa_mes: 400, tipo_combustible: "gasolina",
    transmision: "manual", marca: "Marca", modelo: "Modelo", categoria: "Cat", sucursal: "Centro",
    disponibilidad_verificada: false,
  };
  global.fetch = async (url) => {
    assert.match(url, /id_sucursal=8/);
    return Response.json([row]);
  };
  const results = await getPublicVehicles(new URLSearchParams({ id_sucursal: "8" }));
  assert.equal(results[0].disponibilidad_verificada, false);
  assert.equal(Object.hasOwn(results[0], "estado"), false);
  global.fetch = async () => Response.json({ detail: "Servicio pendiente." }, { status: 503 });
  await assert.rejects(getPublicVehicle("AB12"), { status: 503 });
  global.fetch = async () => Response.json({ detail: "No existe." }, { status: 404 });
  assert.equal(await getPublicVehicle("AB12"), undefined);
});

test("real finance keeps decimal strings and exposes upstream unavailability without demo fallback", async (context) => {
  const { remoteFinance, FinancialRequestError } = require("../app/services/remote-finance.service.ts");
  const original = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = original;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const amount = "123456789012345678.1234567890";
  const calls = [];
  context.mock.method(global, "fetch", async (url, init) => {
    calls.push({ url, body: init.body });
    if (calls.length === 1) return Response.json({ detail: { code: "autoridad_financiera_no_disponible" } }, { status: 503 });
    if (calls.length === 2) return Response.json({ receipt_number: "P-1", amount, currency: "BOB", accreditation: "registrado" });
    if (calls.length === 3) return Response.json([{ amount: 12, currency: "BOB" }]);
    return Response.json([{ balance: "1.01" }]);
  });
  const intent = { amount, currency: "BOB", method: "qr", kind: "parcial", expected_revision: "r1",
    effective_at: "2026-12-08T10:00:00-04:00", idempotency_key: "96ae365f-e8e1-4d7e-9a60-229b4b65ec71" };
  await assert.rejects(remoteFinance.recordPayment(7, intent), (error) => error instanceof FinancialRequestError && error.status === 503);
  assert.equal((await remoteFinance.recordPayment(7, intent)).amount, amount);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(JSON.parse(calls[1].body).idempotency_key, intent.idempotency_key);
  await assert.rejects(remoteFinance.payments(7), { status: 503 });
  await remoteFinance.receivables(25, { customer_id: "7", status: "en_mora" });
  assert.equal(calls[3].url, "/api/finance/receivables?offset=25&limit=25&customer_id=7&status=en_mora");
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  await assert.rejects(remoteFinance.payments(7), { status: 404 });
  assert.equal(calls.length, 4);
});

test("finance proxy only forwards permitted operations using the server session", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, POST } = require("../app/api/finance/[...segments]/route.ts");
  const original = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = original;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const site = "https://web.example.test";
  const session = `autoruta_session=s1_${"a".repeat(43)}`;
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const fetcher = context.mock.method(global, "fetch", async (url, options) => {
    assert.equal(options.headers.get("Cookie"), session);
    assert.equal(new URL(url).pathname, "/api/v1/payments/7/refunds");
    return Response.json({ detail: { code: "autoridad_financiera_no_disponible" } }, { status: 503 });
  });
  const request = new NextRequest(site + "/api/finance/payments/7/refunds", { headers: { Cookie: session } });
  assert.equal((await GET(request, params("users"))).status, 404);
  assert.equal((await GET(request, params("payments/7", "refunds"))).status, 404);
  const result = await GET(request, params("payments", "7", "refunds"));
  assert.equal(result.status, 503);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
  const mutation = new NextRequest(request.url, {
    method: "POST", body: "{}", headers: { Cookie: session, Origin: "https://foreign.test", "Content-Type": "application/json" },
  });
  assert.equal((await POST(mutation, params("payments", "7", "refunds"))).status, 403);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("finance proxy forwards the settlement plan and its permitted writes", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, POST } = require("../app/api/finance/[...segments]/route.ts");
  const original = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = original;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const site = "https://web.example.test";
  const session = `autoruta_session=s1_${"a".repeat(43)}`;
  const calls = [];
  context.mock.method(global, "fetch", async (url, options) => {
    assert.equal(options.headers.get("Cookie"), session);
    calls.push([options.method, new URL(url).pathname]);
    return Response.json({ revision: "test" });
  });
  const send = (method, suffix) => {
    const path = `rentals/7/${suffix}`;
    const request = new NextRequest(`${site}/api/finance/${path}`, {
      method, headers: { Cookie: session, Origin: site, "Content-Type": "application/json" },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
    return (method === "GET" ? GET : POST)(request, { params: Promise.resolve({ segments: path.split("/") }) });
  };
  const routes = [["GET", "settlement-plan"], ["POST", "settlement-plan/charge-resolutions"],
    ["POST", "settlement-plan/approvals"], ["POST", "settlement"], ["POST", "internal-invoice"]];
  for (const [method, suffix] of routes) assert.equal((await send(method, suffix)).status, 200);
  assert.equal((await send("POST", "settlement-plan")).status, 404);
  assert.equal((await send("GET", "settlement-plan/approvals")).status, 404);
  assert.equal((await send("GET", "internal-invoice")).status, 404);
  assert.deepEqual(calls, routes.map(([method, suffix]) => [method, `/api/v1/rentals/7/${suffix}`]));
});

test("guarantee accreditation forwards only a movement UUID and validates the custody receipt", async (context) => {
  const { NextRequest } = require("next/server");
  const { POST } = require("../app/api/finance/[...segments]/route.ts");
  const { remoteFinance, FinancialRequestError } = require("../app/services/remote-finance.service.ts");
  const original = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = original;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const movement = "96ae365f-e8e1-4d7e-9a60-229b4b65ec71";
  const site = "https://web.example.test";
  const session = `autoruta_session=s1_${"a".repeat(43)}`;
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const upstream = [];
  context.mock.method(global, "fetch", async (url, options) => {
    upstream.push(new URL(url).pathname);
    assert.equal(options.headers.get("Cookie"), session);
    return Response.json({ detail: { code: "operacion_financiera_no_verificable" } }, { status: 503 });
  });
  const post = (path) => POST(new NextRequest(`${site}/api/finance/${path}`, {
    method: "POST", body: "{}", headers: { Cookie: session, Origin: site, "Content-Type": "application/json" },
  }), params(...path.split("/")));
  assert.equal((await post(`reservations/7/guarantee/movements/${movement}/accreditation`)).status, 503);
  assert.deepEqual(upstream, [`/api/v1/reservations/7/guarantee/movements/${movement}/accreditation`]);
  assert.equal((await post("reservations/7/guarantee/movements/12/accreditation")).status, 404);
  assert.equal((await post(`reservations/7/guarantee/movements/${movement}/refund`)).status, 404);
  assert.equal(upstream.length, 1);

  const receipt = { movement_id: movement, reservation_id: 7, receipt_number: `AG-${movement}`, amount: "20",
    currency: "BOB", method: "qr", required: "50", in_custody: "20", outstanding: "30", deposit_accredited: false };
  const replies = [receipt, { ...receipt, receipt_number: `AC-${movement}` }];
  const sent = [];
  context.mock.method(global, "fetch", async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return Response.json(replies.shift());
  });
  const intent = { expected_revision: "4", idempotency_key: movement, evidence_pdf: "JVBERi0=" };
  assert.equal((await remoteFinance.accreditGuarantee(7, movement, intent)).outstanding, "30");
  assert.equal(sent[0].url, `/api/finance/reservations/7/guarantee/movements/${movement}/accreditation`);
  assert.deepEqual(sent[0].body, intent);
  await assert.rejects(remoteFinance.accreditGuarantee(7, movement, intent),
    (error) => error instanceof FinancialRequestError && error.status === 503);
});

test("real finance roles distinguish payment recording from invoice and deposit authority", (context) => {
  const original = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (original === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = original;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  assert.equal(canAccess("handover", "billing", "payment"), true);
  assert.equal(canAccess("handover", "billing", "guarantee"), false);
  assert.equal(canAccess("counter", "billing", "guarantee"), true);
  assert.equal(canAccess("counter", "invoices"), false);
  assert.equal(canAccess("billing", "register", "close"), true);
  assert.equal(canAccess("maintenance", "billing"), false);
});

test("real workshop transport preserves unknown fitness and rejects numeric money", async (context) => {
  const { workshopOperation } = require("../app/services/remote-workshop.service.ts");
  const old = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = old;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const fetcher = context.mock.method(global, "fetch", async (url) => {
    if (url.endsWith("/fitness")) return Response.json({ status: "no_verificable", reasons: [], missing: ["seguro_obligatorio"] });
    if (url.endsWith("/charges")) return Response.json([{ charge_state: "pendiente", amount: null }]);
    return Response.json([{ costo_total: 12.3 }]);
  });
  assert.equal((await workshopOperation("vehicles/1/fitness")).status, "no_verificable");
  assert.equal((await workshopOperation("incidents/1/charges"))[0].amount, null);
  await assert.rejects(workshopOperation("maintenances"), { status: 503 });
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  await assert.rejects(workshopOperation("workshops"), { status: 404 });
  assert.equal(fetcher.mock.callCount(), 3);
});

test("workshop proxy prevents open routing and preserves scoped error responses", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, PATCH } = require("../app/api/workshop-operations/[...segments]/route.ts");
  const old = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = old;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const site = "https://web.example.test";
  const token = `autoruta_session=s1_${"a".repeat(43)}`;
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const fetcher = context.mock.method(global, "fetch", async (url, init) => {
    assert.equal(init.headers.get("Cookie"), token);
    assert.equal(new URL(url).pathname, "/api/v1/workshops");
    return Response.json({ detail: "Fuente pendiente" }, { status: 503 });
  });
  const get = new NextRequest(site + "/api/workshop-operations/workshops", { headers: { Cookie: token } });
  assert.equal((await GET(get, params("users"))).status, 404);
  assert.equal((await GET(get, params("workshops"))).status, 503);
  const foreign = new NextRequest(get.url + "/1", { method: "PATCH", body: "{}", headers: {
    Cookie: token, Origin: "https://foreign.example.test", "Content-Type": "application/json",
  } });
  assert.equal((await PATCH(foreign, params("workshops", "1"))).status, 403);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("business transport preserves partial and unknown without loading demo data", async (context) => {
  const { business } = require("../app/services/business.service.ts");
  const old = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = old;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const request = context.mock.method(global, "fetch", async (url, options) => {
    if (url.includes("reports/")) return Response.json({ partial: true, groups: [{ rows: [{ value: null }] }] });
    assert.equal(options.method, "POST");
    return Response.json({ detail: "Blocked" }, { status: 503 });
  });
  const report = await business.report("financial", new URLSearchParams({ start: "2026-12-01", end: "2027-01-01" }));
  assert.equal(report.partial, true);
  assert.equal(report.groups[0].rows[0].value, null);
  await assert.rejects(business.read("00000000-0000-0000-0000-000000000001"), { status: 503 });
  process.env.NEXT_PUBLIC_USE_MOCKS = "true";
  await assert.rejects(business.unread(), { status: 404 });
  assert.equal(request.mock.callCount(), 2);
});

test("business proxy blocks device paths and foreign origin before forwarding", async (context) => {
  const { NextRequest } = require("next/server");
  const { GET, POST } = require("../app/api/business/[...segments]/route.ts");
  const old = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = old;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const session = `autoruta_session=s1_${"a".repeat(43)}`;
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const fetcher = context.mock.method(global, "fetch", async (url, init) => {
    assert.equal(init.headers.get("Cookie"), session);
    assert.equal(new URL(url).pathname, "/api/v1/notifications/unread-count");
    return Response.json({ detail: "Missing" }, { status: 503 });
  });
  const query = new NextRequest("https://web.example.test/api/business/notifications/unread-count", { headers: { Cookie: session } });
  assert.equal((await GET(query, params("notifications", "devices"))).status, 404);
  assert.equal((await GET(query, params("notifications", "unread-count"))).status, 503);
  const post = new NextRequest(query.url, { method: "POST", headers: { Cookie: session, Origin: "https://foreign.example.test" } });
  assert.equal((await POST(post, params("notifications", "read-all"))).status, 403);
  assert.equal(fetcher.mock.callCount(), 1);
});

test("integrated customer and tariff proxies keep session boundaries and preserve backend errors", async (context) => {
  const { NextRequest } = require("next/server");
  const customers = require("../app/api/customers/[[...segments]]/route.ts");
  const pricing = require("../app/api/pricing/[...segments]/route.ts");
  const old = process.env.NEXT_PUBLIC_USE_MOCKS;
  context.after(() => {
    if (old === undefined) delete process.env.NEXT_PUBLIC_USE_MOCKS;
    else process.env.NEXT_PUBLIC_USE_MOCKS = old;
  });
  process.env.NEXT_PUBLIC_USE_MOCKS = "false";
  const site = "https://web.example.test";
  const cookie = `autoruta_session=s1_${"a".repeat(43)}`;
  const withCookie = { headers: { Cookie: cookie } };
  const params = (...segments) => ({ params: Promise.resolve({ segments }) });
  const upstream = context.mock.method(global, "fetch", async (url, options) => {
    if (new URL(url).pathname === "/api/v1/pricing/options") assert.equal(options.headers.get("Cookie"), null);
    else assert.equal(options.headers.get("Cookie"), cookie);
    return Response.json({ detail: "Missing dependency" }, { status: 503 });
  });
  assert.equal((await customers.GET(new NextRequest(site + "/api/customers/me", withCookie), params("me"))).status, 503);
  assert.equal((await customers.GET(new NextRequest(site + "/api/customers/1", withCookie), params("1"))).status, 404);
  assert.equal((await pricing.GET(new NextRequest(site + "/api/pricing/options", withCookie), params("options"))).status, 503);
  assert.equal((await pricing.GET(new NextRequest(site + "/api/pricing/discount-requests"), params("discount-requests"))).status, 401);
  assert.equal(upstream.mock.callCount(), 2);
});
