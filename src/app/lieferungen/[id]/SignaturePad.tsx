"use client";
import { useEffect, useRef, useState } from "react";

/** Unterschriftenfeld (Finger/Stift) – schreibt ein PNG als Data-URL in ein verstecktes Formularfeld */
export function SignaturePad({ name }: { name: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [value, setValue] = useState("");
  const drawing = useRef(false);

  useEffect(() => {
    const c = ref.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  return (
    <div className="space-y-1">
      <canvas
        ref={ref}
        className="h-40 w-full touch-none rounded-lg border-2 border-dashed border-cocoa-100 bg-white"
        onPointerDown={(e) => { drawing.current = true; const ctx = ref.current!.getContext("2d")!; ctx.beginPath(); ctx.moveTo(...pos(e)); }}
        onPointerMove={(e) => { if (!drawing.current) return; const ctx = ref.current!.getContext("2d")!; ctx.lineTo(...pos(e)); ctx.stroke(); }}
        onPointerUp={() => { drawing.current = false; setValue(ref.current!.toDataURL("image/png")); }}
      />
      <input type="hidden" name={name} value={value} />
      <button type="button" className="text-xs underline" onClick={() => { const c = ref.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); setValue(""); }}>Unterschrift löschen</button>
    </div>
  );
}
