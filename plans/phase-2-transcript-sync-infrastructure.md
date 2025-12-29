# Phase 2: Transcript Sync Infrastructure (Simplified)

> **Status**: Ready for Implementation  
> **Created**: 2025-12-28  
> **Revised**: 2025-12-28 (Simplified after review - Option B + Server Actions)  
> **Complexity**: MEDIUM (8 Tasks, 10 Files)  
> **Dependencies**: Phase 1 Complete, External Services Configured

## Overview

Phase 2 implements transcript synchronization so users can sync podcast episode transcripts for AI-powered chat. This simplified version removes batch sync, quota tracking, and uses server actions instead of API routes.

### What We're Building

1. **ChromaDB Integration** - Vector storage for transcript chunks with OpenAI embeddings
2. **Transcript Processing** - Simple plain-text chunking for RAG retrieval
3. **Deepgram Fallback** - Audio transcription when Taddy lacks transcripts
4. **Background Jobs** - Single Trigger.dev task for episode sync
5. **Real-time UI** - Simple progress tracking (3 stages)
6. **Server Actions** - Direct sync triggering without API routes

### User Stories

- As a user, I can sync a single episode to enable AI chat with its content
- As a user, I see real-time progress while syncing (processing → storing → complete)
- As a user, I see which episodes are already synced vs. pending

### Removed from MVP (YAGNI)

- ~~Batch "Sync All" functionality~~ → Users sync individual episodes
- ~~Monthly sync quota enforcement~~ → Add with billing later
- ~~sync_jobs table~~ → Use Trigger.dev tracking directly
- ~~Segment-aware chunking with timestamps~~ → Plain text sufficient
- ~~7 progress stages~~ → Simplified to 3 stages

---

## Technical Approach

### Architecture (Simplified)

```
┌─────────────────────────────────────────────────────────────────┐
│                   Podcast Detail Page                           │
│  ┌──────────────┐                    ┌──────────────────────┐  │
│  │ Episode Card │                    │ Sync Status Modal    │  │
│  │ + Sync Btn   │                    │ (Real-time Progress) │  │
│  └──────────────┘                    └──────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
         │                                        │
         ▼                                        │
┌─────────────────────────────────────────────────────────────────┐
│                    Server Actions                                │
│  syncEpisodeAction()                                            │
│  - Validate auth                                                │
│  - Trigger background job                                        │
│  - Return runId                                                  │
└─────────────────────────────────────────────────────────────────┘
         │                                        │
         ▼                                        ▼
┌─────────────────────────────────────────────────────────────────┐
│                    Trigger.dev Task                              │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │ sync-episode                                             │   │
│  │ - Check dedup     - Chunk text    - Update DB           │   │
│  │ - Fetch Taddy     - Store Chroma  - Link user           │   │
│  │ - Fallback DG                                            │   │
│  └─────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────┘
         │                           │
         ▼                           ▼
┌─────────────────┐         ┌─────────────────┐
│    ChromaDB     │         │    Supabase     │
│    Cloud        │         │    PostgreSQL   │
│  - Embeddings   │         │  - transcripts  │
│  - Chunks       │         │  - user_synced  │
└─────────────────┘         └─────────────────┘
```

### Key Technical Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Vector DB | ChromaDB Cloud | Simple API, OpenAI embeddings built-in |
| Embedding Model | text-embedding-3-small | $0.02/M tokens, good quality |
| Chunking | Plain text, 800 chars | Simple, no timestamp complexity |
| Overlap | None | Diminishing returns for conversational content |
| Progress | 3 stages | Users don't need granular updates |
| Sync Trigger | Server Actions | Simpler than API routes, follows codebase pattern |
| Batch Sync | Removed | YAGNI - users sync what they need |
| Quota | Removed | Add with billing later |

---

## Implementation Tasks

### Task 2.1: Create ChromaDB Client

**File**: `src/lib/chroma/client.ts`

