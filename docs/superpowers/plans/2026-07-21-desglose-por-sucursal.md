# Desglose por sucursal en la tabla "Por Código de Tarea" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la pestaña Desglose del Panel de Control, la tabla "Por Código de Tarea" deja de mostrar una columna `Frecuencia` engañosa (hoy toma la frecuencia de la primera instancia encontrada, sin importar sucursal) y en su lugar cada fila de código es expandible: al hacer click se despliegan sub-filas, una por sucursal, con su propia frecuencia, esperadas, cumplidas, % y días de atraso.

**Architecture:** Cambio 100% frontend sobre datos que el panel ya tiene cargados en memoria (`state.snapshot.instances`) — sin endpoint nuevo, sin tocar `generar_snapshot_panel.py`. Una función pura nueva en `panel/js/metrics.js` (`desglosePorSucursal`) agrupa las instancias de un código por sucursal. `panel/js/render.js` deja de calcular una única frecuencia por código y en su lugar renderiza, por cada fila de código, un ícono expandir/colapsar; si el código está en el nuevo `state.desgloseExpandido` (un `Set`), agrega sub-filas de sucursal debajo usando esa función. `panel/js/app.js` mantiene el `Set` en el estado y hace toggle al hacer click en la fila.

**Tech Stack:** JavaScript ES modules sin frameworks (`panel/js/`), `node --test` como runner de tests (`cd panel && npm test`).

## Global Constraints

- La fila principal de código sigue mostrando el agregado real de todas las sucursales (Esperadas, Cumplidas, %, Días de atraso) — nunca cambia de significado, solo pierde la columna `Frecuencia`.
- El comportamiento de expandir/colapsar aplica a **todas** las filas de código, no solo a las de frecuencia mixta.
- Se pueden tener varias filas expandidas a la vez — no es un acordeón exclusivo de una sola fila.
- El desglose por sucursal respeta el mismo conjunto de instancias que ya determina la fila agregada de ese código (`instanciasParaTabla` en `renderDesglose` — ya filtrado por ventana y por el filtro activo de la tabla).
- Orden alfabético por sucursal dentro del desglose (es una vista de detalle, no un ranking).
- No se agrega ningún endpoint nuevo en `panel/api/` ni ninguna env var nueva en Vercel.
- No se persiste `desgloseExpandido` en localStorage ni en la URL — vive solo en memoria durante la sesión del navegador, se resetea al recargar la página.

---

### Task 1: `metrics.js` — función `desglosePorSucursal`

**Files:**
- Modify: `panel/js/metrics.js:140-151` (agregar función nueva después de `agruparYCalcularAtraso`, antes de `tendenciaMensual`)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `agruparYCalcular(instances, campo, now)` y `agruparYCalcularAtraso(instances, campo, now)`, ya existentes en el mismo archivo (`metrics.js:21-32` y `140-151`).
- Produces: `desglosePorSucursal(instances: array, cod: number, now?: Date) -> Array<{ sucursal: string, esperadas: number, cumplidas: number, porcentaje: number|null, frecuencia: string, atrasoPromedioDias: number|null }>`, ordenado alfabéticamente por `sucursal`. La Task 2 llama a esta función exactamente con esta firma y forma de retorno.

- [ ] **Step 1: Escribir los tests que fallan**

Abrir `panel/js/metrics.test.js`. Agregar, después del test `"agruparYCalcularAtraso: agrupa el atraso por el campo dado"` (línea 236-245) y antes del test `"tendenciaMensual: ..."`:

