"use client";

import { useEffect, useState } from "react";
import { getDraft } from "../../app/services/drafts.service";
import { usePreferences } from "../layout/preferences";

export function EvidenceFiles({ draftKey }: { draftKey: string }) {
  const { t } = usePreferences();
  const [files, setFiles] = useState<{ name: string; url: string }[]>();
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");

  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    const urls: string[] = [];
    void getDraft(draftKey).then((entries) => {
      if (!active) return;
      const attachments = entries.flatMap(([, item]) => {
        if (!(item instanceof File)) return [];
        const url = URL.createObjectURL(item);
        urls.push(url);
        return [{ name: item.name, url }];
      });
      setFiles(attachments);
    }).catch(() => { if (active) setStatus("error"); });
    return () => {
      active = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [draftKey, status]);

  if (files) return files.length ? <ul className="evidence-list">{files.map((file) => <li key={file.url}>
    <a href={file.url} download={file.name}>{file.name}</a>
  </li>)}</ul> : <p className="muted">{t("Sin evidencia guardada.")}</p>;
  return <button type="button" className="button secondary" disabled={status === "loading"} onClick={() => setStatus("loading")}>
    {t(status === "error" ? "Reintentar" : status === "loading" ? "Cargando…" : "Ver evidencia")}
  </button>;
}
