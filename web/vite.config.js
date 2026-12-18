import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  // Giao diện kho dùng chung phần đọc định dạng ở ../server/unitline.js
  server: { fs: { allow: ['..'] }, host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:3000' } },
});
