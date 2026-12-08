import type {
  Categoria,
  Extra,
  Modelo,
  Seguro,
  Sucursal,
  SucursalHorario,
  SucursalTelefono,
  Temporada,
  Vehiculo,
  VehiculoAccesorio,
} from "../models/schema";

export const branches: Sucursal[] = [
  { id_sucursal: 1, nombre: "Cochabamba", direccion: "Av. América", horario_atencion: "Lunes a sábado · 08:00–18:00" },
  { id_sucursal: 2, nombre: "La Paz", direccion: "Av. Ballivián", horario_atencion: "Lunes a sábado · 09:00–19:00" },
];

const week = [
  { dia_semana: 1, apertura: "08:00", cierre: "18:00", cerrado: false },
  { dia_semana: 2, apertura: "08:00", cierre: "18:00", cerrado: false },
  { dia_semana: 3, apertura: "08:00", cierre: "18:00", cerrado: false },
  { dia_semana: 4, apertura: "08:00", cierre: "18:00", cerrado: false },
  { dia_semana: 5, apertura: "08:00", cierre: "18:00", cerrado: false },
  { dia_semana: 6, apertura: "08:00", cierre: "13:00", cerrado: false },
  { dia_semana: 7, apertura: null, cierre: null, cerrado: true },
] as const;

export const hours: SucursalHorario[] = branches.flatMap(({ id_sucursal }, branchIndex) =>
  week.map((day, dayIndex) => ({
    id_horario: branchIndex * week.length + dayIndex + 1,
    id_sucursal,
    dia_semana: day.dia_semana,
    hora_apertura: branchIndex === 1 && day.apertura ? "09:00" : day.apertura,
    hora_cierre: branchIndex === 1 && day.cierre ? "19:00" : day.cierre,
    cerrado: day.cerrado,
  })),
);

export const categories: Categoria[] = [
  { id_categoria: 1, nombre: "Económico", experiencia_minima_anos: 1 },
  { id_categoria: 2, nombre: "SUV", experiencia_minima_anos: 2 },
  { id_categoria: 3, nombre: "Camioneta", experiencia_minima_anos: 3 },
];

export const models: Modelo[] = [
  { id_modelo: 1, marca: "Suzuki", nombre_modelo: "Swift" },
  { id_modelo: 2, marca: "Hyundai", nombre_modelo: "Tucson" },
  { id_modelo: 3, marca: "Toyota", nombre_modelo: "Hilux" },
  { id_modelo: 4, marca: "Nissan", nombre_modelo: "Leaf" },
];

export const vehicles: Vehiculo[] = [
  {
    id_vehiculo: 1, id_sucursal: 1, id_categoria: 1, placa: "4821ABC", anio: 2023, color: "Gris",
    kilometraje_actual: 24500, monto_garantia: 850, tarifa_dia: 240, tarifa_semana: 1470, tarifa_mes: 5700,
    sector_estacionamiento: "A1", estado: "disponible", id_modelo: 1, imagen_url: "/images/swift.png",
    tipo_combustible: "gasolina", transmision: "manual",
  },
  {
    id_vehiculo: 2, id_sucursal: 1, id_categoria: 2, placa: "5290DEF", anio: 2024, color: "Negro",
    kilometraje_actual: 14700, monto_garantia: 1300, tarifa_dia: 390, tarifa_semana: 2390, tarifa_mes: 8900,
    sector_estacionamiento: "A2", estado: "disponible", id_modelo: 2, imagen_url: "/images/tucson.png",
    tipo_combustible: "hibrido", transmision: "automatica",
  },
  {
    id_vehiculo: 3, id_sucursal: 2, id_categoria: 3, placa: "6134GHI", anio: 2024, color: "Blanco",
    kilometraje_actual: 22100, monto_garantia: 1600, tarifa_dia: 520, tarifa_semana: 3190, tarifa_mes: 11900,
    sector_estacionamiento: "B1", estado: "en limpieza", id_modelo: 3, imagen_url: "/images/hilux.png",
    tipo_combustible: "diesel", transmision: "manual",
  },
  {
    id_vehiculo: 4, id_sucursal: 1, id_categoria: 1, placa: "7120JKL", anio: 2024, color: null,
    kilometraje_actual: 0, monto_garantia: 1200, tarifa_dia: 440, tarifa_semana: 2600, tarifa_mes: 9500,
    sector_estacionamiento: null, estado: "disponible", id_modelo: 4, imagen_url: null,
    tipo_combustible: "electrico", transmision: "automatica",
  },
];

export const extras: Extra[] = [
  { id_extra: 1, nombre: "Silla de bebé", costo_unitario: 40 },
  { id_extra: 2, nombre: "GPS", costo_unitario: 35 },
  { id_extra: 3, nombre: "Segundo conductor", costo_unitario: 65 },
  { id_extra: 4, nombre: "Entrega en hotel", costo_unitario: 95 },
  { id_extra: 5, nombre: "Devolución en otra sucursal", costo_unitario: 180 },
  { id_extra: 6, nombre: "Cobertura adicional", costo_unitario: 110 },
];

export const vehicleAccessories: VehiculoAccesorio[] = [
  { id_accesorio: 1, id_vehiculo: 1, nombre_accesorio: "GPS" },
  { id_accesorio: 2, id_vehiculo: 2, nombre_accesorio: "Silla de bebé" },
];

export const seguros: Seguro[] = [
  { id_seguro: 1, id_vehiculo: 1, tipo_seguro: "Todo riesgo", aseguradora: "Seguros Demo", deducible: 500, fecha_vencimiento: "2027-12-31" },
  { id_seguro: 2, id_vehiculo: 2, tipo_seguro: "Responsabilidad civil", aseguradora: "Aseguradora Demo", deducible: 300, fecha_vencimiento: "2027-06-30" },
  { id_seguro: 3, id_vehiculo: 3, tipo_seguro: "Todo riesgo", aseguradora: "Seguros Demo", deducible: 800, fecha_vencimiento: "2027-09-30" },
  { id_seguro: 4, id_vehiculo: 4, tipo_seguro: "Terceros", aseguradora: "Aseguradora Demo", deducible: 250, fecha_vencimiento: "2027-03-31" },
];

export const branchPhones: SucursalTelefono[] = [
  { id_telefono: 1, id_sucursal: 1, telefono: "70000001" },
  { id_telefono: 2, id_sucursal: 1, telefono: "4441234" },
  { id_telefono: 3, id_sucursal: 2, telefono: "70000002" },
];

export const seasons: Temporada[] = [
  { id_temporada: 1, nombre: "Temporada alta", fecha_inicio: "2026-12-15", fecha_fin: "2027-01-15", porcentaje_incremento: 20 },
  { id_temporada: 2, nombre: "Temporada media", fecha_inicio: "2027-04-01", fecha_fin: "2027-04-15", porcentaje_incremento: 10 },
];
