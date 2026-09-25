export const MICROSOFT_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'User.Read',
  'Mail.Read',
  'Mail.Send',
  'Calendars.ReadWrite',
] as const;

export interface MicrosoftConnectionRow {
  id: string;
  account_id: string;
  user_id: string;
  provider: 'microsoft';
  status: 'active' | 'expired' | 'error' | 'revoked';
  external_account_id: string | null;
  external_email: string | null;
  display_name: string | null;
  scopes: string[];
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  token_expires_at: string | null;
  last_error_code: string | null;
  last_error_at: string | null;
  last_synced_at: string | null;
  revoked_at: string | null;
  metadata: Record<string, unknown>;
}

export interface MicrosoftCalendarLinkRow {
  id: string;
  account_id: string;
  connection_id: string;
  user_id: string;
  external_calendar_id: string;
  calendar_name: string;
  timezone: string;
  is_primary: boolean;
  sync_enabled: boolean;
  delta_link_encrypted: string | null;
  last_synced_at: string | null;
}

export interface MicrosoftCalendar {
  id: string;
  name: string;
  canEdit?: boolean;
  isDefaultCalendar?: boolean;
}

export interface MicrosoftEvent {
  id: string;
  '@odata.etag'?: string;
  subject?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  isCancelled?: boolean;
  webLink?: string;
  lastModifiedDateTime?: string;
  transactionId?: string;
}

export interface MicrosoftRecipient {
  emailAddress?: { name?: string; address?: string };
}

export interface MicrosoftMessage {
  id: string;
  conversationId?: string;
  internetMessageId?: string;
  subject?: string;
  bodyPreview?: string;
  body?: { contentType?: string; content?: string };
  from?: MicrosoftRecipient;
  toRecipients?: MicrosoftRecipient[];
  ccRecipients?: MicrosoftRecipient[];
  receivedDateTime?: string;
  sentDateTime?: string;
  categories?: string[];
  isDraft?: boolean;
}
