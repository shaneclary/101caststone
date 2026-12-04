import type { Metadata } from "next";
import SectionTitle from "@/components/SectionTitle";

export const metadata: Metadata = {
  title: "Accessibility",
  description: "101 Cast Stone's commitment to an accessible website: the standard we build to, how it is checked, known limits, and how to reach us.",
  alternates: { canonical: "/accessibility" },
};

const REVIEWED = "December 4, 2026";

// The checks named here are the ones in scripts/qa (audit.mjs, layout-scan.mjs, portal-flows.mjs).
export default function Accessibility() {
  return (
    <div className="bg-ivory">
      <section className="pb-20 pt-12 md:pt-20">
        <div className="wrap max-w-3xl">
          <SectionTitle>Accessibility</SectionTitle>
          <p className="text-small text-clay">Last reviewed {REVIEWED}</p>

          <div className="mt-10 space-y-10 text-body text-clay">
            <section aria-labelledby="a-goal">
              <h2 id="a-goal" className="mb-3 text-heading text-basalt">Our aim</h2>
              <p>
                We want everyone to be able to browse our work and reach us. This site is built to the Web Content
                Accessibility Guidelines (WCAG) 2.1, level AA.
              </p>
            </section>

            <section aria-labelledby="a-how">
              <h2 id="a-how" className="mb-3 text-heading text-basalt">How it is checked</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>Every page is tested with automated accessibility checks (axe) on phone and desktop sizes, with and without reduced motion.</li>
                <li>Every page is checked at 23 screen sizes and with enlarged text for anything cut off, covered or out of reach.</li>
                <li>The menus, photo viewers, inquiry form and wall preview can be used with a keyboard alone, and announce their changes to screen readers.</li>
                <li>Every photo has a text description.</li>
              </ul>
            </section>

            <section aria-labelledby="a-limits">
              <h2 id="a-limits" className="mb-3 text-heading text-basalt">Known limits</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>The live camera view of the wall preview depends on your phone&rsquo;s own augmented-reality viewer. Every size it shows is also written on the page.</li>
                <li>Placing a piece on your wall photo is easiest by dragging; each handle can also be moved with the arrow keys.</li>
              </ul>
            </section>

            <section aria-labelledby="a-contact">
              <h2 id="a-contact" className="mb-3 text-heading text-basalt">If something is in your way</h2>
              <p>
                Tell us and we will help directly and fix the page. Email{" "}
                <a href="mailto:info@101caststone.com" className="text-link">info@101caststone.com</a> or call{" "}
                <a href="tel:+18056109278" className="text-link">(805) 610-9278</a>.
              </p>
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}
