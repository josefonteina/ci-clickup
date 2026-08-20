# Panel de Control: rediseño, funcionalidades e interactividad — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rediseñar el Panel de Control y sumarle ventanas de tiempo reales, deltas contra el período anterior, una pestaña Ejecutiva, estado compartible por URL, auto-refresh en el navegador y atajos de teclado — sin tocar ClickUp ni el cron.

**Architecture:** Evolución de la arquitectura existente, no reescritura. Se agregan cuatro módulos nuevos (`state.js`, `ejecutivo.js`, `tema.js`, `atajos.js`) manteniendo la separación que ya existe: lógica pura y testeable en `metrics.js`/`charts.js`/`state.js`, presentación que solo escribe `innerHTML` en `render.js`/`ejecutivo.js`, y eventos/estado en `app.js`. Las dos debilidades estructurales actuales se arreglan primero (render de las cinco pestañas existentes en cada tecla — seis una vez agregada la Ejecutiva — y estado no serializable) porque todo lo demás se apoya en eso.

**Tech Stack:** JavaScript vanilla (ES modules, sin build step), SVG escrito a mano, CSS con custom properties, `node --test` como runner. Backend Python en Vercel (sin cambios). Sin dependencias npm nuevas.

**Spec:** `docs/superpowers/specs/2026-08-20-panel-rediseno-interactivo-design.md`

## Estado de ejecución

**Ejecutado el 2026-08-20 sobre `master`** (a pedido explícito del usuario, tras plantearle la
alternativa de rama o worktree). Las 23 tasks quedaron implementadas en 23 commits, de
`69a2121` a la documentación final. Los tests pasaron de 238 a 360, sin fallas.

Desvíos respecto de lo planeado, todos deliberados:

1. **El HTML de la pestaña Ejecutivo y un stub de su módulo se adelantaron a la Task 4** (el plan
   los ponía en la 14). El default de `state.tab` es `"ejecutivo"`, así que tal como estaba
   escrito el panel habría quedado en blanco durante diez commits.
2. **Se agregó `validarContraSnapshot()`**, que no estaba en el plan: una URL con una empresa o
   sucursal inexistente en el snapshot dejaba el `<select>` en valor vacío y el panel mostrando
   cero filas sin explicar por qué.
3. **Se eliminó un doble render** que el plan introducía sin querer al combinar `activarTab` con
   `rerender()`. Los handlers que cambian estado y saltan de pestaña llaman `marcarTodoSucio()`
   antes de `activarTab`.
4. **El paso del donut sin leer el DOM (Task 6 del plan) se hizo dentro de la Task 5**, porque la
   lógica vivía en el `rerender()` que esa task reescribía por completo.
5. **No se reescribió en masa el espaciado a tokens `--sp-*` (Task 15).** 500 líneas de CSS que
   funciona, con riesgo de regresiones de layout no verificables sin navegador y sin ganancia
   real. La escala tipográfica sí se aplicó (31 declaraciones).
6. **El fixture quedó en ~1670 instancias en vez de las ~2000 estimadas**, porque la asignación
   de frecuencias pasó a indexarse por tarea y no por un contador global: con la fórmula del
   plan solo aparecían 6 de las 9 frecuencias. Se priorizó cobertura completa sobre volumen.
7. **La regex de `normalizar` (Task 20) usa `\p{M}` en vez de un rango de caracteres
   literales**, que era invisible en el editor y frágil a cualquier re-encodeo del archivo.

Bug real encontrado durante la ejecución, no previsto por el plan: la char class de
`normalizarParaNombre` (Task 22) era `[\/...]` — una barra escapada — en vez de `[\/...]`, así
que una barra invertida sobrevivía al nombre del archivo. **El test que debía detectarlo era
vacuo**: el literal `'\c'` de su string de prueba se colapsa a `'c'` en JS, así que la entrada
nunca contenía la barra. Corregido y verificado en runtime, con el test reescrito usando
`String.fromCharCode(92)`.

Verificación: los checkpoints visuales de las fases 1, 2-4 y 5 los confirmó el usuario en el
navegador. Todo lo demás se verificó con la suite de tests y con comprobaciones headless contra
el fixture (renders sin `NaN`/`undefined`, escapado de HTML, paridad de `mes`/`anio` contra el
filtro anterior en los 12 meses, y alcance real del CSV).

---

## Global Constraints

- **Cero dependencias nuevas.** Ni npm, ni CDN, ni `<script src>` externo. Los gráficos nuevos se escriben como SVG a mano igual que `donutSVG`/`barraHorizontalHTML` en `charts.js`.
- **Cero build step.** El deploy de Vercel sirve `panel/` estático tal cual. No se agrega bundler, transpilador ni paso de compilación.
- **No se toca el backend ni el snapshot.** Nada de cambios en `generar_snapshot_panel.py`, `instance_to_dict`, `CACHE_SCHEMA`, `panel/api/*.py`, ni en ningún workflow de `.github/workflows/`. **El cron `panel_snapshot.yml` sigue corriendo cada 3 horas exactamente como está.**
- **No se toca el chat de IA** (`panel/js/chat.js`, `panel/api/chat.py`). Fuera de alcance por decisión del spec.
- **Los 238 tests actuales deben seguir pasando** después de cada task. Comando: `cd panel && node --test js/*.test.js`.
- **Las funciones `render*` solo escriben en `container.innerHTML`.** Nunca tocan `document` ni el DOM real — así los tests las prueban con `const container = {}` sin jsdom. Cualquier render nuevo respeta esta regla.
- **Texto de interfaz en español**, con la terminología ya usada en el panel: "instancias", "período", "cumplimiento", "sucursal", "Sin datos aún".
- **Todo texto libre del Excel (nombre de tarea, área, criterio, comentario, sucursal) que se interpole en HTML pasa por `escapeHtml`** (exportada de `charts.js`). Es un requisito de correctness, no solo de seguridad: un criterio con `<` rompe el render.
- **Accesibilidad:** el color nunca es el único canal de información (el panel se imprime en blanco y negro); todo elemento clickeable que no sea `<button>` lleva `role="button"` + `tabindex="0"`; se respeta `prefers-reduced-motion` (ya hay un bloque global en `styles.css`).
- **Zona horaria:** Paraguay es UTC-3 fijo. Las fechas del snapshot son ISO en UTC y todo el cálculo de períodos usa métodos `getUTC*`, igual que `metrics.js` hoy. No introducir `getMonth()`/`getDate()` locales en lógica de períodos.
- **Sin emojis en el código ni en la interfaz.**

---

## Estructura de archivos

| Archivo | Responsabilidad | Estado |
|---|---|---|
| `panel/js/state.js` | Estado de vista + serializar/deserializar a hash de URL. Funciones puras. | **Nuevo** |
| `panel/js/metrics.js` | Cálculo puro. Se le suman ventanas de tiempo, navegación de ancla, deltas, series y agregados de la vista Ejecutiva. | Extendido |
| `panel/js/charts.js` | Primitivas visuales SVG/HTML. Se le suman sparkline, indicador de delta y barra apilada. | Extendido |
| `panel/js/ejecutivo.js` | `renderEjecutivo`. Aparte de `render.js`, que ya tiene 498 líneas y cinco renders. | **Nuevo** |
| `panel/js/render.js` | Los cinco renders existentes. Solo cambia el filtro de ventana que consumen. | Extendido |
| `panel/js/tema.js` | Resolución y persistencia del tema claro/oscuro/sistema. Función pura + wiring mínimo. | **Nuevo** |
| `panel/js/atajos.js` | Índice y matching de la paleta de comandos (puro) + atajos de teclado. | **Nuevo** |
| `panel/js/app.js` | Estado en vivo, eventos, render lazy, auto-refresh. | Refactor |
| `panel/js/export.js` | CSV. Se le suma el alcance filtrado. | Extendido |
| `panel/styles.css` | Tokens, layout, tema manual, print. | Extendido |
| `panel/index.html` | Estructura: pestaña Ejecutivo, barra de filtros nueva, overlays. | Extendido |
| `panel/dev-server.mjs` | Servidor local para QA visual con snapshot de prueba. | **Nuevo** |
| `panel/fixtures/snapshot-demo.json` | Snapshot sintético para QA local. | **Nuevo** |

---

## Fase 0 — Herramienta de QA visual

### Task 1: Servidor local de desarrollo con snapshot de prueba

Sin esto, cada task siguiente se verifica solo con tests unitarios. El bug del skeleton documentado en `CLAUDE.md` (`.skeleton { display: flex }` ganándole al `hidden` del user-agent) pasó la revisión estática y solo apareció en un navegador real: la verificación visual no es opcional, y `vercel dev` exige variables de entorno y red. Este servidor da un panel navegable con un comando.

**Files:**
- Create: `panel/dev-server.mjs`
- Create: `panel/fixtures/snapshot-demo.json`
- Modify: `panel/package.json`
- Modify: `panel/.gitignore` (verificar que no excluya `fixtures/`)

**Interfaces:**
- Consumes: nada.
- Produces: `node dev-server.mjs` sirve `panel/` en `http://localhost:4321`, con `POST /api/login` que siempre acepta y `GET /api/snapshot` que devuelve `fixtures/snapshot-demo.json`. Usado por la verificación manual de todas las tasks siguientes.

- [ ] **Step 1: Escribir el generador de fixture y el fixture**

El fixture necesita volumen y variedad realistas: varias empresas, sucursales que colisionan de nombre entre empresas (`MATRIZ` la comparten 14 empresas reales), las ocho frecuencias más `S/necesidad`, instancias cerradas a tiempo / cerradas tarde / vencidas abiertas / en plazo / `NO EJECUTADO`, criterios con y sin anomalía, y texto con caracteres que rompen HTML.

Crear `panel/fixtures/generar-demo.mjs`:

```js
// panel/fixtures/generar-demo.mjs
// Genera fixtures/snapshot-demo.json -- datos sinteticos para QA visual local.
// Determinista a proposito (sin Math.random) para que dos corridas den el mismo archivo
// y un cambio visual en el panel no se confunda con un cambio de datos.
import { writeFileSync } from "node:fs";

const EMPRESAS = ["NEOMARKET SA", "APOLO IMPORT SA", "DUCHEFF SA", "TRENTINO SA"];
const SUCURSALES = {
  "NEOMARKET SA": ["BOX MATRIZ", "LJ MATRIZ", "BOX AHO AHO", "CD LUQUE"],
  "APOLO IMPORT SA": ["MATRIZ", "CDE", "VE"],
  "DUCHEFF SA": ["MATRIZ", "CDE"],
  "TRENTINO SA": ["MATRIZ"],
};
const SECTORES = ["SALA VENTA", "DEPOSITO", "CAJA"];
const AREAS = ["INVENTARIO", "TESORERIA", "COMPRAS", "RRHH"];
const FRECUENCIAS = ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Cuatrimestral", "Semestral", "Anual", "S/necesidad"];
const RESPONSABLES = ["José Fonteina", "María Acosta", "Luis Benítez", "Ana Villalba"];
// Criterio con caracteres que rompen HTML si no se escapan -- guard contra regresiones de escapeHtml
const CRITERIOS = ["Faltante de stock", "Diferencia de arqueo", 'Comprobante <sin> firma & "sello"', "Sin anomalías"];

const ANIO = 2026;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00.000Z`;
const ultimoDia = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// Periodos por frecuencia: [start, due] por cada ocurrencia del anio.
function periodosDe(frecuencia, mes) {
  const fin = ultimoDia(ANIO, mes);
  switch (frecuencia) {
    case "Diario": return [5, 12, 19, 26].map((d) => [iso(ANIO, mes, d), iso(ANIO, mes, d), `${ANIO}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`]);
    case "Semanal": return [[iso(ANIO, mes, 1), iso(ANIO, mes, 7), `Semana ${mes * 4} ${ANIO}`], [iso(ANIO, mes, 15), iso(ANIO, mes, 21), `Semana ${mes * 4 + 2} ${ANIO}`]];
    case "Quincenal": return [[iso(ANIO, mes, 1), iso(ANIO, mes, 15), `1ra Quincena mes ${mes} ${ANIO}`], [iso(ANIO, mes, 16), iso(ANIO, mes, fin), `2da Quincena mes ${mes} ${ANIO}`]];
    case "Mensual": return [[iso(ANIO, mes, 1), iso(ANIO, mes, fin), `Mes ${mes} ${ANIO}`]];
    case "Trimestral": return mes % 3 === 0 ? [[iso(ANIO, mes - 2, 1), iso(ANIO, mes, fin), `${mes / 3}er Trimestre ${ANIO}`]] : [];
    case "Cuatrimestral": return mes % 4 === 0 ? [[iso(ANIO, mes - 3, 1), iso(ANIO, mes, fin), `${mes / 4}do Cuatrimestre ${ANIO}`]] : [];
    case "Semestral": return mes % 6 === 0 ? [[iso(ANIO, mes - 5, 1), iso(ANIO, mes, fin), `H${mes / 6} ${ANIO}`]] : [];
    case "Anual": return mes === 12 ? [[iso(ANIO, 1, 1), iso(ANIO, 12, 31), `Año ${ANIO}`]] : [];
    case "S/necesidad": return mes === 8 ? [[iso(ANIO, mes, 10), null, `${ANIO}-08-10`]] : [];
    default: return [];
  }
}

const instances = [];
let n = 0;
for (const empresa of EMPRESAS) {
  for (const sucursal of SUCURSALES[empresa]) {
    for (let i = 0; i < 6; i++) {
      const cod = 50 + i * 7;
      const frecuencia = FRECUENCIAS[(n + i) % FRECUENCIAS.length];
      const area = AREAS[(n + i) % AREAS.length];
      const sector = SECTORES[i % SECTORES.length];
      const responsable = RESPONSABLES[(n + i) % RESPONSABLES.length];
      for (let mes = 1; mes <= 12; mes++) {
        for (const [start, due, periodo] of periodosDe(frecuencia, mes)) {
          n++;
          // Cuatro destinos ciclicos: cerrada a tiempo, cerrada tarde, vencida abierta, NO EJECUTADO.
          const destino = n % 7;
          const cerradaATiempo = destino < 4;
          const cerradaTarde = destino === 4;
          const noEjecutado = destino === 5;
          const conAnomalia = n % 5 === 0;
          const criterio = CRITERIOS[n % CRITERIOS.length];
          instances.push({
            empresa, sucursal, sector_lista: sector,
            cod, nombre: `Control ${area.toLowerCase()} ${cod}`,
            tipo: "PREVENTIVO", area, frecuencia, periodo,
            start_date: start, due_date: due,
            status_type: cerradaATiempo || cerradaTarde ? "closed" : noEjecutado ? "done" : "open",
            status: cerradaATiempo || cerradaTarde ? "ejecutado" : noEjecutado ? "no ejecutado" : "pendiente",
            date_closed: cerradaATiempo ? start : cerradaTarde && due ? iso(ANIO, Math.min(12, mes + 1), 3) : null,
            date_updated: start,
            resultado: conAnomalia ? "CON ANOMALÍAS" : "SIN ANOMALÍAS",
            comentario: conAnomalia ? `Se detectó una diferencia relevante en el control ${cod} y se informó al encargado del sector.` : "",
            responsable,
            criterios: [
              { criterio, evidencia: conAnomalia ? 27.52 : null, resuelto: conAnomalia },
              { criterio: "Sin anomalías", evidencia: null, resuelto: !conAnomalia },
            ],
          });
        }
      }
    }
  }
}

const historico = instances
  .filter((i) => i.status === "no ejecutado")
  .slice(0, 40)
  .map((i) => ({
    empresa: i.empresa, sucursal: i.sucursal, sector_lista: i.sector_lista,
    cod: i.cod, nombre: i.nombre, periodo: i.periodo,
    due_date: i.due_date, archivado_en: iso(ANIO, 8, 5),
  }));

const snapshot = { generated_at: new Date(Date.UTC(ANIO, 7, 20, 12, 0, 0)).toISOString(), instances, historico };
writeFileSync(new URL("./snapshot-demo.json", import.meta.url), JSON.stringify(snapshot));
console.log(`snapshot-demo.json: ${instances.length} instancias, ${historico.length} en historico`);
```

- [ ] **Step 2: Generar el fixture y verificar el volumen**

```bash
cd panel && node fixtures/generar-demo.mjs
```

Esperado: imprime al menos 2000 instancias. Si imprime menos de 500, el fixture no ejerce la performance del panel y hay que revisar los loops.

- [ ] **Step 3: Escribir el servidor**

```js
// panel/dev-server.mjs
// Servidor estatico minimo para QA visual del panel sin depender de `vercel dev`
// (que exige variables de entorno y red). Solo para desarrollo local: el login
// acepta cualquier contraseña a proposito, nunca se despliega.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const RAIZ = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const PUERTO = 4321;
const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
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
      return res.end(JSON.stringify({ error: "Falta fixtures/snapshot-demo.json: corré `node fixtures/generar-demo.mjs`" }));
    }
  }

  // Sirve archivos estaticos, bloqueando path traversal fuera de panel/
  const relativo = normalize(url.pathname === "/" ? "index.html" : url.pathname.slice(1));
  if (relativo.startsWith("..")) {
    res.writeHead(403);
    return res.end("Prohibido");
  }
  try {
    const cuerpo = await readFile(join(RAIZ, relativo));
    res.writeHead(200, { "Content-Type": TIPOS[extname(relativo)] ?? "application/octet-stream" });
    res.end(cuerpo);
  } catch {
    res.writeHead(404);
    res.end("No encontrado");
  }
});

servidor.listen(PUERTO, () => console.log(`Panel de QA en http://localhost:${PUERTO}`));
```

- [ ] **Step 4: Agregar los scripts a package.json**

```json
{
  "name": "panel-control",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test js/**/*.test.js",
    "fixture": "node fixtures/generar-demo.mjs",
    "dev": "node dev-server.mjs"
  }
}
```

- [ ] **Step 5: Verificar que el panel carga contra el fixture**

```bash
cd panel && npm run dev
```

Abrir `http://localhost:4321`, entrar con cualquier contraseña. Esperado: el panel carga las 5 pestañas con datos, el donut muestra un porcentaje, la pestaña Anomalías lista filas, y el criterio `Comprobante <sin> firma & "sello"` se ve **con** los caracteres literales (si aparece HTML roto o el texto cortado, hay una regresión de `escapeHtml`).

- [ ] **Step 6: Verificar que el fixture no se versiona pero el generador sí**

```bash
cd panel && cat .gitignore
```

`snapshot-demo.json` pesa varios MB y es derivado — agregar `fixtures/snapshot-demo.json` a `panel/.gitignore` si no está cubierto. El generador y el servidor **sí** se versionan.

- [ ] **Step 7: Commit**

```bash
git add panel/dev-server.mjs panel/fixtures/generar-demo.mjs panel/package.json panel/.gitignore
git commit -m "chore(panel): servidor local de QA con snapshot sintetico"
```

---

## Fase 1 — Núcleo: estado, URL y render lazy (W1)

### Task 2: `state.js` — estado de vista serializable

**Files:**
- Create: `panel/js/state.js`
- Create: `panel/js/state.test.js`

**Interfaces:**
- Consumes: nada (módulo puro, sin imports).
- Produces:
  - `crearEstadoInicial(now = new Date()) -> object` con los 17 campos de vista.
  - `serializarEstado(estado, defaults = crearEstadoInicial()) -> string` (sin `#` inicial).
  - `deserializarEstado(hash, defaults = crearEstadoInicial()) -> object` (todos los campos de vista presentes).
  - `CAMPOS_VISTA: string[]`, `VENTANAS: string[]`, `TABS: string[]`.

- [ ] **Step 1: Escribir los tests que fallan**

```js
// panel/js/state.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { crearEstadoInicial, serializarEstado, deserializarEstado, VENTANAS, TABS } from "./state.js";

const NOW = new Date("2026-08-20T00:00:00Z");

test("crearEstadoInicial: la fecha ancla es hoy y la ventana por defecto es mes", () => {
  const s = crearEstadoInicial(NOW);
  assert.equal(s.fecha, "2026-08-20");
  assert.equal(s.ventana, "mes");
  assert.equal(s.tab, "ejecutivo");
  assert.equal(s.empresa, "todas");
});

test("serializarEstado: omite los campos que estan en su valor por defecto", () => {
  assert.equal(serializarEstado(crearEstadoInicial(NOW), crearEstadoInicial(NOW)), "");
});

test("serializarEstado: incluye solo lo que difiere del default", () => {
  const s = { ...crearEstadoInicial(NOW), empresa: "NEOMARKET SA", ventana: "semana" };
  const hash = serializarEstado(s, crearEstadoInicial(NOW));
  assert.match(hash, /empresa=NEOMARKET\+SA/);
  assert.match(hash, /v=semana/);
  assert.doesNotMatch(hash, /tab=/, "tab esta en su default, no deberia serializarse");
});

test("round-trip: deserializar(serializar(estado)) devuelve el mismo estado de vista", () => {
  const s = {
    ...crearEstadoInicial(NOW),
    empresa: "NEOMARKET SA", sucursal: "BOX AHO AHO", ventana: "quincena",
    fecha: "2026-08-05", tab: "anomalias", agruparPor: "responsable",
    evolucionModo: "sector", evolucionSucursal: "CD LUQUE", evolucionSector: "SALA VENTA",
    filtro: { tab: "desglose", campo: "sucursal", valor: "CDE" },
    anomaliasFiltros: [{ campo: "criterio", valor: "Faltante: grave, urgente" }],
    desgloseBusqueda: "arqueo", anomaliasBusqueda: "", historicoBusqueda: "", evolucionBusqueda: "sala",
    desgloseOrden: { campo: "porcentaje", dir: "desc" }, anomaliasOrden: null, historicoOrden: { campo: "cod", dir: "asc" },
  };
  assert.deepEqual(deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW)), s);
});

test("round-trip: un valor de filtro con ':' y ',' sobrevive", () => {
  const s = { ...crearEstadoInicial(NOW), anomaliasFiltros: [{ campo: "criterio", valor: "Stock: faltante, sobrante" }] };
  const vuelta = deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(vuelta.anomaliasFiltros, [{ campo: "criterio", valor: "Stock: faltante, sobrante" }]);
});

test("deserializarEstado: un hash vacio o ausente devuelve los defaults", () => {
  assert.deepEqual(deserializarEstado("", crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(deserializarEstado(undefined, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
});

test("deserializarEstado: tolera el '#' inicial", () => {
  assert.equal(deserializarEstado("#v=anio", crearEstadoInicial(NOW)).ventana, "anio");
});

test("deserializarEstado: un valor de enum invalido cae al default sin lanzar", () => {
  const s = deserializarEstado("v=trimestreX&tab=inexistente&em=nada&g=raro", crearEstadoInicial(NOW));
  assert.equal(s.ventana, "mes");
  assert.equal(s.tab, "ejecutivo");
  assert.equal(s.evolucionModo, "empresa");
  assert.equal(s.agruparPor, "area");
});

test("deserializarEstado: una fecha mal formada cae al default", () => {
  assert.equal(deserializarEstado("d=20-08-2026", crearEstadoInicial(NOW)).fecha, "2026-08-20");
});

test("deserializarEstado: un orden sin direccion valida queda en null", () => {
  assert.equal(deserializarEstado("o_d=porcentaje:arriba", crearEstadoInicial(NOW)).desgloseOrden, null);
});

test("deserializarEstado: un filtro incompleto queda en null en vez de un objeto a medias", () => {
  assert.equal(deserializarEstado("f_tab=desglose&f_campo=sucursal", crearEstadoInicial(NOW)).filtro, null);
});

test("VENTANAS y TABS exponen los valores que la UI ofrece", () => {
  assert.deepEqual(VENTANAS, ["dia", "semana", "quincena", "mes", "trimestre", "anio"]);
  assert.deepEqual(TABS, ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico"]);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/state.test.js`
Esperado: FAIL con `Cannot find module './state.js'`.

- [ ] **Step 3: Escribir la implementación**

