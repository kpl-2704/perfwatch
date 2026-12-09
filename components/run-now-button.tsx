"use client";

import { Loader2, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

const POLL_MS = 10_000;
const MAX_WAIT_MS = 5 * 60_000;

/**
 * "Run now" (PRD §9): starts checks, shows "Checking…", and refreshes the
 * server-rendered page every 10 s for up to 5 minutes, stopping early once
 * every active page/device has a run newer than the start time.
 *
 * `lastRunAts` holds the latest run time (any status) for each active
 * page/device pair, as rendered by the server on each refresh.
 */
export function RunNowButton({
  projectId,
  lastRunAts,
}: {
  projectId: string;
  lastRunAts: (string | null)[];
}) {
  const router = useRouter();
  const [startedAt, setStartedAt] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [starting, setStarting] = useState(false);
  const notified = useRef(false);

  // Everything below is derived from props + startedAt; no state is set in effects.
  const total = lastRunAts.length;
  const done = startedAt
    ? lastRunAts.filter((t) => t !== null && Date.parse(t) >= Date.parse(startedAt)).length
    : 0;
  const finished = startedAt !== null && done >= total;
  const checking = startedAt !== null && !finished && !timedOut;

  // Poll while checking; give up after 5 minutes.
  useEffect(() => {
    if (!checking || !startedAt) return;
    const interval = setInterval(() => router.refresh(), POLL_MS);
    const timeout = setTimeout(
      () => {
        setTimedOut(true);
        toast.info("Still running. Refresh the page later to see the results.");
      },
      Math.max(0, Date.parse(startedAt) + MAX_WAIT_MS - Date.now()),
    );
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [checking, startedAt, router]);

  // Announce completion once per run.
  useEffect(() => {
    if (finished && !notified.current) {
      notified.current = true;
      toast.success("Checks finished");
    }
  }, [finished]);

  async function start() {
    setStarting(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/run`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string; started_at?: string };
      if (res.status !== 202 || !body.started_at) {
        toast.error(body.error ?? "Couldn't start the checks.");
        return;
      }
      notified.current = false;
      setTimedOut(false);
      setStartedAt(body.started_at);
      toast.info(
        `Checking ${total} page/device pair${total === 1 ? "" : "s"}. This takes a minute or two.`,
      );
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Button onClick={start} disabled={starting || checking || total === 0}>
        {starting || checking ? (
          <Loader2 aria-hidden className="animate-spin" />
        ) : (
          <Play aria-hidden />
        )}
        {checking ? "Checking…" : "Run now"}
      </Button>
      <span role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {checking ? `${done} of ${total} done` : ""}
      </span>
    </div>
  );
}
