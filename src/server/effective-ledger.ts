import { applyRevisions } from '../shared/ledger';
import type { LedgerEvent } from '../shared/ledger';
import type { AppDatabase } from './database';

export function listEffectiveLedgerEvents(database: AppDatabase): LedgerEvent[] {
  const events = database.ledgerEvents.listAll();
  const revisions = events.flatMap((event) => database.revisions.listByEvent(event.id));
  return applyRevisions(events, revisions);
}

export function listEffectiveLedgerEventsByProduct(database: AppDatabase, productId: string): LedgerEvent[] {
  return listEffectiveLedgerEvents(database).filter((event) => event.productId === productId);
}
