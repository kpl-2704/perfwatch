"use client";

import { useActionState } from "react";
import { Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sendMagicLink, type MagicLinkState } from "./actions";

const initial: MagicLinkState = { status: "idle" };

export function MagicLinkForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(sendMagicLink, initial);

  if (state.status === "sent") {
    return (
      <div role="status" className="flex items-start gap-3 rounded-lg border p-4 text-sm">
        <MailCheck aria-hidden className="mt-0.5 size-5 shrink-0" />
        <p>
          Check <strong>{state.email}</strong> for a sign-in link. Open it in this browser.
        </p>
      </div>
    );
  }

  const errorId = "magic-link-error";
  return (
    <form action={action} className="grid gap-3" noValidate>
      <input type="hidden" name="next" value={next} />
      <div className="grid gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          aria-invalid={state.status === "error" || undefined}
          aria-describedby={state.status === "error" ? errorId : undefined}
        />
      </div>
      {state.status === "error" && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
      <Button type="submit" variant="outline" disabled={pending}>
        {pending && <Loader2 aria-hidden className="animate-spin" />}
        {pending ? "Sending…" : "Email me a sign-in link"}
      </Button>
    </form>
  );
}
