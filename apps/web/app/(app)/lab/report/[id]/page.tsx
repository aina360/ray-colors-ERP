import type { Metadata } from "next";
import { QcReport } from "../../../../../modules/lab/report";

export const metadata: Metadata = { title: "QC report" };

export default function Page() {
  return <QcReport />;
}