```js
// panel/js/state.js
// Estado de VISTA del panel (lo que define que ve el usuario) y su serializacion al hash de
// la URL, para que una vista sea compartible por link y sobreviva al reload.
//
// Lo que NO vive aca a proposito: el snapshot en si, y los tres Set de filas expandidas
// (desgloseExpandido, periodosExpandido, bajaFrecuenciaExpandido) -- son estado efimero de
// interaccion que ensuciaria la URL sin aportar a una vista compartida.
//
// La fecha ancla (`fecha`, YYYY-MM-DD) es la UNICA fuente de verdad del periodo: el año y el
// mes se derivan de ella (ver anioMesDe en metrics.js). Antes existian state.anio y state.mes
// por separado, lo que permitia estados internamente inconsistentes.

export const VENTANAS = ["dia", "semana", "quincena", "mes", "trimestre", "anio"];
export const TABS = ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico"];
export const AGRUPACIONES = ["area", "frecuencia", "sucursal", "responsable"];
export const MODOS_EVOLUCION = ["empresa", "sucursal", "sector", "tarea"];
const DIRECCIONES = ["asc", "desc"];

export const CAMPOS_VISTA = [
  "empresa", "sucursal", "ventana", "fecha", "tab", "agruparPor",
  "evolucionModo", "evolucionSucursal", "evolucionSector",
  "filtro", "anomaliasFiltros",
  "desgloseBusqueda", "anomaliasBusqueda", "historicoBusqueda", "evolucionBusqueda",
  "desgloseOrden", "anomaliasOrden", "historicoOrden",
];

// Claves cortas para que el hash quede legible al compartirlo por chat o correo.
const CLAVES_SIMPLES = {
  empresa: "empresa", sucursal: "sucursal", ventana: "v", fecha: "d", tab: "tab",
  agruparPor: "g", evolucionModo: "em", evolucionSucursal: "es", evolucionSector: "ex",
  desgloseBusqueda: "q_d", anomaliasBusqueda: "q_a", historicoBusqueda: "q_h", evolucionBusqueda: "q_e",
};

const CLAVES_ORDEN = { desgloseOrden: "o_d", anomaliasOrden: "o_a", historicoOrden: "o_h" };

const RE_FECHA = /^\d{4}-\d{2}-\d{2}$/;

export function isoDeFecha(fecha) {
  return `${fecha.getUTCFullYear()}-${String(fecha.getUTCMonth() + 1).padStart(2, "0")}-${String(fecha.getUTCDate()).padStart(2, "0")}`;
}

export function crearEstadoInicial(now = new Date()) {
  return {
    empresa: "todas",
    sucursal: "todas",
    ventana: "mes",
    fecha: isoDeFecha(now),
    tab: "ejecutivo",
    agruparPor: "area",
    evolucionModo: "empresa",
    evolucionSucursal: null,
    evolucionSector: null,
    filtro: null,
    anomaliasFiltros: [],
    desgloseBusqueda: "",
    anomaliasBusqueda: "",
    historicoBusqueda: "",
    evolucionBusqueda: "",
    desgloseOrden: null,
    anomaliasOrden: null,
    historicoOrden: null,
  };
}

export function serializarEstado(estado, defaults = crearEstadoInicial()) {
  const p = new URLSearchParams();

  for (const [campo, clave] of Object.entries(CLAVES_SIMPLES)) {
    const valor = estado[campo];
    if (valor == null || valor === "" || valor === defaults[campo]) continue;
    p.set(clave, String(valor));
  }

  if (estado.filtro) {
    p.set("f_tab", estado.filtro.tab);
    p.set("f_campo", estado.filtro.campo);
    p.set("f_valor", String(estado.filtro.valor));
  }

  // Repetido en vez de unido por coma: un valor de criterio puede contener comas.
  // El separador interno es ":" y al parsear se corta en el PRIMER ":" (el campo es un
  // identificador sin ":"), asi que un valor con ":" tambien sobrevive el round-trip.
  for (const f of estado.anomaliasFiltros ?? []) p.append("fa", `${f.campo}:${f.valor}`);

  for (const [campo, clave] of Object.entries(CLAVES_ORDEN)) {
    const orden = estado[campo];
    if (orden) p.set(clave, `${orden.campo}:${orden.dir}`);
  }

  return p.toString();
}

function unoDe(valor, permitidos, fallback) {
  return permitidos.includes(valor) ? valor : fallback;
}

function partirEnPrimerDosPuntos(texto) {
  if (!texto) return null;
  const i = texto.indexOf(":");
  if (i <= 0 || i === texto.length - 1) return null;
  return [texto.slice(0, i), texto.slice(i + 1)];
}

export function deserializarEstado(hash, defaults = crearEstadoInicial()) {
  const p = new URLSearchParams(String(hash ?? "").replace(/^#/, ""));
  const leer = (clave, fallback) => (p.has(clave) ? p.get(clave) : fallback);

  const estado = { ...defaults };

  estado.empresa = leer("empresa", defaults.empresa);
  estado.sucursal = leer("sucursal", defaults.sucursal);
  estado.ventana = unoDe(leer("v", defaults.ventana), VENTANAS, defaults.ventana);
  estado.fecha = RE_FECHA.test(leer("d", "")) ? p.get("d") : defaults.fecha;
  estado.tab = unoDe(leer("tab", defaults.tab), TABS, defaults.tab);
  estado.agruparPor = unoDe(leer("g", defaults.agruparPor), AGRUPACIONES, defaults.agruparPor);
  estado.evolucionModo = unoDe(leer("em", defaults.evolucionModo), MODOS_EVOLUCION, defaults.evolucionModo);
  estado.evolucionSucursal = leer("es", null) || null;
  estado.evolucionSector = leer("ex", null) || null;
  estado.desgloseBusqueda = leer("q_d", "");
  estado.anomaliasBusqueda = leer("q_a", "");
  estado.historicoBusqueda = leer("q_h", "");
  estado.evolucionBusqueda = leer("q_e", "");

  const fTab = p.get("f_tab");
  const fCampo = p.get("f_campo");
  const fValor = p.get("f_valor");
  estado.filtro = fTab && fCampo && fValor != null
    ? { tab: unoDe(fTab, TABS, "desglose"), campo: fCampo, valor: fValor }
    : null;

  estado.anomaliasFiltros = p.getAll("fa")
    .map(partirEnPrimerDosPuntos)
    .filter(Boolean)
    .map(([campo, valor]) => ({ campo, valor }));

  for (const [campo, clave] of Object.entries(CLAVES_ORDEN)) {
    const par = partirEnPrimerDosPuntos(p.get(clave));
    estado[campo] = par && DIRECCIONES.includes(par[1]) ? { campo: par[0], dir: par[1] } : null;
  }

  return estado;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/state.test.js`
Esperado: PASS, 12 tests.

- [ ] **Step 5: Verificar que no hay regresión**

Run: `cd panel && node --test js/*.test.js`
Esperado: 250 tests pasando, 0 fallando.

- [ ] **Step 6: Commit**

```bash
git add panel/js/state.js panel/js/state.test.js
git commit -m "feat(panel): estado de vista serializable al hash de la URL"
```

---

### Task 3: `metrics.js` — año y mes derivados de la fecha ancla

Pieza chica pero necesaria antes de cablear `state.js`: `render.js` recibe `anio`/`mes` y no debe cambiar de firma (si cambiara, habría que reescribir buena parte de `render.test.js`). Este helper los deriva de la fecha ancla.

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: nada.
- Produces: `anioMesDe(fecha: string) -> { anio: number, mes: number }`. Lo usan `app.js` (Task 4) y `compararConPeriodoAnterior` (Task 10).

- [ ] **Step 1: Escribir el test que falla**

Agregar al final de `panel/js/metrics.test.js` (y sumar `anioMesDe` al `import` de la primera línea):

```js
test("anioMesDe: deriva anio y mes de la fecha ancla en UTC", () => {
  assert.deepEqual(anioMesDe("2026-08-20"), { anio: 2026, mes: 8 });
  assert.deepEqual(anioMesDe("2026-01-01"), { anio: 2026, mes: 1 });
  assert.deepEqual(anioMesDe("2026-12-31"), { anio: 2026, mes: 12 });
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd panel && node --test js/metrics.test.js`
Esperado: FAIL con `anioMesDe is not defined`.

- [ ] **Step 3: Implementar**

Agregar en `panel/js/metrics.js`, inmediatamente después de la función `isoDate` existente:

```js
// Deriva anio/mes de la fecha ancla. La fecha ancla es la unica fuente de verdad del periodo
// en el estado (ver state.js); anio y mes se derivan aca para que las funciones de render
// sigan recibiendo la misma forma de opciones que antes de este cambio.
export function anioMesDe(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  return { anio: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
}
```

- [ ] **Step 4: Correr los tests**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 251 tests.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): anioMesDe para derivar el periodo de la fecha ancla"
```

---

### Task 4: Cablear `state.js` en `app.js` — URL, reload y botón atrás

**Files:**
- Modify: `panel/js/app.js:39-66` (el objeto `state`)
- Modify: `panel/js/app.js` (`rerender`, `wireFiltros`, `iniciarDashboard`)

**Interfaces:**
- Consumes: `crearEstadoInicial`, `serializarEstado`, `deserializarEstado` (Task 2); `anioMesDe` (Task 3).
- Produces: `state` con `fecha` en vez de `anio`/`mes`; funciones internas `sincronizarUrl(opciones)` y `hidratarDesdeUrl()`.

- [ ] **Step 1: Reemplazar el objeto `state`**

En `panel/js/app.js`, reemplazar el bloque `const state = { ... }` completo por:

```js
import { crearEstadoInicial, serializarEstado, deserializarEstado } from "./state.js";
import { anioMesDe } from "./metrics.js";

// El estado de vista viene de state.js (serializable); lo efimero se agrega aca.
const state = {
  ...crearEstadoInicial(),
  snapshot: null,
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
  bajaFrecuenciaExpandido: new Set(),
  ultimoPorcentajeDonut: 0,
};
```

Y agregar `sucursalesDeEmpresa` al import existente de `./metrics.js` si el import quedó duplicado — un solo `import { anioMesDe, toggleFiltro, sucursalesDeEmpresa } from "./metrics.js";`.

- [ ] **Step 2: Agregar la sincronización con la URL**

Agregar después de la definición de `state`:

```js
const DEFAULTS_VISTA = crearEstadoInicial();

// replaceState para cambios de filtro (no ensucia el historial con cada tecla) y pushState
// solo al cambiar de pestaña, para que el boton "atras" del navegador navegue entre pestañas.
function sincronizarUrl({ nuevaEntrada = false } = {}) {
  const hash = serializarEstado(state, DEFAULTS_VISTA);
  const url = `${window.location.pathname}${hash ? `#${hash}` : ""}`;
  if (nuevaEntrada) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

function hidratarDesdeUrl() {
  Object.assign(state, deserializarEstado(window.location.hash, DEFAULTS_VISTA));
}
```

- [ ] **Step 3: Derivar `anio`/`mes` en `rerender` en vez de leerlos del estado**

En `rerender()`, agregar como primera línea `const { anio, mes } = anioMesDe(state.fecha);` y reemplazar cada `anio: state.anio, mes: state.mes` por `anio, mes` en las cinco llamadas a render. En la llamada a `renderEvolucion`, `anio: state.anio` pasa a `anio`.

- [ ] **Step 4: Llamar `sincronizarUrl` en cada mutación de estado**

Al final de `rerender()`, antes de `posicionarIndicadorTab()`, agregar `sincronizarUrl();`. En `activarTab(tab)`, agregar como primera línea `state.tab = tab;` y como última `sincronizarUrl({ nuevaEntrada: true });`.

- [ ] **Step 5: Reemplazar los handlers que usaban `state.anio`/`state.mes`**

El handler de `filtro-mes` pasa a escribir la fecha ancla:

```js
  document.getElementById("filtro-mes").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.fecha = `${e.target.value}-01`; // dia 1 del mes elegido: el ancla siempre es un dia concreto
    rerender();
  });
```

- [ ] **Step 6: Hidratar al iniciar y escuchar `popstate`**

En `iniciarDashboard()`, antes de `poblarFiltros(...)`, agregar `hidratarDesdeUrl();`. Y dentro del bloque `if (!dashboardInitialized)`:

```js
    window.addEventListener("popstate", () => {
      hidratarDesdeUrl();
      poblarSucursales(state.snapshot.instances, state.empresa);
      sincronizarControles();
      activarTab(state.tab);
      rerender();
    });
```

Agregar la función que empuja el estado a los controles del DOM (hasta ahora el estado inicial siempre coincidía con el HTML, y con hidratación desde URL ya no):

```js
// Empuja el estado a los controles del header. Necesaria desde que el estado puede venir de
// la URL: antes el estado inicial siempre coincidia con el HTML servido.
function sincronizarControles() {
  const { anio, mes } = anioMesDe(state.fecha);
  document.getElementById("filtro-empresa").value = state.empresa;
  document.getElementById("filtro-sucursal").value = state.sucursal;
  document.getElementById("filtro-mes").value = `${anio}-${String(mes).padStart(2, "0")}`;
  document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => {
    b.classList.toggle("toggle-activo", b.dataset.ventana === state.ventana);
  });
}
```

Reemplazar en `iniciarDashboard()` las dos líneas que seteaban `filtro-mes` a mano por `sincronizarControles();`, y `rerender()` al final se mantiene. Cambiar también la línea que activaba la pestaña inicial por `activarTab(state.tab);` antes de `rerender()`.

- [ ] **Step 7: Verificar los tests**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 251 tests. `app.js` no tiene tests (toca DOM), así que este paso solo confirma que no se rompió nada importado.

- [ ] **Step 8: Verificación manual en el navegador**

```bash
cd panel && npm run dev
```

1. Cambiar empresa a `NEOMARKET SA` y sucursal a `CD LUQUE`. Esperado: el hash muestra `#empresa=NEOMARKET+SA&sucursal=CD+LUQUE`.
2. Recargar (F5). Esperado: **los mismos filtros siguen aplicados** y el select muestra los valores correctos.
3. Copiar la URL, abrirla en una pestaña nueva. Esperado: misma vista.
4. Cambiar de pestaña dos veces y apretar el botón "atrás" del navegador. Esperado: vuelve a la pestaña anterior, no sale del panel.
5. Pegar `#v=basura&tab=inexistente` y recargar. Esperado: el panel carga con los defaults, sin error en consola.

- [ ] **Step 9: Commit**

```bash
git add panel/js/app.js
git commit -m "feat(panel): estado en la URL, sobrevive el reload y el boton atras"
```

---

### Task 5: Render lazy por pestaña

**Files:**
- Modify: `panel/js/app.js` (`rerender`, `activarTab`)

**Interfaces:**
- Consumes: `TABS` (Task 2).
- Produces: `marcarTodoSucio()`, `renderizarTab(tab)`, `rerender()` con semántica nueva (renderiza solo la pestaña activa).

- [ ] **Step 1: Reemplazar `rerender` por render lazy**

Reemplazar la función `rerender()` completa por:

```js
// Solo se renderiza la pestaña visible. Antes se renderizaban las 6 en cada cambio de estado
// -- incluidas las ocultas -- lo que disparaba seis renders completos con cada tecla en
// cualquier buscador del panel.
const pestanasSucias = new Set(TABS);

function marcarTodoSucio() {
  for (const t of TABS) pestanasSucias.add(t);
}

function renderizarTab(tab) {
  const { anio, mes } = anioMesDe(state.fecha);
  const filtradas = instanciasFiltradas();
  const opcionesVentana = { ventana: state.ventana, anio, mes, fecha: state.fecha };

  if (tab === "ejecutivo") {
    renderEjecutivo(document.getElementById("tab-ejecutivo"), filtradas, {
      ...opcionesVentana,
      todasLasInstancias: state.snapshot.instances,
      porcentajePrevio: state.ultimoPorcentajeDonut,
    });
  } else if (tab === "resumen") {
    renderResumen(document.getElementById("tab-resumen"), filtradas, {
      ...opcionesVentana, bajaFrecuenciaExpandido: state.bajaFrecuenciaExpandido,
    });
  } else if (tab === "desglose") {
    renderDesglose(document.getElementById("tab-desglose"), filtradas, {
      ...opcionesVentana,
      agruparPor: state.agruparPor, filtro: state.filtro,
      orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
      desgloseExpandido: state.desgloseExpandido, periodosExpandido: state.periodosExpandido,
    });
  } else if (tab === "evolucion") {
    // Recibe el dataset COMPLETO, no `filtradas`, a proposito: el modo "Por Empresa" muestra
    // siempre todas las empresas y el modo "Por Sucursal" filtra internamente solo por
    // empresa (ver renderEvolucion en render.js).
    renderEvolucion(document.getElementById("tab-evolucion"), state.snapshot.instances, {
      empresa: state.empresa, sucursal: state.evolucionSucursal, sector: state.evolucionSector,
      anio, modo: state.evolucionModo, busqueda: state.evolucionBusqueda,
    });
  } else if (tab === "anomalias") {
    renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
      ...opcionesVentana,
      filtros: state.anomaliasFiltros, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
    });
  } else if (tab === "historico") {
    renderHistorico(document.getElementById("tab-historico"), historicoFiltrado(), {
      orden: state.historicoOrden, busqueda: state.historicoBusqueda,
    });
  }
  pestanasSucias.delete(tab);
}

function rerender() {
  marcarTodoSucio();
  renderizarTab(state.tab);
  sincronizarUrl();
  posicionarIndicadorTab();
}
```

Agregar `TABS` al import de `./state.js` y `renderEjecutivo` al de `./ejecutivo.js` (el módulo se crea en la Task 13; hasta entonces este import rompe el panel — por eso las Tasks 5 y 13 se verifican juntas: dejar el import comentado hasta la Task 13, con `// TODO habilitado en Task 13` **no** es aceptable; en su lugar, esta task crea el stub mínimo del paso siguiente).

- [ ] **Step 2: Crear el stub de `ejecutivo.js` para que el import resuelva**

```js
// panel/js/ejecutivo.js
// La composicion real de la pestaña Ejecutivo se implementa en la Task 13.
export function renderEjecutivo(container) {
  container.innerHTML = `<p class="estado-vacio">En construcción.</p>`;
}
```

- [ ] **Step 3: Renderizar al activar una pestaña sucia**

En `activarTab(tab)`, después de `state.tab = tab;`, agregar:

```js
  if (pestanasSucias.has(tab)) renderizarTab(tab);
```

- [ ] **Step 4: Verificar los tests**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 251 tests (los tests de render prueban las funciones directamente, no vía `app.js`).

- [ ] **Step 5: Verificación manual de la performance**

```bash
cd panel && npm run dev
```

1. Ir a Desglose, abrir DevTools → Performance, grabar mientras se escribe `arqueo` en el buscador. Esperado: un solo bloque de render por tecla. Antes de este cambio se veían seis.
2. Cambiar de pestaña a Anomalías y volver a Desglose. Esperado: el buscador conserva `arqueo` y la tabla su contenido (el estado sobrevive, aunque el DOM se re-renderice).
3. Cambiar empresa y recorrer las 6 pestañas. Esperado: todas muestran datos de la empresa nueva, ninguna queda con datos viejos (esto verifica que `marcarTodoSucio` funciona).

- [ ] **Step 6: Commit**

```bash
git add panel/js/app.js panel/js/ejecutivo.js
git commit -m "perf(panel): render lazy por pestaña, de seis renders por tecla a uno"
```

---

### Task 6: Debounce de buscadores y donut sin leer el DOM

**Files:**
- Modify: `panel/js/app.js` (handler de `input`, `rerender`)
- Modify: `panel/js/charts.js`
- Modify: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: `animarNumero` (ya existe en `charts.js`).
- Produces: `debounce(fn, ms)` exportada de `charts.js` (con tests), y el porcentaje previo del donut viviendo en `state.ultimoPorcentajeDonut`.

- [ ] **Step 1: Escribir el test que falla**

Agregar a `panel/js/charts.test.js` (y sumar `debounce` al import):

```js
test("debounce: agrupa llamadas seguidas en una sola, con el ultimo argumento", () => {
  let recibido = null;
  let veces = 0;
  const programados = [];
  const programar = (cb, ms) => { programados.push({ cb, ms }); return programados.length; };
  const cancelar = (id) => { programados[id - 1].cancelado = true; };

  const fn = debounce((v) => { recibido = v; veces++; }, 150, { programar, cancelar });
  fn("a");
  fn("b");
  fn("c");

  const vivos = programados.filter((p) => !p.cancelado);
  assert.equal(vivos.length, 1, "solo debe quedar un timer vivo");
  assert.equal(vivos[0].ms, 150);
  vivos[0].cb();
  assert.equal(veces, 1);
  assert.equal(recibido, "c");
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd panel && node --test js/charts.test.js`
Esperado: FAIL con `debounce is not defined`.

- [ ] **Step 3: Implementar `debounce`**

Agregar en `panel/js/charts.js`:

```js
// Agrupa llamadas seguidas en una sola. `programar`/`cancelar` son inyectables para poder
// testear sin timers reales (los tests del panel corren en node --test, sin fake timers).
export function debounce(fn, ms, {
  programar = (cb, espera) => setTimeout(cb, espera),
  cancelar = (id) => clearTimeout(id),
} = {}) {
  let id = null;
  return (...args) => {
    if (id !== null) cancelar(id);
    id = programar(() => { id = null; fn(...args); }, ms);
  };
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `cd panel && node --test js/charts.test.js`
Esperado: PASS.

- [ ] **Step 5: Aplicar el debounce al handler de búsqueda**

Reemplazar el listener de `input` en `wireFiltros()` por:

```js
  // 150 ms: suficiente para agrupar el tecleo sin que se sienta laggeado. El re-foco sigue
  // siendo necesario porque el render reemplaza el innerHTML de la pestaña, incluido el input.
  const rerenderConDebounce = debounce((idInput, cursor) => {
    rerender();
    const nuevo = document.getElementById(idInput);
    if (nuevo) { nuevo.focus(); nuevo.setSelectionRange(cursor, cursor); }
  }, 150);

  document.querySelector("main").addEventListener("input", (e) => {
    const key = BUSQUEDA_STATE_KEY[e.target.id];
    if (!key) return;
    state[key] = e.target.value;
    rerenderConDebounce(e.target.id, e.target.selectionStart);
  });
```

- [ ] **Step 6: Sacar la lectura del donut desde el DOM**

`rerender()` leía `document.querySelector("#tab-resumen .donut-texto").textContent` para animar desde el valor anterior. Con render lazy ese nodo puede no existir. La animación pasa a vivir en `renderizarTab`, al final de las ramas `ejecutivo` y `resumen`:

```js
  const donut = document.querySelector(`#tab-${tab} .donut-texto`);
  if (donut && donut.textContent !== "—") {
    const valorNuevo = Number(donut.textContent.replace("%", ""));
    animarNumero({
      elemento: donut, desde: state.ultimoPorcentajeDonut, hasta: valorNuevo,
      reducirMovimiento: prefiereReducirMovimiento(),
    });
    state.ultimoPorcentajeDonut = valorNuevo;
  }
```

Y borrar del ex-`rerender()` las líneas que leían `donutPrevio`/`valorPrevio`/`donutNuevo`.

- [ ] **Step 7: Verificar**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 252 tests.

Manual: escribir rápido en el buscador de Desglose. Esperado: no hay jank, el cursor no salta, y la tabla se actualiza una sola vez al parar de escribir.

- [ ] **Step 8: Commit**

```bash
git add panel/js/app.js panel/js/charts.js panel/js/charts.test.js
git commit -m "perf(panel): debounce en buscadores y donut sin leer el DOM previo"
```

---

## Fase 2 — Ventanas de tiempo reales (W2)

### Task 7: `metrics.js` — trimestre, frecuencias por ventana y filtro unificado

`filtrarInstanciasPorDia`, `rangoSemana`, `rangoQuincena` y `filtrarInstanciasPorRango` ya existen y están testeadas, pero hoy las consume **solo el chat**. Esta task las expone a la UI detrás de un único punto de entrada, y agrega el trimestre que falta.

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `rangoSemana`, `rangoQuincena`, `filtrarInstanciasPorRango`, `filtrarInstanciasParaVentana`, `filtrarInstanciasPorFecha`, `frecuenciasParaVentana` (todas ya en `metrics.js`).
- Produces:
  - `rangoTrimestre(fecha: string) -> { desde: string, hasta: string }`
  - `rangoDeVentana(ventana: string, fecha?: string) -> { desde, hasta } | null` (`null` para `mes`/`anio`, que se filtran por `start_date`)
  - `filtrarPorVentana(instances, { ventana, anio, mes, fecha }) -> instances[]` — con filtro de frecuencia, para el %
  - `filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha }) -> instances[]` — sin filtro de frecuencia, para anomalías

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `panel/js/metrics.test.js` (y sumar `rangoTrimestre`, `rangoDeVentana`, `filtrarPorVentana`, `filtrarPorVentanaSinFrecuencia` al import de la primera línea):

```js
test("rangoTrimestre: agrupa de tres en tres desde enero", () => {
  assert.deepEqual(rangoTrimestre("2026-08-20"), { desde: "2026-07-01", hasta: "2026-09-30" });
  assert.deepEqual(rangoTrimestre("2026-01-01"), { desde: "2026-01-01", hasta: "2026-03-31" });
  assert.deepEqual(rangoTrimestre("2026-12-31"), { desde: "2026-10-01", hasta: "2026-12-31" });
});

test("rangoDeVentana: mes y anio no tienen rango (se filtran por start_date, comportamiento historico)", () => {
  assert.equal(rangoDeVentana("mes", "2026-08-20"), null);
  assert.equal(rangoDeVentana("anio", "2026-08-20"), null);
});

test("rangoDeVentana: dia devuelve el mismo dia como desde y hasta", () => {
  assert.deepEqual(rangoDeVentana("dia", "2026-08-20"), { desde: "2026-08-20", hasta: "2026-08-20" });
});

