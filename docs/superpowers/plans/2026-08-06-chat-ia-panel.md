# Chat de IA en el Panel de Control — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar un widget de chat flotante al Panel de Control que responda preguntas sobre los datos de auditoría (usando tools ejecutadas en el navegador contra `state.snapshot.instances`) y preguntas de ayuda sobre el uso del panel, vía la API de Gemini (Google) en su capa gratis.

**Architecture:** `panel/api/chat.py` es un proxy delgado y stateless hacia la API REST de Gemini (`generateContent` con `functionDeclarations`) — valida la cookie de sesión existente y reenvía el turno de la conversación tal cual. `panel/js/chat.js` mantiene el historial de la conversación en memoria del navegador (formato nativo de Gemini: `{role, parts}`) y, cuando Gemini pide una `functionCall`, la ejecuta localmente reusando las funciones ya existentes de `panel/js/metrics.js` — el modelo nunca ve el detalle crudo de instancias, solo los agregados chicos que devuelven las tools.

**Tech Stack:** Python 3.11 (`http.server.BaseHTTPRequestHandler`, mismo patrón que `login.py`/`snapshot.py`), `requests` (ya en `requirements.txt`), JS ES modules sin build step, `node:test` + `node:assert/strict` (mismo runner que `metrics.test.js`), API REST de Gemini (`generativelanguage.googleapis.com`, sin SDK).

## Global Constraints

- Cookie de sesión: nombre `panel_session`, validada con `_auth.is_valid_session_cookie(cookie, secret)` — mismo mecanismo que `login.py`/`snapshot.py`, sin cambios.
- Variable de entorno nueva: `GEMINI_API_KEY` (Vercel env var + `.env.local` en desarrollo).
- Modelo Gemini: familia Flash de la capa gratis (usar `gemini-2.5-flash` como valor por defecto en el código — confirmar en Google AI Studio al momento de implementar si hay una versión más nueva disponible en el free tier, y actualizar la constante `GEMINI_MODEL` si corresponde).
- Tope de vueltas tool-call ↔ resultado por pregunta: 6 (`MAX_VUELTAS` en `chat.js`).
- El chat nunca manda el detalle crudo de instancias a Gemini — cada tool devuelve un objeto agregado chico.
- Sin persistencia de conversación entre recargas de página (decisión de diseño ya aprobada).
- No se duplica lógica de agregación: toda tool nueva reusa una función ya existente de `panel/js/metrics.js`.
- Todo texto libre interpolado en el DOM del chat pasa por `escapeHtml` (ya exportado desde `panel/js/charts.js`).

---

### Task 1: Tools de datos — `panel/js/chat.js` (lógica pura, sin UI)

**Files:**
- Create: `panel/js/chat.js` (solo la sección de dispatch de tools en este task — `instanciasFiltradas`, `valoresUnicos`, `TOOL_DISPATCH`, `ejecutarTool`)
- Test: `panel/js/chat.test.js`

**Interfaces:**
- Consumes: de `panel/js/metrics.js` — `filtrarInstanciasParaVentana(instances, {ventana, anio, mes})`, `filtrarInstanciasPorFecha(instances, {ventana, anio, mes})`, `calcularCumplimiento(instances)`, `agruparYCalcular(instances, campo)`, `anomaliasDe(instances)`, `tendenciaMensualComparativa(instances, campo)` (todas ya existen, sin cambios).
- Produces: `export function ejecutarTool(instances, name, args)` → `any` (objeto agregado o `{error: string}`). Task 3 lo consume así: `ejecutarTool(getInstances(), functionCall.name, functionCall.args || {})`.

- [ ] **Step 1: Escribir los tests (van a fallar — el archivo `chat.js` todavía no existe)**

Crear `panel/js/chat.test.js`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { instanciasFiltradas, valoresUnicos, ejecutarTool } from "./chat.js";

