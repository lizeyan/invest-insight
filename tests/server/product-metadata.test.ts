import { describe, expect, it } from 'vitest';
import { lookupProductMetadataByCode, normalizeProductMetadataCode } from '../../src/server/product-metadata';

describe('product metadata catalog', () => {
  it('normalizes blank product codes as unsupported input', () => {
    expect(normalizeProductMetadataCode('   ')).toBeUndefined();
    expect(lookupProductMetadataByCode('   ')).toBeUndefined();
  });
});
