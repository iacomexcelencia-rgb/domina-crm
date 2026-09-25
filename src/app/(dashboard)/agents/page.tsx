'use client';

import { useEffect, useState } from 'react';
import { Bot, Coins, Sparkles, Settings2 } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { AiPlayground } from '@/components/agents/ai-playground';
import { AiConfig } from '@/components/settings/ai-config';
import { useAuth } from '@/hooks/use-auth';
import { PreviewModuleComingSoon } from '@/components/preview/preview-module-coming-soon';
import { ManagedAiSettings } from '@/components/agents/managed-ai-settings';

type Tab = 'playground' | 'setup' | 'managed';

export default function AgentsPage() {
  const { hasAdvancedFeature, profileLoading } = useAuth();
  const hasAccess = hasAdvancedFeature('agents');
  const hasManagedAi = hasAdvancedFeature('crm_ai');
  const [tab, setTab] = useState<Tab>('playground');
  const [decided, setDecided] = useState(false);

  // Land first-time users on Setup, returning users on the Playground.
  useEffect(() => {
    if (profileLoading || !hasAccess) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/config');
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setTab(data?.configured ? 'playground' : 'setup');
      } catch {
        if (!cancelled) setTab('setup');
      } finally {
        if (!cancelled) setDecided(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [profileLoading, hasAccess]);

  if (profileLoading) {
    return null;
  }

  if (!hasAccess) {
    return <PreviewModuleComingSoon moduleKey="agents" />;
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Bot className="text-primary h-6 w-6" />
        <h1 className="text-foreground text-2xl font-bold tracking-tight">
          Agentes IA
        </h1>
      </div>
      <p className="text-muted-foreground mt-1 text-sm">
        Configure seu agente de IA com a sua própria chave, teste no ambiente de
        simulação e depois use nas respostas aos clientes.
      </p>

      {decided && (
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="mt-6"
        >
          <TabsList>
            <TabsTrigger value="playground">
              <Sparkles className="mr-1.5 h-4 w-4" /> Simulador
            </TabsTrigger>
            <TabsTrigger value="setup">
              <Settings2 className="mr-1.5 h-4 w-4" /> Configuração
            </TabsTrigger>
            {hasManagedAi && (
              <TabsTrigger value="managed">
                <Coins className="mr-1.5 h-4 w-4" /> Créditos e autonomia
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="playground" className="mt-4">
            <AiPlayground onGoToSetup={() => setTab('setup')} />
          </TabsContent>

          <TabsContent value="setup" className="mt-4">
            <AiConfig />
          </TabsContent>

          {hasManagedAi && (
            <TabsContent value="managed" className="mt-4">
              <ManagedAiSettings />
            </TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
}
