import { describe, expect, it } from 'vitest';
import { getPageTitle } from './page-title';
import { audienceLabel, operationalStatusLabel } from './operational-labels';
describe('operational labels', () => {
  it.each([
    ['/agents', 'Agentes IA'],
    ['/flows/abc', 'Fluxos'],
    ['/automations', 'Automações'],
    ['/agents-unrelated', 'Painel'],
  ])('titles %s', (path, title) => {
    expect(getPageTitle(path)).toBe(title);
  });
  it.each([
    ['running', 'Em execução'],
    ['completed', 'Concluído'],
    ['sent', 'Enviado'],
    ['queued', 'Na fila'],
    ['disconnected', 'Desconectado'],
  ])('localizes %s', (status, label) => {
    expect(operationalStatusLabel(status)).toBe(label);
  });
  it('labels audience and does not present unknown status as sent', () => {
    expect(audienceLabel('manual')).toBe('Seleção individual');
    expect(operationalStatusLabel('unexpected')).toBe('Status não reconhecido');
  });
});
