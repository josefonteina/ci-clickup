# Panel de Control — dashboard en (casi) tiempo real

## Contexto

Hoy la única forma de ver el estado consolidado de Control Interno es correr
`exportar_tareas.py` y abrir el CSV a mano. Se pide un dashboard web
("Panel de Control") que se alimente solo de lo que se va cargando y
ejecutando en ClickUp, con tres vistas: % de cumplimiento (general y por
área/frecuencia/código), y un panel de anomalías detectadas. Lo van a mirar
gerencia y el equipo de auditores, no solo quien corre scripts localmente —
necesita estar accesible remotamente.

## Alcance

- **Sí** cubre: cálculo de cumplimiento por instancia de tarea (ver fórmulas
  abajo), clasificación bajo/medio/alto por código de tarea, ranking y
  detalle de anomalías por área/tarea/criterio, filtro por empresa/sucursal,
  selector de ventana (mes actual / año completo), protección por contraseña
  compartida.
- **No** cubre: cuentas individuales por auditor ni datos filtrados por rol
  (decisión: una sola contraseña, todos ven todo — ver "Seguridad"),
  comparaciones año contra año, ni edición de nada en ClickUp (es de solo
  lectura, igual que `exportar_tareas.py`).
- Reutiliza `clickup_api.py` y `excel_parser.py` tal cual existen.

## Arquitectura

```
GitHub Actions (cron cada 15-30 min, 6am-8pm hora Paraguay)
  └─ generar_snapshot_panel.py
       ├─ lee ci_clickup.xlsx (área, frecuencia, código, empresa)
       ├─ recorre ClickUp en paralelo (ThreadPoolExecutor), acotado al año en curso
       ├─ arma una fila por instancia (igual espíritu que exportar_tareas.py)
       └─ PUT del JSON resultante a Upstash Redis (REST API), clave fija "panel:snapshot"

Vercel (proyecto con Root Directory = panel/, plan Hobby)
  ├─ panel/api/login.py     — valida contraseña, setea cookie de sesión firmada
  ├─ panel/api/snapshot.py  — valida cookie, GET a Upstash, devuelve el JSON tal cual
  └─ panel/index.html + app.js + styles.css — estático, Chart.js por CDN sustituible
       ├─ pantalla de login
       └─ barra global (Empresa/Sucursal, ventana Mes/Año, "última actualización")
            + pestañas Resumen / Desglose / Anomalías
```

Todo el cálculo de métricas (fórmulas de la próxima sección) vive en
`app.js`, no en el script Python ni en las funciones serverless: el snapshot
que se publica es **fila por instancia** (crudo), no pre-agregado. Así, cambiar
de filtro o de ventana en el navegador es instantáneo (no requiere volver a
pedirle nada al backend) y no hay que precalcular cada combinación posible de
filtros del lado del servidor.

Servicios nuevos a crear (todos free tier, sin tarjeta): cuenta en Vercel,
cuenta en Upstash.

## `generar_snapshot_panel.py` (nuevo)

Recorre `Space CONTROL INTERNO → Folder (empresa) → Lista (sucursal) → Tarea`
igual que `exportar_tareas.py`, con dos diferencias clave:

1. **Acotado al año en curso:** antes de pedir el detalle de una tarea
   (`get_task_detail`, la llamada cara), se descarta cualquier subtarea cuyo
   `start_date` (ya viene en la respuesta liviana de `get_all_tasks`) no caiga
   en el año actual. Esto acota el tiempo de corrida a medida que pasan los
   años, en vez de crecer sin límite como el CSV histórico de
   `exportar_tareas.py`.
2. **Paralelizado:** los `get_task_detail` restantes se piden con
   `ThreadPoolExecutor` (~8-10 workers). Cada llamada individual reintenta
   hasta 3 veces con backoff ante error transitorio (timeout, 429, 5xx); si
   sigue fallando, esa tarea puntual se omite y se loguea `[WARN]` (igual
   patrón que el `try/except` de `exportar_tareas.py`).