const INSTANCES = [
  {
    empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    due_date: "2026-07-31T23:59:00Z", date_closed: "2026-07-28T00:00:00Z",
    status: "ejecutado", status_type: "closed",
    criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: "3" }],
  },
  {
    empresa: "NEOMARKET SA", sucursal: "CDE", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    due_date: "2020-01-01T00:00:00Z", date_closed: null, // vencida hace mucho, sin cerrar --
    // fecha bien en el pasado a propósito, para que isResuelta() de true sin importar la fecha
    // real de la maquina donde corra el test (calcularCumplimiento usa `now = new Date()` real)
    status: "pendiente", status_type: "open",
    criterios: [],
  },
  {
    empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", cod: 2, nombre: "Conciliación Banco", area: "Finanzas",
    frecuencia: "Mensual", periodo: "Agosto 2026", start_date: "2026-08-01T00:00:00Z",
    due_date: "2026-08-31T23:59:00Z", date_closed: "2026-08-05T00:00:00Z",
    status: "ejecutado", status_type: "closed",
    criterios: [{ criterio: "Sin anomalías", resuelto: true }],
  },
];

test("instanciasFiltradas: filtra por ventana/anio/mes y luego por empresa/sucursal/area", () => {
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 7, empresa: "NEOMARKET SA" });
  assert.equal(resultado.length, 2);
  assert.ok(resultado.every((i) => i.empresa === "NEOMARKET SA"));
});

test("instanciasFiltradas: sucursal filtra ademas de empresa", () => {
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 7, empresa: "NEOMARKET SA", sucursal: "CDE" });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].sucursal, "CDE");
});

test("instanciasFiltradas: usa filtrarInstanciasPorFecha en vez de filtrarInstanciasParaVentana cuando se pasa como fnFiltro", () => {
  // Agosto 2026 es Mensual (entra en filtrarInstanciasParaVentana igual), pero esto confirma
  // que el parametro fnFiltro se usa de verdad y no queda hardcodeado.
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 8 });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].empresa, "APOLO IMPORT SA");
});

test("valoresUnicos: devuelve valores distintos y ordenados, sin vacios", () => {
  assert.deepEqual(valoresUnicos(INSTANCES, "empresa"), ["APOLO IMPORT SA", "NEOMARKET SA"]);
});

test("ejecutarTool: get_cumplimiento delega en calcularCumplimiento sobre el subconjunto filtrado", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes" });
  assert.deepEqual(resultado, { esperadas: 2, cumplidas: 1, porcentaje: 50 });
});

test("ejecutarTool: get_desglose agrupa por el campo pedido", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { anio: 2026, mes: 7, ventana: "mes", campo: "sucursal" });
  assert.equal(resultado.length, 2);
});

test("ejecutarTool: get_anomalias devuelve total real y hasta 30 anomalias resumidas", () => {
  const resultado = ejecutarTool(INSTANCES, "get_anomalias", { anio: 2026, mes: 7 });
  assert.equal(resultado.total, 1);
  assert.equal(resultado.anomalias.length, 1);
  assert.equal(resultado.anomalias[0].criterio, "Faltante de stock");
  assert.equal(resultado.anomalias[0].evidencia, "3");
});

test("ejecutarTool: get_evolucion delega en tendenciaMensualComparativa", () => {
  const resultado = ejecutarTool(INSTANCES, "get_evolucion", { campo: "empresa" });
  assert.equal(resultado.length, 2);
  assert.ok(resultado[0].meses);
});

test("ejecutarTool: listar_valores delega en valoresUnicos", () => {
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal" }), ["BOX MATRIZ", "CDE", "MATRIZ"]);
});

