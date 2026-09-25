# Google OAuth commercial release checklist

This checklist intentionally keeps the homologation OAuth project in testing.
Production must use a separate Google Cloud project and credentials.

## Blocking commercial prerequisites

- Choose and verify a custom production domain in Google Search Console.
- Publish the DOMINA homepage, privacy policy, terms and deletion instructions
  under that verified domain.
- Create a dedicated production Google Cloud project and configure the OAuth
  branding with the same domain, support email and developer contact.
- Configure the exact production redirect URI:
  `https://<production-domain>/api/integrations/google/callback`.
- Enable the Gmail and Google Calendar APIs and request only the scopes used by
  the product.
- Record an English demo video showing the complete OAuth consent flow and how
  each requested scope is used inside the CRM.
- Submit the OAuth verification request only after the production domain and
  redirect URI are stable.
- Because `gmail.readonly` is a Restricted scope and DOMINA stores or transmits
  this data server-side, plan the required third-party security assessment
  before commercial release.

## Scope justifications

| Scope                            | Product use                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------ |
| `openid`, `email`, `profile`     | Identify the connected Google account and show the account owner which identity is active. |
| `calendar.events`                | Create, update and cancel CRM appointments in the calendar selected by the user.           |
| `calendar.calendarlist.readonly` | List calendars so the user can select the destination calendar.                            |
| `calendar.freebusy`              | Prevent public booking conflicts without reading unrelated event content.                  |
| `gmail.readonly`                 | Show recent email history and associate messages with CRM contacts.                        |
| `gmail.send`                     | Send user-composed email from the explicitly connected Gmail account.                      |

## Evidence package

- Screenshots of the public legal pages and their links from the homepage.
- Screen recording of connect, consent, calendar selection, email history,
  public booking, reschedule, cancellation and disconnect.
- Test-account credentials supplied only through Google's verification form.
- Data-flow description: tokens encrypted server-side, tenant-scoped database
  rows, account capability checks, audit events and revocation behavior.
- Confirmation that Kleisso and every existing Base account keep the feature
  disabled.

## Official references

- [Gmail OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [OAuth verification requirements](https://support.google.com/cloud/answer/13461325)
- [OAuth production readiness](https://developers.google.com/identity/protocols/oauth2/production-readiness/overview)
