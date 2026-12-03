"use client";
export function PrintButton() {
  return <button onClick={() => window.print()} className="rounded-lg bg-black px-4 py-2 text-white">Drucken / als PDF sichern</button>;
}
