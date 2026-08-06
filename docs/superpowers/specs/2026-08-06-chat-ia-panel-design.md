# Chat de IA en el Panel de Control — Diseño

Fecha: 2026-08-06
Alcance: `panel/api/chat.py` (nuevo), `panel/js/chat.js` (nuevo), `panel/index.html`, `panel/styles.css`, `panel/requirements.txt`, `CLAUDE.md`. No requiere cambios en `generar_snapshot_panel.py` ni en el resto de `panel/js/*.js` — el chat reusa las funciones de `metrics.js` tal cual existen hoy, sin modificarlas.

## Contexto

Gerencia y auditores usan el Panel de Control para ver % de cumplimiento y anomalías, pero interpretar los datos (comparar sucursales, entender por qué bajó un %, recordar qué significa una frecuencia) requiere navegar varias pestañas y filtros. Se decide agregar un chat de IA embebido en el panel que pueda responder tanto preguntas sobre los datos ya cargados ("¿qué sucursales tienen más anomalías este mes?") como preguntas de uso/ayuda del dashboard ("¿qué es Cuatrimestral?").

**Decisión de arquitectura central: las tools que el modelo puede invocar se ejecutan en el navegador, no en el backend.** El snapshot crece durante el año (documentado en `CLAUDE.md` como riesgo ya conocido — "Decisiones de alcance tomadas conscientemente") y ya hubo un incidente real de lógica duplicada/asimétrica entre el backend y el frontend (la pestaña Evolución, ver `CLAUDE.md`). Para evitar repetir ese patrón y para no tener que mandar el detalle crudo de miles de instancias al modelo en cada pregunta, las funciones de agregación viven en un solo lugar: `panel/js/metrics.js`, ya escritas y con tests (`metrics.test.js`). El backend solo orquesta la conversación con el proveedor de IA; el navegador ejecuta las tools contra `state.snapshot.instances` (que ya tiene cargado para las demás pestañas) y devuelve resultados chicos (números, no filas).

**Proveedor: Gemini API (Google), capa gratis, un modelo de la familia Flash (a confirmar el ID exacto disponible al momento de implementar, ej. `gemini-2.5-flash` o una versión más nueva de esa misma familia).** Decisión tomada explícitamente por costo — no hay cuenta de facturación por API todavía, ni de Anthropic ni de Google. Se documenta a propósito el trade-off aceptado: en el free tier de Gemini, el contenido (preguntas + datos que pasan por el chat) se usa por Google para mejorar sus productos, a diferencia de un tier pago. Se decidió aceptar esto para arrancar sin costo. Si en el futuro se contrata un tier pago (de Gemini o de otro proveedor), el único cambio necesario es la API key y el nombre del modelo en `chat.py` — la arquitectura de tool-use en el navegador no depende del proveedor.

## Decisiones de diseño (resumen)

- **Audiencia:** todos los que ya entran al panel (misma contraseña compartida, sin distinción de rol) — igual que el resto del panel hoy.
- **Alcance de datos:** el chat siempre razona sobre el snapshot completo (`state.snapshot.instances`), sin importar los filtros de empresa/sucursal activos en pantalla en ese momento. Igual que la pestaña Evolución en modo "Por Empresa", esto es intencional para permitir preguntas comparativas libres.
- **Ubicación UI:** widget flotante (burbuja + panel expandible) visible en las 5 pestañas existentes, no una pestaña nueva — las preguntas de datos suelen cruzar pestañas.
- **Persistencia:** ninguna. El historial de la conversación vive en una variable de JS (`chatHistory` en `chat.js`) y se pierde al recargar la página. No se guarda en Upstash ni en localStorage.
- **Sin duplicación de lógica de agregación:** ver "Contexto" arriba.

## Arquitectura

```
panel/js/chat.js (nuevo)                panel/api/chat.py (nuevo, Vercel)          Gemini API (free tier)
  widget flotante, visible en              valida la cookie de sesion                  modelo Flash del free tier
  las 5 pestañas existentes                (mismo esquema que login.py/                function calling
                                            snapshot.py, via _auth.py)
  mantiene chatHistory[] en memoria
  del navegador (se pierde al recargar)    arma system prompt + tools + historial,
                                            llama a Gemini, devuelve al frontend:
  al recibir {tool_call}: ejecuta la          {tool_call: {name, args}}  o
  funcion correspondiente de metrics.js       {final: "texto de respuesta"}
  contra state.snapshot.instances,
  manda el resultado de vuelta a
  /api/chat y repite hasta {final}
```

Cada request a `/api/chat` es un intercambio stateless con Gemini (mismo patrón que la API de Anthropic: no hay sesión server-side, el cliente reenvía el historial completo). El backend nunca lee ni transforma los datos de auditoría — solo pasa mensajes entre el navegador y Gemini.

