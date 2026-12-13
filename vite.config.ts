/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

const host = process.env.TAURI_DEV_HOST;

/**
 * Every iconsax-react icon ships six drawing styles. The app only uses Linear, Bold and
 * Bulk, so the other three (Broken, Outline, TwoTone) are swapped for Linear and the
 * runtime propTypes are dropped. This roughly halves the icon code in the bundle.
 */
function trimIconsax(): Plugin {
  const unused = /var (Broken|Outline|TwoTone) = function \1\((_ref\d*)\) \{[\s\S]*?\n\};\n/g;
  return {
    name: "trim-iconsax",
    enforce: "pre",
    transform(code, id) {
      if (!/iconsax-react[\\/]dist[\\/]esm[\\/]/.test(id)) return null;
      const out = code
        .replace(unused, (_m, name: string, arg: string) => `var ${name} = function ${name}(${arg}) {\n  return Linear(${arg});\n};\n`)
        .replace(/\n\w+\.propTypes = \{[\s\S]*?\n\};/, "");
      return out === code ? null : { code: out, map: null };
    },
  };
}

/**
 * Tauri freezes Object.prototype (freezePrototype in tauri.conf.json). xterm.js then fails
 * to load, because it sets `toString` on a plain object with `=`, and assigning over a
 * frozen inherited property throws. Defining it with Object.defineProperty works the same
 * and is allowed.
 */
function xtermFrozenPrototype(): Plugin {
  return {
    name: "xterm-frozen-prototype",
    enforce: "pre",
    transform(code, id) {
      if (!/@xterm[\\/]xterm[\\/]lib[\\/]/.test(id)) return null;
      const out = code.replace(
        /([\w$]+)\.toString=([\w$]+);/g,
        'Object.defineProperty($1,"toString",{value:$2,writable:!0,configurable:!0,enumerable:!0});',
      );
      return out === code ? null : { code: out, map: null };
    },
  };
}

/** Vendor code in its own chunks, so no single file is huge and app changes keep vendor files untouched. */
const VENDOR_CHUNKS = [
  { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
  { name: "icons", test: /node_modules[\\/](iconsax-react|react-icons)[\\/]/ },
  { name: "markdown", test: /node_modules[\\/](marked|dompurify|highlight\.js)[\\/]/ },
];

export default defineConfig({
  plugins: [trimIconsax(), xtermFrozenPrototype(), react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rolldownOptions: {
      output: { codeSplitting: { groups: VENDOR_CHUNKS } },
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});