```typescript
import { ChromaClient } from "chromadb";
import { OpenAIEmbeddingFunction } from "@chroma-core/openai";

const COLLECTION_NAME = "podcast-transcripts";

const client = new ChromaClient({
  path: process.env.CHROMA_URL!,
  auth: {
    provider: "token",
    credentials: process.env.CHROMA_API_KEY!,
  },
  tenant: process.env.CHROMA_TENANT,
  database: process.env.CHROMA_DATABASE,
});

const embeddingFunction = new OpenAIEmbeddingFunction({
  openai_api_key: process.env.OPENAI_API_KEY!,
  openai_model: "text-embedding-3-small",
});

export async function getCollection() {
  return client.getOrCreateCollection({
    name: COLLECTION_NAME,
    embeddingFunction,
    metadata: { "hnsw:space": "cosine" },
  });
}

export { client, embeddingFunction, COLLECTION_NAME };
```

**Acceptance Criteria**:
- [ ] Connects to ChromaDB Cloud with token auth
- [ ] Uses text-embedding-3-small for embeddings
- [ ] Exports shared `COLLECTION_NAME` constant
- [ ] Creates single collection with cosine similarity

---

### Task 2.2: Create Transcript Chunking Utility (Simplified)

**File**: `src/lib/chroma/chunking.ts`

```typescript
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
  podcastId: string
): TranscriptChunk[] {
  const sentences = text.match(/[^.!?]+[.!?]+\s*/g) || [text];
  const chunks: TranscriptChunk[] = [];
  let currentChunk = "";
  let chunkIndex = 0;

  for (const sentence of sentences) {
    if (currentChunk.length + sentence.length > MAX_CHUNK_CHARS && currentChunk) {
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
```

**Acceptance Criteria**:
- [ ] Chunks text into ~800 character segments
- [ ] Preserves sentence boundaries
- [ ] Generates unique chunk IDs: `{episodeId}-{index}`
- [ ] No overlap (simplified)
- [ ] No timestamp handling (simplified)

---

### Task 2.3: Create ChromaDB Ingest Module

**File**: `src/lib/chroma/ingest.ts`

```typescript
import { getCollection, COLLECTION_NAME } from "./client";
import type { TranscriptChunk } from "./chunking";
import { logger } from "@trigger.dev/sdk/v3";

/**
 * Ingest transcript chunks into ChromaDB.
 * Deletes existing chunks for episode first (idempotent).
 */
export async function ingestChunks(
  chunks: TranscriptChunk[],
  episodeTitle: string,
  podcastTitle: string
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
```

**Acceptance Criteria**:
- [ ] Ingests chunks with metadata for citations
- [ ] Deletes existing chunks before insert (idempotent)
- [ ] Re-throws unexpected errors (not silent)
- [ ] Handles empty chunk arrays gracefully

---

### Task 2.4: Create Deepgram Client

**File**: `src/lib/deepgram/client.ts`

```typescript
import { createClient } from "@deepgram/sdk";

const deepgram = createClient(process.env.DEEPGRAM_API_KEY!);

export interface DeepgramTranscript {
  text: string;
  confidence: number;
}

/**
 * Transcribe audio from URL using Deepgram Nova-3.
 */
export async function transcribeAudio(audioUrl: string): Promise<DeepgramTranscript> {
  // Validate URL
  const urlError = validateAudioUrl(audioUrl);
  if (urlError) {
    throw new Error(urlError);
  }

  const { result, error } = await deepgram.listen.prerecorded.transcribeUrl(
    { url: audioUrl },
    {
      model: "nova-3",
      smart_format: true,
      punctuate: true,
      paragraphs: true,
    }
  );

  if (error) {
    throw new Error(`Deepgram error: ${error.message}`);
  }

  const transcript = result.results?.channels?.[0]?.alternatives?.[0]?.transcript;

  if (!transcript) {
    throw new Error("No transcript in Deepgram response");
  }

  return {
    text: transcript,
    confidence: result.results?.channels?.[0]?.alternatives?.[0]?.confidence || 0,
  };
}

/**
 * Validate audio URL before transcription.
 */
export function validateAudioUrl(audioUrl: string): string | null {
  try {
    const url = new URL(audioUrl);

    if (url.protocol !== "https:") {
      return "Only HTTPS URLs are allowed";
    }

    const hostname = url.hostname.toLowerCase();

    // Block localhost and private IPs
    if (
      hostname === "localhost" ||
      hostname === "0.0.0.0" ||
      hostname.startsWith("[") // IPv6
    ) {
      return "Local URLs are not allowed";
    }

    // Block private IP ranges
    const ipMatch = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipMatch) {
      const [, a, b] = ipMatch.map(Number);
      if (
        a === 10 ||
        a === 127 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 169 && b === 254)
      ) {
        return "Private network URLs are not allowed";
      }
    }

    return null;
  } catch {
    return "Invalid URL format";
  }
}
```

