"use client";
import { useSyncExternalStore } from "react";
import { SIDEBAR_KEY } from "./sidebar-key";

/**
 * Desktop sidebar collapse preference. Stored per browser only (a cosmetic
 * convenience); the root layout applies it to <html data-sidebar> before first
 * paint so the layout does not jump after hydration.
 */
const EVENT = "tl-sidebar-change";

function read() {
  return document.documentElement.dataset.sidebar === "collapsed";
}
function subscribe(callback: () => void) {
  window.addEventListener(EVENT, callback);
  return () => window.removeEventListener(EVENT, callback);
}

let settle: ReturnType<typeof setTimeout> | undefined;
export function setSidebarCollapsed(collapsed: boolean) {
  // Width/margin transitions run only for an explicit toggle, never on load,
  // resize or breakpoint changes.
  const root = document.documentElement;
  root.dataset.sidebarAnimating = "";
  clearTimeout(settle);
  settle = setTimeout(() => delete root.dataset.sidebarAnimating, 300);
  if (collapsed) document.documentElement.dataset.sidebar = "collapsed";
  else delete document.documentElement.dataset.sidebar;
  try {
    if (collapsed) localStorage.setItem(SIDEBAR_KEY, "collapsed");
    else localStorage.removeItem(SIDEBAR_KEY);
  } catch {
    // Storage can be unavailable (private mode); the layout still works.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The server snapshot is "expanded"; React reconciles after hydration. */
export function useSidebarCollapsed() {
  return useSyncExternalStore(subscribe, read, () => false);
}
