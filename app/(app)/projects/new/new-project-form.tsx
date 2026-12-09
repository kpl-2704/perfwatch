"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Sparkles } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { FieldSet, FormField, checkboxClassName, selectClassName } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  DEVICES,
  createProjectSchema,
  type CreateProjectInput,
  type CreateProjectOutput,
} from "@/lib/schemas/project";
import { createProject, suggestPagesForSite } from "../actions";

const DEVICE_LABEL = { mobile: "Mobile", desktop: "Desktop" } as const;

export function NewProjectForm({ timeZones }: { timeZones: string[] }) {
  const form = useForm<CreateProjectInput, unknown, CreateProjectOutput>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: {
      name: "",
      site_url: "",
      pages_text: "",
      devices: ["mobile"],
      check_time: "03:00",
      timezone: "Asia/Kolkata",
      slack_webhook_url: "",
      alert_email: "",
    },
  });
  const {
    register,
    handleSubmit,
    setError,
    getValues,
    setValue,
    formState: { errors, isSubmitting, dirtyFields },
  } = form;

  // Default to the browser's time zone unless the user already picked one.
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!dirtyFields.timezone && tz && timeZones.includes(tz)) {
      setValue("timezone", tz);
    }
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [suggesting, startSuggest] = useTransition();
  const [suggestMsg, setSuggestMsg] = useState<string | null>(null);

  function onSuggest() {
    const site = getValues("site_url").trim();
    if (!site) {
      setError("site_url", { message: "Enter your site's URL first." });
      return;
    }
    setSuggestMsg(null);
    startSuggest(async () => {
      const res = await suggestPagesForSite(site);
      if (!res.ok) {
        setSuggestMsg(res.error);
        return;
      }
      if (res.pages.length === 0) {
        setSuggestMsg("No internal links found on the homepage.");
        return;
      }
      const existing = getValues("pages_text")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const merged = [...new Set([...existing, ...res.pages])];
      setValue("pages_text", merged.join("\n"), { shouldDirty: true });
      setSuggestMsg(`Added ${res.pages.length} suggested page(s). Remove any you don't need.`);
    });
  }

  // Client validation runs first; the raw values are sent and the server
  // re-parses them with the same schema.
  const onSubmit = handleSubmit(async () => {
    const res = await createProject(getValues());
    // On success the action redirects, so we only get here on failure.
    if (!res.ok) {
      for (const [path, message] of Object.entries(res.fieldErrors ?? {})) {
        setError(path as keyof CreateProjectInput, { message });
      }
      if (res.error) toast.error(res.error);
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6">
      <section className="grid gap-4 rounded-xl border p-4" aria-labelledby="site-heading">
        <h2 id="site-heading" className="font-semibold">
          Site
        </h2>
        <FormField id="name" label="Project name" error={errors.name?.message}>
          <Input autoComplete="off" placeholder="Acme storefront" {...register("name")} />
        </FormField>
        <FormField
          id="site_url"
          label="Site URL"
          description="Your public site, e.g. https://example.com. Pages must be on this site."
          error={errors.site_url?.message}
        >
          <Input
            type="url"
            inputMode="url"
            placeholder="https://example.com"
            {...register("site_url")}
          />
        </FormField>
        <FormField
          id="pages_text"
          label="Pages to monitor"
          description="One per line: a path like /pricing or a full URL. Leave empty to monitor the homepage."
          error={errors.pages_text?.message}
        >
          <Textarea
            rows={6}
            placeholder={"/\n/pricing\n/blog"}
            className="font-mono text-sm"
            {...register("pages_text")}
          />
        </FormField>
        <div className="flex flex-wrap items-center gap-3">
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
        <FieldSet id="devices" legend="Devices" error={errors.devices?.message}>
          <div className="flex gap-6">
            {DEVICES.map((d) => (
              <label key={d} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  value={d}
                  className={checkboxClassName}
                  {...register("devices")}
                />
                {DEVICE_LABEL[d]}
              </label>
            ))}
          </div>
        </FieldSet>
      </section>

      <section className="grid gap-4 rounded-xl border p-4" aria-labelledby="schedule-heading">
        <h2 id="schedule-heading" className="font-semibold">
          Schedule
        </h2>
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
      </section>

      <section className="grid gap-4 rounded-xl border p-4" aria-labelledby="alerts-heading">
        <div>
          <h2 id="alerts-heading" className="font-semibold">
            Alerts
          </h2>
          <p className="text-sm text-muted-foreground">Optional. You can add these later.</p>
        </div>
        <FormField
          id="slack_webhook_url"
          label="Slack webhook URL"
          description="Stored securely and never shown in full again."
          error={errors.slack_webhook_url?.message}
        >
          <Input
            type="url"
            autoComplete="off"
            placeholder="https://hooks.slack.com/services/…"
            {...register("slack_webhook_url")}
          />
        </FormField>
        <FormField id="alert_email" label="Alert email" error={errors.alert_email?.message}>
          <Input
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            {...register("alert_email")}
          />
        </FormField>
      </section>

      <div className="flex justify-end">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting && <Loader2 aria-hidden className="animate-spin" />}
          {isSubmitting ? "Creating…" : "Create project"}
        </Button>
      </div>
    </form>
  );
}
