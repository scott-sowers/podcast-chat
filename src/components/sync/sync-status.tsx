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
    // Don't auto-close on complete - let user see completion status first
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
        <p className="text-muted-foreground text-sm">Error: {error.message}</p>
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
          <p className="text-muted-foreground text-sm">
            Connection taking longer than expected. The sync may still be
            running.
          </p>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center gap-4 p-6">
        <Loader2 className="text-muted-foreground h-8 w-8 animate-spin" />
        <p className="text-muted-foreground text-sm">Connecting...</p>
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
          <Loader2 className="text-primary h-12 w-12 animate-spin" />
        )}
      </div>

      <p className="text-center text-sm font-medium">
        {isFailed ? "Sync failed" : STAGE_LABELS[stage] || stage}
      </p>

      <Progress value={progress} className="h-2" />
      <p className="text-muted-foreground text-center text-xs">{progress}%</p>

      {(isComplete || isFailed) && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      )}
    </div>
  );
}
