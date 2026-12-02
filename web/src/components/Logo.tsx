/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Logo.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The E Marks the Spot logo as a React component: the mark (a map pin with a target ring above mountain peaks) and the wordmark "E-Marks the Spot".
 *
 * DETAILED EXPLANATION:
 *   THE IDEA: the PIN is "the spot", the RING in it is the target ("X marks the spot"), the PEAKS underneath stand for adventure and the landscapes of Kenya.
 *   <LogoMark /> draws only the symbol; <Logo /> draws the symbol with the wordmark, either stacked (symbol above the words, used in the sidebar) or inline
 *   (symbol beside the words, used in the top bar and on the public pages). "Spot" is drawn in the theme's accent colour.
 *   The colours come from CSS variables (--logo-pin, --logo-peak, --logo-spot, plus --logo-hole and --logo-text that the surrounding area sets), so the logo
 *   changes with the theme automatically. The shapes are SVG, so it is sharp at any size.
 *   A standalone copy with fixed colours lives in web/public/logo.svg (for emails, slides and the README).
 *
 * CONNECTS TO: styles/global.css (the .logo-* classes), components/Layout.tsx, the home and auth screens.
 *
 * AI NOTE: Do not hard-code logo colours here; add or change the --logo-* values in lib/themes.ts.
 */

export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <svg className="logo-mark" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <g transform="translate(0 -2)">
        <path className="logo-pin" d="M32 46C32 46 15 33.5 15 21a17 17 0 0 1 34 0C49 33.5 32 46 32 46z" />
        <circle className="logo-hole" cx="32" cy="21" r="7.5" />
        <circle className="logo-pin" cx="32" cy="21" r="3.2" />
      </g>
      <path className="logo-peaks" d="M6 61L20 48l7 7 9-11 22 17" />
    </svg>
  );
}

export default function Logo({
  size = 40,
  wordmark = true,
  layout = "stacked",
}: {
  size?: number;
  wordmark?: boolean;
  layout?: "stacked" | "inline";
}) {
  return (
    <span className={`logo logo-${layout}`}>
      <LogoMark size={size} />
      {wordmark ? (
        <span className="logo-word" aria-hidden="true">
          <span className="logo-line">E-Marks</span>
          <span className="logo-line">
            the <span className="logo-spot">Spot</span>
          </span>
        </span>
      ) : null}
      <span className="sr-only">E Marks the Spot</span>
    </span>
  );
}

// File: web/src/components/Logo.tsx
// End of file