```python
def fetch_instances(client, excel_lookup: dict, año: int) -> list[dict]:
    """Recorre todas las empresas/sucursales, filtra por año, trae detalle
    en paralelo. Devuelve una lista de dicts (ver esquema de snapshot abajo).
    Levanta RuntimeError si más de la mitad de los get_task_detail fallan
    (señal de que ClickUp está caído / token inválido) — en ese caso el
    caller no debe publicar nada."""

def instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str,
                      excel_lookup: dict) -> dict:
    """Análogo a task_to_row de exportar_tareas.py, pero:
    - incluye TODOS los items del checklist CRITERIOS (no solo resolved),
      cada uno con {criterio, evidencia, resuelto} — el frontend decide qué
      contar como anomalía (resuelto=True y criterio != 'Sin anomalías').
    - due_date/start_date/date_closed se exportan como ISO 8601, no como
      texto ya formateado en horario Paraguay (eso lo hace app.js al
      renderizar, con Intl.DateTimeFormat)."""

def build_snapshot(instances: list[dict]) -> dict:
    """{"generated_at": <ISO 8601 UTC>, "instances": [...]}."""

def publish_snapshot(snapshot: dict, upstash_url: str, upstash_token: str) -> None:
    """PUT a {upstash_url}/set/panel:snapshot con el JSON serializado,
    Authorization: Bearer {upstash_token}."""
```

**Esquema de cada instancia** en `snapshot["instances"]`:

```json
{
  "empresa": "APOLO IMPORT SA",
  "sucursal": "CDE",
  "sector_lista": "Tarea 12: Arqueo de caja",
  "cod": 12,
  "nombre": "Arqueo de caja",
  "area": "TESORERÍA",
  "frecuencia": "Diario",
  "periodo": "2026-07-15",
  "start_date": "2026-07-15T00:00:00-03:00",
  "due_date": "2026-07-15T23:59:59-03:00",
  "status_type": "closed",
  "date_closed": "2026-07-15T18:04:00-03:00",
  "resultado": "CON ANOMALÍAS",
  "criterios": [
    {"criterio": "Efectivo cuadra con arqueo", "resuelto": true, "evidencia": 3},
    {"criterio": "Sin anomalías", "resuelto": false, "evidencia": null}
  ]
}
```

## Fórmulas de cumplimiento (implementadas en `panel/app.js`)

- **Se resuelve** una instancia cuando `date_closed` no es nulo **o**
  `due_date <= ahora` — lo que ocurra primero. Mientras no se cumpla ninguna
  de las dos, no cuenta ni suma ni resta.
- **Cumple** si `status_type === "closed"`, sin importar si fue antes o
  después de `due_date` (decisión: cerrada tarde cuenta igual que a tiempo).
- **Qué frecuencias entran al %, según la ventana:**
  - Ventana = Mes actual → Diario, Semanal, Quincenal, Mensual.
  - Ventana = Año completo → además Trimestral, Semestral, Anual (su período
    ya encaja en un año: 4/2/1 instancias respectivamente).
  - `S/necesidad` nunca entra al %: no tiene período de calendario. Vive
    siempre en el panel de baja frecuencia.
- **% general (Resumen):** `Σ cumplidas / Σ resueltas` sobre todas las
  instancias que entran según la ventana — ponderado por cantidad de
  instancias (confirmado: lo Diario domina el número a propósito).
- **% por Área de Control / % por Frecuencia / % por Código de Tarea:**
  mismo cálculo, agrupado por esa dimensión.
- **Clasificación** (aplica a nivel Código de Tarea, y como color de barra en
  Área/Frecuencia): 0-49% bajo (rojo), 50-79% medio (amarillo), 80-100% alto
  (verde). Si `resueltas === 0` → "Sin datos aún" (gris), no entra en los
  conteos de bajo/medio/alto.
- **Panel de baja frecuencia** (Trimestral/Semestral/Anual cuando la ventana
  es Mes actual, y S/necesidad siempre): por código de tarea, se toma su
  instancia vigente (la más reciente) y se le asigna:
  - Cumplida (verde): `status_type === "closed"`.
  - Vencida (rojo): no cerrada y `due_date <= ahora`.
  - En plazo (gris): no cerrada y `due_date > ahora` (o sin `due_date`, caso
    S/necesidad).
- **Anomalía** = cada item de `criterios` con `resuelto === true` y
  `criterio !== "Sin anomalías"`.

## Backend serverless (`panel/api/`)

