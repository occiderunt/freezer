import { notFound, redirect } from "next/navigation";
import type { LeagueDTO } from "@freezer/shared";
import { auth } from "@/auth";
import { apiServer } from "@/lib/api";
import { LeagueView } from "./LeagueView";

export const dynamic = "force-dynamic";

export default async function LeaguePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await auth();
  if (!session?.apiToken) redirect("/login");

  const league = await apiServer<LeagueDTO>(`/leagues/${id}`, session.apiToken).catch(() => null);
  if (!league) notFound();

  return <LeagueView initialLeague={league} token={session.apiToken} />;
}
