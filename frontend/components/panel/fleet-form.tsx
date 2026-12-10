"use client";

import { useCallback, useState, type FormEvent } from "react";
import { fuelLabels, transmissionLabels, type FuelType, type Transmission, type VehicleRecord } from "../../app/models/demo";
import { getFleetOptions, storeVehicle } from "../../app/services/panel.service";
import { AuthApiError } from "../../app/services/auth.service";
import { USE_MOCKS } from "../../app/services/catalog.service";
import { getRemoteFleetOptions, getVehicleSurcharges, uploadVehicleImage } from "../../app/services/vehicle.service";
import type { VehicleSurcharges } from "../../app/models/vehicle";
import { useResource } from "../ui/use-resource";
import { ResourceState } from "../ui/resource-state";
import { usePreferences } from "../layout/preferences";

const statuses = ["disponible", "alquilado", "en limpieza", "en taller", "en traslado"];
const fields = [
  ["anio", "Año"], ["kilometraje_actual", "Kilometraje"], ["monto_garantia", "Garantía"],
  ["tarifa_dia", "Tarifa por día"], ["tarifa_semana", "Tarifa por semana"], ["tarifa_mes", "Tarifa por mes"],
] as const;
const textFields = [["color", "Color"], ["sector_estacionamiento", "Sector de estacionamiento"]] as const;
const loadOptions = async () => USE_MOCKS ? getFleetOptions() : getRemoteFleetOptions();
const surchargeFields = [
  ["recargo_diario_joven", "Recargo diario por conductor joven (21 a 24 años)", "0.01"],
  ["cargo_llenado", "Cargo fijo por servicio de llenado", "0.01"],
  ["recargo_atraso_hora", "Recargo por hora de atraso (después de 1 hora de tolerancia)", "0.01"],
  ["horas_atraso_dia_completo", "Horas de atraso para cobrar un día completo", "1"],
] as const;

function surchargesFrom(data: FormData): VehicleSurcharges {
  const text = (key: string) => String(data.get(key) ?? "").trim();
  return {
    recargo_diario_joven: text("recargo_diario_joven"), cargo_llenado: text("cargo_llenado"),
    recargo_atraso_hora: text("recargo_atraso_hora"), horas_atraso_dia_completo: Number(text("horas_atraso_dia_completo")),
  };
}

function numberField(data: FormData, key: string, fallback = 0) {
  const value = Number(data.get(key));
  return Number.isFinite(value) ? value : fallback;
}

