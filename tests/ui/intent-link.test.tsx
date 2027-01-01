// @vitest-environment jsdom
/** <IntentLink>: next/link that fetches its page on hover, touch or focus, not on sight. */
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { IntentLink } from "@/components/IntentLink";

const prefetch = vi.hoisted(() => vi.fn());
vi.mock("next/link", () => ({
  default: ({ prefetch: p, ...props }: ComponentProps<"a"> & { prefetch?: boolean | null }) => {
    prefetch(p);
    return <a {...props} />;
  },
}));

afterEach(() => {
  cleanup();
  prefetch.mockClear();
});

describe("IntentLink", () => {
  it.each([
    ["the pointer reaches it", fireEvent.pointerEnter],
    ["it is touched", fireEvent.touchStart],
    ["it gets keyboard focus", fireEvent.focus],
  ])("fetches the page once %s, not before", (_name, reach) => {
    render(<IntentLink href="/banks/cbe">CBE</IntentLink>);
    expect(prefetch).toHaveBeenLastCalledWith(false);
    reach(screen.getByRole("link"));
    // null is next/link's own default: fetch now.
    expect(prefetch).toHaveBeenLastCalledWith(null);
  });

  it("is a normal link in the page's HTML, with its props kept", () => {
    const html = renderToString(<IntentLink href="/banks/cbe" className="row" aria-label="CBE status">CBE</IntentLink>);
    expect(html).toBe('<a href="/banks/cbe" class="row" aria-label="CBE status">CBE</a>');
  });
});
