"use client";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** URL form of a filter label: "Awaiting acceptance" → "awaiting-acceptance". */
export function filterSlug(label: string) {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * A list filter kept in a URL query parameter, so it survives refreshes,
 * works with back/forward and can be linked to directly. Unknown values fall
 * back to the default. Changing the filter replaces the current history entry
 * (no history spam). With `enabled` false it is plain component state (used
 * where one page embeds another's list).
 */
export function useUrlFilter<T extends string>(
  key: string,
  options: readonly T[],
  fallback: T,
  enabled = true,
): [T, (value: T) => void] {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [local, setLocal] = useState<T>(fallback);
  if (!enabled) return [local, setLocal];
  const raw = search.get(key);
  const value = options.find((o) => filterSlug(o) === raw) ?? fallback;
  const set = (next: T) => {
    const params = new URLSearchParams(search.toString());
    if (next === fallback) params.delete(key);
    else params.set(key, filterSlug(next));
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  };
  return [value, set];
}
