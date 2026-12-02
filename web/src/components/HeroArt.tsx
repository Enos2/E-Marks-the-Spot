/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/HeroArt.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The illustrated landscape behind the big banner on the home page and the sign-in screens: sky, sun, three layers of mountains, pine trees, and a dotted
 *   trail leading to a map pin.
 *
 * DETAILED EXPLANATION:
 *   It is a drawing made of simple SVG shapes (no image files to download), coloured entirely by theme variables (--art-sky-1, --art-sun, --art-m1 ...),
 *   so every theme gets its own scene: a golden morning for Sunrise, a green valley for Heritage, a glowing dusk for Midnight.
 *   The SVG stretches to fill its container and keeps the mountains at the bottom ("xMidYMax slice"). It is decorative, so screen readers skip it.
 *
 * CONNECTS TO: styles/global.css (.hero-art and the .art-* classes), pages/home.page.tsx, components/Layout.tsx (sign-in screens).
 *
 * AI NOTE: Keep it free of text and of user data. If you want real photos later, replace this component with an image and keep the same container.
 */

const TREES = [28, 66, 104, 702, 740, 778];

export default function HeroArt() {
  return (
    <svg className="hero-art" viewBox="0 0 800 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="heroSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="art-sky-stop-1" />
          <stop offset="1" className="art-sky-stop-2" />
        </linearGradient>
      </defs>
      <rect width="800" height="400" fill="url(#heroSky)" />
      <circle className="art-sun" cx="560" cy="150" r="110" opacity="0.18" />
      <circle className="art-sun" cx="560" cy="150" r="68" opacity="0.9" />
      <path className="art-m1" d="M0 300 L120 210 L200 270 L300 170 L420 280 L520 200 L640 290 L720 230 L800 280 L800 400 L0 400z" />
      <path className="art-m2" d="M0 340 L90 280 L170 320 L280 240 L380 330 L480 270 L600 340 L700 290 L800 330 L800 400 L0 400z" />
      <path className="art-m3" d="M0 380 L100 330 L220 375 L340 320 L470 380 L580 335 L700 380 L800 350 L800 400 L0 400z" />
      {TREES.map((x, i) => (
        <g key={x} className="art-tree" transform={`translate(${x} ${376 - (i % 3) * 8})`}>
          <polygon points="0,-34 11,-10 -11,-10" />
          <polygon points="0,-20 14,8 -14,8" />
          <rect x="-2" y="8" width="4" height="9" />
        </g>
      ))}
      <path className="art-trail" d="M70 394C190 352 250 390 370 342S560 312 650 264" />
      <g transform="translate(650 264)">
        <path className="logo-pin" d="M0 0C0 0 -11 -10 -11 -18a11 11 0 0 1 22 0C11 -10 0 0 0 0z" />
        <circle className="logo-hole" cx="0" cy="-18" r="4.5" />
      </g>
    </svg>
  );
}

// File: web/src/components/HeroArt.tsx
// End of file