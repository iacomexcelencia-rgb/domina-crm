import { describe, expect, it } from 'vitest';
import { splitEventSalesReply } from './messages';
import { customerFacingReply } from './agent';
import { SS27 } from './ss27';

describe('splitEventSalesReply', () => {
  it('groups semantic conversational paragraphs while keeping payment destinations separate',()=>{
    expect(splitEventSalesReply('Oi, Ana!\n\nO evento aborda atendimento e negociação.\n\nEsse conteúdo faz sentido para você?',{compact:true})).toHaveLength(1);
    const parts=splitEventSalesReply('Duas inscrições no cartão.\n\nhttps://pag.ae/checkout\n\nEnvie o comprovante para conferência.',{compact:true});
    expect(parts).toHaveLength(3);expect(parts[1]).toBe('https://pag.ae/checkout');
  });
  it('sends the introduction and question as separate short bubbles', () => {
    expect(splitEventSalesReply('Oi! Sou a Fabi, assistente virtual da Fábrica de Mentores. 😊\n\nComo você prefere ser chamado(a)?'))
      .toEqual([
        'Oi! Sou a Fabi, assistente virtual da Fábrica de Mentores. 😊',
        'Como você prefere ser chamado(a)?',
      ]);
  });

  it('keeps a payment link intact and its next step separate', () => {
    const link = 'https://pagamento.pagbank.com.br/pagamento?code=4885de78-9a45-4454-8e21-a8294e5d8305&t=baa53a22-f859-412a-9629-7c0ec8c1e619';
    const bubbles = splitEventSalesReply(`Aqui está o link para 1 ingresso no Pix: ${link}\n\nQuando concluir, envie o comprovante nesta conversa.`);
    expect(bubbles).toEqual([
      `Aqui está o link para 1 ingresso no Pix: ${link}`,
      'Quando concluir, envie o comprovante nesta conversa.',
    ]);
  });

  it('splits the Pix instructions into readable bubbles and requests a receipt', () => {
    const reply = customerFacingReply({
      intent: 'payment_choice', quantity: 1, paymentMethod: 'pix', reply: '', handoff: false,
    }, { ...SS27, agentBrief: '' });
    const bubbles = splitEventSalesReply(reply.text);
    expect(bubbles.length).toBeGreaterThan(1);
    expect(bubbles.join(' ')).toContain(SS27.pixKey);
    expect(bubbles.join(' ')).toMatch(/comprovante/);
    expect(bubbles.join(' ')).not.toContain(SS27.pixUrl);
  });

  it('keeps a brief acknowledgment with the next question', () => {
    expect(splitEventSalesReply('Legal, Ana! Qual é o nome da sua empresa?'))
      .toEqual(['Legal, Ana! Qual é o nome da sua empresa?']);
  });

  it('breaks a long paragraph at words without changing its content', () => {
    const text = Array.from({ length: 35 }, () => 'informação aprovada').join(' ');
    const bubbles = splitEventSalesReply(text);
    expect(bubbles.length).toBeGreaterThan(1);
    expect(bubbles.every(bubble => bubble.length <= 320)).toBe(true);
    expect(bubbles.join(' ')).toBe(text);
  });
});
