import { getCollection } from "./client";
import type { TranscriptChunk } from "./chunking";
import { logger } from "@trigger.dev/sdk/v3";

/**
 * Ingest transcript chunks into ChromaDB.
 * Deletes existing chunks for episode first (idempotent).
 */
export async function ingestChunks(
  chunks: TranscriptChunk[],
  episodeTitle: string,
  podcastTitle: string,
): Promise<{ success: boolean; count: number }> {
  if (chunks.length === 0) {
    return { success: true, count: 0 };
  }

  const collection = await getCollection();
  const episodeId = chunks[0].episodeId;

  // Delete existing chunks for this episode (idempotent)
  try {
    await collection.delete({
      where: { episodeId: { $eq: episodeId } },
    });
  } catch (error) {
    // Only ignore "no documents found" errors
    if (error instanceof Error && !error.message.includes("no documents")) {
      throw error;
    }
    logger.debug("No existing chunks to delete", { episodeId });
  }

  // Add new chunks with metadata
  await collection.add({
    ids: chunks.map((c) => c.id),
    documents: chunks.map((c) => c.text),
    metadatas: chunks.map((c) => ({
      episodeId: c.episodeId,
      podcastId: c.podcastId,
      episodeTitle,
      podcastTitle,
      chunkIndex: c.chunkIndex,
    })),
  });

  return { success: true, count: chunks.length };
}

/**
 * Delete all chunks for an episode from ChromaDB.
 */
export async function deleteChunks(episodeId: string): Promise<void> {
  const collection = await getCollection();
  await collection.delete({
    where: { episodeId: { $eq: episodeId } },
  });
}
