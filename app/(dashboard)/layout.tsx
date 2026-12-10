import type { ReactNode } from "react";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col gallery-canvas text-[#141416]">
      {children}
    </div>
  );
}
