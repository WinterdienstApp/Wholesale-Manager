/** Kleine, einheitliche Bausteine für alle Seiten (Server- und Client-tauglich). */
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

export const btn = {
  primary: "inline-flex items-center justify-center rounded-lg bg-cocoa-600 px-4 py-2.5 font-medium text-white hover:bg-cocoa-800 disabled:opacity-40",
  secondary: "inline-flex items-center justify-center rounded-lg border border-cocoa-100 bg-white px-4 py-2.5 font-medium text-cocoa-900 hover:bg-cocoa-50 dark:border-cocoa-800 dark:bg-cocoa-800 dark:text-cocoa-50",
  danger: "inline-flex items-center justify-center rounded-lg border border-red-300 px-4 py-2.5 font-medium text-red-700 hover:bg-red-50",
};
export const input = "w-full rounded-lg border border-cocoa-100 bg-white px-3 py-2.5 text-cocoa-900 focus:outline-none focus:ring-2 focus:ring-gold";

export function Field({ label, hint, ...p }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input {...p} className={input} />
      {hint && <span className="mt-1 block text-xs opacity-60">{hint}</span>}
    </label>
  );
}

export function Select({ label, children, ...p }: { label: string; children: ReactNode } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <select {...p} className={input}>{children}</select>
    </label>
  );
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-cocoa-800">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold">{children}</h1>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function ErrorBox({ msg }: { msg?: string | null }) {
  if (!msg) return null;
  return <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{msg}</p>;
}
export function InfoBox({ msg }: { msg?: string | null }) {
  if (!msg) return null;
  return <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{msg}</p>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "ok" | "bad" }) {
  const c = { neutral: "bg-cocoa-100 text-cocoa-800", warn: "bg-amber-100 text-amber-900", ok: "bg-emerald-100 text-emerald-900", bad: "bg-red-100 text-red-900" }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${c}`}>{children}</span>;
}

const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
export const money = (v: number | string | null | undefined) => (v == null || v === "" ? "–" : eur.format(Number(v)));
export const num = (v: number | string | null | undefined, d = 0) => (v == null ? "–" : new Intl.NumberFormat("de-DE", { maximumFractionDigits: d }).format(Number(v)));
export const date = (v: string | null | undefined) => (v ? new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" }).format(new Date(v)) : "–");
export const dateTime = (v: string | null | undefined) => (v ? new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" }).format(new Date(v)) : "–");

export const ORDER_STATUS: Record<string, string> = {
  anfrage: "Anfrage", entwurf: "Entwurf", bestaetigt: "Bestätigt", in_vorbereitung: "In Vorbereitung", teilweise_geliefert: "Teilweise geliefert",
  versandbereit: "Versandbereit", ausgeliefert: "Ausgeliefert", abgeschlossen: "Abgeschlossen", storniert: "Storniert",
};
export const DELIVERY_METHOD: Record<string, string> = { own: "Eigene Auslieferung", pickup: "Selbstabholung", carrier: "Spedition" };
