import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Deal, PipelineStage } from '@/types';
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ defaultCurrency: 'BRL', canEditSettings: true }),
}));
vi.mock('./deal-card', () => ({
  DealCard: ({ deal }: { deal: Deal }) => <div>{deal.title}</div>,
}));
import { PipelineBoard } from './pipeline-board';

describe('board rendering', () => {
  it('mounts only 30 cards per column while displaying the full count', () => {
    const deals = Array.from({ length: 1985 }, (_, i) => ({
      id: `deal-${i}`,
      title: `Negócio ${i}`,
      stage_id: 'base',
      value: 0,
    })) as Deal[];
    const stages = [
      { id: 'base', name: 'Base', position: 0, color: '#000' },
      { id: 'new', name: 'Novo Lead', position: 1, color: '#fff' },
    ] as PipelineStage[];
    const html = renderToStaticMarkup(
      <PipelineBoard
        stages={stages}
        deals={deals}
        onDealMoved={() => {}}
        onAddDeal={() => {}}
        onEditDeal={() => {}}
      />
    );
    expect(html.match(/data-deal-id=/g)).toHaveLength(30);
    expect(html).toContain('1985');
    expect(html).toContain('1955');
    expect(html).toContain('Mostrar mais negócios em Base');
    expect(html).toContain('Buscar negócios no funil');
    expect(html).toContain('Etapa Novo Lead');
  });
});
