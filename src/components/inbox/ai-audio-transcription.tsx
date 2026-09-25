'use client';

import { useEffect, useState } from 'react';
import { FileAudio, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

interface Transcription {
  status: 'queued' | 'processing' | 'completed' | 'failed';
  transcript: string | null;
  error_code: string | null;
}

export function AiAudioTranscription({ messageId }: { messageId: string }) {
  const { hasAdvancedFeature } = useAuth();
  const enabled = hasAdvancedFeature('crm_ai');
  const [value, setValue] = useState<Transcription | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void fetch(`/api/ai/audio/${messageId}/transcription`, {
      cache: 'no-store',
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => {
        if (active && json) setValue(json.transcription ?? null);
      });
    return () => {
      active = false;
    };
  }, [enabled, messageId]);

  useEffect(() => {
    if (
      !enabled ||
      (value?.status !== 'queued' && value?.status !== 'processing')
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      void fetch(`/api/ai/audio/${messageId}/transcription`, {
        cache: 'no-store',
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((json) => {
          if (json?.transcription) setValue(json.transcription);
        });
    }, 3_000);
    return () => window.clearInterval(timer);
  }, [enabled, messageId, value?.status]);

  if (!enabled) return null;

  const request = async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/ai/audio/${messageId}/transcription`, {
        method: 'POST',
      });
      const json = await response.json();
      if (!response.ok)
        throw new Error(json.error ?? 'Não foi possível transcrever');
      setValue(
        (current) =>
          current ?? { status: 'queued', transcript: null, error_code: null }
      );
      toast.success(
        json.queued
          ? 'Áudio colocado na fila de transcrição.'
          : 'Transcrição já solicitada.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível transcrever'
      );
    } finally {
      setLoading(false);
    }
  };

  if (value?.status === 'completed' && value.transcript) {
    return (
      <div className="bg-background/50 mt-2 max-w-72 rounded-md border border-current/15 p-2 text-xs">
        <p className="mb-1 font-medium">Transcrição</p>
        <p className="whitespace-pre-wrap">{value.transcript}</p>
      </div>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="mt-1 h-7 px-2 text-xs"
      onClick={() => void request()}
      disabled={
        loading || value?.status === 'queued' || value?.status === 'processing'
      }
    >
      {loading ||
      value?.status === 'queued' ||
      value?.status === 'processing' ? (
        <Loader2 className="mr-1 h-3 w-3 animate-spin" />
      ) : (
        <FileAudio className="mr-1 h-3 w-3" />
      )}
      {value?.status === 'failed' ? 'Tentar novamente' : 'Transcrever áudio'}
    </Button>
  );
}
