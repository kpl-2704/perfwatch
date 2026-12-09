import { BellRing, Gauge, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { GitHubIcon } from "@/components/github-icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { GITHUB_URL } from "@/lib/site";
import screenshot from "@/public/screenshots/page-detail.png";

export const metadata: Metadata = {
  title: { absolute: "PerfWatch: catch slow deploys before your users do" },
};

const STEPS = [
  {
    icon: Gauge,
    title: "Add your pages",
    body: "Point PerfWatch at the pages that matter. It runs Google PageSpeed on each one every day and after every deploy.",
  },
  {
    icon: BellRing,
    title: "Only real regressions",
    body: "Each suspected slowdown is re-checked before you hear about it, so normal run-to-run noise never pages you.",
  },
  {
    icon: Sparkles,
    title: "Explained in plain English",
    body: "Alerts say what got worse, the likely cause and the fix, e.g. “banner-diwali.png is 2.4 MB, convert it to WebP”.",
  },
];

// Static page (no request data): prerendered at build time.
export default function LandingPage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-4">
        <span className="font-semibold">PerfWatch</span>
        <nav aria-label="Site" className="ml-auto flex items-center gap-2">
          {GITHUB_URL && (
            <a href={GITHUB_URL} className={buttonVariants({ variant: "ghost" })}>
              <GitHubIcon aria-hidden />
              GitHub
            </a>
          )}
          <ThemeToggle />
          <Link href="/login" className={buttonVariants({ variant: "outline" })}>
            Sign in
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-3xl gap-6 px-4 pt-16 pb-12 text-center sm:pt-24">
          <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Know when a deploy makes your site slower, and why
          </h1>
          <p className="text-lg text-pretty text-muted-foreground">
            PerfWatch is a free, self-hostable performance monitor for freelancers, agencies and
            small teams. Daily PageSpeed checks, real regressions only, explained in plain English.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/login" className={buttonVariants({ size: "lg" })}>
              Sign in to get started
            </Link>
            {GITHUB_URL && (
              <a href={GITHUB_URL} className={buttonVariants({ size: "lg", variant: "outline" })}>
                <GitHubIcon aria-hidden />
                Self-host it
              </a>
            )}
          </div>
        </section>

        <section aria-labelledby="how-heading" className="mx-auto w-full max-w-6xl px-4 py-12">
          <h2 id="how-heading" className="mb-8 text-center text-2xl font-semibold">
            How it works
          </h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="grid content-start gap-3 rounded-xl border p-6">
                <div className="flex items-center gap-3">
                  <span
                    className="flex size-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
                    aria-hidden
                  >
                    {i + 1}
                  </span>
                  <s.icon aria-hidden className="size-5 text-muted-foreground" />
                </div>
                <h3 className="font-semibold">{s.title}</h3>
                <p className="text-sm text-muted-foreground">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section
          aria-labelledby="shot-heading"
          className="mx-auto w-full max-w-6xl px-4 pt-4 pb-20"
        >
          <h2 id="shot-heading" className="sr-only">
            Dashboard preview
          </h2>
          <figure className="grid gap-3">
            <Image
              src={screenshot}
              alt="PerfWatch page view: the homepage's score dropped from 91 to 64 after a deploy, LCP rose from 1.8 s to 4.4 s, with a regression marker on the trend charts."
              sizes="(min-width: 1152px) 1120px, 100vw"
              className="rounded-xl border shadow-sm"
              placeholder="blur"
            />
            <figcaption className="text-center text-sm text-muted-foreground">
              Every page gets trend charts with Google&apos;s good / needs work / poor bands and a
              marker where a regression started.
            </figcaption>
          </figure>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-6 text-sm text-muted-foreground">
          <span>PerfWatch · free and self-hostable</span>
          <span>Lab data from Google PageSpeed Insights</span>
        </div>
      </footer>
    </div>
  );
}