```javascript
test("desglosePorSucursal: agrupa las instancias de un código por sucursal, con su propia frecuencia y atraso", () => {
  const instances = [
    { cod: 115, sucursal: "MATRIZ", frecuencia: "Mensual", status_type: "closed", date_closed: "2026-07-05T00:00:00Z", due_date: "2026-07-10T00:00:00Z" },
    { cod: 115, sucursal: "CDE", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-10T00:00:00Z" },
    { cod: 999, sucursal: "MATRIZ", frecuencia: "Semanal", status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }, // otro codigo, se excluye
  ];
  const result = desglosePorSucursal(instances, 115, NOW);
  assert.deepEqual(result, [
    { sucursal: "CDE", esperadas: 1, cumplidas: 0, porcentaje: 0, frecuencia: "Diario", atrasoPromedioDias: 6 },
    { sucursal: "MATRIZ", esperadas: 1, cumplidas: 1, porcentaje: 100, frecuencia: "Mensual", atrasoPromedioDias: null },
  ]);
});

test("desglosePorSucursal: ordena alfabéticamente por sucursal, no por porcentaje", () => {
  const instances = [
    { cod: 1, sucursal: "VILLA ELISA", frecuencia: "Diario", status_type: "closed", date_closed: "2026-07-01T00:00:00Z", due_date: "2026-07-01T23:59:00Z" },
    { cod: 1, sucursal: "CDE", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
  ];
  const result = desglosePorSucursal(instances, 1, NOW);
  // CDE (0%) queda antes que VILLA ELISA (100%): si estuviera ordenado por %
  // desc, el orden sería el inverso. Confirma que el criterio es alfabético.
  assert.deepEqual(result.map((r) => r.sucursal), ["CDE", "VILLA ELISA"]);
  assert.equal(result[0].porcentaje, 0);
  assert.equal(result[1].porcentaje, 100);
});
```

También agregar `desglosePorSucursal` al import de la línea 3 del archivo:

