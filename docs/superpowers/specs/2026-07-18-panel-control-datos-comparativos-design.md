# Panel de Control: aterrizaje directo en Resumen, comparativos por sucursal/responsable y tendencia

## Contexto

El Panel de Control (`panel/`) ya pasó por su despliegue inicial
(`2026-07-16-panel-control-design.md`) y su rediseño visual
(`2026-07-17-panel-control-redesign-design.md`). Al usarlo se detectó un bug real (no
una preferencia de diseño): tras iniciar sesión, la pantalla de login sigue ocupando
toda la vista y el dashboard (que ya se muestra en la pestaña Resumen) queda empujado
debajo, dando la sensación de tener que scrollear para llegar al contenido. Además se
pide agregar comparativos que hoy no existen (sucursal, responsable, atraso, tendencia
mensual) y un pulido estético adicional, y fijar el título visible del panel.

## Alcance

- **Sí** cubre: fix del bug de `#login-screen` no ocultándose; título
  "PANEL DE CONTROL - CONTROL INTERNO" en la pestaña del navegador, login y un
  encabezado fijo nuevo en el dashboard; nuevo campo `responsable` en el snapshot
  (backend); comparativo por sucursal y por responsable en Desglose y Anomalías;
  mini-comparativo por sucursal y chip de atraso en Resumen; columna de días de atraso
  en la tabla de Desglose; gráfico de tendencia mensual en Desglose (ventana Año
  completo); columna Responsable en la tabla de detalle de Anomalías; pulido estético
  general (tipografía, paleta, espaciado, transiciones) sin cambiar los tipos de
  gráfico existentes.
- **No** cubre: capturar `6 COMENTARIOS` de ClickUp (la columna Comentario de
  Anomalías sigue vacía, decisión confirmada); nueva pestaña de navegación (se
  descartó a favor de extender Resumen/Desglose/Anomalías existentes); librerías de
  gráficos externas (se sigue con SVG a medida, sin dependencias, mismo patrón de
  `panel/js/charts.js`); históricos multi-año (la tendencia mensual solo cubre el año
  que trae el snapshot actual, no hay almacenamiento de snapshots anteriores).

## 1. Fix del bug de login + título

**Causa raíz confirmada:** `panel/styles.css` define `#login-screen { display: flex; ... }`.
Por especificidad de selector por ID, esa regla le gana al `display: none` que el
navegador aplica por defecto al atributo `hidden`, incluso cuando `app.js` hace
`login-screen.hidden = true` tras un login exitoso. Es el mismo patrón de bug que ya se
corrigió para `.skeleton` (commit `cfd5e7f`) — nunca se aplicó el mismo fix a
`#login-screen`.

- **Fix:** agregar `#login-screen[hidden] { display: none; }` en `panel/styles.css`.
- **Título:**
  - `<title>` del documento → `PANEL DE CONTROL - CONTROL INTERNO`.
  - Login: el `<h1>` y el subtítulo actuales ("Panel de Control" / "Control Interno")
    se reemplazan por un único título `PANEL DE CONTROL - CONTROL INTERNO`.
  - Dashboard: se agrega un encabezado fijo con el mismo texto, ubicado arriba de
    `#global-bar` (visible en todo momento mientras se usa el panel, no solo al
    iniciar sesión).

## 2. Backend: campo `responsable` en el snapshot

`generar_snapshot_panel.py` → `instance_to_dict` extrae los emails de
`task.get("assignees", [])` (mismo patrón ya usado en `exportar_tareas.py`) y agrega
el campo `responsable` (string; si hay más de un asignado, se unen con `", "`; si no
hay ninguno, string vacío). No se toca `fetch_instances`, la publicación a Upstash, ni
ningún otro campo del snapshot.

**Nota operativa:** el campo solo aparece en instancias que el cron
`panel_snapshot.yml` procese *después* del deploy de este cambio — no hay backfill
retroactivo sobre snapshots ya generados con el código anterior.

## 3. Pestaña Resumen (se mantiene liviana)

Sin cambios en el donut de cumplimiento general ni en los 3 chips de clasificación
(Alto/Medio/Bajo). Se agregan, en este orden, antes de la sección de baja frecuencia:

- **Mini-comparativo por sucursal:** barras horizontales cortas (reutilizando
  `barraHorizontalHTML` de `panel/js/charts.js`), una por sucursal, con el % de
  cumplimiento de la ventana/filtro actual, ordenadas de mayor a menor. Clickeable:
  clickear una barra cambia a la pestaña Desglose con el filtro de esa sucursal ya
  aplicado (mismo mecanismo de `data-filtro-campo`/`data-filtro-tab` que ya usan los
  chips de clasificación).
- **Chip de atraso:** un chip adicional junto a los de clasificación, con el conteo de
  instancias vencidas de la ventana actual y el promedio de días de atraso entre ellas
  (ej. "12 vencidas · 5 días de atraso promedio"). Sin acción de click (no filtra
  nada, es puramente informativo).

La sección "Tareas de baja frecuencia" (kanban) sigue igual, al final.

## 4. Pestaña Desglose (detalle completo)

- El toggle "Agrupar por" pasa de 2 a 4 botones: **Área de Control / Frecuencia /
  Sucursal / Responsable**. No requiere cambios en `agruparYCalcular` (ya opera sobre
  cualquier campo del snapshot) — solo agregar los botones y el campo `responsable` al
  set de opciones válidas en `app.js`.
- La tabla "Por Código de Tarea" agrega una columna **Días de atraso** (promedio de
  días entre `due_date` y `date_closed`/ahora, sobre las instancias vencidas de ese
  código; en blanco si no hay ninguna vencida). Ordenable igual que las demás
  columnas.
- **Gráfico de tendencia mensual:** visible únicamente cuando la ventana global es
  "Año completo" (no tiene sentido con un solo mes de datos). Se ubica arriba de la
  tabla de Código de Tarea. Barras verticales, una por mes del año en curso, con el %
  de cumplimiento de ese mes — se calcula agrupando las instancias ya cargadas por mes
  de `start_date` y aplicando `calcularCumplimiento` a cada grupo. Meses futuros o sin
  instancias resueltas se muestran como "sin datos" (barra gris), no se ocultan.

## 5. Pestaña Anomalías

- Se agrega un 4º ranking, **"Por Sucursal"**, junto a los 3 existentes (Área de
  Control / Código de Tarea / Criterio) — mismo componente `rankingBarrasHTML`,
  clickeable igual que los otros (filtra la tabla de detalle a esa sucursal).
- La tabla de detalle agrega la columna **Responsable**, entre "Nombre" y "Período".
  La columna **Comentario** se mantiene, vacía, sin cambios (fuera de alcance, ver
  sección Alcance).

## 6. Pulido estético general

Sin introducir tipos de gráfico nuevos ni cambiar la estructura de pestañas:

- Mayor jerarquía tipográfica en el KPI general (más grande/bold que el resto del
  texto de la tarjeta).
- Revisión de los valores de la paleta alto/medio/bajo en `styles.css` para asegurar
  buen contraste en modo claro y oscuro, incluidos los componentes nuevos
  (mini-comparativo, chip de atraso, tendencia mensual).
- Las transiciones que ya existen en donut/barras (`transition: stroke-dasharray`,
  `transition: width`) se extienden a los componentes nuevos, sin animaciones nuevas
  fuera de ese patrón.
- Espaciado de las secciones nuevas consistente con la escala `--espaciado` (unidades
  de 8px) ya definida.

Se termina de afinar visualmente durante la implementación, probando en `vercel dev`
real — el bug de `.skeleton[hidden]` y el fix de este mismo spec (`#login-screen`) se
encontraron así, por QA manual en navegador, no por revisión de código estática. No se
preparan mockups estáticos previos.

## Arquitectura de archivos

