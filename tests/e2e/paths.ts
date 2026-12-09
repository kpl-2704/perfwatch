import { readFileSync } from "node:fs";
import { join } from "node:path";

export const AUTH_STATE = join("playwright", ".auth", "user.json");
export const SEED_STATE = join("playwright", ".auth", "seed.json");

export type SeedState =
  | { configured: false }
  | {
      configured: true;
      userId: string;
      email: string;
      projectId: string;
      pageIds: string[];
      homePageId: string;
      regressionId: string;
      pricingPageId: string;
      /** Created by the real detection pipeline from fixtures (AI pending). */
      detectedRegressionId: string;
      /** Open, AI failed; the Mark fixed test closes it. */
      blogRegressionId: string;
    };

export function readSeed(): SeedState {
  try {
    return JSON.parse(readFileSync(SEED_STATE, "utf8")) as SeedState;
  } catch {
    return { configured: false };
  }
}
