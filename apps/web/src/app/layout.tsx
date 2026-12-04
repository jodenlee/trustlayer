import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SIDEBAR_KEY } from "@/lib/sidebar-key";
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
    // The sidebar preference is applied before first paint (no layout flash);
    // React never renders this attribute, so hydration is unaffected.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem("${SIDEBAR_KEY}")==="collapsed")document.documentElement.dataset.sidebar="collapsed"}catch(e){}`,
          }}
        />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
