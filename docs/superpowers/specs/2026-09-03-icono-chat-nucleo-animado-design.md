# Ícono de chat como núcleo animado

## Objetivo

Reemplazar el ícono estático de burbuja del botón flotante del chat por un núcleo energético cian/violeta, manteniendo el tamaño, la ubicación y la conducta actual del control.

## Diseño visual

El SVG del botón contendrá:

- un núcleo circular central con degradado cian-violeta;
- dos órbitas elípticas de trazo fino, con inclinaciones distintas;
- tres partículas pequeñas asociadas a las órbitas.

El núcleo emitirá un brillo pulsante tenue. Las órbitas girarán continuamente a velocidades y sentidos diferentes para producir profundidad sin distraer. Al pasar el cursor o recibir foco visible, se elevará levemente la intensidad del brillo y se acelerará de forma breve la animación.

## Implementación

Los cambios se limitan a `panel/index.html` y `panel/styles.css`:

- sustituir el `path` del SVG actual por la composición del núcleo, usando clases CSS específicas;
- agregar los degradados SVG requeridos en el propio icono;
- definir animaciones CSS para el pulso, las órbitas y las partículas;
- conservar `aria-hidden="true"` en el SVG y el `aria-label` existente en el botón, de modo que no cambie el acceso mediante lector de pantalla;
- dentro de `@media (prefers-reduced-motion: reduce)`, desactivar las animaciones y dejar un núcleo luminoso estático.

No se modifica JavaScript ni el comportamiento de abrir/cerrar el chat.

## Ajuste: núcleo sin fondo

El núcleo pasará a usar el espacio visual completo del botón: el SVG tendrá 56 × 56 px y su composición se escalará para ocupar casi todo ese lienzo. El botón conservará su caja fija de 56 × 56 px como área de clic y de foco, pero será transparente y no tendrá sombra ni un disco de color detrás del núcleo.

El halo cian/violeta será la única superficie visual del control. En hover y foco visible se intensificará el halo, sin restaurar el círculo de fondo ni desplazar el elemento. La preferencia de movimiento reducido seguirá desactivando todas las animaciones del núcleo.

## Estados y compatibilidad

El icono se mostrará correctamente en reposo, hover, foco por teclado y con movimiento reducido. El botón continuará usando sus colores de superficie y sus dimensiones existentes; solamente cambia la ilustración interna. La animación usa exclusivamente SVG y CSS estándares, sin imágenes, dependencias ni solicitudes de red.

## Pruebas

Se añadirá una prueba estática al conjunto de estilos para comprobar que existen las clases, la regla de reducción de movimiento y el botón transparente de 56 px. Se ejecutará la suite de pruebas del panel y se revisará el panel localmente en `http://localhost:4321`.
