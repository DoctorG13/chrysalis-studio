import { createServer } from "node:http";

import {
  clearExpiredBizziBuddiAuthState,
  closeBizziBuddiAuthDatabase,
  handleBizziBuddiAuthRequest,
  startBizziBuddiBackupScheduler,
  stopBizziBuddiBackupScheduler,
} from "./bizzibuddi-auth.js";

const DEFAULT_PORT = 4185;

const server = createServer(async (request, response) => {
  const handled = await handleBizziBuddiAuthRequest(request, response);

  if (handled) return;

  response.writeHead(404, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify({ ok: false, error: "Not found." }));
});

const port = Number(
  process.env.BIZZIBUDDI_AUTH_API_PORT || DEFAULT_PORT
);

const cleanupTimer = setInterval(
  clearExpiredBizziBuddiAuthState,
  5 * 60 * 1000
);

let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  clearInterval(cleanupTimer);

  try {
    await stopBizziBuddiBackupScheduler();
  } catch (error) {
    console.error(
      "[BizziBuddi auth] Backup scheduler shutdown failed:",
      error
    );
    code = 1;
  }

  closeBizziBuddiAuthDatabase();

  server.close(() => process.exit(code));
}

server.listen(port, "127.0.0.1", () => {
  try {
    startBizziBuddiBackupScheduler();

    console.log(
      `BizziBuddi authentication API listening on http://127.0.0.1:${port}`
    );
  } catch (error) {
    console.error(
      "[BizziBuddi auth] Startup failed:",
      error
    );
    void shutdown(1);
  }
});

server.on("error", (error) => {
  console.error("[BizziBuddi auth] Server error:", error);
  void shutdown(1);
});

process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