**Acceptance Criteria**:
- [ ] Transcribes audio from HTTPS URL
- [ ] Uses Nova-3 model with smart formatting
- [ ] Validates URLs to prevent SSRF (comprehensive)
- [ ] Returns plain text transcript (no segments)
- [ ] Handles Deepgram API errors gracefully

---

### Task 2.5: Create Sync Episode Trigger.dev Task

**File**: `src/trigger/sync-episode.ts`

```typescript
import { task, metadata, logger, retry } from "@trigger.dev/sdk/v3";
import { getEpisodeTranscript } from "@/lib/taddy";
import { transcribeAudio, validateAudioUrl } from "@/lib/deepgram/client";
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
  catchError: async ({ error, ctx }) => {
    const supabase = createAdminClient();
    const payload = ctx.run.payload as SyncEpisodePayload;
    
    await supabase
      .from("transcripts")
      .update({
        status: "failed",
        error_message: error instanceof Error ? error.message : "Unknown error",
      })
      .eq("episode_id", payload.episodeId);

    logger.error("Sync failed", { episodeId: payload.episodeId, error });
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
          { onConflict: "user_id,episode_id" }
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
        { onConflict: "episode_id" }
      );

    metadata.set("progress", 20);

    // Try Taddy first, fallback to Deepgram
    let transcriptText: string;
    let source: "taddy" | "deepgram";

    try {
      logger.info("Fetching from Taddy");
      const taddyResult = await retry.onThrow(
        async () => getEpisodeTranscript(payload.episodeTaddyUuid),
        { maxAttempts: 2 }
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
        { maxAttempts: 2 }
      );

      transcriptText = deepgramResult.text;
      source = "deepgram";
      logger.info("Got Deepgram transcript", { length: transcriptText.length });
    }

    // Stage 2: Storing
    metadata.set("stage", "storing");
    metadata.set("progress", 60);

    const chunks = chunkTranscript(transcriptText, payload.episodeId, payload.podcastId);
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
          { onConflict: "user_id,episode_id" }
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
```

**Acceptance Criteria**:
- [ ] Uses `@trigger.dev/sdk/v3` imports (correct for this project)
- [ ] Checks for existing transcript (deduplication)
- [ ] Tries Taddy first, falls back to Deepgram
- [ ] Has `catchError` handler to update failed status
- [ ] Rolls back ChromaDB on database failure
- [ ] Reports 3 stages: processing, storing, complete
- [ ] Links user to transcript via user_synced_episodes

---

### Task 2.6: Create Sync Server Action

**File**: `src/lib/actions/sync.ts`

