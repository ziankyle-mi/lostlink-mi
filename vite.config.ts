import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(rawId) {
          const id = rawId.replace(/\\/g, '/');
          if (id.includes('/node_modules/@tensorflow/tfjs-backend-cpu/')) return 'tfjs-cpu';
          if (id.includes('/node_modules/@tensorflow/tfjs-backend-webgl/')) return 'tfjs-webgl';
          if (id.includes('/node_modules/@tensorflow/')) return 'tfjs-core';
          if (id.includes('/node_modules/@supabase/')) return 'supabase';
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/react-router') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor';
          }
        },
      },
    },
  },
});
