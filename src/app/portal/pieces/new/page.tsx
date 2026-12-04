import type { Metadata } from "next";
import NewPieceScreen from "@/components/portal/screens/NewPieceScreen";

export const metadata: Metadata = { title: "Scan a piece" };

export default function Page() {
  return <NewPieceScreen />;
}