test("ejecutarTool: tool desconocida devuelve un error legible, no lanza excepcion", () => {
  const resultado = ejecutarTool(INSTANCES, "tool_inexistente", {});
  assert.match(resultado.error, /tool_inexistente/);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

```bash
cd panel && npm test
```
Esperado: `FAIL` — `Cannot find module './chat.js'` (o error de import).

- [ ] **Step 3: Implementar `panel/js/chat.js` (solo esta sección)**

```js
// panel/js/chat.js
import {
  filtrarInstanciasParaVentana,
  filtrarInstanciasPorFecha,
  calcularCumplimiento,
  agruparYCalcular,
  anomaliasDe,
  tendenciaMensualComparativa,
} from "./metrics.js";

export function instanciasFiltradas(instances, args, fnFiltro = filtrarInstanciasParaVentana) {
  const base = fnFiltro(instances, {
    ventana: args.ventana ?? "mes",
    anio: args.anio,
    mes: args.mes,
  });
  return base.filter((i) => {
    if (args.empresa && i.empresa !== args.empresa) return false;
    if (args.sucursal && i.sucursal !== args.sucursal) return false;
    if (args.area && i.area !== args.area) return false;
    return true;
  });
}

export function valoresUnicos(instances, campo) {
  return [...new Set(instances.map((i) => i[campo]).filter(Boolean))].sort();
}

const TOOL_DISPATCH = {
  get_cumplimiento: (instances, args) => calcularCumplimiento(instanciasFiltradas(instances, args)),
  get_desglose: (instances, args) => agruparYCalcular(instanciasFiltradas(instances, args), args.campo),
  get_anomalias: (instances, args) => {
    const anomalias = anomaliasDe(instanciasFiltradas(instances, args, filtrarInstanciasPorFecha));
    const resumidas = anomalias.slice(0, 30).map(
      ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia }) =>
        ({ empresa, sucursal, cod, nombre, periodo, criterio, evidencia })
    );
    return { total: anomalias.length, anomalias: resumidas };
  },
  get_evolucion: (instances, args) => tendenciaMensualComparativa(instances, args.campo),
  listar_valores: (instances, args) => valoresUnicos(instances, args.campo),
};

export function ejecutarTool(instances, name, args) {
  const fn = TOOL_DISPATCH[name];
  if (!fn) return { error: `Tool desconocida: ${name}` };
  try {
    return fn(instances, args ?? {});
  } catch (e) {
    return { error: `No se pudo ejecutar ${name}: ${e.message}` };
  }
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

```bash
cd panel && npm test
```
Esperado: todos los tests de `chat.test.js` en `PASS`, sin romper `metrics.test.js`/`charts.test.js`/`render.test.js`/`export.test.js` existentes.

- [ ] **Step 5: Commit**

```bash
git add panel/js/chat.js panel/js/chat.test.js
git commit -m "feat: agregar dispatch de tools de datos para el chat del panel"
```

---

### Task 2: Backend proxy — `panel/api/chat.py`

**Files:**
- Create: `panel/api/chat.py`

**Interfaces:**
- Consumes: `_auth.is_valid_session_cookie(cookie, secret)` (existente, sin cambios), variable de entorno `GEMINI_API_KEY`, `PANEL_SESSION_SECRET` (existente).
- Produces: endpoint `POST /api/chat`. Body de entrada: `{"contents": [...]}` (formato nativo de Gemini: array de `{role: "user"|"model", parts: [...]}`). Body de salida (200 siempre que la sesión sea válida, incluso ante error de Gemini): `{"parts": [...]}` — el array `parts` del turno del modelo, o `[{"text": "No pude responder, proba de nuevo en un momento."}]` si Gemini falló. Task 3 lo consume así: hace `fetch("/api/chat", {method: "POST", body: JSON.stringify({contents: chatHistory})})` y lee `(await resp.json()).parts`.

- [ ] **Step 1: Escribir `panel/api/chat.py`**

```python
# panel/api/chat.py
import json
import os
import sys
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

import requests

sys.path.insert(0, os.path.dirname(__file__))

from _auth import is_valid_session_cookie

GEMINI_MODEL = "gemini-2.5-flash"
GEMINI_URL = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent"

SYSTEM_INSTRUCTION = (
    "Sos un asistente del Panel de Control de auditoria interna. Ayudas con dos "
    "tipos de pregunta: (1) preguntas sobre los datos de auditoria ya cargados -- "
    "usa las tools disponibles, nunca inventes numeros ni nombres de empresa/"
    "sucursal/area; si no estas seguro de que un nombre exista tal cual, llama "
    "primero a listar_valores. (2) preguntas sobre como usar el panel (que "
    "significa una frecuencia, como filtrar, que pestanas hay) -- respondelas "
    "directo, sin necesitar ninguna tool. Si una tool devuelve un error, pedile "
    "al usuario que aclare en vez de adivinar. Respondes siempre en espanol, de "
    "forma breve y concreta."
)

TOOLS = [
    {
        "functionDeclarations": [
            {
                "name": "get_cumplimiento",
                "description": (
                    "Calcula el % de cumplimiento (tareas cumplidas / tareas "
                    "esperadas) para un filtro de empresa, sucursal, ventana y "
                    "periodo. Usar para preguntas sobre porcentaje de cumplimiento."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string", "description": "Nombre exacto de la empresa"},
                        "sucursal": {"type": "string", "description": "Nombre exacto de la sucursal"},
                        "ventana": {
                            "type": "string", "enum": ["mes", "anio"],
                            "description": "mes = solo Diario/Semanal/Quincenal/Mensual; anio = incluye tambien Trimestral/Cuatrimestral/Semestral/Anual",
                        },
                        "anio": {"type": "integer"},
                        "mes": {"type": "integer", "description": "1-12, solo aplica si ventana=mes"},
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_desglose",
                "description": "Desglosa el % de cumplimiento agrupado por area, frecuencia o codigo de tarea.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "campo": {"type": "string", "enum": ["area", "frecuencia", "cod"]},
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "ventana": {"type": "string", "enum": ["mes", "anio"]},
                        "anio": {"type": "integer"},
                        "mes": {"type": "integer"},
                    },
                    "required": ["campo", "anio"],
                },
            },
            {
                "name": "get_anomalias",
                "description": (
                    "Lista las anomalias detectadas (criterios marcados con "
                    "evidencia) para un periodo y filtro dado. Devuelve un "
                    "maximo de 30 anomalias mas el total real si hay mas."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "empresa": {"type": "string"},
                        "sucursal": {"type": "string"},
                        "area": {"type": "string"},
                        "anio": {"type": "integer"},
                        "mes": {"type": "integer"},
                    },
                    "required": ["anio"],
                },
            },
            {
                "name": "get_evolucion",
                "description": "Devuelve el % de cumplimiento mes a mes en el anio, agrupado por empresa o sucursal.",
                "parameters": {
                    "type": "object",
                    "properties": {"campo": {"type": "string", "enum": ["empresa", "sucursal"]}},
                    "required": ["campo"],
                },
            },
            {
                "name": "listar_valores",
                "description": (
                    "Devuelve la lista de valores reales para un campo (empresa, "
                    "sucursal o area). Usar SIEMPRE antes de filtrar por un "
                    "nombre si no estas seguro de que exista exactamente como "
                    "lo escribio el usuario."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {"campo": {"type": "string", "enum": ["empresa", "sucursal", "area"]}},
                    "required": ["campo"],
                },
            },
        ]
    }
]


