import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifyJwt } from "@/lib/jwt";

const PUBLIC = ["/login", "/einrichtung", "/gesund", "/api/lexware/webhook", "/api/whatsapp", "/manifest.webmanifest"];

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (PUBLIC.some((p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"))) return NextResponse.next();
  const claims = await verifyJwt(req.cookies.get(SESSION_COOKIE)?.value, process.env.JWT_SECRET ?? "");
  if (!claims?.sub) {
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Nicht angemeldet" }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?weiter=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/).*)"] };