export function FleetForm({ vehicle, finish }: { vehicle?: VehicleRecord; finish: () => void }) {
  const { t, error } = usePreferences();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const options = useResource(loadOptions);
  const vehicleId = vehicle?.id_vehiculo;
  const loadSurcharges = useCallback(
    async () => USE_MOCKS || vehicleId === undefined ? null : getVehicleSurcharges(vehicleId), [vehicleId]);
  const current = useResource(loadSurcharges);
  const [savedId, setSavedId] = useState<number>();
  if (!options.value || options.failed) return <ResourceState {...options} />;
  if (current.failed || current.value === undefined) return <ResourceState {...current} />;
  const surcharges = current.value;
  const { branches, categories, models } = options.value;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const photo = data.get("photo");
      if (photo instanceof File && photo.size > (USE_MOCKS ? 2_000_000 : 5 * 1024 * 1024)) throw new Error("photoTooLarge");
      const image = USE_MOCKS && photo instanceof File && photo.size ? await readPhoto(photo) : vehicle?.imagen_url ?? null;
      const persisted = savedId ? undefined : await storeVehicle({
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
        estado: USE_MOCKS ? String(data.get("status")) : vehicle?.estado ?? "disponible",
        id_modelo: Number(data.get("model")),
        id_categoria: Number(data.get("category")),
        id_sucursal: !USE_MOCKS && vehicle ? vehicle.id_sucursal : Number(data.get("branch")),
        imagen_url: image,
        ...(USE_MOCKS ? {} : { recargos: surchargesFrom(data) }),
      }, vehicle ? "edit" : "create");
      if (!USE_MOCKS && photo instanceof File && photo.size) {
        const id = persisted?.id_vehiculo ?? savedId;
        if (!id) throw new Error("unavailable");
        setSavedId(id);
        try { await uploadVehicleImage(id, photo); }
        catch (reason) {
          const detail = reason instanceof AuthApiError ? t(reason.message) : error(reason);
          setMessage(`${t("Vehículo guardado. La foto sigue pendiente.")} ${detail}`);
          return;
        }
      }
      finish();
    } catch (reason) { setMessage(reason instanceof AuthApiError ? t(reason.message) : error(reason)); }
    finally { setBusy(false); }
  }

  return <form className="panel-card stack" onSubmit={(event) => void submit(event)}>
    <h2>{t(vehicle ? "Editar vehículo" : "Registrar vehículo")}</h2>
    <fieldset className="field-grid" disabled={Boolean(savedId)}>
      <label>{t("Placa")}<input name="placa" defaultValue={vehicle?.placa} readOnly={Boolean(vehicle)} minLength={3} maxLength={16} required /></label>
      <label>{t("Marca y modelo")}<select name="model" defaultValue={vehicle?.id_modelo}>{models.map((item) => <option key={item.id_modelo} value={item.id_modelo}>{item.marca} {item.nombre_modelo}</option>)}</select></label>
      <label>{t("Sucursal")}<select name="branch" defaultValue={vehicle?.id_sucursal} disabled={!USE_MOCKS && Boolean(vehicle)}>{branches.map((item) => <option key={item.id_sucursal} value={item.id_sucursal}>{item.nombre}</option>)}</select></label>
      <label>{t("Categoría")}<select name="category" defaultValue={vehicle?.id_categoria}>{categories.map((item) => <option key={item.id_categoria} value={item.id_categoria}>{t(item.nombre)}</option>)}</select></label>
      {fields.map(([key, label]) => <label key={key}>{t(label)}<input name={key} type="number" min="0" step={key.startsWith("tarifa") || key === "monto_garantia" ? "0.01" : "1"} defaultValue={vehicle?.[key]} required /></label>)}
      {textFields.map(([key, label]) => <label key={key}>{t(label)}<input name={key} defaultValue={vehicle?.[key] ?? ""} /></label>)}
      <label>{t("Tipo de combustible")}<select name="fuel" defaultValue={vehicle?.tipo_combustible ?? "gasolina"}>
        {Object.entries(fuelLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      <label>{t("Transmisión")}<select name="transmission" defaultValue={vehicle?.transmision ?? "manual"}>
        {Object.entries(transmissionLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></label>
      {USE_MOCKS && <label>{t("Estado")}<select name="status" defaultValue={vehicle?.estado}>{statuses.map((item) => <option key={item} value={item}>{t(item)}</option>)}</select></label>}
    </fieldset>
    {!USE_MOCKS && <fieldset className="field-grid" disabled={Boolean(savedId)}>
      <legend>{t("Recargos definidos por el dueño")}</legend>
      {surchargeFields.map(([key, label, step]) => <label key={key}>{t(label)}
        <input name={key} type="number" min={key === "horas_atraso_dia_completo" ? 2 : 0}
          max={key === "horas_atraso_dia_completo" ? 24 : 99999999.99} step={step}
          defaultValue={surcharges?.[key] ?? (key === "horas_atraso_dia_completo" ? undefined : "")} required /></label>)}
      {surcharges && <p className="muted">{t("Versión vigente")} {surcharges.version}. {t("Los cambios se aplican a nuevas cotizaciones; las reservas existentes conservan sus importes.")}</p>}
    </fieldset>}
    <label>{t("Fotos")}<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" /></label>
    {message && <p className="error" role="alert">{message}</p>}
    <button className="button" disabled={busy || !branches.length || !categories.length || !models.length}>{t(message ? "Reintentar" : "Guardar")}</button>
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
