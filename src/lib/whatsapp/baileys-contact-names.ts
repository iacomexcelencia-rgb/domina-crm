import type { Contact, WAMessageKey } from '@whiskeysockets/baileys'
import { phoneFromBaileysJid } from './baileys-identity'

type ContactNameRecord = Partial<
  Pick<
    Contact,
    | 'id'
    | 'lid'
    | 'phoneNumber'
    | 'name'
    | 'notify'
    | 'verifiedName'
    | 'username'
  >
>

export type BaileysContactNameSource = 'peer_profile' | 'address_book'

function cleanName(value: string | null | undefined) {
  const cleaned = value?.trim().replace(/\s+/g, ' ')
  return cleaned || null
}

function identityKeys(value: string | null | undefined) {
  const cleaned = value?.trim().toLowerCase()
  if (!cleaned) return []

  const keys = [cleaned]
  const phone = phoneFromBaileysJid(cleaned)
  if (phone) keys.push(`phone:${phone}`)
  return keys
}

export function preferredBaileysContactIdentity(contact: ContactNameRecord) {
  const addressBookName =
    cleanName(contact.name) || cleanName(contact.verifiedName)
  if (addressBookName) {
    return { name: addressBookName, source: 'address_book' as const }
  }

  const peerProfileName = cleanName(contact.notify) || cleanName(contact.username)
  if (peerProfileName) {
    return { name: peerProfileName, source: 'peer_profile' as const }
  }

  return null
}

export function preferredBaileysContactName(contact: ContactNameRecord) {
  return preferredBaileysContactIdentity(contact)?.name || null
}

export function indexBaileysContactNames(
  names: Map<string, string>,
  contacts: ContactNameRecord[],
) {
  for (const contact of contacts) {
    const name = preferredBaileysContactName(contact)
    if (!name) continue

    const keys = [
      ...identityKeys(contact.id),
      ...identityKeys(contact.lid),
      ...identityKeys(contact.phoneNumber),
    ]

    for (const key of keys) names.set(key, name)
  }
}

export function resolveBaileysContactName(
  names: ReadonlyMap<string, string>,
  key: WAMessageKey,
  peerPhone: string,
) {
  const candidates = [
    key.remoteJid,
    key.remoteJidAlt,
    key.participant,
    key.participantAlt,
  ]

  for (const candidate of candidates) {
    for (const lookupKey of identityKeys(candidate)) {
      const name = names.get(lookupKey)
      if (name) return name
    }
  }

  return names.get(`phone:${peerPhone}`) || null
}
