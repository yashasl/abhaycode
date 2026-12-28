import { createProof } from "@abhay/db";
import { readBody, route } from "#backend/http.ts";
import { proofSchema } from "#backend/requests.ts";

export const POST = route(async ({ id, db, request }) => {
  const { method } = await readBody(request, proofSchema);
  const proof = await createProof(db, id, method);
  return Response.json({ proof: { id: proof.id } });
});
