"use client";

import { forwardRef, useImperativeHandle, useRef, type PointerEvent } from "react";
import { usePreferences } from "../layout/preferences";

export type SignatureHandle = { capture: () => Promise<Blob | undefined>; restore: (file: Blob) => void; clear: () => void };

export const SignaturePad = forwardRef<SignatureHandle, { accept?: string }>(function SignaturePad({ accept = "image/*" }, ref) {
  const { t } = usePreferences();
  const canvas = useRef<HTMLCanvasElement>(null);
  const signing = useRef(false);
  const hasInk = useRef(false);

  useImperativeHandle(ref, () => ({
    capture: () => new Promise((resolve) => {
      if (!canvas.current || !hasInk.current) { resolve(undefined); return; }
      canvas.current.toBlob((blob) => resolve(blob ?? undefined));
    }),
    clear,
    restore: (file) => {
      void createImageBitmap(file).then((bitmap) => {
        const surface = canvas.current;
        if (surface) {
          surface.getContext("2d")?.drawImage(bitmap, 0, 0, surface.width, surface.height);
          hasInk.current = true;
        }
        bitmap.close();
      }).catch(() => undefined);
    },
  }), []);

  function draw(event: PointerEvent<HTMLCanvasElement>, mode: "start" | "move") {
    if (mode === "move" && !signing.current) return;
    const target = event.currentTarget;
    const bounds = target.getBoundingClientRect();
    const horizontal = (event.clientX - bounds.left) * target.width / bounds.width;
    const vertical = (event.clientY - bounds.top) * target.height / bounds.height;
    const ink = target.getContext("2d");
    if (!ink) return;
    if (mode === "start") {
      signing.current = true;
      target.setPointerCapture(event.pointerId);
      ink.beginPath();
      ink.moveTo(horizontal, vertical);
      return;
    }
    ink.strokeStyle = "#21231f";
    ink.lineWidth = 3;
    ink.lineCap = "round";
    ink.lineTo(horizontal, vertical);
    ink.stroke();
    hasInk.current = true;
  }
  function clear() {
    const target = canvas.current;
    if (target) target.getContext("2d")?.clearRect(0, 0, target.width, target.height);
    hasInk.current = false;
  }

  return <div className="stack">
    <span>{t("Firma digital")}</span>
    <canvas className="signature-canvas" ref={canvas} width={640} height={200} aria-label={t("Firma digital")}
      onPointerDown={(event) => draw(event, "start")} onPointerMove={(event) => draw(event, "move")}
      onPointerUp={() => { signing.current = false; }} onPointerCancel={() => { signing.current = false; }} />
    <button type="button" className="button secondary" onClick={clear}>{t("Borrar firma")}</button>
    <label>{t("Adjuntar firma")}<input name="signature-file" type="file" accept={accept} /></label>
  </div>;
});
