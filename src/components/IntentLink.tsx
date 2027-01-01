"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * A link that fetches its page when someone points at it, touches it or tabs
 * to it. A plain next/link fetches as soon as it is on screen: one visit to a
 * bank page pulled in parts of 9 to 12 other pages that few people open.
 */
export function IntentLink(props: Omit<ComponentProps<typeof Link>, "prefetch" | "onPointerEnter" | "onTouchStart" | "onFocus">) {
  const [intent, setIntent] = useState(false);
  const show = () => setIntent(true);
  // null is next/link's default: fetch the page now.
  return <Link {...props} prefetch={intent ? null : false} onPointerEnter={show} onTouchStart={show} onFocus={show} />;
}
