// <model-viewer> is a custom element (public/vendor/model-viewer), not a React component. This tells
// TypeScript it may appear in JSX; its dashed attributes (ar-modes, ar-scale, …) need no declaring.
import type { DetailedHTMLProps, HTMLAttributes } from "react";

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string;
        alt?: string;
        ar?: string;
        loading?: "auto" | "lazy" | "eager";
      };
    }
  }
}
