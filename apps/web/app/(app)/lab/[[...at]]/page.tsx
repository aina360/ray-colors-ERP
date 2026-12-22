import type { Metadata } from "next";
import { Suspense } from "react";
import { LabModule } from "../../../../modules/lab";

export async function generateMetadata({ params }: { params: Promise<{ at?: string[] }> }): Promise<Metadata> {
  const screen = (await params).at?.[0]?.replaceAll("-", " ") ?? "lab requests";
  return { title: screen[0]!.toUpperCase() + screen.slice(1) };
}

export default function Page() {
  return <Suspense><LabModule /></Suspense>;
}
