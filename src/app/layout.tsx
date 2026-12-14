import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Lightroom Screenshot Cleaner",
  description:
    "Automatically remove top notification bars, Lightroom toolbars, and bottom navigation bars from mobile screenshots.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
