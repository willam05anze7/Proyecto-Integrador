const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const source = readFileSync(filename, "utf8");
  const result = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  module._compile(result.outputText, filename);
};

const { identifyRole, canAccess, modules, permissions } = require("../lib/permissions.ts");
const { validateDates, isOfAge } = require("../lib/validations.ts");
const { quoteRental } = require("../lib/quotation.ts");
const { advanceExpiresAt, advanceIsExpired } = require("../lib/advance.ts");
const { safeRedirect } = require("../lib/navigation.ts");
const { filterCatalog, readSearch } = require("../lib/catalog-filters.ts");

test("catalog combines fuel, daily price and branch with inclusive limits", () => {
  const fleet = [
    { placa: "A", model: { marca: "Nissan", nombre: "Leaf" }, combustible: "electrico", id_sucursal: 1, rate: { precio_dia: 440 } },
    { placa: "B", model: { marca: "Suzuki", nombre: "Swift" }, combustible: "gasolina", id_sucursal: 1, rate: { precio_dia: 240 } },
    { placa: "C", model: { marca: "Nissan", nombre: "Leaf" }, combustible: "electrico", id_sucursal: 1 },
    { placa: "D", model: { marca: "Nissan", nombre: "Leaf" }, combustible: "electrico", id_sucursal: 2, rate: { precio_dia: 440 } },
  ];
  const matches = (query) => filterCatalog(fleet, readSearch(new URLSearchParams(query))).map(({ placa }) => placa);
  assert.deepEqual(matches("fuel=electrico&branch=1&minPrice=440&maxPrice=440"), ["A"]);
  assert.deepEqual(matches("maxPrice=300"), ["B"]);
  assert.deepEqual(matches("minPrice=450"), []);
  assert.deepEqual(matches("minPrice=500&maxPrice=300"), []);
  assert.deepEqual(matches("fuel=electrico&branch=1"), ["A", "C"]);
});

test("Dueño and Administrador resolve to the same permissions", () => {
  assert.equal(identifyRole(" Dueño "), identifyRole("Administrador"));
  for (const module of Object.keys(modules)) assert.equal(canAccess("owner", module), true);
  assert.equal(canAccess("owner", "audit", "edit"), false);
});

test("Mostrador has no vehicle administration, employee access or reports", () => {
  assert.equal(identifyRole("Vendedor"), "counter");
  for (const module of ["fleet", "employees", "reports", "decisions"]) assert.equal(canAccess("counter", module), false);
  assert.equal(canAccess("counter", "reservations", "replace"), true);
});

test("Entrega y recepción records payments from the delivery flow", () => {
  assert.deepEqual(Object.keys(permissions.handover), ["handover", "returns", "late"]);
  assert.equal(canAccess("handover", "handover", "payment"), true);
  assert.equal(canAccess("handover", "billing"), false);
});

test("maintenance, billing and customers have distinct module access", () => {
  assert.deepEqual(Object.keys(permissions.maintenance), ["cleaning", "workshop", "parts"]);
  assert.deepEqual(Object.keys(permissions.billing), ["billing", "invoices", "receivables", "register"]);
  assert.equal(canAccess("billing", "billing", "discount"), true);
  assert.equal(canAccess("billing", "billing", "fine"), true);
  assert.deepEqual(Object.keys(permissions.customer), []);
  assert.equal(identifyRole("unknown"), undefined);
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
  assert.deepEqual(quote, { days: 7, base: 500, extras: 40, guarantee: 900, season: 50, charges: 20, discount: 10, total: 600, advance: 150 });
});

test("only allowed local redirects preserve booking selection", () => {
  assert.equal(safeRedirect("/reservar?placa=4821ABC"), "/reservar?placa=4821ABC");
  assert.equal(safeRedirect("//example.com"), undefined);
  assert.equal(safeRedirect("/\\example.com"), undefined);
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
  const booking = { canal: "web", estado: "pendiente de adelanto", terminos_aceptados: true,
    costo_total: 400, precio_aplicado: 400, id_cliente: 1, id_categoria: 1, placa: "4821ABC" };
  const first = await createReservation(booking, dates, []);
  const second = await createReservation(booking, dates, []);
  const payment = { metodo_pago: "QR", tipo_pago: "adelanto", id_usuario: 2 };
  await assert.rejects(recordPayment({ ...payment, id_reserva: first, monto: 30 }), /advanceTooLow/);
  await recordPayment({ ...payment, id_reserva: first, monto: 100 });
  assert.equal(await isVehicleAvailable(booking.placa, dates), false);
  await assert.rejects(recordPayment({ ...payment, id_reserva: second, monto: 100 }), /unavailable/);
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
