import type { MicrosoftMessage, MicrosoftRecipient } from './types';

function recipient(value: MicrosoftRecipient | undefined) {
  return {
    name: value?.emailAddress?.name?.trim() || null,
    email: value?.emailAddress?.address?.trim().toLowerCase() || null,
  };
}

function recipients(values: MicrosoftRecipient[] | undefined) {
  return (values ?? [])
    .map((value) => recipient(value).email)
    .filter((value): value is string => Boolean(value));
}

function plainText(message: MicrosoftMessage) {
  const content = message.body?.content;
  if (!content) return null;
  if (message.body?.contentType?.toLowerCase() !== 'html') return content;
  return content
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+\n/g, '\n')
    .trim();
}

export function parseMicrosoftMessage(
  message: MicrosoftMessage,
  connectedEmail: string
) {
  const from = recipient(message.from);
  const to = recipients(message.toRecipients);
  const cc = recipients(message.ccRecipients);
  return {
    external_message_id: message.id,
    external_thread_id: message.conversationId || null,
    internet_message_id: message.internetMessageId || null,
    direction:
      from.email === connectedEmail.toLowerCase()
        ? ('outbound' as const)
        : ('inbound' as const),
    from_email: from.email,
    from_name: from.name,
    to_emails: to,
    cc_emails: cc,
    subject: message.subject || null,
    snippet: message.bodyPreview || null,
    body_text: plainText(message),
    sent_at: message.sentDateTime || message.receivedDateTime || null,
    categories: message.categories ?? [],
    provider_payload: {
      isDraft: message.isDraft === true,
      internetMessageId: message.internetMessageId || null,
    },
  };
}
