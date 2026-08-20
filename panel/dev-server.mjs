// panel/dev-server.mjs
// Servidor estatico minimo para QA visual del panel sin depender de `vercel dev`
// (que exige variables de entorno y red).
//
// SOLO PARA DESARROLLO LOCAL: el login acepta cualquier contraseña a proposito. Este archivo
// nunca se despliega -- Vercel sirve panel/ como estatico y las funciones reales viven en
// panel/api/*.py, que si validan PANEL_PASSWORD.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { extname, join, normalize, resolve, sep } from "node:path";

const RAIZ = resolve(fileURLToPath(new URL(".", import.meta.url)));
const PUERTO = 4321;
const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PUERTO}`);

  if (url.pathname === "/api/login" && req.method === "POST") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === "/api/snapshot") {
    try {
      const cuerpo = await readFile(join(RAIZ, "fixtures", "snapshot-demo.json"));
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(cuerpo);
    } catch {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: "Falta fixtures/snapshot-demo.json: corré `npm run fixture`" }));
    }
  }

  // Archivos estaticos, bloqueando cualquier salida de panel/ via path traversal.
  const relativo = normalize(url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).slice(1));
  const destino = resolve(RAIZ, relativo);
  if (!destino.startsWith(RAIZ + sep)) {
    res.writeHead(403);
    return res.end("Prohibido");
  }
  try {
    const cuerpo = await readFile(destino);
    res.writeHead(200, {
      "Content-Type": TIPOS[extname(destino)] ?? "application/octet-stream",
      "Cache-Control": "no-store", // sin esto el navegador sirve el JS viejo tras cada edicion
    });
    res.end(cuerpo);
  } catch {
    res.writeHead(404);
    res.end("No encontrado");
  }
});

servidor.listen(PUERTO, () => console.log(`Panel de QA en http://localhost:${PUERTO}`));
