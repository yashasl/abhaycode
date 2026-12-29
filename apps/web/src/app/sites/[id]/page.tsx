import Link from "next/link";
import { ACTIVE_TESTS_MISSING, activeTestsRefusal, DEFAULT_SITE_SCAN_LIMITS, KEEP_DAYS, PROOF_METHODS, type ProofMethod, SITE_CONSENT_TEXT, STAGING_TEXT } from "@abhay/core";
import { dnsChallengeName, dnsRecordValue, PROOF_FILE_PATH, proofMethodsFor, targetFromParts } from "@abhay/website";
import { loadRecord } from "#backend/page-data.ts";
import { getSite } from "#backend/queries.ts";
import { AutoRefresh } from "#frontend/components/auto-refresh.tsx";
import { CheckProof, CreateProof, DeleteSite, KeepEvidence, MarkEnvironment, StartSiteScan } from "#frontend/components/site-actions.tsx";
import { Badge, Facts, Notice, PageHeader } from "#frontend/components/ui.tsx";
import { formatTime, PROOF_STATUS, SITE_SCAN_STATUS } from "#frontend/lib/format.ts";

const METHOD_LABELS: Record<ProofMethod, string> = { dns: "DNS record", file: "File on the site" };

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  const site = await loadRecord(params, getSite);
  const trail = [
    { href: "/", label: "Projects" },
    { href: `/projects/${site.projectId}`, label: site.project.name },
  ];
  if (site.deletingAt) {
    return (
      <>
        <AutoRefresh />
        <PageHeader title={site.host} trail={trail} />
        <Notice title="This website is being removed">Its records are being deleted.</Notice>
      </>
    );
  }

  const origin = targetFromParts({ scheme: site.scheme === "http" ? "http" : "https", host: site.host, port: site.port }).origin;
  let methods: ProofMethod[] = [];
  let methodError: string | undefined;
  try {
    methods = proofMethodsFor(site.host);
  } catch (error) {
    methodError = error instanceof Error ? error.message : "This address cannot be used.";
  }

  const latest = site.proofs[0];
  const verified = site.proofs.find((proof) => proof.status === "verified");
  const active = latest && latest.status === "waiting" && latest.expiresAt > new Date() ? latest : undefined;

  const staging = site.environment === "staging" && site.stagingConfirmedAt !== null;
  const refusal = activeTestsRefusal(site.host);
  const scanning = site.scans.find((scan) => scan.status === "queued" || scan.status === "running");

  return (
    <>
      {active && <AutoRefresh />}
      <PageHeader title={site.host} trail={trail}>Prove that this website is yours, then Abhay can check it.</PageHeader>

      <section className="panel mb-8">
        <Facts
          items={[
            ["Address", origin],
            ["Which copy", staging ? "Staging copy" : site.environment === "staging" ? "Staging copy, not confirmed yet" : "Live site"],
            ["Ownership", verified ? <Badge key="v" tone="good">Verified</Badge> : latest ? <Badge key="s" tone={PROOF_STATUS[latest.status].tone}>{PROOF_STATUS[latest.status].label}</Badge> : "Not proved yet"],
            ["Sends findings to an AI", site.aiConsentAt ? `Yes, to ${site.aiConsentTo}. You agreed on ${formatTime(site.aiConsentAt)}` : "No, you have not agreed to this"],
          ]}
        />
        <KeepEvidence siteId={site.id} days={site.keepDays} choices={KEEP_DAYS} />
      </section>

      {methodError ? (
        <Notice tone="critical" title="This address cannot be used">{methodError}</Notice>
      ) : verified ? (
        <>
          <Notice tone="good" title="Ownership is verified">
            You proved this site is yours on {formatTime(verified.verifiedAt ?? verified.createdAt)}. Keep the token in place, because Abhay looks it up again before each scan.
          </Notice>
          <section className="panel mt-6" aria-labelledby="scan-title">
            <h2 id="scan-title">Before the scan</h2>
            <p className="mt-2 text-soft">
              Abhay sends at most {DEFAULT_SITE_SCAN_LIMITS.requestsPerSecond} requests each second to {origin}, and reads up to {DEFAULT_SITE_SCAN_LIMITS.pages} pages. It also asks for about 80 known addresses of private files, and opens up to 5 short connections each second to check the encryption. It sends no forms, signs in nowhere, does not open links that look like they change something, and slows down or stops when the site gets slow.
            </p>
            <p className="mt-2 text-soft">
              It checks the certificate and encryption, security headers, cookies, private files, old JavaScript libraries, keys in public files, error messages, and the email settings of your domain. A scan can take several minutes.
            </p>
            {scanning ? <p className="mt-3">A scan is running. <Link href={`/site-scans/${scanning.id}`}>Show it</Link></p> : <StartSiteScan siteId={site.id} statement={SITE_CONSENT_TEXT} />}
          </section>
          <section className="panel mt-6" aria-labelledby="active-title">
            <h2 id="active-title">Active tests</h2>
            <p className="mt-2 text-soft">Active tests send test inputs to find problems that reading alone cannot show. They can cause errors, so Abhay allows them only on a staging copy, and asks for a new confirmation before each scan. Tests that may change data need a second one.</p>
            <p className="mt-2 font-medium">{ACTIVE_TESTS_MISSING}</p>
            {refusal ? <p className="mt-3">{refusal}</p> : (
              <div className="mt-3">
                {staging && <p className="mb-3">You marked this as a staging copy on {formatTime(site.stagingConfirmedAt ?? new Date())}. Abhay cannot check that it holds no real customer data.</p>}
                <MarkEnvironment siteId={site.id} staging={staging} statement={STAGING_TEXT} />
              </div>
            )}
          </section>
        </>
      ) : (
        <section className="panel mb-8" aria-labelledby="prove-title">
          <h2 id="prove-title">Prove it is yours</h2>
          {active ? (
            <>
              <p className="mt-2 text-soft">Put the token below in place, then choose “Check now”. New DNS records can take a while to appear.</p>
              {active.method === "dns" ? (
                <div className="mt-4">
                  <p className="font-medium">Add this DNS TXT record:</p>
                  <Facts
                    items={[
                      ["Name", <code key="n">{dnsChallengeName(site.host)}</code>],
                      ["Type", "TXT"],
                      ["Value", <code key="v" className="wrap-anywhere">{dnsRecordValue(active.token)}</code>],
                    ]}
                  />
                </div>
              ) : (
                <div className="mt-4">
                  <p className="font-medium">Upload a text file:</p>
                  <Facts
                    items={[
                      ["At this address", <code key="u" className="wrap-anywhere">{origin}{PROOF_FILE_PATH}</code>],
                      ["Holding only", <code key="t" className="wrap-anywhere">{active.token}</code>],
                    ]}
                  />
                </div>
              )}
              {active.detail && <p className="mt-3 text-sm text-soft">Last check: {active.detail}</p>}
              <div className="mt-4 flex flex-wrap items-start gap-3">
                <CheckProof proofId={active.id} />
                <div className="text-sm text-soft">Using the {METHOD_LABELS[active.method]} method. Start again below to switch method.</div>
              </div>
            </>
          ) : (
            <>
              {latest?.status === "lost" && <div className="mt-3"><Notice tone="critical" title="The proof is gone">{latest.detail}</Notice></div>}
            <p className="mt-2 text-soft">Choose how you want to prove ownership. Abhay will give you a token to put in place.</p>
            </>
          )}

          <div className="mt-6 border-t border-line pt-4">
            <p className="mb-2 font-medium">{active ? "Or start again with:" : "Choose a method:"}</p>
            <div className="flex flex-wrap gap-3">
              {PROOF_METHODS.filter((method) => methods.includes(method)).map((method) => (
                <CreateProof key={method} siteId={site.id} method={method} label={`Use the ${METHOD_LABELS[method]} method`} />
              ))}
            </div>
            {!methods.includes("dns") && <p className="mt-2 text-sm text-soft">This address is on shared hosting, so only the file method can be used.</p>}
          </div>
        </section>
      )}

      {site.scans.length > 0 && (
        <section className="mt-10" aria-labelledby="scans-title">
          <h2 id="scans-title" className="mb-3">Scans</h2>
          <ul className="grid gap-3">
            {site.scans.map((scan) => (
              <li key={scan.id} className="panel flex flex-wrap items-center justify-between gap-3">
                <Link href={`/site-scans/${scan.id}`} className="font-semibold">{scan.recheckOfId ? "One check again" : "Scan"} of {formatTime(scan.createdAt)}</Link>
                <Badge tone={SITE_SCAN_STATUS[scan.status].tone}>{SITE_SCAN_STATUS[scan.status].label}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10" aria-label="Remove website">
        <DeleteSite siteId={site.id} projectId={site.projectId} host={site.host} />
      </section>
    </>
  );
}
