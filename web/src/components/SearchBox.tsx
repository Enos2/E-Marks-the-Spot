/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/SearchBox.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   A search box with suggestions: as the member types, a list shows tags, places and mark titles that exist, and "Did you mean ...?" appears when nothing matches.
 *
 * DETAILED EXPLANATION:
 *   - The box waits 250 ms after typing stops before asking the server, and ignores answers that arrive late (only the newest typing counts).
 *   - Keyboard: Arrow Down / Up move through the list, Enter picks the highlighted suggestion (or just submits the form when none is highlighted), Escape closes the list.
 *   - Clicking a suggestion calls onPick(text), which the page uses to search right away. The list also closes when the box loses focus.
 *   - Accessible: it is a combobox with a listbox and options, and announces the highlighted option.
 *   - If suggestions cannot be loaded (offline, server error), the box simply works as a normal input.
 *
 * CONNECTS TO: lib/suggest-api.ts, pages/explore.page.tsx (Search tab).
 */
import { useEffect, useRef, useState } from "react";
import { suggestApi, type SuggestionItem } from "../lib/suggest-api";

const TYPE_LABEL: Record<SuggestionItem["type"], string> = { tag: "Tag", place: "Place", title: "Mark" };
const TYPE_ICON: Record<SuggestionItem["type"], string> = { tag: "#", place: "📍", title: "📝" };

export default function SearchBox({
  id,
  value,
  onChange,
  onPick,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onPick: (text: string) => void;
  placeholder?: string;
}) {
  const [items, setItems] = useState<SuggestionItem[]>([]);
  const [didYouMean, setDidYouMean] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const latest = useRef(0);

  useEffect(() => {
    const text = value.trim();
    if (text.length < 1) {
      setItems([]);
      setDidYouMean(null);
      return;
    }
    const ticket = ++latest.current;
    const timer = window.setTimeout(() => {
      suggestApi
        .suggest(text)
        .then((result) => {
          if (ticket !== latest.current) return;
          setItems(result.suggestions);
          setDidYouMean(result.didYouMean);
          setActive(-1);
        })
        .catch(() => {
          if (ticket !== latest.current) return;
          setItems([]);
          setDidYouMean(null);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [value]);

  function pick(text: string) {
    setOpen(false);
    setActive(-1);
    onPick(text);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" && items.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((index) => (index + 1) % items.length);
    } else if (event.key === "ArrowUp" && items.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((index) => (index <= 0 ? items.length - 1 : index - 1));
    } else if (event.key === "Enter" && open && active >= 0 && items[active]) {
      event.preventDefault();
      pick(items[active]!.text);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && items.length > 0;
  const showDidYouMean = open && items.length === 0 && didYouMean !== null;

  return (
    <div style={{ position: "relative" }}>
      <input
        id={id}
        type="search"
        role="combobox"
        aria-expanded={showList}
        aria-controls={`${id}-list`}
        aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {showList ? (
        <ul
          id={`${id}-list`}
          role="listbox"
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            left: 0,
            right: 0,
            zIndex: 30,
            margin: 0,
            padding: 6,
            listStyle: "none",
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            boxShadow: "var(--shadow-lg)",
          }}
        >
          {items.map((item, index) => (
            <li
              key={`${item.type}-${item.text}`}
              id={`${id}-opt-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(item.text);
              }}
              onMouseEnter={() => setActive(index)}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "center",
                padding: "8px 10px",
                borderRadius: 8,
                cursor: "pointer",
                background: index === active ? "var(--surface-2)" : "transparent",
              }}
            >
              <span aria-hidden="true">{TYPE_ICON[item.type]}</span>
              <span style={{ flex: 1 }}>{item.text}</span>
              <span className="muted small">{TYPE_LABEL[item.type]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {showDidYouMean ? (
        <div
          style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 30, padding: 10, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, boxShadow: "var(--shadow-lg)" }}
        >
          <span className="muted small">No matches yet. Did you mean </span>
          <button type="button" className="link-btn" onMouseDown={(event) => { event.preventDefault(); pick(didYouMean!); }}>
            {didYouMean}
          </button>
          <span className="muted small">?</span>
        </div>
      ) : null}
    </div>
  );
}

// File: web/src/components/SearchBox.tsx
// End of file