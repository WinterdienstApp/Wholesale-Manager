"use client";
import { useState } from "react";

type Report = { imported: number; linked: number; updatedLocal: number; pushedNew: number; pushedUpdates: number; conflicts: unknown[]; review: unknown[]; errors: { message: string }[]; readOnly: string[]; error?: string };

export default function LexwareSettings() {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);

  async function sync(initial = false) {
    setBusy(true);
    const res = await fetch(`/api/lexware/sync${initial ? "?initial=1" : ""}`, { method: "POST" });
    setReport(await res.json());
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Lexware Office</h1>
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => sync(false)} className="rounded-lg bg-cocoa-600 px-4 py-3 font-medium text-white disabled:opacity-50">
          {busy ? "Synchronisiere …" : "Jetzt mit Lexware synchronisieren"}
        </button>
        <button disabled={busy} onClick={() => sync(true)} className="rounded-lg border px-4 py-3">Erstimport starten</button>
      </div>
      {report && (
        <div className="rounded-xl bg-white p-4 text-sm shadow-sm dark:bg-cocoa-800">
          {report.error ? (
            <p className="text-red-600">{report.error}</p>
          ) : (
            <ul className="space-y-1">
              <li>Neu aus Lexware übernommen: {report.imported}</li>
              <li>Mit bestehenden Kunden verknüpft: {report.linked}</li>
              <li>In der App aktualisiert: {report.updatedLocal}</li>
              <li>Neu in Lexware angelegt: {report.pushedNew}</li>
              <li>In Lexware aktualisiert: {report.pushedUpdates}</li>
              <li>Konflikte (Entscheidung nötig): {report.conflicts.length}</li>
              <li>Mögliche Dubletten zur Prüfung: {report.review.length}</li>
              <li>Nur in Lexware änderbar: {report.readOnly.length}</li>
              <li>Fehler: {report.errors.length}</li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
