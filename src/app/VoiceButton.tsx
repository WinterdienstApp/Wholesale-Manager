"use client";
/**
 * Sprachauftrag: Spracherkennung des Geräts (Safari/Chrome, Deutsch) -> Text -> Auftragsentwurf.
 * Ohne Spracherkennung: Text tippen oder die Diktiertaste der iPhone-Tastatur nutzen.
 * Gespeichert wird erst im Auftragsformular nach deiner Freigabe.
 */
import { useRef, useState } from "react";
import { btn, input } from "@/lib/ui";

interface Draft {
  intent: string;
  customerId: string | null;
  customerCandidates: { id: string; name: string }[];
  lines: { productId: string; productLabel: string; qty: number; unit: string; priceNet: number | null; discountPct: number | null }[];
  deliveryMethod: string | null;
  deliveryDate: string | null;
  questions: string[];
  priceChange?: { productId: string; priceNet: number };
}
type SR = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

const METHOD: Record<string, string> = { own: "Eigene Lieferung", pickup: "Selbstabholung", carrier: "Spedition" };

export function VoiceButton() {
  const [text, setText] = useState("");
  const [rec, setRec] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [customer, setCustomer] = useState("");
  const [msg, setMsg] = useState("");
  const sr = useRef<SR | null>(null);

  function toggle() {
    if (rec) return sr.current?.stop();
    const W = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) {
      setMsg("Dieses Gerät bietet keine Spracherkennung im Browser. Tippe ins Textfeld und nutze das Mikrofon der Tastatur.");
      return;
    }
    const r = new Ctor();
    r.lang = "de-DE";
    r.interimResults = true;
    r.continuous = true;
    r.onresult = (e) => setText(Array.from(e.results).map((x) => x[0].transcript).join(" "));
    r.onend = () => setRec(false);
    r.onerror = (e) => { setRec(false); setMsg(e.error === "not-allowed" ? "Mikrofon-Zugriff wurde nicht erlaubt." : `Spracherkennung: ${e.error}`); };
    sr.current = r;
    setMsg("");
    setDraft(null);
    r.start();
    setRec(true);
  }

  async function analyse() {
    setMsg("");
    const res = await fetch("/api/sprachauftrag", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const d = (await res.json()) as Draft & { error?: string };
    if (!res.ok) return setMsg(d.error ?? "Fehler");
    setDraft(d);
    setCustomer(d.customerId ?? "");
  }

  function toOrderForm() {
    if (!draft) return;
    if (draft.intent === "letzte_bestellung" && customer) return void (location.href = `/kunden/${customer}`);
    if (draft.intent === "offene_rechnungen" || draft.intent === "gewinn") return void (location.href = `/assistent?frage=${encodeURIComponent(text)}`);
    const e = btoa(unescape(encodeURIComponent(JSON.stringify({ lines: draft.lines.map((l) => ({ productId: l.productId, qty: l.qty, priceNet: l.priceNet, discountPct: l.discountPct })), date: draft.deliveryDate, method: draft.deliveryMethod }))));
    location.href = `/auftraege/neu?kunde=${customer}&entwurf=${encodeURIComponent(e)}`;
  }

  return (
    <div className="w-full space-y-3">
      <div className="flex flex-col items-center gap-2">
        <button onClick={toggle} aria-label={rec ? "Aufnahme beenden" : "Sprachaufnahme starten"}
          className={`h-28 w-28 rounded-full text-5xl text-white shadow-lg transition ${rec ? "animate-pulse bg-red-600" : "bg-cocoa-600 hover:bg-cocoa-800"}`}>
          {rec ? "■" : "🎤"}
        </button>
        <p className="text-center text-xs opacity-70">z. B. „20 Säcke 811 für Café Müller zu 72 Euro, Lieferung morgen“</p>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Bestellung sprechen oder tippen …" className={input} />
      <button onClick={analyse} disabled={!text.trim()} className={btn.primary + " w-full"}>Auswerten</button>
      {msg && <p className="text-sm text-red-700">{msg}</p>}
      {draft && (
        <div className="space-y-2 rounded-xl border border-cocoa-100 p-3 text-sm">
          {draft.customerCandidates.length > 0 || draft.customerId ? (
            <label className="block">Kunde
              <select value={customer} onChange={(e) => setCustomer(e.target.value)} className={input}>
                <option value="">– wählen –</option>
                {draft.customerCandidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          ) : <p>Kunde: nicht erkannt – im nächsten Schritt wählen.</p>}
          <ul>{draft.lines.map((l, i) => <li key={i}><b>{l.qty} {l.unit}</b> {l.productLabel}{l.priceNet != null ? ` · ${l.priceNet.toFixed(2).replace(".", ",")} € netto` : " · Preis wird vorgeschlagen"}{l.discountPct ? ` · ${l.discountPct} % Rabatt` : ""}</li>)}</ul>
          {(draft.deliveryMethod || draft.deliveryDate) && <p>{draft.deliveryMethod ? METHOD[draft.deliveryMethod] : ""}{draft.deliveryDate ? ` · ${new Date(draft.deliveryDate).toLocaleDateString("de-DE")}` : ""}</p>}
          {draft.priceChange && <p>Preisänderung erkannt: bitte im Auftrag oder unter Produkte anpassen.</p>}
          {draft.questions.length > 0 && <ul className="rounded-lg bg-amber-50 p-2 text-amber-900">{draft.questions.map((q, i) => <li key={i}>❓ {q}</li>)}</ul>}
          <button onClick={toOrderForm} className={btn.primary + " w-full"}>Weiter zum Auftrag (prüfen & freigeben)</button>
        </div>
      )}
    </div>
  );
}
