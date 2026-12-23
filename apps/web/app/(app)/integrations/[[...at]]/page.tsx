import type { Metadata } from "next";
import { Suspense } from "react";
import { IntegrationsModule } from "../../../../modules/integrations";

export const metadata: Metadata = { title: "SalesInbox" };

export default function Page() {
  return <Suspense><IntegrationsModule /></Suspense>;
}
