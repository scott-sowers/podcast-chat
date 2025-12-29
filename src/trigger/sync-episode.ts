import { task, metadata, logger, retry } from "@trigger.dev/sdk/v3";
import { getEpisodeTranscript } from "@/lib/taddy";
import { transcribeAudio } from "@/lib/deepgram/client";
import { chunkTranscript } from "@/lib/chroma/chunking";
import { ingestChunks, deleteChunks } from "@/lib/chroma/ingest";
import { createAdminClient } from "@/lib/supabase/server";

export interface SyncEpisodePayload {
  episodeId: string;
  episodeTaddyUuid: string;
  episodeTitle: string;
  podcastId: string;
  podcastTitle: string;
  audioUrl: string | null;
  userId: string;
}

export interface SyncEpisodeOutput {
  success: boolean;
  source: "taddy" | "deepgram" | "existing";
  chunkCount: number;
}

export const syncEpisode = task({
  id: "sync-episode",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 60000,
  },
  machine: { preset: "medium-1x" },
  maxDuration: 1200, // 20 minutes for long episodes

  // Error handler to update status on failure
  catchError: async ({ error, payload }) => {
    const supabase = createAdminClient();
    const typedPayload = payload as SyncEpisodePayload;

    await supabase
      .from("transcripts")
      .update({
        status: "failed",
        error_message: error instanceof Error ? error.message : "Unknown error",
      })
      .eq("episode_id", typedPayload.episodeId);

    logger.error("Sync failed", { episodeId: typedPayload.episodeId, error });
  },

  run: async (payload: SyncEpisodePayload): Promise<SyncEpisodeOutput> => {
    const supabase = createAdminClient();

    // Stage 1: Processing
    metadata.set("stage", "processing");
    metadata.set("progress", 10);
    logger.info("Starting sync", { episodeId: payload.episodeId });

    // Check for existing synced transcript (deduplication)
    const { data: existingTranscript } = await supabase
      .from("transcripts")
      .select("id, status")
      .eq("episode_id", payload.episodeId)
      .eq("status", "synced")
      .single();

    if (existingTranscript) {
      logger.info("Transcript exists, linking user");

      await supabase
        .from("user_synced_episodes")
        .upsert(
          { user_id: payload.userId, episode_id: payload.episodeId },
          { onConflict: "user_id,episode_id" },
        );

      metadata.set("stage", "complete");
      metadata.set("progress", 100);

      return { success: true, source: "existing", chunkCount: 0 };
    }

    // Mark as syncing
    await supabase
      .from("transcripts")
      .upsert(
        { episode_id: payload.episodeId, status: "syncing" },
        { onConflict: "episode_id" },
      );

    metadata.set("progress", 20);

    // Try Taddy first, fallback to Deepgram
    let transcriptText: string;
    let source: "taddy" | "deepgram";

    try {
      logger.info("Fetching from Taddy");
      const taddyResult = await retry.onThrow(
        async () => getEpisodeTranscript(payload.episodeTaddyUuid),
        { maxAttempts: 2 },
      );

      if (taddyResult?.transcript && taddyResult.status === "COMPLETE") {
        transcriptText = taddyResult.transcript;
        source = "taddy";
        logger.info("Got Taddy transcript", { length: transcriptText.length });
      } else {
        throw new Error("Taddy transcript not available");
      }
    } catch (taddyError) {
      logger.info("Taddy failed, trying Deepgram", {
        error: taddyError instanceof Error ? taddyError.message : "Unknown",
      });

      if (!payload.audioUrl) {
        throw new Error("No audio URL available for Deepgram fallback");
      }

      metadata.set("progress", 40);

      const deepgramResult = await retry.onThrow(
        async () => transcribeAudio(payload.audioUrl!),
        { maxAttempts: 2 },
      );

      transcriptText = deepgramResult.text;
      source = "deepgram";
      logger.info("Got Deepgram transcript", { length: transcriptText.length });
    }

    // Stage 2: Storing
    metadata.set("stage", "storing");
    metadata.set("progress", 60);

    const chunks = chunkTranscript(
      transcriptText,
      payload.episodeId,
      payload.podcastId,
    );
    logger.info("Chunked transcript", { chunkCount: chunks.length });

    metadata.set("progress", 80);

    // Ingest to ChromaDB with rollback on DB failure
    await ingestChunks(chunks, payload.episodeTitle, payload.podcastTitle);

    try {
      await supabase
        .from("transcripts")
        .update({
          status: "synced",
          source,
          full_text: transcriptText,
          chunk_count: chunks.length,
          chroma_collection_id: "podcast-transcripts",
          error_message: null,
        })
        .eq("episode_id", payload.episodeId);

      await supabase
        .from("user_synced_episodes")
        .upsert(
          { user_id: payload.userId, episode_id: payload.episodeId },
          { onConflict: "user_id,episode_id" },
        );
    } catch (dbError) {
      // Rollback ChromaDB on DB failure
      await deleteChunks(payload.episodeId);
      throw dbError;
    }

    // Stage 3: Complete
    metadata.set("stage", "complete");
    metadata.set("progress", 100);

    logger.info("Sync complete", {
      episodeId: payload.episodeId,
      source,
      chunkCount: chunks.length,
    });

    return { success: true, source, chunkCount: chunks.length };
  },
});
