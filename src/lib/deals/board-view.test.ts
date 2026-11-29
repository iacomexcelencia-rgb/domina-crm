import { describe, expect, it } from 'vitest';
import type { Deal } from '@/types';
import {
  buildDealSearchIndex,
  buildOperationalPipelineSummary,
  filterBoardDealsByTags,
  MOVING_ACCOUNT_ID,
  searchBoardDeals,
  stagePage,
} from './board-view';
const deals = Array.from({ length: 2014 }, (_, i) => ({
  id: String(i),
  title: `Negócio ${i}`,
  stage_id: i < 1985 ? 'base' : 'new',
  value: 1,
  contact: {
    name: i === 2013 ? 'José Último' : `Contato ${i}`,
    phone: '+55 (79) 99118-9938',
    company: 'ExcelêncIA',
    email: 'contato@example.com',
    tags: [{ name: 'Congresso 2026' }],
  },
})) as Deal[];
const index = buildDealSearchIndex(deals);
describe('large pipeline board', () => {
  it('renders an initial slice without mutating or truncating source totals', () => {
    expect(stagePage(deals, 30).visible).toHaveLength(30);
    expect(stagePage(deals, 30).remaining).toBe(1984);
    expect(deals).toHaveLength(2014);
    expect(deals.reduce((sum, deal) => sum + deal.value, 0)).toBe(2014);
  });
  it('expands progressively preserving order and reaches every card once', () => {
    expect(stagePage(deals, 60).visible).toEqual(deals.slice(0, 60));
    expect(stagePage(deals, 2040).visible).toEqual(deals);
    expect(stagePage(deals, 2040).remaining).toBe(0);
  });
  it('searches all cards, including ones not in the first slice, without accents', () => {
    expect(
      searchBoardDeals(index, 'jose ultimo').map((deal) => deal.id)
    ).toEqual(['2013']);
  });
  it.each([
    'Excelencia',
    'CONGRESSO 2026',
    'contato@example.com',
    '79991189938',
    '(79) 99118-9938',
  ])('matches %s', (query) => {
    expect(searchBoardDeals(index, query)).toHaveLength(2014);
  });
  it('returns no matches or the full list when cleared', () => {
    expect(searchBoardDeals(index, 'nonexistent')).toHaveLength(0);
    expect(searchBoardDeals(index, '')).toEqual(deals);
  });
  it('handles empty columns', () =>
    expect(stagePage([], 30)).toEqual({ visible: [], remaining: 0 }));

  it('filters by one or more selected tags using OR logic', () => {
    const tagged = [
      {
        ...deals[0],
        contact: {
          ...deals[0].contact,
          tags: [{ id: 'base', name: 'BASE DE CONTATOS', color: '#000' }],
        },
      },
      {
        ...deals[1],
        contact: {
          ...deals[1].contact,
          tags: [{ id: 'paid', name: 'TRÁFEGO PAGO', color: '#000' }],
        },
      },
    ] as Deal[];

    expect(
      filterBoardDealsByTags(tagged, ['paid']).map((deal) => deal.id)
    ).toEqual(['1']);
    expect(filterBoardDealsByTags(tagged, ['base', 'paid'])).toHaveLength(2);
  });

  it('builds the operational summary from unique contacts, tags and stages', () => {
    const stages = [
      { id: 'conversation', name: 'Em conversa' },
      { id: 'interested', name: 'Interessado' },
      { id: 'pending', name: 'Pagamento pendente' },
      { id: 'bought', name: 'Comprou' },
    ];
    const operationalDeals = [
      {
        id: '1',
        contact_id: 'contact-1',
        stage_id: 'interested',
        contact: {
          id: 'contact-1',
          tags: [
            { id: 'base', name: 'BASE DE CONTATOS', color: '#000' },
            { id: 'paid', name: 'TRÁFEGO PAGO', color: '#000' },
          ],
        },
      },
      {
        id: '2',
        contact_id: 'contact-2',
        stage_id: 'pending',
        contact: {
          id: 'contact-2',
          tags: [{ id: 'paid', name: 'TRÁFEGO PAGO', color: '#000' }],
        },
      },
      {
        id: '3',
        contact_id: 'contact-3',
        stage_id: 'bought',
        contact: {
          id: 'contact-3',
          tags: [{ id: 'base', name: 'BASE DE CONTATO', color: '#000' }],
        },
      },
    ] as Deal[];

    expect(buildOperationalPipelineSummary(stages, operationalDeals, 'other-account')).toEqual({
      baseContacts: 2,
      paidTraffic: 2,
      interested: 1,
      paymentPending: 1,
      purchased: 1,
    });
  });

  it('matches the Moving stage total and counts wins across the selected funnel', () => {
    const stages = [
      { id: 'meeting', name: 'Interessado / Reunião' },
      { id: 'member', name: 'Membro - BLACK' },
      { id: 'purchased', name: 'Comprou' },
    ];
    const movingDeals = [
      { id: '1', contact_id: 'ana', stage_id: 'meeting', status: 'open' },
      { id: '2', contact_id: 'ana', stage_id: 'meeting', status: 'won' },
      { id: '3', contact_id: 'bia', stage_id: 'member', status: 'won' },
      { id: '4', contact_id: 'leo', stage_id: 'purchased', status: 'open' },
      { id: '5', contact_id: 'rui', stage_id: 'member', status: 'lost' },
    ] as Deal[];

    expect(buildOperationalPipelineSummary(stages, movingDeals, MOVING_ACCOUNT_ID))
      .toMatchObject({ interested: 2, purchased: 2 });
  });
});
