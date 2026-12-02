import { describe, expect, it } from 'vitest';
import { isPhoneAssigned, linkExtensions, ASSIGNED_STATUSES, UNASSIGNED_STATUSES } from '@/data/models';
import type { TeamsPhoneNumberAssignments } from '@/data/models';

function phone(overrides: Partial<TeamsPhoneNumberAssignments> = {}): TeamsPhoneNumberAssignments {
  return {
    id: 'p1',
    telephonenumber: '+441512247300',
    isocountrycode: 'GB',
    locationname: 'London',
    numberrangetag: '#7300',
    assignmentstatus: 'Unassigned',
    assigneduser: null,
    ...overrides,
  } as TeamsPhoneNumberAssignments;
}

describe('isPhoneAssigned', () => {
  it('treats the unassigned vocabulary as free', () => {
    for (const status of UNASSIGNED_STATUSES) {
      expect(isPhoneAssigned(phone({ assignmentstatus: status }))).toBe(false);
    }
  });

  it('treats the assigned vocabulary as taken', () => {
    for (const status of ASSIGNED_STATUSES) {
      expect(isPhoneAssigned(phone({ assignmentstatus: status }))).toBe(true);
    }
  });

  it('recognises exactly the two in-scope states', () => {
    expect([...UNASSIGNED_STATUSES]).toEqual(['unassigned']);
    expect([...ASSIGNED_STATUSES]).toEqual(['userassigned']);
  });

  it('never frees a number on an out-of-scope status', () => {
    // The bulk grid query omits the lookup, so a legacy spelling like 'Assigned'
    // has no evidence behind it and must not be offered for reassignment.
    for (const status of ['Assigned', 'VoiceApplicationAssigned', 'PolicyAssigned']) {
      expect(isPhoneAssigned(phone({ assignmentstatus: status }))).toBe(true);
    }
  });

  it('is case and whitespace insensitive', () => {
    expect(isPhoneAssigned(phone({ assignmentstatus: '  UserAssigned  ' }))).toBe(true);
    expect(isPhoneAssigned(phone({ assignmentstatus: 'UNASSIGNED' }))).toBe(false);
  });

  it('treats a null or empty status as free', () => {
    expect(isPhoneAssigned(phone({ assignmentstatus: null }))).toBe(false);
    expect(isPhoneAssigned(phone({ assignmentstatus: '' }))).toBe(false);
  });

  it('lets evidence win over a blank status', () => {
    // Blank is missing information, unlike an explicit 'Unassigned' below.
    expect(isPhoneAssigned(phone({ assignmentstatus: '' }), true)).toBe(true);
    expect(isPhoneAssigned(phone({ assignmentstatus: null, assigneduser: { id: 'u1' } }))).toBe(
      true
    );
  });

  it('falls back to the lookup for a blank status', () => {
    expect(isPhoneAssigned(phone({ assignmentstatus: '' }))).toBe(false);
    expect(isPhoneAssigned(phone({ assignmentstatus: '', assigneduser: { id: 'u1' } }))).toBe(true);
  });

  it('accepts caller-supplied evidence when the lookup was never selected', () => {
    // The bulk inventory query omits the lookup, so the grid passes its audit
    // evidence instead of relying on `assigneduser`.
    expect(isPhoneAssigned(phone({ assignmentstatus: '' }), true)).toBe(true);
  });

  it('never lets evidence override an explicit unassigned status', () => {
    expect(isPhoneAssigned(phone({ assignmentstatus: 'Unassigned' }), true)).toBe(false);
  });
});

describe('linkExtensions', () => {
  it('puts each extension under its base number, with the base number\'s location', () => {
    const base = phone({ id: 'b', telephonenumber: '+912012345678', isocountrycode: 'IN', locationname: 'Noida', numberrangetag: '#5678 - #5678' });
    const ext = phone({ id: 'e', telephonenumber: '+912012345678;ext=2001', isocountrycode: 'GB', locationname: 'Elsewhere', numberrangetag: null });
    const plain = phone({ id: 'p', telephonenumber: '+441512247300' });
    linkExtensions([base, ext, plain]);
    expect(base.hasExtensions).toBe(true);
    expect(plain.hasExtensions).toBeUndefined();
    expect(ext).toMatchObject({ baseNumber: '+912012345678', isocountrycode: 'IN', locationname: 'Noida', numberrangetag: '#5678 - #5678' });
  });

  it('keeps an extension\'s own values when its base number is not in the inventory', () => {
    const ext = phone({ id: 'e', telephonenumber: '+912012345678;ext=2001', isocountrycode: 'IN', locationname: 'Noida' });
    linkExtensions([ext]);
    expect(ext.baseNumber).toBe('+912012345678');
    expect(ext.locationname).toBe('Noida');
  });
});