test("rangoDeVentana: semana, quincena y trimestre delegan en su rango", () => {
  assert.deepEqual(rangoDeVentana("semana", "2026-08-20"), { desde: "2026-08-17", hasta: "2026-08-23" });
  assert.deepEqual(rangoDeVentana("quincena", "2026-08-20"), { desde: "2026-08-16", hasta: "2026-08-31" });
  assert.deepEqual(rangoDeVentana("trimestre", "2026-08-20"), { desde: "2026-07-01", hasta: "2026-09-30" });
});

test("rangoDeVentana: sin fecha ancla devuelve null en vez de calcular sobre undefined", () => {
  assert.equal(rangoDeVentana("semana", undefined), null);
});

test("frecuenciasParaVentana: una frecuencia entra solo si su periodo cabe en la ventana", () => {
  assert.deepEqual(frecuenciasParaVentana("dia"), ["Diario"]);
  assert.deepEqual(frecuenciasParaVentana("semana"), ["Diario", "Semanal"]);
  assert.deepEqual(frecuenciasParaVentana("quincena"), ["Diario", "Semanal", "Quincenal"]);
  assert.deepEqual(frecuenciasParaVentana("mes"), ["Diario", "Semanal", "Quincenal", "Mensual"]);
  assert.deepEqual(frecuenciasParaVentana("trimestre"), ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral"]);
  assert.ok(frecuenciasParaVentana("anio").includes("Anual"));
  assert.ok(!frecuenciasParaVentana("anio").includes("S/necesidad"), "S/necesidad nunca entra al %");
});

test("filtrarPorVentana: ventana mes conserva exactamente el comportamiento anterior (filtro por start_date)", () => {
  const instances = [
    { frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z" },
    { frecuencia: "Mensual", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T00:00:00Z" },
  ];
  const nuevo = filtrarPorVentana(instances, { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-20" });
  const viejo = filtrarInstanciasParaVentana(instances, { ventana: "mes", anio: 2026, mes: 8 });
  assert.deepEqual(nuevo, viejo);
  assert.equal(nuevo.length, 1);
});

test("filtrarPorVentana: ventana dia filtra por due_date del dia exacto y solo frecuencia Diario", () => {
  const instances = [
    { frecuencia: "Diario", start_date: "2026-08-20T00:00:00Z", due_date: "2026-08-20T00:00:00Z" },
    { frecuencia: "Diario", start_date: "2026-08-19T00:00:00Z", due_date: "2026-08-19T00:00:00Z" },
    { frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-20T00:00:00Z" },
  ];
  const r = filtrarPorVentana(instances, { ventana: "dia", anio: 2026, mes: 8, fecha: "2026-08-20" });
  assert.equal(r.length, 1);
  assert.equal(r[0].frecuencia, "Diario");
});

test("filtrarPorVentana: ventana semana incluye Diario y Semanal que vencen dentro del rango", () => {
  const instances = [
    { frecuencia: "Diario", due_date: "2026-08-18T00:00:00Z" },
    { frecuencia: "Semanal", due_date: "2026-08-23T00:00:00Z" },
    { frecuencia: "Mensual", due_date: "2026-08-31T00:00:00Z" },
    { frecuencia: "Diario", due_date: "2026-08-24T00:00:00Z" },
  ];
  const r = filtrarPorVentana(instances, { ventana: "semana", fecha: "2026-08-20" });
  assert.deepEqual(r.map((i) => i.frecuencia), ["Diario", "Semanal"]);
});

test("filtrarPorVentanaSinFrecuencia: incluye S/necesidad (para que sus anomalias sigan visibles)", () => {
  const instances = [
    { frecuencia: "S/necesidad", due_date: "2026-08-20T00:00:00Z" },
    { frecuencia: "Diario", due_date: "2026-08-20T00:00:00Z" },
  ];
  const r = filtrarPorVentanaSinFrecuencia(instances, { ventana: "dia", fecha: "2026-08-20" });
  assert.equal(r.length, 2);
});

test("filtrarPorVentanaSinFrecuencia: ventana mes conserva el comportamiento anterior", () => {
  const instances = [{ frecuencia: "S/necesidad", start_date: "2026-08-10T00:00:00Z", due_date: null }];
  const nuevo = filtrarPorVentanaSinFrecuencia(instances, { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-20" });
  const viejo = filtrarInstanciasPorFecha(instances, { ventana: "mes", anio: 2026, mes: 8 });
  assert.deepEqual(nuevo, viejo);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Esperado: FAIL — `rangoTrimestre is not defined`, y el test de `frecuenciasParaVentana("dia")` falla con `undefined`.

- [ ] **Step 3: Implementar**

En `panel/js/metrics.js`, reemplazar el bloque `VENTANA_FRECUENCIAS` existente por:

```js
// Regla: una frecuencia entra al % de una ventana solo si su periodo COMPLETO cabe dentro de
// la ventana. Sin esto, la ventana "semana" contaria una tarea Mensual como incumplida por no
// haberse cerrado dentro de esa semana. S/necesidad nunca entra al % (no tiene periodo fijo).
const TODAS_CON_PERIODO = ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Cuatrimestral", "Semestral", "Anual"];

const VENTANA_FRECUENCIAS = {
  dia: ["Diario"],
  semana: ["Diario", "Semanal"],
  quincena: ["Diario", "Semanal", "Quincenal"],
  mes: ["Diario", "Semanal", "Quincenal", "Mensual"],
  trimestre: ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral"],
  anio: TODAS_CON_PERIODO,
};
```

Y agregar, después de `rangoQuincena`:

```js
// Trimestre calendario (ene-mar, abr-jun, jul-sep, oct-dic) que contiene "fecha" -- mismo
// criterio que period_label() en renovar_tareas.py para el periodo "Ner Trimestre AAAA".
export function rangoTrimestre(fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  const mesInicio = Math.floor(d.getUTCMonth() / 3) * 3;
  const ultimoDia = new Date(Date.UTC(anio, mesInicio + 3, 0)).getUTCDate();
  return {
    desde: isoDate(new Date(Date.UTC(anio, mesInicio, 1))),
    hasta: isoDate(new Date(Date.UTC(anio, mesInicio + 2, ultimoDia))),
  };
}

// Rango de dias de una ventana, o null si la ventana se filtra por start_date.
//
// mes y anio devuelven null a proposito: conservan su filtro historico por start_date para
// que ningun numero ya publicado cambie con este cambio. Las ventanas nuevas filtran por
// due_date, igual que lo que ya hacia el chat via filtrarInstanciasPorDia/PorRango.
export function rangoDeVentana(ventana, fecha) {
  if (!fecha) return null;
  if (ventana === "dia") return { desde: fecha, hasta: fecha };
  if (ventana === "semana") return rangoSemana(fecha);
  if (ventana === "quincena") return rangoQuincena(fecha);
  if (ventana === "trimestre") return rangoTrimestre(fecha);
  return null;
}

// Punto de entrada unico para el filtro de periodo del panel. Reemplaza las llamadas directas
// a filtrarInstanciasParaVentana en render.js -- esas dos siguen existiendo sin cambios porque
// son el camino de mes/anio y las usa el chat.
export function filtrarPorVentana(instances, { ventana, anio, mes, fecha }) {
  const rango = rangoDeVentana(ventana, fecha);
  if (!rango) return filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const frecuencias = new Set(frecuenciasParaVentana(ventana));
  return filtrarInstanciasPorRango(instances, rango.desde, rango.hasta)
    .filter((inst) => frecuencias.has(inst.frecuencia));
}

// Igual que filtrarPorVentana pero sin filtrar por frecuencia: lo usa la pestaña Anomalias,
// donde una anomalia de una tarea S/necesidad tambien tiene que verse (bug corregido el
// 2026-07-20; ver CLAUDE.md).
export function filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha }) {
  const rango = rangoDeVentana(ventana, fecha);
  if (!rango) return filtrarInstanciasPorFecha(instances, { ventana, anio, mes });
  return filtrarInstanciasPorRango(instances, rango.desde, rango.hasta);
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 264 tests. **Si algún test viejo de `frecuenciasParaVentana` falla, revisar que `mes` y `anio` conserven exactamente la misma lista que antes** — eso es una regresión real, no un test desactualizado.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): ventanas dia/semana/quincena/trimestre con filtro unificado"
```

---

### Task 8: `metrics.js` — navegación de período (`desplazarAncla`)

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `rangoQuincena`, `isoDate` (internos de `metrics.js`).
- Produces: `desplazarAncla(fecha: string, ventana: string, direccion: number) -> string` (fecha ISO). `direccion` es `-1` (anterior) o `1` (siguiente).

- [ ] **Step 1: Escribir los tests que fallan**

```js
test("desplazarAncla: dia se mueve un dia, cruzando el fin de mes", () => {
  assert.equal(desplazarAncla("2026-08-20", "dia", -1), "2026-08-19");
  assert.equal(desplazarAncla("2026-08-31", "dia", 1), "2026-09-01");
  assert.equal(desplazarAncla("2026-01-01", "dia", -1), "2025-12-31");
});

test("desplazarAncla: semana se mueve siete dias", () => {
  assert.equal(desplazarAncla("2026-08-20", "semana", -1), "2026-08-13");
  assert.equal(desplazarAncla("2026-08-20", "semana", 1), "2026-08-27");
});

test("desplazarAncla: quincena salta a la quincena contigua, no a 15 dias exactos", () => {
  // 20/08 esta en la 2da quincena (16-31): la anterior es la 1ra de agosto
  assert.equal(desplazarAncla("2026-08-20", "quincena", -1), "2026-08-01");
  // 05/08 esta en la 1ra quincena (1-15): la anterior es la 2da de julio
  assert.equal(desplazarAncla("2026-08-05", "quincena", -1), "2026-07-16");
  assert.equal(desplazarAncla("2026-08-20", "quincena", 1), "2026-09-01");
  assert.equal(desplazarAncla("2026-08-05", "quincena", 1), "2026-08-16");
});

test("desplazarAncla: mes ancla en el dia 1 y no se saltea meses cortos", () => {
  assert.equal(desplazarAncla("2026-08-31", "mes", 1), "2026-09-01");
  // Con un ancla del 31, sumar un mes sobre el dia 31 saltearia febrero: el dia 1 lo evita
  assert.equal(desplazarAncla("2026-01-31", "mes", 1), "2026-02-01");
  assert.equal(desplazarAncla("2026-01-15", "mes", -1), "2025-12-01");
});

test("desplazarAncla: trimestre se mueve tres meses", () => {
  assert.equal(desplazarAncla("2026-08-20", "trimestre", -1), "2026-05-01");
  assert.equal(desplazarAncla("2026-08-20", "trimestre", 1), "2026-11-01");
});

test("desplazarAncla: anio se mueve al 1 de enero del anio contiguo", () => {
  assert.equal(desplazarAncla("2026-08-20", "anio", -1), "2025-01-01");
  assert.equal(desplazarAncla("2026-08-20", "anio", 1), "2027-01-01");
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Esperado: FAIL con `desplazarAncla is not defined`.

- [ ] **Step 3: Implementar**

Agregar en `panel/js/metrics.js`, después de `rangoDeVentana`:

```js
// Mueve la fecha ancla un periodo hacia atras (direccion -1) o adelante (1), segun la ventana.
// Lo usan los botones de navegacion de periodo y las comparativas contra el periodo anterior.
//
// mes/trimestre/anio anclan siempre en el dia 1 del periodo destino: sumar meses sobre un dia
// 31 saltea los meses cortos (31/01 + 1 mes daria 03/03 en JS, no febrero).
export function desplazarAncla(fecha, ventana, direccion) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const paso = direccion >= 0 ? 1 : -1;

  if (ventana === "dia" || ventana === "semana") {
    d.setUTCDate(d.getUTCDate() + (ventana === "semana" ? 7 : 1) * paso);
    return isoDate(d);
  }

  if (ventana === "quincena") {
    // Se sale del borde de la quincena actual y se toma el inicio de la quincena en la que cae
    // el dia contiguo: asi el salto es a la quincena vecina, no a 15 dias corridos.
    const actual = rangoQuincena(fecha);
    const borde = new Date(`${paso > 0 ? actual.hasta : actual.desde}T00:00:00Z`);
    borde.setUTCDate(borde.getUTCDate() + paso);
    return rangoQuincena(isoDate(borde)).desde;
  }

  if (ventana === "mes") return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + paso, 1)));
  if (ventana === "trimestre") return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3 * paso, 1)));
  return isoDate(new Date(Date.UTC(d.getUTCFullYear() + paso, 0, 1)));
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 270 tests.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): desplazarAncla para navegar entre periodos"
```

---

### Task 9: UI de las seis ventanas, ancla contextual y navegación

**Files:**
- Modify: `panel/index.html:26-33` (el bloque `#toggle-ventana` y `#filtro-mes`)
- Modify: `panel/js/app.js` (`wireFiltros`, `sincronizarControles`)
- Modify: `panel/js/render.js` (los cinco renders pasan al filtro unificado)
- Modify: `panel/js/render.test.js`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: `filtrarPorVentana`, `filtrarPorVentanaSinFrecuencia`, `desplazarAncla`, `anioMesDe`, `rangoSemana` (Tasks 3, 7, 8); `VENTANAS` (Task 2).
- Produces: `etiquetaPeriodo(ventana, fecha) -> string` exportada de `render.js` — texto legible del período activo (ej. `"2da Quincena de agosto 2026"`), usada por la barra de filtros (Task 17), la vista de impresión (Task 18) y el nombre del CSV (Task 22).

- [ ] **Step 1: Escribir el test que falla para `etiquetaPeriodo`**

Agregar a `panel/js/render.test.js` (y sumar `etiquetaPeriodo` al import):

```js
test("etiquetaPeriodo: describe el periodo activo en texto legible por ventana", () => {
  assert.equal(etiquetaPeriodo("dia", "2026-08-20"), "20 de agosto 2026");
  assert.equal(etiquetaPeriodo("semana", "2026-08-20"), "Semana del 17 al 23 de agosto 2026");
  assert.equal(etiquetaPeriodo("quincena", "2026-08-20"), "2da Quincena de agosto 2026");
  assert.equal(etiquetaPeriodo("quincena", "2026-08-05"), "1ra Quincena de agosto 2026");
  assert.equal(etiquetaPeriodo("mes", "2026-08-20"), "Agosto 2026");
  assert.equal(etiquetaPeriodo("trimestre", "2026-08-20"), "3er Trimestre 2026");
  assert.equal(etiquetaPeriodo("anio", "2026-08-20"), "Año 2026");
});

test("etiquetaPeriodo: una semana a caballo de dos meses nombra los dos", () => {
  assert.equal(etiquetaPeriodo("semana", "2026-09-01"), "Semana del 31 de agosto al 6 de septiembre 2026");
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd panel && node --test js/render.test.js`
Esperado: FAIL con `etiquetaPeriodo is not defined`.

- [ ] **Step 3: Implementar `etiquetaPeriodo` en `render.js`**

```js
const NOMBRES_MES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ORDINAL_TRIMESTRE = ["1er", "2do", "3er", "4to"];

// Texto legible del periodo activo. Sigue la misma nomenclatura que period_label() en
// renovar_tareas.py ("2da Quincena", "3er Trimestre") para que lo que dice el panel coincida
// con el nombre real de la tarea en ClickUp.
export function etiquetaPeriodo(ventana, fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  const mes = NOMBRES_MES_LARGO[d.getUTCMonth()];
  const dia = d.getUTCDate();

  if (ventana === "dia") return `${dia} de ${mes} ${anio}`;
  if (ventana === "semana") {
    const { desde, hasta } = rangoSemana(fecha);
    const dDesde = new Date(`${desde}T00:00:00Z`);
    const dHasta = new Date(`${hasta}T00:00:00Z`);
    const mismoMes = dDesde.getUTCMonth() === dHasta.getUTCMonth();
    const inicio = mismoMes
      ? `${dDesde.getUTCDate()}`
      : `${dDesde.getUTCDate()} de ${NOMBRES_MES_LARGO[dDesde.getUTCMonth()]}`;
    return `Semana del ${inicio} al ${dHasta.getUTCDate()} de ${NOMBRES_MES_LARGO[dHasta.getUTCMonth()]} ${dHasta.getUTCFullYear()}`;
  }
  if (ventana === "quincena") return `${dia <= 15 ? "1ra" : "2da"} Quincena de ${mes} ${anio}`;
  if (ventana === "mes") return `${mes.charAt(0).toUpperCase()}${mes.slice(1)} ${anio}`;
  if (ventana === "trimestre") return `${ORDINAL_TRIMESTRE[Math.floor(d.getUTCMonth() / 3)]} Trimestre ${anio}`;
  return `Año ${anio}`;
}
```

Agregar `rangoSemana` al import de `./metrics.js` en `render.js`.

- [ ] **Step 4: Cambiar los cinco renders al filtro unificado**

En `panel/js/render.js`:
- En el import de `./metrics.js`, reemplazar `filtrarInstanciasParaVentana, filtrarInstanciasPorFecha` por `filtrarPorVentana, filtrarPorVentanaSinFrecuencia, rangoSemana`.
- En `renderResumen` y `renderDesglose`: reemplazar `filtrarInstanciasParaVentana(instances, { ventana, anio, mes })` por `filtrarPorVentana(instances, { ventana, anio, mes, fecha })`, y agregar `fecha` a las opciones desestructuradas de la firma.
- En `renderAnomalias`: reemplazar `filtrarInstanciasPorFecha(instances, { ventana, anio, mes })` por `filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha })`, y agregar `fecha` a las opciones.
- En `renderEvolucion` la llamada interna usa `{ ventana: "anio", anio }` y **no cambia**: la matriz de Evolución es anual por diseño (una columna por mes del año), así que no depende de la ventana activa.

- [ ] **Step 5: Correr los tests — no deben requerir cambios**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 272 tests. Los tests de render pasan `{ ventana: "mes", anio, mes }` sin `fecha`; `rangoDeVentana("mes", undefined)` devuelve `null`, así que caen al camino histórico. **Si alguno falla, el filtro unificado cambió el comportamiento de `mes`/`anio` y eso es un bug, no un test viejo.**

- [ ] **Step 6: Reemplazar el HTML del toggle y del ancla**

En `panel/index.html`, reemplazar el `<div class="toggle" id="toggle-ventana">` y el `<input type="month" id="filtro-mes" />` por:

```html
          <div class="periodo-control">
            <button type="button" class="periodo-nav" data-periodo-nav="-1" aria-label="Período anterior">&lsaquo;</button>
            <div class="periodo-centro">
              <span id="periodo-etiqueta" class="periodo-etiqueta" aria-live="polite"></span>
              <input type="date" id="filtro-fecha" aria-label="Día ancla del período" />
              <input type="month" id="filtro-mes" aria-label="Mes del período" />
              <input type="number" id="filtro-anio" min="2020" max="2099" step="1" aria-label="Año del período" />
            </div>
            <button type="button" class="periodo-nav" data-periodo-nav="1" aria-label="Período siguiente">&rsaquo;</button>
          </div>
          <div class="toggle" id="toggle-ventana" role="group" aria-label="Ventana de tiempo">
            <button type="button" class="toggle-btn" data-ventana="dia">Hoy</button>
            <button type="button" class="toggle-btn" data-ventana="semana">Semana</button>
            <button type="button" class="toggle-btn" data-ventana="quincena">Quincena</button>
            <button type="button" class="toggle-btn toggle-activo" data-ventana="mes">Mes</button>
            <button type="button" class="toggle-btn" data-ventana="trimestre">Trimestre</button>
            <button type="button" class="toggle-btn" data-ventana="anio">Año</button>
          </div>
```

- [ ] **Step 7: Cablear los controles en `app.js`**

Agregar la función de ancla contextual:

```js
// Que control de ancla corresponde a cada ventana. Trimestre reusa el input de mes: el mes
// elegido determina el trimestre, sin sumar un widget nuevo que el usuario tenga que aprender.
const CONTROL_ANCLA = {
  dia: "filtro-fecha", semana: "filtro-fecha", quincena: "filtro-fecha",
  mes: "filtro-mes", trimestre: "filtro-mes", anio: "filtro-anio",
};

function sincronizarControlAncla() {
  const { anio, mes } = anioMesDe(state.fecha);
  const activo = CONTROL_ANCLA[state.ventana];
  for (const id of ["filtro-fecha", "filtro-mes", "filtro-anio"]) {
    document.getElementById(id).hidden = id !== activo;
  }
  document.getElementById("filtro-fecha").value = state.fecha;
  document.getElementById("filtro-mes").value = `${anio}-${String(mes).padStart(2, "0")}`;
  document.getElementById("filtro-anio").value = String(anio);
  document.getElementById("periodo-etiqueta").textContent = etiquetaPeriodo(state.ventana, state.fecha);
}
```

Dentro de `sincronizarControles()` (Task 4), reemplazar la línea de `filtro-mes` por `sincronizarControlAncla();`.

Reemplazar el handler viejo de `toggle-ventana` (el que hacía `document.getElementById("filtro-mes").hidden = ...`) y el viejo de `filtro-mes` por:

```js
  document.getElementById("toggle-ventana").addEventListener("click", (e) => {
    const btn = e.target.closest(".toggle-btn");
    if (!btn) return;
    state.ventana = btn.dataset.ventana;
    document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => b.classList.toggle("toggle-activo", b === btn));
    sincronizarControlAncla();
    rerender();
  });

  document.querySelector(".periodo-control").addEventListener("click", (e) => {
    const nav = e.target.closest("[data-periodo-nav]");
    if (!nav) return;
    state.fecha = desplazarAncla(state.fecha, state.ventana, Number(nav.dataset.periodoNav));
    sincronizarControlAncla();
    rerender();
  });

  document.getElementById("filtro-fecha").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.fecha = e.target.value;
    sincronizarControlAncla();
    rerender();
  });
  document.getElementById("filtro-mes").addEventListener("change", (e) => {
    if (!e.target.value) return;
    state.fecha = `${e.target.value}-01`; // el ancla siempre es un dia concreto
    sincronizarControlAncla();
    rerender();
  });
  document.getElementById("filtro-anio").addEventListener("change", (e) => {
    const anio = Number(e.target.value);
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2099) return;
    state.fecha = `${anio}-01-01`;
    sincronizarControlAncla();
    rerender();
  });
```

Agregar `desplazarAncla` al import de `./metrics.js` y `etiquetaPeriodo` al de `./render.js`.

- [ ] **Step 8: Estilar el control de período**

Agregar a `panel/styles.css`:

```css
.periodo-control { display: inline-flex; align-items: center; gap: 4px; }
.periodo-nav {
  min-width: 32px; min-height: 32px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-bg-card); color: var(--color-texto); cursor: pointer; line-height: 1;
  transition: background-color var(--dur-rapida) var(--ease-entra);
}
.periodo-nav:hover { background: var(--color-acento-hover); color: var(--color-acento-texto); }
.periodo-centro { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 210px; }
.periodo-etiqueta { font-size: 0.8rem; font-weight: 600; color: var(--color-acento-texto); white-space: nowrap; }
.periodo-centro input {
  padding: 4px 8px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-bg-card); color: var(--color-texto); font-size: 0.85rem;
}
.periodo-centro input[hidden] { display: none; }
#filtro-anio { width: 90px; }
```

- [ ] **Step 9: Verificación manual**

```bash
cd panel && npm run dev
```

1. Antes de tocar nada, anotar el % que muestra la ventana `Mes`.
2. Recorrer las seis ventanas. Esperado: el control de ancla cambia (date / month / year) y la etiqueta describe el período (ej. `2da Quincena de agosto 2026`).
3. En `Quincena`, apretar `‹` dos veces desde el 20/08. Esperado: `1ra Quincena de agosto 2026`, luego `2da Quincena de julio 2026`. **No** debe mostrar saltos de 15 días corridos.
4. En `Mes`, ir desde enero hacia atrás con `‹`. Esperado: diciembre del año anterior y el % se recalcula.
5. En `Hoy`, verificar que el detalle "X de Y instancias" es mucho menor que en `Mes` (solo tareas Diarias).
6. Volver a `Mes` y comparar el % contra el anotado en el paso 1. Esperado: **idéntico** — `mes` no cambió de comportamiento.
7. Verificar el hash (`#v=quincena&d=2026-08-01`) y recargar. Esperado: misma ventana y ancla.

- [ ] **Step 10: Commit**

```bash
git add panel/index.html panel/js/app.js panel/js/render.js panel/js/render.test.js panel/styles.css
git commit -m "feat(panel): seis ventanas de tiempo con navegacion de periodo"
```

---

## Fase 3 — Deltas contra el período anterior (W3)

### Task 10: `metrics.js` — comparativa y serie de períodos

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `filtrarPorVentana` (Task 7), `desplazarAncla` (Task 8), `anioMesDe` (Task 3), `calcularCumplimiento` (ya existe).
- Produces:
  - `compararConPeriodoAnterior(instances, { ventana, fecha }, now?) -> { actual, anterior, deltaPuntos }` donde `actual`/`anterior` son `{ esperadas, cumplidas, porcentaje }` y `deltaPuntos` es `number | null`.
  - `serieDePeriodos(instances, { ventana, fecha, cantidad? }, now?) -> Array<{ ancla, esperadas, cumplidas, porcentaje }>` — el último elemento es el período de `fecha`.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `panel/js/metrics.test.js` (y sumar `compararConPeriodoAnterior`, `serieDePeriodos` al import):

```js
function mensual(mes, cerrada) {
  const ultimoDia = new Date(Date.UTC(2026, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, "0");
  return {
    frecuencia: "Mensual",
    start_date: `2026-${mm}-01T00:00:00Z`,
    due_date: `2026-${mm}-${ultimoDia}T00:00:00Z`,
    status_type: cerrada ? "closed" : "open",
    status: cerrada ? "ejecutado" : "pendiente",
    date_closed: cerrada ? `2026-${mm}-02T00:00:00Z` : null,
  };
}

test("compararConPeriodoAnterior: delta en puntos porcentuales contra el mes anterior", () => {
  const instances = [
    mensual(7, true), mensual(7, false), // julio: 50%
    mensual(8, true), mensual(8, true),  // agosto: 100%
  ];
  const r = compararConPeriodoAnterior(instances, { ventana: "mes", fecha: "2026-08-20" }, new Date("2026-09-15T00:00:00Z"));
  assert.equal(r.actual.porcentaje, 100);
  assert.equal(r.anterior.porcentaje, 50);
  assert.equal(r.deltaPuntos, 50);
});

test("compararConPeriodoAnterior: delta negativo cuando empeora", () => {
  const instances = [mensual(7, true), mensual(8, false)];
  const r = compararConPeriodoAnterior(instances, { ventana: "mes", fecha: "2026-08-20" }, new Date("2026-09-15T00:00:00Z"));
  assert.equal(r.deltaPuntos, -100);
});

test("compararConPeriodoAnterior: sin instancias resueltas en alguno de los dos periodos, el delta es null y no cero", () => {
  const soloAgosto = [mensual(8, true)];
  const r = compararConPeriodoAnterior(soloAgosto, { ventana: "mes", fecha: "2026-08-20" }, new Date("2026-09-15T00:00:00Z"));
  assert.equal(r.actual.porcentaje, 100);
  assert.equal(r.anterior.porcentaje, null);
  assert.equal(r.deltaPuntos, null, "un periodo sin datos no debe leerse como una caida a 0");
});

test("serieDePeriodos: devuelve `cantidad` periodos terminando en el de la fecha ancla", () => {
  const instances = [mensual(6, true), mensual(7, false), mensual(8, true)];
  const serie = serieDePeriodos(instances, { ventana: "mes", fecha: "2026-08-20", cantidad: 3 }, new Date("2026-09-15T00:00:00Z"));
  assert.equal(serie.length, 3);
  assert.deepEqual(serie.map((p) => p.ancla), ["2026-06-01", "2026-07-01", "2026-08-01"]);
  assert.deepEqual(serie.map((p) => p.porcentaje), [100, 0, 100]);
});

test("serieDePeriodos: un periodo sin instancias da porcentaje null (hueco en el sparkline, no un cero)", () => {
  const serie = serieDePeriodos([mensual(8, true)], { ventana: "mes", fecha: "2026-08-20", cantidad: 2 }, new Date("2026-09-15T00:00:00Z"));
  assert.deepEqual(serie.map((p) => p.porcentaje), [null, 100]);
});

test("serieDePeriodos: la cantidad por defecto es 12", () => {
  const serie = serieDePeriodos([mensual(8, true)], { ventana: "mes", fecha: "2026-08-20" }, new Date("2026-09-15T00:00:00Z"));
  assert.equal(serie.length, 12);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Esperado: FAIL con `compararConPeriodoAnterior is not defined`.

- [ ] **Step 3: Implementar**

Agregar en `panel/js/metrics.js`, después de `desplazarAncla`:

```js
// Cumplimiento de un periodo puntual, identificado por su fecha ancla. Helper interno de las
// dos funciones de abajo: arma las opciones que espera filtrarPorVentana desde una sola fecha.
function cumplimientoDeAncla(instances, ventana, ancla, now) {
  return calcularCumplimiento(
    filtrarPorVentana(instances, { ventana, fecha: ancla, ...anioMesDe(ancla) }),
    now,
  );
}

// Compara el periodo de `fecha` contra el inmediatamente anterior de la misma ventana.
//
// deltaPuntos queda en null si CUALQUIERA de los dos periodos no tiene instancias resueltas:
// un periodo sin datos no es una caida a 0, y mostrarlo como -100 seria mentir sobre el
// desempeño (el caso real: los primeros meses de una empresa recien cargada).
export function compararConPeriodoAnterior(instances, { ventana, fecha }, now = new Date()) {
  const actual = cumplimientoDeAncla(instances, ventana, fecha, now);
  const anterior = cumplimientoDeAncla(instances, ventana, desplazarAncla(fecha, ventana, -1), now);
  const deltaPuntos = actual.porcentaje === null || anterior.porcentaje === null
    ? null
    : actual.porcentaje - anterior.porcentaje;
  return { actual, anterior, deltaPuntos };
}

// Los ultimos `cantidad` periodos de la ventana, del mas viejo al mas nuevo (el ultimo es el
// de `fecha`). Alimenta el sparkline del KPI: porcentaje null = hueco, no cero.
export function serieDePeriodos(instances, { ventana, fecha, cantidad = 12 }, now = new Date()) {
  const anclas = [];
  let ancla = fecha;
  for (let i = 0; i < cantidad; i++) {
    anclas.unshift(ancla);
    ancla = desplazarAncla(ancla, ventana, -1);
  }
  return anclas.map((a) => ({ ancla: a, ...cumplimientoDeAncla(instances, ventana, a, now) }));
}
```

**Nota de normalización:** `serieDePeriodos` con `ventana: "mes"` y `fecha: "2026-08-20"` devuelve anclas del día 1 (`"2026-08-01"`) para los períodos anteriores porque `desplazarAncla` normaliza al día 1, pero el **último** elemento conserva la fecha original. El test de arriba espera `"2026-08-01"` como último elemento, así que hay que normalizar el ancla inicial: reemplazar la línea `let ancla = fecha;` por:

```js
  // Normaliza el ancla inicial al inicio del periodo para que toda la serie sea homogenea
  // (si no, el ultimo elemento traeria la fecha exacta y los anteriores el dia 1).
  let ancla = desplazarAncla(desplazarAncla(fecha, ventana, -1), ventana, 1);
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 278 tests.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): comparativa contra el periodo anterior y serie de periodos"
```

---

### Task 11: `metrics.js` — agregados de la vista Ejecutiva

**Files:**
- Modify: `panel/js/metrics.js`
- Modify: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `estadoPeriodo`, `diasAtraso`, `calcularCumplimiento` (ya existen); `filtrarPorVentana`, `compararConPeriodoAnterior` (Tasks 7, 10).
- Produces:
  - `requiereAtencion(instances, { limite?, minEsperadas? }, now?) -> Array<{ sucursal, empresa, cod, nombre, sector_lista, vencidasAbiertas, maxDiasAtraso, esperadas, cumplidas, porcentaje }>`
  - `rankingEmpresasConDelta(instances, { ventana, fecha }, now?) -> Array<{ empresa, esperadas, cumplidas, porcentaje, deltaPuntos }>` ordenado por porcentaje descendente.

- [ ] **Step 1: Escribir los tests que fallan**

```js
function inst(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 1, nombre: "Tarea 1",
    frecuencia: "Mensual", area: "A1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "open", status: "pendiente", date_closed: null,
    ...over,
  };
}
const AHORA = new Date("2026-09-20T00:00:00Z");

test("requiereAtencion: prioriza los grupos con vencidas sin cerrar, ordenados por dias de atraso", () => {
  const instances = [
    inst({ cod: 1, sucursal: "S1", due_date: "2026-08-31T00:00:00Z" }),  // 20 dias de atraso
    inst({ cod: 2, sucursal: "S2", due_date: "2026-07-01T00:00:00Z" }),  // 81 dias de atraso
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA);
  assert.deepEqual(r.map((x) => x.cod), [2, 1], "primero el mas atrasado");
  assert.equal(r[0].maxDiasAtraso, 81);
  assert.equal(r[0].vencidasAbiertas, 1);
});

test("requiereAtencion: agrupa por sucursal y codigo, no por instancia", () => {
  const instances = [
    inst({ cod: 1, sucursal: "S1", periodo: "Julio", due_date: "2026-07-31T00:00:00Z" }),
    inst({ cod: 1, sucursal: "S1", periodo: "Agosto", due_date: "2026-08-31T00:00:00Z" }),
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA);
  assert.equal(r.length, 1, "dos periodos de la misma tarea y sucursal son una sola fila");
  assert.equal(r[0].vencidasAbiertas, 2);
  assert.equal(r[0].maxDiasAtraso, 51);
});

test("requiereAtencion: los grupos sin vencidas entran despues, por peor porcentaje", () => {
  const cerrada = (over) => inst({ status_type: "closed", status: "ejecutado", date_closed: "2026-08-10T00:00:00Z", ...over });
  const instances = [
    // S2/cod 2: 100% -- no deberia aparecer antes que S3
    cerrada({ cod: 2, sucursal: "S2" }), cerrada({ cod: 2, sucursal: "S2", periodo: "b" }),
    // S3/cod 3: 50%
    cerrada({ cod: 3, sucursal: "S3" }),
    inst({ cod: 3, sucursal: "S3", status_type: "done", status: "no ejecutado", due_date: "2026-08-31T00:00:00Z" }),
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 2 }, AHORA);
  assert.equal(r[0].sucursal, "S3");
  assert.equal(r[0].porcentaje, 50);
});

