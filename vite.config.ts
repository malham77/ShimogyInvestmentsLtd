import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'prepare-universal-static-dist',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const htmlPages = [
            'index.html',
            'investments.html',
            'cycles.html',
            'savings.html',
            'loans.html',
            'consultation.html',
            'partnership.html',
            'updates.html',
            'about.html',
            'dashboard.html',
            'admin.html',
            'privacy.html',
            'terms.html',
            'refund.html',
            'cookies.html',
          ];
          for (const page of htmlPages) {
            const srcFile = path.resolve(__dirname, page);
            if (fs.existsSync(srcFile)) {
              fs.copyFileSync(srcFile, path.resolve(distDir, page));
            }
          }
          const cnameSrc = path.resolve(__dirname, 'CNAME');
          if (fs.existsSync(cnameSrc)) {
            fs.copyFileSync(cnameSrc, path.resolve(distDir, 'CNAME'));
          }
          const distAssetsRoot = path.resolve(distDir, 'assets');
          if (fs.existsSync(distAssetsRoot)) {
            for (const entry of fs.readdirSync(distAssetsRoot)) {
              if (/-[A-Za-z0-9_-]{6,}\.(html|css|jpg|jpeg|png|webmanifest)$/i.test(entry)) {
                fs.rmSync(path.resolve(distAssetsRoot, entry), {force: true});
              }
            }
          }
          const distUploads = path.resolve(distDir, 'uploads');
          if (fs.existsSync(distUploads) && fs.readdirSync(distUploads).length === 0) {
            fs.rmSync(distUploads, {recursive: true, force: true});
          }
          const pubUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
          const pubAnon = String(process.env.SUPABASE_ANON_KEY || '').trim();
          if (pubUrl && pubAnon && fs.existsSync(distDir)) {
            const jsOutDir = path.resolve(distDir, 'js');
            fs.mkdirSync(jsOutDir, {recursive: true});
            fs.writeFileSync(
              path.resolve(jsOutDir, 'runtime-config.js'),
              `window.__SHIMOGY_PUBLIC_CONFIG__ = ${JSON.stringify({
                supabaseUrl: pubUrl,
                supabaseAnonKey: pubAnon,
                supabaseConfigured: true
              })};\n`,
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          investments: path.resolve(__dirname, 'investments.html'),
          cycles: path.resolve(__dirname, 'cycles.html'),
          savings: path.resolve(__dirname, 'savings.html'),
          loans: path.resolve(__dirname, 'loans.html'),
          consultation: path.resolve(__dirname, 'consultation.html'),
          partnership: path.resolve(__dirname, 'partnership.html'),
          updates: path.resolve(__dirname, 'updates.html'),
          about: path.resolve(__dirname, 'about.html'),
          dashboard: path.resolve(__dirname, 'dashboard.html'),
          admin: path.resolve(__dirname, 'admin.html'),
          privacy: path.resolve(__dirname, 'privacy.html'),
          terms: path.resolve(__dirname, 'terms.html'),
          refund: path.resolve(__dirname, 'refund.html'),
          cookies: path.resolve(__dirname, 'cookies.html'),
        },
      },
    },
    server: {
      // HMR is controlled via DISABLE_HMR env var for SHIMOGY local stability.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
