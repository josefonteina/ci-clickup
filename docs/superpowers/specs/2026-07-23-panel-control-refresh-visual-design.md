# Panel de Control — Refresh visual e interacciones (2026-07-23)

## Contexto

El Panel de Control (`panel/`) ya pasó por un rediseño visual el 2026-07-18 (tokens CSS, gráficos SVG a medida, interacciones de filtro cruzado, tablas ordenables con buscador). Funcionalmente está completo y correcto, pero visualmente es utilitario: paleta de 4 colores semánticos nada más, tipografía `system-ui` sin escala formal, transiciones inconsistentes (duraciones sueltas: 0.15s, 0.4s conviviendo sin criterio), sin animaciones de entrada, y 3 barras sticky apiladas (header + filtros + tabs) que comen espacio vertical, especialmente en mobile.

Este spec cubre un **refresh visual y de interacción** del panel existente: mismo stack (vanilla JS/CSS, cero dependencias de runtime), sin cambios de arquitectura, sin nuevos tipos de gráfico, sin tocar `panel/api/*.py` ni el snapshot. Es 100% frontend.

## Objetivo

Que el panel se vea y se sienta como un dashboard enterprise pulido (tipo Linear/Vercel/Stripe) y no como una maqueta funcional — con más jerarquía visual, transiciones con propósito, y un layout que aprovecha mejor el espacio, sin agregar features de datos nuevas ni romper ninguna interacción existente (filtros cruzados, expandir/colapsar, orden de tablas, búsqueda con foco retenido, descarga CSV).

## Fuera de alcance

- Nuevos tipos de gráfico (sparklines, comparativas, anillos múltiples) — evaluado y descartado en brainstorming; se mantienen donut + barras horizontales/verticales.
- Cambios a `generar_snapshot_panel.py`, `panel/api/_auth.py`, `panel/api/_upstash.py` o cualquier dato que viaje en el snapshot.
- Roles/permisos diferenciados por usuario (sigue siendo una sola contraseña compartida).
- Nuevas pestañas o KPIs de negocio adicionales.

## 1. Fundamentos (tokens de diseño)

**Tipografía**: Inter vía Google Fonts (`<link>` en `index.html`), con `system-ui` como fallback en la pila (`font-family: 'Inter', system-ui, sans-serif`) y `font-display: swap` para evitar texto invisible si la fuente tarda. Escala formal: 12 / 14 / 16 / 20 / 24 / 32px reemplazando los tamaños ad-hoc actuales. `font-variant-numeric: tabular-nums` en celdas numéricas de tablas y en el texto del donut/KPI para que los dígitos no salten de ancho al cambiar.

**Paleta**: se mantiene el acento azul actual (`--color-acento: #1e3a5f`) y los 4 semáforos existentes (`--color-alto/medio/bajo/sin-datos`) sin tocar su significado. Se agregan:
- `--color-acento-hover` (`#3b6ea5`, el mismo azul que hoy solo existe en dark mode) para estados hover/activo en light mode.
- `--color-destaque` (ámbar `#d97706`, ajustado a 3:1 mínimo de contraste) reservado *exclusivamente* para el estado "activo como filtro" de chips y barras — nunca se reutiliza para clasificación alto/medio/bajo, que sigue siendo verde/ámbar-oscuro/rojo.

**Elevación**: 3 niveles de sombra (`--sombra-reposo`, `--sombra-hover`, `--sombra-flotante`) reemplazando la sombra única `--sombra-card` actual, para dar profundidad a cards y al header sticky sin volverse ornamentado.

**Radios y espaciado**: radio de card sube de 8px a 10px. El ritmo de espaciado de 8px (`--espaciado`) se mantiene, ya es consistente.

**Motion tokens**: `--dur-rapida: 150ms`, `--dur-media: 250ms`, `--ease-entra: cubic-bezier(0,0,0.2,1)` (para elementos que aparecen/entran), `--ease-sale: cubic-bezier(0.4,0,1,1)` (para elementos que desaparecen/salen). Todas las transiciones y animaciones nuevas usan estos tokens; no se introducen duraciones sueltas nuevas.

## 2. Layout

**Header consolidado**: `#app-header` y `#global-bar` (hoy 2 barras sticky separadas, 40px + variable) se fusionan en una sola barra sticky: nombre del panel compacto a la izquierda, controles de filtro/toggle/CSV/última-actualización a la derecha. Los tabs quedan como segunda barra sticky debajo — de 3 barras pasa a 2, liberando espacio vertical.

