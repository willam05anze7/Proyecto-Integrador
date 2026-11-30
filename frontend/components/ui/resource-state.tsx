"use client";

import { usePreferences } from "../layout/preferences";

export function ResourceState({ failed, retry }: { failed: boolean; retry: () => void }) {
  const { t } = usePreferences();
  return failed ? <div role="alert" className="notice error"><p>{t("No se pudo cargar.")}</p><button className="button secondary" onClick={retry}>{t("Reintentar")}</button></div>
    : <p role="status">{t("Cargando…")}</p>;
}
