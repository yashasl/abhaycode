"use client";

import { Button, PageHeader } from "#frontend/components/ui.tsx";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <>
      <PageHeader title="This page could not be loaded">Check that the database is running (npm run database), then try again.</PageHeader>
      <Button look="primary" onClick={reset}>Try again</Button>
    </>
  );
}