**Sombra de scroll**: la barra fusionada gana `--sombra-hover` solo cuando `window.scrollY > 0` (un listener de scroll liviano en `app.js` que alterna una clase `.con-sombra`), en vez de sombra fija o ausente como hoy.

**Filtros en mobile**: los controles de filtro (empresa, sucursal, ventana, mes) se agrupan en un `<details><summary>Filtros</summary>...</details>` nativo. El `<summary>` muestra el conteo de filtros no-default activos (ej. "Filtros · 2"). Colapsado por defecto solo bajo el breakpoint de 640px (vía CSS, forzando `open` por defecto arriba de ese ancho con `[open]` en la media query de desktop). Accesible por teclado sin JS adicional — es semántica nativa del navegador.

**Indicador de tab animado**: el subrayado de la pestaña activa pasa de "cambiar `border-bottom-color` instantáneo" a un `<span>` absoluto que se desliza con `transform: translateX(...) scaleX(...)` calculado en JS (mide `offsetLeft`/`offsetWidth` del botón activo) cada vez que cambia el tab. Con `prefers-reduced-motion: reduce`, el indicador salta sin transición.

**Transición entre tabs**: dado que `rerender()` reconstruye los 3 `.tab-panel` en cada cambio de filtro (no en cada cambio de tab — cambiar de tab solo alterna `hidden`, el contenido ya está en el DOM), la transición se implementa en `activarTab()`: al activar un tab se le agrega la clase `.tab-entrando` (que dispara una `@keyframes` de fade + `translateY(8px→0)`, ~200ms) antes de quitarle `hidden`, y se remueve la clase al terminar la animación (`animationend`). Con reduced-motion, la clase no dispara keyframe (se anula en el media query) y el cambio es instantáneo como hoy.

## 3. Componentes

**KPI hero (donut)**: el `<text>` del centro cuenta animado desde el valor mostrado anteriormente (o 0 en la carga inicial) hasta el nuevo `%`, vía `requestAnimationFrame` en un helper nuevo (`animarNumero(el, desde, hasta, duracionMs)` en `charts.js` o `app.js`). Como el donut se recrea por completo en cada `rerender()` (innerHTML), el valor "desde" se lee del DOM *antes* de reemplazar el HTML (buscar `.donut-texto` actual, parsear su `%`) — si no existe (primera carga) arranca en 0. Con `prefers-reduced-motion: reduce`, se salta directo al valor final sin animar frames. El anillo SVG ya anima su `stroke-dasharray` vía CSS `transition` (se mantiene tal cual), se le agrega una sombra interior sutil (`filter: drop-shadow(...)`) para que no se vea plano.

**Chips de resumen** (Alto/Medio/Bajo/vencidas/cumplidas-tarde): rediseño visual como tarjeta-chip (punto de color + número grande + etiqueta chica en vez de botón de texto plano), con `transform: scale(0.97)` al presionar (`:active`) y transición de fondo/borde al hover usando los nuevos motion tokens. Sin cambios de comportamiento (siguen disparando el mismo filtro cruzado).

**Barras horizontales/verticales** (`barraHorizontalHTML`, `barraVerticalHTML` en `charts.js`):
- Tooltip 100% CSS: se agrega un atributo `data-tooltip="12 de 15 cumplidas"` (texto ya calculado en `render.js`, sin lógica nueva) y un `::after` que lo muestra en hover/focus vía `content: attr(data-tooltip)` — cero JS adicional.
- Entrada escalonada: cada fila recibe `style="--i: <índice>"` inline; una `@keyframes` anima `width`/`height` desde 0 hasta el valor final del inline `style`, con `animation-delay: calc(var(--i) * 30ms)`. Como cada `rerender()` recrea los nodos, la animación de entrada se dispara sola en cada render (comportamiento correcto: recalcular filtro = nueva "entrada" de barras, es la señal visual de que el filtro cambió los datos).
- Extremos redondeados ya existen (`border-radius` en `.barra-relleno`); se agrega un gradiente sutil de 2 stops del mismo color (mismo tono, ligeramente más claro arriba) para dar cuerpo.

**Tablas** (Desglose/Anomalías): header sticky dentro de `.tabla-scroll` (hoy solo tiene scroll horizontal, no sticky vertical), striping cebra sutil (`tr:nth-child(even)`), flechas de orden con transición de opacidad (aparecen atenuadas siempre en el header ordenable, se intensifican en la columna activa) en vez de aparecer/desaparecer abruptas. Las filas expandibles (sucursal → períodos) pasan de aparecer instantáneas a animar `grid-template-rows: 0fr → 1fr` en un wrapper interno (técnica CSS-only para animar "auto height" sin JS de medición) — si el navegador no soporta `grid-template-rows` animado (fallback silencioso a aparición instantánea, no rompe nada).

