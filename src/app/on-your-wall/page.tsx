import type { Metadata } from "next";
import Link from "next/link";
import SectionTitle from "@/components/SectionTitle";
import WallPreview from "@/components/wall/WallPreview";
import { WALL_PIECES } from "@/data/wall-pieces";

export const metadata: Metadata = {
  title: "See a Mantel on Your Own Wall",
  description:
    "Take a photo of your fireplace wall, mark one length you know, and place a cast stone mantel on it. Stretch it wider or taller for a rough size, then view it at true size in your room.",
  alternates: { canonical: "/on-your-wall" },
};

const LINK = "text-link underline decoration-nickel underline-offset-4";

export default function OnYourWall({ searchParams }: { searchParams: { piece?: string | string[] } }) {
  // Product pages link here with ?piece=<slug>; it only chooses which piece is placed first.
  const requested = Array.isArray(searchParams.piece) ? searchParams.piece[0] : searchParams.piece;

  return (
    <div className="wrap pb-20 pt-12 md:pb-28 md:pt-20">
      <SectionTitle>See It on Your Wall</SectionTitle>
      <p className="max-w-prose text-lead text-clay">
        Take a photo of your wall, mark one length you know, and place a mantel on it. Stretch it wider or taller and read off a rough
        size. Then look at it at true size in your room, or send it to us with your inquiry.
      </p>

      <div className="mt-10">
        <WallPreview initialPiece={requested} />
      </div>

      <section aria-label="About this tool" className="mt-16 grid gap-10 border-t border-ecru pt-10 md:grid-cols-3">
        <div>
          <h2 className="text-heading">How close is it?</h2>
          <p className="mt-3 text-small text-clay">
            The size is worked out from the one length you mark, so it is as good as that mark and as square-on as the photo. The tool
            says how far off it may be. Treat it as a starting point: measurements are verified before anything is made.{" "}
            <Link href="/faq" className={LINK}>
              How measuring works
            </Link>
            .
          </p>
        </div>
        <div>
          <h2 className="text-heading">Which pieces?</h2>
          <p className="mt-3 text-small text-clay">
            {WALL_PIECES.map((piece, index) => (
              <span key={piece.slug}>
                {index > 0 && (index === WALL_PIECES.length - 1 ? " and " : ", ")}
                <Link href={`/collections/${piece.slug}`} className={LINK}>
                  the {piece.name}
                </Link>
              </span>
            ))}{" "}
            can be placed as pictures. For any other piece, choose the size outline: it shows how much wall a piece of that width and
            height takes up.
          </p>
        </div>
        <div>
          <h2 className="text-heading">Your photo</h2>
          <p className="mt-3 text-small text-clay">
            The photo is worked on in your browser and stays on your device. It reaches us only if you choose “Send this to 101 Cast
            Stone” and then send the inquiry.
          </p>
        </div>
      </section>
    </div>
  );
}
