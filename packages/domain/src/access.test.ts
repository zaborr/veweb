import { describe, expect, it } from 'vitest';
import { gbAccess, slugify, takesOrders, type GbAccessInput } from './access';

const customer: GbAccessInput = {
  status: 'open',
  visibility: 'visible',
  privateMode: false,
  isGbAdmin: false,
  isSuperadmin: false,
  blocked: false,
  vip: false,
  member: false,
};

describe('gbAccess', () => {
  it('lets customers see an open, visible GB', () => {
    expect(gbAccess(customer)).toBe('view');
    expect(gbAccess({ ...customer, status: 'closed' })).toBe('view');
  });

  it('hides drafts and hidden GBs from customers, not from admins', () => {
    expect(gbAccess({ ...customer, status: 'draft' })).toBe('none');
    expect(gbAccess({ ...customer, visibility: 'hidden' })).toBe('none');
    expect(gbAccess({ ...customer, status: 'draft', isGbAdmin: true })).toBe('admin');
    expect(gbAccess({ ...customer, visibility: 'hidden', isSuperadmin: true })).toBe('admin');
  });

  it('needs the VIP list for a VIP GB and the member list in private mode', () => {
    expect(gbAccess({ ...customer, visibility: 'vip' })).toBe('none');
    expect(gbAccess({ ...customer, visibility: 'vip', vip: true })).toBe('view');
    expect(gbAccess({ ...customer, privateMode: true })).toBe('none');
    expect(gbAccess({ ...customer, privateMode: true, member: true })).toBe('view');
  });

  it('keeps blocked accounts out, even VIP members', () => {
    expect(gbAccess({ ...customer, blocked: true })).toBe('none');
    expect(gbAccess({ ...customer, visibility: 'vip', vip: true, blocked: true })).toBe('none');
  });
});

describe('slugify', () => {
  it('makes an address part from a name', () => {
    expect(slugify('Mi GB de Diciembre')).toBe('mi-gb-de-diciembre');
    expect(slugify('  Café & más!! 2026 ')).toBe('cafe-mas-2026');
    expect(slugify('---')).toBe('');
  });
});

describe('takesOrders', () => {
  const now = new Date('2026-12-10T10:00:00Z');
  it('takes orders while open and before the closing date', () => {
    expect(takesOrders('open', null, now)).toBe(true);
    expect(takesOrders('open', new Date('2026-12-10T11:00:00Z'), now)).toBe(true);
    expect(takesOrders('open', new Date('2026-12-10T10:00:00Z'), now)).toBe(false);
    expect(takesOrders('closed', null, now)).toBe(false);
  });
});
