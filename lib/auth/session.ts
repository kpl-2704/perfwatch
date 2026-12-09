import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export type CurrentUser = {
  id: string;
  email: string | null;
};

/**
 * Data Access Layer entry point: returns the signed-in user or redirects to
 * /login. Must be called inside a <Suspense> boundary (it reads cookies).
 *
 * getClaims() verifies the access token's signature: locally against the
 * project's published signing keys (asymmetric JWT keys, the Supabase default
 * for new projects), or via the Auth server for legacy shared-secret keys.
 * Either way a forged or expired cookie is rejected, so this is a safe
 * authorization check, without a network round trip on every page.
 */
export const requireUser = cache(async (): Promise<CurrentUser> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (error || !sub) {
    redirect("/login");
  }
  const email = data.claims.email;
  return { id: sub, email: typeof email === "string" ? email : null };
});
