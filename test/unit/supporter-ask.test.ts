import { describe, expect, it } from 'vitest';

import { asksForPlan, PlanAsk } from '../../src/views/profile/supporter-ask';

function memory() {
  const held = new Map<string, string>();
  return {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
  };
}

describe('the address the website opens the app at', () => {
  it('asks for the plan card with ?supporter', () => {
    expect(asksForPlan('?supporter')).toBe(true);
    expect(asksForPlan('?supporter=1')).toBe(true);
  });

  it('asks for nothing without it', () => {
    expect(asksForPlan('')).toBe(false);
    expect(asksForPlan('?discogs=1')).toBe(false);
  });
});

describe('opening the plan card', () => {
  it('happens at once for a person who is signed in, and only once', () => {
    const ask = new PlanAsk('?supporter', memory());
    expect(ask.signedIn(true)).toBe(true);
    expect(ask.signedIn(true)).toBe(false);
  });

  it('waits for a person who is not signed in until they sign in', () => {
    const ask = new PlanAsk('?supporter', memory());
    expect(ask.signedIn(false)).toBe(false);
    expect(ask.signedIn(true)).toBe(true);
  });

  it('never happens when the address did not ask for it', () => {
    expect(new PlanAsk('', memory()).signedIn(true)).toBe(false);
  });

  it('happens after a sign-in that left the page and came back to the same tab', () => {
    // A social sign-in goes to the provider and loads the app again, at an address without ?supporter.
    const tab = memory();
    expect(new PlanAsk('?supporter', tab).signedIn(false)).toBe(false);
    const back = new PlanAsk('', tab);
    expect(back.signedIn(true)).toBe(true);
    expect(new PlanAsk('', tab).signedIn(true)).toBe(false);
  });

  it('still happens once in this page where the browser keeps no site data', () => {
    const ask = new PlanAsk('?supporter', null);
    expect(ask.signedIn(true)).toBe(true);
    expect(ask.signedIn(true)).toBe(false);
  });
});
