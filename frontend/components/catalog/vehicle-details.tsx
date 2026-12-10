"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { fuelLabels, transmissionLabels } from "../../app/models/demo";
import { getVehicleByPlate, USE_MOCKS } from "../../app/services/catalog.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";
import { ResourceState } from "../ui/resource-state";
import { useResource } from "../ui/use-resource";

export function VehicleDetails({ plate }: { plate: string }) {
  const search = useSearchParams();
  const { t } = usePreferences();
  const load = useCallback(async () => ({ vehicle: await getVehicleByPlate(plate) }), [plate]);
  const resource = useResource(load);
  if (!resource.value || resource.failed) return <main className="container page"><ResourceState {...resource} /></main>;
  const { vehicle } = resource.value;
  if (!vehicle) return <main className="container page"><h1>{t("Vehículo no encontrado")}</h1><Link href="/catalogo">{t("Ver catálogo")}</Link></main>;
  const title = `${vehicle.model.marca} ${vehicle.model.nombre_modelo}`;
  const parameters = new URLSearchParams({ placa: vehicle.placa });
  for (const key of ["pickup", "dropoff"]) {
    const value = search.get(key);
    if (value) parameters.set(key, value);
  }
  const reserve = `/reservar?${parameters}`;
  return <main className="container page">
    <Link href="/catalogo">← {t("Catálogo")}</Link>
    <div className="detail-layout">
      <section className="vehicle-photo detail-photo">
        {vehicle.imagen_url ? <Image src={vehicle.imagen_url} alt={title} unoptimized fill sizes="(max-width: 700px) 100vw, 60vw" />
          : <span className="vehicle-photo-placeholder">{t("Sin foto")}</span>}
      </section>
      <section className="panel-card">
        {vehicle.estado && <span className="status">{t(vehicle.estado)}</span>}
        <h1>{title}</h1>
        <p>{vehicle.anio} · {t(vehicle.category.nombre)} · {vehicle.branch.nombre}</p>
        <dl className="breakdown">
          <dt>{t("Tipo de combustible")}</dt><dd>{t(fuelLabels[vehicle.tipo_combustible])}</dd>
          <dt>{t("Transmisión")}</dt><dd>{t(transmissionLabels[vehicle.transmision])}</dd>
          {vehicle.tarifa_dia > 0 && <><dt>{t("Por día")}</dt><dd>{formatMoney(vehicle.tarifa_dia)}</dd>
            {vehicle.tarifa_semana > 0 && <><dt>{t("Por semana")}</dt><dd>{formatMoney(vehicle.tarifa_semana)}</dd></>}
            {vehicle.tarifa_mes > 0 && <><dt>{t("Por mes")}</dt><dd>{formatMoney(vehicle.tarifa_mes)}</dd></>}</>}
          {vehicle.monto_garantia !== undefined && <><dt>{t("Garantía")}</dt><dd>{formatMoney(vehicle.monto_garantia)}</dd></>}
        </dl>
        {vehicle.accessories && <><h2>{t("Accesorios")}</h2><p>{vehicle.accessories.length ? vehicle.accessories.map(t).join(", ") : t("Sin accesorios registrados")}</p></>}
        {vehicle.seguro && <><h2>{t("Seguros")}</h2><p>{vehicle.seguro.length ? vehicle.seguro.map((item) => `${item.tipo_seguro} · ${item.aseguradora}`).join(", ") : t("Sin seguro registrado")}</p></>}
        {(!USE_MOCKS || (vehicle.estado === "disponible" && vehicle.tarifa_dia > 0))
          ? <Link className="button" href={reserve}>{t("Reservar")}</Link> : <p className="notice">{t("No disponible")}</p>}
      </section>
    </div>
  </main>;
}
