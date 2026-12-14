import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Photo Editing Vibes — Image & Slide Studio",
  description:
    "Automatically remove top notification bars, editor toolbars, and bottom navigation bars from mobile screenshots, and compose carousel slides.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
