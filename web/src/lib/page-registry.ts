/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/page-registry.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The self-registering page system of the E Marks the Spot website. Every file named "*.page.tsx" inside web/src/pages is found
 *   automatically, so adding a new page NEVER requires editing App.tsx (the route table) or Layout.tsx (the menu).
 *
 * DETAILED EXPLANATION:
 *   HOW A PAGE REGISTERS ITSELF: a page file exports a React component as its default export and a `route` object:
 *       export const route: PageRoute = { path: "/my-marks", access: "auth", title: "My Marks", nav: { label: "My Marks", order: 20 } };
 *       export default function MyMarksPage() { ... }
 *   A file that holds several small pages may instead export `pages: PageEntry[]` (a list of { route, Component }).
 *   ACCESS RULES (enforced by the guard in App.tsx):
 *       "public"  anyone          "guest"  only signed-OUT visitors (sign-in, register)
 *       "auth"    signed-in users "admin"  signed-in users with an admin role
 *     These rules improve the experience only; the REAL protection is the server, which checks the access token on every API call.
 *   MENU: if `nav` is present the page appears in the top menu (area "main", sorted by `order`). Pages with access "auth" show only when
 *   signed in; "admin" only for admins; "guest" only when signed out.
 *   HOW IT WORKS: Vite's import.meta.glob loads every matching page module at build time ("eager"), and collect() turns the modules into
 *   one sorted list (pageEntries). A page that forgets to export a route is skipped with a console warning, so one mistake cannot break the site.
 *
 * USED BY: web/src/App.tsx (routes) and web/src/components/Layout.tsx (menu).
 *
 * AI NOTE: Do not import page components directly into App.tsx. Create a new "*.page.tsx" file instead. Route paths follow React Router
 *          syntax (":id" for parameters). Keep paths unique.
 */
import type { ComponentType } from "react";

export type PageAccess = "public" | "guest" | "auth" | "admin";

export interface PageNav {
  label: string;
  /** Lower numbers appear first in the menu. */
  order: number;
  area?: "main";
}

export interface PageRoute {
  path: string;
  access: PageAccess;
  title: string;
  nav?: PageNav;
}

export interface PageEntry {
  route: PageRoute;
  Component: ComponentType;
}

interface PageModule {
  default?: ComponentType;
  route?: PageRoute;
  pages?: PageEntry[];
}

const modules = import.meta.glob<PageModule>("../pages/**/*.page.tsx", { eager: true });

function collect(): PageEntry[] {
  const entries: PageEntry[] = [];
  for (const [file, mod] of Object.entries(modules)) {
    if (mod.pages) {
      entries.push(...mod.pages);
    } else if (mod.default && mod.route) {
      entries.push({ route: mod.route, Component: mod.default });
    } else {
      console.warn(`[pages] ${file} was skipped: it must export a default component and a "route" (or a "pages" list).`);
    }
  }
  return entries;
}

export const pageEntries: PageEntry[] = collect();

/** The pages that belong in the top menu for the current visitor, in order. */
export function menuEntries(state: { authenticated: boolean; admin: boolean }): PageEntry[] {
  return pageEntries
    .filter((entry) => {
      if (!entry.route.nav) return false;
      switch (entry.route.access) {
        case "public":
          return true;
        case "guest":
          return !state.authenticated;
        case "auth":
          return state.authenticated;
        case "admin":
          return state.authenticated && state.admin;
      }
    })
    .sort((a, b) => (a.route.nav?.order ?? 0) - (b.route.nav?.order ?? 0));
}

// File: web/src/lib/page-registry.ts
// End of file