## Cambio 1 — `panel/api/chat.py`

Sigue el mismo patrón que `panel/api/snapshot.py`: valida la cookie de sesión (`_auth.py`) antes de hacer nada, y usa `sys.path.insert(0, os.path.dirname(__file__))` para poder importar `_auth` (ver nota de Vercel ya documentada en `CLAUDE.md`).

```python
# panel/api/chat.py (esqueleto)
SYSTEM_PROMPT = """
Sos un asistente del Panel de Control de auditoria interna. Ayudas con dos
tipos de pregunta:
1. Preguntas sobre los datos de auditoria ya cargados -- usa las tools
   disponibles, nunca inventes numeros.
2. Preguntas sobre como usar el panel (que significa una frecuencia, como
   filtrar, etc.) -- respondelas directo, sin necesitar ninguna tool.
Si una tool devuelve un error (ej. nombre de empresa invalido), pedile al
usuario que aclare en vez de adivinar.
"""

TOOLS = [
    {"name": "get_cumplimiento", "description": "...", "parameters": {...}},
    {"name": "get_desglose", "description": "...", "parameters": {...}},
    {"name": "get_anomalias", "description": "...", "parameters": {...}},
    {"name": "get_evolucion", "description": "...", "parameters": {...}},
    {"name": "listar_valores", "description": "...", "parameters": {...}},
]

MAX_TURNOS = 6  # tope de idas y vueltas tool-call <-> resultado por pregunta

def handler(request):
    # 1. valida cookie de sesion (igual que snapshot.py) -> 401 si no es valida
    # 2. body: {"messages": [...]}  (historial completo, lo manda el frontend)
    # 3. llama a Gemini con system prompt + TOOLS + messages
    # 4. si Gemini devuelve una function_call -> responde {"tool_call": {...}}
    # 5. si Gemini devuelve texto final -> responde {"final": "..."}
    # 6. cualquier error de red/rate-limit de Gemini -> responde
    #    {"final": "No pude responder, proba de nuevo en un momento."} (200, no 500)
```

`chat.py` no mantiene el conteo de `MAX_TURNOS` — como cada request es un solo intercambio, el tope de vueltas lo controla `chat.js` contando cuántas veces recibió `{tool_call}` seguidas para la misma pregunta del usuario.

## Cambio 2 — `panel/js/chat.js`

```js
const TOOL_DISPATCH = {
  get_cumplimiento: (args) => {
    const filtradas = filtrarInstanciasParaVentana(state.snapshot.instances, {
      ventana: args.ventana ?? "mes", anio: args.anio, mes: args.mes,
    });
    const relevantes = args.empresa
      ? filtradas.filter((i) => i.empresa === args.empresa)
      : filtradas;
    return calcularCumplimiento(relevantes);
  },
  get_desglose: (args) => agruparYCalcular(instanciasFiltradas(args), args.campo),
  get_anomalias: (args) => anomaliasDe(instanciasFiltradas(args, filtrarInstanciasPorFecha)),
  get_evolucion: (args) => tendenciaMensualComparativa(state.snapshot.instances, args.campo),
  listar_valores: (args) => valoresUnicos(state.snapshot.instances, args.campo), // empresa/sucursal/area
};

async function enviarPregunta(textoUsuario) {
  chatHistory.push({ role: "user", content: textoUsuario });
  let vueltas = 0;
  while (vueltas < 6) {
    const resp = await fetch("/api/chat", {
      method: "POST",
      body: JSON.stringify({ messages: chatHistory }),
    });
    const data = await resp.json();
    if (data.final) {
      chatHistory.push({ role: "assistant", content: data.final });
      renderMensaje(data.final);
      return;
    }
    // data.tool_call: ejecutar localmente, nunca mandar instances crudas de vuelta
    const fn = TOOL_DISPATCH[data.tool_call.name];
    const resultado = fn
      ? fn(data.tool_call.args)
      : { error: `Tool desconocida: ${data.tool_call.name}` };
    chatHistory.push({ role: "tool_result", name: data.tool_call.name, content: resultado });
    vueltas++;
  }
  renderMensaje("No pude completar la respuesta, proba reformular la pregunta.");
}
```

`instanciasFiltradas(args, fnFiltro = filtrarInstanciasParaVentana)` es un helper chico de `chat.js` que arma el objeto de filtro (`ventana`/`anio`/`mes`) a partir de los argumentos de la tool y opcionalmente filtra por `empresa`/`sucursal`/`area` con `.filter()` plano — no duplica agregación, solo arma el subconjunto de instancias antes de pasarlo a la función real de `metrics.js`.

`valoresUnicos(instances, campo)` es el único helper sin equivalente en `metrics.js` hoy — devuelve la lista de valores distintos de un campo (`empresa`, `sucursal`, `area`) para que Gemini pueda validar contra nombres reales antes de llamar a otra tool, en vez de inventar un nombre.

