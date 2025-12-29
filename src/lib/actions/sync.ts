"use server";

import { auth } from "@clerk/nextjs/server";
import { createClient, createAdminClient } from "@/lib/supabase/server";
import { syncEpisode } from "@/trigger/sync-episode";
import { auth as triggerAuth } from "@trigger.dev/sdk/v3";

export interface SyncEpisodeResult {
  runId?: string;
  error?: string;
}

/**
 * Trigger sync for a single episode.
 * Returns runId for real-time tracking.
 */
export async function syncEpisodeAction(
  episodeId: string,
): Promise<SyncEpisodeResult> {
  const { userId } = await auth();
  if (!userId) {
    return { error: "Unauthorized" };
  }

  const supabase = await createClient();
  const adminClient = createAdminClient();

  // Get user profile
  const { data: profile } = await supabase
    .from("user_profiles")
    .select("id")
    .eq("clerk_user_id", userId)
    .single();

  if (!profile) {
    return { error: "User profile not found" };
  }

  // Get episode with podcast info
  const { data: episode } = await adminClient
    .from("episodes")
    .select(
      `
      id,
      taddy_uuid,
      name,
      audio_url,
      podcast_id,
      podcasts(id, name)
    `,
    )
    .eq("id", episodeId)
    .single();

  if (!episode || !episode.podcasts) {
    return { error: "Episode not found" };
  }

  // Extract podcast name - podcasts is a single object due to .single()
  const podcast = episode.podcasts as unknown as { id: string; name: string };

  // Trigger the sync task
  const handle = await syncEpisode.trigger({
    episodeId: episode.id,
    episodeTaddyUuid: episode.taddy_uuid,
    episodeTitle: episode.name,
    podcastId: episode.podcast_id,
    podcastTitle: podcast.name,
    audioUrl: episode.audio_url,
    userId: profile.id,
  });

  return { runId: handle.id };
}

/**
 * Generate a public token for real-time run tracking.
 */
export async function getRealtimeToken(): Promise<string> {
  const token = await triggerAuth.createPublicToken({
    scopes: {
      read: { runs: true },
    },
    expirationTime: "1h",
  });

  return token;
}