test("requiereAtencion: ignora los grupos con menos de minEsperadas cuando no tienen vencidas", () => {
  const cerrada = inst({ status_type: "closed", status: "ejecutado", date_closed: "2026-08-10T00:00:00Z" });
  assert.equal(requiereAtencion([cerrada], { limite: 10, minEsperadas: 3 }, AHORA).length, 0);
});

test("requiereAtencion: respeta el limite", () => {
  const instances = Array.from({ length: 25 }, (_, i) => inst({ cod: i + 1, sucursal: `S${i}` }));
  assert.equal(requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA).length, 10);
});

test("rankingEmpresasConDelta: una fila por empresa, ordenada por porcentaje descendente, con su delta", () => {
  const cerrada = (empresa, mes) => inst({
    empresa, start_date: `2026-${String(mes).padStart(2, "0")}-01T00:00:00Z`,
    due_date: `2026-${String(mes).padStart(2, "0")}-28T00:00:00Z`,
    status_type: "closed", status: "ejecutado", date_closed: `2026-${String(mes).padStart(2, "0")}-05T00:00:00Z`,
  });
  const abierta = (empresa, mes) => inst({
    empresa, start_date: `2026-${String(mes).padStart(2, "0")}-01T00:00:00Z`,
    due_date: `2026-${String(mes).padStart(2, "0")}-28T00:00:00Z`,
  });
  const instances = [
    cerrada("A", 8), cerrada("A", 7), abierta("A", 7),   // A: agosto 100%, julio 50% -> +50
    abierta("B", 8), cerrada("B", 7),                     // B: agosto 0%, julio 100% -> -100
  ];
  const r = rankingEmpresasConDelta(instances, { ventana: "mes", fecha: "2026-08-01" }, AHORA);
  assert.deepEqual(r.map((x) => x.empresa), ["A", "B"]);
  assert.equal(r[0].porcentaje, 100);
  assert.equal(r[0].deltaPuntos, 50);
  assert.equal(r[1].porcentaje, 0);
  assert.equal(r[1].deltaPuntos, -100);
});

test("rankingEmpresasConDelta: una empresa sin datos en el periodo anterior tiene delta null", () => {
  const instances = [inst({
    empresa: "C", status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z",
  })];
  const r = rankingEmpresasConDelta(instances, { ventana: "mes", fecha: "2026-08-01" }, AHORA);
  assert.equal(r[0].deltaPuntos, null);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Esperado: FAIL con `requiereAtencion is not defined`.

- [ ] **Step 3: Implementar**

Agregar en `panel/js/metrics.js`:

```js
// Top de pares (sucursal, tarea) que merecen atencion, para la vista Ejecutiva.
//
// Dos niveles a proposito, en este orden:
//   1. Grupos CON instancias vencidas y sin cerrar, ordenados por el mayor atraso -- es lo
//      accionable hoy: alguien tiene que ejecutar esa tarea.
//   2. Grupos sin vencidas pero con peor % historico, solo si tienen al menos `minEsperadas`
//      instancias resueltas -- sin ese piso, cualquier tarea con una sola instancia fallada
//      aparece como 0% y desplaza problemas sistematicos reales.
export function requiereAtencion(instances, { limite = 10, minEsperadas = 3 } = {}, now = new Date()) {
  const grupos = new Map();
  for (const i of instances) {
    const clave = `${i.empresa}::${i.sucursal}::${i.cod}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(i);
  }

  const filas = Array.from(grupos.values()).map((grupo) => {
    const vencidas = grupo.filter((i) => estadoPeriodo(i, now) === "vencida_abierta");
    const atrasos = vencidas.map((i) => diasAtraso(i, now)).filter((d) => d !== null);
    return {
      empresa: grupo[0].empresa,
      sucursal: grupo[0].sucursal,
      sector_lista: grupo[0].sector_lista,
      cod: grupo[0].cod,
      nombre: grupo[0].nombre,
      vencidasAbiertas: vencidas.length,
      maxDiasAtraso: atrasos.length === 0 ? null : Math.max(...atrasos),
      ...calcularCumplimiento(grupo, now),
    };
  });

  const conVencidas = filas
    .filter((f) => f.vencidasAbiertas > 0)
    .sort((a, b) => (b.maxDiasAtraso ?? 0) - (a.maxDiasAtraso ?? 0));

  const sinVencidas = filas
    .filter((f) => f.vencidasAbiertas === 0 && f.esperadas >= minEsperadas && f.porcentaje !== null)
    .sort((a, b) => a.porcentaje - b.porcentaje);

  return [...conVencidas, ...sinVencidas].slice(0, limite);
}

// Ranking comparativo de empresas con su delta contra el periodo anterior.
//
// Recibe el dataset SIN filtrar por empresa a proposito: la vista Ejecutiva compara empresas
// entre si, asi que aplicarle el filtro global de empresa la dejaria con una sola fila. Es la
// misma asimetria (y por la misma razon) que el modo "Por Empresa" de la pestaña Evolucion.
export function rankingEmpresasConDelta(instances, { ventana, fecha }, now = new Date()) {
  const porEmpresa = new Map();
  for (const i of instances) {
    if (!porEmpresa.has(i.empresa)) porEmpresa.set(i.empresa, []);
    porEmpresa.get(i.empresa).push(i);
  }
  return Array.from(porEmpresa.entries())
    .map(([empresa, grupo]) => {
      const { actual, deltaPuntos } = compararConPeriodoAnterior(grupo, { ventana, fecha }, now);
      return { empresa, ...actual, deltaPuntos };
    })
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 285 tests.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): agregados de la vista ejecutiva (atencion y ranking de empresas)"
```

---

### Task 12: `charts.js` — sparkline, indicador de delta y barra apilada

**Files:**
- Modify: `panel/js/charts.js`
- Modify: `panel/js/charts.test.js`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: `escapeHtml`, `anchoBarraPct` (ya en `charts.js`).
- Produces:
  - `indicadorDeltaHTML({ deltaPuntos }) -> string` (cadena vacía si `deltaPuntos` es `null`)
  - `sparklineSVG({ serie, ancho?, alto? }) -> string`
  - `barraApiladaHTML({ segmentos }) -> string` con `segmentos: Array<{ clase, valor, etiqueta }>`

- [ ] **Step 1: Escribir los tests que fallan**

Agregar a `panel/js/charts.test.js` (y sumar los tres nombres al import):

```js
test("indicadorDeltaHTML: una subida muestra signo, valor y la palabra en el texto (no solo color)", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: 12 });
  assert.match(html, /delta-sube/);
  assert.match(html, /\+12/);
  assert.match(html, /pts/);
  assert.match(html, /vs\. período anterior/);
});

test("indicadorDeltaHTML: una bajada usa la clase de caida y el signo negativo", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: -7 });
  assert.match(html, /delta-baja/);
  assert.match(html, /-7/);
});

test("indicadorDeltaHTML: delta cero se marca como estable, no como subida", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: 0 });
  assert.match(html, /delta-estable/);
  assert.match(html, /Sin cambio/);
});

test("indicadorDeltaHTML: sin delta no renderiza nada (no un cero enganoso)", () => {
  assert.equal(indicadorDeltaHTML({ deltaPuntos: null }), "");
});

test("sparklineSVG: un punto por periodo con porcentaje, escala fija 0-100", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 0 }, { porcentaje: 50 }, { porcentaje: 100 }], ancho: 100, alto: 20 });
  assert.match(html, /<svg/);
  assert.match(html, /viewBox="0 0 100 20"/);
  // 0% abajo (y=20), 100% arriba (y=0)
  assert.match(html, /points="0,20 50,10 100,0"/);
});

test("sparklineSVG: los periodos sin datos se saltean en vez de dibujarse como cero", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 100 }, { porcentaje: null }, { porcentaje: 100 }], ancho: 100, alto: 20 });
  assert.match(html, /points="0,0 100,0"/);
});

test("sparklineSVG: una serie sin ningun dato no dibuja polilinea", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: null }] });
  assert.doesNotMatch(html, /<polyline/);
});

test("barraApiladaHTML: el ancho de cada segmento es su proporcion del total", () => {
  const html = barraApiladaHTML({ segmentos: [
    { clase: "cumplida_a_tiempo", valor: 30, etiqueta: "A tiempo" },
    { clase: "vencida_abierta", valor: 10, etiqueta: "Vencidas" },
  ] });
  assert.match(html, /width: 75%/);
  assert.match(html, /width: 25%/);
  assert.match(html, /A tiempo/);
});

test("barraApiladaHTML: total cero muestra el estado vacio y no divide por cero", () => {
  const html = barraApiladaHTML({ segmentos: [{ clase: "en_plazo", valor: 0, etiqueta: "En plazo" }] });
  assert.doesNotMatch(html, /NaN/);
  assert.match(html, /Sin datos aún/);
});

test("barraApiladaHTML: la etiqueta de un segmento se escapa", () => {
  const html = barraApiladaHTML({ segmentos: [{ clase: "en_plazo", valor: 1, etiqueta: '<b>x</b>' }] });
  assert.match(html, /&lt;b&gt;/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/charts.test.js`
Esperado: FAIL con `indicadorDeltaHTML is not defined`.

- [ ] **Step 3: Implementar**

Agregar en `panel/js/charts.js`:

```js
// Indicador de variacion contra el periodo anterior.
//
// El signo y la palabra van en el TEXTO, no solo en el color: el panel se imprime en blanco y
// negro para reuniones, y un lector de pantalla no anuncia clases CSS.
export function indicadorDeltaHTML({ deltaPuntos }) {
  if (deltaPuntos === null || deltaPuntos === undefined) return "";
  const clase = deltaPuntos > 0 ? "delta-sube" : deltaPuntos < 0 ? "delta-baja" : "delta-estable";
  const flecha = deltaPuntos > 0 ? "▲" : deltaPuntos < 0 ? "▼" : "=";
  const texto = deltaPuntos === 0
    ? "Sin cambio vs. período anterior"
    : `${deltaPuntos > 0 ? "+" : ""}${deltaPuntos} pts vs. período anterior`;
  return `<span class="delta ${clase}"><span aria-hidden="true">${flecha}</span> ${texto}</span>`;
}

// Sparkline de porcentajes. Escala vertical FIJA 0-100 a proposito: una escala automatica
// exageraria visualmente una variacion de 2 puntos y mentiria sobre la magnitud del cambio.
// Los periodos sin datos (porcentaje null) se saltean -- dibujarlos como 0 inventaria una caida.
export function sparklineSVG({ serie, ancho = 120, alto = 32 }) {
  const paso = serie.length > 1 ? ancho / (serie.length - 1) : 0;
  const puntos = serie
    .map((p, i) => (p.porcentaje === null || p.porcentaje === undefined
      ? null
      : `${Math.round(i * paso)},${Math.round(alto - (anchoBarraPct(p.porcentaje) / 100) * alto)}`))
    .filter(Boolean);

  const linea = puntos.length >= 2 ? `<polyline class="sparkline-linea" points="${puntos.join(" ")}" />` : "";
  const ultimo = puntos.length > 0 ? puntos[puntos.length - 1].split(",") : null;
  const marca = ultimo ? `<circle class="sparkline-punto" cx="${ultimo[0]}" cy="${ultimo[1]}" r="2.5" />` : "";
  const etiqueta = puntos.length === 0
    ? "Sin datos para la tendencia"
    : `Tendencia de los últimos ${serie.length} períodos`;

  return `<svg class="sparkline" viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="${etiqueta}">${linea}${marca}</svg>`;
}

// Barra apilada de una sola fila. Reusa las clases badge-* que ya existen para los estados.
export function barraApiladaHTML({ segmentos }) {
  const total = segmentos.reduce((suma, s) => suma + s.valor, 0);
  if (total === 0) return `<p class="estado-vacio">Sin datos aún</p>`;
  const tramos = segmentos
    .filter((s) => s.valor > 0)
    .map((s) => `<div class="apilada-tramo apilada-${s.clase}" style="width: ${(s.valor / total) * 100}%" data-tooltip="${escapeHtml(`${s.etiqueta}: ${s.valor}`)}"></div>`)
    .join("");
  const leyenda = segmentos
    .map((s) => `<span class="apilada-leyenda-item"><span class="punto-estado punto-${s.clase}"></span>${escapeHtml(s.etiqueta)}: <strong>${s.valor}</strong></span>`)
    .join("");
  return `<div class="apilada" role="img" aria-label="Distribución de estados sobre ${total} instancias">${tramos}</div>
    <div class="apilada-leyenda">${leyenda}</div>`;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 295 tests.

- [ ] **Step 5: Estilar los tres componentes**

Agregar a `panel/styles.css`:

```css
.delta { display: inline-flex; align-items: center; gap: 4px; font-size: 0.85rem; font-weight: 600; font-variant-numeric: tabular-nums; }
.delta-sube { color: var(--color-alto); }
.delta-baja { color: var(--color-bajo); }
.delta-estable { color: var(--color-texto-secundario); }

.sparkline { width: 120px; height: 32px; overflow: visible; }
.sparkline-linea { fill: none; stroke: var(--color-acento); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.sparkline-punto { fill: var(--color-acento); }

.apilada { display: flex; height: 14px; border-radius: 999px; overflow: hidden; background: var(--color-borde); }
.apilada-tramo { height: 100%; transition: width var(--dur-media) var(--ease-entra); }
.apilada-cumplida_a_tiempo { background: var(--color-alto); }
.apilada-cumplida_tarde { background: var(--color-medio); }
.apilada-en_plazo { background: var(--color-acento-hover); }
.apilada-vencida_abierta { background: var(--color-bajo); }
.apilada-leyenda { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 8px; font-size: 0.85rem; color: var(--color-texto-secundario); }
.apilada-leyenda-item { display: inline-flex; align-items: center; gap: 4px; }
.punto-estado.punto-cumplida_a_tiempo { background: var(--color-alto); }
.punto-estado.punto-cumplida_tarde { background: var(--color-medio); }
.punto-estado.punto-en_plazo { background: var(--color-acento-hover); }
.punto-estado.punto-vencida_abierta { background: var(--color-bajo); }
```

- [ ] **Step 6: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js panel/styles.css
git commit -m "feat(panel): sparkline, indicador de delta y barra apilada"
```

---

## Fase 4 — Pestaña Ejecutivo (W4)

### Task 13: `ejecutivo.js` — composición de la vista Ejecutiva

**Files:**
- Modify: `panel/js/ejecutivo.js` (reemplaza el stub de la Task 5)
- Create: `panel/js/ejecutivo.test.js`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: `filtrarPorVentana`, `filtrarPorVentanaSinFrecuencia`, `compararConPeriodoAnterior`, `serieDePeriodos`, `requiereAtencion`, `rankingEmpresasConDelta`, `resumenEstados`, `anomaliasDe`, `tareasBajaFrecuencia`, `clasificar` (`metrics.js`); `donutSVG`, `sparklineSVG`, `indicadorDeltaHTML`, `barraApiladaHTML`, `barraHorizontalHTML`, `escapeHtml` (`charts.js`).
- Produces: `renderEjecutivo(container, instances, { ventana, anio, mes, fecha, todasLasInstancias, now? })`. Solo escribe `container.innerHTML`. Los elementos clickeables emiten `data-filtro-campo` / `data-filtro-valor` / `data-filtro-tab`, que el handler delegado de `app.js` ya sabe interpretar.

- [ ] **Step 1: Escribir los tests que fallan**

```js
// panel/js/ejecutivo.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderEjecutivo } from "./ejecutivo.js";

const AHORA = new Date("2026-09-20T00:00:00Z");
const OPCIONES = { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01", now: AHORA };

function instanciaBase(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC1", cod: 1, nombre: "Control de caja",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "open", status: "pendiente", date_closed: null,
    criterios: [], comentario: "",
    ...over,
  };
}
const cerrada = (over) => instanciaBase({ status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z", ...over });

test("renderEjecutivo: el KPI muestra el porcentaje del periodo y el detalle de instancias", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 }), instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="donut"/);
  assert.match(container.innerHTML, /50%/);
  assert.match(container.innerHTML, /1 de 2 instancias cumplidas/);
});

test("renderEjecutivo: sin instancias muestra 'Sin datos aún' y no rompe", () => {
  const container = {};
  renderEjecutivo(container, [], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Sin datos aún/);
  assert.doesNotMatch(container.innerHTML, /NaN/);
});

test("renderEjecutivo: las cuatro tarjetas de estado son clickeables y llevan a su pestaña con filtro", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose"/);
  assert.match(container.innerHTML, /data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde"/);
  assert.match(container.innerHTML, /data-filtro-tab="anomalias"/);
});

test("renderEjecutivo: la tarjeta de anomalias cuenta los criterios tildados distintos de 'Sin anomalías'", () => {
  const conAnomalia = cerrada({
    cod: 3,
    criterios: [{ criterio: "Faltante", evidencia: 5, resuelto: true }, { criterio: "Sin anomalías", evidencia: null, resuelto: false }],
  });
  const container = {};
  renderEjecutivo(container, [conAnomalia], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>[\s\S]*?Anomalías/);
});

test("renderEjecutivo: el ranking de empresas usa el dataset completo, no el filtrado", () => {
  const container = {};
  const filtradas = [cerrada({ empresa: "E1" })];
  const todas = [cerrada({ empresa: "E1" }), instanciaBase({ empresa: "E2", cod: 9 })];
  renderEjecutivo(container, filtradas, { ...OPCIONES, todasLasInstancias: todas });
  assert.match(container.innerHTML, /id="ejec-empresa-E1"/);
  assert.match(container.innerHTML, /id="ejec-empresa-E2"/, "E2 debe aparecer aunque no este en las filtradas");
});

test("renderEjecutivo: 'Requiere atención' lista la tarea vencida con sus dias de atraso", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 7, nombre: "Arqueo diario", due_date: "2026-08-31T00:00:00Z" })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Arqueo diario/);
  assert.match(container.innerHTML, /20 d/);
});

