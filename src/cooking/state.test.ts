import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CookbookStore, clock, ingredientKey, remaining, stepTimerId } from './state';
import { moldLabel } from './RecipeDetail';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear() { values.clear(); },
    key(i: number) { return [...values.keys()][i] ?? null; },
    getItem(key: string) { return values.get(key) ?? null; },
    setItem(key: string, value: string) { values.set(key, value); },
    removeItem(key: string) { values.delete(key); },
  };
}

describe('cookbook preferences', () => {
  it('does not present a pan-area multiplier as a serving count', () => {
    expect(moldLabel(28, null, 'it')).toBe('28 cm');
    expect(moldLabel(30, null, 'en')).toBe('30 cm');
    expect(moldLabel(28, 8, 'it')).toBe('28 cm (circa 8 persone)');
    expect(moldLabel(28, 8, 'en')).toBe('28 cm (about 8 people)');
  });
  it('keeps independent edits by two tabs and survives reopening', () => {
    const storage = memoryStorage();
    const first = new CookbookStore(storage);
    const second = new CookbookStore(storage);
    first.toggleFavorite('pane');
    second.setChecked('pane', 'g/1', true);
    second.setStep('pane', 2);
    const actual = new CookbookStore(storage).getSnapshot();
    expect(actual.favorites).toEqual(['pane']);
    expect(actual.checked.has(ingredientKey('pane', 'g/1'))).toBe(true);
    expect(actual.checked.has(ingredientKey('pane/g', '1'))).toBe(false);
    expect(actual.steps.get('pane')).toBe(2);
  });
  it('accepts larger source yields, rejects invalid targets and preserves unrelated keys', () => {
    const storage = memoryStorage();
    const store = new CookbookStore(storage);
    store.setPortions('pasta', 0);
    expect(store.getSnapshot().portions.has('pasta')).toBe(false);
    store.setPortions('pasta', 22);
    store.setPortions('pasta', Infinity);
    expect(store.getSnapshot().portions.get('pasta')).toBe(22);
    storage.setItem('ricettario.brace.v1.timer/faulty', '{');
    storage.setItem('ricettario.brace.v1.timer/not-a-timer', '{}');
    storage.setItem('other-app', 'untouched');
    const reopened = new CookbookStore(storage);
    expect(reopened.getSnapshot().timers).toHaveLength(0);
    expect(reopened.getSnapshot().portions.get('pasta')).toBe(22);
    reopened.setPortions('pasta', null);
    expect(new CookbookStore(storage).getSnapshot().portions.has('pasta')).toBe(false);
    expect(storage.getItem('other-app')).toBe('untouched');
  });
  it('stores pan diameter independently of ordinary servings and restores the original size', () => {
    const storage = memoryStorage();
    const store = new CookbookStore(storage);
    store.setMoldDiameter('cake', 24);
    store.setMoldDiameter('cake', 51);
    store.setPortions('cake', 6);
    const reopened = new CookbookStore(storage);
    expect(reopened.getSnapshot().molds.get('cake')).toBe(24);
    expect(reopened.getSnapshot().portions.get('cake')).toBe(6);
    reopened.setMoldDiameter('cake', null);
    expect(new CookbookStore(storage).getSnapshot().molds.has('cake')).toBe(false);
  });
});

describe('timers', () => {
  beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(2_000));
  afterEach(() => vi.restoreAllMocks());
  it('uses absolute deadlines through suspension and expires each timer once', () => {
    const storage = memoryStorage();
    const initial = new CookbookStore(storage);
    initial.addTimer(10, 'Forno', 1000);
    initial.addTimer(3, 'Salsa', 2000);
    const restored = new CookbookStore(storage);
    expect(restored.expire(4900)).toHaveLength(0);
    expect(restored.expire(7900).map(t => t.name)).toEqual(['Salsa']);
    expect(restored.expire(7900)).toHaveLength(0);
    const late = new CookbookStore(storage);
    expect(late.expire(1_000_000).map(t => t.name)).toEqual(['Forno']);
    expect(late.getSnapshot().timers.every(t => t.deadline === null && t.left === 0)).toBe(true);
  });
  it('supports pause, resume, reset, restart after expiration, and removal', () => {
    const store = new CookbookStore();
    const id = store.addTimer(10, 'Brodo', 1000)!;
    const timer = () => store.getSnapshot().timers[0];
    expect(remaining(timer(), 0)).toBe(10);
    expect(remaining(timer(), 2240)).toBe(9);
    store.updateTimer(id, 'toggle', 4100);
    expect(remaining(timer(), 50000)).toBe(7);
    store.updateTimer(id, 'toggle', 50000);
    expect(timer().deadline).toBe(57000);
    store.updateTimer(id, 'reset', 52000);
    expect(timer()).toMatchObject({deadline: null, left: 10});
    store.updateTimer(id, 'toggle', 60000);
    store.expire(70000);
    store.updateTimer(id, 'toggle', 80000);
    expect(timer().deadline).toBe(90000);
    store.updateTimer(id, 'delete');
    expect(store.getSnapshot().timers).toHaveLength(0);
  });
  it('honors newer pauses and deletions when a suspended tab wakes before its storage event', () => {
    const storage = memoryStorage();
    const active = new CookbookStore(storage);
    const paused = active.addTimer(10, 'Pasta', 1000)!;
    const removed = active.addTimer(10, 'Salsa', 1000)!;
    const sleeping = new CookbookStore(storage);
    active.updateTimer(paused, 'toggle', 3000);
    active.updateTimer(removed, 'delete', 3000);
    expect(sleeping.expire(12000)).toEqual([]);
    expect(sleeping.getSnapshot().timers).toHaveLength(1);
    expect(new CookbookStore(storage).getSnapshot().timers[0]).toMatchObject({id: paused, left: 8, deadline: null});
  });
  it('keeps one timer per step, independent across steps and recipes', () => {
    const store = new CookbookStore();
    expect(store.addTimer(300, '', 1000, 'pasta', 2)).toBe(stepTimerId('pasta', 2));
    store.addTimer(10, '', 2000, 'pasta', 2);
    store.addTimer(300, '', 1000, 'pasta', 1);
    store.addTimer(300, '', 1000, 'bread', 2);
    expect(store.getSnapshot().timers).toHaveLength(3);
    expect(store.getSnapshot().timers.find(t => t.id === stepTimerId('pasta', 2))?.duration).toBe(300);
  });
  it('accepts time above one hour and rejects invalid durations', () => {
    expect(clock(7205)).toBe('120:05');
    expect(clock(5)).toBe('00:05');
    expect(clock(-12)).toBe('00:00');
    const store = new CookbookStore();
    for (const invalid of [0, -1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER]) expect(store.addTimer(invalid, '')).toBeUndefined();
    expect(store.getSnapshot().timers).toEqual([]);
  });
});
