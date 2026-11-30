"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback } from "react";
import { fuelLabels } from "../../app/models/demo";
import { getVehicleByPlate } from "../../app/services/catalog.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function VehicleDetails({ plate }: { plate: string }) {
  const { t } = usePreferences();
  const load = useCallback(async () => ({ vehicle: await getVehicleByPlate(plate) }), [plate]);
  const resource = useResource(load);
  if (!resource.value || resource.failed) return <main className="container page"><ResourceState {...resource} /></main>;
  const { vehicle } = resource.value;
  if (!vehicle) return <main className="container page"><h1>{t("Vehículo no encontrado")}</h1><Link href="/catalogo">{t("Ver catálogo")}</Link></main>;
  const title = `${vehicle.model.marca} ${vehicle.model.nombre}`;
  const reserve = `/reservar?placa=${encodeURIComponent(vehicle.placa)}`;
  return <main className="container page">
    <Link href="/catalogo">← {t("Catálogo")}</Link>
    <div className="detail-layout">
      <section className="vehicle-photo detail-photo">
        {vehicle.imagen_url ? <Image src={vehicle.imagen_url} alt={title} unoptimized fill sizes="(max-width: 700px) 100vw, 60vw" />
          : <span className="vehicle-photo-placeholder">{t("Sin foto")}</span>}
      </section>
      <section className="panel-card">
        <span className="status">{t(vehicle.estado ?? "No disponible")}</span>
        <h1>{title}</h1>
        <p>{vehicle.anio} · {t(vehicle.category.nombre)} · {vehicle.branch.nombre}</p>
        <dl className="breakdown">
          {vehicle.combustible && <><dt>{t("Tipo de combustible")}</dt><dd>{t(fuelLabels[vehicle.combustible])}</dd></>}
          {vehicle.rate && <><dt>{t("Por día")}</dt><dd>{formatMoney(vehicle.rate.precio_dia)}</dd>
            {vehicle.rate.precio_semana && <><dt>{t("Por semana")}</dt><dd>{formatMoney(vehicle.rate.precio_semana)}</dd></>}
            {vehicle.rate.precio_mes && <><dt>{t("Por mes")}</dt><dd>{formatMoney(vehicle.rate.precio_mes)}</dd></>}</>}
          <dt>{t("Garantía")}</dt><dd>{formatMoney(vehicle.monto_garantia ?? 0)}</dd>
        </dl>
        <h2>{t("Accesorios")}</h2><p>{vehicle.accessories.length ? vehicle.accessories.map(t).join(", ") : t("Sin accesorios registrados")}</p>
        {vehicle.estado === "disponible" && vehicle.rate ? <Link className="button" href={reserve}>{t("Reservar")}</Link> : <p className="notice">{t("No disponible")}</p>}
      </section>
    </div>
  </main>;
}
