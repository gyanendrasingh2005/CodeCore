import { serve } from "bun";
import index from "./src/index.html";

const server = serve({
  routes: {
    // Serve the SPA for every route; actual API calls go to the separate
    // backend service (see VITE-style config in src/App.tsx).
    "/*": index,
  },

  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`🚀 Frontend running at ${server.url}`);
