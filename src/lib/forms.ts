import { redirect } from "next/navigation";

/** Formularwert als Zahl (deutsches Komma erlaubt); leer -> null */
export function numOrNull(v: FormDataEntryValue | null): number | null {
  let s = String(v ?? "").trim();
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", "."); // 1.234,56 -> 1234.56
  if (s === "") return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`„${v}“ ist keine gültige Zahl`);
  return n;
}
export const str = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
};

/** Fehler als Hinweis auf die Seite zurückgeben */
export function backWithError(path: string, e: unknown): never {
  const msg = typeof e === "string" ? e : (e as { message?: string })?.message ?? "Unbekannter Fehler";
  redirect(`${path}${path.includes("?") ? "&" : "?"}fehler=${encodeURIComponent(msg)}`);
}
export function backWithInfo(path: string, msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}info=${encodeURIComponent(msg)}`);
}
