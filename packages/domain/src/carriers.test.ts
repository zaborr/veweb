import { describe, expect, it } from 'vitest';
import { trackingUrl } from './carriers';

describe('trackingUrl', () => {
  it('uses the carrier page when known, 17TRACK otherwise', () => {
    expect(trackingUrl('Correos', 'PQ123ES')).toContain('correos.es');
    expect(trackingUrl('correos', ' PQ123ES ')).toContain('tracking-number=PQ123ES');
    expect(trackingUrl('SEUR', 'A B')).toBe('https://t.17track.net/en#nums=A%20B');
    expect(trackingUrl(null, 'X1')).toBe('https://t.17track.net/en#nums=X1');
    expect(trackingUrl('DHL', '')).toBeNull();
  });
});
