import { createServer as createHttpServer } from "node:http";
import { createServer as createViteServer } from "vite";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const requestTimestamps = new Map();

// Very simple rate limit (10 requests per minute per IP)
function isRateLimited(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  
  if (!requestTimestamps.has(ip)) {
    requestTimestamps.set(ip, []);
  }
  
  const timestamps = requestTimestamps.get(ip);
  const recent = timestamps.filter(t => now - t < windowMs);
  recent.push(now);
  requestTimestamps.set(ip, recent);
  
  return recent.length > 10;
}

const requireDevAuth = (req, res) => {
  if (process.env.NODE_ENV === "production") {
    res.statusCode = 403;
    res.end(JSON.stringify({ error: "Access denied: API disabled in production" }));
    return false;
  }
  
  const authHeader = req.headers['x-dev-auth'];
  if (process.env.DEV_SECRET && authHeader !== process.env.DEV_SECRET) {
    res.statusCode = 401;
    res.end(JSON.stringify({ error: "Unauthorized: Invalid dev secret" }));
    return false;
  }
  
  return true;
};

async function parseBody(req): Promise<any> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk.toString();
      if (body.length > 10 * 1024 * 1024) { // 10MB limit
        reject(new Error("Payload Too Large"));
      }
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        resolve({});
      }
    });
    req.on("error", reject);
  });
}

async function startServer() {
  const PORT = 3000;
  
  let vite;
  if (process.env.NODE_ENV !== "production") {
    vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
  }

  const server = createHttpServer(async (req, res) => {
    const ip = req.socket.remoteAddress || "unknown";
    
    // API Routes
    if (req.url && req.url.startsWith("/api/")) {
      res.setHeader("Content-Type", "application/json");
      
      if (isRateLimited(ip)) {
        res.statusCode = 429;
        return res.end(JSON.stringify({ error: "Too many requests" }));
      }
      
      if (!requireDevAuth(req, res)) return;
      
      if (req.method !== "POST") {
        res.statusCode = 405;
        return res.end(JSON.stringify({ error: "Method not allowed" }));
      }

      if (req.url === "/api/patch_code") {
        try {
          const body = await parseBody(req);
          const { filePath, search, replace } = body;
          
          if (!filePath || search === undefined || replace === undefined) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: "Missing required fields: filePath, search, replace" }));
          }
          
          const fullPath = path.join(__dirname, filePath);
          const relative = path.relative(__dirname, fullPath);
          
          if (relative.startsWith("..") || path.isAbsolute(relative)) {
            res.statusCode = 403;
            return res.end(JSON.stringify({ error: "Access denied: path outside project directory" }));
          }
          
          const content = await fs.readFile(fullPath, "utf-8");
          if (!content.includes(search)) {
            res.statusCode = 404;
            return res.end(JSON.stringify({ error: "Search text not found in file" }));
          }
          
          const backupPath = fullPath + ".bak";
          await fs.writeFile(backupPath, content, "utf-8");
          const newContent = content.replace(search, replace);
          
          if (filePath.endsWith(".js") || filePath.endsWith(".ts")) {
            try {
              if (filePath.endsWith(".ts")) {
                const ts = await import("typescript");
                const result = ts.default.transpileModule(newContent, {
                  compilerOptions: { 
                     target: ts.default.ScriptTarget.ES2022, 
                     module: ts.default.ModuleKind.ESNext,
                    skipLibCheck: true
                  },
                  reportDiagnostics: true
                });
                if (result.diagnostics && result.diagnostics.length > 0) {
                  const formatted = ts.default.formatDiagnosticsWithColorAndContext(result.diagnostics, {
                    getCurrentDirectory: () => process.cwd(),
                    getCanonicalFileName: (f) => f,
                    getNewLine: () => "\n",
                  });
                  await fs.unlink(backupPath);
                  res.statusCode = 400;
                  return res.end(JSON.stringify({ error: `TypeScript Syntax error in patch:\n${formatted}` }));
                }
              } else {
                const { spawnSync } = await import("child_process");
                const tempPath = fullPath + ".tmp";
                await fs.writeFile(tempPath, newContent, "utf-8");
                const result = spawnSync("node", ["-c", tempPath], { encoding: "utf-8" });
                await fs.unlink(tempPath);
                
                if (result.status !== 0) { 
                   await fs.unlink(backupPath);
                   res.statusCode = 400;
                   return res.end(JSON.stringify({ error: `Syntax error in patch:\n${result.stderr}` }));
                }
              }
            } catch (e) {
              console.error("Syntax check failed to run:", e);
            }
          }
          
          await fs.writeFile(fullPath, newContent, "utf-8");
          return res.end(JSON.stringify({ success: true, message: `Successfully patched ${filePath}` }));
          
        } catch (error) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: error.message }));
        }
      } else if (req.url === "/api/rollback_code") {
        try {
          const body = await parseBody(req);
          const { filePath } = body;
          if (!filePath) {
            res.statusCode = 400;
            return res.end(JSON.stringify({ error: "Missing filePath" }));
          }
          
          const fullPath = path.join(__dirname, filePath);
          const relative = path.relative(__dirname, fullPath);
          if (relative.startsWith("..") || path.isAbsolute(relative)) {
            res.statusCode = 403;
            return res.end(JSON.stringify({ error: "Access denied: path outside project directory" }));
          }
          
          const backupPath = fullPath + ".bak";
          const backupContent = await fs.readFile(backupPath, "utf-8");
          await fs.writeFile(fullPath, backupContent, "utf-8");
          await fs.unlink(backupPath);
          return res.end(JSON.stringify({ success: true, message: `Successfully rolled back ${filePath}` }));
        } catch (error) {
          res.statusCode = 500;
          return res.end(JSON.stringify({ error: "No backup found or rollback failed: " + error.message }));
        }
      } else {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Not found" }));
      }
    }
    
    // Serve Static files or use Vite
    if (process.env.NODE_ENV !== "production" && vite) {
      const url = req.url || "/";
      if (url === "/" || url.startsWith("/index.html")) {
        try {
          const template = await fs.readFile(path.join(__dirname, "index.html"), "utf-8");
          const html = await vite.transformIndexHtml(url, template);
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html");
          return res.end(html);
        } catch (e: any) {
          if (vite) vite.ssrFixStacktrace(e);
          console.error("Vite index transform error:", e);
        }
      }
      vite.middlewares(req, res, () => {
        res.statusCode = 404;
        res.end("Not found");
      });
    } else {
      // Very basic static file server for production
      const urlPath = req.url === "/" ? "/index.html" : req.url;
      const safeSuffix = path.normalize(urlPath).replace(/^(\.\.[\/\\])+/, '');
      const distPath = path.join(process.cwd(), 'dist', safeSuffix);
      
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
            ".svg": "image/svg+xml"
          };
          res.setHeader("Content-Type", mimeTypes[ext] || "application/octet-stream");
          const content = await fs.readFile(distPath);
          res.end(content);
        } else {
          throw new Error("Not a file");
        }
      } catch (e) {
        // Fallback to index.html for SPA routing
        try {
          const indexContent = await fs.readFile(path.join(process.cwd(), 'dist', 'index.html'));
          res.setHeader("Content-Type", "text/html");
          res.end(indexContent);
        } catch (e2) {
          res.statusCode = 404;
          res.end("Not found");
        }
      }
    }
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
