import type { Metadata } from "next";
import Link from "next/link";
import SectionTitle from "@/components/SectionTitle";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What 101 Cast Stone collects through this website, why, who handles it, how long it is kept and how to have it removed.",
  alternates: { canonical: "/privacy" },
};

/** Change this date whenever the policy changes. */
const EFFECTIVE = "December 4, 2026";

// Every statement here describes what this website's code does (docs/BACKEND.md). Keep it that way:
// when the site starts collecting something new, add it here in the same change.
export default function Privacy() {
  return (
    <div className="bg-ivory">
      <section className="pb-20 pt-12 md:pt-20">
        <div className="wrap max-w-3xl">
          <SectionTitle>Privacy Policy</SectionTitle>
          <p className="text-small text-clay">Effective {EFFECTIVE}</p>

          <div className="prose-legal mt-10 space-y-10 text-body text-clay">
            <section aria-labelledby="p-short">
              <h2 id="p-short" className="mb-3 text-heading text-basalt">In short</h2>
              <p>
                We collect what you choose to send us about your project, use it to answer you and to quote and build
                your work, and do not sell or share it for advertising. The site sets no advertising or tracking cookies.
              </p>
            </section>

            <section aria-labelledby="p-collect">
              <h2 id="p-collect" className="mb-3 text-heading text-basalt">What we collect</h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>
                  <strong className="text-basalt">Your project inquiry.</strong> Your name and email address, and if you
                  give them, your phone number, company, role, project type, the piece you are asking about, project
                  location, timeline, installation needs, firebox measurements, your message, and any photos or plans you
                  attach.
                </li>
                <li>
                  <strong className="text-basalt">A wall preview you choose to send.</strong> The{" "}
                  <Link href="/on-your-wall" className="text-link">wall preview</Link> works on your photo inside your
                  browser. The photo reaches us only if you press &ldquo;Send this to 101 Cast Stone&rdquo; and then send
                  the inquiry; it is then attached as a picture with the sizes you chose.
                </li>
                <li>
                  <strong className="text-basalt">The camera view.</strong> When you open the live view, your phone&rsquo;s
                  own augmented-reality viewer uses the camera. Nothing from the camera is sent to us.
                </li>
                <li>
                  <strong className="text-basalt">Technical records.</strong> Like any website, our hosting provider
                  records requests to the site (such as IP address, browser and the page asked for) to run and protect it.
                </li>
                <li>
                  <strong className="text-basalt">Staff sign-in.</strong> The staff portal keeps our own staff signed in
                  with a cookie. Visitors to the public site are not asked to sign in.
                </li>
              </ul>
            </section>

            <section aria-labelledby="p-use">
              <h2 id="p-use" className="mb-3 text-heading text-basalt">How we use it</h2>
              <p>
                To answer your inquiry, prepare a quote, design, make and install your work, and keep records of the
                projects we take on. We do not sell your personal information, share it for targeted advertising, or use
                it to make automated decisions about you.
              </p>
            </section>

            <section aria-labelledby="p-who">
              <h2 id="p-who" className="mb-3 text-heading text-basalt">Who handles it for us</h2>
              <p>Only service providers that run the site for us, under their own security and privacy terms:</p>
              <ul className="mt-3 list-disc space-y-2 pl-6">
                <li><strong className="text-basalt">Vercel</strong>, which hosts the website.</li>
                <li><strong className="text-basalt">Supabase</strong>, which stores inquiries and their attachments (in the United States, in a private store that only our staff can open).</li>
                <li><strong className="text-basalt">Resend</strong>, which delivers the email that tells us a new inquiry has arrived.</li>
              </ul>
              <p className="mt-3">
                We may also disclose information if the law requires it, or to protect our rights or someone&rsquo;s safety.
              </p>
            </section>

            <section aria-labelledby="p-keep">
              <h2 id="p-keep" className="mb-3 text-heading text-basalt">How long we keep it</h2>
              <p>
                Inquiries and their attachments are kept while we are discussing or working on your project, and
                afterwards as long as we need them for our business records and warranty or legal obligations. You can
                ask us to delete them at any time, unless we must keep them by law.
              </p>
            </section>

            <section aria-labelledby="p-choices">
              <h2 id="p-choices" className="mb-3 text-heading text-basalt">Your choices and rights</h2>
              <p>
                You can ask us what we hold about you, ask us to correct it, or ask us to delete it. Write to{" "}
                <a href="mailto:info@101caststone.com" className="text-link">info@101caststone.com</a> or call{" "}
                <a href="tel:+18056109278" className="text-link">(805) 610-9278</a>. We will confirm the request comes from
                you before acting on it, and will not treat you differently for making it.
              </p>
              <p className="mt-3">
                <strong className="text-basalt">Do Not Track.</strong> The site does not track you across other websites,
                so it treats every visit the same whether or not your browser sends a Do Not Track or Global Privacy
                Control signal.
              </p>
            </section>

            <section aria-labelledby="p-security">
              <h2 id="p-security" className="mb-3 text-heading text-basalt">Security</h2>
              <p>
                The site is served only over encrypted connections. Inquiries and attachments are kept in private storage
                that the public cannot read; only signed-in staff can open them, and attachments are shown to them through
                links that expire within an hour. No method of storage or transmission is perfectly secure, but we limit
                access to the people who need it.
              </p>
            </section>

            <section aria-labelledby="p-children">
              <h2 id="p-children" className="mb-3 text-heading text-basalt">Children</h2>
              <p>The site is meant for adults planning building projects. We do not knowingly collect information from children under 13.</p>
            </section>

            <section aria-labelledby="p-changes">
              <h2 id="p-changes" className="mb-3 text-heading text-basalt">Changes</h2>
              <p>When this policy changes, we will update it on this page and change the effective date at the top.</p>
            </section>

            <section aria-labelledby="p-contact">
              <h2 id="p-contact" className="mb-3 text-heading text-basalt">Contact</h2>
              <p>
                101 Cast Stone, 1720 El Camino Real, Atascadero, CA 93422 ·{" "}
                <a href="mailto:info@101caststone.com" className="text-link">info@101caststone.com</a> ·{" "}
                <a href="tel:+18056109278" className="text-link">(805) 610-9278</a>
              </p>
            </section>
          </div>
        </div>
      </section>
    </div>
  );
}
