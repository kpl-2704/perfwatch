import { describe, expect, it } from "vitest";
import { extractInternalLinks, normalizePageUrl } from "@/lib/pages/extract-links";

const SITE = "https://example.com";

describe("extractInternalLinks", () => {
  it("returns same-origin page links, resolved and normalised", () => {
    const html = `
      <nav>
        <a href="/pricing">Pricing</a>
        <a href='/blog/'>Blog</a>
        <a class="x" href=/about>About</a>
        <a href="https://example.com/contact#form">Contact</a>
        <a href="docs/start">Relative</a>
      </nav>`;
    expect(extractInternalLinks(html, `${SITE}/`, SITE)).toEqual([
      "https://example.com/pricing",
      "https://example.com/blog",
      "https://example.com/about",
      "https://example.com/contact",
      "https://example.com/docs/start",
    ]);
  });

  it("drops other origins, the homepage, assets, non-http schemes and duplicates", () => {
    const html = `
      <a href="https://other.com/x">x</a>
      <a href="https://www.example.com/x">www</a>
      <a href="http://example.com/insecure">http</a>
      <a href="/">home</a>
      <a href="#top">hash</a>
      <a href="/logo.png">img</a>
      <a href="/brochure.PDF">pdf</a>
      <a href="mailto:hi@example.com">mail</a>
      <a href="javascript:void(0)">js</a>
      <a href="/wp-admin/">admin</a>
      <a href="/cart">cart</a>
      <a href="/pricing?utm_source=nav">p1</a>
      <a href="/pricing">p2</a>`;
    expect(extractInternalLinks(html, `${SITE}/`, SITE)).toEqual(["https://example.com/pricing"]);
  });

  it("decodes HTML entities in hrefs", () => {
    expect(extractInternalLinks(`<a href="&#x2F;features">f</a>`, `${SITE}/`, SITE)).toEqual([
      "https://example.com/features",
    ]);
  });

  it("caps the result", () => {
    const html = Array.from({ length: 30 }, (_, i) => `<a href="/p${i}">p</a>`).join("");
    const links = extractInternalLinks(html, `${SITE}/`, SITE, 10);
    expect(links).toHaveLength(10);
    expect(links[0]).toBe("https://example.com/p0");
  });

  it("ignores malformed hrefs", () => {
    expect(extractInternalLinks(`<a href="http://[bad">x</a>`, `${SITE}/`, SITE)).toEqual([]);
  });
});

describe("normalizePageUrl", () => {
  it("keeps the root slash and strips trailing slashes elsewhere", () => {
    expect(normalizePageUrl(new URL("https://example.com"))).toBe("https://example.com/");
    expect(normalizePageUrl(new URL("https://example.com/a//"))).toBe("https://example.com/a");
    expect(normalizePageUrl(new URL("https://example.com/a?x=1#h"))).toBe(
      "https://example.com/a?x=1",
    );
  });
});
