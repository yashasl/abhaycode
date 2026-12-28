import { defineConfig } from "vitest/config";

const exclude = ["**/node_modules/**", "**/.next/**", "fixtures/**", ".data/**"];

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["{apps,packages}/**/*.test.ts"],
          exclude: [...exclude, "**/*.docker.test.ts", "**/*.int.test.ts"],
        },
      },
      {
        // Needs Docker. Starts real containers.
        test: {
          name: "docker",
          include: ["{apps,packages}/**/*.docker.test.ts"],
          exclude,
          // A whole website scan takes one to three minutes.
          testTimeout: 300_000,
          hookTimeout: 180_000,
          maxWorkers: 3,
        },
      },
      {
        // Needs Docker and the PostgreSQL service from compose.yaml.
        test: {
          name: "integration",
          include: ["{apps,packages}/**/*.int.test.ts"],
          exclude,
          testTimeout: 300_000,
          hookTimeout: 120_000,
          // Each file has its own database, worker name and folder.
          maxWorkers: 3,
        },
      },
    ],
  },
});
