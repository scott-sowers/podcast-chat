import { notFound } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { auth } from "@clerk/nextjs/server";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { getEpisodes } from "@/lib/taddy";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Clock, Calendar, Radio } from "lucide-react";
import { SyncButton } from "@/components/sync/sync-button";
import { getRealtimeToken } from "@/lib/actions/sync";

const EPISODES_PER_PAGE = 25;

interface PodcastPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}

export default async function PodcastPage({
  params,
  searchParams,
}: PodcastPageProps) {
  const { id } = await params;
  const { page: pageParam } = await searchParams;
  const page = Math.max(1, Number(pageParam) || 1);

  const { userId } = await auth();
  const supabase = await createClient();
  const adminClient = createAdminClient();

  // Fetch podcast from database
  const { data: podcast, error } = await supabase
    .from("podcasts")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !podcast) {
    notFound();
  }

  // Fetch episodes from Taddy
  const episodes = await getEpisodes(
    podcast.taddy_uuid,
    page,
    EPISODES_PER_PAGE,
  );
  const hasMore = episodes.length === EPISODES_PER_PAGE;
  const hasPrevious = page > 1;

  // Generate realtime token for sync tracking
  const accessToken = await getRealtimeToken();

  // Get user profile for synced episodes lookup
  const { data: profile } = await supabase
    .from("user_profiles")
    .select("id")
    .eq("clerk_user_id", userId)
    .single();

  // Fetch user's synced episodes
  const { data: syncedEpisodes } = profile
    ? await supabase
        .from("user_synced_episodes")
        .select("episode_id")
        .eq("user_id", profile.id)
    : { data: null };

  const syncedEpisodeIds = new Set(
    syncedEpisodes?.map((e) => e.episode_id) || [],
  );

  // Upsert episodes to database (ensures they exist for sync)
  const episodeUpserts = episodes.map((ep) => ({
    podcast_id: podcast.id,
    taddy_uuid: ep.uuid,
    guid: ep.guid,
    name: ep.name,
    description: ep.description,
    audio_url: ep.audioUrl,
    duration: ep.duration,
    published_at: ep.datePublished
      ? new Date(ep.datePublished * 1000).toISOString()
      : null,
  }));

  const { data: dbEpisodes } = await adminClient
    .from("episodes")
    .upsert(episodeUpserts, { onConflict: "taddy_uuid" })
    .select("id, taddy_uuid");

  const episodeIdMap = new Map(
    dbEpisodes?.map((e) => [e.taddy_uuid, e.id]) || [],
  );

  return (
    <div className="space-y-8">
      {/* Back link */}
      <Link
        href="/library"
        className="text-muted-foreground hover:text-foreground inline-flex items-center text-sm transition-colors"
      >
        <ArrowLeft className="mr-1 h-4 w-4" />
        Back to Library
      </Link>

      {/* Podcast Header */}
      <header className="flex gap-6">
        <div className="bg-card size-40 shrink-0 overflow-hidden rounded-xl shadow-lg">
          {podcast.image_url ? (
            <Image
              src={podcast.image_url}
              alt={podcast.name}
              width={160}
              height={160}
              className="size-full object-cover"
            />
          ) : (
            <div className="bg-muted flex size-full items-center justify-center">
              <Radio className="text-muted-foreground size-16" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-foreground truncate text-2xl font-bold">
            {podcast.name}
          </h1>
          {podcast.author && (
            <p className="text-muted-foreground mt-1">By {podcast.author}</p>
          )}
          {podcast.total_episodes && (
            <p className="text-muted-foreground mt-1 text-sm">
              {podcast.total_episodes} episodes
            </p>
          )}
          {podcast.description && (
            <p className="text-muted-foreground mt-4 line-clamp-3 text-sm">
              {podcast.description}
            </p>
          )}
        </div>
      </header>

      {/* Episodes Section */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Episodes</h2>

        {episodes.length === 0 ? (
          <p className="text-muted-foreground py-12 text-center">
            No episodes found
          </p>
        ) : (
          <>
            {/* Episode List */}
            <div className="space-y-3">
              {episodes.map((episode) => {
                const dbId = episodeIdMap.get(episode.uuid);
                const isSynced = dbId ? syncedEpisodeIds.has(dbId) : false;

                return (
                  <Card
                    key={episode.uuid}
                    className="bg-card/50 border-border/50 hover:border-border transition-colors"
                  >
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-foreground line-clamp-2 font-medium">
                            {episode.name}
                          </h3>
                          <div className="text-muted-foreground mt-2 flex items-center gap-4 text-sm">
                            {episode.datePublished && (
                              <span className="flex items-center gap-1">
                                <Calendar className="size-3.5" />
                                {new Date(
                                  episode.datePublished * 1000,
                                ).toLocaleDateString("en-US", {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </span>
                            )}
                            {episode.duration && (
                              <span className="flex items-center gap-1">
                                <Clock className="size-3.5" />
                                {Math.floor(episode.duration / 60)} min
                              </span>
                            )}
                          </div>
                          {episode.description && (
                            <p className="text-muted-foreground mt-2 line-clamp-2 text-sm">
                              {episode.description}
                            </p>
                          )}
                        </div>
                        {dbId && (
                          <div className="shrink-0">
                            <SyncButton
                              episodeId={dbId}
                              isSynced={isSynced}
                              accessToken={accessToken}
                            />
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* Pagination */}
            {(hasPrevious || hasMore) && (
              <div className="flex justify-center gap-2 pt-4">
                {hasPrevious && (
                  <Button asChild variant="outline">
                    <Link href={`/podcasts/${id}?page=${page - 1}`}>
                      Previous
                    </Link>
                  </Button>
                )}
                <span className="text-muted-foreground flex items-center px-4 text-sm">
                  Page {page}
                </span>
                {hasMore && (
                  <Button asChild variant="outline">
                    <Link href={`/podcasts/${id}?page=${page + 1}`}>Next</Link>
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
