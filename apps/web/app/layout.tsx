import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Served from this app, not from Google, once built. Its figures line up in columns.
const plex = IBM_Plex_Sans({ subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"], variable: "--font-plex", display: "swap" });

export const metadata: Metadata = { title: { default: "Ray Colors ERP", template: "%s · Ray Colors ERP" } };
export const viewport: Viewport = { themeColor: "#0b2e28" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={plex.variable}>
      <body className="font-sans text-sm antialiased">{children}</body>
    </html>
  );
}
