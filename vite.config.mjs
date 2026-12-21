import {defineConfig} from 'vite';
import {cpSync} from 'node:fs';

const outDir = 'frontend/static/build';
export default defineConfig({
    base: '/static/build/',
    build: {
        target: 'es2022',
        outDir,
        rollupOptions: {
            input: {workspace:'frontend/src/workspace.tsx', compare:'frontend/src/compare.tsx'},
            preserveEntrySignatures: 'strict',
            output: {
                entryFileNames: '[name].js',
                manualChunks(id) {
                    if (id.includes('node_modules/pdfjs-dist/')) return 'pdf';
                    if (id.includes('node_modules/')) return 'vendor';
                }
            }
        }
    },
    plugins: [{
        name: 'local-pdf-resources',
        writeBundle() {
            for (const name of ['cmaps', 'standard_fonts', 'wasm', 'LICENSE']) {
                cpSync('node_modules/pdfjs-dist/'+name, outDir+'/'+name, {recursive:true});
            }
        }
    }]
});
