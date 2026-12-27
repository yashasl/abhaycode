import type { Metadata } from "next";
import Link from "next/link";
import "#frontend/styles/globals.css";

export const metadata: Metadata = { title: { default: "Abhay", template: "%s | Abhay" }, description: "Review and test security fixes for JavaScript, TypeScript and Python projects" };
// Every page shows current data, and the security policy needs a new nonce each time.
export const dynamic = "force-dynamic";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:bg-panel focus:p-2">Skip to content</a>
        <div className="border-b border-line bg-panel">
          <div className="mx-auto flex max-w-6xl items-baseline gap-3 px-4 py-3">
            <Link href="/" className="text-xl font-semibold tracking-tight no-underline">Abhay</Link>
            <span className="text-sm text-soft">Find, understand and test security fixes</span>
          </div>
        </div>
        <main id="main" className="mx-auto w-full max-w-6xl grow px-4 py-8">{children}</main>
        <footer className="border-t border-line">
          <p className="mx-auto max-w-6xl px-4 py-4 text-sm text-soft">
            Abhay checks only what its rules cover. A project without findings can still have security problems. Nothing is changed, merged or published without your decision.
          </p>
        </footer>
      </body>
    </html>
  );
}
