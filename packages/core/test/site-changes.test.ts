import { expect, it } from "vitest";
import { type CheckState, compareSiteScans, type FindingStatus } from "../src/index.ts";

const finding = (fingerprint: string, change: { check?: string; state?: CheckState; status?: FindingStatus; goneAt?: Date } = {}) => ({ check: "csp", state: "recommended" as CheckState, status: "open" as FindingStatus, goneAt: null as Date | null, fingerprint, ...change });
const scan = (findings: ReturnType<typeof finding>[], change: { finished?: boolean; pagesChecked?: number; checks?: { check: string; state: CheckState }[] } = {}) => ({ finished: true, pagesChecked: 5, checks: [{ check: "csp", state: "recommended" as CheckState }], findings, ...change });
/** Only the names, and only the groups that have something. */
const compare = (older: ReturnType<typeof scan>, newer: ReturnType<typeof scan>) =>
  Object.fromEntries(Object.entries<ReturnType<typeof finding>[]>({ ...compareSiteScans(older, newer) }).flatMap(([group, items]) => (items.length > 0 ? [[group, items.map((item) => item.fingerprint)]] : [])));

it("sorts problems into new, still there and gone", () => {
  expect(compare(scan([finding("a"), finding("b")]), scan([finding("b"), finding("c")]))).toEqual({ added: ["c"], still: ["b"], gone: ["a"] });
  expect(compare(scan([]), scan([]))).toEqual({});
});

it.each([
  ["the check could not run", { checks: [{ check: "csp", state: "could_not_test" as CheckState }] }],
  ["the check is missing", { checks: [] }],
  ["the scan stopped early", { finished: false }],
  ["fewer pages were read", { pagesChecked: 4 }],
])("never calls a problem gone or new when %s", (_name, weak) => {
  expect(compare(scan([finding("a")]), scan([], weak))).toEqual({ notCheckedAgain: ["a"] });
  expect(compare(scan([], weak), scan([finding("a")]))).toEqual({ notCheckedBefore: ["a"] });
});

it("leaves out dismissed problems and information", () => {
  const dismissed = finding("a", { status: "dismissed" });
  const information = finding("b", { state: "information" });
  expect(compare(scan([dismissed, information]), scan([]))).toEqual({});
  expect(compare(scan([]), scan([dismissed, information]))).toEqual({});
  expect(compare(scan([finding("a")]), scan([dismissed]))).toEqual({});
});

it("uses the result of a later check of one problem", () => {
  const gone = finding("a", { goneAt: new Date() });
  expect(compare(scan([finding("a")]), scan([gone]))).toEqual({ gone: ["a"] });
  expect(compare(scan([]), scan([gone]))).toEqual({});
  expect(compare(scan([gone]), scan([finding("a")]))).toEqual({ added: ["a"] });
  expect(compare(scan([gone]), scan([], { finished: false }))).toEqual({ gone: ["a"] });
});
