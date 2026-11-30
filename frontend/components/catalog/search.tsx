"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { fuelLabels } from "../../app/models/demo";
import { getCatalogOptions } from "../../app/services/catalog.service";
import { invalidPriceRange, readSearch } from "../../lib/catalog-filters";
import { validateDates } from "../../lib/validations";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function SearchForm({ initial, variant }: { initial?: ReturnType<typeof readSearch>; variant: "home" | "catalog" }) {
  const { t, error } = usePreferences();
  const router = useRouter();
  const resource = useResource(getCatalogOptions);
  const [message, setMessage] = useState("");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const params = new URLSearchParams();
    data.forEach((value, key) => { if (typeof value === "string" && value.trim()) params.set(key, value.trim()); });
    const search = readSearch(params);
    if (invalidPriceRange(search.minPrice, search.maxPrice)) { setMessage("invalidPriceRange"); return; }
    const invalid = (search.pickup || search.dropoff) && validateDates(search.pickup, search.dropoff);
    if (invalid) { setMessage(invalid); return; }
    setMessage("");
    router.push(params.size ? `/catalogo?${params}` : "/catalogo");
  }

  if (!resource.value) return <ResourceState {...resource} />;
  const { branches, categories } = resource.value;
  return <form className="search-form" onSubmit={submit}>
    {variant === "catalog" && <label>{t("Marca, modelo o año")}<input name="query" type="search" defaultValue={initial?.query} /></label>}
    <label>{t("Recogida")}<input name="pickup" type="datetime-local" defaultValue={initial?.pickup} /></label>
    <label>{t("Devolución")}<input name="dropoff" type="datetime-local" defaultValue={initial?.dropoff} /></label>
    <label>{t("Sucursal")}<select name="branch" defaultValue={initial?.branch ?? ""}>
      <option value="">{t("Todas")}</option>{branches.map((branch) => <option key={branch.id_sucursal} value={branch.id_sucursal}>{branch.nombre}</option>)}
    </select></label>
    <label>{t("Categoría")}<select name="category" defaultValue={initial?.category ?? ""}>
      <option value="">{t("Todas")}</option>{categories.map((category) => <option key={category.id_categoria} value={category.id_categoria}>{t(category.nombre)}</option>)}
    </select></label>
    {variant === "catalog" && <>
      <label>{t("Tipo de combustible")}<select name="fuel" defaultValue={initial?.fuel ?? ""}>
        <option value="">{t("Todos")}</option>
        {Object.entries(fuelLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      <label>{t("Mín. por día (Bs.)")}<input name="minPrice" type="number" min="0" step="0.01" defaultValue={initial?.minPrice} /></label>
      <label>{t("Máx. por día (Bs.)")}<input name="maxPrice" type="number" min="0" step="0.01" defaultValue={initial?.maxPrice} /></label>
    </>}
    <button className="button" type="submit">{t(variant === "home" ? "Buscar vehículos" : "Buscar")}</button>
    {variant === "catalog" && initial && Object.values(initial).some(Boolean)
      && <Link className="button secondary" href="/catalogo">{t("Limpiar filtros")}</Link>}
    {message && <p className="error search-error" role="alert">{error(new Error(message))}</p>}
  </form>;
}
