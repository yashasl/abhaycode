import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { Tone } from "#frontend/lib/format.ts";

const TONES: Record<Tone, string> = {
  critical: "text-critical border-critical",
  high: "text-high border-high",
  medium: "text-medium border-medium",
  low: "text-low border-low",
  good: "text-good border-good",
  neutral: "text-soft border-line",
};

/** Always shows text, so colour is never the only signal. */
export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`inline-block rounded-full border px-2.5 py-0.5 text-sm font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>
);

const BUTTONS = {
  primary: "border-accent bg-accent text-on-accent hover:opacity-90",
  plain: "border-line bg-panel text-ink hover:bg-inset",
  danger: "border-critical bg-panel text-critical hover:bg-inset",
};

export const Button = ({ look = "plain", className = "", ...props }: ComponentProps<"button"> & { look?: keyof typeof BUTTONS }) => (
  <button type="button" className={`rounded-md border px-4 py-2 font-medium disabled:opacity-60 ${BUTTONS[look]} ${className}`} {...props} />
);

/** Looks like a button and saves a file. */
export const DownloadLink = ({ look = "plain", ...props }: ComponentProps<"a"> & { look?: keyof typeof BUTTONS }) => (
  <a download className={`rounded-md border px-4 py-2 font-medium no-underline ${BUTTONS[look]}`} {...props} />
);

export const Notice = ({ tone = "neutral", title, children }: { tone?: Tone; title?: string; children?: ReactNode }) => (
  <div className={`rounded-md border-l-4 bg-inset px-4 py-3 ${TONES[tone]}`}>
    {title && <p className="font-semibold">{title}</p>}
    {children && <div className="text-ink wrap-anywhere">{children}</div>}
  </div>
);

export const ErrorText = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="empty:hidden">
    {children ? <p className="mt-2 font-medium text-critical">{children}</p> : null}
  </div>
);

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="rounded-lg border border-dashed border-line p-6 text-center">
    <p className="font-semibold">{title}</p>
    <div className="mx-auto mt-1 max-w-prose text-soft">{children}</div>
  </div>
);

export const PageHeader = ({ trail, title, children }: { trail?: { href: string; label: string }[]; title: string; children?: ReactNode }) => (
  <header className="mb-6">
    {trail && (
      <nav aria-label="Path" className="mb-2 text-sm">
        <ol className="flex flex-wrap gap-x-2">
          {trail.map(({ href, label }) => (
            <li key={href}>
              <Link href={href}>{label}</Link> <span aria-hidden="true">/</span>
            </li>
          ))}
        </ol>
      </nav>
    )}
    <h1 className="wrap-anywhere">{title}</h1>
    {children && <div className="mt-2 text-soft">{children}</div>}
  </header>
);

export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[max-content_1fr]">
    {items.map(([name, value]) => (
      <div key={name} className="contents">
        <dt className="text-soft">{name}</dt>
        <dd className="mb-2 wrap-anywhere sm:mb-0">{value}</dd>
      </div>
    ))}
  </dl>
);
