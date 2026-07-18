'use client';

import { useSyncExternalStore } from 'react';
import { Download } from 'lucide-react';

import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { pwaInstallStore } from '@/lib/pwa/install';

interface InstallDominaMenuItemProps {
  onShowIosInstructions: () => void;
}

export function InstallDominaMenuItem({
  onShowIosInstructions,
}: InstallDominaMenuItemProps) {
  const snapshot = useSyncExternalStore(
    pwaInstallStore.subscribe,
    pwaInstallStore.getSnapshot,
    pwaInstallStore.getServerSnapshot
  );

  if (snapshot.mode === 'hidden') return null;

  const handleClick = () => {
    if (snapshot.mode === 'ios') {
      onShowIosInstructions();
      return;
    }

    void pwaInstallStore.promptInstall().catch(() => undefined);
  };

  return (
    <DropdownMenuItem
      onClick={handleClick}
      className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
    >
      <Download className="size-4" />
      {snapshot.mode === 'ios' ? 'Adicionar à tela inicial' : 'Instalar DOMINA'}
    </DropdownMenuItem>
  );
}

interface InstallDominaIosDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function InstallDominaIosDialog({
  open,
  onOpenChange,
}: InstallDominaIosDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Adicionar à tela inicial</DialogTitle>
          <DialogDescription>
            No navegador, toque em Compartilhar e depois em Adicionar à Tela de
            Início.
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
