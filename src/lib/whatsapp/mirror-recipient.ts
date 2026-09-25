type WhatsAppLookupResult = {
  jid: string;
  exists: boolean;
};

type WhatsAppLookup = (
  ...phoneNumbers: string[]
) => Promise<WhatsAppLookupResult[] | undefined>;

export class MirrorRecipientError extends Error {
  readonly permanent = true;

  constructor(message: string) {
    super(message);
    this.name = 'MirrorRecipientError';
  }
}

export async function resolveMirrorRecipientJid(
  rawPhone: string,
  lookup: WhatsAppLookup
) {
  const phone = rawPhone.replace(/\D/g, '');
  if (!phone) {
    throw new MirrorRecipientError('Numero de destino invalido.');
  }

  const results = await lookup(phone);
  const recipient = results?.find((result) => result.exists);

  if (!recipient?.jid) {
    throw new MirrorRecipientError(
      'O numero informado nao foi encontrado no WhatsApp. Confira o DDD e o numero do contato.'
    );
  }

  return recipient.jid;
}