```typescript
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
export async function syncEpisodeAction(episodeId: string): Promise<SyncEpisodeResult> {
  const { userId } = await auth();
  if (!userId) {
    return { error: "Unauthorized" };
  }

  const supabase = createClient();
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
    .select(`
      id,
      taddy_uuid,
      name,
      audio_url,
      podcast_id,
      podcasts!inner(id, name)
    `)
    .eq("id", episodeId)
    .single();

  if (!episode || !episode.podcasts) {
    return { error: "Episode not found" };
  }

  // Trigger the sync task
  const handle = await syncEpisode.trigger({
    episodeId: episode.id,
    episodeTaddyUuid: episode.taddy_uuid,
    episodeTitle: episode.name,
    podcastId: episode.podcast_id,
    podcastTitle: episode.podcasts.name,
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
```

**Acceptance Criteria**:
- [ ] Validates Clerk authentication
- [ ] Fetches episode with podcast join
- [ ] Triggers Trigger.dev task
- [ ] Returns runId for tracking
- [ ] Separate function for realtime token generation
- [ ] No quota checking (removed for MVP)

---

### Task 2.7: Create Sync UI Components

**File**: `src/components/sync/sync-status.tsx`

```typescript
"use client";

import { useRealtimeRun } from "@trigger.dev/react-hooks";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import type { syncEpisode } from "@/trigger/sync-episode";
import { useEffect, useState } from "react";

interface SyncStatusProps {
  runId: string;
  accessToken: string;
  onComplete?: () => void;
  onClose?: () => void;
}

const STAGE_LABELS: Record<string, string> = {
  processing: "Processing transcript...",
  storing: "Storing in database...",
  complete: "Complete!",
};

export function SyncStatus({
  runId,
  accessToken,
  onComplete,
  onClose,
}: SyncStatusProps) {
  const [connectionTimeout, setConnectionTimeout] = useState(false);

  const { run, error } = useRealtimeRun<typeof syncEpisode>(runId, {
    accessToken,
    onComplete: () => onComplete?.(),
  });

  // Connection timeout after 10 seconds
  useEffect(() => {
    const timer = setTimeout(() => setConnectionTimeout(true), 10000);
    return () => clearTimeout(timer);
  }, []);

  if (error) {
    return (
      <div className="flex flex-col items-center gap-4 p-6">
        <AlertCircle className="h-12 w-12 text-destructive" />
        <p className="text-sm text-muted-foreground">Error: {error.message}</p>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    );
  }

  if (!run) {
    if (connectionTimeout) {
      return (
        <div className="flex flex-col items-center gap-4 p-6">
          <AlertCircle className="h-12 w-12 text-yellow-500" />
          <p className="text-sm text-muted-foreground">
            Connection taking longer than expected. The sync may still be running.
          </p>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center gap-4 p-6">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Connecting...</p>
      </div>
    );
  }

  const stage = (run.metadata?.stage as string) || "processing";
  const progress = (run.metadata?.progress as number) || 0;
  const isComplete = run.status === "COMPLETED";
  const isFailed = run.status === "FAILED";

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex justify-center">
        {isComplete ? (
          <CheckCircle2 className="h-12 w-12 text-green-500" />
        ) : isFailed ? (
          <AlertCircle className="h-12 w-12 text-destructive" />
        ) : (
          <Loader2 className="h-12 w-12 animate-spin text-primary" />
        )}
      </div>

      <p className="text-center text-sm font-medium">
        {isFailed ? "Sync failed" : STAGE_LABELS[stage] || stage}
      </p>

      <Progress value={progress} className="h-2" />
      <p className="text-center text-xs text-muted-foreground">{progress}%</p>

      {(isComplete || isFailed) && (
        <div className="flex justify-center mt-4">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}
```

**File**: `src/components/sync/sync-button.tsx`

