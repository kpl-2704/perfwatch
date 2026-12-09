import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { NewProjectForm } from "./new-project-form";

export const metadata: Metadata = { title: "Add a site" };

// Computed on the server and passed down so server and client render the
// same list (Intl data can differ between Node and the browser).
const TIME_ZONES = Intl.supportedValuesOf("timeZone");

export default function NewProjectPage() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6">
      <PageHeader
        breadcrumb={<Link href="/projects">Projects</Link>}
        title="Add a site"
        description="PerfWatch checks these pages with Google PageSpeed Insights every day."
      />
      <NewProjectForm timeZones={TIME_ZONES} />
    </div>
  );
}
