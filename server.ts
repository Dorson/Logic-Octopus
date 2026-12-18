import { createServer as createHttpServer } from "node:http";
import { createServer as createViteServer } from "vite";
import { randomBytes } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  DEV_API_COOKIE,
  getServerBindHost,
  hasValidDevSession,
  isLoopbackAddress,
  isPathInsideRoot,
  isTrustedDevOrigin,
  resolveDevSourcePath,
} from "./src/security/LocalDevApiSecurity.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname);
const PORT = Number.isInteger(Number(process.env.PORT)) && Number(process.env.PORT) > 0
  ? Number(process.env.PORT)
  : 3000;
const HOST = getServerBindHost(process.env.NODE_ENV, process.env.HOST);
const configuredDevSecret = process.env.DEV_SECRET;
const DEV_SESSION_TOKEN =
  typeof configuredDevSecret === "string" && /^[A-Za-z0-9_-]{32,}$/.test(configuredDevSecret)
    ? configuredDevSecret
    : randomBytes(32).toString("hex");
const MAX_API_BODY_BYTES = 1 * 1024 * 1024;
const requestTimestamps = new Map();

function httpError(message: string, statusCode = 500) {
  const error: any = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Bound the per-client rate-limit table as well as each client's request window.
function isRateLimited(ip: string) {
  const now = Date.now();
  const windowMs = 60 * 1000;

  if (!requestTimestamps.has(ip) && requestTimestamps.size >= 128) {
    const oldestIp = requestTimestamps.keys().next().value;
    if (oldestIp) requestTimestamps.delete(oldestIp);
  }

  if (!requestTimestamps.has(ip)) requestTimestamps.set(ip, []);
  const timestamps = requestTimestamps.get(ip);
  const recent = timestamps.filter((timestamp: number) => now - timestamp < windowMs);
  recent.push(now);
  requestTimestamps.set(ip, recent);
  return recent.length > 10;
}

function requireDevAuth(req, res) {
  if (process.env.NODE_ENV === "production") {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Access denied: API disabled in production" }));
    return false;
  }

  if (!isLoopbackAddress(req.socket?.remoteAddress)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Access denied: development API accepts loopback clients only" }));
    return false;
  }

  if (!isTrustedDevOrigin(req.headers.origin, req.headers.host, PORT)) {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Access denied: development API requires a same-origin loopback request" }));
    return false;
  }

  if (!hasValidDevSession(req.headers.cookie, DEV_SESSION_TOKEN)) {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: "Unauthorized: missing or invalid development session" }));
    return false;
  }

  return true;
}

async function parseBody(req): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let tooLarge = false;

    req.setTimeout(10_000, () => reject(httpError("Request body timed out.", 408)));
    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_API_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) {
        reject(httpError("Payload Too Large (maximum 1 MB).", 413));
        return;
      }

      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(httpError("JSON request body must be an object.", 400));
          return;
        }
        resolve(parsed);
      } catch (error) {
        reject(httpError("Invalid JSON request body.", 400));
      }
    });

    req.on("error", reject);
    req.on("aborted", () => reject(httpError("Request was aborted.", 400)));
  });
}

async function resolveSafeSourceFile(filePath: string, projectRootReal: string, sourceRootReal: string) {
  const candidatePath = resolveDevSourcePath(PROJECT_ROOT, filePath);
  let realPath: string;
  try {
    const candidateStat = await fs.lstat(candidatePath);
    if (candidateStat.isSymbolicLink()) {
      throw httpError("Symbolic-link source files cannot be modified.", 403);
    }
    realPath = await fs.realpath(candidatePath);
  } catch (error: any) {
    if (error?.code === "ENOENT") throw httpError("Source file does not exist.", 404);
    throw error;
  }

  if (!isPathInsideRoot(projectRootReal, realPath) ||
      !isPathInsideRoot(sourceRootReal, realPath)) {
    throw httpError("Access denied: canonical source path escapes the allowed src/ tree.", 403);
  }
  if (![".js", ".ts"].includes(path.extname(realPath).toLowerCase())) {
    throw httpError("Canonical target must be a JavaScript or TypeScript source file.", 403);
  }

  const stat = await fs.stat(realPath);
  if (!stat.isFile() || stat.nlink > 1) {
    throw httpError("Only ordinary, non-hard-linked source files may be modified.", 403);
  }

  return { fullPath: realPath, stat };
}

