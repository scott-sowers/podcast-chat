export interface TranscriptChunk {
  id: string;
  text: string;
  episodeId: string;
  podcastId: string;
  chunkIndex: number;
}

const MAX_CHUNK_CHARS = 800;

/**
 * Chunk transcript text into segments for RAG.
 * Simple sentence-boundary chunking without overlap.
 */
export function chunkTranscript(
  text: string,
  episodeId: string,
  podcastId: string,
): TranscriptChunk[] {
  const sentences = text.match(/[^.!?]+[.!?]+\s*/g) || [text];
  const chunks: TranscriptChunk[] = [];
  let currentChunk = "";
  let chunkIndex = 0;

  for (const sentence of sentences) {
    if (
      currentChunk.length + sentence.length > MAX_CHUNK_CHARS &&
      currentChunk
    ) {
      chunks.push({
        id: `${episodeId}-${chunkIndex}`,
        text: currentChunk.trim(),
        episodeId,
        podcastId,
        chunkIndex,
      });
      currentChunk = "";
      chunkIndex++;
    }
    currentChunk += sentence;
  }

  if (currentChunk.trim()) {
    chunks.push({
      id: `${episodeId}-${chunkIndex}`,
      text: currentChunk.trim(),
      episodeId,
      podcastId,
      chunkIndex,
    });
  }

  return chunks;
}
