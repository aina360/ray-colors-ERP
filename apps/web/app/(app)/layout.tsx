import type { ReactNode } from "react";
import { Shell } from "../../shared/shell";

// Everything in this folder needs a signed-in person.
export default function Layout({ children }: { children: ReactNode }) {
  return <Shell>{children}</Shell>;
}
