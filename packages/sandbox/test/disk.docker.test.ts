import { loadLimits } from "@abhay/core";
import { afterAll, expect, it } from "vitest";
import { DockerSession, ensureImage, NODE_IMAGE, removeOwnerResources } from "../src/index.ts";

const owner = "test-disk";
afterAll(() => removeOwnerResources(owner));

/** Runs steps that write into one watched volume, each as soon as the one before has ended. */
async function runSteps(commands: string[]) {
  await ensureImage(NODE_IMAGE);
  const session = new DockerSession({ owner, limits: { ...loadLimits(), diskMb: 40 } });
  try {
    const volume = await session.createVolume();
    await session.watchDisk([volume]);
    const steps = [];
    for (const command of commands) {
      steps.push(await session.runStep({ image: NODE_IMAGE, command: ["sh", "-c", command], volumes: [{ name: volume, path: "/home/node" }], timeoutMs: 60_000 }));
    }
    return steps;
  } finally {
    await session.cleanup();
  }
}
const write = (megabytes: number) => `head -c ${megabytes}M /dev/zero > /home/node/$$-$(date +%N)`;

// The disk is measured once a second. These steps end before the next measurement.
it.each([
  ["fails", `${write(80)}; exit 1`],
  ["passes", write(80)],
  ["hides its files", `mkdir /home/node/h; ${write(80).replace("/home/node/", "/home/node/h/")}; chmod 0 /home/node/h; exit 1`],
])("finds a full disk also when the step quickly %s", async (_name, command) => {
  expect(await runSteps([command])).toMatchObject([{ stopped: "disk" }]);
});

it("does not blame the disk for a failure below the limit", async () => {
  const [failed, passed] = await runSteps([`${write(5)}; exit 3`, write(5)]);
  expect(failed).toMatchObject({ exitCode: 3 });
  expect(passed).toMatchObject({ exitCode: 0 });
  expect([failed?.stopped, passed?.stopped]).toEqual([undefined, undefined]);
});
