import type { SalesMemory } from './memory';
import type { SalesStage } from './policy';

export const SIMULATOR_STAGES: Record<SalesStage, string> = {
  base: 'Base de contatos', new_lead: 'Novo lead', conversation: 'Em conversa',
  interested: 'Interessado', link_sent: 'Link / dados de pagamento enviados',
  payment_pending: 'Pagamento pendente', purchased: 'Comprou', disqualified: 'Desqualificado',
};
export type SimulatorState = { memory: SalesMemory; stage: SalesStage; stopped: boolean };
