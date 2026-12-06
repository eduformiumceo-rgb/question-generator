import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // PDF/DOCX parsing tests are slow when the whole suite runs in parallel; the default 5 s limit made one of them flaky.
  test: { testTimeout: 20000, hookTimeout: 20000 },
  build: {
    outDir: "dist",
    // The curriculum data (src/shs, src/jhs, src/primary, src/kg, ~14 MB over 77 subjects) is LAZY-LOADED one subject at
    // a time (see src/curriculumLoaders.js), so the entry file stays small: about 870 KB (280 KB gzipped) as of this writing.
    // The limit sits just above that on purpose: if the build warns, something has started importing curriculum data eagerly
    // again, or a new dependency is very large. Raise it only after checking which of those it is.
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // The diagram engine (exact templates, registry, SVG safety and the figure contract) is ~45 kB and changes far less often
        // than the app itself, so it ships as its own cached file instead of inflating the entry bundle past the limit above.
        manualChunks(id) {
          if (/[\\/]src[\\/](diagramTemplates\w*|diagramRegistry|svgSafety|figureContract)\.js$/.test(id)) return "diagrams";
        },
      },
    },
  },
});
