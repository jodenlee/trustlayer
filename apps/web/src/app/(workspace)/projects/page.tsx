import { Suspense } from "react";
import { ChainProjects } from "@/components/chain-projects";
export const metadata = { title: "Projects" };
// The list filter lives in the URL (useSearchParams), so render it inside a
// Suspense boundary.
export default function ProjectsPage() {
  return (
    <Suspense>
      <ChainProjects />
    </Suspense>
  );
}
