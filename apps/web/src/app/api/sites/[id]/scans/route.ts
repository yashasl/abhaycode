import { requestSiteScan } from "@abhay/db";
import { accepted, readBody, route } from "#backend/http.ts";
import { siteScanSchema } from "#backend/requests.ts";

export const POST = route(async ({ id, db, queue, request }) => {
  const input = await readBody(request, siteScanSchema);
  const scan = await requestSiteScan(db, await queue(), id, input);
  return accepted({ scan: { id: scan.id } });
});