```typescript
"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { SyncStatus } from "./sync-status";
import { CloudDownload, Loader2, Check } from "lucide-react";
import { useRouter } from "next/navigation";
import { syncEpisodeAction } from "@/lib/actions/sync";

interface SyncButtonProps {
  episodeId: string;
  isSynced: boolean;
  accessToken: string;
}

export function SyncButton({ episodeId, isSynced, accessToken }: SyncButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();

  // Already synced - show badge
  if (isSynced) {
    return (
      <Button variant="ghost" size="sm" disabled className="gap-1">
        <Check className="h-4 w-4 text-green-500" />
        Synced
      </Button>
    );
  }

  const handleSync = async () => {
    setIsLoading(true);
    setError(null);

    const result = await syncEpisodeAction(episodeId);

    if (result.error) {
      setError(result.error);
      setIsLoading(false);
      return;
    }

    setRunId(result.runId!);
    setShowDialog(true);
    setIsLoading(false);
  };

  const handleClose = () => {
    setShowDialog(false);
    setRunId(null);
    router.refresh();
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={handleSync}
        disabled={isLoading}
        className="gap-1"
      >
        {isLoading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <CloudDownload className="h-4 w-4" />
        )}
        Sync
      </Button>

      {error && <p className="text-xs text-destructive mt-1">{error}</p>}

      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Syncing Episode</DialogTitle>
            <DialogDescription>
              Syncing transcript for AI chat. This may take a minute.
            </DialogDescription>
          </DialogHeader>

          {runId && (
            <SyncStatus
              runId={runId}
              accessToken={accessToken}
              onComplete={handleClose}
              onClose={handleClose}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
```

**Acceptance Criteria**:
- [ ] SyncStatus shows 3 stages with labels
- [ ] SyncStatus has connection timeout (10s)
- [ ] SyncButton uses server action (not fetch)
- [ ] SyncButton shows "Synced" badge when synced
- [ ] Dialog closes and refreshes page on complete

---

### Task 2.8: Update Podcast Detail Page for Sync

**File**: `src/app/(app)/podcasts/[id]/page.tsx` (modify existing)

Add sync functionality to the existing page:

```typescript
// Add imports
import { SyncButton } from "@/components/sync/sync-button";
import { getRealtimeToken } from "@/lib/actions/sync";

// In the page component, after fetching episodes:

// Generate realtime token for sync tracking
const accessToken = await getRealtimeToken();

// Get user profile for synced episodes lookup
const { data: profile } = await supabase
  .from("user_profiles")
  .select("id")
  .eq("clerk_user_id", userId)
  .single();

// Fetch user's synced episodes
const { data: syncedEpisodes } = await supabase
  .from("user_synced_episodes")
  .select("episode_id")
  .eq("user_id", profile?.id);

const syncedEpisodeIds = new Set(syncedEpisodes?.map((e) => e.episode_id) || []);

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

const episodeIdMap = new Map(dbEpisodes?.map((e) => [e.taddy_uuid, e.id]) || []);

// In JSX, add SyncButton to each episode card:
{episodes.map((episode) => {
  const dbId = episodeIdMap.get(episode.uuid);
  const isSynced = dbId ? syncedEpisodeIds.has(dbId) : false;

  return (
    <div key={episode.uuid} className="...">
      {/* Existing episode content */}
      
      {dbId && (
        <SyncButton
          episodeId={dbId}
          isSynced={isSynced}
          accessToken={accessToken}
        />
      )}
    </div>
  );
})}
```

**Acceptance Criteria**:
- [ ] Generates realtime token via server action
- [ ] Fetches user's synced episodes for status badges
- [ ] Upserts episodes to database when browsing
- [ ] Maps Taddy UUIDs to Supabase IDs
- [ ] Passes accessToken to SyncButton components
- [ ] Shows sync badge on synced episodes

---