test("renderEjecutivo: 'Requiere atención' vacio muestra un mensaje positivo, no una tabla vacia", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /No hay tareas que requieran atención/);
});

test("renderEjecutivo: la distribucion de estados suma las cuatro categorias", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 }), instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="apilada"/);
  assert.match(container.innerHTML, /Cumplidas a tiempo/);
  assert.match(container.innerHTML, /Vencidas sin cerrar/);
});

test("renderEjecutivo: el nombre de tarea con caracteres HTML se escapa", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 4, nombre: 'Control <b>"raro"</b> & cia' })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /&lt;b&gt;/);
  assert.doesNotMatch(container.innerHTML, /<b>"raro"<\/b>/);
});

test("renderEjecutivo: incluye el sparkline de tendencia", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="sparkline"/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/ejecutivo.test.js`
Esperado: FAIL — el stub de la Task 5 solo escribe "En construcción".

- [ ] **Step 3: Implementar**

Reemplazar `panel/js/ejecutivo.js` completo por:

```js
// panel/js/ejecutivo.js
// Pestaña Ejecutivo: el estado del periodo en cinco bloques, pensada para responder "como
// venimos" de un vistazo. Vive aparte de render.js, que ya concentra los otros cinco renders.
//
// Igual que el resto de los renders del panel, esta funcion SOLO escribe container.innerHTML
// (nunca toca document) -- por eso se puede testear con `const container = {}` sin jsdom.
import {
  filtrarPorVentana, filtrarPorVentanaSinFrecuencia, compararConPeriodoAnterior, serieDePeriodos,
  requiereAtencion, rankingEmpresasConDelta, resumenEstados, anomaliasDe, tareasBajaFrecuencia,
  clasificar,
} from "./metrics.js";
import {
  donutSVG, sparklineSVG, indicadorDeltaHTML, barraApiladaHTML, barraHorizontalHTML, escapeHtml,
} from "./charts.js";

const ETIQUETAS_ESTADO = {
  cumplida_a_tiempo: "Cumplidas a tiempo",
  cumplida_tarde: "Cumplidas con atraso",
  en_plazo: "En plazo",
  vencida_abierta: "Vencidas sin cerrar",
};

function tileHTML({ valor, etiqueta, detalle, clase, filtroCampo, filtroValor, filtroTab }) {
  const clickable = filtroCampo
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapeHtml(filtroValor)}" data-filtro-tab="${filtroTab}"`
    : "";
  return `<div class="card tile tile-${clase}${filtroCampo ? " tile-clickeable" : ""}"${clickable}>
    <span class="tile-valor">${valor}</span>
    <span class="tile-etiqueta">${escapeHtml(etiqueta)}</span>
    ${detalle ? `<span class="tile-detalle">${escapeHtml(detalle)}</span>` : ""}
  </div>`;
}

function filaAtencionHTML(f) {
  const atraso = f.maxDiasAtraso === null
    ? `${f.porcentaje}% de cumplimiento`
    : `${f.vencidasAbiertas} vencida${f.vencidasAbiertas === 1 ? "" : "s"} · ${f.maxDiasAtraso} d de atraso`;
  return `<tr class="fila-atencion" role="button" tabindex="0" data-filtro-campo="cod" data-filtro-valor="${f.cod}" data-filtro-tab="desglose">
    <td>${escapeHtml(f.empresa)}</td>
    <td>${escapeHtml(f.sucursal)}</td>
    <td>Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td class="${f.maxDiasAtraso === null ? "badge-medio" : "badge-bajo"}">${escapeHtml(atraso)}</td>
  </tr>`;
}

export function renderEjecutivo(container, instances, {
  ventana, anio, mes, fecha, todasLasInstancias = [], now = new Date(),
}) {
  const opcionesVentana = { ventana, anio, mes, fecha };
  const delPeriodo = filtrarPorVentana(instances, opcionesVentana);
  const { actual, deltaPuntos } = compararConPeriodoAnterior(instances, { ventana, fecha }, now);
  const serie = serieDePeriodos(instances, { ventana, fecha, cantidad: 12 }, now);
  const estados = resumenEstados(delPeriodo, now);
  const anomalias = anomaliasDe(filtrarPorVentanaSinFrecuencia(instances, opcionesVentana));
  const bajaEnRiesgo = tareasBajaFrecuencia(instances, ventana, now)
    .flatMap((t) => t.sucursales)
    .filter((s) => s.estado === "vencida").length;
  const atencion = requiereAtencion(instances, { limite: 10 }, now);
  const ranking = rankingEmpresasConDelta(todasLasInstancias, { ventana, fecha }, now);

  container.innerHTML = `
    <div class="ejec-hero card">
      <div class="ejec-hero-kpi">
        ${donutSVG({ porcentaje: actual.porcentaje, clasificacion: clasificar(actual.porcentaje) })}
        <div class="ejec-hero-texto">
          <p class="kpi-detalle">${actual.porcentaje === null ? "Sin datos aún" : `${actual.cumplidas} de ${actual.esperadas} instancias cumplidas`}</p>
          ${indicadorDeltaHTML({ deltaPuntos })}
        </div>
      </div>
      <div class="ejec-hero-tendencia">
        ${sparklineSVG({ serie, ancho: 200, alto: 48 })}
        <span class="ejec-hero-tendencia-pie">Últimos ${serie.length} períodos</span>
      </div>
    </div>

    <div class="tiles">
      ${tileHTML({
        valor: estados.vencida_abierta, etiqueta: "Vencidas sin cerrar", clase: "bajo",
        filtroCampo: "estadoPeriodo", filtroValor: "vencida_abierta", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: estados.cumplida_tarde, etiqueta: "Cumplidas con atraso", clase: "medio",
        filtroCampo: "estadoPeriodo", filtroValor: "cumplida_tarde", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: anomalias.length, etiqueta: "Anomalías del período", clase: "destaque",
        filtroCampo: "periodoActual", filtroValor: "todas", filtroTab: "anomalias",
      })}
      ${tileHTML({
        valor: bajaEnRiesgo, etiqueta: "Baja frecuencia vencida", clase: "medio",
        detalle: "Trimestral, cuatrimestral, semestral y anual",
      })}
    </div>

    <h2>Distribución de estados</h2>
    ${barraApiladaHTML({ segmentos: [
      { clase: "cumplida_a_tiempo", valor: estados.cumplida_a_tiempo, etiqueta: ETIQUETAS_ESTADO.cumplida_a_tiempo },
      { clase: "cumplida_tarde", valor: estados.cumplida_tarde, etiqueta: ETIQUETAS_ESTADO.cumplida_tarde },
      { clase: "en_plazo", valor: estados.en_plazo, etiqueta: ETIQUETAS_ESTADO.en_plazo },
      { clase: "vencida_abierta", valor: estados.vencida_abierta, etiqueta: ETIQUETAS_ESTADO.vencida_abierta },
    ] })}

    <h2>Cumplimiento por empresa</h2>
    <p class="ejec-nota">Compara todas las empresas entre sí: no aplica el filtro de empresa ni de sucursal.</p>
    <div class="grafico-barras">
      ${ranking.length === 0 ? `<p class="estado-vacio">Sin datos aún</p>` : ranking.map((r, idx) => `
        <div class="ejec-fila-empresa">
          ${barraHorizontalHTML({
            id: `ejec-empresa-${r.empresa}`,
            label: r.empresa,
            porcentaje: r.porcentaje,
            color: clasificar(r.porcentaje),
            filtroCampo: "empresa",
            filtroValor: r.empresa,
            tooltip: r.porcentaje === null ? "Sin datos aún" : `${r.cumplidas} de ${r.esperadas} instancias cumplidas`,
            indice: idx,
          })}
          ${indicadorDeltaHTML({ deltaPuntos: r.deltaPuntos })}
        </div>`).join("")}
    </div>

    <h2>Requiere atención</h2>
    ${atencion.length === 0 ? `<p class="estado-vacio">No hay tareas que requieran atención en esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        <th scope="col">Empresa</th><th scope="col">Sucursal</th><th scope="col">Tarea</th><th scope="col">Situación</th>
      </tr></thead><tbody>
        ${atencion.map(filaAtencionHTML).join("")}
      </tbody></table></div>`}
  `;
}
```

Los cuatro conteos de las tiles salen todos de `resumenEstados(delPeriodo, now)`, que ya devuelve un bucket por cada valor de `estadoPeriodo` — no hace falta recorrer las instancias por separado para cada tarjeta.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/ejecutivo.test.js`
Esperado: PASS, 10 tests.

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 305 tests.

- [ ] **Step 5: Estilar la vista**

Agregar a `panel/styles.css`:

```css
.ejec-hero {
  display: flex; align-items: center; justify-content: space-between; gap: 32px;
  flex-wrap: wrap; margin-bottom: 16px;
}
.ejec-hero-kpi { display: flex; align-items: center; gap: 24px; }
.ejec-hero-texto { display: flex; flex-direction: column; gap: 6px; }
.ejec-hero-tendencia { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
.ejec-hero-tendencia .sparkline { width: 200px; height: 48px; }
.ejec-hero-tendencia-pie { font-size: 0.8rem; color: var(--color-texto-secundario); }

.tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; }
.tile { display: flex; flex-direction: column; gap: 2px; }
.tile-valor { font-size: 1.8rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.tile-etiqueta { font-size: 0.9rem; font-weight: 600; }
.tile-detalle { font-size: 0.75rem; color: var(--color-texto-secundario); }
.tile-bajo .tile-valor { color: var(--color-bajo); }
.tile-medio .tile-valor { color: var(--color-medio); }
.tile-destaque .tile-valor { color: var(--color-destaque); }
.tile-clickeable { cursor: pointer; transition: box-shadow var(--dur-rapida) var(--ease-entra), transform var(--dur-rapida) var(--ease-entra); }
.tile-clickeable:hover { box-shadow: var(--sombra-hover); transform: translateY(-2px); }
.tile-clickeable:active { transform: scale(0.98); }

.ejec-nota { font-size: 0.8rem; color: var(--color-texto-secundario); margin: 0 0 8px; }
.ejec-fila-empresa { display: flex; align-items: center; gap: 12px; }
.ejec-fila-empresa .barra-fila { flex: 1; }
.fila-atencion { cursor: pointer; }
.fila-atencion:hover { background: var(--color-bg); }

@media (max-width: 1100px) { .tiles { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 640px) {
  .tiles { grid-template-columns: 1fr; }
  .ejec-hero { flex-direction: column; align-items: stretch; }
  .ejec-hero-tendencia { align-items: flex-start; }
}
```

- [ ] **Step 6: Commit**

```bash
git add panel/js/ejecutivo.js panel/js/ejecutivo.test.js panel/styles.css
git commit -m "feat(panel): pestaña Ejecutivo con KPI, deltas, tiles y requiere atencion"
```

---

### Task 14: Cablear la pestaña Ejecutivo y el filtro de anomalías del período

**Files:**
- Modify: `panel/index.html` (nav de pestañas + sección)
- Modify: `panel/js/app.js` (handler de filtro)
- Modify: `panel/js/render.js` (`renderAnomalias`: aceptar el filtro `periodoActual`)

**Interfaces:**
- Consumes: `renderEjecutivo` (Task 13), `TABS` (Task 2).
- Produces: la pestaña `ejecutivo` navegable y por defecto. El tile de anomalías emite `data-filtro-campo="periodoActual"`, que `renderAnomalias` interpreta como "sin filtro extra, solo cambiar de pestaña".

- [ ] **Step 1: Agregar la pestaña al HTML**

En `panel/index.html`, en `<nav id="tabs">`, agregar como **primer** botón y quitar la clase `tab-active` de Resumen:

```html
      <button data-tab="ejecutivo" class="tab-active">Ejecutivo</button>
      <button data-tab="resumen">Resumen</button>
```

Y en `<div id="main-contenido">`, agregar como primera sección (y poner `hidden` en `tab-resumen`):

```html
        <section id="tab-ejecutivo" class="tab-panel"></section>
        <section id="tab-resumen" class="tab-panel" hidden></section>
```

- [ ] **Step 2: Hacer que el filtro `periodoActual` no filtre nada en Anomalías**

El tile de anomalías solo tiene que llevar al usuario a la pestaña Anomalías del período activo, sin acotar por ningún campo. Sin esto, `renderAnomalias` intentaría filtrar por un campo `periodoActual` que no existe en las instancias y mostraría cero filas.

En `panel/js/render.js`, dentro de `renderAnomalias`, antes de `let anomalias = aplicarFiltros(anomaliasBase, filtros);`:

```js
  // "periodoActual" es un pseudo-filtro que solo sirve para navegar hasta aca desde la vista
  // Ejecutiva: el recorte por periodo ya lo hizo filtrarPorVentanaSinFrecuencia arriba, asi que
  // no debe llegar a aplicarFiltros (ningun campo de la instancia se llama asi -> cero filas).
  const filtrosReales = filtros.filter((f) => f.campo !== "periodoActual");
```

Y reemplazar los tres usos de `filtros` que alimentan datos (`aplicarFiltros(anomaliasBase, filtros)` y los dos dentro de `graficoCruzado`) por `filtrosReales`. El bloque de chips visibles sigue usando `filtros`, pero filtrando el pseudo-filtro:

```js
    ${filtrosReales.length > 0 ? `<div class="chips-filtro-activos">${filtrosReales.map((f) => `
```

- [ ] **Step 3: Escribir el test del pseudo-filtro**

Agregar a `panel/js/render.test.js`:

```js
test("renderAnomalias: el pseudo-filtro periodoActual no acota las filas ni dibuja un chip", () => {
  const conAnomalia = instanciaBase({
    cod: 5, status_type: "closed", date_closed: "2026-07-02",
    criterios: [{ criterio: "Faltante", evidencia: 3, resuelto: true }],
  });
  const container = {};
  renderAnomalias(container, [conAnomalia], {
    ventana: "mes", anio: 2026, mes: 7,
    filtros: [{ campo: "periodoActual", valor: "todas" }], orden: null, busqueda: "",
  });
  assert.match(container.innerHTML, /Faltante/, "la anomalia debe seguir visible");
  assert.doesNotMatch(container.innerHTML, /chip-filtro-activo/, "no debe mostrar un chip para el pseudo-filtro");
});
```

Agregar `renderAnomalias` al import de `render.test.js` si no está.

- [ ] **Step 4: Correr los tests**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 306 tests.

- [ ] **Step 5: Verificación manual**

```bash
cd panel && npm run dev
```

1. Esperado: el panel abre en **Ejecutivo**, con el donut, el delta debajo, el sparkline a la derecha, cuatro tiles, la barra apilada, el ranking de empresas con su delta, y la tabla "Requiere atención".
2. Cambiar el filtro global de empresa a `NEOMARKET SA`. Esperado: el KPI y los tiles cambian, pero el **ranking de empresas sigue mostrando las cuatro** (es intencional: compara entre empresas).
3. Clickear el tile "Vencidas sin cerrar". Esperado: salta a Desglose con el chip `Vencida, sin cerrar`.
4. Clickear el tile "Anomalías del período". Esperado: salta a Anomalías **con filas**, sin ningún chip de filtro raro.
5. Clickear una fila de "Requiere atención". Esperado: salta a Desglose filtrado por ese código de tarea.
6. Navegar `‹` al mes anterior. Esperado: el delta se recalcula y el sparkline mueve su punto marcado.
7. Con teclado: Tab hasta un tile y apretar Enter. Esperado: navega igual que el click.

- [ ] **Step 6: Commit**

```bash
git add panel/index.html panel/js/app.js panel/js/render.js panel/js/render.test.js
git commit -m "feat(panel): pestaña Ejecutivo navegable y por defecto"
```

---

## Fase 5 — Rediseño visual (W5)

### Task 15: Escalas de token y contenedor de ancho máximo

Hoy `styles.css` mezcla tokens (`--espaciado: 8px`) con valores sueltos (`padding: 10px 16px`, `font-size: 1.1rem`, `gap: 24px`) y `main` no tiene tope de ancho: en un monitor de 27" las filas de tabla se estiran a más de 2000 px y se vuelven ilegibles al recorrer la vista con el ojo.

**Files:**
- Modify: `panel/styles.css`
- Modify: `panel/index.html` (envoltorio de contenido)

**Interfaces:**
- Consumes: nada.
- Produces: los tokens `--txt-xs|sm|base|lg|xl|2xl|3xl`, `--sp-1..--sp-8` y la clase `.contenedor`, usados por las tasks siguientes.

- [ ] **Step 1: Agregar las escalas al bloque `:root`**

En `panel/styles.css`, dentro de `:root`, después de `--espaciado: 8px;`:

```css
  /* Escala tipografica: reemplaza los rem sueltos repartidos por el archivo. */
  --txt-xs: 0.75rem;
  --txt-sm: 0.85rem;
  --txt-base: 1rem;
  --txt-lg: 1.15rem;
  --txt-xl: 1.4rem;
  --txt-2xl: 1.8rem;
  --txt-3xl: 2.4rem;

  /* Escala de espaciado derivada de --espaciado (8px). */
  --sp-1: calc(var(--espaciado) * 0.5);  /*  4px */
  --sp-2: var(--espaciado);              /*  8px */
  --sp-3: calc(var(--espaciado) * 1.5);  /* 12px */
  --sp-4: calc(var(--espaciado) * 2);    /* 16px */
  --sp-5: calc(var(--espaciado) * 3);    /* 24px */
  --sp-6: calc(var(--espaciado) * 4);    /* 32px */
  --sp-8: calc(var(--espaciado) * 6);    /* 48px */

  /* Ancho maximo del contenido: mas alla de esto las filas de tabla se vuelven ilegibles. */
  --ancho-contenido: 1600px;
```

- [ ] **Step 2: Envolver el contenido en el contenedor**

En `panel/index.html`, envolver el interior de `<main>` y de `<nav id="tabs">` en un contenedor. `main` pasa a:

```html
    <main>
      <div class="contenedor">
        <div id="main-skeleton" class="skeleton" hidden>
```

cerrando el `</div>` extra justo antes de `</main>`. Y el `<nav id="tabs">` pasa a envolver sus botones:

```html
    <nav id="tabs">
      <div class="contenedor tabs-lista">
        <button data-tab="ejecutivo" class="tab-active">Ejecutivo</button>
        <button data-tab="resumen">Resumen</button>
        <button data-tab="desglose">Desglose</button>
        <button data-tab="evolucion">Evolución</button>
        <button data-tab="anomalias">Anomalías</button>
        <button data-tab="historico">Histórico</button>
        <span id="tabs-indicador" aria-hidden="true"></span>
      </div>
    </nav>
```

- [ ] **Step 3: Estilar el contenedor y ajustar los selectores afectados**

```css
.contenedor { width: 100%; max-width: var(--ancho-contenido); margin: 0 auto; }
main { padding: var(--sp-4); }
#tabs { padding: 0; }
.tabs-lista { display: flex; gap: var(--sp-1); padding: 0 var(--sp-4); position: relative; }
```

`#tabs` tenía `display: flex` y `padding: 0 16px`: ahora el flex vive en `.tabs-lista`, y el `position: relative` que necesita `#tabs-indicador` (posicionado en absoluto) pasa al contenedor que ahora es su padre. **Esto es lo que puede romperse en silencio**: si el indicador queda pegado a la izquierda de la pantalla en vez de bajo la pestaña activa, es que `.tabs-lista` no quedó `position: relative`.

- [ ] **Step 4: Reemplazar los valores sueltos por tokens**

Buscar y reemplazar en `panel/styles.css`, sin cambiar ningún valor efectivo (es una sustitución mecánica, no un rediseño de espaciado):

```bash
cd panel && grep -nE "font-size: (0\.75|0\.8|0\.85|1|1\.1|1\.2|1\.3|1\.8)rem" styles.css | head -40
```

- `0.75rem`/`0.8rem` → `var(--txt-xs)`
- `0.85rem`/`0.9rem` → `var(--txt-sm)`
- `1rem` → `var(--txt-base)`
- `1.1rem`/`1.15rem`/`1.2rem`/`1.3rem` → `var(--txt-lg)`
- `1.8rem` → `var(--txt-2xl)`

Y los `gap`/`padding`/`margin` en múltiplos de 4px por su `--sp-*` equivalente.

- [ ] **Step 5: Agrandar el KPI hero con la escala nueva**

```css
.donut-texto { font-size: var(--txt-lg); }
.ejec-hero .donut { width: 160px; height: 160px; }
.ejec-hero .donut-texto { font-size: var(--txt-xl); }
.kpi-detalle { font-size: var(--txt-lg); }
```

- [ ] **Step 6: Verificación manual**

```bash
cd panel && npm run dev
```

1. Maximizar la ventana en la pantalla más grande disponible. Esperado: el contenido queda centrado con un tope de 1600 px, no estirado de borde a borde.
2. Verificar que el indicador de pestaña activa (la línea de 2 px) queda **debajo de la pestaña activa** y se desliza al cambiar. Si aparece en la esquina izquierda, revisar el paso 3.
3. Recorrer las 6 pestañas buscando texto que haya cambiado de tamaño respecto de antes. Esperado: solo el KPI de Ejecutivo se ve más grande; el resto igual.

- [ ] **Step 7: Commit**

```bash
git add panel/styles.css panel/index.html
git commit -m "refactor(panel): escalas de token y contenedor de ancho maximo"
```

---

### Task 16: Tema claro / oscuro / sistema

**Files:**
- Create: `panel/js/tema.js`
- Create: `panel/js/tema.test.js`
- Modify: `panel/styles.css`
- Modify: `panel/index.html`
- Modify: `panel/js/app.js`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `PREFERENCIAS = ["sistema", "claro", "oscuro"]`
  - `resolverTema(preferencia, sistemaEsOscuro) -> "claro" | "oscuro"`
  - `siguientePreferencia(preferencia) -> string` (cicla sistema → claro → oscuro → sistema)
  - `leerPreferencia(almacenamiento) -> string`, `guardarPreferencia(preferencia, almacenamiento) -> void`
  - `aplicarTema(preferencia, { raiz, mediaQuery, almacenamiento })` — único punto que toca el DOM.

- [ ] **Step 1: Escribir los tests que fallan**

```js
// panel/js/tema.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolverTema, siguientePreferencia, leerPreferencia, guardarPreferencia, aplicarTema, PREFERENCIAS } from "./tema.js";

function almacenamientoFalso(inicial = {}) {
  const datos = { ...inicial };
  return {
    getItem: (k) => (k in datos ? datos[k] : null),
    setItem: (k, v) => { datos[k] = String(v); },
    datos,
  };
}

test("resolverTema: la eleccion explicita le gana a la preferencia del sistema", () => {
  assert.equal(resolverTema("claro", true), "claro");
  assert.equal(resolverTema("oscuro", false), "oscuro");
});

test("resolverTema: 'sistema' sigue la preferencia del sistema", () => {
  assert.equal(resolverTema("sistema", true), "oscuro");
  assert.equal(resolverTema("sistema", false), "claro");
});

test("siguientePreferencia: cicla sistema -> claro -> oscuro -> sistema", () => {
  assert.equal(siguientePreferencia("sistema"), "claro");
  assert.equal(siguientePreferencia("claro"), "oscuro");
  assert.equal(siguientePreferencia("oscuro"), "sistema");
});

test("leerPreferencia: sin nada guardado devuelve 'sistema'", () => {
  assert.equal(leerPreferencia(almacenamientoFalso()), "sistema");
});

test("leerPreferencia: un valor guardado invalido cae a 'sistema'", () => {
  assert.equal(leerPreferencia(almacenamientoFalso({ "panel:tema": "fucsia" })), "sistema");
});

test("guardarPreferencia y leerPreferencia hacen round-trip", () => {
  const alm = almacenamientoFalso();
  guardarPreferencia("oscuro", alm);
  assert.equal(leerPreferencia(alm), "oscuro");
});

test("aplicarTema: 'sistema' no estampa data-theme (deja actuar a prefers-color-scheme)", () => {
  const atributos = {};
  const raiz = {
    setAttribute: (k, v) => { atributos[k] = v; },
    removeAttribute: (k) => { delete atributos[k]; },
  };
  aplicarTema("sistema", { raiz, mediaQuery: { matches: true }, almacenamiento: almacenamientoFalso() });
  assert.equal(atributos["data-theme"], undefined);
});

test("aplicarTema: una eleccion explicita estampa data-theme y la persiste", () => {
  const atributos = {};
  const raiz = { setAttribute: (k, v) => { atributos[k] = v; }, removeAttribute: (k) => { delete atributos[k]; } };
  const alm = almacenamientoFalso();
  aplicarTema("oscuro", { raiz, mediaQuery: { matches: false }, almacenamiento: alm });
  assert.equal(atributos["data-theme"], "oscuro");
  assert.equal(leerPreferencia(alm), "oscuro");
});

test("PREFERENCIAS expone las tres opciones en orden de ciclo", () => {
  assert.deepEqual(PREFERENCIAS, ["sistema", "claro", "oscuro"]);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/tema.test.js`
Esperado: FAIL con `Cannot find module './tema.js'`.

- [ ] **Step 3: Implementar**

```js
// panel/js/tema.js
// Tema del panel en tres estados: "sistema" (sigue prefers-color-scheme, el comportamiento que
// tenia el panel antes de este cambio), "claro" y "oscuro" explicitos.
//
// "sistema" NO estampa data-theme a proposito: asi el bloque
// @media (prefers-color-scheme: dark) de styles.css sigue funcionando tal cual, y la eleccion
// explicita gana via :root[data-theme="..."], que tiene mas especificidad.
export const PREFERENCIAS = ["sistema", "claro", "oscuro"];
const CLAVE = "panel:tema";

export function resolverTema(preferencia, sistemaEsOscuro) {
  if (preferencia === "claro" || preferencia === "oscuro") return preferencia;
  return sistemaEsOscuro ? "oscuro" : "claro";
}

export function siguientePreferencia(preferencia) {
  const i = PREFERENCIAS.indexOf(preferencia);
  return PREFERENCIAS[(i + 1) % PREFERENCIAS.length];
}

export function leerPreferencia(almacenamiento) {
  try {
    const valor = almacenamiento.getItem(CLAVE);
    return PREFERENCIAS.includes(valor) ? valor : "sistema";
  } catch {
    // localStorage puede lanzar (modo privado con cuota cero): el tema no es critico.
    return "sistema";
  }
}

export function guardarPreferencia(preferencia, almacenamiento) {
  try {
    almacenamiento.setItem(CLAVE, preferencia);
  } catch { /* sin persistencia, el tema dura la sesion */ }
}

export function aplicarTema(preferencia, { raiz, mediaQuery, almacenamiento }) {
  if (preferencia === "sistema") raiz.removeAttribute("data-theme");
  else raiz.setAttribute("data-theme", preferencia);
  guardarPreferencia(preferencia, almacenamiento);
  return resolverTema(preferencia, mediaQuery.matches);
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 315 tests.

- [ ] **Step 5: Duplicar la paleta oscura bajo `[data-theme]`**

En `panel/styles.css`, el bloque `@media (prefers-color-scheme: dark) { :root { ... } }` se conserva **sin cambios**. Debajo, agregar el mismo cuerpo bajo el selector explícito, y proteger el modo claro explícito:

```css
/* Eleccion explicita del usuario: gana sobre prefers-color-scheme en las dos direcciones.
   El cuerpo repite el del @media de arriba a proposito -- una @media no se puede reusar como
   selector, y extraerlo a una clase compartida obligaria a tocar todos los selectores del
   archivo. */
:root[data-theme="dark"], :root[data-theme="oscuro"] {
  --color-bg: #0b1220;
  --color-bg-card: #131c2e;
  --color-texto: #e2e8f0;
  --color-texto-secundario: #94a3b8;
  --color-borde: #263449;
  --color-acento: #3b6ea5;
  --color-acento-hover: #5b8bc4;
  --color-acento-texto: #0b1220;
  --color-destaque: #f0a94e;
  --color-alto: #4ade80;
  --color-medio: #facc15;
  --color-bajo: #f87171;
  --color-sin-datos: #94a3b8;
  --sombra-reposo: none;
  --sombra-hover: 0 4px 10px rgba(0, 0, 0, 0.3);
  --sombra-flotante: 0 10px 24px rgba(0, 0, 0, 0.4);
  color-scheme: dark;
}

/* Modo claro explicito con sistema en oscuro: hay que volver a declarar la paleta clara,
   porque el @media de prefers-color-scheme ya piso los tokens del :root base. */
:root[data-theme="claro"] {
  --color-bg: #f8fafc;
  --color-bg-card: #ffffff;
  --color-texto: #0f172a;
  --color-texto-secundario: #475569;
  --color-borde: #e2e8f0;
  --color-acento: #1e3a5f;
  --color-acento-hover: #3b6ea5;
  --color-acento-texto: #ffffff;
  --color-destaque: #b45309;
  --color-alto: #15803d;
  --color-medio: #a16207;
  --color-bajo: #b91c1c;
  --color-sin-datos: #64748b;
  --sombra-reposo: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.06);
  --sombra-hover: 0 4px 10px rgba(15, 23, 42, 0.1), 0 2px 4px rgba(15, 23, 42, 0.08);
  --sombra-flotante: 0 10px 24px rgba(15, 23, 42, 0.14), 0 4px 8px rgba(15, 23, 42, 0.08);
  color-scheme: light;
}

.btn-tema {
  display: inline-flex; align-items: center; gap: var(--sp-1);
  padding: 6px 10px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-bg-card); color: var(--color-texto); cursor: pointer; font-size: var(--txt-sm);
}
.btn-tema:hover { border-color: var(--color-acento-hover); }
```

- [ ] **Step 6: Agregar el botón al HTML**

En `panel/index.html`, dentro de `#filtros-controles`, antes del botón de descarga:

