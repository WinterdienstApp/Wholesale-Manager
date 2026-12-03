/** Dateiablage auf dem Server (Unterschriften, Liefernachweise, Dokumente). Volume: FILE_STORAGE_DIR */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";

const root = () => process.env.FILE_STORAGE_DIR ?? join(process.cwd(), ".dateien");

function safePath(rel: string) {
  const p = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  if (p.startsWith("/") || p.includes("..")) throw new Error("Ungültiger Dateipfad");
  return join(root(), p);
}

export async function saveFile(rel: string, data: Buffer) {
  const p = safePath(rel);
  await mkdir(dirname(p), { recursive: true });
  await writeFile(p, data);
  return rel;
}

export async function loadFile(rel: string) {
  return readFile(safePath(rel));
}