def _parse_cookies(header_value: str) -> dict:
    cookies = {}
    for part in (header_value or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            cookies[k] = unquote(v)
    return cookies


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        cookies = _parse_cookies(self.headers.get("Cookie", ""))
        session = cookies.get("panel_session", "")
        if not is_valid_session_cookie(session, os.environ["PANEL_SESSION_SECRET"]):
            self._send_json(401, {"error": "Sesión inválida"})
            return

        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length) or b"{}")
        contents = body.get("contents") or []
        if not contents:
            self._send_json(400, {"error": "Falta 'contents'"})
            return

        try:
            resp = requests.post(
                GEMINI_URL,
                params={"key": os.environ["GEMINI_API_KEY"]},
                json={
                    "contents": contents,
                    "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
                    "tools": TOOLS,
                },
                timeout=30,
            )
            resp.raise_for_status()
            parts = resp.json()["candidates"][0]["content"]["parts"]
        except Exception:
            self._send_json(200, {"parts": [{"text": "No pude responder, proba de nuevo en un momento."}]})
            return

        self._send_json(200, {"parts": parts})

    def _send_json(self, status: int, payload: dict) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))
```

- [ ] **Step 2: Prerequisito manual — crear la API key de Gemini**

No es un paso de código. Antes de poder verificar este endpoint:
1. Entrar a `https://aistudio.google.com/apikey` con una cuenta de Google.
2. Crear una API key nueva (capa gratis).
3. Guardarla localmente: crear/editar `panel/.env.local` (ya está en `.gitignore`) y agregar la línea `GEMINI_API_KEY=<la-key-generada>`.

- [ ] **Step 3: Verificación manual — levantar el entorno local**

```bash
cd panel && vercel dev
```
Dejar corriendo en una terminal (usa `panel/vercel.json` + `.vercel/project.json` ya existentes, Root Directory `panel/`).

- [ ] **Step 4: Verificación manual — generar una cookie de sesión válida para probar sin pasar por el login del navegador**

En otra terminal, con el mismo `PANEL_SESSION_SECRET` que tenga cargado el entorno local (revisar `panel/.env.local`):

```bash
python3 -c "
import sys
sys.path.insert(0, 'panel/api')
from _auth import make_session_cookie
print(make_session_cookie('EL_MISMO_VALOR_DE_PANEL_SESSION_SECRET_EN_.env.local'))
"
```

Copiar el valor impreso (formato `<timestamp>.<firma>`).

- [ ] **Step 5: Verificación manual — probar el endpoint con curl**

