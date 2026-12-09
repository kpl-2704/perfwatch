import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  UrlGuardError,
  assertPublicUrl,
  isBlockedAddress,
  isSameOrigin,
  parsePublicUrl,
  safeFetch,
} from "@/lib/security/url-guard";

describe("isBlockedAddress", () => {
  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.1",
    "10.255.255.255",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.10",
    "169.254.169.254", // cloud metadata
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1", // IPv6 loopback
    "::",
    "fe80::1",
    "fe80::1%eth0",
    "fc00::1",
    "fd00:ec2::254", // AWS IMDS over IPv6
    "ff02::1",
    "::ffff:127.0.0.1", // IPv4-mapped loopback
    "::ffff:7f00:1", // same, hex form
    "::ffff:169.254.169.254",
    "::ffff:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe", // NAT64 to metadata
    "2002:a9fe:a9fe::1", // 6to4 to metadata
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["93.184.215.14", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "allows public %s",
    (ip) => {
      expect(isBlockedAddress(ip)).toBe(false);
    },
  );
});

describe("parsePublicUrl", () => {
  it.each([
    ["ftp://example.com/", "protocol"],
    ["file:///etc/passwd", "protocol"],
    ["javascript:alert(1)", "protocol"],
    ["http://user:pass@example.com/", "credentials"],
    ["http://localhost:3000/", "blocked_address"],
    ["http://app.localhost/", "blocked_address"],
    ["http://127.0.0.1/", "blocked_address"],
    ["http://10.1.2.3/", "blocked_address"],
    ["http://169.254.169.254/latest/meta-data/", "blocked_address"],
    ["http://[::1]/", "blocked_address"],
    ["http://[::ffff:127.0.0.1]/", "blocked_address"],
    ["http://2130706433/", "blocked_address"], // decimal 127.0.0.1, URL normalises it
    ["not a url", "invalid_url"],
  ])("rejects %s (%s)", (input, code) => {
    expect(() => parsePublicUrl(input)).toThrow(
      expect.objectContaining({ name: "UrlGuardError", code }),
    );
  });

  it("accepts public https URLs", () => {
    expect(parsePublicUrl("https://example.com/pricing").hostname).toBe("example.com");
  });
});

describe("assertPublicUrl", () => {
  const resolver = (map: Record<string, string[]>) => async (host: string) => {
    const hit = map[host];
    if (!hit) throw new Error("ENOTFOUND");
    return hit;
  };

  it("allows a hostname resolving only to public addresses", async () => {
    const url = await assertPublicUrl(
      "https://example.com/",
      resolver({ "example.com": ["93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"] }),
    );
    expect(url.origin).toBe("https://example.com");
  });

  it("blocks a hostname that resolves to a private address", async () => {
    await expect(
      assertPublicUrl("https://evil.example/", resolver({ "evil.example": ["10.0.0.5"] })),
    ).rejects.toMatchObject({ code: "blocked_address" });
  });

  it("blocks when any one of several addresses is private", async () => {
    await expect(
      assertPublicUrl(
        "https://mixed.example/",
        resolver({ "mixed.example": ["93.184.215.14", "127.0.0.1"] }),
      ),
    ).rejects.toMatchObject({ code: "blocked_address" });
  });

  it("reports DNS failures", async () => {
    await expect(assertPublicUrl("https://nope.example/", resolver({}))).rejects.toMatchObject({
      code: "dns",
    });
  });
});

describe("isSameOrigin", () => {
  it("matches scheme, host and port", () => {
    expect(isSameOrigin("https://example.com/a?b=1", "https://example.com")).toBe(true);
    expect(isSameOrigin("http://example.com/", "https://example.com")).toBe(false);
    expect(isSameOrigin("https://www.example.com/", "https://example.com")).toBe(false);
    expect(isSameOrigin("https://example.com:8443/", "https://example.com")).toBe(false);
    expect(isSameOrigin("garbage", "https://example.com")).toBe(false);
  });
});

describe("safeFetch", () => {
  let server: http.Server;
  let base: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/ok") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<a href='/x'>x</a>");
      } else if (req.url === "/big") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("x".repeat(5000));
      } else if (req.url === "/slow") {
        setTimeout(() => res.end("late"), 2000);
      } else if (req.url === "/redirect") {
        res.writeHead(302, { location: "/ok" });
        res.end();
      } else if (req.url === "/redirect-away") {
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
        res.end();
      } else if (req.url === "/loop") {
        res.writeHead(302, { location: "/loop" });
        res.end();
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  // The test server is on loopback, so these tests opt in with the test seam;
  // without it, the real policy must refuse to connect.
  const allowLoopback = { isAllowedAddress: (ip: string) => ip === "127.0.0.1" };

  it("refuses loopback under the real policy", async () => {
    await expect(safeFetch(`${base}/ok`)).rejects.toBeInstanceOf(UrlGuardError);
  });

  it("re-checks resolved addresses at connect time (DNS rebinding)", async () => {
    // Passing the real policy through the seam skips the up-front hostname
    // check, so only the socket's guarded DNS lookup can stop this request.
    const port = new URL(base).port;
    await expect(
      safeFetch(`http://localhost:${port}/ok`, {
        isAllowedAddress: (ip) => !isBlockedAddress(ip),
      }),
    ).rejects.toMatchObject({ code: "blocked_address" });
  });

  it("fetches a small body", async () => {
    const res = await safeFetch(`${base}/ok`, allowLoopback);
    expect(res.status).toBe(200);
    expect(res.body).toContain("href");
  });

  it("enforces the size limit", async () => {
    await expect(
      safeFetch(`${base}/big`, { ...allowLoopback, maxBytes: 1000 }),
    ).rejects.toMatchObject({ code: "too_large" });
  });

  it("enforces the timeout", async () => {
    await expect(
      safeFetch(`${base}/slow`, { ...allowLoopback, timeoutMs: 300 }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("follows same-site redirects and re-checks each hop", async () => {
    const res = await safeFetch(`${base}/redirect`, allowLoopback);
    expect(res.url).toBe(`${base}/ok`);
    await expect(safeFetch(`${base}/redirect-away`, allowLoopback)).rejects.toMatchObject({
      code: "blocked_address",
    });
  });

  it("stops redirect loops", async () => {
    await expect(safeFetch(`${base}/loop`, allowLoopback)).rejects.toMatchObject({
      code: "too_many_redirects",
    });
  });

  it("enforces requireOrigin", async () => {
    await expect(
      safeFetch(`${base}/ok`, { ...allowLoopback, requireOrigin: "https://example.com" }),
    ).rejects.toMatchObject({ code: "origin" });
  });
});
