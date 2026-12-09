import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { signOut } from "@/app/login/actions";

/**
 * Protected area. proxy.ts redirects signed-out visitors optimistically;
 * <RequireUser> is the real server-side check. Session reads sit inside
 * <Suspense> so the header shell can prerender (Cache Components).
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4">
          <Link href="/projects" className="font-semibold">
            PerfWatch
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <Suspense
              fallback={<span className="h-8 w-40 animate-pulse rounded bg-muted" aria-hidden />}
            >
              <UserMenu />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 p-4">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
          <RequireUser>{children}</RequireUser>
        </Suspense>
      </main>
    </div>
  );
}

async function RequireUser({ children }: { children: ReactNode }) {
  await requireUser();
  return children;
}

async function UserMenu() {
  const user = await requireUser();
  return (
    <form action={signOut} className="flex items-center gap-2">
      <span className="hidden text-sm text-muted-foreground sm:inline">{user.email}</span>
      <Button type="submit" variant="outline" size="sm">
        Sign out
      </Button>
    </form>
  );
}
