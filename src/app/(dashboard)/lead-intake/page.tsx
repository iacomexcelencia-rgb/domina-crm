import { LeadIntakePanel } from '@/components/lead-intake/lead-intake-panel';

export default function LeadIntakePage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-foreground text-2xl font-bold">
          Entrada de novos leads
        </h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Classifique conversas novas quando houver mais de um funil ativo.
        </p>
      </div>
      <LeadIntakePanel limit={100} />
    </div>
  );
}
