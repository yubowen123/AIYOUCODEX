
import { readFileSync } from 'node:fs';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const DRACO_DIR = new URL('./node_modules/three/examples/jsm/libs/draco/gltf/', import.meta.url);
const DRACO_FILES = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'];

/** The GLB reader decodes Draco-compressed meshes with three's own decoder, which it asks for under /draco/. */
function dracoDecoder(): Plugin {
  const bytes = (name: string) => readFileSync(new URL(name, DRACO_DIR));
  return {
    name: 'stage-draco-decoder',
    configureServer(server) {
      server.middlewares.use('/draco/', (request, response, next) => {
        const name = (request.url ?? '').replace(/^\//, '').split('?')[0];
        if (!DRACO_FILES.includes(name)) return next();
        response.setHeader('Content-Type', name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        response.end(bytes(name));
      });
    },
    generateBundle() {
      for (const name of DRACO_FILES) this.emitFile({ type: 'asset', fileName: `draco/${name}`, source: bytes(name) });
    },
  };
}

export default defineConfig({base:'./',plugins:[react(),tailwindcss(),dracoDecoder()]});