```html
          <button type="button" id="btn-tema" class="btn-tema" aria-label="Cambiar tema">
            <span id="btn-tema-texto">Tema: sistema</span>
          </button>
```

- [ ] **Step 7: Cablear en `app.js`**

```js
import { aplicarTema, leerPreferencia, siguientePreferencia } from "./tema.js";

const ETIQUETA_TEMA = { sistema: "Tema: sistema", claro: "Tema: claro", oscuro: "Tema: oscuro" };

function wireTema() {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  let preferencia = leerPreferencia(window.localStorage);
  const pintar = () => {
    aplicarTema(preferencia, { raiz: document.documentElement, mediaQuery: mq, almacenamiento: window.localStorage });
    document.getElementById("btn-tema-texto").textContent = ETIQUETA_TEMA[preferencia];
  };
  pintar();
  document.getElementById("btn-tema").addEventListener("click", () => {
    preferencia = siguientePreferencia(preferencia);
    pintar();
  });
}
```

Llamar `wireTema();` dentro del bloque `if (!dashboardInitialized)` de `iniciarDashboard()`.

**Importante:** el tema tiene que aplicarse también en la pantalla de login, antes de entrar. Agregar al final del módulo, fuera de cualquier función:

```js
// El tema se aplica al cargar el modulo, no al iniciar el dashboard: la pantalla de login
// tambien tiene que respetar la eleccion guardada.
aplicarTema(leerPreferencia(window.localStorage), {
  raiz: document.documentElement,
  mediaQuery: window.matchMedia("(prefers-color-scheme: dark)"),
  almacenamiento: window.localStorage,
});
```

- [ ] **Step 8: Verificación manual**

```bash
cd panel && npm run dev
```

1. Clickear el botón de tema tres veces. Esperado: `sistema` → `claro` → `oscuro` → `sistema`, con la paleta cambiando en cada paso.
2. Elegir `oscuro`, recargar. Esperado: sigue oscuro, **incluida la pantalla de login**.
3. Poner el sistema operativo en modo claro y el panel en `oscuro`. Esperado: el panel sigue oscuro (la elección explícita gana).
4. Poner el sistema en oscuro y el panel en `claro`. Esperado: el panel se ve claro (este es el caso que falla si falta el bloque `[data-theme="claro"]`).
5. En modo oscuro, revisar las 6 pestañas buscando texto ilegible (contraste bajo) o cajas que quedaron blancas.

- [ ] **Step 9: Commit**

```bash
git add panel/js/tema.js panel/js/tema.test.js panel/styles.css panel/index.html panel/js/app.js
git commit -m "feat(panel): tema claro/oscuro/sistema persistido"
```

---

### Task 17: Barra de filtros y chips de filtro globales

**Files:**
- Modify: `panel/index.html` (header)
- Modify: `panel/styles.css`
- Modify: `panel/js/app.js`
- Modify: `panel/js/render.js` (helper compartido de chips)
- Modify: `panel/js/render.test.js`

**Interfaces:**
- Consumes: `etiquetaPeriodo` (Task 9), `escapeHtml`.
- Produces: `chipsGlobalesHTML({ empresa, sucursal, ventana, fecha }) -> string` exportada de `render.js`, y el contenedor `#chips-globales` en el header.

- [ ] **Step 1: Escribir el test que falla**

```js
test("chipsGlobalesHTML: muestra un chip por filtro global activo, con boton de quitar", () => {
  const html = chipsGlobalesHTML({ empresa: "NEOMARKET SA", sucursal: "CDE", ventana: "mes", fecha: "2026-08-01" });
  assert.match(html, /Empresa: NEOMARKET SA/);
  assert.match(html, /Sucursal: CDE/);
  assert.match(html, /data-limpiar-global="empresa"/);
  assert.match(html, /data-limpiar-global="sucursal"/);
});

test("chipsGlobalesHTML: sin filtros activos no dibuja ningun chip", () => {
  assert.equal(chipsGlobalesHTML({ empresa: "todas", sucursal: "todas", ventana: "mes", fecha: "2026-08-01" }), "");
});

test("chipsGlobalesHTML: escapa el nombre de empresa", () => {
  const html = chipsGlobalesHTML({ empresa: '<b>X</b>', sucursal: "todas", ventana: "mes", fecha: "2026-08-01" });
  assert.match(html, /&lt;b&gt;/);
});
```

- [ ] **Step 2: Correr el test para verificar que falla**

Run: `cd panel && node --test js/render.test.js`
Esperado: FAIL con `chipsGlobalesHTML is not defined`.

- [ ] **Step 3: Implementar en `render.js`**

```js
// Chips de los filtros GLOBALES (empresa y sucursal), que afectan a todas las pestañas. Los
// chips que ya existian son por pestaña (Desglose y Anomalias): estos viven en el header para
// que un filtro global nunca quede activo sin que se vea.
export function chipsGlobalesHTML({ empresa, sucursal }) {
  const chips = [];
  if (empresa && empresa !== "todas") {
    chips.push(`<div class="chip-filtro-activo">Empresa: ${escapeHtml(empresa)} <button data-limpiar-global="empresa" aria-label="Quitar filtro de empresa">${ICONO_CERRAR}</button></div>`);
  }
  if (sucursal && sucursal !== "todas") {
    chips.push(`<div class="chip-filtro-activo">Sucursal: ${escapeHtml(sucursal)} <button data-limpiar-global="sucursal" aria-label="Quitar filtro de sucursal">${ICONO_CERRAR}</button></div>`);
  }
  return chips.length === 0 ? "" : chips.join("");
}
```

- [ ] **Step 4: Reestructurar el header**

En `panel/index.html`, reemplazar `<header id="app-header">` completo por:

```html
    <header id="app-header">
      <div class="contenedor header-interno">
        <div class="header-fila-principal">
          <h1>PANEL DE CONTROL</h1>
          <div class="header-periodo"></div>
          <div class="header-acciones"></div>
        </div>
        <details id="filtros-mobile">
          <summary>Filtros</summary>
          <div id="filtros-controles">
            <select id="filtro-empresa"><option value="todas">Todas las empresas</option></select>
            <select id="filtro-sucursal"><option value="todas">Todas las sucursales</option></select>
            <div class="periodo-control">
              <button type="button" class="periodo-nav" data-periodo-nav="-1" aria-label="Período anterior">&lsaquo;</button>
              <div class="periodo-centro">
                <span id="periodo-etiqueta" class="periodo-etiqueta" aria-live="polite"></span>
                <input type="date" id="filtro-fecha" aria-label="Día ancla del período" />
                <input type="month" id="filtro-mes" aria-label="Mes del período" />
                <input type="number" id="filtro-anio" min="2020" max="2099" step="1" aria-label="Año del período" />
              </div>
              <button type="button" class="periodo-nav" data-periodo-nav="1" aria-label="Período siguiente">&rsaquo;</button>
            </div>
            <div class="toggle" id="toggle-ventana" role="group" aria-label="Ventana de tiempo">
              <button type="button" class="toggle-btn" data-ventana="dia">Hoy</button>
              <button type="button" class="toggle-btn" data-ventana="semana">Semana</button>
              <button type="button" class="toggle-btn" data-ventana="quincena">Quincena</button>
              <button type="button" class="toggle-btn toggle-activo" data-ventana="mes">Mes</button>
              <button type="button" class="toggle-btn" data-ventana="trimestre">Trimestre</button>
              <button type="button" class="toggle-btn" data-ventana="anio">Año</button>
            </div>
            <button type="button" id="btn-tema" class="btn-tema" aria-label="Cambiar tema">
              <span id="btn-tema-texto">Tema: sistema</span>
            </button>
            <button type="button" id="btn-descargar-csv" class="btn-descarga" disabled>
              <svg class="btn-descarga-icono btn-descarga-spinner" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="40 100" />
              </svg>
              <svg class="btn-descarga-icono btn-descarga-check" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14">
                <path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <span class="btn-descarga-texto">Descargar CSV</span>
            </button>
            <span id="ultima-actualizacion" aria-live="polite"></span>
          </div>
        </details>
        <div id="chips-globales" class="chips-filtro-activos"></div>
      </div>
    </header>
```

- [ ] **Step 5: Cablear los chips globales**

En `app.js`, dentro de `renderizarTab` no: los chips son del header, así que van en `rerender()`, después de `renderizarTab(state.tab)`:

```js
  document.getElementById("chips-globales").innerHTML = chipsGlobalesHTML({
    empresa: state.empresa, sucursal: state.sucursal,
  });
```

Y agregar el handler, en `wireFiltros()`:

```js
  document.getElementById("chips-globales").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-limpiar-global]");
    if (!btn) return;
    if (btn.dataset.limpiarGlobal === "empresa") {
      state.empresa = "todas";
      state.evolucionSucursal = null;
      state.evolucionSector = null;
      poblarSucursales(state.snapshot.instances, "todas");
    }
    state.sucursal = "todas"; // quitar la empresa tambien invalida su sucursal
    sincronizarControles();
    rerender();
  });
```

Agregar `chipsGlobalesHTML` al import de `./render.js`.

- [ ] **Step 6: Estilar el header**

```css
#app-header { padding: var(--sp-2) 0; }
.header-interno { display: flex; flex-direction: column; gap: var(--sp-2); padding: 0 var(--sp-4); }
.header-fila-principal { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-4); }
#app-header h1 { font-size: var(--txt-base); }
#chips-globales:empty { display: none; }
#chips-globales .chip-filtro-activo { background: rgba(255, 255, 255, 0.14); border-color: transparent; color: var(--color-acento-texto); }
#chips-globales .chip-filtro-activo button { color: var(--color-acento-texto); }
```

- [ ] **Step 7: Correr los tests**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 318 tests.

- [ ] **Step 8: Verificación manual**

1. Elegir empresa y sucursal. Esperado: aparecen dos chips en el header.
2. Quitar el chip de sucursal. Esperado: vuelve a "Todas las sucursales" y el select lo refleja.
3. Quitar el chip de empresa. Esperado: se limpian ambos filtros y las 6 pestañas muestran todo.
4. Sin filtros activos. Esperado: la fila de chips no ocupa espacio (`:empty`).

- [ ] **Step 9: Commit**

```bash
git add panel/index.html panel/styles.css panel/js/app.js panel/js/render.js panel/js/render.test.js
git commit -m "feat(panel): barra de filtros reestructurada con chips globales"
```

---

### Task 18: Tooltips accesibles y vista imprimible

**Files:**
- Modify: `panel/styles.css`
- Modify: `panel/index.html`
- Modify: `panel/js/app.js`

**Interfaces:**
- Consumes: `etiquetaPeriodo` (Task 9).
- Produces: el encabezado de impresión `#print-encabezado`, actualizado en `rerender()`.

- [ ] **Step 1: Arreglar los tooltips**

El selector actual es `[data-tooltip]:hover::after` con `white-space: nowrap`: invisible en touch, invisible con teclado sobre elementos no enfocables, y se corta fuera de pantalla si el texto es largo. Reemplazar el bloque `[data-tooltip]` de `panel/styles.css` por:

```css
[data-tooltip] { position: relative; }
[data-tooltip]:hover::after,
[data-tooltip]:focus-visible::after,
[data-tooltip].tooltip-visible::after {
  content: attr(data-tooltip);
  position: absolute; left: 50%; bottom: 100%; transform: translateX(-50%) translateY(-6px);
  background: var(--color-texto); color: var(--color-bg-card);
  font-size: var(--txt-xs); font-weight: 500; line-height: 1.35;
  padding: var(--sp-1) var(--sp-2); border-radius: 6px;
  width: max-content; max-width: 260px; white-space: normal; text-align: center;
  z-index: 20; box-shadow: var(--sombra-flotante); pointer-events: none;
}
```

- [ ] **Step 2: Hacer que el tap muestre el tooltip en touch**

En `app.js`, dentro de `wireFiltros()`:

```js
  // En touch no existe hover: el primer tap sobre un elemento con tooltip lo muestra, y
  // cualquier tap fuera lo cierra. No se hace preventDefault para no bloquear el click real
  // (una barra con tooltip tambien es un filtro clickeable).
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    const previo = document.querySelector(".tooltip-visible");
    if (previo) previo.classList.remove("tooltip-visible");
    const conTooltip = e.target.closest("[data-tooltip]");
    if (conTooltip && conTooltip !== previo) conTooltip.classList.add("tooltip-visible");
  }, { passive: true });
```

- [ ] **Step 3: Agregar el encabezado de impresión**

En `panel/index.html`, como primer hijo de `<main>`, antes de `.contenedor`:

```html
      <div id="print-encabezado" aria-hidden="true"></div>
```

Y en `app.js`, al final de `rerender()`:

```js
  // Solo visible al imprimir (ver @media print): sin esto, la hoja impresa no dice de que
  // empresa ni de que periodo son los numeros, y una copia impresa sin contexto es inservible
  // como respaldo de auditoria.
  const { anio: anioImpresion } = anioMesDe(state.fecha);
  document.getElementById("print-encabezado").textContent =
    `PANEL DE CONTROL — ${state.empresa === "todas" ? "Todas las empresas" : state.empresa}`
    + ` · ${state.sucursal === "todas" ? "Todas las sucursales" : state.sucursal}`
    + ` · ${etiquetaPeriodo(state.ventana, state.fecha)} (año ${anioImpresion})`;
```

- [ ] **Step 4: Escribir el bloque de impresión**

Agregar al final de `panel/styles.css`:

```css
@media print {
  /* Chrome de la app: nada de esto sirve en papel. */
  #app-header, #tabs, .chat-burbuja, .chat-panel, .btn-descarga, .btn-tema,
  #paleta-overlay, #toast, #filtros-mobile, .periodo-control, .toggle {
    display: none !important;
  }

  #print-encabezado {
    display: block; font-size: 12pt; font-weight: 700;
    margin-bottom: 12pt; padding-bottom: 6pt; border-bottom: 1pt solid #000;
  }

  /* Fuerza la paleta clara: imprimir el tema oscuro gasta toner y queda ilegible. */
  :root, :root[data-theme="dark"], :root[data-theme="oscuro"] {
    --color-bg: #ffffff; --color-bg-card: #ffffff; --color-texto: #000000;
    --color-texto-secundario: #333333; --color-borde: #999999;
    --sombra-reposo: none; --sombra-hover: none; --sombra-flotante: none;
  }
  body { background: #fff; color: #000; }

  /* Las tablas se imprimen completas: el scroll interno recortaria las filas a una pantalla. */
  .tabla-scroll { max-height: none !important; overflow: visible !important; }
  table { page-break-inside: auto; }
  tr { page-break-inside: avoid; page-break-after: auto; }
  thead { display: table-header-group; }

  /* Se imprime SOLO la pestaña visible: las demas estan hidden y deben seguir asi. */
  .tab-panel[hidden] { display: none !important; }
  main { padding: 0; }
  .contenedor { max-width: none; }
  .card { border: 1pt solid #999; box-shadow: none; break-inside: avoid; }
  .celda-valor { border: 1pt solid #000; color: #000 !important; background: none !important; }
  .apilada-tramo { border-right: 1pt solid #000; }
  @page { margin: 12mm; }
}

#print-encabezado { display: none; }
```

**Nota sobre `.celda-valor`:** en pantalla el % del heatmap de Evolución se distingue por color de fondo. En papel eso desaparece, así que la celda pasa a borde negro con el número legible — el número ya estaba ahí, el color era refuerzo, no el único canal.

- [ ] **Step 5: Verificación manual**

1. Hover sobre una barra del Ejecutivo. Esperado: tooltip con el detalle, en varias líneas si es largo, sin cortarse fuera de pantalla.
2. Tab hasta una barra clickeable. Esperado: el tooltip aparece con el foco visible.
3. Abrir DevTools → device toolbar (modo touch) y tocar una barra. Esperado: el tooltip aparece; tocar afuera lo cierra.
4. `Ctrl+P` en la pestaña Ejecutivo. Esperado: la vista previa muestra el encabezado con empresa/sucursal/período, la paleta clara, sin header ni tabs ni burbuja de chat.
5. `Ctrl+P` en Desglose con una tabla larga. Esperado: la tabla se corta entre páginas repitiendo el encabezado, sin filas partidas por la mitad.
6. Poner el tema en oscuro y `Ctrl+P`. Esperado: la vista previa sigue clara.

- [ ] **Step 6: Commit**

```bash
git add panel/styles.css panel/index.html panel/js/app.js
git commit -m "feat(panel): tooltips accesibles en foco y touch, y vista imprimible"
```

---

## Fase 6 — Dinamismo (W6)

### Task 19: Auto-refresh en el navegador, frescura en vivo y toast

**El cron `panel_snapshot.yml` no se toca en esta task ni en ninguna otra.** Sigue corriendo cada 3 horas con el mismo script. Lo único que se agrega es que el navegador vuelva a pedir `/api/snapshot` — un endpoint que solo lee la clave `panel:snapshot` ya publicada en Upstash — para enterarse de que el cron publicó datos nuevos sin que el usuario tenga que recargar. **Cero requests adicionales a la API de ClickUp.**

**Files:**
- Create: `panel/js/vivo.js`
- Create: `panel/js/vivo.test.js`
- Modify: `panel/js/app.js`
- Modify: `panel/index.html`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: nada.
- Produces:
  - `debeRevalidar({ ultimaCargaMs, ahoraMs, minimoMs? }) -> boolean`
  - `textoFrescura(generatedAt, ahora) -> { texto: string, estado: "alto"|"medio"|"bajo" }`
  - `INTERVALO_REVALIDACION_MS`, `INTERVALO_FRESCURA_MS`