## Phase 2 Files Summary

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/chroma/client.ts` | Create | ChromaDB connection |
| `src/lib/chroma/chunking.ts` | Create | Simple text chunking |
| `src/lib/chroma/ingest.ts` | Create | Store chunks in ChromaDB |
| `src/lib/deepgram/client.ts` | Create | Deepgram transcription |
| `src/trigger/sync-episode.ts` | Create | Sync background task |
| `src/lib/actions/sync.ts` | Create | Sync server actions |
| `src/components/sync/sync-status.tsx` | Create | Progress UI |
| `src/components/sync/sync-button.tsx` | Create | Sync trigger |
| `src/app/(app)/podcasts/[id]/page.tsx` | Modify | Add sync to page |
| `.env.example` | Modify | Add new env vars |

**Removed from original plan:**
- ~~`src/trigger/sync-all-episodes.ts`~~ (batch sync removed)
- ~~`src/app/api/sync/route.ts`~~ (using server actions)
- ~~`src/app/api/sync/[runId]/route.ts`~~ (using server actions)
- ~~`supabase/migrations/XXX_sync_indexes.sql`~~ (sync_jobs removed)

---

## Environment Variables to Add

```env
# ChromaDB Cloud
CHROMA_URL=https://api.trychroma.com
CHROMA_API_KEY=your_chroma_api_key
CHROMA_TENANT=your_tenant
CHROMA_DATABASE=your_database

