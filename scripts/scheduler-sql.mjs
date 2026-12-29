/**
 * node scripts/scheduler-sql.mjs <app-url>
 *
 * Copies supabase/optional/scheduler.sql to the clipboard with the app URL and
 * INTERNAL_API_SECRET (from .env.local) filled in, ready to paste into the
 * Supabase SQL editor. The secret is never printed or written to a file.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

const appUrl = process.argv[2]?.replace(/\/+$/, "");
if (!appUrl || !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(appUrl)) {
  console.error("Usage: node scripts/scheduler-sql.mjs https://your-app.vercel.app");
  process.exit(1);
}
const secret = parse(readFileSync(".env.local")).INTERNAL_API_SECRET ?? "";
if (secret.length < 32) {
  console.error("INTERNAL_API_SECRET in .env.local is missing or shorter than 32 characters.");
  process.exit(1);
}

const quote = (s) => s.replaceAll("'", "''");
const sql = readFileSync("supabase/optional/scheduler.sql", "utf8")
  .replace("'__APP_URL__'", () => `'${quote(appUrl)}'`)
  .replace("'__INTERNAL_API_SECRET__'", () => `'${quote(secret)}'`);

const [cmd, ...args] = {
  win32: ["clip"],
  darwin: ["pbcopy"],
}[process.platform] ?? ["xclip", "-selection", "clipboard"];
const result = spawnSync(cmd, args, { input: sql });
if (result.status !== 0) {
  console.error(`Could not copy to the clipboard (${cmd} failed).`);
  process.exit(1);
}
console.log("Copied. Paste it into the Supabase SQL editor and click Run.");
console.log("It contains your secret, so don't paste it anywhere else.");
