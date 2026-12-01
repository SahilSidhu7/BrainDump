import { describe, expect, it } from 'vitest';
import { guessBranchName } from '../src/renderer/src/branchName';

describe('guessBranchName', () => {
  it('uses a topic prefix before a colon', () => {
    expect(guessBranchName('Sourdough: feed the starter twice a day')).toBe('Sourdough');
    expect(guessBranchName('Guitar practice: learn the Wonderwall riff')).toBe('Guitar practice');
  });
  it('skips generic prefixes and leading verbs', () => {
    expect(guessBranchName('Idea: ping the server 30 minutes before rain')).toBe('Ping');
    expect(guessBranchName('Learn to juggle three balls for 10 minutes a day')).toBe('Juggle');
    expect(guessBranchName('Buy new guitar strings')).toBe('Guitar');
    expect(guessBranchName('Remember to renew my passport before the trip')).toBe('Passport');
  });
  it('falls back to a placeholder', () => {
    expect(guessBranchName('   ')).toBe('New branch');
    expect(guessBranchName('42')).toBe('New branch');
  });
});
