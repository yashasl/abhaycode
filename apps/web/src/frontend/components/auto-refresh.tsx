"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Reloads the data of the page every few seconds while it is shown. */
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
