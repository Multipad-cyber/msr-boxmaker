import { readFileSync } from "node:fs";
import { type Plugin, defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * The guide for AI assistants (src/llms.md): in the page itself, for one that
 * is given only the page's HTML, and beside it as llms.txt. People never see
 * it in the page: index.html hides it wherever scripts run.
 */
function assistantGuide(): Plugin {
  const text = () => readFileSync(new URL("./src/llms.md", import.meta.url), "utf8");
  const escaped = () => text().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return {
    name: "assistant-guide",
    // A function as the replacement: the text has "$" and the like of its own.
    transformIndexHtml: { order: "post", handler: (html) => html.replace("<!-- guide -->", () => escaped()) },
    configureServer(server) {
      server.middlewares.use("/llms.txt", (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(text());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "llms.txt", source: text() });
    },
  };
}

// base: "./" keeps the build relocatable, so dist/ can be served from any path.
export default defineConfig({
  base: "./",
  plugins: [react(), assistantGuide()],
  define: { __BUILD_DATE__: JSON.stringify(new Date().toLocaleDateString("sv-SE")) },
});
