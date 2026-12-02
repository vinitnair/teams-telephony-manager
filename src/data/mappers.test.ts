import { describe, expect, it } from 'vitest';
import { mapAssignment } from '@/data/mappers';
import type { Vn_telephonyauditassignmentses } from '@/generated/models/Vn_telephonyauditassignmentsesModel';

function audit(extra: Record<string, unknown> = {}): Vn_telephonyauditassignmentses {
  return {
    vn_telephonyauditassignmentsid: 'audit-1',
    vn_telephonenumber: '+35220416000',
    vn_assignmentstatus: 'Processing',
    vn_assignmenttype: 'Assigned',
    _vn_assignedto_value: 'user-1',
    createdon: '2026-10-21T08:00:00Z',
    ...extra,
  } as unknown as Vn_telephonyauditassignmentses;
}

describe('mapAssignment', () => {
  it('shows the assignee name straight away from the lookup annotation', () => {
    const mapped = mapAssignment(
      audit({ '_vn_assignedto_value@OData.Community.Display.V1.FormattedValue': 'Deep Test' })
    );
    expect(mapped.entraiduser).toEqual({ id: 'user-1', displayname: 'Deep Test' });
  });

  it('keeps the id when no name is available yet', () => {
    expect(mapAssignment(audit()).entraiduser).toEqual({ id: 'user-1', displayname: undefined });
  });

  it('has no assignee for a row without one', () => {
    expect(mapAssignment(audit({ _vn_assignedto_value: undefined })).entraiduser).toBeUndefined();
  });
});
