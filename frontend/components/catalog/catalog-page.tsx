"use client";

import { useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { getVehicles } from "../../app/services/catalog.service";
import { isVehicleAvailable } from "../../app/services/rental.service";
import { validateDates } from "../../lib/validations";
import { filterCatalog, invalidPriceRange, readSearch } from "../../lib/catalog-filters";
import { SearchForm } from "./search";
import { VehicleCard } from "./vehicle-card";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function CatalogPage() {
  const params = useSearchParams();
  const key = params.toString();
  const search = readSearch(params);
  const { t, error } = usePreferences();
  const invalid = invalidPriceRange(search.minPrice, search.maxPrice) ? "invalidPriceRange"
    : (search.pickup || search.dropoff) && validateDates(search.pickup, search.dropoff);
  const load = useCallback(async () => {
    const selection = readSearch(new URLSearchParams(key));
    const matches = filterCatalog(await getVehicles(), selection);
    if (!selection.pickup || !selection.dropoff || validateDates(selection.pickup, selection.dropoff)) return matches;
    const available = await Promise.all(matches.map((vehicle) => vehicle.estado === "disponible" && isVehicleAvailable(vehicle.id_vehiculo, selection)));
    return matches.filter((_, index) => available[index]);
  }, [key]);
  const resource = useResource(load);

  return <main className="container page">
    <h1>{t("Catálogo")}</h1>
    <section className="panel-card"><SearchForm initial={search} key={key} variant="catalog" /></section>
    {invalid && <p role="alert" className="error">{error(new Error(invalid))}</p>}
    {!resource.value || resource.failed ? <ResourceState {...resource} /> : (
      resource.value.length ? <div className="vehicle-grid">{resource.value.map((vehicle) => <VehicleCard key={vehicle.placa} vehicle={vehicle} />)}</div>
        : !invalid && <p className="notice" role="status">{t("No hay vehículos para esta búsqueda.")}</p>
    )}
  </main>;
}
