export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
] as const;

export interface GoogleConnectionRow {
  id: string;
  account_id: string;
  user_id: string;
  provider: 'google';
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

export interface GoogleCalendarLinkRow {
  id: string;
  account_id: string;
  connection_id: string;
  user_id: string;
  external_calendar_id: string;
  calendar_name: string;
  timezone: string;
  is_primary: boolean;
  sync_enabled: boolean;
  sync_token_encrypted: string | null;
  last_synced_at: string | null;
}

export interface GoogleCalendarEntry {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole?: string;
  timeZone?: string;
}

export interface GoogleCalendarEvent {
  id: string;
  status?: string;
  etag?: string;
  summary?: string;
  description?: string;
  htmlLink?: string;
  updated?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  attendees?: Array<{ email?: string; displayName?: string }>;
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

export interface GoogleMessageHeader {
  name: string;
  value: string;
}

export interface GoogleMessagePart {
  mimeType?: string;
  filename?: string;
  headers?: GoogleMessageHeader[];
  body?: { data?: string; size?: number };
  parts?: GoogleMessagePart[];
}

export interface GoogleMessage {
  id: string;
  threadId?: string;
  historyId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GoogleMessagePart;
}
