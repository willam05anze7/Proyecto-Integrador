"use client";

import Image from "next/image";
import Link from "next/link";
import { fuelLabels } from "../../app/models/demo";
import type { CatalogVehicle } from "../../app/services/catalog.service";
import { formatMoney } from "../../lib/format";
import { usePreferences } from "../layout/preferences";

export function VehicleCard({ vehicle }: { vehicle: CatalogVehicle }) {
  const { t } = usePreferences();
  const name = `${vehicle.model.marca} ${vehicle.model.nombre}`;
  return <article className="vehicle-card">
    <Link href={`/catalogo/${encodeURIComponent(vehicle.placa)}`} className="vehicle-photo" aria-label={name}>
      {vehicle.imagen_url ? <Image src={vehicle.imagen_url} alt={name} fill unoptimized sizes="(max-width: 700px) 100vw, 33vw" />
        : <span className="vehicle-photo-placeholder">{t("Sin foto")}</span>}
    </Link>
    <div className="vehicle-body">
      <div className="vehicle-meta"><span>{t(vehicle.category.nombre)}</span><span className="status">{t(vehicle.estado ?? "No disponible")}</span></div>
      <h3>{name}</h3>
      <p>{vehicle.anio} · {vehicle.branch.nombre}</p>
      {vehicle.combustible && <p>{t(fuelLabels[vehicle.combustible])}</p>}
      <div className="vehicle-bottom">
        <div>{vehicle.rate && <><strong>{formatMoney(vehicle.rate.precio_dia)}</strong><small>{t("Por día")}</small></>}</div>
        <Link className="button secondary" href={`/catalogo/${encodeURIComponent(vehicle.placa)}`}>{t("Ver ficha")}</Link>
      </div>
    </div>
  </article>;
}
