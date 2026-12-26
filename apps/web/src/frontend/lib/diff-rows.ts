import { parsePatch } from "diff";

export interface DiffLine {
  number: number;
  text: string;
}
export type DiffRow = { kind: "same"; left: DiffLine; right: DiffLine } | { kind: "change"; left?: DiffLine; right?: DiffLine } | { kind: "gap"; text: string };

/** Turns a unified diff into rows for a side-by-side view. */
export function toDiffRows(diff: string): { file: string; rows: DiffRow[] }[] {
  return parsePatch(diff).map((patch) => {
    const rows: DiffRow[] = [];
    for (const hunk of patch.hunks) {
      rows.push({ kind: "gap", text: `From line ${hunk.oldStart}` });
      let oldLine = hunk.oldStart;
      let newLine = hunk.newStart;
      let removed: DiffLine[] = [];
      let added: DiffLine[] = [];
      const flush = () => {
        for (let i = 0; i < Math.max(removed.length, added.length); i += 1) {
          const [left, right] = [removed[i], added[i]];
          rows.push({ kind: "change", ...(left ? { left } : {}), ...(right ? { right } : {}) });
        }
        removed = [];
        added = [];
      };
      for (const line of hunk.lines) {
        const text = line.slice(1);
        if (line.startsWith("-")) {
          if (added.length > 0) flush();
          removed.push({ number: oldLine++, text });
        } else if (line.startsWith("+")) {
          added.push({ number: newLine++, text });
        } else if (line.startsWith(" ")) {
          flush();
          rows.push({ kind: "same", left: { number: oldLine++, text }, right: { number: newLine++, text } });
        }
      }
      flush();
    }
    return { file: (patch.newFileName ?? "").replace(/^b\//, ""), rows };
  });
}
