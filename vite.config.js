import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Static build: relative asset paths so the site works from an S3 bucket root, a sub-folder or CloudFront.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: 'localhost', port: 5173 },
});
