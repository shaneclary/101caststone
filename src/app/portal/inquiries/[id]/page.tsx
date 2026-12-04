import type { Metadata } from "next";
import InquiryScreen from "@/components/portal/screens/InquiryScreen";

export const metadata: Metadata = { title: "Inquiry" };

export default function Page({ params }: { params: { id: string } }) {
  return <InquiryScreen id={params.id} />;
}
