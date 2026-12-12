import type { Metadata } from "next";
import { Challan } from "../../../../../modules/store/challan";

export const metadata: Metadata = { title: "Challan" };

export default function Page() {
  return <Challan />;
}
