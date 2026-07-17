# Rediseño visual del Panel de Control

## Contexto

El Panel de Control (`panel/`) está desplegado y funcional desde 2026-07-17: login,
snapshot desde Upstash, cálculo de cumplimiento y las 3 pestañas (Resumen, Desglose,
Anomalías) todo funcionando con datos reales. Pero el frontend quedó como HTML/CSS
mínimo — tablas simples sin estilos, sin gráficos, sin transiciones — una decisión
consciente documentada en `CLAUDE.md` para priorizar tener el dato correcto antes que
la presentación. Se pide ahora cerrar esa brecha: un diseño profesional, interactivo y
dinámico para el mismo dato que ya se calcula correctamente.

## Alcance

- **Sí** cubre: sistema de diseño visual completo (paleta, tipografía, espaciado),
  rediseño de login y barra global, gráficos SVG a medida (donut de KPI, barras
  horizontales en Desglose y Anomalías), interacciones conectadas (click en chip/barra
  filtra la tabla relacionada), orden y búsqueda en tablas, transiciones y loading
  states, responsive con mobile funcional, modo claro y oscuro con el mismo nivel de
  cuidado.
- **No** cubre: cambios a `generar_snapshot_panel.py`, a las funciones serverless
  (`api/login.py`, `api/snapshot.py`), ni al esquema del snapshot. Tampoco cambia la
  lógica de cálculo en `metrics.js` (fórmulas de cumplimiento, clasificación,
  agrupación) — ver el spec original
  (`docs/superpowers/specs/2026-07-16-panel-control-design.md`) para esas reglas, que
  siguen vigentes tal cual. No agrega campos nuevos al detalle de Anomalías
  (`Responsable`/`fecha` siguen ausentes — requeriría tocar Python, fuera de alcance).
  No agrega vistas ni pestañas nuevas — misma información arquitectónica (IA), mejor
  presentación.
- Es 100% presentación sobre datos existentes: el archivo `js/metrics.js` (y sus
  tests) no se toca.

## Sistema de diseño (tokens)

**Paleta:**
- Neutros: escala de grises azulados (slate). Modo claro: fondo `#f8fafc`, texto
  principal `#0f172a`. Modo oscuro: fondo `#0b1220`, texto principal `#e2e8f0`.
- Acento de marca (elementos interactivos: tabs activos, botones, focus ring, nunca
  para representar datos): azul marino `#1e3a5f` (claro) / `#3b6ea5` (oscuro).
- Semántico de cumplimiento (único uso de color con significado de dato, en gráficos,
  badges y bordes de estado):
  - Alto/Cumplida: verde `#15803d` (claro) / `#4ade80` (oscuro)
  - Medio/En plazo: ámbar `#a16207` (claro) / `#facc15` (oscuro)
  - Bajo/Vencida: rojo `#b91c1c` (claro) / `#f87171` (oscuro)
  - Sin datos: gris neutro, ambos modos

**Tipografía:** `system-ui` (sin fuentes externas, coherente con cero dependencias).
Escala: KPI hero ~2.5rem/bold, `h2`/`h3` de sección con jerarquía consistente, texto de
tabla ~0.9rem.

**Superficies:** tarjetas (`.card`) con fondo levemente distinto al de la página,
borde 1px sutil, radio 8px, sombra suave solo en modo claro (en oscuro, borde más
visible reemplaza la sombra). Grid de espaciado en unidades de 8px.

**Foco/accesibilidad:** anillo de foco visible en azul marino en todo elemento
interactivo (incluidos gráficos SVG), contraste AA verificado en ambos modos.

Todo esto se implementa como custom properties CSS en `:root`, con overrides bajo
`@media (prefers-color-scheme: dark)` — sigue el `color-scheme: light dark` que ya
declara `styles.css` hoy.

## Login y barra global

- **Login:** tarjeta centrada (hoy es un formulario sin marco flotando). Título
  "Panel de Control" / subtítulo "Control Interno". Botón con estado de carga
  ("Verificando…") durante el POST a `/api/login`. Error dentro de la tarjeta con
  transición de aparición suave, no salto brusco.
