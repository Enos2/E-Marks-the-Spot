/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/legal.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The legal pages of E Marks the Spot, open to everyone (signed in or not): /legal (the index), /privacy (Privacy Policy), /terms (Terms of Use) and /safety (Safety).
 *
 * DETAILED EXPLANATION:
 *   - The text lives in lib/legal-content.ts (plain data). This file only displays it: a title, a summary, the date it was last updated, a short list of contents with links to each
 *     section, the sections with their paragraphs and bullet points, and links to the other legal pages.
 *   - While LEGAL.draft is true in lib/legal-content.ts, every page shows a clear "draft" notice. Set it to false only after a lawyer has reviewed the texts and the placeholders are filled in.
 *   - The pages are linked from the footer (signed in and signed out), from the user menu ("Privacy, terms and safety") and from the sign-up form.
 *   This file exports a LIST of pages (see lib/page-registry.ts), so no menu entry or routing file needs to change.
 *
 * CONNECTS TO: lib/legal-content.ts, components/ui.tsx, lib/page-registry.ts.
 */
import { Link } from "react-router-dom";
import { Notice, PageHeader } from "../components/ui";
import { LEGAL, LEGAL_DOCS, LEGAL_ORDER, type LegalDoc } from "../lib/legal-content";
import type { PageEntry } from "../lib/page-registry";
import "../styles/pages.css";

function DraftNotice() {
  return LEGAL.draft ? (
    <Notice kind="warn">
      <strong>Draft.</strong> This text is a draft that has not yet been reviewed by a lawyer, and some details in [square brackets] are still to be filled in. It describes how the app works today.
    </Notice>
  ) : null;
}

function DocView({ doc }: { doc: LegalDoc }) {
  return (
    <>
      <PageHeader
        title={doc.title}
        subtitle={doc.summary}
        actions={
          <Link to="/legal" className="btn btn-secondary">
            All legal pages
          </Link>
        }
      />
      <DraftNotice />
      <div className="card settings-card" style={{ maxWidth: 820 }}>
        <span className="muted small">Last updated {doc.updated}</span>

        <nav aria-label="Contents">
          <strong>Contents</strong>
          <ol style={{ margin: "6px 0 0", paddingLeft: 20, display: "grid", gap: 2 }}>
            {doc.sections.map((section, index) => (
              <li key={section.heading}>
                <a href={`#section-${index + 1}`}>{section.heading}</a>
              </li>
            ))}
          </ol>
        </nav>

        {doc.sections.map((section, index) => (
          <section key={section.heading} id={`section-${index + 1}`} style={{ display: "grid", gap: 8 }}>
            <h2 style={{ fontSize: "1.1rem", margin: "18px 0 0" }}>{section.heading}</h2>
            {section.paragraphs?.map((paragraph) => (
              <p key={paragraph} style={{ margin: 0 }}>
                {paragraph}
              </p>
            ))}
            {section.bullets ? (
              <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 6 }}>
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        <div className="row" style={{ marginTop: 16 }}>
          {LEGAL_ORDER.filter((slug) => slug !== doc.slug).map((slug) => (
            <Link key={slug} to={`/${slug}`} className="btn btn-ghost">
              {LEGAL_DOCS[slug].title}
            </Link>
          ))}
        </div>
      </div>
    </>
  );
}

function LegalIndex() {
  return (
    <>
      <PageHeader title="Privacy, terms and safety" subtitle="Plain-language rules for using E Marks the Spot, and how we look after your data." />
      <DraftNotice />
      <div className="cards-grid">
        {LEGAL_ORDER.map((slug) => (
          <Link key={slug} to={`/${slug}`} className="card stack">
            <strong>{LEGAL_DOCS[slug].title}</strong>
            <span className="muted">{LEGAL_DOCS[slug].summary}</span>
            <span className="muted small">Last updated {LEGAL_DOCS[slug].updated}</span>
          </Link>
        ))}
      </div>
      <p className="muted small">Questions? Write to {LEGAL.contactEmail}.</p>
    </>
  );
}

export const pages: PageEntry[] = [
  { route: { path: "/legal", access: "public", title: "Privacy, terms and safety" }, Component: LegalIndex },
  ...LEGAL_ORDER.map((slug): PageEntry => ({
    route: { path: `/${slug}`, access: "public", title: LEGAL_DOCS[slug].title },
    Component: () => <DocView doc={LEGAL_DOCS[slug]} />,
  })),
];

// File: web/src/pages/legal.page.tsx
// End of file