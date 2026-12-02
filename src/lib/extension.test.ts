import { describe, expect, it } from 'vitest';
import {
  baseNumberOf,
  baseNumbersWithExtensions,
  compareNumbersWithExtensions,
  isExtensionNumber,
  joinExtension,
  splitExtension,
} from '@/lib/extension';

describe('extension numbers', () => {
  it('splits a valid extension number and keeps leading zeros', () => {
    expect(splitExtension('+912066992000;ext=2070403')).toEqual({ base: '+912066992000', extension: '2070403' });
    expect(splitExtension('+912012345678;ext=0003')).toEqual({ base: '+912012345678', extension: '0003' });
  });

  it('does not treat other numbers as extension numbers', () => {
    expect(splitExtension('+912066992000')).toBeNull();
    expect(splitExtension('+912066992000;ext=')).toBeNull();
    expect(splitExtension('+912066992000;ext=12345678901')).toBeNull();
    expect(splitExtension('+0912066992000;ext=12')).toBeNull();
    expect(splitExtension('+9140;ext=21322')).toBeNull();
    expect(isExtensionNumber('+912066992000;ext=1')).toBe(true);
    expect(isExtensionNumber('+912066992000')).toBe(false);
  });

  it('finds the base number', () => {
    expect(baseNumberOf('+912066992000;ext=2070403')).toBe('+912066992000');
    expect(baseNumberOf('+912066992000')).toBe('+912066992000');
    expect(joinExtension('+31201234567', '0042')).toBe('+31201234567;ext=0042');
  });

  it('orders a base before its extensions, extensions by number, and bases by value', () => {
    const sorted = [
      '+912066992001',
      '+912066992000;ext=2070413',
      '+912066992000;ext=2070403',
      '+912066992000',
      '+91206699200;ext=5',
    ].sort(compareNumbersWithExtensions);
    expect(sorted).toEqual([
      '+91206699200;ext=5',
      '+912066992000',
      '+912066992000;ext=2070403',
      '+912066992000;ext=2070413',
      '+912066992001',
    ]);
  });

  it('lists every base that has extensions', () => {
    const bases = baseNumbersWithExtensions(['+31201', '+912066992000;ext=1', '+912066992000;ext=2', '+4930;ext=9']);
    expect([...bases].sort()).toEqual(['+4930', '+912066992000']);
  });
});
