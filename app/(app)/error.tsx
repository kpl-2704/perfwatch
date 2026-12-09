"use client"; // Error boundaries must be Client Components

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect } from "react";
import { Button, buttonVariants } from "@/components/ui/button";

/** Error state for every page in the signed-in area (PRD §9). */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border p-10 text-center"
    >
      <TriangleAlert aria-hidden className="size-8 text-destructive" />
      <h1 className="text-lg font-semibold">Something went wrong loading this page</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        It may be a temporary problem with the database connection. Try again, or go back to your
        projects.
      </p>
      <div className="flex gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw aria-hidden />
          Try again
        </Button>
        <Link href="/projects" className={buttonVariants({ variant: "outline" })}>
          All projects
        </Link>
      </div>
    </div>
  );
}
