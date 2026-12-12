import type { Metadata } from "next";
import { JobCard } from "../../../../../modules/production/card";

export const metadata: Metadata = { title: "Job card" };

export default function Page() {
  return <JobCard />;
}
