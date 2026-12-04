import type { Metadata } from "next";
import PieceScreen from "@/components/portal/screens/PieceScreen";

export const metadata: Metadata = { title: "Piece" };

export default function Page({ params }: { params: { id: string } }) {
  return <PieceScreen id={params.id} />;
}