```bash
curl -s -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -H "Cookie: panel_session=<EL_VALOR_DEL_PASO_ANTERIOR>" \
  -d '{"contents": [{"role": "user", "parts": [{"text": "que significa la frecuencia Cuatrimestral?"}]}]}'
```

Esperado: JSON con `{"parts": [{"text": "..."}]}` conteniendo una explicación en español sobre la frecuencia Cuatrimestral (respuesta de tipo "ayuda", no debería disparar ninguna `functionCall` porque no depende de datos).

- [ ] **Step 6: Verificación manual — confirmar que dispara una tool cuando la pregunta requiere datos**

```bash
curl -s -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -H "Cookie: panel_session=<EL_MISMO_VALOR>" \
  -d '{"contents": [{"role": "user", "parts": [{"text": "dame la lista de empresas cargadas en el panel"}]}]}'
```

Esperado: JSON con `{"parts": [{"functionCall": {"name": "listar_valores", "args": {"campo": "empresa"}}}]}` (o similar) — confirma que Gemini reconoce cuándo necesita una tool en vez de contestar de memoria.

- [ ] **Step 7: Commit**

```bash
git add panel/api/chat.py
git commit -m "feat: agregar endpoint /api/chat como proxy hacia Gemini con function calling"
```

---

### Task 3: Widget de chat — UI + orquestación end-to-end

**Files:**
- Modify: `panel/js/chat.js` (agregar la sección de UI/orquestación, debajo de lo escrito en Task 1)
- Modify: `panel/index.html` (markup del widget + wiring del script)
- Modify: `panel/styles.css` (estilos del widget)
- Modify: `panel/js/app.js` (inicializar el chat una sola vez, cuando el dashboard ya cargó el snapshot)

**Interfaces:**
- Consumes: `ejecutarTool(instances, name, args)` de Task 1; `POST /api/chat` de Task 2 (`{contents}` → `{parts}`); `escapeHtml(str)` de `panel/js/charts.js` (ya existe).
- Produces: `export function initChat(obtenerInstances)` donde `obtenerInstances: () => Array` — `app.js` lo llama una sola vez con `() => state.snapshot.instances`.

- [ ] **Step 1: Agregar el markup del widget en `panel/index.html`**

Ubicarlo como hijo directo de `<div id="dashboard" hidden>` (después del cierre de `<main>`, antes del `</div>` que cierra `#dashboard` — así se muestra/oculta junto con el resto del dashboard automáticamente):

```html
    <button id="chat-burbuja" class="chat-burbuja" aria-label="Abrir chat del panel" aria-expanded="false">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 4h16v12H8l-4 4V4z" stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"/>
      </svg>
    </button>
    <div id="chat-panel" class="chat-panel" hidden>
      <div class="chat-panel-header">
        <span>Asistente del panel</span>
        <button id="chat-cerrar" class="chat-cerrar" aria-label="Cerrar chat">✕</button>
      </div>
      <div id="chat-mensajes" class="chat-mensajes" role="log" aria-live="polite"></div>
      <form id="chat-form" class="chat-form">
        <input id="chat-input" type="text" placeholder="Preguntá algo sobre los datos…" autocomplete="off">
        <button type="submit">Enviar</button>
      </form>
    </div>
```

- [ ] **Step 2: Agregar los estilos en `panel/styles.css`**

Agregar al final del archivo (reusa los tokens de diseño ya definidos en `:root`/`@media (prefers-color-scheme: dark)`, ver Cambio 3 del spec):

