import type { Branch, BranchHours, Category, Extra, Rate, VehicleModel, VehicleRecord } from "../models/demo";

export const branches: Branch[] = [
  { id_sucursal: 1, nombre: "Cochabamba", direccion: "Av. América" },
  { id_sucursal: 2, nombre: "La Paz", direccion: "Av. Ballivián" },
];
export const hours: BranchHours[] = branches.map(({ id_sucursal }) => ({
  id_horario: id_sucursal, id_sucursal, dia_inicio: "Lunes", dia_fin: "Sábado", hora_apertura: "08:00", hora_cierre: "18:00",
}));
export const categories: Category[] = [
  { id_categoria: 1, nombre: "Económico" },
  { id_categoria: 2, nombre: "SUV" },
  { id_categoria: 3, nombre: "Camioneta" },
];
export const models: VehicleModel[] = [
  { id_modelo: 1, marca: "Suzuki", nombre: "Swift" },
  { id_modelo: 2, marca: "Hyundai", nombre: "Tucson" },
  { id_modelo: 3, marca: "Toyota", nombre: "Hilux" },
  { id_modelo: 4, marca: "Nissan", nombre: "Leaf" },
];
export const vehicles: VehicleRecord[] = [
  { placa: "4821ABC", anio: 2023, color: "Gris", combustible: "gasolina", kilometraje_actual: 24500, monto_garantia: 850, sector_estacionamiento: "A1", estado: "disponible", id_modelo: 1, id_sucursal: 1, id_categoria: 1, imagen_url: "/images/swift.png" },
  { placa: "5290DEF", anio: 2024, color: "Negro", combustible: "hibrido", kilometraje_actual: 14700, monto_garantia: 1300, sector_estacionamiento: "A2", estado: "disponible", id_modelo: 2, id_sucursal: 1, id_categoria: 2, imagen_url: "/images/tucson.png" },
  { placa: "6134GHI", anio: 2024, color: "Blanco", combustible: "diesel", kilometraje_actual: 22100, monto_garantia: 1600, sector_estacionamiento: "B1", estado: "en limpieza", id_modelo: 3, id_sucursal: 2, id_categoria: 3, imagen_url: "/images/hilux.png" },
  { placa: "7120JKL", anio: 2024, combustible: "electrico", monto_garantia: 1200, estado: "disponible", id_modelo: 4, id_sucursal: 1, id_categoria: 1 },
];
export const rates: Rate[] = [
  { id_tarifa: 4, placa: "7120JKL", precio_dia: 440 },
  { id_tarifa: 1, placa: "4821ABC", precio_dia: 240, precio_semana: 1470, precio_mes: 5700 },
  { id_tarifa: 2, placa: "5290DEF", precio_dia: 390, precio_semana: 2390, precio_mes: 8900 },
  { id_tarifa: 3, placa: "6134GHI", precio_dia: 520, precio_semana: 3190, precio_mes: 11900 },
];
export const extras: Extra[] = [
  { id_extra: 1, nombre: "Silla de bebé", precio: 40 },
  { id_extra: 2, nombre: "GPS", precio: 35 },
  { id_extra: 3, nombre: "Segundo conductor", precio: 65 },
  { id_extra: 4, nombre: "Entrega en hotel", precio: 95 },
  { id_extra: 5, nombre: "Devolución en otra sucursal", precio: 180 },
  { id_extra: 6, nombre: "Cobertura adicional", precio: 110 },
];
export const accessories = [
  { id_accesorio: 1, nombre: "GPS" },
  { id_accesorio: 2, nombre: "Silla de bebé" },
];
export const vehicleAccessories = [
  { placa: "4821ABC", id_accesorio: 1 },
  { placa: "5290DEF", id_accesorio: 2 },
];
