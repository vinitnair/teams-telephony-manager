/** @vitest-environment jsdom */
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readWorkbookRows, rowsToCsv } from '@/lib/xlsx-reader';

const TEMPLATE = path.resolve(process.cwd(), 'src/assets/Teams Number Assignment.xlsx');

function templateBytes(): ArrayBuffer {
  const buffer = readFileSync(TEMPLATE);
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

describe('readWorkbookRows', () => {
  it('reads the Numbers sheet and skips Instructions', async () => {
    const rows = await readWorkbookRows(templateBytes());
    expect(rows[0]).toEqual([
      'PhoneNumber',
      'Assignee',
      'AssignmentType',
      'VoiceRoutingPolicy',
      'DialPlan',
      'CallingPolicy',
    ]);
  });

  it('returns the example rows with blanks preserved in place', async () => {
    const rows = await readWorkbookRows(templateBytes());
    expect(rows[1]).toEqual([
      '+442079460000',
      'jane.doe@contoso.com',
      'Assigned',
      'UK-VRP-Standard',
      'UK-National',
      'BusinessVoice',
    ]);
    // Trailing blanks must not shift AssignmentType out of column 3.
    expect(rows[2][0]).toBe('+442079460001');
    expect(rows[2][2]).toBe('Assigned');
    expect(rows[3][2]).toBe('Unassigned');
    expect(rows[3][1] ?? '').toBe('');
  });

  it('throws when no sheet has the required header', async () => {
    await expect(readWorkbookRows(templateBytes(), 'nosuchcolumn')).rejects.toThrow(
      /no sheet in that workbook/i
    );
  });

  it('throws on something that is not a workbook', async () => {
    const notAZip = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
    await expect(readWorkbookRows(notAZip)).rejects.toThrow(/could not be read/i);
  });
});

describe('rowsToCsv', () => {
  it('joins plain cells', () => {
    expect(rowsToCsv([['a', 'b'], ['c', 'd']])).toBe('a,b\nc,d');
  });

  it('quotes cells containing a comma, quote or newline', () => {
    expect(rowsToCsv([['x,y']])).toBe('"x,y"');
    expect(rowsToCsv([['say "hi"']])).toBe('"say ""hi"""');
    expect(rowsToCsv([['line1\nline2']])).toBe('"line1\nline2"');
  });

  it('keeps empty cells as empty fields', () => {
    expect(rowsToCsv([['a', '', 'c']])).toBe('a,,c');
  });
});