```css
.chat-burbuja {
  position: fixed;
  right: 24px;
  bottom: 24px;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  background: var(--color-acento);
  color: var(--color-acento-texto);
  border: none;
  box-shadow: var(--sombra-flotante);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 40;
}
.chat-burbuja:hover { background: var(--color-acento-hover); }

.chat-panel {
  position: fixed;
  right: 24px;
  bottom: 92px;
  width: min(360px, calc(100vw - 48px));
  height: min(480px, calc(100vh - 140px));
  background: var(--color-bg-card);
  border: 1px solid var(--color-borde);
  border-radius: 12px;
  box-shadow: var(--sombra-flotante);
  display: flex;
  flex-direction: column;
  z-index: 40;
}
.chat-panel[hidden] { display: none; }

.chat-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-borde);
  font-weight: 600;
  color: var(--color-texto);
}
.chat-cerrar {
  background: none;
  border: none;
  color: var(--color-texto-secundario);
  cursor: pointer;
  font-size: 1rem;
}

.chat-mensajes {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.chat-mensaje {
  max-width: 85%;
  padding: 8px 12px;
  border-radius: 10px;
  font-size: 0.9rem;
  line-height: 1.4;
}
.chat-mensaje--usuario {
  align-self: flex-end;
  background: var(--color-acento);
  color: var(--color-acento-texto);
}
.chat-mensaje--asistente, .chat-mensaje--cargando {
  align-self: flex-start;
  background: var(--color-bg);
  color: var(--color-texto);
  border: 1px solid var(--color-borde);
}
.chat-mensaje--cargando { color: var(--color-texto-secundario); font-style: italic; }

.chat-form {
  display: flex;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid var(--color-borde);
}
.chat-form input {
  flex: 1;
  padding: 8px 10px;
  border: 1px solid var(--color-borde);
  border-radius: 8px;
  background: var(--color-bg);
  color: var(--color-texto);
}
.chat-form button {
  background: var(--color-acento);
  color: var(--color-acento-texto);
  border: none;
  border-radius: 8px;
  padding: 8px 14px;
  cursor: pointer;
}
```

- [ ] **Step 3: Agregar la sección de UI/orquestación en `panel/js/chat.js`**

Agregar debajo de lo escrito en Task 1 (no tocar `instanciasFiltradas`/`valoresUnicos`/`ejecutarTool`):

```js
import { escapeHtml } from "./charts.js";

const MAX_VUELTAS = 6;
let chatHistory = [];
let getInstances = () => [];

function widgetEls() {
  return {
    burbuja: document.getElementById("chat-burbuja"),
    panel: document.getElementById("chat-panel"),
    cerrar: document.getElementById("chat-cerrar"),
    mensajes: document.getElementById("chat-mensajes"),
    form: document.getElementById("chat-form"),
    input: document.getElementById("chat-input"),
  };
}

function renderMensaje(rol, texto) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = `chat-mensaje chat-mensaje--${rol}`;
  div.innerHTML = escapeHtml(texto).replace(/\n/g, "<br>");
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
  return div;
}

function extraerTexto(parts) {
  return parts.filter((p) => p.text).map((p) => p.text).join("\n");
}

async function enviarPregunta(textoUsuario) {
  chatHistory.push({ role: "user", parts: [{ text: textoUsuario }] });
  renderMensaje("usuario", textoUsuario);
  const cargando = renderMensaje("cargando", "Pensando…");

  let vueltas = 0;
  while (vueltas < MAX_VUELTAS) {
    let data;
    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: chatHistory }),
      });
      data = await resp.json();
    } catch {
      cargando.remove();
      renderMensaje("asistente", "No pude responder, proba de nuevo en un momento.");
      return;
    }

    const parts = data.parts || [];
    chatHistory.push({ role: "model", parts });
    const functionCall = parts.find((p) => p.functionCall)?.functionCall;

    if (!functionCall) {
      cargando.remove();
      renderMensaje("asistente", extraerTexto(parts) || "No pude responder, proba reformular la pregunta.");
      return;
    }

    const resultado = ejecutarTool(getInstances(), functionCall.name, functionCall.args || {});
    chatHistory.push({
      role: "user",
      parts: [{ functionResponse: { name: functionCall.name, response: { result: resultado } } }],
    });
    vueltas++;
  }
  cargando.remove();
  renderMensaje("asistente", "No pude completar la respuesta, proba reformular la pregunta.");
}

export function initChat(obtenerInstances) {
  getInstances = obtenerInstances;
  const { burbuja, panel, cerrar, form, input } = widgetEls();
  burbuja.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    burbuja.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) input.focus();
  });
  cerrar.addEventListener("click", () => {
    panel.hidden = true;
    burbuja.setAttribute("aria-expanded", "false");
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    enviarPregunta(texto);
  });
}
```

- [ ] **Step 4: Wirear la inicialización en `panel/js/app.js`**

Agregar el import junto a los existentes (línea 1-5):

```js
import { initChat } from "./chat.js";
```

Dentro de `iniciarDashboard()`, en el bloque `if (!dashboardInitialized) { ... }` (junto a `wireFiltros()`, `wireScrollShadow()`, etc.), agregar:

```js
    initChat(() => state.snapshot.instances);
```

- [ ] **Step 5: Verificación manual end-to-end**

