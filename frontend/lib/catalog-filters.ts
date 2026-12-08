import type { CatalogVehicle } from "../app/services/catalog.service";

export function readSearch(params: Pick<URLSearchParams, "get">) {
  return {
    query: params.get("query") ?? "", pickup: params.get("pickup") ?? "", dropoff: params.get("dropoff") ?? "",
    branch: params.get("branch") ?? "", category: params.get("category") ?? "",
    fuel: params.get("fuel") ?? "", minPrice: params.get("minPrice") ?? "", maxPrice: params.get("maxPrice") ?? "",
  };
}

export function invalidPriceRange(minPrice: string, maxPrice: string) {
  const min = Number(minPrice);
  const max = Number(maxPrice);
  return !Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < 0 || (Boolean(maxPrice) && min > max);
}

export function filterCatalog(vehicles: CatalogVehicle[], search: ReturnType<typeof readSearch>) {
  if (invalidPriceRange(search.minPrice, search.maxPrice)) return [];
  const min = Number(search.minPrice);
  const max = search.maxPrice ? Number(search.maxPrice) : Infinity;
  return vehicles.filter((vehicle) => {
    const title = `${vehicle.model.marca} ${vehicle.model.nombre_modelo} ${vehicle.anio ?? ""}`.toLowerCase();
    const price = vehicle.tarifa_dia;
    return title.includes(search.query.toLowerCase())
      && (!search.branch || String(vehicle.id_sucursal) === search.branch)
      && (!search.category || String(vehicle.id_categoria) === search.category)
      && (!search.fuel || vehicle.tipo_combustible === search.fuel)
      && (!(search.minPrice || search.maxPrice) || (price !== undefined && price >= min && price <= max));
  });
}
