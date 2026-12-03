import { redirect } from "next/navigation";
import { userClient } from "@/lib/server";
import { Field, btn, ErrorBox } from "@/lib/ui";

async function login(form: FormData) {
  "use server";
  const db = await userClient();
  const { error } = await db.auth.signInWithPassword({ email: String(form.get("email")), password: String(form.get("password")) });
  const weiter = String(form.get("weiter") || "/");
  if (error) redirect(`/login?fehler=${encodeURIComponent("Anmeldung fehlgeschlagen – E-Mail oder Passwort prüfen.")}&weiter=${encodeURIComponent(weiter)}`);
  redirect(weiter.startsWith("/") ? weiter : "/");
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
