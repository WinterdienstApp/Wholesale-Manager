/** Einmalige Einrichtung: Inhaber-Konto mit dem Code aus dem Server-Anlegen-Lauf erstellen */
import { redirect } from "next/navigation";
import { serviceClient } from "@/lib/server";
import { hashPassword } from "@/lib/password";
import { Card, ErrorBox, Field, btn } from "@/lib/ui";

async function setup(f: FormData) {
  "use server";
  const code = String(f.get("code") ?? "");
  const back = (m: string) => redirect(`/einrichtung?code=${encodeURIComponent(code)}&fehler=${encodeURIComponent(m)}`);
  const pw = String(f.get("password") ?? "");
  if (pw !== String(f.get("password2") ?? "")) back("Die Passwörter stimmen nicht überein.");
  let hash = "";
  try {
    hash = await hashPassword(pw);
  } catch (e) {
    back((e as Error).message);
  }
  const { error } = await (await serviceClient()).rpc("auth_setup_owner", { p_code: code, p_email: String(f.get("email") ?? ""), p_password_hash: hash, p_name: String(f.get("name") ?? "") });
  if (error) back(error.message);
  redirect("/login?weiter=/");
}

export default async function Einrichtung({ searchParams }: { searchParams: Promise<{ code?: string; fehler?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="mx-auto mt-10 max-w-md">
      <Card title="Inhaber-Konto anlegen">
        <form action={setup} className="space-y-3">
          <ErrorBox msg={sp.fehler} />
          <input type="hidden" name="code" value={sp.code ?? ""} />
          <Field label="Name" name="name" required defaultValue="Mehmet Candar" />
          <Field label="E-Mail" name="email" type="email" required />
          <Field label="Passwort (mind. 10 Zeichen)" name="password" type="password" required minLength={10} />
          <Field label="Passwort wiederholen" name="password2" type="password" required minLength={10} />
          <button className={btn.primary + " w-full"}>Konto anlegen</button>
        </form>
      </Card>
    </div>
  );
}
