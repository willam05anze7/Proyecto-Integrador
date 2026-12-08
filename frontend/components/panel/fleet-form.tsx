"use client";

import { useState, type FormEvent } from "react";
import { fuelLabels, transmissionLabels, type FuelType, type Transmission, type VehicleRecord } from "../../app/models/demo";
import { getFleetOptions, storeVehicle } from "../../app/services/panel.service";
import { usePreferences } from "../layout/preferences";

const statuses = ["disponible", "alquilado", "en limpieza", "en taller", "en traslado"];
const fields = [
  ["anio", "Año"], ["kilometraje_actual", "Kilometraje"], ["monto_garantia", "Garantía"],
  ["tarifa_dia", "Tarifa por día"], ["tarifa_semana", "Tarifa por semana"], ["tarifa_mes", "Tarifa por mes"],
] as const;
const textFields = [["color", "Color"], ["sector_estacionamiento", "Sector de estacionamiento"]] as const;

function numberField(data: FormData, key: string, fallback = 0) {
  const value = Number(data.get(key));
  return Number.isFinite(value) ? value : fallback;
}

export function FleetForm({ vehicle, finish }: { vehicle?: VehicleRecord; finish: () => void }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { branches, categories, models } = getFleetOptions();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const photo = data.get("photo");
      if (photo instanceof File && photo.size > 2_000_000) throw new Error("photoTooLarge");
      const image = photo instanceof File && photo.size ? await readPhoto(photo) : vehicle?.imagen_url ?? null;
      await storeVehicle({
        ...vehicle,
        placa: String(data.get("placa")).trim().toUpperCase(),
        anio: numberField(data, "anio"),
        kilometraje_actual: numberField(data, "kilometraje_actual"),
        monto_garantia: numberField(data, "monto_garantia"),
        tarifa_dia: numberField(data, "tarifa_dia"),
        tarifa_semana: numberField(data, "tarifa_semana"),
        tarifa_mes: numberField(data, "tarifa_mes"),
        color: String(data.get("color") ?? "").trim() || null,
        tipo_combustible: (data.get("fuel") || "gasolina") as FuelType,
        transmision: (data.get("transmission") || "manual") as Transmission,
        sector_estacionamiento: String(data.get("sector_estacionamiento") ?? "").trim() || null,
        estado: String(data.get("status")),
        id_modelo: Number(data.get("model")),
        id_categoria: Number(data.get("category")),
        id_sucursal: Number(data.get("branch")),
        imagen_url: image,
      }, vehicle ? "edit" : "create");
      finish();
    } catch (reason) { setMessage(error(reason)); }
    finally { setBusy(false); }
  }

  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t(vehicle ? "Editar vehículo" : "Registrar vehículo")}</h2>
    <div className="field-grid">
      <label>{t("Placa")}<input name="placa" defaultValue={vehicle?.placa} readOnly={Boolean(vehicle)} minLength={3} maxLength={16} required /></label>
      <label>{t("Marca y modelo")}<select name="model" defaultValue={vehicle?.id_modelo}>{models.map((item) => <option key={item.id_modelo} value={item.id_modelo}>{item.marca} {item.nombre_modelo}</option>)}</select></label>
      <label>{t("Sucursal")}<select name="branch" defaultValue={vehicle?.id_sucursal}>{branches.map((item) => <option key={item.id_sucursal} value={item.id_sucursal}>{item.nombre}</option>)}</select></label>
      <label>{t("Categoría")}<select name="category" defaultValue={vehicle?.id_categoria}>{categories.map((item) => <option key={item.id_categoria} value={item.id_categoria}>{t(item.nombre)}</option>)}</select></label>
      {fields.map(([key, label]) => <label key={key}>{t(label)}<input name={key} type="number" min="0" step={key.startsWith("tarifa") || key === "monto_garantia" ? "0.01" : "1"} defaultValue={vehicle?.[key]} required /></label>)}
      {textFields.map(([key, label]) => <label key={key}>{t(label)}<input name={key} defaultValue={vehicle?.[key] ?? ""} /></label>)}
      <label>{t("Tipo de combustible")}<select name="fuel" defaultValue={vehicle?.tipo_combustible ?? "gasolina"}>
        {Object.entries(fuelLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      <label>{t("Transmisión")}<select name="transmission" defaultValue={vehicle?.transmision ?? "manual"}>
        {Object.entries(transmissionLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      <label>{t("Estado")}<select name="status" defaultValue={vehicle?.estado}>{statuses.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></label>
      <label>{t("Fotos")}<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
    </div>
    {message && <p className="error" role="alert">{message}</p>}
    <button className="button" disabled={busy}>{t(message ? "Reintentar" : "Guardar")}</button>
  </form>;
}

function readPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("invalidPhoto"));
    reader.onerror = () => reject(new Error("invalidPhoto"));
    reader.readAsDataURL(file);
  });
}
