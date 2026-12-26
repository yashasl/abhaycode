import { editSchema } from "@abhay/core";
import { z } from "zod";

const text = z.string().trim().min(1).max(4000);

export const answerSchema = z.strictObject({
  summary: text.describe("What is wrong, in plain language"),
  impact: text.describe("What an attacker could do"),
  changeReason: z.string().trim().max(4000).describe("Why this edit fixes it. Empty when there are no edits"),
  uncertainty: text.describe("What you are not sure about"),
  edits: z.array(editSchema).max(10),
});
export type Answer = z.infer<typeof answerSchema>;
