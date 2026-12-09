import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/auth/safe-next";
import { signInWithGitHub } from "./actions";
import { MagicLinkForm } from "./magic-link-form";
import { Button } from "@/components/ui/button";
import { GitHubIcon } from "@/components/github-icon";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-xl font-semibold">Sign in to PerfWatch</h1>
          </CardTitle>
          <CardDescription>Use GitHub or get a one-time link by email.</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<div className="h-48" aria-hidden />}>
            <LoginForms searchParams={props.searchParams} />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  );
}

async function LoginForms({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const next = safeNextPath(first(params.next));
  const error = first(params.error);

  return (
    <div className="grid gap-4">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 p-3 text-sm text-destructive"
        >
          {error.slice(0, 200)}
        </p>
      )}
      <form action={signInWithGitHub}>
        <input type="hidden" name="next" value={next} />
        <Button type="submit" className="w-full">
          <GitHubIcon aria-hidden />
          Continue with GitHub
        </Button>
      </form>
      <div className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      <MagicLinkForm next={next} />
    </div>
  );
}
