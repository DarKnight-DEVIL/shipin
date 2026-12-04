import type { Metadata } from "next";

import CorridorPage from "@/components/marketing/CorridorPage";
import { CORRIDORS, corridorMetadata } from "@/config/corridors";

const corridor = CORRIDORS[3];

export const metadata: Metadata = corridorMetadata(corridor);

export default function Page() {
  return <CorridorPage corridor={corridor} />;
}
