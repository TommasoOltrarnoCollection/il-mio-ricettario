import { describe, expect, it } from 'vitest';
import { parseRoute } from './router';
describe('hash routes on static hosting', () => {
  it('opens home or decodes a bilingual search without interpreting it as a path', () => {
    expect(parseRoute('')).toEqual({ page: 'home', key: '', step: '' });
    expect(parseRoute('#search/caff%C3%A8%2Fcoffee').key).toBe('caffè/coffee');
  });
  it('supports kitchen deep links and malformed URL input', () => {
    expect(parseRoute('#kitchen/pasta/2')).toEqual({ page:'kitchen', key:'pasta', step:'2' });
    expect(parseRoute('#search/%').key).toBe('');
  });
});
