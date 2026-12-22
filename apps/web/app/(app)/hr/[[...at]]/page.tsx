import type { Metadata } from "next";
import { Suspense } from "react";
import { HrModule } from "../../../../modules/hr";

export async function generateMetadata({ params }: { params: Promise<{ at?: string[] }> }): Promise<Metadata> {
  const screen = (await params).at?.[0]?.replaceAll("-", " ") ?? "salaries";
  return { title: screen[0]!.toUpperCase() + screen.slice(1) };
}

export default function Page() {
  return <Suspense><HrModule /></Suspense>;
}
