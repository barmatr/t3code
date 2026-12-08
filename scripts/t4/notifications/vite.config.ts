import { defineConfig } from "vite-plus";

export default defineConfig({
  build: {
    ssr: `${import.meta.dirname}/service.mjs`,
    outDir: "build/t4-push",
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: "service.mjs" } },
  },
  ssr: { noExternal: true },
});
