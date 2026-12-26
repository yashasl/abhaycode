import Link from "next/link";
import { PageHeader } from "#frontend/components/ui.tsx";

export default function NotFound() {
  return (
    <>
      <PageHeader title="Page not found">It may belong to a project that was deleted.</PageHeader>
      <Link href="/">See all projects</Link>
    </>
  );
}