```javascript
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, diasAtraso, atrasoAgregado, agruparYCalcularAtraso, tendenciaMensual, desglosePorSucursal } from "./metrics.js";
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — `desglosePorSucursal is not a function` (o `undefined`) en los dos tests nuevos.

- [ ] **Step 3: Implementar**

En `panel/js/metrics.js`, agregar esta función después de `agruparYCalcularAtraso` (después de la línea 151, antes de `export function tendenciaMensual`):

```javascript
export function desglosePorSucursal(instances, cod, now = new Date()) {
  const delCod = instances.filter((i) => i.cod === cod);
  const porSucursal = agruparYCalcular(delCod, "sucursal", now);
  const atrasoPorSucursal = new Map(
    agruparYCalcularAtraso(delCod, "sucursal", now).map((a) => [a.sucursal, a])
  );
  const frecuenciaDe = (sucursal) => delCod.find((i) => i.sucursal === sucursal)?.frecuencia ?? "";

  return porSucursal
    .map((s) => ({
      ...s,
      frecuencia: frecuenciaDe(s.sucursal),
      atrasoPromedioDias: atrasoPorSucursal.get(s.sucursal)?.promedioDias ?? null,
    }))
    .sort((a, b) => a.sucursal.localeCompare(b.sucursal));
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && npm test`
Expected: PASS (todos, incluidos los 2 nuevos)

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar desglosePorSucursal para el detalle por sucursal en Desglose"
```

---

### Task 2: `render.js` — quitar columna Frecuencia, agregar filas expandibles

**Files:**
- Modify: `panel/js/render.js:1-6` (import)
- Modify: `panel/js/render.js:85-180` (`renderDesglose`, reemplazo completo + 2 funciones auxiliares nuevas)

**Interfaces:**
- Consumes: `desglosePorSucursal(instances, cod, now?)` de la Task 1.
- Produces: `renderDesglose(container, instances, opts)` ahora acepta un campo nuevo en `opts`: `desgloseExpandido` (un `Set<number>` de códigos expandidos, default `new Set()` si no se pasa). Cada fila de código en el HTML resultante lleva `data-toggle-expandir data-cod="{cod}"` — la Task 3 escucha clicks en `[data-toggle-expandir]` y lee `dataset.cod`.

- [ ] **Step 1: Actualizar el import**

En `panel/js/render.js`, reemplazar las líneas 1-5:

```javascript
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregado, agruparYCalcularAtraso, tendenciaMensual, desglosePorSucursal,
} from "./metrics.js";
```

- [ ] **Step 2: Agregar las funciones auxiliares de fila, antes de `renderDesglose`**

En `panel/js/render.js`, insertar estas dos funciones justo antes de `export function renderDesglose` (línea 85):

```javascript
function filaDetalleSucursalHTML(s) {
  return `
    <tr class="fila-detalle-sucursal fila-${clasificar(s.porcentaje)}">
      <td></td>
      <td colspan="3">↳ ${escapeHtml(s.sucursal)} · ${escapeHtml(s.frecuencia)}</td>
      <td>${s.esperadas}</td><td>${s.cumplidas}</td>
      <td>${s.porcentaje === null ? "Sin datos aún" : s.porcentaje + "%"}</td>
      <td>${s.atrasoPromedioDias === null ? "—" : s.atrasoPromedioDias + " d"}</td>
    </tr>`;
}

function filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido) {
  const expandida = desgloseExpandido.has(c.cod);
  const filaPrincipal = `
    <tr class="fila-${clasificar(c.porcentaje)} fila-codigo" data-toggle-expandir data-cod="${c.cod}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td>${c.cod}</td><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.area)}</td>
      <td>${c.esperadas}</td><td>${c.cumplidas}</td>
      <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
      <td>${c.atrasoPromedioDias === null ? "—" : c.atrasoPromedioDias + " d"}</td>
    </tr>`;
  if (!expandida) return filaPrincipal;
  const sucursales = desglosePorSucursal(instanciasParaTabla, c.cod);
  return filaPrincipal + sucursales.map(filaDetalleSucursalHTML).join("");
}
```

- [ ] **Step 3: Reemplazar `renderDesglose` completo**

Reemplazar toda la función `renderDesglose` (línea 85 hasta la línea 180, el `export function renderDesglose(...) { ... }` completo) por:

```javascript
export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor, filtro, orden, busqueda, desgloseExpandido = new Set() }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });

  const instanciasParaGrafico = agruparPor === "responsable"
    ? filtradas.map((i) => ({ ...i, responsable: i.responsable || "Sin responsable" }))
    : filtradas;
  const grupos = agruparYCalcular(instanciasParaGrafico, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";

  const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
  const instanciasParaTabla = (filtro && filtro.tab === "desglose" && !filtroEsClasificacion)
    ? filtradas.filter((i) => {
        const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
        return String(valor) === String(filtro.valor);
      })
    : filtradas;

  let porCodigo = agruparYCalcular(instanciasParaTabla, "cod")
    .map((c) => ({ ...c, nombre: nombreDe(c.cod), area: areaDe(c.cod) }));

  if (filtroEsClasificacion) {
    porCodigo = porCodigo.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }

  const atrasoPorCod = new Map(agruparYCalcularAtraso(instanciasParaTabla, "cod").map((a) => [a.cod, a]));
  porCodigo = porCodigo.map((c) => ({ ...c, atrasoPromedioDias: atrasoPorCod.get(c.cod)?.promedioDias ?? null }));

  if (busqueda) {
    const q = busqueda.toLowerCase();
    porCodigo = porCodigo.filter((c) => String(c.cod).includes(q) || c.nombre.toLowerCase().includes(q));
  }
  if (orden) {
    const { campo, dir } = orden;
    porCodigo = [...porCodigo].sort((a, b) => {
      const va = a[campo] ?? -1, vb = b[campo] ?? -1;
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  const tendencia = ventana === "anio" ? tendenciaMensual(filtradas) : null;

  container.innerHTML = `
    <div class="toggle" id="toggle-agrupar" role="group" aria-label="Agrupar por">
      <button type="button" class="toggle-btn${agruparPor === "area" ? " toggle-activo" : ""}" data-agrupar-por="area">Área de Control</button>
      <button type="button" class="toggle-btn${agruparPor === "frecuencia" ? " toggle-activo" : ""}" data-agrupar-por="frecuencia">Frecuencia</button>
      <button type="button" class="toggle-btn${agruparPor === "sucursal" ? " toggle-activo" : ""}" data-agrupar-por="sucursal">Sucursal</button>
      <button type="button" class="toggle-btn${agruparPor === "responsable" ? " toggle-activo" : ""}" data-agrupar-por="responsable">Responsable</button>
    </div>
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtro.valor)} <button data-limpiar-filtro>✕</button></div>` : ""}
    <div class="grafico-barras">
      ${grupos.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` :
        grupos.map((g) => barraHorizontalHTML({
          id: `grupo-${g[agruparPor]}`,
          label: g[agruparPor],
          porcentaje: g.porcentaje,
          color: clasificar(g.porcentaje),
          filtroCampo: agruparPor,
          filtroValor: g[agruparPor],
          activa: filtro && filtro.tab === "desglose" && filtro.campo === agruparPor && String(filtro.valor) === String(g[agruparPor]),
        })).join("")}
    </div>
    ${tendencia ? `
      <h3>Evolución mensual</h3>
      <div class="tendencia-mensual">
        ${tendencia.map((t, idx) => barraVerticalHTML({
          id: `mes-${t.mes}`, label: NOMBRES_MES[idx], porcentaje: t.porcentaje, color: clasificar(t.porcentaje),
        })).join("")}
      </div>` : ""}
    <h3>Por Código de Tarea</h3>
    <input type="search" id="desglose-buscador" placeholder="Buscar por código o nombre" value="${escapeHtml(busqueda ?? "")}" />
    ${porCodigo.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        <th></th>
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("area", "Área", orden)}
        ${encabezadoOrdenable("esperadas", "Esperadas", orden)}
        ${encabezadoOrdenable("cumplidas", "Cumplidas", orden)}
        ${encabezadoOrdenable("porcentaje", "%", orden)}
        ${encabezadoOrdenable("atrasoPromedioDias", "Días de atraso", orden)}
      </tr></thead><tbody>
        ${porCodigo.map((c) => filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido)).join("")}
      </tbody></table></div>`}
  `;
}
```

Nota sobre lo que cambió respecto al original: se eliminó la función `frecuenciaDe`, su uso en el `.map` que arma `porCodigo`, y la columna/header `Frecuencia` de la tabla — todo lo demás (gráfico de barras, toggle agrupar, tendencia mensual, búsqueda, orden) queda idéntico.

- [ ] **Step 4: Correr la suite de JS para descartar regresiones**

Run: `cd panel && npm test`
Expected: PASS (no hay archivo `render.test.js` — mismo patrón ya existente en este proyecto, ver `panel/js/app.js` que tampoco tiene test file — pero confirma que no rompiste nada de `metrics.test.js`/`charts.test.js`/`export.test.js`)

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: reemplazar columna Frecuencia por filas expandibles por sucursal en Desglose"
```