async function readRegularFileNoFollow(filePath: string) {
  const noFollow = typeof fsConstants.O_NOFOLLOW === "number" ? fsConstants.O_NOFOLLOW : 0;
  const handle = await fs.open(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink > 1) {
      throw httpError("Only ordinary, non-hard-linked files may be read by the self-editing API.", 403);
    }
    return { content: await handle.readFile("utf8"), stat };
  } finally {
    await handle.close();
  }
}

async function atomicWriteFile(filePath: string, content: string, mode = 0o600) {
  const temporaryPath = `${filePath}.tmp-${randomBytes(8).toString("hex")}`;
  try {
    await fs.writeFile(temporaryPath, content, {
      encoding: "utf8",
      flag: "wx",
      mode: mode & 0o777,
    });
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    try { await fs.unlink(temporaryPath); } catch {}
    throw error;
  }
}

async function assertSourceSyntax(filePath: string, content: string) {
  if (path.extname(filePath).toLowerCase() === ".ts") {
    const tsModule = await import("typescript");
    const ts = tsModule.default || tsModule;
    const result = ts.transpileModule(content, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        skipLibCheck: true,
      },
      reportDiagnostics: true,
    });
    const errors = (result.diagnostics || []).filter(
      (diagnostic: any) => diagnostic.category === ts.DiagnosticCategory.Error
    );
    if (errors.length > 0) {
      const formatted = ts.formatDiagnosticsWithColorAndContext(errors, {
        getCurrentDirectory: () => process.cwd(),
        getCanonicalFileName: (fileName: string) => fileName,
        getNewLine: () => "\n",
      });
      throw httpError(`TypeScript syntax error in patch:\n${formatted}`, 400);
    }
    return;
  }

  const temporaryPath = `${filePath}.syntax-${randomBytes(8).toString("hex")}.js`;
  try {
    await fs.writeFile(temporaryPath, content, { encoding: "utf8", flag: "wx" });
    const result = spawnSync("node", ["--check", temporaryPath], {
      encoding: "utf8",
      timeout: 5_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    if (result.error) throw httpError(`Unable to run JavaScript syntax check: ${result.error.message}`);
    if (result.status !== 0) {
      throw httpError(`JavaScript syntax error in patch:\n${result.stderr || result.stdout || "Syntax check failed."}`, 400);
    }
  } finally {
    try { await fs.unlink(temporaryPath); } catch {}
  }
}

async function readSafeBackup(backupPath: string, projectRootReal: string) {
  let stat;
  try {
    stat = await fs.lstat(backupPath);
  } catch (error: any) {
    if (error?.code === "ENOENT") throw httpError("No rollback backup exists for this source file.", 404);
    throw error;
  }

  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1) {
    throw httpError("Rollback backup is not a trusted regular file.", 403);
  }

  const realBackupPath = await fs.realpath(backupPath);
  if (!isPathInsideRoot(projectRootReal, realBackupPath)) {
    throw httpError("Access denied: rollback backup escapes the project directory.", 403);
  }
  return (await readRegularFileNoFollow(realBackupPath)).content;
}

