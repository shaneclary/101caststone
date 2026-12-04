import type { Metadata } from "next";
import PiecesScreen from "@/components/portal/screens/PiecesScreen";

export const metadata: Metadata = { title: "Pieces" };

export default function Page() {
  return <PiecesScreen />;
}