---

### Task 3: `app.js` + `styles.css` — estado de expansión, wiring y estilos

**Files:**
- Modify: `panel/js/app.js:5-18` (`state`)
- Modify: `panel/js/app.js:84-88` (llamada a `renderDesglose` en `rerender()`)
- Modify: `panel/js/app.js:151-156` (agregar rama nueva en el listener de click de `wireFiltros()`)
- Modify: `panel/styles.css` (agregar reglas nuevas cerca de la línea 203, junto a `tr.fila-alto, ...`)

**Interfaces:**
- Consumes: nada nuevo de otros archivos — usa las clases/atributos que la Task 2 ya deja en el HTML (`[data-toggle-expandir]`, `dataset.cod`) y el parámetro `desgloseExpandido` que la Task 2 ya acepta en `renderDesglose`.

- [ ] **Step 1: Agregar el estado**

En `panel/js/app.js`, en el objeto `state` (líneas 5-18), agregar el campo nuevo después de `desgloseBusqueda: ""`:

```javascript
const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
  agruparPor: "area",
  desgloseOrden: null,
  desgloseBusqueda: "",
  desgloseExpandido: new Set(),
  anomaliasOrden: null,
  anomaliasBusqueda: "",
};
```

- [ ] **Step 2: Pasar el estado a `renderDesglose`**

En `panel/js/app.js`, dentro de `rerender()` (líneas 84-88), reemplazar la llamada a `renderDesglose`:

```javascript
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: state.agruparPor, filtro: state.filtro,
    orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
    desgloseExpandido: state.desgloseExpandido,
  });
```

- [ ] **Step 3: Wirear el click de expandir/colapsar**

En `panel/js/app.js`, dentro de `wireFiltros()`, en el listener `document.querySelector("main").addEventListener("click", (e) => { ... })`, agregar esta rama nueva justo después del bloque `agruparEl` (después de la línea que cierra `if (agruparEl) { ... }`, antes del bloque `ordenEl`):

```javascript
    const expandirEl = e.target.closest("[data-toggle-expandir]");
    if (expandirEl) {
      const cod = Number(expandirEl.dataset.cod);
      if (state.desgloseExpandido.has(cod)) state.desgloseExpandido.delete(cod);
      else state.desgloseExpandido.add(cod);
      rerender();
      return;
    }
```

