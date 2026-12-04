import type { Metadata } from "next";
import PortalShell from "@/components/portal/PortalShell";

// The staff portal. Its pages are shells: every record is fetched in the browser with the signed-in
// person's own session, and the database decides what that session may see (supabase/migrations).
export const metadata: Metadata = {
  title: { default: "Portal", template: "%s · Portal | 101 Cast Stone" },
  description: "Staff portal for 101 Cast Stone.",
  robots: { index: false, follow: false },
};

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <PortalShell>{children}</PortalShell>;
}
