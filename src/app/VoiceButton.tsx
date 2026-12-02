"use client";
/**
 * Großer Mikrofon-Button. Nimmt Audio im Browser auf (MediaRecorder) und lädt es zur serverseitigen
 * Auswertung hoch. Die KI-Auswertung (Transkription + Auftragsentwurf) ist noch NICHT angebunden –
 * der Button zeigt das ehrlich an, statt einen Entwurf vorzutäuschen.
 */
import { useRef, useState } from "react";

export function VoiceButton() {
  const [state, setState] = useState<"idle" | "rec" | "sent" | "error">("idle");
  const [msg, setMsg] = useState("");
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);

  async function toggle() {
    if (state === "rec") {
      rec.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => chunks.current.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const body = new FormData();
        body.append("audio", new Blob(chunks.current, { type: r.mimeType }), "memo.webm");
        const res = await fetch("/api/voice", { method: "POST", body });
        const j = await res.json().catch(() => ({}));
        setState(res.ok ? "sent" : "error");
        setMsg(j.message ?? j.error ?? "");
      };
      r.start();
      rec.current = r;
      setState("rec");
    } catch {
      setState("error");
      setMsg("Kein Zugriff auf das Mikrofon.");
    }
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        onClick={toggle}
        aria-label={state === "rec" ? "Aufnahme beenden" : "Sprachaufnahme starten"}
        className={`h-32 w-32 rounded-full text-5xl text-white shadow-lg transition ${state === "rec" ? "animate-pulse bg-red-600" : "bg-cocoa-600 hover:bg-cocoa-800"}`}
      >
        {state === "rec" ? "■" : "🎤"}
      </button>
      {msg && <p className="max-w-sm text-center text-sm">{msg}</p>}
    </div>
  );
}