- **Barra global** (sticky, persiste en las 3 pestañas):
  - Filtros Empresa/Sucursal: `<select>` nativo (accesibilidad) con estilo custom.
  - Selector de ventana Mes actual ⇄ Año completo: toggle de dos botones (reemplaza
    el `<select>` actual) — un click, sin abrir dropdown.
  - Selector de mes (`input type=month`): visible solo cuando ventana = Mes actual.
  - "Última actualización: hace X min" con punto de estado coloreado con la paleta
    semántica: verde <1h, ámbar 1-3h, rojo >3h (hoy es solo texto con clase `.error`
    a partir de 3h).
  - Loading skeleton (bloques grises pulsantes) mientras carga el snapshot inicial,
    en vez de contenido en blanco.
- **Tabs:** subrayado animado al cambiar de pestaña (transición de color/posición,
  no salto instantáneo), sticky debajo de la barra global.

## Pestaña Resumen

- **KPI hero:** tarjeta grande con el % general en tipografía grande, coloreado por
  clasificación, con un anillo de progreso SVG (donut) como refuerzo visual. Debajo,
  "X de Y instancias cumplidas" + barra de progreso lineal fina. Si
  `porcentaje === null`: "Sin datos aún" con ícono neutro, sin donut roto.
- **3 chips de clasificación** (Alto/Medio/Bajo): mini-tarjetas con conteo grande e
  ícono. **Clickeables** — click en un chip cambia a la pestaña Desglose con un filtro
  rápido aplicado a los códigos de esa clasificación (ver "Filtro activo" abajo).
- **Panel de baja frecuencia:** tarjetas compactas tipo kanban agrupadas por estado
  (Cumplida/Vencida/En plazo) en vez de tabla — código, nombre, badge de estado, fecha
  límite. Más escaneable para pocos ítems que filas de tabla.

## Pestaña Desglose

- **Toggle "Agrupar por"** (Área de Control / Frecuencia): mismo patrón de dos
  botones que el toggle de ventana (reemplaza el `<select>` actual).
- **Gráfico de barras horizontales SVG a medida:** una barra por grupo, largo
  proporcional al %, coloreada por clasificación, nombre + % junto a la barra.
  Animación de "crecimiento" al cargar/cambiar filtro (transición CSS, no aparición
  instantánea). **Click en una barra** filtra la tabla de Código de Tarea de abajo a
  ese grupo, resaltando la barra activa.
- **Tabla de Código de Tarea:** agrega orden por columna (click en header) y buscador
  de texto libre por nombre/código — funcionalidad que el spec original preveía y
  nunca se implementó. Borde izquierdo coloreado por clasificación en vez de fila
  completa pintada (más sobrio). Si hay un filtro activo (desde un chip de Resumen o
  una barra), aparece un chip removible arriba de la tabla: `Filtrado: Bajo ✕`.
- **Estado vacío:** "No hay tareas para esta selección" con ícono simple.

## Pestaña Anomalías

- **3 rankings visuales** (Área de Control, Código de Tarea, Criterio): mismo
  componente de barras horizontales SVG que Desglose, top 5-8 con "+ N más" si hay
  más, ordenado de mayor a menor. **Click en una barra** filtra la tabla de detalle a
  ese valor.
- **Tabla de detalle:** agrega orden por columna y buscador de texto libre. Columnas
  actuales sin cambios (Empresa, Sucursal, Código/Nombre, Período, Criterio,
  Evidencia, Comentario) — `Responsable`/`fecha` siguen fuera de alcance (requieren
  tocar Python). Chip de filtro activo removible si viene de un click en un ranking.
- **Estado vacío:** "No hay anomalías para esta selección" con ícono positivo (buena
  noticia, no alarmante).

## Interacciones, responsive y accesibilidad

- **Transiciones:** cambio de filtro/ventana/tab hace fade-out/fade-in corto (~150ms)
  del contenido, no reemplazo brusco del DOM.
- **Loading:** skeleton pulsante solo en la carga inicial del snapshot; todo lo demás
  es filtrado client-side instantáneo (sin más llamadas a red).
