import { DomainError } from '@poshanpass/domain';

export interface StockBalance {
  availableGrams: number;
  reservedGrams: number;
  distributedGrams: number;
}

export interface StockMovement {
  schoolId: string;
  siteId: string;
  kind: 'receive' | 'reserve' | 'release' | 'collect';
  grams: number;
}

export interface StockReceipt {
  requestId: string;
  grams: number;
  reference: string;
  actorSub: string;
  receivedAt: string;
}

export const emptyStock: StockBalance = {
  availableGrams: 0,
  reservedGrams: 0,
  distributedGrams: 0,
};

export function stockDelta({ kind, grams }: StockMovement): StockBalance {
  switch (kind) {
    case 'receive': return { ...emptyStock, availableGrams: grams };
    case 'reserve': return { ...emptyStock, availableGrams: -grams, reservedGrams: grams };
    case 'release': return { ...emptyStock, availableGrams: grams, reservedGrams: -grams };
    case 'collect': return { ...emptyStock, reservedGrams: -grams, distributedGrams: grams };
  }
}

export function insufficientStock(required: number, available: number): DomainError {
  return new DomainError('INSUFFICIENT_STOCK',
    `Stock shortfall: ${required.toLocaleString('en-IN')} g required, ${available.toLocaleString('en-IN')} g available. Record verified stock before issuing passes.`);
}

export function assertSameReceipt(existing: StockReceipt, input: StockReceipt): void {
  if (existing.requestId !== input.requestId || existing.grams !== input.grams || existing.reference !== input.reference || existing.actorSub !== input.actorSub) {
    throw new DomainError('STALE_VERSION', 'This delivery reference was already recorded at this pickup site.');
  }
}