async function startServer() {
  const projectRootReal = await fs.realpath(PROJECT_ROOT);
  const sourceRootReal = await fs.realpath(path.join(PROJECT_ROOT, "src"));
  let vite;

  if (process.env.NODE_ENV !== "production") {
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
  }

  const server = createHttpServer(async (req, res) => {
    const ip = req.socket.remoteAddress || "unknown";

    // Local source-editing API. Production hosting never exposes these routes.
    if (req.url && req.url.startsWith("/api/")) {
      res.setHeader("Content-Type", "application/json");

      if (!requireDevAuth(req, res)) return;

      if (isRateLimited(ip)) {
        res.statusCode = 429;
        return res.end(JSON.stringify({ error: "Too many requests" }));
      }

      if (req.method !== "POST") {
        res.statusCode = 405;
        return res.end(JSON.stringify({ error: "Method not allowed" }));
      }

      if (!(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
        res.statusCode = 415;
        return res.end(JSON.stringify({ error: "Content-Type must be application/json" }));
      }

      if (req.url === "/api/patch_code") {
        try {
          const body = await parseBody(req);
          const { filePath, search, replace } = body;

          if (typeof filePath !== "string" ||
              typeof search !== "string" || !search ||
              typeof replace !== "string") {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: "Required fields: source filePath, non-empty search, and string replace" }));
          }

          const { fullPath } = await resolveSafeSourceFile(filePath, projectRootReal, sourceRootReal);
          const { content, stat } = await readRegularFileNoFollow(fullPath);
          if (!content.includes(search)) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ error: "Search text not found in source file" }));
          }

          const newContent = content.replace(search, replace);
          await assertSourceSyntax(fullPath, newContent);

          // Use atomic replacement so backup creation never follows a pre-existing
          // symlink, and the original source remains intact if validation fails.
          await atomicWriteFile(fullPath + ".bak", content, 0o600);
          await atomicWriteFile(fullPath, newContent, stat.mode);

          return res.end(JSON.stringify({
            success: true,
            message: `Successfully patched ${filePath}`,
          }));
        } catch (error: any) {
          res.statusCode = error?.statusCode || 500;
          return res.end(JSON.stringify({ error: error?.message || "Source patch failed." }));
        }
      }

      if (req.url === "/api/rollback_code") {
        try {
          const body = await parseBody(req);
          const { filePath } = body;
          if (typeof filePath !== "string") {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: "Missing source filePath" }));
          }

          const { fullPath, stat } = await resolveSafeSourceFile(filePath, projectRootReal, sourceRootReal);
          const backupPath = fullPath + ".bak";
          const backupContent = await readSafeBackup(backupPath, projectRootReal);
          await atomicWriteFile(fullPath, backupContent, stat.mode);
          await fs.unlink(backupPath);

          return res.end(JSON.stringify({
            success: true,
            message: `Successfully rolled back ${filePath}`,
          }));
        } catch (error: any) {
          res.statusCode = error?.statusCode || 500;
          return res.end(JSON.stringify({ error: error?.message || "Rollback failed." }));
        }
      }

      res.statusCode = 404;
      return res.end(JSON.stringify({ error: "Not found" }));
    }

    // Serve the development application and issue a host-only, HttpOnly
    // session cookie for same-origin local self-editing requests.
    if (process.env.NODE_ENV !== "production" && vite) {
      const url = req.url || "/";
      if (url === "/" || url.startsWith("/index.html")) {
        try {
          const template = await fs.readFile(path.join(__dirname, "index.html"), "utf8");
          const html = await vite.transformIndexHtml(url, template);
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html");
          res.setHeader("Cache-Control", "no-store");
          res.setHeader(
            "Set-Cookie",
            `${DEV_API_COOKIE}=${DEV_SESSION_TOKEN}; HttpOnly; SameSite=Strict; Path=/`
          );
          return res.end(html);
        } catch (error: any) {
          if (vite) vite.ssrFixStacktrace(error);
          console.error("Vite index transform error:", error);
        }
      }

      vite.middlewares(req, res, () => {
        res.statusCode = 404;
        res.end("Not found");
      });
      return;
    }

    // Basic static production server. The self-editing API is never available
    // in production mode, even if a request is made directly to an /api route.
    const urlPath = req.url === "/" ? "/index.html" : (req.url || "/index.html");
    const safeSuffix = path.normalize(urlPath).replace(/^(\.\.[\/\\])+/, "");
    const distPath = path.join(process.cwd(), "dist", safeSuffix);

    try {
      const stat = await fs.stat(distPath);
      if (stat.isFile()) {
        const ext = path.extname(distPath);
        const mimeTypes = {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".json": "application/json",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".ico": "image/x-icon",
          ".svg": "image/svg+xml",
        };
        res.setHeader("Content-Type", mimeTypes[ext] || "application/octet-stream");
        const content = await fs.readFile(distPath);
        return res.end(content);
      }
      throw new Error("Not a file");
    } catch {
      try {
        const indexContent = await fs.readFile(path.join(process.cwd(), "dist", "index.html"));
        res.setHeader("Content-Type", "text/html");
        return res.end(indexContent);
      } catch {
        res.statusCode = 404;
        return res.end("Not found");
      }
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;

  server.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
}

startServer();