# Deepgram
DEEPGRAM_API_KEY=your_deepgram_api_key
```

---

## Acceptance Criteria

### Functional Requirements
- [ ] User can sync a single episode via "Sync" button
- [ ] Sync shows real-time progress (3 stages)
- [ ] Synced episodes show "Synced" badge
- [ ] Re-syncing same episode links user to existing transcript
- [ ] Sync uses Taddy transcript when available
- [ ] Sync falls back to Deepgram when Taddy unavailable

### Non-Functional Requirements
- [ ] Sync completes in < 10 min per episode
- [ ] Progress updates arrive within 1 second
- [ ] ChromaDB chunks stored with metadata
- [ ] No SSRF via comprehensive URL validation

### Quality Gates
- [ ] All imports use `@trigger.dev/sdk/v3`
- [ ] Task has `catchError` handler
- [ ] No ESLint errors or warnings
- [ ] Build passes with no errors

---

## Testing Checklist

### Manual Testing
- [ ] Sync episode with Taddy transcript available
- [ ] Sync episode requiring Deepgram fallback
- [ ] Sync already-synced episode (should skip, link user)
- [ ] Close browser during sync (should continue)
- [ ] Connection timeout shows warning after 10s

### Edge Cases
- [ ] Episode with no audio URL (should fail gracefully)
- [ ] Episode with invalid audio URL (SSRF blocked)
- [ ] Very long episode (2+ hours)
- [ ] Concurrent sync attempts for same episode

---

## Dependencies & Prerequisites

### External Services Required
| Service | Setup Required | Status |
|---------|---------------|--------|
| ChromaDB Cloud | Create account, get API key | Needed |
| Deepgram | Create account, get API key | Needed |
| Trigger.dev | Already configured | Done |
| OpenAI | Already configured | Done |

### Packages to Install
```bash
npm install @chroma-core/openai @deepgram/sdk
```

---

## References

### Internal References
- Phase 1 implementation: `src/app/(app)/podcasts/[id]/page.tsx`
- Taddy client: `src/lib/taddy.ts:157-177` (getEpisodeTranscript)
- Trigger.dev config: `trigger.config.ts`
- Existing server actions: `src/lib/actions/podcasts.ts`

### External References
- [ChromaDB JS Client](https://docs.trychroma.com/docs/clients/js-ts-client)
- [Deepgram Pre-recorded Audio](https://developers.deepgram.com/docs/pre-recorded-audio)
- [Trigger.dev Realtime](https://trigger.dev/docs/realtime/overview)
- [Next.js Server Actions](https://nextjs.org/docs/app/building-your-application/data-fetching/server-actions-and-mutations)

---

## Implementation Checklist

### Setup
- [ ] Install packages: `npm install @chroma-core/openai @deepgram/sdk`
- [ ] Add environment variables to `.env.local`
- [ ] Create ChromaDB Cloud account and collection
- [ ] Create Deepgram account and get API key

### Implementation Order
1. [ ] Task 2.1: Create ChromaDB client
2. [ ] Task 2.2: Create chunking utility
3. [ ] Task 2.3: Create ChromaDB ingest module
4. [ ] Task 2.4: Create Deepgram client
5. [ ] Task 2.5: Create sync-episode task
6. [ ] Task 2.6: Create sync server action
7. [ ] Task 2.7: Create sync UI components
8. [ ] Task 2.8: Update podcast detail page

### Verification
- [ ] Run `npm run build` - no errors
- [ ] Run `npm run lint` - no warnings
- [ ] Test single episode sync manually
- [ ] Verify chunks appear in ChromaDB

---

## Implementation Progress Log

### 2025-12-28: Initial Implementation Complete

**Status**: All 8 tasks implemented, UI bug fixed, testing in progress

#### Completed Tasks

| Task | File(s) | Status |
|------|---------|--------|
| 2.1 ChromaDB Client | `src/lib/chroma/client.ts` | ✅ Created |
| 2.2 Chunking Utility | `src/lib/chroma/chunking.ts` | ✅ Created |
| 2.3 ChromaDB Ingest | `src/lib/chroma/ingest.ts` | ✅ Created |
| 2.4 Deepgram Client | `src/lib/deepgram/client.ts` | ✅ Created |
| 2.5 Sync Episode Task | `src/trigger/sync-episode.ts` | ✅ Created |
| 2.6 Sync Server Action | `src/lib/actions/sync.ts` | ✅ Created |
| 2.7 Sync UI Components | `src/components/sync/sync-status.tsx`, `sync-button.tsx` | ✅ Created |
| 2.8 Podcast Detail Page | `src/app/(app)/podcasts/[id]/page.tsx` | ✅ Modified |

#### Additional Files Created/Modified

- `src/components/ui/progress.tsx` - Added Progress component from shadcn/ui
- `.env.example` - Added ChromaDB and Deepgram environment variables
- `supabase/migrations/20251228140000_add_optimizations.sql` - Added `updated_at` triggers and indexes

#### Bug Fix: Dialog Auto-Close Issue

**Problem**: The sync dialog was opening and immediately closing because the `onComplete` callback in `useRealtimeRun` fired instantly when a run was detected as complete (from previous attempts or immediate completion detection).

**Root Cause**: In `src/components/sync/sync-status.tsx`, the `useRealtimeRun` hook was configured with:
```typescript
const { run, error } = useRealtimeRun<typeof syncEpisode>(runId, {
  accessToken,
  onComplete: () => onComplete?.(),  // <-- Auto-closes dialog immediately
});
```

**Fix Applied**: Removed the `onComplete` auto-close callback to let users see the completion status before manually closing:
```typescript
const { run, error } = useRealtimeRun<typeof syncEpisode>(runId, {
  accessToken,
  // Don't auto-close on complete - let user see completion status first
});
```

**Files Modified**:
- `src/components/sync/sync-status.tsx` - Removed `onComplete` callback from `useRealtimeRun`
- `src/components/sync/sync-button.tsx` - Cleaned up debug console.log statements

**Result**: Dialog now stays open showing "Processing transcript..." with progress bar, allowing users to see sync progress and completion status before clicking Close.

#### Testing Status

- [x] Dev server runs without errors
- [x] Sync button appears on episode cards
- [x] Clicking Sync triggers server action (200 OK)
- [x] Dialog opens and shows progress UI
- [x] Dialog stays open (bug fix verified)
- [ ] Sync task completes successfully (requires API keys configured)
- [ ] Synced badge appears after completion
- [ ] ChromaDB chunks stored correctly

#### Next Steps

1. Configure external service API keys:
   - ChromaDB Cloud credentials
   - Deepgram API key
   - Verify OpenAI API key for embeddings

2. Run full end-to-end sync test with real episode

3. Verify database updates:
   - `transcripts` table populated
   - `user_synced_episodes` link created

4. Test edge cases:
   - Episode without Taddy transcript (Deepgram fallback)
   - Very long episodes
   - Concurrent sync attempts
