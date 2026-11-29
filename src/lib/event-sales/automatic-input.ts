/** Conservative service-event filter. Never discard a normal short answer or media. */
export function isAutomaticEventSalesInput(contentType: string, text: string | null): boolean {
  if (['reaction', 'protocol', 'system'].includes(contentType) || contentType === 'unknown' && !text?.trim()) return true;
  if (contentType !== 'text') return false;
  if (!text?.trim()) return true;
  const value = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /^(?:\[?mensagem automatica\]?|\[?resposta automatica\]?)[\s:!.-]/.test(value) ||
    /\b(?:codigo de verificacao|codigo de seguranca|seu codigo (?:do|de) whatsapp)\b.{0,35}\d{4,8}\b/.test(value) ||
    /^\s*\d{4,8}\s+(?:e\s+)?(?:o\s+)?seu codigo de (?:confirmacao|verificacao|seguranca)\b/.test(value) ||
    /\beste canal (?:aqui )?e um assistente virtual\b/.test(value) ||
    /\b(?:digite|selecione)\s*1\b[\s\S]{0,300}\b(?:digite|selecione)\s*2\b/.test(value);
}
