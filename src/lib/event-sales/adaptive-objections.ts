import type { EventSalesFacts } from './agent';
export const ADAPTIVE_OBJECTIONS_VERSION = '2026-11-15';
/** Opt-in rollout for the one owner-approved operation. No customer-text classifier. */
export function adaptiveObjectionsEnabled(facts: EventSalesFacts): boolean {
  return process.env.FABI_ADAPTIVE_OBJECTIONS_VERSION === ADAPTIVE_OBJECTIONS_VERSION &&
    facts.accountId === '871ea986-9d9b-4d7b-a0f8-da44687a1de3' &&
    facts.operationId === '58384ca9-a7e3-4953-91af-52747baafa31';
}
