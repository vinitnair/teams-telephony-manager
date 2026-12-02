import { describe, expect, it } from 'vitest';
import { buildOffboardingSpec, describeRange, parseOffboardingInput, textForTarget } from './offboarding';

describe('textForTarget', () => {
  const range = { kind: 'subset' as const, start: '+61272270600', end: '+61272270821' };

  it('removes one number or a whole range as given', () => {
    expect(textForTarget({ kind: 'number', start: '+61272270700', end: '+61272270700' }, '', '')).toEqual({
      text: '+61272270700',
      error: null,
    });
    expect(textForTarget({ ...range, kind: 'range' }, '', '')).toEqual({
      text: '+61272270600 - +61272270821',
      error: null,
    });
  });

  it('waits for a first number before asking for a subset', () => {
    expect(textForTarget(range, '', '')).toEqual({ text: '', error: null });
  });

  it('accepts a part of the range, or one number when the last is blank', () => {
    expect(textForTarget(range, '+61272270650', '+61272270699').text).toBe('+61272270650 - +61272270699');
    expect(textForTarget(range, ' +61272270650 ', '').text).toBe('+61272270650');
  });

  it('refuses numbers outside the range, backwards ranges and wrong lengths', () => {
    expect(textForTarget(range, '+61272270599', '+61272270650').error).toMatch(/inside/);
    expect(textForTarget(range, '+61272270700', '+61272270822').error).toMatch(/inside/);
    expect(textForTarget(range, '+61272270700', '+61272270650').error).toMatch(/after/);
    expect(textForTarget(range, '+6127227070', '').error).toMatch(/same length/);
  });
});

describe('parseOffboardingInput', () => {
  it('accepts single numbers and ranges in several spellings', () => {
    const result = parseOffboardingInput('+33157990710\n+33157990720 - +33157990725\n+33157990730 to +33157990731');
    expect(result.errors).toEqual([]);
    expect(result.ranges).toEqual([
      { s: '+33157990710', e: '+33157990710' },
      { s: '+33157990720', e: '+33157990725' },
      { s: '+33157990730', e: '+33157990731' },
    ]);
    expect(result.span).toBe(1 + 6 + 2);
  });

  it('merges overlapping and touching ranges', () => {
    const result = parseOffboardingInput('+33157990710 - +33157990715, +33157990716 - +33157990720, +33157990712');
    expect(result.ranges).toEqual([{ s: '+33157990710', e: '+33157990720' }]);
  });

  it('keeps numbers of different lengths apart', () => {
    const result = parseOffboardingInput('+3315799071, +33157990710');
    expect(result.ranges).toHaveLength(2);
  });

  it('rejects anything that is not a full international number', () => {
    const result = parseOffboardingInput("0157990710\n+33157990710' or 1 eq 1\n+33abc");
    expect(result.ranges).toEqual([]);
    expect(result.errors).toHaveLength(3);
  });

  it('rejects ranges that run backwards or mix lengths', () => {
    expect(parseOffboardingInput('+33157990720 - +33157990710').errors[0]).toMatch(/starts after/);
    expect(parseOffboardingInput('+3315799072 - +33157990720').errors[0]).toMatch(/same length/);
  });

  it('caps the size of one request', () => {
    expect(parseOffboardingInput('+33157900000 - +33157999999').errors[0]).toMatch(/narrow/);
    const many = Array.from({ length: 100 }, (_, index) => `+331579${String(index * 10).padStart(5, '0')}`).join('\n');
    expect(parseOffboardingInput(many).errors.join(' ')).toMatch(/Too many ranges/);
  });
});

describe('buildOffboardingSpec', () => {
  it('produces the compact JSON the flow expects', () => {
    const spec = JSON.parse(buildOffboardingSpec([{ s: '+331', e: '+332' }], '  site closed  '));
    expect(spec).toEqual({ v: 1, ranges: [{ s: '+331', e: '+332' }], reason: 'site closed' });
  });

  it('describes single numbers and ranges for display', () => {
    expect(describeRange({ s: '+33157990710', e: '+33157990710' })).toBe('+33157990710');
    expect(describeRange({ s: '+33157990710', e: '+33157990720' })).toBe('+33157990710 to +33157990720');
  });
});

describe('extension numbers', () => {
  it('reads a single extension, a range of them and the 0001 - 0099 shorthand, keeping the width', () => {
    const r = parseOffboardingInput('+912012345678;ext=0003\n+912012345678;ext=0010 - +912012345678;ext=0012\n+912012345679;ext=1 - 5');
    expect(r.errors).toEqual([]);
    expect(r.ranges).toEqual([
      { s: '+912012345678;ext=0003', e: '+912012345678;ext=0003' },
      { s: '+912012345678;ext=0010', e: '+912012345678;ext=0012' },
      { s: '+912012345679;ext=1', e: '+912012345679;ext=5' },
    ]);
    expect(r.span).toBe(1 + 3 + 5);
  });

  it('joins touching extension ranges of one base number, but not different widths', () => {
    const r = parseOffboardingInput('+912012345678;ext=01 - 05, +912012345678;ext=06 - 09, +912012345678;ext=010 - 012');
    expect(r.ranges.map((x) => x.s + '..' + x.e)).toEqual([
      '+912012345678;ext=01..+912012345678;ext=09',
      '+912012345678;ext=010..+912012345678;ext=012',
    ]);
  });

  it('keeps a semicolon between entries working, and plain numbers unchanged', () => {
    const r = parseOffboardingInput('+33157990710; +912012345678;ext=2001; +33157990712');
    expect(r.errors).toEqual([]);
    expect(r.ranges.map((x) => x.s)).toEqual(['+33157990710', '+33157990712', '+912012345678;ext=2001']);
  });

  it('asks for a base number with all its extensions, which covers any single extension of it', () => {
    const r = parseOffboardingInput('+912012345678;ext=*\n+912012345678;ext=2001\n+912012345679;ext=7');
    expect(r.ranges).toEqual([
      { s: '+912012345679;ext=7', e: '+912012345679;ext=7' },
      { s: '+912012345678', e: '+912012345678', x: 1 },
    ]);
    expect(describeRange(r.ranges[1])).toBe('+912012345678 and all its extensions');
  });

  it('refuses extension text that is not valid', () => {
    for (const bad of ['+912012345678;ext=', '+912012345678;ext=123456789', '+912012345678;ext=12a', '+912012345678;ext=1;ext=2', '+9120;ext=1', '+912012345678;ext=5 - +912012345679;ext=9', '+912012345678;ext=05 - 3', '+912012345678;ext=9 - 2', "+912012345678;ext=1' or 1 eq 1"]) {
      expect(parseOffboardingInput(bad).errors.length, bad).toBeGreaterThan(0);
    }
  });

  it('turns an extension or a base target into request text', () => {
    expect(textForTarget({ kind: 'extension', start: '+912012345678;ext=2001', end: '+912012345678;ext=2001' }, '', '').text).toBe('+912012345678;ext=2001');
    expect(textForTarget({ kind: 'base', start: '+912012345678', end: '+912012345678' }, '', '').text).toBe('+912012345678;ext=*');
  });
});