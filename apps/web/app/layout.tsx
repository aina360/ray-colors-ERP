import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import type { ReactNode } from "react";
import "./globals.css";

// Served from this app, not from Google, once built. opsz gives the headings their tighter, sharper cut.
const inter = Inter({ subsets: ["latin", "latin-ext"], axes: ["opsz"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = { title: { default: "Ray Colors ERP", template: "%s · Ray Colors ERP" } };
export const viewport: Viewport = { themeColor: "#0b2e28" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="font-sans text-sm antialiased">{children}</body>
    </html>
  );
}
