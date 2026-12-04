import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SIDEBAR_BOOT_SCRIPT } from "@/lib/sidebar-key";
export const metadata: Metadata = {
  title: {
    default: "TrustLayer",
    template: "%s · TrustLayer",
  },
  description:
    "Milestone escrow and juror-based dispute resolution for freelance work.",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // Sidebar preference and automatic compact mode are applied before first
    // paint (no layout flash); React never renders these attributes, so
    // hydration is unaffected.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SIDEBAR_BOOT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
