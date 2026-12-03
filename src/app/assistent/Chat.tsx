"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { btn, input } from "@/lib/ui";

interface Msg { role: "du" | "ki"; text: string; details?: string[]; basis?: string; link?: { href: string; label: string } }
type SR = { lang: string; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null };

export function Chat({ examples, initial }: { examples: string[]; initial?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  async function ask(frage: string) {
    if (!frage.trim()) return;
    setMsgs((m) => [...m, { role: "du", text: frage }]);
    setQ("");
    setBusy(true);
    const r = await fetch("/api/assistent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ frage }) }).then((x) => x.json());
    setMsgs((m) => [...m, { role: "ki", text: r.text ?? r.error, details: r.details, basis: r.basis, link: r.link }]);
    setBusy(false);
  }
  useEffect(() => { if (initial) ask(initial); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [msgs]);

  function speak() {
    const W = window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR };
    const C = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!C) return alert("Keine Spracherkennung im Browser – bitte die Diktiertaste der Tastatur nutzen.");
    const r = new C();
    r.lang = "de-DE";
    r.onresult = (e) => { const t = e.results[0][0].transcript; setQ(t); ask(t); };
    r.onend = () => setRec(false);
    setRec(true);
    r.start();
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {examples.map((e) => <button key={e} onClick={() => ask(e)} className="rounded-full border border-cocoa-100 px-3 py-1 text-xs hover:bg-cocoa-50 dark:hover:bg-cocoa-800">{e}</button>)}
      </div>
      <div className="space-y-2">
        {msgs.map((m, i) => (
          <div key={i} className={`rounded-xl p-3 text-sm ${m.role === "du" ? "ml-10 bg-cocoa-600 text-white" : "mr-6 bg-white shadow-sm dark:bg-cocoa-800"}`}>
            <p className="font-medium">{m.text}</p>
            {m.details && m.details.length > 0 && <ul className="mt-1 list-disc pl-5">{m.details.map((d, j) => <li key={j}>{d}</li>)}</ul>}
            {m.basis && <p className="mt-2 text-xs opacity-60">Rechenweg: {m.basis}</p>}
            {m.link && <Link href={m.link.href} className="mt-1 inline-block text-xs underline">{m.link.label} öffnen</Link>}
          </div>
        ))}
        {busy && <p className="text-sm opacity-60">rechne …</p>}
        <div ref={end} />
      </div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Frage stellen …" className={input} />
        <button type="button" onClick={speak} className={btn.secondary} aria-label="Frage sprechen">{rec ? "■" : "🎤"}</button>
        <button className={btn.primary}>Fragen</button>
      </form>
    </div>
  );
}
