"use client";

import { Check, CircleCheck, CircleMinus, Copy, Loader2, ThumbsDown, ThumbsUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

async function patchRegression(id: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/regressions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(error ?? "Something went wrong");
  }
}

/** Mark fixed / Ignore (PRD §9). Shown only while the regression is open. */
export function RegressionActions({ regressionId }: { regressionId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [which, setWhich] = useState<"fixed" | "ignored" | null>(null);

  function act(status: "fixed" | "ignored") {
    setWhich(status);
    start(async () => {
      try {
        await patchRegression(regressionId, { status });
        toast.success(status === "fixed" ? "Marked as fixed" : "Regression ignored");
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Something went wrong");
      }
    });
  }

  return (
    <>
      <Button onClick={() => act("fixed")} disabled={pending}>
        {pending && which === "fixed" ? (
          <Loader2 aria-hidden className="animate-spin" />
        ) : (
          <CircleCheck aria-hidden />
        )}
        Mark fixed
      </Button>
      <Button variant="outline" onClick={() => act("ignored")} disabled={pending}>
        {pending && which === "ignored" ? (
          <Loader2 aria-hidden className="animate-spin" />
        ) : (
          <CircleMinus aria-hidden />
        )}
        Ignore
      </Button>
    </>
  );
}

/** 👍/👎 on the AI explanation. Clicking the active choice clears it. */
export function AIFeedback({
  regressionId,
  initial,
}: {
  regressionId: string;
  initial: "up" | "down" | null;
}) {
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();

  function choose(next: "up" | "down") {
    const target = value === next ? null : next;
    const previous = value;
    setValue(target);
    start(async () => {
      try {
        await patchRegression(regressionId, { ai_feedback: target });
        if (target) toast.success("Thanks for the feedback");
      } catch (err) {
        setValue(previous);
        toast.error(err instanceof Error ? err.message : "Something went wrong");
      }
    });
  }

  return (
    <div
      role="group"
      aria-label="Was this explanation helpful?"
      className="flex items-center gap-2"
    >
      <span className="text-sm text-muted-foreground">Helpful?</span>
      {(
        [
          ["up", ThumbsUp, "Yes, helpful"],
          ["down", ThumbsDown, "No, not helpful"],
        ] as const
      ).map(([v, Icon, label]) => (
        <Button
          key={v}
          type="button"
          size="icon"
          variant={value === v ? "default" : "outline"}
          aria-pressed={value === v}
          aria-label={label}
          disabled={pending}
          onClick={() => choose(v)}
        >
          <Icon aria-hidden />
        </Button>
      ))}
    </div>
  );
}

/** Copy-to-clipboard for the AI code hint. */
export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cn(className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error("Couldn't copy. Select the code and copy it manually.");
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? "Copied" : "Copy code"}</span>
    </Button>
  );
}
