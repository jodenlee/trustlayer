import { Suspense } from "react";
import { ChainJuror } from "@/components/chain-juror";
export const metadata = { title: "Jury" };
// Embeds the disputes list, which reads URL search params: keep it inside a
// Suspense boundary.
export default function JurorPage() {
  return (
    <Suspense>
      <ChainJuror />
    </Suspense>
  );
}
