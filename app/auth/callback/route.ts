import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/safe-next";
import { appUrl } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

/**
 * OAuth (GitHub) and magic-link (PKCE) redirect target. Exchanges the one-time
 * code for a session cookie, then sends the user to a sanitised `next` path.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  const base = appUrl();

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL(next, base));
    }
  }

  const login = new URL("/login", base);
  login.searchParams.set(
    "error",
    "That sign-in link is invalid or has expired. Request a new one from the same browser.",
  );
  return NextResponse.redirect(login);
}
