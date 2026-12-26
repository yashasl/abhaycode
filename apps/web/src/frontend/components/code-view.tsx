/** Shows source code as plain text. The flagged lines are marked with a colour and an arrow. */
export function CodeView({ code, firstLine, markFrom, markTo, label }: { code: string; firstLine: number; markFrom: number; markTo: number; label: string }) {
  return (
    <div className="code py-2" role="region" aria-label={label} tabIndex={0}>
      <table className="w-full border-collapse">
        <tbody>
          {code.split("\n").map((text, index) => {
            const line = firstLine + index;
            const marked = line >= markFrom && line <= markTo;
            return (
              <tr key={line} className={marked ? "bg-marked" : undefined}>
                <td className="w-1 pl-3 text-right text-soft select-none whitespace-nowrap">
                  {marked && <span aria-label="Flagged line">▶ </span>}
                  {line}
                </td>
                <td className="px-4 whitespace-pre">{text}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
