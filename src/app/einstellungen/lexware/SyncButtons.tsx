"use client";
import { useState } from "react";
import { btn } from "@/lib/ui";

type Report = { imported: number; linked: number; updatedLocal: number; pushedNew: number; pushedUpdates: number; conflicts: unknown[]; review: unknown[]; errors: { message: string }[]; readOnly: string[]; error?: string };

export function SyncButtons() {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  async function sync(initial = false) {
    setBusy(true);
    const res = await fetch(`/api/lexware/sync${initial ? "?initial=1" : ""}`, { method: "POST" });
    setReport(await res.json());
    setBusy(false);
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => sync(false)} className={btn.primary}>{busy ? "Synchronisiere …" : "Jetzt mit Lexware synchronisieren"}</button>
        <button disabled={busy} onClick={() => sync(true)} className={btn.secondary}>Erstimport starten</button>
      </div>
      {report && (
        <div className="rounded-xl border border-cocoa-100 p-3 text-sm">
          {report.error ? <p className="text-red-600">{report.error}</p> : (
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
