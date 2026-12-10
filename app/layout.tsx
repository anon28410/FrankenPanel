import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FrankenPanel",
  description: "Stateless control panel for FrankenPHP",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="min-h-full flex flex-col bg-[#FAFAFC] text-[#18181B]">
        {children}
      </body>
    </html>
  );
}
