import { Suspense } from "react";
import { ChainDisputes } from "@/components/chain-disputes";
export const metadata = { title: "Disputes" };
// The list filter lives in the URL (useSearchParams), so render it inside a
// Suspense boundary.
export default function DisputesPage() {
  return (
    <Suspense>
      <ChainDisputes />
    </Suspense>
  );
}
