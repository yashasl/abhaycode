import { AbhayError, reportToHtml, reportToMarkdown } from "@abhay/core";
import { notFound } from "@abhay/db";
import { route } from "#backend/http.ts";
import { getProjectReport } from "#backend/queries.ts";
import { reportFormatSchema } from "#backend/requests.ts";

/** Only plain characters, because the name goes into a header. */
const fileName = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "project";

export const GET = route(async ({ request, id, db }) => {
  const format = reportFormatSchema.safeParse(new URL(request.url).searchParams.get("format") ?? "html");
  if (!format.success) throw new AbhayError("invalid_input", "Choose the format html or md.");
  const report = await getProjectReport(db, id);
  if (!report) throw notFound("project");
  const html = format.data === "html";
  return new Response(html ? reportToHtml(report) : reportToMarkdown(report), {
    headers: {
      "content-type": html ? "text/html; charset=utf-8" : "text/markdown; charset=utf-8",
      // Always saved as a file, never opened as a page of Abhay.
      "content-disposition": `attachment; filename="abhay-report-${fileName(report.name)}.${format.data}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    },
  });
});