No hace falta tocar el listener de `keydown` (ya maneja Enter/Espacio para cualquier `[role="button"]`, y las filas de código ya llevan ese atributo desde la Task 2).

- [ ] **Step 4: Agregar los estilos**

En `panel/styles.css`, después de la línea `tr.fila-alto, tr.fila-medio, tr.fila-bajo, tr.fila-sin_datos { background: var(--color-bg-card); }` (línea 203), agregar:

```css
.fila-codigo { cursor: pointer; }
.fila-codigo:hover { background: var(--color-bg); }
.celda-expandir { width: 24px; text-align: center; color: var(--color-texto-secundario); }
.fila-detalle-sucursal { background: var(--color-bg); color: var(--color-texto-secundario); font-size: 0.9rem; }
```

- [ ] **Step 5: Correr la suite de JS para descartar regresiones**

Run: `cd panel && npm test`
Expected: PASS (el wiring de DOM y los estilos no tienen test automatizado — mismo patrón que el resto de `app.js`/`styles.css` — pero confirma que `metrics.test.js`/`charts.test.js`/`export.test.js` siguen pasando)

- [ ] **Step 6: Verificación manual**

Si hay Vercel CLI disponible (`vercel dev` desde `panel/`, con `.env` cargado con `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`/`PANEL_PASSWORD`/`PANEL_SESSION_SECRET`): iniciar sesión, ir a la pestaña Desglose, y confirmar:
- La tabla "Por Código de Tarea" ya no tiene columna "Frecuencia".
- Cada fila de código muestra un ícono ▸ a la izquierda; al hacer click en cualquier parte de la fila (no solo el ícono), el ícono cambia a ▼ y aparecen debajo una o más sub-filas indentadas/con fondo distinto, una por sucursal, con el formato "↳ SUCURSAL · FRECUENCIA" y sus propias columnas Esperadas/Cumplidas/%/Días de atraso.
- Click de nuevo en la misma fila la colapsa (vuelve a ▸ y desaparecen las sub-filas).
- Expandir dos códigos distintos deja ambos expandidos a la vez (no se cierra uno al abrir el otro).
- Con teclado: al enfocar una fila de código con Tab y presionar Enter o Espacio, expande/colapsa igual que el click.
- Buscar por código/nombre sigue filtrando solo las filas de código (si una fila filtrada estaba expandida, sus sub-filas se ocultan junto con ella).
- Ordenar por cualquier columna (Código, Nombre, Área, Esperadas, Cumplidas, %, Días de atraso) sigue funcionando sobre las filas de código.
- Buscar un código con frecuencia mixta entre sucursales (ej. Tarea 115 si existe en los datos reales) y confirmar que la fila principal muestra el agregado correcto sin ninguna frecuencia, y que al expandir se ve la frecuencia real de cada sucursal.

Si no hay Vercel CLI disponible en este entorno: dejar constancia en el mensaje de cierre de la tarea de que la verificación manual queda pendiente para quien despliegue el cambio, y confiar en la cobertura de `metrics.test.js` (Task 1) para la lógica de agregación.

- [ ] **Step 7: Commit**

```bash
git add panel/js/app.js panel/styles.css
git commit -m "feat: expandir/colapsar detalle por sucursal en la tabla Por Codigo de Tarea"
```

---

## Notas para quien ejecute este plan

- El spec (`docs/superpowers/specs/2026-07-21-desglose-por-sucursal-design.md`) menciona una "rotación del ícono ▸→▼ vía transición CSS simple". La implementación de este plan reemplaza directamente el glifo (▸ por ▼) en el HTML generado en cada `rerender()`, en vez de animar una rotación CSS — porque `renderDesglose` reemplaza `container.innerHTML` por completo en cada render, no hay un nodo DOM persistente al que aplicarle una transición, así que una transición CSS no tendría ningún efecto visible. El resultado funcional (el ícono cambia al expandir) es el mismo.
- No se modifica `panel/js/export.js` (descarga de CSV) ni `generar_snapshot_panel.py` — ningún dato nuevo se necesita en el snapshot, `desglosePorSucursal` opera sobre los mismos campos (`cod`, `sucursal`, `frecuencia`, `status_type`, `due_date`, `date_closed`) que el snapshot ya expone hoy.
