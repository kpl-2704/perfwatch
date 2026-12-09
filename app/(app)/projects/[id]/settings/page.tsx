import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { getProjectSettings } from "@/lib/data/projects";
import { AlertsForm, DeleteProjectForm, PagesForm, ProjectForm } from "./forms";

export const metadata: Metadata = { title: "Project settings" };

const TIME_ZONES = Intl.supportedValuesOf("timeZone");

export default function SettingsPage(props: PageProps<"/projects/[id]/settings">) {
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <Suspense fallback={<SettingsSkeleton />}>
        <Settings params={props.params} />
      </Suspense>
    </div>
  );
}

async function Settings({ params }: { params: PageProps<"/projects/[id]/settings">["params"] }) {
  const { id } = await params;
  const { project, slackWebhookMasked, pages } = await getProjectSettings(id);

  return (
    <>
      <PageHeader
        breadcrumb={
          <>
            <Link href="/projects">Projects</Link>
            {" / "}
            <Link href={`/projects/${project.id}`}>{project.name}</Link>
          </>
        }
        title="Settings"
      />
      <ProjectForm
        projectId={project.id}
        timeZones={TIME_ZONES}
        defaults={{
          name: project.name,
          site_url: project.site_url,
          check_time: project.check_time,
          timezone: project.timezone,
          github_repo: project.github_repo ?? "",
        }}
      />
      <PagesForm
        projectId={project.id}
        siteUrl={project.site_url}
        defaults={pages.map((p) => ({
          id: p.id,
          url: p.url,
          label: p.label ?? "",
          devices: p.devices,
          active: p.active,
        }))}
      />
      <AlertsForm
        projectId={project.id}
        slackWebhookMasked={slackWebhookMasked}
        alertEmail={project.alert_email ?? ""}
      />
      <DeleteProjectForm projectId={project.id} projectName={project.name} />
    </>
  );
}

function SettingsSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true">
      <span className="sr-only">Loading settings…</span>
      <div className="h-8 w-48 animate-pulse rounded bg-muted" aria-hidden />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-56 animate-pulse rounded-xl bg-muted" aria-hidden />
      ))}
    </div>
  );
}
