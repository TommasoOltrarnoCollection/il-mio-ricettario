import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { parsePublicConfig } from './src/data/config.ts';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_SUPABASE_');
  // Refuse privileged credentials before they can enter a browser bundle.
  parsePublicConfig(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY);
  return {base: './', plugins: [react()]};
});
