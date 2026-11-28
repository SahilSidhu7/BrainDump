import { describe, expect, it } from 'vitest';
import { detectKind, kindByRule } from '../src/core/kind';

describe('auto kind', () => {
  it('reads clear wording', () => {
    expect(kindByRule('todo: renew passport')).toBe('task');
    expect(kindByRule('- [ ] call the dentist')).toBe('task');
    expect(kindByRule('Buy milk and eggs')).toBe('task');
    expect(kindByRule('What if the graph could suggest merges?')).toBe('idea');
    expect(kindByRule('An app that tracks my plants by photo')).toBe('idea');
    expect(kindByRule('Today I finished the router tests')).toBe('log');
    expect(kindByRule('Shipped v0.2 to the beta users')).toBe('log');
    expect(kindByRule('Carbonara uses guanciale, not bacon')).toBeNull();
  });

  it('falls back to meaning', async () => {
    expect(await detectKind('The capital of Australia is Canberra, not Sydney')).toBe('note');
    expect(await detectKind('Passport renewal before the Japan trip in March')).toBe('task');
    expect(await detectKind('A browser extension that summarises long GitHub issues')).toBe('idea');
  }, 120_000);
});
