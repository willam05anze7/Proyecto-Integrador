"use client";

import { AuthApiError } from "../../app/services/auth.service";
import { usePreferences } from "../layout/preferences";

export function ResourceState({ failed, failure, retry }: {
  failed: boolean; failure?: { reason: unknown }; retry: () => void;
}) {
  const { t } = usePreferences();
  const message = failure?.reason instanceof AuthApiError ? failure.reason.message : t("No se pudo cargar.");
  return failed ? <div role="alert" className="notice error"><p>{message}</p><button type="button" className="button secondary" onClick={retry}>{t("Reintentar")}</button></div>
    : <p role="status">{t("Cargando…")}</p>;
}
