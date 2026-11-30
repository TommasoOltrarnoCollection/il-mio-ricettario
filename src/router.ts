export function parseRoute(hash: string) {
  const [name, ...parts] = hash.replace(/^#/, '').split('/');
  const decode = (value?: string) => {
    try { return decodeURIComponent(value || ''); } catch { return ''; }
  };
  return {page: name || 'home', key: decode(parts[0]), step: decode(parts[1])};
}
