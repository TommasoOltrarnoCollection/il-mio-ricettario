import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { parsePublicConfig } from './src/data/config.ts';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_');
  // Refuse privileged credentials before they can enter a browser bundle.
  const config = parsePublicConfig(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
  if (mode === 'pages' && config?.url !== 'https://cmcsbartuhsbruzqccfx.supabase.co') {
    throw new Error('The Pages build requires the dedicated recipe project and its public key');
  }
  return {
    base: './',
    plugins: [react()],
    build: { rollupOptions: { input: {
      app: 'index.html', consent: 'mcp-consent.html', photoUpload: 'mcp-photo-upload.html',
    } } },
  };
});
