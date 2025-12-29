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

export function SyncButton({
  episodeId,
  isSynced,
  accessToken,
}: SyncButtonProps) {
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

    try {
      const result = await syncEpisodeAction(episodeId);

      if (result.error) {
        setError(result.error);
        setIsLoading(false);
        return;
      }

      setRunId(result.runId!);
      setShowDialog(true);
      setIsLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
      setIsLoading(false);
    }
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

      {error && <p className="text-destructive mt-1 text-xs">{error}</p>}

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
