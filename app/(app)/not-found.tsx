import { SearchX } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";

/** Shown when a project or page doesn't exist or belongs to someone else (RLS). */
export default function AppNotFound() {
  return (
    <EmptyState
      icon={<SearchX />}
      title="Not found"
      description="This project or page doesn't exist, or you don't have access to it."
      action={
        <Link href="/projects" className={buttonVariants()}>
          All projects
        </Link>
      }
    />
  );
}
