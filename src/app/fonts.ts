import localFont from "next/font/local";

// The same two typefaces as before (Inter and Cormorant Garamond, the latin subsets of Google's
// variable files, SIL Open Font License: ./fonts/OFL-*.txt), now kept in the repository.
// next/font/google fetched them from Google at every build, and a build failed whenever Google
// answered with extension-less "l/font?kit=…" file addresses, which Next 14's loader cannot parse.

// The weight ranges are the ones the site declared before (Inter 400 to 600, Cormorant 500 to 600), not
// everything the files can do: text asking for less or more (a 400 heading, a 700 <strong>) keeps
// landing on the nearest of those, exactly as it did, so nothing on the pages changes weight.

export const fontSans = localFont({
  src: "./fonts/inter-latin-variable.woff2",
  weight: "400 600",
  style: "normal",
  variable: "--font-sans",
  display: "swap",
});

export const fontDisplay = localFont({
  src: "./fonts/cormorant-garamond-latin-variable.woff2",
  weight: "500 600",
  style: "normal",
  variable: "--font-display",
  display: "swap",
  adjustFontFallback: "Times New Roman",
});
