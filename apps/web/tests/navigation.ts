import type { Page } from "@playwright/test";

export type Destination =
  "Overview" | "Projects" | "Disputes" | "Jury" | "Transactions" | "Profile";

/**
 * Navigate the way a user would on this viewport: the sidebar on desktop,
 * the bottom bar on phones and tablets (Jury and Transactions via Profile).
 */
export async function navigate(page: Page, destination: Destination) {
  const sidebar = page.getByRole("navigation", {
    name: "Workspace navigation",
  });
  if (await sidebar.isVisible()) {
    await sidebar.getByRole("link", { name: destination, exact: true }).click();
    return;
  }
  const bottom = page.getByRole("navigation", { name: "Primary" });
  const direct: Partial<Record<Destination, string>> = {
    Overview: "Home",
    Projects: "Projects",
    Disputes: "Disputes",
    Profile: "Profile",
  };
  const label = direct[destination];
  if (label) {
    await bottom.getByRole("link", { name: label, exact: true }).click();
    return;
  }
  await bottom.getByRole("link", { name: "Profile", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Account shortcuts" })
    .getByRole("link", {
      name: destination === "Jury" ? "Jury workspace" : destination,
      exact: true,
    })
    .click();
}
