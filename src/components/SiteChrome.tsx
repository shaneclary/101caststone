"use client";

import { usePathname } from "next/navigation";

/**
 * Wraps the public site's header, footer and tab bar in the root layout. The staff portal
 * (/portal) is a working tool with its own navigation, so they are left out there.
 */
export default function SiteChrome({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return pathname === "/portal" || pathname.startsWith("/portal/") ? null : <>{children}</>;
}
