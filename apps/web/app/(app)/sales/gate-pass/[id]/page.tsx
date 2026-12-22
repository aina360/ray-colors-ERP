import type { Metadata } from "next";
import { GatePassPrint } from "../../../../../modules/sales/gate-pass";

export const metadata: Metadata = { title: "Gate pass" };

export default function Page() {
  return <GatePassPrint />;
}
