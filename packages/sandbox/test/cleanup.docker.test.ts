import { execFileSync } from "node:child_process";
import { loadLimits } from "@abhay/core";
import { expect, it } from "vitest";
import { DockerSession, ensureImage, listOwnerResources, NODE_IMAGE } from "../src/index.ts";

it("tries again when Docker does not let go of a volume at once", async () => {
  const owner = "test-cleanup";
  await ensureImage(NODE_IMAGE);
  const session = new DockerSession({ owner, limits: loadLimits() });
  const volume = await session.createVolume();
  // A container without Abhay's label keeps the volume busy for a few seconds.
  const blocker = execFileSync("docker", ["run", "--detach", "--rm", "--network", "none", "--volume", `${volume}:/v`, NODE_IMAGE, "sleep", "4"], { encoding: "utf8" }).trim();
  try {
    await session.cleanup();
    expect(await listOwnerResources(owner)).toEqual([]);
  } finally {
    try {
      execFileSync("docker", ["rm", "--force", blocker], { stdio: "ignore" });
    } catch {
      // It ended by itself.
    }
  }
});
