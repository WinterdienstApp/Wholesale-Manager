import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { serviceClient } from "@/lib/server";
import { verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, SESSION_DAYS, signJwt } from "@/lib/jwt";
import { Field, btn, ErrorBox } from "@/lib/ui";

// einfache Bremse gegen Passwort-Raten (pro Server-Prozess)
const attempts = new Map<string, { n: number; until: number }>();

async function login(form: FormData) {
  "use server";
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const weiter = String(form.get("weiter") || "/");
  const fail = (m: string) => redirect(`/login?fehler=${encodeURIComponent(m)}&weiter=${encodeURIComponent(weiter)}`);
  const a = attempts.get(email);
  if (a && a.n >= 5 && a.until > Date.now()) fail("Zu viele Versuche – bitte in 10 Minuten erneut versuchen.");
  const db = await serviceClient();
  const { data } = await db.rpc("auth_credentials", { p_email: email });
  const user = (data as { id: string; password_hash: string; active: boolean; full_name: string }[] | null)?.[0];
  const ok = user?.active && (await verifyPassword(String(form.get("password") ?? ""), user.password_hash));
  if (!ok || !user) {
    attempts.set(email, { n: (a?.n ?? 0) + 1, until: Date.now() + 10 * 60_000 });
    fail("Anmeldung fehlgeschlagen – E-Mail oder Passwort prüfen.");
  }
  attempts.delete(email);
  await db.rpc("auth_touch_login", { p_user: user!.id });
  const token = await signJwt({ role: "authenticated", sub: user!.id, name: user!.full_name, exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400 }, process.env.JWT_SECRET ?? "");
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: SESSION_DAYS * 86400 });
  redirect(weiter.startsWith("/") && !weiter.startsWith("//") ? weiter : "/");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ fehler?: string; weiter?: string }> }) {
  const sp = await searchParams;
  return (
    <form action={login} className="mx-auto mt-10 max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-sm dark:bg-cocoa-800">
      <h1 className="text-xl font-semibold">Anmelden</h1>
      <ErrorBox msg={sp.fehler} />
      <input type="hidden" name="weiter" value={sp.weiter ?? "/"} />
      <Field label="E-Mail" name="email" type="email" required autoComplete="email" />
      <Field label="Passwort" name="password" type="password" required autoComplete="current-password" />
      <button className={btn.primary + " w-full"}>Anmelden</button>
    </form>
  );
}