## Cambio 3 — UI del widget (`panel/index.html`, `panel/styles.css`)

- Burbuja flotante fija (esquina inferior derecha), fuera del contenedor de pestañas — visible sin importar qué pestaña esté activa.
- Al hacer click, expande un panel de chat simple: lista de mensajes + input de texto.
- Mismo sistema de tokens de diseño ya usado en el resto del panel (`styles.css`, paleta clara/oscura) — no se introduce una librería de UI nueva.
- Texto interpolado del usuario y de la respuesta se sanitiza con `escapeHtml` (ya exportado desde `charts.js`, mismo criterio que `render.js` para criterios/comentarios).

## Variables de entorno nuevas

| Dónde | Variable | Uso |
|-------|----------|-----|
| Vercel env var | `GEMINI_API_KEY` | API key de la cuenta de Google AI Studio (free tier) |

Reusa las mismas cookies/variables de sesión que ya existen (`PANEL_SESSION_SECRET`) — no se agrega autenticación nueva.

## Manejo de errores

- **Tool con argumento inválido** (ej. empresa mal escrita): `TOOL_DISPATCH` no valida — el error sale naturalmente si `valoresUnicos`/filtros no encuentran nada (resultado vacío), y el system prompt le indica a Gemini que pida aclaración en vez de inventar. `listar_valores` existe justamente para que Gemini pueda chequear antes de asumir un nombre.
- **Falla de red/rate-limit de Gemini** (más relevante en el free tier, que tiene límites más bajos que el pago): `chat.py` atrapa cualquier excepción del lado de Gemini y devuelve `{"final": "No pude responder, proba de nuevo en un momento."}` con status 200 — nunca deja caer un 500 al frontend.
- **Loop sin fin:** tope de 6 vueltas tool-call ↔ resultado por pregunta, controlado en `chat.js` (ver Cambio 2).
- **Historial largo:** `chatHistory` se acota a los últimos N mensajes (a definir en la implementación, ej. últimos 20) antes de mandarlo en cada request, para no inflar el payload en una sesión de chat larga.
- **Cookie de sesión inválida/vencida:** mismo comportamiento que `snapshot.py` hoy — 401, el frontend redirige a login.

## Testing

- Tests unitarios nuevos (mismo patrón que `metrics.test.js`) para los helpers de `chat.js` que traducen argumentos de tool a llamadas de `metrics.js` (`instanciasFiltradas`, `valoresUnicos`, y cada entrada de `TOOL_DISPATCH`) — verificando que cada uno devuelve el shape esperado contra un snapshot de prueba.
- Verificación manual en `vercel dev` con datos reales: camino feliz (pregunta de datos concreta, pregunta de ayuda conceptual), casos borde (empresa mal escrita, período sin datos, tope de 6 vueltas alcanzado, rate-limit simulado).
- Sin tests de Python nuevos más allá de lo que ya existe — `chat.py` es un proxy fino hacia Gemini, igual de liviano que `login.py`/`snapshot.py` (ninguno de los dos tiene tests de Python dedicados hoy).

## Riesgos y fuera de alcance

- **Free tier de Gemini usa el contenido para mejorar productos de Google** — aceptado a propósito (ver "Contexto") para arrancar sin costo. Si esto deja de ser aceptable (ej. una auditoría de seguridad lo objeta), el cambio a un tier pago es solo de configuración (API key + nombre de modelo), no de arquitectura.
- **Límites de rate del free tier no publicados con precisión** — Google no documenta RPM/RPD exactos para el free tier en su doc pública; se ven en Google AI Studio al momento de implementar. Si el uso real del equipo los supera seguido, revisar entonces si conviene pasar a un tier pago.
- **Sin persistencia de conversación** — cada recarga de página empieza con el chat vacío, a propósito (ver "Decisiones de diseño").
- **Sin distinción de rol** — cualquiera que entre al panel con la contraseña compartida puede preguntar sobre cualquier empresa/sucursal, igual que ya pasa hoy con el resto del panel.
- **No se cachea nada del lado del backend** — cada pregunta es una llamada nueva a Gemini; no hay prompt caching ni reducción de costo más allá de lo que el free tier ya da gratis.
- **No se agregan tools de escritura** — el chat es de solo lectura sobre el snapshot ya cargado, no puede modificar tareas de ClickUp ni el snapshot mismo.

## Actualización de `CLAUDE.md`

Se documentará, al terminar la implementación: la nueva sección "Chat de IA" dentro de "Panel de Control", con el flujo de tool-use en el navegador, la decisión de Gemini free tier y su trade-off de privacidad, y la variable de entorno `GEMINI_API_KEY` — siguiendo el mismo estilo que las secciones existentes del panel.