**Skeleton de carga**: el pulso de opacidad actual (`skeleton-pulso`) se reemplaza por un shimmer (gradiente lineal que barre de izquierda a derecha) más parecido a los estándares de loading de dashboards modernos. Con reduced-motion, el shimmer se detiene en un tono estático (visible pero sin movimiento).

**Chips de filtro activo** ("✕" para quitar): el carácter `✕` se reemplaza por un ícono SVG inline (de Phosphor, `X` o `XCircle`, 14px) consistente con el resto del sistema — se evita el emoji/carácter suelto como ícono.

## 4. Motion y accesibilidad

- Sistema de timing único: todas las transiciones/animaciones nuevas usan `--dur-rapida`/`--dur-media` y `--ease-entra`/`--ease-sale`; no se introducen valores sueltos.
- `@media (prefers-reduced-motion: reduce)` global: anula duraciones de transición/animación a `0.01ms`, el conteo del donut/KPI salta directo al valor final, el indicador de tab salta sin transición, el shimmer del skeleton queda estático.
- Foco de teclado: se mantiene `:focus-visible` con outline de 2px, extendido al `<summary>` del filtro mobile y al indicador de tab (sigue siendo un `<button>` real, no pierde semántica).
- Contraste: `--color-destaque` (ámbar de interacción) se valida a 3:1 mínimo contra fondo en ambos modos antes de cerrar la implementación; el azul secundario a 4.5:1 para texto. Se revisan ambos modos claro/oscuro explícitamente (no se asume que lo que se ve en uno funciona en el otro).
- `font-display: swap` + fallback `system-ui`: si Google Fonts tarda o falla, no hay texto invisible ni layout roto.
- Tooltips de barras y `<details>` de filtros son CSS/HTML nativo — no agregan superficie de JS nueva para mantener.

## 5. Alcance de archivos

| Archivo | Cambio |
|---|---|
| `panel/styles.css` | Reescritura de tokens (tipografía, paleta, elevación, motion) + estilos nuevos de todos los componentes listados arriba. El grueso del cambio. |
| `panel/index.html` | `<link>` a Google Fonts (Inter); fusión de `#app-header`+`#global-bar` en una sola barra; filtros mobile envueltos en `<details>/<summary>`. |
| `panel/js/render.js` | Agrega `data-tooltip` a las barras (texto ya calculado, sin lógica nueva) e índices (`--i`) para el stagger de animación. No cambia firmas de funciones exportadas usadas por tests. |
| `panel/js/charts.js` | `barraHorizontalHTML`/`barraVerticalHTML`/`donutSVG` ganan parámetros opcionales (tooltip, índice) con defaults que preservan el comportamiento actual; se agrega el helper `animarNumero`. |
| `panel/js/app.js` | Orquesta: sombra de scroll, indicador de tab deslizante + transición fade entre tabs, disparo de `animarNumero` sobre el `.donut-texto` al re-renderizar. No cambia la lógica de estado/fetch/filtros existente. |
| `panel/api/*.py`, snapshot | Sin cambios. |
| `charts.test.js`, `export.test.js`, `metrics.test.js` | Deben seguir pasando sin modificación — no se cambian firmas de funciones existentes, solo se agregan parámetros opcionales. |

## Riesgos / decisiones aceptadas

- Cargar Inter desde Google Fonts agrega una dependencia de red externa nueva en el `<head>` (el panel ya depende de Upstash externamente para datos, así que no es un cambio de postura de privacidad, pero es la primera dependencia de red *no funcional* — puramente estética). Mitigado con `font-display: swap` + fallback.
- La animación de `grid-template-rows` para filas expandibles no es soportada en navegadores muy viejos — degrada a aparición instantánea (comportamiento actual), no a un fallo visual.
- El conteo animado del KPI lee el valor "desde" del DOM antes de reemplazarlo por `innerHTML` — si en algún punto el orden de renderizado cambia (ej. se llama `animarNumero` después de que el nodo viejo ya fue reemplazado), el efecto se pierde silenciosamente (arranca desde 0 en vez de desde el valor anterior); no rompe la funcionalidad, solo el pulido visual. Se debe tener cuidado en la implementación de leer el valor antes de la línea que asigna `container.innerHTML`.