```python
# panel/api/login.py
# POST {"password": "..."}
# - compara contra PANEL_PASSWORD (env var de Vercel)
# - rate-limit: máx. 5 intentos fallidos cada 15 min por IP (contador en Upstash)
# - éxito: Set-Cookie sesión = "{expiry_unix}.{hmac_sha256(expiry, PANEL_SESSION_SECRET)}"
#   HttpOnly; Secure; SameSite=Strict; 30 días
# - fallo: 401 {"error": "Contraseña incorrecta"} o 429 si se pasó el rate-limit

# panel/api/snapshot.py
# GET
# - valida la cookie (recalcula HMAC, compara constant-time, chequea expiry > ahora)
# - inválida/ausente/vencida -> 401 {"error": "Sesión inválida"}
# - válida -> GET a Upstash (panel:snapshot), devuelve el JSON tal cual
# - si Upstash no responde -> 502 {"error": "No se pudo cargar el panel, reintentar"}
```

`vercel.json` fija runtime Python para `panel/api/*.py` y sirve el resto de
`panel/` como estático.

## Frontend (`panel/index.html` + `app.js`)

- **Login:** pantalla simple con input de contraseña; POST a `/api/login`;
  si OK, redirige a la barra global.
- **Barra global** (en las 3 pestañas): filtro Empresa/Sucursal ("Todas" por
  defecto), selector de ventana (Mes actual con selector de mes ⇄ Año
  completo), "Última actualización: hace X min" (de `snapshot.generated_at`;
  si pasan >3h, aviso "Los datos pueden estar desactualizados").
- **Pestaña Resumen:** % general grande + "X de Y instancias cumplidas";
  3 chips (cantidad de códigos Alto/Medio/Bajo); panel de baja frecuencia
  (tarjetas con badge Cumplida/Vencida/En plazo + fecha límite).
- **Pestaña Desglose:** selector "Agrupar por: Área de Control / Frecuencia"
  sobre un gráfico de barras horizontales coloreado por clasificación; debajo,
  tabla de Código de Tarea (Código, Nombre, Área, Frecuencia, Esperadas,
  Cumplidas, %, badge), ordenable y con buscador de texto libre.
- **Pestaña Anomalías:** 3 rankings de barras (Área de Control, Código de
  Tarea, Criterio) + tabla filtrable de detalle (Empresa, Sucursal,
  Código/Nombre, Período, Criterio, Evidencia, Comentario, Responsable,
  fecha). Respeta el mismo filtro global que las otras pestañas.
