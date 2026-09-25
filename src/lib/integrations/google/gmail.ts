import type { GoogleMessage, GoogleMessagePart } from './types';

function decodeBase64Url(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function header(message: GoogleMessage, name: string) {
  return (
    message.payload?.headers?.find(
      (item) => item.name.toLowerCase() === name.toLowerCase()
    )?.value || null
  );
}

function address(value: string | null) {
  if (!value) return { name: null, email: null };
  const match = value.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return {
      name: match[1].replace(/^"|"$/g, '').trim() || null,
      email: match[2].trim().toLowerCase(),
    };
  }
  const email = value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
  return { name: null, email: email?.toLowerCase() || null };
}

function addresses(value: string | null) {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => address(item).email)
    .filter((item): item is string => Boolean(item));
}

function textBody(part: GoogleMessagePart | undefined): string | null {
  if (!part) return null;
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  for (const child of part.parts ?? []) {
    const value = textBody(child);
    if (value) return value;
  }
  if (!part.parts?.length && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  return null;
}

export function parseGoogleMessage(
  message: GoogleMessage,
  connectedEmail: string
) {
  const from = address(header(message, 'From'));
  const to = addresses(header(message, 'To'));
  const cc = addresses(header(message, 'Cc'));
  const normalizedConnected = connectedEmail.toLowerCase();
  return {
    external_message_id: message.id,
    external_thread_id: message.threadId || null,
    history_id: message.historyId || null,
    direction:
      from.email === normalizedConnected
        ? ('outbound' as const)
        : ('inbound' as const),
    from_email: from.email,
    from_name: from.name,
    to_emails: to,
    cc_emails: cc,
    subject: header(message, 'Subject'),
    snippet: message.snippet || null,
    body_text: textBody(message.payload),
    sent_at: message.internalDate
      ? new Date(Number(message.internalDate)).toISOString()
      : null,
    labels: message.labelIds ?? [],
    provider_payload: {
      messageId: header(message, 'Message-ID'),
      inReplyTo: header(message, 'In-Reply-To'),
    },
  };
}
