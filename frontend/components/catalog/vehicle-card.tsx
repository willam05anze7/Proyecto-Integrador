"use client";

import Image from "next/image";
import Link from "next/link";
import { fuelLabels, transmissionLabels } from "../../app/models/demo";
import type { CatalogVehicle } from "../../app/services/catalog.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";

export function VehicleCard({ vehicle, pickup, dropoff }: { vehicle: CatalogVehicle; pickup?: string; dropoff?: string }) {
  const { t } = usePreferences();
  const name = `${vehicle.model.marca} ${vehicle.model.nombre_modelo}`;
  const dates = pickup && dropoff ? `?${new URLSearchParams({ pickup, dropoff })}` : "";
  const href = `/catalogo/${encodeURIComponent(vehicle.placa)}${dates}`;
  return <article className="vehicle-card">
    <Link href={href} className="vehicle-photo" aria-label={name}>
      {vehicle.imagen_url ? <Image src={vehicle.imagen_url} alt={name} fill unoptimized sizes="(max-width: 700px) 100vw, 33vw" />
        : <span className="vehicle-photo-placeholder">{t("Sin foto")}</span>}
    </Link>
    <div className="vehicle-body">
      <div className="vehicle-meta"><span>{t(vehicle.category.nombre)}</span>{vehicle.estado && <span className="status">{t(vehicle.estado)}</span>}</div>
      <h3>{name}</h3>
      <p>{vehicle.anio} · {vehicle.branch.nombre}</p>
      <p>{t(fuelLabels[vehicle.tipo_combustible])} · {t(transmissionLabels[vehicle.transmision])}</p>
      <div className="vehicle-bottom">
        <div>{vehicle.tarifa_dia > 0 && <><strong>{formatMoney(vehicle.tarifa_dia)}</strong><small>{t("Por día")}</small></>}</div>
        <Link className="button secondary" href={href}>{t("Ver ficha")}</Link>
      </div>
    </div>
  </article>;
}
