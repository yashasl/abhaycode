import { showHiddenCharacters } from "@abhay/core";
import { type DiffLine, toDiffRows } from "#frontend/lib/diff-rows.ts";

const Cells = ({ line, sign }: { line: DiffLine | undefined; sign: "-" | "+" | " " }) => {
  const colour = !line || sign === " " ? "" : sign === "-" ? "bg-removed" : "bg-added";
  return (
    <>
      <td className={`w-1 px-2 text-right align-top text-soft select-none whitespace-nowrap ${colour}`}>{line?.number}</td>
      <td className={`px-2 align-top whitespace-pre-wrap wrap-anywhere ${colour}`}>
        {line && (
          <>
            <span className="select-none" aria-label={sign === "-" ? "Removed:" : sign === "+" ? "Added:" : undefined}>
              {sign}{" "}
            </span>
            {showHiddenCharacters(line.text)}
          </>
        )}
      </td>
    </>
  );
};

/** Old and new code next to each other. On small screens they are shown below each other. */
export function DiffView({ diff }: { diff: string }) {
  return toDiffRows(diff).map(({ file, rows }) => (
    <section key={file} aria-label={`Changes in ${file}`} className="mb-4 last:mb-0">
      <h3 className="mb-1 font-mono text-sm wrap-anywhere">{file}</h3>
      <div className="code hidden md:block">
        <table className="w-full table-fixed border-collapse">
          <colgroup>
            <col className="w-12" />
            <col />
            <col className="w-12" />
            <col />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-left font-sans">
              <th scope="col" colSpan={2} className="px-3 py-1 font-medium">Now</th>
              <th scope="col" colSpan={2} className="px-3 py-1 font-medium">After the change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) =>
              row.kind === "gap" ? (
                <tr key={index}><td colSpan={4} className="px-3 text-soft">{row.text}</td></tr>
              ) : (
                <tr key={index}>
                  <Cells line={row.left} sign={row.kind === "same" ? " " : "-"} />
                  <Cells line={row.right} sign={row.kind === "same" ? " " : "+"} />
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      <div className="code md:hidden">
        <table className="w-full border-collapse">
          <tbody>
            {rows.map((row, index) => {
              if (row.kind === "gap") return <tr key={index}><td colSpan={2} className="px-3 text-soft">{row.text}</td></tr>;
              if (row.kind === "same") return <tr key={index}><Cells line={row.right} sign=" " /></tr>;
              return [
                row.left && <tr key={`${index}-old`}><Cells line={row.left} sign="-" /></tr>,
                row.right && <tr key={`${index}-new`}><Cells line={row.right} sign="+" /></tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </section>
  ));
}
