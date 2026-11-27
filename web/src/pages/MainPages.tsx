/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/MainPages.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The main (non-account) pages of the E Marks the Spot website: the public Home page, the signed-in "My Marks" page,
 *   and the "Page not found" page.
 *
 * DETAILED EXPLANATION:
 *   HomePage
 *     - A landing page that explains the idea: mark a spot, keep the memory, share it, play treasure hunts, and get help
 *       when lost. The call-to-action buttons depend on the visitor: guests see "Create your account" and "Sign in",
 *       signed-in users see "Open My Marks".
 *     - The FEATURES list near the top drives the feature cards, so adding a card means adding one object to that list.
 *
 *   MyMarksPage  (protected by RequireAuth in App.tsx)
 *     - Greets the signed-in user by display name. For now it shows an empty state, because the marks API on the server is
 *       not built yet. When the "marks" server module exists, this page will list the user's marks (photos, place, date,
 *       likes and comments) and show the "Mark this spot" button with the map and footstep trail.
 *
 *   NotFoundPage
 *     - Friendly 404 page with a link home.
 *
 * CONNECTS TO: web/src/lib/auth.tsx (useAuth), web/src/styles/global.css (hero, grid, card, empty-state classes).
 *
 * AI NOTE: When the marks API is ready, fetch data inside MyMarksPage through a wrapper in web/src/lib/api.ts (marksApi),
 *          never with raw fetch(). Render all user-written text as plain text (React does this by default); never use
 *          dangerouslySetInnerHTML for user content.
 */
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";

interface Feature {
  icon: string;
  title: string;
  text: string;
}

const FEATURES: Feature[] = [
  { icon: "📍", title: "Mark the spot", text: "Pin the exact place you have been, with the date, a description and how you got there." },
  { icon: "👣", title: "Trace your footsteps", text: "Record the trail you walked so you can find the spot again, even if you are bad with directions." },
  { icon: "📸", title: "Keep the memory", text: "Add photos to each mark and share them with friends, or keep everything private." },
  { icon: "💬", title: "Like, comment, reshare", text: "Follow explorers, see their favourite places and restaurants, and join the conversation." },
  { icon: "🗺️", title: "Treasure hunts", text: "Create open or invite-only hunts with friends, with checkpoints and a built-in chat." },
  { icon: "🆘", title: "I am lost button", text: "Alert trusted contacts and nearby helpers when you need directions or help." },
];

export function HomePage() {
  const { status } = useAuth();

  return (
    <>
      <section className="hero">
        <h1>Mark the places you have been.</h1>
        <p>
          E Marks the Spot lets you pin your adventures to the map, keep the photos and stories, and share the fun with friends.
          Never lose a good memory or a good place again.
        </p>
        <div className="hero-actions">
          {status === "authenticated" ? (
            <Link to="/my-marks" className="btn btn-primary">
              Open My Marks
            </Link>
          ) : (
            <>
              <Link to="/register" className="btn btn-primary">
                Create your account
              </Link>
              <Link to="/login" className="btn btn-secondary">
                Sign in
              </Link>
            </>
          )}
        </div>
      </section>

      <section className="grid" aria-label="What you can do">
        {FEATURES.map((feature) => (
          <article className="card" key={feature.title}>
            <div className="card-icon" aria-hidden="true">
              {feature.icon}
            </div>
            <h3>{feature.title}</h3>
            <p className="muted">{feature.text}</p>
          </article>
        ))}
      </section>
    </>
  );
}

export function MyMarksPage() {
  const { user } = useAuth();

  return (
    <>
      <h1>Hello, {user?.displayName ?? "explorer"} 👋</h1>
      <p className="muted">This is your personal map of memories.</p>

      <div className="card empty-state">
        <div className="card-icon" aria-hidden="true">
          📍
        </div>
        <h2>No marks yet</h2>
        <p className="muted">
          Marking spots is coming very soon. When it is ready, this page will show every place you have marked, with photos,
          dates and your footstep trail.
        </p>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Coming next</h3>
        <ul className="checklist">
          <li>📍 Mark this spot with one tap</li>
          <li>👣 Footstep trails and transport mode</li>
          <li>📸 Photos, likes, comments and reshares</li>
          <li>🗺️ Treasure hunts and chat</li>
        </ul>
      </div>
    </>
  );
}

export function NotFoundPage() {
  return (
    <div className="card empty-state">
      <div className="card-icon" aria-hidden="true">
        🧭
      </div>
      <h1>Page not found</h1>
      <p className="muted">That spot is not on our map.</p>
      <Link to="/" className="btn btn-primary">
        Back to Home
      </Link>
    </div>
  );
}

// File: web/src/pages/MainPages.tsx
// End of file