- **Responsive:** en mobile, la barra global colapsa a layout apilado; las tablas
  anchas (Anomalías, Código de Tarea) scrollean horizontalmente dentro de su propio
  contenedor (`overflow-x: auto`), nunca desbordan la página; los gráficos de barras
  reducen tamaño de fuente pero no recortan información.
- **Accesibilidad:** contraste AA en ambos modos; foco de teclado visible en todo
  elemento clickeable incluidas las barras SVG (`tabindex`, `role="button"`, manejo de
  Enter/Espacio); `aria-label` describiendo el valor en cada elemento de gráfico.

## Arquitectura de archivos

```
panel/js/charts.js   (nuevo)  → funciones puras que generan el SVG de las barras
                                 horizontales (Desglose + rankings de Anomalías) y el
                                 donut del KPI hero. Testeadas con el mismo estilo que
                                 metrics.js/metrics.test.js (input de datos → output
                                 de estructura), sin depender del DOM real donde sea
                                 posible.
panel/js/render.js   (reescrito) → usa charts.js, genera el markup con las clases del
                                 sistema de diseño. Sigue recibiendo los mismos datos
                                 de metrics.js — sin cambios en metrics.js.
panel/js/app.js      (extendido) → agrega manejo de "filtro activo" (chip removible) y
                                 wiring de clicks en chips/barras que cambian de
                                 pestaña o filtran tabla. El resto (fetch, estado de
                                 filtros globales) queda igual.
panel/styles.css     (reescrito) → variables CSS del sistema de diseño (custom
                                 properties), overrides bajo
                                 @media (prefers-color-scheme: dark).
panel/index.html     (ajustado) → estructura de tarjetas, toggles en vez de selects
                                 para ventana/agrupar-por. Mantiene los IDs que
                                 app.js necesita.
```

No se toca ningún archivo Python (`generar_snapshot_panel.py`, `api/*.py`) ni el
esquema del snapshot.

## Manejo de errores y casos borde

- Snapshot no cargó aún al entrar: loading skeleton, no pantalla en blanco.
- `/api/snapshot` devuelve 502 o `/api/login` falla: mensaje de error dentro de la
  tarjeta/zona correspondiente (mismo comportamiento de hoy, con mejor estilo).
- Filtro activo (chip) que no matchea ninguna fila tras cambiar Empresa/Sucursal en la
  barra global: el chip se mantiene, la tabla muestra el estado vacío estándar de esa
  pestaña (no se limpia el filtro solo).
- Gráfico de barras con un solo grupo o clasificación "sin_datos": se muestra igual
  (barra gris, sin longitud proporcional a un %), no se oculta la sección.
- Buscador de texto libre sin resultados: mismo estado vacío que "sin datos para esta
  selección", no una tabla en blanco sin mensaje.

## Testing

- `panel/js/charts.test.js` (nuevo, mismo runner que `metrics.test.js`): dado un
  conjunto de grupos con % y clasificación, genera el markup/atributos SVG esperados;
  casos borde (0%, 100%, sin datos, un solo grupo, lista vacía).
- Tests existentes de `metrics.test.js` no cambian — la lógica de cálculo es la misma.
- **Manual (no cubierto por tests automáticos):** revisar visualmente ambos modos
  (claro/oscuro) en desktop y mobile; verificar navegación completa por teclado
  (incluidas barras SVG); confirmar que click en chip/barra filtra correctamente la
  tabla relacionada y que el chip de filtro activo se puede remover; confirmar que las
  tablas anchas no desbordan la página en mobile.

## Fuera de alcance

- Cualquier cambio a `generar_snapshot_panel.py`, funciones serverless, o el esquema
  del snapshot.
- Cambios a las fórmulas de cumplimiento/clasificación en `metrics.js`.
- Nuevas pestañas, nuevos agregados o nuevos campos de dato (ej. tendencias en el
  tiempo, comparación entre sucursales lado a lado) — no se pidió, y ampliaría el
  alcance de "rediseño visual" a "nueva funcionalidad".
- Librerías de gráficos externas (Chart.js u otras) — decisión tomada de ir con SVG a
  medida sin dependencias.