```
generar_snapshot_panel.py  (tocado) → instance_to_dict agrega el campo `responsable`.
panel/js/metrics.js         (tocado) → nuevas funciones puras: cálculo de días de
                             atraso por instancia/grupo, agrupación por mes para la
                             tendencia. Mismo estilo que las funciones existentes
                             (input de instancias → output de estructura), testeadas
                             en metrics.test.js.
panel/js/charts.js          (sin cambios de tipo) → se reusan barraHorizontalHTML y
                             rankingBarrasHTML tal cual; posible ajuste menor de
                             paleta si el pulido estético lo requiere.
panel/js/render.js          (tocado) → nuevas secciones en renderResumen (mini-
                             comparativo, chip de atraso) y renderDesglose (toggle de
                             4 opciones, columna de atraso, tendencia mensual);
                             renderAnomalias agrega el 4º ranking y la columna
                             Responsable.
panel/js/app.js             (tocado) → agrega "sucursal"/"responsable" al set de
                             valores válidos de agruparPor; wiring de click en barra
                             del mini-comparativo de Resumen (mismo patrón que los
                             chips existentes).
panel/index.html            (tocado) → encabezado fijo nuevo con el título; título del
                             login actualizado.
panel/styles.css            (tocado) → regla `#login-screen[hidden]`; estilos del
                             encabezado nuevo; ajustes de paleta/tipografía del pulido
                             estético.
```

No se toca `panel/api/login.py`, `panel/api/snapshot.py`, `panel/api/_auth.py`, ni
`panel/api/_upstash.py` — el esquema de sesión y la publicación del snapshot no
cambian.

## Manejo de errores y casos borde

- Instancia sin `responsable` (assignee vacío, ej. correo no invitado a ClickUp — ver
  "Usuarios pendientes de invitar" en `CLAUDE.md`): se agrupa bajo una categoría
  explícita "Sin responsable" en el toggle de Desglose, en vez de perderse o romper el
  agrupamiento.
- Instancia vencida sin `date_closed` (sigue abierta): el atraso se calcula contra la
  fecha actual, no se excluye del promedio.
- Ningún mes del año con datos suficientes para la tendencia (año recién empezado): el
  gráfico se muestra igual, todas las barras en "sin datos", no se oculta la sección.
- Sucursal con 0 instancias en la ventana actual (ej. recién creada): no aparece en el
  mini-comparativo de Resumen ni en el ranking de Anomalías (mismo criterio que ya
  aplica a Área/Frecuencia hoy — grupos vacíos no se listan).
- Fix del login: si por algún motivo `hidden` no se aplicara (bug de JS, no de CSS),
  el fallback sigue siendo el comportamiento actual (dashboard debajo del login) — este
  spec no agrega redundancia adicional para ese caso, ya que la causa raíz confirmada
  es puramente de CSS.

## Testing

- `panel/js/metrics.test.js`: casos nuevos para el cálculo de días de atraso
  (instancia vencida abierta, vencida cerrada tarde, cumplida a tiempo → atraso nulo/0)
  y para la agrupación mensual de la tendencia (instancias repartidas en varios meses,
  mes sin instancias, año con datos parciales).
- `panel/js/charts.test.js`: sin casos nuevos (no se agregan tipos de gráfico, solo se
  reusan los existentes con nuevos datos de entrada).
- **Manual (no cubierto por tests automáticos):** confirmar en navegador real que tras
  loguearse la pantalla de Resumen aparece de inmediato sin necesidad de scroll (el fix
  puntual de este spec); revisar el mini-comparativo, chip de atraso, toggle de 4
  opciones y tendencia mensual en modo claro/oscuro y mobile; confirmar que el click en
  una barra de sucursal (Resumen) salta a Desglose con el filtro aplicado; confirmar
  que instancias sin responsable no rompen el toggle "Agrupar por: Responsable".

## Fuera de alcance

- Capturar `6 COMENTARIOS` de ClickUp en el snapshot (columna Comentario de Anomalías
  sigue vacía).
- Nueva pestaña de navegación dedicada a comparativos (se evaluó y se descartó a favor
  de extender Resumen/Desglose/Anomalías).
- Históricos multi-año o almacenamiento de snapshots pasados — la tendencia mensual
  depende exclusivamente de las instancias del año que ya trae el snapshot actual.
- Librerías de gráficos externas.
- Cambios a las fórmulas de cumplimiento/clasificación existentes en `metrics.js`
  (`calcularCumplimiento`, `clasificar`, `filtrarInstanciasParaVentana`) — se agregan
  funciones nuevas al lado, no se modifican las actuales.