- Estados vacíos explícitos ("No hay tareas para esta selección", "Sin datos
  aún") en vez de gráficos rotos o en blanco.

## Seguridad

- Contraseña única compartida (`PANEL_PASSWORD`, env var secreta en Vercel,
  igual tratamiento que `CLICKUP_API_KEY` — nunca en git).
- Cookie de sesión firmada con `PANEL_SESSION_SECRET` (otra env var secreta),
  validada del lado del servidor en cada request a `/api/snapshot` — a
  diferencia de un chequeo solo en el navegador, esto sí bloquea a quien no
  tenga la clave, aunque sepa ver el código fuente.
- HTTPS por defecto (Vercel).
- Rate-limit de intentos fallidos (contador en Upstash) para frenar fuerza
  bruta.
- Revocación de emergencia: cambiar `PANEL_PASSWORD` y `PANEL_SESSION_SECRET`
  invalida todas las sesiones activas al instante.
- Sin cuentas individuales ni datos filtrados por rol (decisión: simplicidad
  por sobre granularidad — gerencia y auditores comparten la misma clave y
  ven el panel completo consolidado).

## Manejo de errores y casos borde

- Tarea sin checklist "CRITERIOS": `criterios: []` en el snapshot, no aporta
  nada a Anomalías.
- Checklist item viejo sin sufijo de evidencia (pre-2026-06-30): se reusa
  `parse_checklist_item` tal cual existe hoy; evidencia queda `null`.
- Código de tarea sin ninguna instancia resuelta en la ventana: "Sin datos
  aún", sin dividir por cero.
- Tarea en ClickUp sin código reconocido en el Excel: se excluye del
  snapshot y se loguea `[WARN]` (igual que hoy en `exportar_tareas.py`).
- Fallas puntuales de la API durante el recorrido paralelo: reintento con
  backoff; si persiste, se omite esa tarea puntual y se loguea.
- Falla grave (mayoría de llamadas fallan, o no se resuelve el Space):
  `fetch_instances` levanta `RuntimeError`, `generar_snapshot_panel.py`
  **no publica nada** — el snapshot anterior en Upstash queda intacto. Nunca
  se reemplaza un snapshot bueno por uno vacío o corrupto.
- Job de GitHub Actions no corre a tiempo: el timestamp de "última
  actualización" queda visiblemente viejo; aviso si pasan >3h.
- Upstash no responde: `/api/snapshot` devuelve 502 con mensaje claro.
- Contraseña incorrecta / sesión vencida: mensaje explícito, no error
  genérico.
- Filtro Empresa/Sucursal sin datos (sucursal nueva): estado vacío explícito.
- Ventana "Mes actual" muy temprano en el mes (día 1, nada vencido todavía):
  % general = "Sin datos aún".

## Testing

**`tests/test_generar_snapshot_panel.py` (pytest):**
- Regla de resuelta/cumple: abierta+no vencida (no cuenta), abierta+vencida
  (cuenta, no cumple), cerrada a tiempo (cuenta, cumple), cerrada tarde
  (cuenta, cumple), cerrada antes de vencer (cuenta, cumple).
- `fetch_instances` filtra por año antes de pedir detalle; omite tarea tras
  agotar reintentos; levanta `RuntimeError` si falla la mayoría.
- `instance_to_dict`: incluye todos los criterios (no solo resueltos);
  maneja checklist ausente y checklist item sin sufijo de evidencia.
- Tarea con código no reconocido en el Excel: se excluye, se loguea warning.
- `publish_snapshot`: arma el PUT correcto a Upstash.

**Tests JS (`panel/app.test.js` o similar, si el proyecto adopta un runner):**
- % ponderado por instancias, agrupación por área/frecuencia/código.
- Umbrales de clasificación en los bordes exactos (0/49/50/79/80/100).
- División por cero → "Sin datos aún".
- Filtrado de frecuencias según ventana (mes vs año completo).
- Estado de baja frecuencia (Cumplida/Vencida/En plazo).
- Conteo de anomalías, excluyendo "Sin anomalías".

**Backend serverless:** validación de cookie (firma válida/inválida/vencida),
comparación de contraseña, rate-limit de intentos fallidos.

**Manual / integración (no cubierto por tests automáticos):**
- Correr `generar_snapshot_panel.py` contra ClickUp real, confirmar que
  Upstash se actualiza.
- Login correcto/incorrecto, expiración de sesión, en el navegador.
- Verificar a mano el % de al menos una tarea de cada frecuencia contra
  ClickUp real.
- Filtro Empresa/Sucursal con datos reales, incluida una sucursal sin tareas.
- Confirmar que `/api/snapshot` responde casi al instante.
- Revisar consumo de minutos de GitHub Actions tras la primera semana con la
  cadencia de 15-30 min.
- Chequeo responsive/mobile.

## Variables de entorno / secrets nuevos

| Dónde | Variable | Uso |
|-------|----------|-----|
| GitHub Actions secret | `UPSTASH_REDIS_REST_URL` | URL REST de Upstash |
| GitHub Actions secret | `UPSTASH_REDIS_REST_TOKEN` | Token de Upstash (para el PUT del job) |
| Vercel env var | `UPSTASH_REDIS_REST_URL` | Igual, para el GET en `/api/snapshot` |
| Vercel env var | `UPSTASH_REDIS_REST_TOKEN` | Igual |
| Vercel env var | `PANEL_PASSWORD` | Contraseña compartida del panel |
| Vercel env var | `PANEL_SESSION_SECRET` | Firma HMAC de la cookie de sesión |

## Fuera de alcance

- Cuentas individuales / permisos por rol o por sucursal.
- Comparaciones históricas año contra año (el snapshot solo cubre el año en
  curso).
- Cualquier escritura hacia ClickUp (el panel es de solo lectura).
- Notificaciones/alertas automáticas (ej. email si una tarea queda vencida)
  — no se pidió, y agregarlo requeriría su propio diseño.
- Websockets / push instantáneo — la frescura de datos depende del cron
  (15-30 min), no de una conexión en vivo.
