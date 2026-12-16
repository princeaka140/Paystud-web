import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  const mountAi = server => {
    server.middlewares.use("/api/conversations", async (req, res, next) => {
      try {
        const { handleConversations } = await import("./api/conversations.js");
        await handleConversations(req, res, env);
      } catch (error) { next(error); }
    });
    server.middlewares.use("/api/bounty-escrow", async (req, res, next) => {
      try {
        const { handleBountyEscrow } = await import("./api/bounty-escrow.js");
        await handleBountyEscrow(req, res, env);
      } catch (error) { next(error); }
    });
    server.middlewares.use("/api/academic-bounties", async (req, res, next) => {
      try {
        const { handleAcademicBounties } = await import("./api/academic-bounties.js");
        await handleAcademicBounties(req, res, env);
      } catch (error) { next(error); }
    });
    server.middlewares.use("/api/study-ai", async (req, res, next) => {
      try {
        const { handleStudyAi } = await import("./api/study-ai.js");
        await handleStudyAi(req, res, env);
      } catch (error) { next(error); }
    });
  };
  return {
    plugins: [react(), { name: "study-ai-api", configureServer: mountAi, configurePreviewServer: mountAi }],
    define: { global: "globalThis" },
    server: { strictPort: true },
  };
});
