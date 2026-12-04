import type { Metadata } from "next";
import InquiriesScreen from "@/components/portal/screens/InquiriesScreen";

export const metadata: Metadata = { title: "Inquiries" };

export default function Page() {
  return <InquiriesScreen />;
}
