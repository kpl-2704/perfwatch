"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import {
  useFieldArray,
  useForm,
  useWatch,
  type FieldValues,
  type Path,
  type UseFormSetError,
} from "react-hook-form";
import { toast } from "sonner";
import { FormField, checkboxClassName, selectClassName } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action-result";
import {
  DEVICES,
  alertSettingsSchema,
  pagesFormSchema,
  projectSettingsSchema,
  type AlertSettingsInput,
  type AlertSettingsOutput,
  type PagesFormInput,
  type PagesFormOutput,
  type ProjectSettingsInput,
  type ProjectSettingsOutput,
} from "@/lib/schemas/project";
import { deleteProject, savePages, updateAlerts, updateProject } from "../../actions";

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Desktop" } as const;

function Section({
  id,
  title,
  description,
  children,
  tone,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  tone?: "danger";
}) {
  return (
    <section
      aria-labelledby={id}
      className={`grid gap-4 rounded-xl border p-4 ${tone === "danger" ? "border-destructive/50" : ""}`}
    >
      <div>
        <h2 id={id} className="font-semibold">
          {title}
        </h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function applyResult<T extends FieldValues>(
  res: ActionResult,
  setError: UseFormSetError<T>,
  onOk: () => void,
) {
  if (res.ok) return onOk();
  for (const [path, message] of Object.entries(res.fieldErrors ?? {})) {
    setError(path as Path<T>, { message });
  }
  toast.error(res.error ?? "Please fix the highlighted fields.");
}

function SaveButton({ pending, label = "Save" }: { pending: boolean; label?: string }) {
  return (
    <div className="flex justify-end">
      <Button type="submit" disabled={pending}>
        {pending && <Loader2 aria-hidden className="animate-spin" />}
        {pending ? "Saving…" : label}
      </Button>
    </div>
  );
}

// ------------------------------------------------------------------ project + schedule

export function ProjectForm({
  projectId,
  defaults,
  timeZones,
}: {
  projectId: string;
  defaults: ProjectSettingsInput;
  timeZones: string[];
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ProjectSettingsInput, unknown, ProjectSettingsOutput>({
    resolver: zodResolver(projectSettingsSchema),
    defaultValues: defaults,
  });

  const onSubmit = handleSubmit(async () => {
    const values = getValues();
    const res = await updateProject(projectId, values);
    applyResult(res, setError, () => {
      toast.success("Project saved");
      reset(values);
      router.refresh();
    });
  });

  return (
    <Section id="project-heading" title="Project and schedule">
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <FormField id="name" label="Project name" error={errors.name?.message}>
          <Input {...register("name")} />
        </FormField>
        <FormField
          id="site_url"
          label="Site URL"
          description="All pages must be on this site."
          error={errors.site_url?.message}
        >
          <Input type="url" {...register("site_url")} />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id="check_time"
            label="Daily check time"
            description="15-minute steps."
            error={errors.check_time?.message}
          >
            <Input type="time" step={900} {...register("check_time")} />
          </FormField>
          <FormField id="timezone" label="Time zone" error={errors.timezone?.message}>
            <select className={selectClassName} {...register("timezone")}>
              {timeZones.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <FormField
          id="github_repo"
          label="GitHub repository"
          description="Optional, owner/repo. Used to link regressions to commits (coming in v1.1)."
          error={errors.github_repo?.message}
        >
          <Input placeholder="acme/website" autoComplete="off" {...register("github_repo")} />
        </FormField>
        <SaveButton pending={isSubmitting} />
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------ pages

type PageRowInput = PagesFormInput["pages"][number];

export function PagesForm({
  projectId,
  siteUrl,
  defaults,
}: {
  projectId: string;
  siteUrl: string;
  defaults: PageRowInput[];
}) {
  const router = useRouter();
  const schema = pagesFormSchema(siteUrl);
  const {
    control,
    register,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PagesFormInput, unknown, PagesFormOutput>({
    resolver: zodResolver(schema),
    defaultValues: { pages: defaults },
  });
  const { fields, append, remove } = useFieldArray({ control, name: "pages", keyName: "key" });

  const [suggesting, startSuggest] = useTransition();
  const [suggestMsg, setSuggestMsg] = useState<string | null>(null);

  function onSuggest() {
    setSuggestMsg(null);
    startSuggest(async () => {
      const res = await fetch(`/api/projects/${projectId}/suggest-pages`);
      const body = (await res.json().catch(() => ({}))) as { pages?: string[]; error?: string };
      if (!res.ok || !body.pages) {
        setSuggestMsg(body.error ?? "Couldn't load suggestions.");
        return;
      }
      const have = new Set(getValues("pages").map((p) => p.url.replace(/\/$/, "")));
      const fresh = body.pages.filter((u) => !have.has(u.replace(/\/$/, "")));
      for (const url of fresh) append({ url, label: "", devices: ["mobile"], active: true });
      setSuggestMsg(
        fresh.length
          ? `Added ${fresh.length} page(s). Review them, then save.`
          : "No new pages found.",
      );
    });
  }

  const onSubmit = handleSubmit(async () => {
    const values = getValues();
    const res = await savePages(projectId, values);
    applyResult(res, setError, () => {
      toast.success("Pages saved");
      router.refresh();
    });
  });

  // After a refresh the server sends new ids for added rows; resync the form.
  const [syncedDefaults, setSyncedDefaults] = useState(defaults);
  if (syncedDefaults !== defaults) {
    setSyncedDefaults(defaults);
    reset({ pages: defaults });
  }

  const pagesError = errors.pages?.root?.message ?? errors.pages?.message;

  return (
    <Section
      id="pages-heading"
      title="Pages"
      description={<>Paths or full URLs on {siteUrl}. Removing a page deletes its history.</>}
    >
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        <ul className="grid gap-3">
          {fields.map((field, i) => {
            const rowErr = errors.pages?.[i];
            return (
              <li
                key={field.key}
                className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_10rem_auto] sm:items-start"
              >
                <FormField
                  id={`pages.${i}.url`}
                  label={`Page ${i + 1} URL`}
                  error={rowErr?.url?.message}
                >
                  <Input {...register(`pages.${i}.url`)} />
                </FormField>
                <FormField id={`pages.${i}.label`} label="Label" error={rowErr?.label?.message}>
                  <Input placeholder="Optional" {...register(`pages.${i}.label`)} />
                </FormField>
                <div className="flex items-end justify-end sm:pt-6">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove page ${i + 1}`}
                    onClick={() => remove(i)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <fieldset className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:col-span-3">
                  <legend className="sr-only">Options for page {i + 1}</legend>
                  {DEVICES.map((d) => (
                    <label key={d} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        value={d}
                        className={checkboxClassName}
                        {...register(`pages.${i}.devices`)}
                      />
                      {DEVICE_LABEL[d]}
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className={checkboxClassName}
                      {...register(`pages.${i}.active`)}
                    />
                    Active
                  </label>
                  {rowErr?.devices?.message && (
                    <span className="text-sm text-destructive">{rowErr.devices.message}</span>
                  )}
                </fieldset>
              </li>
            );
          })}
        </ul>
        {pagesError && <p className="text-sm text-destructive">{pagesError}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => append({ url: "", label: "", devices: ["mobile"], active: true })}
          >
            <Plus aria-hidden />
            Add page
          </Button>
          <Button type="button" variant="outline" onClick={onSuggest} disabled={suggesting}>
            {suggesting ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : (
              <Sparkles aria-hidden />
            )}
            {suggesting ? "Looking…" : "Suggest pages"}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {suggestMsg}
          </p>
        </div>
        <SaveButton pending={isSubmitting} label="Save pages" />
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------ alerts

export function AlertsForm({
  projectId,
  slackWebhookMasked,
  alertEmail,
}: {
  projectId: string;
  slackWebhookMasked: string | null;
  alertEmail: string;
}) {
  const router = useRouter();
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    control,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AlertSettingsInput, unknown, AlertSettingsOutput>({
    resolver: zodResolver(alertSettingsSchema),
    defaultValues: {
      slack_action: slackWebhookMasked ? "keep" : "replace",
      slack_webhook_url: "",
      alert_email: alertEmail,
    },
  });
  const action = useWatch({ control, name: "slack_action" });

  const onSubmit = handleSubmit(async () => {
    const values = getValues();
    // No webhook yet and the field left blank: nothing to change.
    const payload =
      !slackWebhookMasked && values.slack_action === "replace" && !values.slack_webhook_url
        ? { ...values, slack_action: "keep" as const }
        : values;
    const res = await updateAlerts(projectId, payload);
    applyResult(res, setError, () => {
      toast.success("Alerts saved");
      reset({ ...values, slack_webhook_url: "" });
      router.refresh();
    });
  });

  return (
    <Section id="alerts-heading" title="Alerts">
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {slackWebhookMasked ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Slack webhook</legend>
            <p className="text-sm">
              Current:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{slackWebhookMasked}</code>
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              {(
                [
                  ["keep", "Keep"],
                  ["replace", "Replace"],
                  ["remove", "Remove"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    value={value}
                    className={checkboxClassName}
                    {...register("slack_action")}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <input type="hidden" value="replace" {...register("slack_action")} />
        )}
        {action === "replace" && (
          <FormField
            id="slack_webhook_url"
            label={slackWebhookMasked ? "New Slack webhook URL" : "Slack webhook URL"}
            description="Optional. Stored securely and never shown in full again."
            error={errors.slack_webhook_url?.message}
          >
            <Input
              type="url"
              autoComplete="off"
              placeholder="https://hooks.slack.com/services/…"
              {...register("slack_webhook_url")}
            />
          </FormField>
        )}
        <FormField
          id="alert_email"
          label="Alert email"
          description="Optional."
          error={errors.alert_email?.message}
        >
          <Input type="email" autoComplete="email" {...register("alert_email")} />
        </FormField>
        <SaveButton pending={isSubmitting} />
      </form>
    </Section>
  );
}

// ------------------------------------------------------------------ delete

export function DeleteProjectForm({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const matches = confirm.trim() === projectName;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!matches) return;
    setError(null);
    startTransition(async () => {
      // Redirects to /projects on success.
      const res = await deleteProject(projectId, confirm);
      if (!res.ok)
        setError(res.fieldErrors?.confirm ?? res.error ?? "Couldn't delete the project.");
    });
  }

  return (
    <Section
      id="delete-heading"
      title="Delete project"
      tone="danger"
      description="Deletes the project, its pages, all run history and regressions. This can't be undone."
    >
      <form onSubmit={onSubmit} className="grid gap-4">
        <FormField
          id="confirm-delete"
          label={
            <>
              Type <strong>{projectName}</strong> to confirm
            </>
          }
          error={error ?? undefined}
        >
          <Input autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </FormField>
        <div className="flex justify-end">
          <Button type="submit" variant="destructive" disabled={!matches || pending}>
            {pending && <Loader2 aria-hidden className="animate-spin" />}
            {pending ? "Deleting…" : "Delete project"}
          </Button>
        </div>
      </form>
    </Section>
  );
}
