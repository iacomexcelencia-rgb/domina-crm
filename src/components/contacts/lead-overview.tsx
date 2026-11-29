import type { ReactNode } from 'react';
import { ArrowUpRight, BriefcaseBusiness, CalendarDays, MessageCircle, NotebookPen, Tag as TagIcon } from 'lucide-react';
import type { Contact, ContactNote, Conversation, Deal, Tag } from '@/types';
import { formatCurrency } from '@/lib/currency';

export type LeadThread = Pick<Conversation, 'id' | 'last_message_text' | 'last_message_at' | 'status' | 'created_at'>;
export const chatStatus = { open: 'Aberta', pending: 'Pendente', closed: 'Encerrada' };
export const dealStatus = { open: 'Em aberto', won: 'Ganho', lost: 'Perdido' };
export function leadDate(value?: string | null) {
  if (!value) return 'Não informado';
  const date = new Date(value.length === 10 ? value + 'T12:00:00' : value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('pt-BR', {day:'2-digit', month:'short', year:'numeric'}) : 'Não informado';
}

function Tile({icon, title, action, onClick, children}: {icon: ReactNode; title: string; action: string; onClick: () => void; children: ReactNode}) {
  return <section className="lead-tile"><div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold">{icon}{title}</h3>
    <button type="button" className="lead-link" onClick={onClick}>{action}<ArrowUpRight size={14}/></button></div>{children}</section>;
}

export function LeadOverview({contact, deal, note, thread, tags, onTab, onEdit, canEdit, showValue, currency, dealsFailed, threadsFailed}: {
  contact: Contact; deal?: Deal; note?: ContactNote; thread?: LeadThread; tags: Tag[];
  onTab: (value: string) => void; onEdit: (deal: Deal) => void; canEdit: boolean; showValue: boolean; currency: string; dealsFailed: boolean; threadsFailed: boolean;
}) {
  return <div className="lead-overview">
    <section className="lead-opportunity">
      <p className="lead-eyebrow flex items-center gap-2"><BriefcaseBusiness size={15}/> Oportunidade em foco</p>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-2">
        <h3 className="min-w-0 text-xl font-semibold tracking-tight">{deal?.title || (dealsFailed ? 'Negócios indisponíveis' : 'Sem negócio vinculado')}</h3>
        {deal && canEdit && <button className="lead-link" onClick={() => onEdit(deal)}>Editar negócio <ArrowUpRight size={15}/></button>}
      </div>
      {deal ? <><dl className="lead-facts">
        <div><dt>Etapa</dt><dd>{deal.stage?.name || 'Não informada'}</dd></div>
        <div><dt>Situação</dt><dd>{dealStatus[deal.status || 'open']}</dd></div>
        {showValue && <div><dt>Valor</dt><dd>{formatCurrency(deal.value,deal.currency || currency)}</dd></div>}
        <div><dt>Fechamento previsto</dt><dd>{leadDate(deal.expected_close_date)}</dd></div>
        {deal.assignee?.full_name && <div><dt>Responsável</dt><dd>{deal.assignee.full_name}</dd></div>}
      </dl>{deal.event_sales_summary && <div className="mt-3 border-t border-border pt-3"><strong>Resumo da Fabi</strong><p className="mt-1 whitespace-pre-wrap">{deal.event_sales_summary}</p></div>}</> :
      <p className="mt-2 text-sm text-muted-foreground">{dealsFailed ? 'Consulte a aba Negócios para tentar novamente.' : 'Os dados de atendimento e o cadastro já estão disponíveis.'}</p>}
    </section>
    <Tile icon={<MessageCircle size={17}/>} title="Último atendimento" action="Conversas" onClick={() => onTab('threads')}>
      <p className="lead-sample">{thread ? thread.last_message_text || 'Conversa sem prévia de mensagem.' : threadsFailed ? 'Não foi possível consultar as conversas.' : 'Nenhuma conversa registrada.'}</p>
      {thread && <small>{chatStatus[thread.status]} · {leadDate(thread.last_message_at || thread.created_at)}</small>}
    </Tile>
    <Tile icon={<NotebookPen size={17}/>} title="Última nota" action="Notas" onClick={() => onTab('notes')}>
      <p className="lead-sample">{note?.note_text || 'Nenhuma nota registrada.'}</p>{note && <small>{leadDate(note.created_at)}</small>}
    </Tile>
    <Tile icon={<TagIcon size={17}/>} title="Etiquetas" action="Ver etiquetas" onClick={() => onTab('tags')}>
      <div className="mt-3 flex flex-wrap gap-1.5">{tags.length ? tags.map(t => <span key={t.id} className="lead-chip"><i style={{backgroundColor:t.color}}/>{t.name}</span>) : <small>Sem etiquetas atribuídas.</small>}</div>
    </Tile>
    <Tile icon={<CalendarDays size={17}/>} title="Cadastro" action="Ver dados" onClick={() => onTab('details')}>
      <p className="lead-sample">{contact.company || contact.email || contact.phone || 'Sem dados adicionais.'}</p><small>Contato desde {leadDate(contact.created_at)}</small>
    </Tile>
  </div>;
}