- [ ] **Step 1: Escribir los tests que fallan**

```js
// panel/js/vivo.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { debeRevalidar, textoFrescura, INTERVALO_REVALIDACION_MS, INTERVALO_FRESCURA_MS } from "./vivo.js";

test("debeRevalidar: no revalida si la ultima carga fue hace menos del minimo", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: 1_000_000, ahoraMs: 1_030_000, minimoMs: 60_000 }), false);
});

test("debeRevalidar: revalida si paso el minimo", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: 1_000_000, ahoraMs: 1_070_000, minimoMs: 60_000 }), true);
});

test("debeRevalidar: sin carga previa revalida", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: null, ahoraMs: 1_000_000 }), true);
});

test("textoFrescura: menos de una hora es estado alto", () => {
  const r = textoFrescura("2026-08-20T12:00:00Z", new Date("2026-08-20T12:25:00Z"));
  assert.equal(r.estado, "alto");
  assert.equal(r.texto, "Última actualización: hace 25 min");
});

test("textoFrescura: entre una y tres horas es estado medio y se expresa en horas", () => {
  const r = textoFrescura("2026-08-20T09:00:00Z", new Date("2026-08-20T11:30:00Z"));
  assert.equal(r.estado, "medio");
  assert.equal(r.texto, "Última actualización: hace 2 h 30 min");
});

test("textoFrescura: mas de tres horas es estado bajo (el cron corre cada 3 h)", () => {
  const r = textoFrescura("2026-08-20T05:00:00Z", new Date("2026-08-20T12:00:00Z"));
  assert.equal(r.estado, "bajo");
  assert.match(r.texto, /hace 7 h/);
});

test("textoFrescura: recien generado dice 'hace menos de 1 min', no 'hace 0 min'", () => {
  const r = textoFrescura("2026-08-20T12:00:00Z", new Date("2026-08-20T12:00:20Z"));
  assert.equal(r.texto, "Última actualización: hace menos de 1 min");
  assert.equal(r.estado, "alto");
});

test("textoFrescura: sin fecha de generacion no inventa un numero", () => {
  const r = textoFrescura(null, new Date("2026-08-20T12:00:00Z"));
  assert.equal(r.texto, "Última actualización: desconocida");
  assert.equal(r.estado, "bajo");
});

test("los intervalos son los documentados en el spec", () => {
  assert.equal(INTERVALO_REVALIDACION_MS, 5 * 60 * 1000);
  assert.equal(INTERVALO_FRESCURA_MS, 60 * 1000);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/vivo.test.js`
Esperado: FAIL con `Cannot find module './vivo.js'`.

- [ ] **Step 3: Implementar**

```js
// panel/js/vivo.js
// Helpers del auto-refresh del panel. Puros a proposito: lo que toca red y DOM vive en app.js.
//
// El cron de GitHub Actions (panel_snapshot.yml) publica el snapshot cada 3 horas y NO cambia.
// Esto solo hace que un panel ya abierto se entere de esa publicacion sin recargar a mano:
// /api/snapshot lee la clave de Upstash, no toca ClickUp.

export const INTERVALO_REVALIDACION_MS = 5 * 60 * 1000;
export const INTERVALO_FRESCURA_MS = 60 * 1000;
const MINIMO_ENTRE_REVALIDACIONES_MS = 60 * 1000;

export function debeRevalidar({ ultimaCargaMs, ahoraMs, minimoMs = MINIMO_ENTRE_REVALIDACIONES_MS }) {
  if (ultimaCargaMs === null || ultimaCargaMs === undefined) return true;
  return ahoraMs - ultimaCargaMs >= minimoMs;
}

// Antigüedad del snapshot en texto, mas un estado semantico para el punto de color.
// El umbral de "bajo" es 3 horas porque es el intervalo del cron: pasado eso, o el cron fallo
// o el panel perdio conexion, y en los dos casos el usuario tiene que saberlo.
export function textoFrescura(generatedAt, ahora) {
  if (!generatedAt) return { texto: "Última actualización: desconocida", estado: "bajo" };

  const minutos = Math.floor((ahora.getTime() - new Date(generatedAt).getTime()) / 60000);
  const estado = minutos < 60 ? "alto" : minutos <= 180 ? "medio" : "bajo";

  if (minutos < 1) return { texto: "Última actualización: hace menos de 1 min", estado };
  if (minutos < 60) return { texto: `Última actualización: hace ${minutos} min`, estado };

  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return {
    texto: `Última actualización: hace ${horas} h${resto > 0 ? ` ${resto} min` : ""}`,
    estado,
  };
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 327 tests.

- [ ] **Step 5: Agregar el toast al HTML**

En `panel/index.html`, antes del `<button id="chat-burbuja">`:

```html
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
```

- [ ] **Step 6: Cablear el auto-refresh en `app.js`**

Reemplazar `mostrarUltimaActualizacion` por la versión viva y agregar la revalidación:

```js
import { debeRevalidar, textoFrescura, INTERVALO_REVALIDACION_MS, INTERVALO_FRESCURA_MS } from "./vivo.js";

let ultimaCargaMs = null;

function pintarFrescura() {
  const { texto, estado } = textoFrescura(state.snapshot?.generated_at, new Date());
  document.getElementById("ultima-actualizacion").innerHTML =
    `<span class="punto-estado punto-${estado}"></span> ${texto}`;
}

let timeoutToast = null;
function mostrarToast(mensaje) {
  const el = document.getElementById("toast");
  el.textContent = mensaje;
  el.hidden = false;
  el.classList.add("toast--visible");
  if (timeoutToast) clearTimeout(timeoutToast);
  timeoutToast = setTimeout(() => {
    el.classList.remove("toast--visible");
    // Se oculta despues de la transicion de salida para que no desaparezca de golpe.
    setTimeout(() => { el.hidden = true; }, 250);
  }, 4000);
}

// Revalida el snapshot publicado. Si falla, CONSERVA el snapshot en memoria y no muestra nada
// bloqueante: un panel con datos de hace 20 minutos es mejor que un panel vacio. El unico
// sintoma visible de un fallo es el indicador de frescura, que sigue envejeciendo.
async function revalidarSnapshot({ forzar = false } = {}) {
  if (!forzar && !debeRevalidar({ ultimaCargaMs, ahoraMs: Date.now() })) return;
  try {
    const nuevo = await cargarSnapshot();
    ultimaCargaMs = Date.now();
    if (nuevo.generated_at === state.snapshot?.generated_at) {
      pintarFrescura();
      return;
    }
    state.snapshot = nuevo;
    poblarSucursales(state.snapshot.instances, state.empresa);
    sincronizarControles();
    rerender();
    pintarFrescura();
    mostrarToast("Datos actualizados");
  } catch {
    pintarFrescura();
  }
}

function wireAutoRefresh() {
  setInterval(() => {
    if (document.visibilityState === "visible") revalidarSnapshot();
  }, INTERVALO_REVALIDACION_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") revalidarSnapshot();
  });

  setInterval(pintarFrescura, INTERVALO_FRESCURA_MS);
}
```

En `iniciarDashboard()`: reemplazar `mostrarUltimaActualizacion(state.snapshot.generated_at);` por `ultimaCargaMs = Date.now(); pintarFrescura();`, y agregar `wireAutoRefresh();` dentro del bloque `if (!dashboardInitialized)`. Borrar la función `mostrarUltimaActualizacion` completa.

**Detalle que importa:** `poblarSucursales` en `revalidarSnapshot` puede dejar `state.sucursal` apuntando a una sucursal que ya no existe (por ejemplo, si se renombró una List en ClickUp — ver el caso `MATRIZ` → `BOX MATRIZ` en `CLAUDE.md`). Agregar la validación:

```js
    if (!sucursalesDeEmpresa(state.snapshot.instances, state.empresa).includes(state.sucursal) && state.sucursal !== "todas") {
      state.sucursal = "todas";
    }
```

antes de `sincronizarControles()`.

- [ ] **Step 7: Estilar el toast**

```css
.toast {
  position: fixed; left: 50%; bottom: var(--sp-5);
  transform: translateX(-50%) translateY(12px);
  padding: var(--sp-2) var(--sp-4); border-radius: 999px;
  background: var(--color-texto); color: var(--color-bg-card);
  font-size: var(--txt-sm); font-weight: 600;
  box-shadow: var(--sombra-flotante); z-index: 60;
  opacity: 0; transition: opacity var(--dur-media) var(--ease-entra), transform var(--dur-media) var(--ease-entra);
}
.toast[hidden] { display: none; }
.toast--visible { opacity: 1; transform: translateX(-50%) translateY(0); }
```

- [ ] **Step 8: Verificación manual**

```bash
cd panel && npm run dev
```

1. Cargar el panel. Esperado: `Última actualización: hace N h ...` con punto de color (el fixture tiene `generated_at` fijo, así que probablemente sea rojo).
2. Editar `fixtures/snapshot-demo.json` cambiando `generated_at` a la hora actual (o regenerar el fixture) y **sin recargar el panel**, cambiar a otra pestaña del navegador y volver. Esperado: aparece el toast "Datos actualizados" y el indicador de frescura se pone verde.
3. Detener `npm run dev`, cambiar de pestaña del navegador y volver. Esperado: **el panel sigue mostrando los datos**, sin pantalla de error ni datos en blanco. El indicador sigue envejeciendo.
4. Dejar el panel abierto 2 minutos. Esperado: el texto "hace N min" se incrementa solo.

- [ ] **Step 9: Commit**

```bash
git add panel/js/vivo.js panel/js/vivo.test.js panel/js/app.js panel/index.html panel/styles.css
git commit -m "feat(panel): auto-refresh en el navegador con frescura en vivo y toast"
```

---

### Task 20: Paleta de comandos (`Ctrl+K`)

**Files:**
- Create: `panel/js/atajos.js`
- Create: `panel/js/atajos.test.js`
- Modify: `panel/index.html`
- Modify: `panel/styles.css`
- Modify: `panel/js/app.js`

**Interfaces:**
- Consumes: nada (módulo puro; el overlay lo cablea `app.js`).
- Produces:
  - `construirIndicePaleta(instances) -> Array<{ tipo, etiqueta, valor, extra? }>` con `tipo` en `"pestana" | "empresa" | "sucursal" | "tarea"`.
  - `buscarEnPaleta(indice, consulta, limite?) -> Array<item>` — prefijo antes que substring, con desempate estable.
  - `normalizar(texto) -> string` (minúsculas sin tildes).

- [ ] **Step 1: Escribir los tests que fallan**

```js
// panel/js/atajos.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { construirIndicePaleta, buscarEnPaleta, normalizar } from "./atajos.js";

const INSTANCIAS = [
  { empresa: "NEOMARKET SA", sucursal: "BOX AHO AHO", cod: 55, nombre: "Arqueo de caja" },
  { empresa: "NEOMARKET SA", sucursal: "CD LUQUE", cod: 130, nombre: "Control de vencimientos" },
  { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", cod: 55, nombre: "Arqueo de caja" },
];

test("normalizar: baja a minusculas y quita tildes", () => {
  assert.equal(normalizar("Anomalías"), "anomalias");
  assert.equal(normalizar("EVOLUCIÓN"), "evolucion");
});

test("construirIndicePaleta: incluye las seis pestañas", () => {
  const indice = construirIndicePaleta([]);
  const pestanas = indice.filter((i) => i.tipo === "pestana").map((i) => i.valor);
  assert.deepEqual(pestanas, ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico"]);
});

test("construirIndicePaleta: empresas y sucursales sin duplicados", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.equal(indice.filter((i) => i.tipo === "empresa").length, 2);
  assert.equal(indice.filter((i) => i.tipo === "sucursal").length, 3);
});

test("construirIndicePaleta: una sucursal repetida entre empresas aparece una vez por empresa", () => {
  const instancias = [
    { empresa: "A", sucursal: "MATRIZ", cod: 1, nombre: "T" },
    { empresa: "B", sucursal: "MATRIZ", cod: 1, nombre: "T" },
  ];
  const sucursales = construirIndicePaleta(instancias).filter((i) => i.tipo === "sucursal");
  assert.equal(sucursales.length, 2, "MATRIZ la comparten muchas empresas: hay que poder elegir cual");
  assert.ok(sucursales.every((s) => s.etiqueta.includes("MATRIZ")));
  assert.ok(sucursales.some((s) => s.extra === "A") && sucursales.some((s) => s.extra === "B"));
});

test("construirIndicePaleta: una tarea por codigo, no una por instancia", () => {
  const tareas = construirIndicePaleta(INSTANCIAS).filter((i) => i.tipo === "tarea");
  assert.equal(tareas.length, 2);
  assert.ok(tareas.some((t) => t.etiqueta === "Tarea 55: Arqueo de caja"));
});

test("buscarEnPaleta: consulta vacia devuelve los primeros del indice, no nada", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.ok(buscarEnPaleta(indice, "", 5).length > 0);
});

test("buscarEnPaleta: matchea sin tildes y sin importar mayusculas", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  const r = buscarEnPaleta(indice, "anomalias", 10);
  assert.equal(r[0].tipo, "pestana");
  assert.equal(r[0].valor, "anomalias");
});

test("buscarEnPaleta: un match por prefijo va antes que uno por substring", () => {
  const indice = [
    { tipo: "empresa", etiqueta: "SANTA MONICA SA", valor: "SANTA MONICA SA" },
    { tipo: "empresa", etiqueta: "MONTA SA", valor: "MONTA SA" },
  ];
  const r = buscarEnPaleta(indice, "mon", 10);
  assert.equal(r[0].valor, "MONTA SA", "prefijo antes que substring");
});

test("buscarEnPaleta: busca una tarea por su codigo numerico", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  const r = buscarEnPaleta(indice, "130", 10);
  assert.equal(r[0].tipo, "tarea");
  assert.equal(r[0].valor, 130);
});

test("buscarEnPaleta: sin coincidencias devuelve una lista vacia", () => {
  assert.deepEqual(buscarEnPaleta(construirIndicePaleta(INSTANCIAS), "zzzzz", 10), []);
});

test("buscarEnPaleta: respeta el limite", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.ok(buscarEnPaleta(indice, "a", 2).length <= 2);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/atajos.test.js`
Esperado: FAIL con `Cannot find module './atajos.js'`.

- [ ] **Step 3: Implementar**

```js
// panel/js/atajos.js
// Indice y matching de la paleta de comandos (Ctrl+K). Puro: el overlay y el teclado los
// cablea app.js.

const PESTANAS = [
  { valor: "ejecutivo", etiqueta: "Ejecutivo" },
  { valor: "resumen", etiqueta: "Resumen" },
  { valor: "desglose", etiqueta: "Desglose" },
  { valor: "evolucion", etiqueta: "Evolución" },
  { valor: "anomalias", etiqueta: "Anomalías" },
  { valor: "historico", etiqueta: "Histórico" },
];

export function normalizar(texto) {
  return String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    // Escribir el rango con escapes explicitos, NO con los caracteres combinantes literales:
    // en literal son invisibles en el editor y cualquier re-encodeo del archivo los rompe.
    .replace(/[̀-ͯ]/g, "");
}

export function construirIndicePaleta(instances) {
  const items = PESTANAS.map((p) => ({ tipo: "pestana", etiqueta: p.etiqueta, valor: p.valor }));

  const empresas = [...new Set(instances.map((i) => i.empresa))].sort();
  for (const empresa of empresas) items.push({ tipo: "empresa", etiqueta: empresa, valor: empresa });

  // Clave empresa+sucursal, no solo sucursal: el mismo nombre lo comparten muchas empresas
  // (MATRIZ la tienen 14 en el Excel real), asi que hay que poder elegir la de cual.
  const sucursalesVistas = new Set();
  for (const i of instances) {
    const clave = `${i.empresa}::${i.sucursal}`;
    if (sucursalesVistas.has(clave)) continue;
    sucursalesVistas.add(clave);
    items.push({ tipo: "sucursal", etiqueta: `${i.sucursal} · ${i.empresa}`, valor: i.sucursal, extra: i.empresa });
  }

  const tareasVistas = new Set();
  for (const i of instances) {
    if (tareasVistas.has(i.cod)) continue;
    tareasVistas.add(i.cod);
    items.push({ tipo: "tarea", etiqueta: `Tarea ${i.cod}: ${i.nombre}`, valor: i.cod });
  }

  return items;
}

// Prefijo antes que substring: escribir "mon" tiene que ofrecer "MONTA SA" antes que
// "SANTA MONICA SA". Dentro de cada nivel se conserva el orden del indice (estable).
export function buscarEnPaleta(indice, consulta, limite = 12) {
  const q = normalizar(consulta).trim();
  if (q === "") return indice.slice(0, limite);

  const prefijo = [];
  const contiene = [];
  for (const item of indice) {
    const texto = normalizar(item.etiqueta);
    if (texto.startsWith(q)) prefijo.push(item);
    else if (texto.includes(q)) contiene.push(item);
  }
  return [...prefijo, ...contiene].slice(0, limite);
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 339 tests.

- [ ] **Step 5: Agregar el overlay al HTML**

En `panel/index.html`, antes del `<div id="toast">`:

```html
    <div id="paleta-overlay" class="paleta-overlay" hidden>
      <div class="paleta" role="dialog" aria-modal="true" aria-label="Buscar en el panel">
        <input type="search" id="paleta-input" placeholder="Buscar empresa, sucursal, tarea o pestaña…" autocomplete="off" />
        <ul id="paleta-resultados" class="paleta-resultados" role="listbox"></ul>
        <p class="paleta-pie">Enter para ir · Esc para cerrar</p>
      </div>
    </div>
```

- [ ] **Step 6: Cablear el overlay en `app.js`**

```js
import { construirIndicePaleta, buscarEnPaleta } from "./atajos.js";

const ETIQUETA_TIPO = { pestana: "Pestaña", empresa: "Empresa", sucursal: "Sucursal", tarea: "Tarea" };

const paleta = { abierta: false, indice: [], resultados: [], seleccionado: 0 };

function pintarPaleta() {
  document.getElementById("paleta-resultados").innerHTML = paleta.resultados.length === 0
    ? `<li class="paleta-vacio">Sin resultados</li>`
    : paleta.resultados.map((r, idx) => `
        <li class="paleta-item${idx === paleta.seleccionado ? " paleta-item-activo" : ""}"
            role="option" aria-selected="${idx === paleta.seleccionado}" data-paleta-idx="${idx}">
          <span class="paleta-tipo">${ETIQUETA_TIPO[r.tipo]}</span>
          <span class="paleta-etiqueta">${escapeHtml(r.etiqueta)}</span>
        </li>`).join("");
}

function abrirPaleta() {
  paleta.abierta = true;
  paleta.indice = construirIndicePaleta(state.snapshot.instances);
  paleta.resultados = buscarEnPaleta(paleta.indice, "");
  paleta.seleccionado = 0;
  const overlay = document.getElementById("paleta-overlay");
  overlay.hidden = false;
  const input = document.getElementById("paleta-input");
  input.value = "";
  pintarPaleta();
  input.focus();
}

function cerrarPaleta() {
  paleta.abierta = false;
  document.getElementById("paleta-overlay").hidden = true;
}

function ejecutarPaleta(item) {
  if (!item) return;
  if (item.tipo === "pestana") {
    activarTab(item.valor);
  } else if (item.tipo === "empresa") {
    state.empresa = item.valor;
    state.sucursal = "todas";
    state.evolucionSucursal = null;
    state.evolucionSector = null;
    poblarSucursales(state.snapshot.instances, state.empresa);
  } else if (item.tipo === "sucursal") {
    state.empresa = item.extra;
    poblarSucursales(state.snapshot.instances, state.empresa);
    state.sucursal = item.valor;
  } else if (item.tipo === "tarea") {
    state.filtro = { tab: "desglose", campo: "cod", valor: String(item.valor) };
    activarTab("desglose");
  }
  cerrarPaleta();
  sincronizarControles();
  rerender();
}

function wirePaleta() {
  const overlay = document.getElementById("paleta-overlay");
  const input = document.getElementById("paleta-input");

  input.addEventListener("input", () => {
    paleta.resultados = buscarEnPaleta(paleta.indice, input.value);
    paleta.seleccionado = 0;
    pintarPaleta();
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      paleta.seleccionado = Math.min(paleta.seleccionado + 1, paleta.resultados.length - 1);
      pintarPaleta();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      paleta.seleccionado = Math.max(paleta.seleccionado - 1, 0);
      pintarPaleta();
    } else if (e.key === "Enter") {
      e.preventDefault();
      ejecutarPaleta(paleta.resultados[paleta.seleccionado]);
    }
  });

  overlay.addEventListener("click", (e) => {
    const item = e.target.closest("[data-paleta-idx]");
    if (item) return ejecutarPaleta(paleta.resultados[Number(item.dataset.paletaIdx)]);
    // Un click en el fondo del overlay (fuera del dialogo) cierra.
    if (e.target === overlay) cerrarPaleta();
  });
}
```

Agregar `escapeHtml` al import de `./charts.js` en `app.js`, y `wirePaleta();` dentro del bloque `if (!dashboardInitialized)`.

- [ ] **Step 7: Estilar el overlay**

```css
.paleta-overlay {
  position: fixed; inset: 0; z-index: 70;
  display: flex; align-items: flex-start; justify-content: center; padding-top: 12vh;
  background: rgba(15, 23, 42, 0.45);
}
.paleta-overlay[hidden] { display: none; }
.paleta {
  width: min(560px, calc(100vw - var(--sp-6)));
  background: var(--color-bg-card); border: 1px solid var(--color-borde);
  border-radius: 12px; box-shadow: var(--sombra-flotante); overflow: hidden;
}
#paleta-input {
  width: 100%; padding: var(--sp-3) var(--sp-4); border: none; border-bottom: 1px solid var(--color-borde);
  background: var(--color-bg-card); color: var(--color-texto); font-size: var(--txt-lg);
}
#paleta-input:focus { outline: none; }
.paleta-resultados { list-style: none; margin: 0; padding: var(--sp-1); max-height: 45vh; overflow-y: auto; }
.paleta-item {
  display: flex; align-items: center; gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3); border-radius: 6px; cursor: pointer;
}
.paleta-item-activo { background: var(--color-acento); color: var(--color-acento-texto); }
.paleta-tipo {
  font-size: var(--txt-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--color-texto-secundario); min-width: 74px;
}
.paleta-item-activo .paleta-tipo { color: var(--color-acento-texto); opacity: 0.85; }
.paleta-etiqueta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.paleta-vacio { padding: var(--sp-3); color: var(--color-texto-secundario); font-style: italic; list-style: none; }
.paleta-pie {
  margin: 0; padding: var(--sp-2) var(--sp-4); border-top: 1px solid var(--color-borde);
  font-size: var(--txt-xs); color: var(--color-texto-secundario);
}
```

- [ ] **Step 8: Commit**

```bash
git add panel/js/atajos.js panel/js/atajos.test.js panel/index.html panel/styles.css panel/js/app.js
git commit -m "feat(panel): paleta de comandos con busqueda de empresa, sucursal y tarea"
```

---

### Task 21: Atajos de teclado y panel de ayuda

**Files:**
- Modify: `panel/js/app.js`
- Modify: `panel/index.html`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: `abrirPaleta`, `cerrarPaleta` (Task 20); `desplazarAncla` (Task 8); `TABS` (Task 2).
- Produces: `wireAtajosGlobales()`.

- [ ] **Step 1: Agregar el diálogo de ayuda al HTML**

Antes del `<div id="toast">`:

```html
    <div id="ayuda-overlay" class="paleta-overlay" hidden>
      <div class="paleta" role="dialog" aria-modal="true" aria-label="Atajos de teclado">
        <div class="ayuda-titulo">Atajos de teclado</div>
        <ul class="ayuda-lista">
          <li><kbd>Ctrl</kbd>+<kbd>K</kbd> Buscar empresa, sucursal, tarea o pestaña</li>
          <li><kbd>1</kbd>…<kbd>6</kbd> Ir a una pestaña</li>
          <li><kbd>&larr;</kbd> <kbd>&rarr;</kbd> Período anterior / siguiente</li>
          <li><kbd>/</kbd> Buscar dentro de la pestaña activa</li>
          <li><kbd>Esc</kbd> Cerrar este diálogo o limpiar los filtros</li>
          <li><kbd>?</kbd> Mostrar esta ayuda</li>
        </ul>
        <p class="paleta-pie">Esc para cerrar</p>
      </div>
    </div>
```

- [ ] **Step 2: Implementar los atajos en `app.js`**

```js
// Atajos globales. Se ignoran mientras el foco esta en un campo de texto (salvo Escape), para
// no robarle teclas a los buscadores del panel ni al chat.
function enCampoDeTexto(destino) {
  return destino instanceof HTMLElement &&
    (destino.matches("input, textarea, select") || destino.isContentEditable);
}

function wireAtajosGlobales() {
  const ayuda = document.getElementById("ayuda-overlay");

  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+K funciona incluso desde un input: es la forma de salir de cualquier contexto.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (paleta.abierta) cerrarPaleta();
      else abrirPaleta();
      return;
    }

    if (e.key === "Escape") {
      if (paleta.abierta) return cerrarPaleta();
      if (!ayuda.hidden) { ayuda.hidden = true; return; }
      if (state.filtro || state.anomaliasFiltros.length > 0) {
        state.filtro = null;
        state.anomaliasFiltros = [];
        rerender();
      }
      return;
    }

    if (e.ctrlKey || e.metaKey || e.altKey || enCampoDeTexto(e.target)) return;

    if (e.key === "?") {
      e.preventDefault();
      ayuda.hidden = false;
      return;
    }

    const numero = Number(e.key);
    if (Number.isInteger(numero) && numero >= 1 && numero <= TABS.length) {
      e.preventDefault();
      activarTab(TABS[numero - 1]);
      rerender();
      return;
    }

    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      state.fecha = desplazarAncla(state.fecha, state.ventana, e.key === "ArrowRight" ? 1 : -1);
      sincronizarControlAncla();
      rerender();
      return;
    }

    if (e.key === "/") {
      const buscador = document.querySelector(`#tab-${state.tab} input[type="search"]`);
      if (buscador) {
        e.preventDefault();
        buscador.focus();
        buscador.select();
      }
    }
  });

  ayuda.addEventListener("click", (e) => { if (e.target === ayuda) ayuda.hidden = true; });
}
```

Llamar `wireAtajosGlobales();` dentro del bloque `if (!dashboardInitialized)`.

**Cuidado con `activarTab` + `rerender`:** `activarTab` ya renderiza la pestaña si está sucia (Task 5), y `rerender` la vuelve a renderizar. Es redundante pero no incorrecto; se llama igual para que `sincronizarUrl` refleje el cambio. Si se quisiera evitar el doble render, `activarTab` tendría que sincronizar la URL por su cuenta — ya lo hace (Task 4, paso 4), así que **quitar el `rerender()` que sigue a `activarTab` en este handler** y dejar solo `activarTab(TABS[numero - 1]);`.

- [ ] **Step 3: Estilar la ayuda**

```css
.ayuda-titulo { padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--color-borde); font-weight: 700; }
.ayuda-lista { list-style: none; margin: 0; padding: var(--sp-3) var(--sp-4); display: flex; flex-direction: column; gap: var(--sp-2); }
.ayuda-lista li { display: flex; align-items: center; gap: var(--sp-2); font-size: var(--txt-sm); }
kbd {
  display: inline-block; padding: 1px 6px; border: 1px solid var(--color-borde); border-bottom-width: 2px;
  border-radius: 4px; background: var(--color-bg); font-family: inherit; font-size: var(--txt-xs); font-weight: 600;
}
```

- [ ] **Step 4: Verificación manual**

```bash
cd panel && npm run dev
```

1. `Ctrl+K`, escribir `luque`, Enter. Esperado: filtra por `NEOMARKET SA` / `CD LUQUE`, con los chips globales actualizados.
2. `Ctrl+K`, escribir `130`, Enter. Esperado: salta a Desglose filtrado por la tarea 130.
3. `Ctrl+K`, `↓` `↓`, Enter. Esperado: ejecuta el tercer resultado, no el primero.
4. Apretar `3`. Esperado: va a Desglose. Apretar `1`. Esperado: vuelve a Ejecutivo.
5. Poner el foco en el buscador de Desglose y escribir `3`. Esperado: escribe el `3` en el input, **no** cambia de pestaña.
6. `←` y `→`. Esperado: navega períodos, con la etiqueta actualizándose.
7. `/` en Desglose. Esperado: el foco salta al buscador con el texto seleccionado.
8. `Esc` con un filtro activo. Esperado: limpia el filtro.
9. `?`. Esperado: aparece la ayuda; `Esc` la cierra; click en el fondo también.
10. Abrir el chat, escribir en su input, apretar `1`. Esperado: escribe el `1` en el chat, no cambia de pestaña.

- [ ] **Step 5: Commit**

```bash
git add panel/js/app.js panel/index.html panel/styles.css
git commit -m "feat(panel): atajos de teclado y dialogo de ayuda"
```

---

## Fase 7 — Arreglos incluidos

### Task 22: El CSV exporta la vista filtrada

Hoy `descargarReporteCsv` (`app.js`) exporta `state.snapshot.instances` completo, ignorando empresa, sucursal y período: el archivo no coincide con lo que el usuario ve en pantalla. Eso es engañoso en un reporte de auditoría.

**Files:**
- Modify: `panel/js/export.js`
- Modify: `panel/js/export.test.js`
- Modify: `panel/js/app.js`
- Modify: `panel/index.html`

**Interfaces:**
- Consumes: `instanciasACsv`, `nombreArchivoReporte` (ya existen); `filtrarPorVentana` (Task 7); `etiquetaPeriodo` (Task 9).
- Produces: `nombreArchivoReporte(fecha?, { alcance? }) -> string` — mismo comportamiento que antes cuando no se pasa `alcance`.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar a `panel/js/export.test.js`:

```js
test("nombreArchivoReporte: sin alcance conserva exactamente el nombre anterior", () => {
  assert.equal(nombreArchivoReporte(new Date(2026, 7, 20)), "reporte_ci_2026-08-20.csv");
});