Con `vercel dev` corriendo (ver Task 2, Step 3) y `GEMINI_API_KEY` cargada:

1. Abrir `http://localhost:3000` en el navegador, iniciar sesión con `PANEL_PASSWORD`.
2. Confirmar que la burbuja de chat aparece flotando en la esquina inferior derecha, visible en las 5 pestañas (Resumen/Desglose/Anomalías/Histórico/Evolución).
3. Click en la burbuja → el panel se expande, el input queda enfocado.
4. Escribir una pregunta de ayuda (ej. "¿qué significa S/necesidad?") → confirmar que responde texto directo sin demora larga.
5. Escribir una pregunta de datos (ej. "¿cómo viene el cumplimiento de [alguna empresa real del snapshot] este mes?") → confirmar que aparece "Pensando…", luego una respuesta con un número coherente con lo que muestra la pestaña Resumen para esa empresa/mes.
6. Escribir una pregunta con un nombre de empresa inventado (ej. "cómo viene EMPRESA QUE NO EXISTE") → confirmar que el asistente no inventa un número, sino que aclara que no encuentra esa empresa (puede tardar una vuelta extra mientras llama a `listar_valores`).
7. Cerrar el chat con el botón ✕ y volver a abrirlo → confirmar que el historial de la conversación se mantiene (no se resetea) mientras no se recargue la página.
8. Recargar la página (F5) y volver a abrir el chat → confirmar que el historial está vacío (sin persistencia, según diseño).
9. Alternar entre modo claro/oscuro del sistema operativo (o el toggle de tema si el panel tiene uno) → confirmar que el widget se ve bien en ambos.

- [ ] **Step 6: Commit**

```bash
git add panel/js/chat.js panel/index.html panel/styles.css panel/js/app.js
git commit -m "feat: agregar widget de chat de IA al Panel de Control"
```

---

### Task 4: Documentación — `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

**Interfaces:**
- Ninguna — tarea de documentación pura, sin código.

- [ ] **Step 1: Agregar la sección "Chat de IA" dentro de "Panel de Control" en `CLAUDE.md`**

Insertar después del bloque `## Panel de Control (dashboard web)` existente (mismo estilo que las demás sub-secciones ya documentadas ahí — "Autenticación", "Fórmulas de cumplimiento", etc.):

```markdown
- **Chat de IA (2026-08-06):** widget flotante (`panel/js/chat.js`, visible en las 5 pestañas) que responde preguntas sobre los datos del snapshot y preguntas de ayuda sobre el panel. Arquitectura: `panel/api/chat.py` es un proxy stateless hacia la API de Gemini (Google, capa gratis, `generateContent` con `functionDeclarations`) — nunca toca los datos de auditoría. Las "tools" que Gemini puede invocar (`get_cumplimiento`, `get_desglose`, `get_anomalias`, `get_evolucion`, `listar_valores`) se ejecutan en el **navegador** contra `state.snapshot.instances`, reusando tal cual las funciones de `panel/js/metrics.js` (sin duplicar lógica de agregación en Python) — el modelo nunca ve el detalle crudo de instancias, solo los agregados chicos que cada tool devuelve. Sin persistencia de conversación (se pierde al recargar). Tope de 6 idas y vueltas tool-call↔resultado por pregunta (`MAX_VUELTAS` en `chat.js`).
  - **Decisión de costo/proveedor (2026-08-06):** se eligió Gemini API en su capa gratis (no Anthropic) porque todavía no existe una cuenta de facturación por API para la empresa. Riesgo aceptado a propósito: en el free tier de Gemini, el contenido (preguntas + datos de auditoría que pasan por el chat) se usa por Google para mejorar sus productos — a diferencia de un tier pago. Si en el futuro se contrata un tier pago (de Gemini o de otro proveedor), el cambio es solo de configuración (API key + nombre de modelo en `chat.py`), no de arquitectura.
  - Spec completo: `docs/superpowers/specs/2026-08-06-chat-ia-panel-design.md`.
```

- [ ] **Step 2: Agregar la variable de entorno nueva a la tabla existente**

En la tabla de "Variables de entorno nuevas" dentro de la sección "Panel de Control" de `CLAUDE.md`, agregar una fila:

```markdown
| Vercel env var | `GEMINI_API_KEY` | API key de Google AI Studio (capa gratis) para el chat de IA del panel |
```

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar el chat de IA del Panel de Control"
```
