import { readProjectFile } from "@abhay/core/node";
import { z } from "zod";

export type ProjectCheck = "build" | "typecheck" | "tests";

export const CHECK_LABELS = {
  names: "Missing names",
  apply: "Apply the fix",
  install: "Install packages",
  build: "Build",
  typecheck: "Type check",
  tests: "Tests",
  website: "Website check",
  rescan: "Security rescan",
} as const;
export type CheckName = keyof typeof CHECK_LABELS;

export interface SkippedCheck {
  name: CheckName;
  reason: string;
}

export interface VerificationPlan {
  /** Set when the project cannot be installed by the platform. */
  unsupported?: string;
  checks: { name: ProjectCheck; command: string[] }[];
  skipped: SkippedCheck[];
  /** Whether `npm start` can start the app. */
  canStart?: boolean;
  /** The tests run the files of the project as they are, so a file that was never loaded was not tested. */
  directTests?: boolean;
}

const manifestSchema = z.object({
  scripts: z.record(z.string(), z.string()).default({}),
  dependencies: z.record(z.string(), z.unknown()).default({}),
  devDependencies: z.record(z.string(), z.unknown()).default({}),
});

const TYPECHECK_SCRIPTS = ["typecheck", "type-check", "check-types", "check:types", "types", "tsc"];

/** Reads the project's settings to decide what can be checked for a change in `file`. Runs nothing. */
export async function planVerification(root: string, file = ""): Promise<VerificationPlan> {
  const has = (file: string) => readProjectFile(root, file, 100 * 1024 * 1024).then(() => true, () => false);
  const unsupported = (reason: string): VerificationPlan => ({
    unsupported: reason,
    checks: [],
    skipped: (["install", "build", "typecheck", "tests"] as const).map((name) => ({ name, reason: "The project is not supported." })),
  });

  // The checks below run only npm projects, so they would say nothing about a change in Python code.
  if (/\.pyi?$/i.test(file)) return unsupported("Changes to Python code cannot be tested in the sandbox yet. Test the change yourself before you use it.");
  if (!(await has("package.json"))) return unsupported("The project has no package.json in its main folder.");
  if (!(await has("package-lock.json")) && !(await has("npm-shrinkwrap.json"))) {
    return unsupported("Only npm projects with a package-lock.json in the main folder can be verified.");
  }
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(JSON.parse(await readProjectFile(root, "package.json")));
  } catch {
    return unsupported("The package.json file could not be read.");
  }

  const { scripts } = manifest;
  const plan: VerificationPlan = { checks: [], skipped: [], canStart: Boolean(scripts.start) };

  if (scripts.build) plan.checks.push({ name: "build", command: ["npm", "run", "build"] });
  else plan.skipped.push({ name: "build", reason: "The project has no build script." });

  const typecheck = TYPECHECK_SCRIPTS.find((name) => scripts[name]);
  const usesTypeScript = "typescript" in manifest.devDependencies || "typescript" in manifest.dependencies;
  if (typecheck) plan.checks.push({ name: "typecheck", command: ["npm", "run", typecheck] });
  else if (usesTypeScript && (await has("tsconfig.json"))) {
    plan.checks.push({ name: "typecheck", command: ["node", "node_modules/typescript/bin/tsc", "--noEmit", "-p", "tsconfig.json"] });
  } else plan.skipped.push({ name: "typecheck", reason: "The project has no type check." });

  if (scripts.test && !/no test specified/i.test(scripts.test)) {
    plan.checks.push({ name: "tests", command: ["npm", "test"] });
    // Tools such as Vitest and Jest load code in their own way, and built code is in other files.
    plan.directTests = !scripts.build && !usesTypeScript && /(^|[\s;&|/])(node|mocha|ava|tape)\b/.test(scripts.test) && !/vitest|jest|bun|tsx|ts-node|babel|webpack|rollup|esbuild|npm|yarn|pnpm/i.test(scripts.test);
  } else plan.skipped.push({ name: "tests", reason: "No tests found." });
  return plan;
}