test("nombreArchivoReporte: con alcance lo agrega al nombre, normalizado para un nombre de archivo", () => {
  assert.equal(
    nombreArchivoReporte(new Date(2026, 7, 20), { alcance: "NEOMARKET SA · CD LUQUE" }),
    "reporte_ci_2026-08-20_NEOMARKET-SA-CD-LUQUE.csv",
  );
});

test("nombreArchivoReporte: el alcance no arrastra caracteres invalidos para un nombre de archivo", () => {
  const nombre = nombreArchivoReporte(new Date(2026, 7, 20), { alcance: 'a/b\\c:d*e?f"g<h>i|j' });
  assert.doesNotMatch(nombre, /[/\\:*?"<>|]/);
});

test("nombreArchivoReporte: un alcance muy largo se recorta", () => {
  const nombre = nombreArchivoReporte(new Date(2026, 7, 20), { alcance: "X".repeat(200) });
  assert.ok(nombre.length <= 80, `el nombre quedo en ${nombre.length} caracteres`);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/export.test.js`
Esperado: FAIL — el nombre no incluye el alcance.

- [ ] **Step 3: Implementar**

Reemplazar `nombreArchivoReporte` en `panel/js/export.js` por:

```js
// Windows rechaza \ / : * ? " < > | en nombres de archivo, y el CSV se abre en Excel sobre
// Windows: cualquier caracter de esos en el nombre de una empresa o sucursal rompe la descarga.
function normalizarParaNombre(texto) {
  return String(texto)
    .replace(/[\\/:*?"<>|·]/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 50);
}

export function nombreArchivoReporte(fecha = new Date(), { alcance = "" } = {}) {
  const y = fecha.getFullYear();
  const m = String(fecha.getMonth() + 1).padStart(2, "0");
  const d = String(fecha.getDate()).padStart(2, "0");
  const sufijo = alcance ? `_${normalizarParaNombre(alcance)}` : "";
  return `reporte_ci_${y}-${m}-${d}${sufijo}.csv`;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/*.test.js`
Esperado: PASS, 343 tests.

- [ ] **Step 5: Agregar el selector de alcance al HTML**

Reemplazar el botón de descarga por un grupo de dos:

```html
          <div class="descarga-grupo">
            <button type="button" id="btn-descargar-csv" class="btn-descarga" disabled>
              <svg class="btn-descarga-icono btn-descarga-spinner" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-dasharray="40 100" />
              </svg>
              <svg class="btn-descarga-icono btn-descarga-check" aria-hidden="true" viewBox="0 0 24 24" width="14" height="14">
                <path fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <span class="btn-descarga-texto">Descargar vista</span>
            </button>
            <button type="button" id="btn-descargar-todo" class="btn-descarga btn-descarga--secundario" disabled>
              <span class="btn-descarga-texto">Todo el año</span>
            </button>
          </div>
```

- [ ] **Step 6: Cablear las dos descargas**

Reemplazar `descargarReporteCsv` en `app.js` por una versión que recibe qué exportar:

```js
// Descripcion legible del alcance de la descarga: va en el nombre del archivo para que dos
// exportaciones del mismo dia con filtros distintos no se pisen ni se confundan.
function alcanceActual() {
  const partes = [];
  if (state.empresa !== "todas") partes.push(state.empresa);
  if (state.sucursal !== "todas") partes.push(state.sucursal);
  partes.push(etiquetaPeriodo(state.ventana, state.fecha));
  return partes.join(" ");
}

async function descargarReporteCsv({ idBoton, instancias, alcance }) {
  const boton = document.getElementById(idBoton);
  const textoEl = boton.querySelector(".btn-descarga-texto");
  const textoOriginal = textoEl.textContent;
  const inicio = performance.now();

  boton.disabled = true;
  boton.setAttribute("aria-busy", "true");
  boton.classList.add("btn-descarga--cargando");
  textoEl.textContent = "Generando…";
  await esperar(0); // cede el hilo para pintar el estado de carga antes de generar el CSV (bloqueante)

  try {
    descargarCsv(nombreArchivoReporte(new Date(), { alcance }), instanciasACsv(instancias));
  } finally {
    await esperar(Math.max(0, 450 - (performance.now() - inicio))); // duracion minima para que el spinner sea perceptible
    boton.classList.remove("btn-descarga--cargando");
    boton.classList.add("btn-descarga--listo");
    boton.removeAttribute("aria-busy");
    textoEl.textContent = "Listo";
    await esperar(1200);
    boton.classList.remove("btn-descarga--listo");
    textoEl.textContent = textoOriginal;
    boton.disabled = false;
  }
}
```

Y los dos handlers, en `wireFiltros()`:

```js
  document.getElementById("btn-descargar-csv").addEventListener("click", () => {
    const { anio, mes } = anioMesDe(state.fecha);
    descargarReporteCsv({
      idBoton: "btn-descargar-csv",
      // La vista exporta lo mismo que se ve: filtros globales + periodo activo.
      instancias: filtrarPorVentana(instanciasFiltradas(), { ventana: state.ventana, anio, mes, fecha: state.fecha }),
      alcance: alcanceActual(),
    });
  });

  document.getElementById("btn-descargar-todo").addEventListener("click", () => {
    descargarReporteCsv({
      idBoton: "btn-descargar-todo",
      instancias: state.snapshot.instances,
      alcance: "",
    });
  });
```

En `iniciarDashboard()`, habilitar los dos botones: reemplazar la línea de `btn-descargar-csv` por

```js
  document.getElementById("btn-descargar-csv").disabled = false;
  document.getElementById("btn-descargar-todo").disabled = false;
```

Agregar `filtrarPorVentana` al import de `./metrics.js`.

- [ ] **Step 7: Estilar el grupo de descarga**

```css
.descarga-grupo { display: inline-flex; gap: var(--sp-1); }
.btn-descarga--secundario { background: transparent; color: var(--color-acento-texto); }
.btn-descarga--secundario:hover:not(:disabled) { background: rgba(255, 255, 255, 0.14); }
```

- [ ] **Step 8: Verificación manual**

1. Filtrar por `NEOMARKET SA` / `CD LUQUE`, ventana `Mes`, y apretar "Descargar vista". Esperado: el archivo se llama `reporte_ci_<hoy>_NEOMARKET-SA-CD-LUQUE-Agosto-2026.csv` y **solo trae filas de esa sucursal y ese mes**.
2. Abrirlo en Excel. Esperado: los acentos se ven bien (el BOM sigue en su lugar) y ninguna celda empieza con `=`.
3. Apretar "Todo el año". Esperado: el archivo se llama `reporte_ci_<hoy>.csv` (nombre idéntico al de antes de este cambio) y trae todas las instancias.
4. Contar las filas del primer archivo contra las instancias que muestra el Desglose. Esperado: coinciden.

- [ ] **Step 9: Commit**

```bash
git add panel/js/export.js panel/js/export.test.js panel/js/app.js panel/index.html panel/styles.css
git commit -m "fix(panel): el CSV exporta la vista filtrada, con opcion de exportar todo"
```

---

## Fase 8 — Cierre

### Task 23: QA integral y documentación

**Files:**
- Modify: `CLAUDE.md` (sección "Panel de Control")
- Modify: `docs/superpowers/plans/2026-08-20-panel-rediseno-interactivo.md` (marcar los checkboxes)

**Interfaces:**
- Consumes: todo lo anterior.
- Produces: nada de código. El entregable es la verificación y la documentación.

- [ ] **Step 1: Correr la suite completa**

Run: `cd panel && node --test js/*.test.js`
Esperado: 343 tests, 0 fallando. **Anotar el número real** — si no llega a ~343, faltó implementar algún test de alguna task.

- [ ] **Step 2: Verificar que no quedó código muerto ni imports sin usar**

```bash
cd panel && for f in js/*.js; do echo "== $f"; grep -nE "^import" "$f"; done
```

Revisar a mano que cada nombre importado se use en su archivo. Candidatos conocidos a quedar huérfanos tras el refactor: `filtrarInstanciasParaVentana`/`filtrarInstanciasPorFecha` en `render.js` (reemplazados en la Task 9), `animarNumero` si la animación del donut quedó solo en `renderizarTab`, y `tareasBajaFrecuencia` en `render.js` (sigue usándose en `renderResumen`, no borrar).

- [ ] **Step 3: QA manual del recorrido completo**

```bash
cd panel && npm run fixture && npm run dev
```

Recorrer y confirmar cada punto. **Cualquier fallo acá es un bug de esta implementación, no una limitación del fixture:**

| # | Verificación | Esperado |
|---|---|---|
| 1 | El panel abre en Ejecutivo | KPI, delta, sparkline, 4 tiles, barra apilada, ranking de empresas, tabla de atención |
| 2 | Las 6 ventanas de tiempo | El ancla cambia de control y la etiqueta describe el período |
| 3 | `‹` `›` en cada ventana | Navega un período por click, sin saltear meses ni quincenas |
| 4 | Filtrar empresa + sucursal | Chips en el header, las 6 pestañas coherentes |
| 5 | Copiar la URL y abrirla en otra pestaña | Misma vista exacta |
| 6 | Botón atrás del navegador | Vuelve a la pestaña anterior |
| 7 | Recargar con filtros puestos | Los filtros siguen |
| 8 | Escribir rápido en un buscador | Sin jank, el cursor no salta, un solo render al parar |
| 9 | `Ctrl+K` con empresa / sucursal / tarea / pestaña | Los cuatro tipos navegan bien |
| 10 | `1`-`6`, `←`/`→`, `/`, `Esc`, `?` | Todos responden; ninguno roba teclas dentro de un input |
| 11 | Tema en los tres estados, con el sistema en claro y en oscuro | La elección explícita gana siempre |
| 12 | `Ctrl+P` en Ejecutivo y en Desglose | Encabezado con contexto, paleta clara, tablas completas |
| 13 | Tooltips con mouse, con teclado y en modo touch | Visibles en los tres |
| 14 | "Descargar vista" vs "Todo el año" | Alcances y nombres de archivo distintos |
| 15 | Cortar el servidor y volver el foco a la pestaña | El panel conserva los datos, sin error bloqueante |
| 16 | Zoom del navegador al 150% y ventana angosta (900 px) | Nada se superpone ni se corta |
| 17 | Criterio con `<`, `>`, `&`, `"` en Anomalías | Se ve el texto literal, sin HTML roto |
| 18 | El chat de IA sigue funcionando | Abre, responde y no quedó tapado por ningún overlay nuevo |

- [ ] **Step 4: Verificar que el chat no se rompió**

El chat lee `state.snapshot.instances` vía los closures que le pasa `initChat` (`app.js`). El refactor cambió `state.anio`/`state.mes` por `state.fecha`, pero **el chat nunca los usaba** (calcula sus propias ventanas). Confirmar de todos modos:

```bash
cd panel && grep -n "state\.\(anio\|mes\)" js/*.js
```

Esperado: sin resultados. Cualquier aparición es una referencia a un campo que ya no existe.

- [ ] **Step 5: Actualizar `CLAUDE.md`**

En la sección "Panel de Control", actualizar el diagrama de archivos y agregar las entradas nuevas. Contenido a agregar al final de la sección, antes de la subsección "Chat de IA":

```markdown
- **Rediseño e interactividad (2026-08-20):** seis frentes, todos del lado del cliente — spec en `docs/superpowers/specs/2026-08-20-panel-rediseno-interactivo-design.md`, plan en `docs/superpowers/plans/2026-08-20-panel-rediseno-interactivo.md`.
  - **`panel/js/state.js` (nuevo):** el estado de vista se serializa al hash de la URL (`serializarEstado`/`deserializarEstado`, funciones puras) — una vista es compartible por link y sobrevive el reload. La **fecha ancla (`state.fecha`) es la única fuente de verdad del período**: `anio`/`mes` se derivan con `anioMesDe` (`metrics.js`). Antes existían `state.anio` y `state.mes` por separado, lo que permitía estados internamente inconsistentes. Los `Set` de filas expandidas y el snapshot **no** se serializan a propósito (ensucian la URL sin aportar a una vista compartida).
  - **Render lazy:** `rerender()` (`app.js`) renderiza **solo la pestaña activa** y marca el resto como sucia; `activarTab` renderiza al mostrar. Antes se renderizaban las seis pestañas —incluidas las ocultas— en cada tecla de cualquier buscador. Si se agrega una pestaña, hay que sumarla a `TABS` (`state.js`) **y** a `renderizarTab` (`app.js`), o queda en blanco sin ningún error.
  - **Seis ventanas de tiempo** (`dia`/`semana`/`quincena`/`mes`/`trimestre`/`anio`) vía `filtrarPorVentana`/`filtrarPorVentanaSinFrecuencia` (`metrics.js`), que unifican el filtro de período. **`mes` y `anio` conservan su filtro histórico por `start_date`; las cuatro ventanas nuevas filtran por `due_date`** (igual que lo que ya hacía el chat con `filtrarInstanciasPorDia`/`PorRango`) — asimetría deliberada para que ningún número ya publicado cambiara. `frecuenciasParaVentana` define qué frecuencias entran al % de cada ventana con la regla "el período completo tiene que caber en la ventana".
  - **Deltas y tendencia:** `compararConPeriodoAnterior` y `serieDePeriodos` (`metrics.js`). **`deltaPuntos` es `null`, nunca 0, si alguno de los dos períodos no tiene instancias resueltas** — un período sin datos no es una caída a 0 (caso real: los primeros meses de una empresa recién cargada).
  - **Pestaña Ejecutivo** (`panel/js/ejecutivo.js`, primera y por defecto): KPI + delta + sparkline, cuatro tiles clickeables, distribución de estados, ranking comparativo de empresas y "Requiere atención". El **ranking de empresas ignora los filtros globales de empresa y sucursal a propósito** (sirve para comparar entre empresas), misma asimetría ya documentada para el modo "Por Empresa" de Evolución. El tile de anomalías emite el pseudo-filtro `periodoActual`, que `renderAnomalias` descarta antes de `aplicarFiltros` — sin eso filtraría por un campo inexistente y mostraría cero filas.
  - **Auto-refresh del navegador** (`panel/js/vivo.js`): revalida `/api/snapshot` cada 5 min y al volver el foco a la pestaña. **No cambia el cron:** `panel_snapshot.yml` sigue corriendo cada 3 horas con el mismo script, y `/api/snapshot` solo lee la clave de Upstash — cero requests extra a ClickUp. Si la revalidación falla, conserva el snapshot en memoria sin mostrar error bloqueante (un panel con datos de hace 20 minutos es mejor que un panel vacío).
  - **Tema claro/oscuro/sistema** (`panel/js/tema.js`, persistido en `localStorage`): `"sistema"` **no** estampa `data-theme` a propósito, para que el `@media (prefers-color-scheme: dark)` que ya existía siga actuando. La paleta oscura queda **duplicada** en el `@media` y en `:root[data-theme="oscuro"]`, y la clara se redeclara en `:root[data-theme="claro"]` — necesario para que el modo claro explícito gane cuando el sistema está en oscuro (una `@media` no se puede reusar como selector).
  - **Paleta de comandos `Ctrl+K`** (`panel/js/atajos.js`) y atajos `1-6`/`←→`/`/`/`Esc`/`?`. El índice de sucursales se agrupa por **empresa+sucursal**, no solo sucursal: `MATRIZ` la comparten 14 empresas en el Excel real.
  - **Vista imprimible** (`@media print`): fuerza la paleta clara, expande las tablas (sin scroll interno), oculta el chrome e imprime un encabezado con empresa/sucursal/período. En el heatmap de Evolución la celda pasa a borde negro con el número, porque el color de fondo no sobrevive al blanco y negro.
  - **El CSV ahora exporta la vista filtrada** ("Descargar vista"), con un botón aparte para el dataset completo ("Todo el año"). Antes exportaba siempre `state.snapshot.instances` completo ignorando los filtros, así que el archivo no coincidía con lo que el usuario veía.
  - **QA local:** `cd panel && npm run fixture && npm run dev` levanta el panel en `http://localhost:4321` contra un snapshot sintético (`panel/dev-server.mjs`, `panel/fixtures/generar-demo.mjs`), sin necesidad de `vercel dev` ni variables de entorno. El login acepta cualquier contraseña: **es solo para desarrollo local, nunca se despliega**.
```

- [ ] **Step 6: Verificar que la documentación no contradice el código**

```bash
cd panel && grep -n "INTERVALO_REVALIDACION_MS" js/vivo.js && grep -c "test(" js/*.test.js
```

Confirmar que el intervalo documentado (5 min) es el del código y que el conteo de tests coincide con lo anotado en el paso 1.

- [ ] **Step 7: Commit**

```bash
git add CLAUDE.md docs/superpowers/plans/2026-08-20-panel-rediseno-interactivo.md
git commit -m "docs: documentar el rediseno e interactividad del Panel de Control"
```

---

## Autorrevisión del plan

Chequeo del plan contra el spec, hecho después de escribirlo.

**Cobertura del spec:**

| Sección del spec | Tasks que la implementan |
|---|---|
| W1 — estado, URL, render lazy | 2, 3, 4, 5, 6 |
| W2 — ventanas de tiempo reales | 7, 8, 9 |
| W3 — deltas contra el período anterior | 10, 12 |
| W4 — pestaña Ejecutivo | 11, 12, 13, 14 |
| W5 — rediseño visual | 15, 16, 17, 18 |
| W6 — dinamismo | 19, 20, 21 |
| Arreglos al pasar (CSV filtrado) | 22 |
| Arreglos al pasar (donut sin leer el DOM) | 6 |
| Estrategia de testing (TDD + QA manual) | Todas; 1 provee la herramienta, 23 el cierre |
| Fuera de alcance (backend, chat, mobile, roles) | Ninguna task los toca; 23 verifica que el chat siga funcionando |

**Consistencia de nombres verificada entre tasks:**
- `state.fecha` como ancla única: introducida en la Task 2, consumida en 4, 8, 9, 10, 19, 21, 22.
- `filtrarPorVentana` / `filtrarPorVentanaSinFrecuencia`: definidas en la Task 7, consumidas en 9, 10, 13, 22.
- `desplazarAncla`: definida en la Task 8, consumida en 9, 10, 21.
- `etiquetaPeriodo`: definida en la Task 9, consumida en 17, 18, 22.
- `indicadorDeltaHTML` / `sparklineSVG` / `barraApiladaHTML`: definidas en la Task 12, consumidas en 13.
- `TABS`: definida en la Task 2, consumida en 5, 21.
- `renderEjecutivo`: stub en la Task 5, implementación real en la 13, cableado en la 14.

**Conteo de tests esperado por fase** (para detectar una task implementada a medias): 238 al empezar → 251 (Fase 1) → 272 (Fase 2) → 305 (Fase 4) → 318 (Fase 5) → 339 (Fase 6) → 343 (Fase 7).

**Riesgos de ejecución, con su mitigación en el plan:**
- El import de `ejecutivo.js` en la Task 5 rompería el panel antes de la Task 13 → la Task 5 crea el stub en su paso 2.
- Mover `display: flex` de `#tabs` a `.tabs-lista` puede descolocar `#tabs-indicador` (posicionado en absoluto) → la Task 15 lo señala explícitamente y su verificación manual lo cubre.
- `activarTab` + `rerender` en el handler de atajos duplica el render → la Task 21 lo resuelve quitando el `rerender()` redundante.
- Un snapshot nuevo puede dejar `state.sucursal` apuntando a una sucursal renombrada → la Task 19 valida contra `sucursalesDeEmpresa` antes de sincronizar los controles.
