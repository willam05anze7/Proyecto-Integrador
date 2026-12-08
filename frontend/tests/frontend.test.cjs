const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const source = readFileSync(filename, "utf8");
  const result = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  module._compile(result.outputText, filename);
};

const { identifyRole, canAccess, accessLevel, puedeGestionar, modules, permissions } = require("../lib/permissions.ts");
const { validateDates, isOfAge } = require("../lib/validations.ts");
const { quoteRental } = require("../lib/quotation.ts");
const { advanceExpiresAt, advanceIsExpired } = require("../lib/advance.ts");
const { safeRedirect } = require("../lib/navigation.ts");
const { filterCatalog, readSearch } = require("../lib/catalog-filters.ts");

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
  for (const module of Object.keys(modules)) assert.equal(accessLevel("owner", module) !== "none", true);
  for (const module of ["reservations", "clients", "fleet", "pricing", "incidents", "reports", "employees"]) {
    assert.equal(puedeGestionar("owner", module), true, module);
  }
  for (const module of ["handover", "returns", "late", "cleaning", "billing", "invoices", "receivables", "register", "workshop", "parts"]) {
    assert.equal(accessLevel("owner", module), "consulta", module);
    assert.equal(canAccess("owner", module, "read"), true, module);
    assert.equal(canAccess("owner", module, "payment"), false, module);
  }
  assert.equal(canAccess("owner", "audit", "edit"), false);
});

test("Mostrador manages reservations, clients and payments, and consults fleet and pricing", () => {
  assert.equal(identifyRole("Vendedor"), "counter");
  for (const module of ["reservations", "availability", "clients", "billing", "invoices"]) {
    assert.equal(puedeGestionar("counter", module), true, module);
  }
  for (const module of ["fleet", "pricing"]) assert.equal(accessLevel("counter", module), "consulta", module);
  for (const module of ["employees", "reports", "decisions", "incidents", "cleaning", "workshop"]) {
    assert.equal(accessLevel("counter", module), "none", module);
  }
  assert.equal(canAccess("counter", "reservations", "replace"), true);
  assert.equal(canAccess("counter", "fleet", "edit"), false);
});

test("Entrega y recepción manages delivery and cleaning and consults three modules", () => {
  for (const module of ["handover", "returns", "cleaning"]) assert.equal(puedeGestionar("handover", module), true, module);
  assert.equal(canAccess("handover", "handover", "payment"), true);
  for (const module of ["reservations", "clients", "fleet"]) assert.equal(accessLevel("handover", module), "consulta", module);
  assert.equal(accessLevel("handover", "billing"), "none");
});

test("Mantenimiento manages workshop and incidents and only consults fleet", () => {
  for (const module of ["workshop", "parts", "incidents"]) assert.equal(puedeGestionar("maintenance", module), true, module);
  assert.equal(accessLevel("maintenance", "fleet"), "consulta");
  assert.equal(accessLevel("maintenance", "cleaning"), "none");
  assert.equal(canAccess("maintenance", "incidents", "report"), true);
});

test("Cajero manages payments and cash and consults four modules", () => {
  for (const module of ["billing", "invoices", "receivables", "register"]) {
    assert.equal(puedeGestionar("billing", module), true, module);
  }
  for (const module of ["reservations", "handover", "clients", "incidents"]) {
    assert.equal(accessLevel("billing", module), "consulta", module);
  }
  assert.equal(canAccess("billing", "billing", "discount"), true);
  assert.equal(canAccess("billing", "billing", "fine"), true);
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
  const booking = { canal: "web", estado: "pendiente de adelanto", id_temporada: null, descuento: 0,
    costo_total: 400, precio_aplicado: 400, id_cliente: 1, id_vehiculo: 1 };
  const first = await createReservation(booking, dates, []);
  const second = await createReservation(booking, dates, []);
  const payment = { metodo_pago: "QR", tipo_pago: "adelanto", concepto: "Adelanto" };
  await assert.rejects(recordPayment({ ...payment, id_reserva: first, monto: 30 }), /advanceTooLow/);
  await recordPayment({ ...payment, id_reserva: first, monto: 100 });
  assert.equal(await isVehicleAvailable(booking.id_vehiculo, dates), false);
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
