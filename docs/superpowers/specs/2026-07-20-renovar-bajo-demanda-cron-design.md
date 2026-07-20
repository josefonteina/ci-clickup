# Cron rápido para frecuencia "S/necesidad" — Diseño

Fecha: 2026-07-20
Alcance: `renovar_tareas.py`, `.github/workflows/renovar_bajo_demanda.yml` (nuevo), `CLAUDE.md`.

## Contexto

La frecuencia `S/necesidad` (ver `docs/superpowers/specs/2026-07-02-frecuencia-bajo-demanda-design.md`) mantiene una sola instancia abierta por vez: cuando el auditor cierra la instancia actual, la siguiente corrida de `renovar_tareas.py` detecta que no queda ninguna abierta y crea la próxima. Esa detección hoy solo ocurre en la corrida diaria (`.github/workflows/renovar_diario.yml`, 6:13am y 9:13am UTC = 3:13am/6:13am Paraguay), con hasta ~24hs de demora entre el cierre y la aparición de la siguiente instancia. Esto se aceptó explícitamente como fuera de alcance en el diseño original.

La Tarea 96 (NEOMARKET SA), ya en producción con esta frecuencia, hizo evidente que esa demora molesta en el uso real: el auditor cierra la tarea y no tiene la siguiente disponible hasta el día siguiente.

Un webhook real de ClickUp daría detección casi instantánea, pero requiere infraestructura nueva (endpoint que reciba el evento, autenticación, suscripción del webhook) que hoy no existe en el proyecto. Se descartó a favor de un polling más frecuente: aceptar hasta ~15 min de demora a cambio de un cambio simple, sin infraestructura nueva, reutilizando el mismo patrón de cron ya validado por `panel_snapshot.yml` (cada 15 min, 6am-8pm hora Paraguay).

## Decisión de diseño

**No se crea un script nuevo.** Se agrega un flag `--solo-bajo-demanda` a `renovar_tareas.py` que filtra, antes del loop de sucursales en `main()`, las `tarea_def` de la empresa dejando solo las de `frecuencia == FRECUENCIA_BAJO_DEMANDA`. El resto del pipeline (`run()`, `_run_bajo_demanda()`, creación/reutilización de List, custom fields, vista) no cambia — ya es idempotente (`create_list`, `create_custom_field`, `create_dropdown_field`, `create_list_view` hacen find-or-create/find-or-update), por lo que correrlo cada 15 min es seguro y no duplica nada.

**Por qué un flag y no un script separado:** `run()` ya resuelve la rama `S/necesidad` internamente (`if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA`); un script nuevo duplicaría todo el setup de `main()` (parseo de Excel, resolución de members/watchers, folder/list/custom fields) sin aportar nada. Filtrar la lista de tareas a procesar es el cambio mínimo que logra el mismo resultado.

**Efecto del filtro en empresas/sucursales sin tareas S/necesidad:** si `empresa_tasks` queda vacío tras el filtro, `all_sucursales` queda vacío y el loop de sucursales no itera nada — el script termina casi de inmediato ("Listo.") sin tocar ClickUp. Hoy solo la sucursal de NEOMARKET SA con la Tarea 96 tiene filas afectadas; las corridas del cron rápido para APOLO IMPORT SA (sin ninguna fila `S/necesidad` todavía) son no-ops baratos.

**Cron dedicado, no se toca el cron diario existente:** `renovar_diario.yml` sigue corriendo 2 veces/día para todas las frecuencias, sin cambios. Un workflow nuevo (`renovar_bajo_demanda.yml`) corre cada 15 min, 6am-8pm hora Paraguay, y llama a `renovar_tareas.py` con `--solo-bajo-demanda` para ambas empresas.

**Confirmado con el usuario, explícitamente fuera de alcance:**
- Webhook real de ClickUp (detección en segundos) — se acepta la demora de hasta ~15 min del polling.
- Bajar el intervalo por debajo de 15 min o correr fuera de la ventana 6am-8pm — puede reconsiderarse más adelante si hace falta.
- Tocar `renovar_diario.yml` o el comportamiento de las demás frecuencias.
- Migrar o agregar filas al Excel — la Tarea 96 ya existe; no se agregan más filas como parte de este cambio.

## Cambio 1 — `renovar_tareas.py`: flag `--solo-bajo-demanda`

En el parser de `main()` (junto a los demás argumentos):

```python
    parser.add_argument("--solo-bajo-demanda", action="store_true", dest="solo_bajo_demanda",
                        help="Procesar solo tareas con frecuencia S/necesidad (usado por el cron rápido)")
```

Inmediatamente después de la línea actual:

```python
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
```

agregar:

```python
    if args.solo_bajo_demanda:
        empresa_tasks = [t for t in empresa_tasks if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA]
```

Nada más en `main()` ni en `run()`/`_run_bajo_demanda()` cambia. El resto del flujo (resolución de `all_sucursales`, `target`, folder/list/custom fields, loop de containers y `run()` por `tarea_def`) queda idéntico, ahora operando sobre una lista ya filtrada.

## Cambio 2 — Nuevo workflow `.github/workflows/renovar_bajo_demanda.yml`

```yaml
name: Renovar tareas S/necesidad

on:
  schedule:
    - cron: '*/15 9-23 * * *'   # cada 15 min, 6am-8pm hora Paraguay (UTC-3)
  workflow_dispatch:

jobs:
  renovar:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repo
        uses: actions/checkout@v4

      - name: Set up Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.11'

      - name: Instalar dependencias
        run: pip install -r requirements.txt

      - name: Renovar tareas S/necesidad
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          CLICKUP_ADMIN_EMAIL: ${{ secrets.CLICKUP_ADMIN_EMAIL }}
          CLICKUP_WATCHER_EMAILS: ${{ secrets.CLICKUP_WATCHER_EMAILS }}
        run: |
          python renovar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx --solo-bajo-demanda
          python renovar_tareas.py --empresa "NEOMARKET SA"    --excel ci_clickup.xlsx --solo-bajo-demanda
```

Reusa los mismos secrets que `renovar_diario.yml` (ya configurados en GitHub). No se pasa `--anio` ni `--desde`: la rama `S/necesidad` no los usa (`generate_periods` nunca se llama para esa frecuencia), y `--anio` ya tiene default (`datetime.now().year`).

El cron `*/15 9-23 * * *` sigue el mismo patrón horario que `panel_snapshot.yml` (9-23 UTC = 6am-8pm Paraguay, UTC-3 fijo).

## Manejo de errores

Sin cambios de comportamiento respecto a lo existente: `_crear_tarea` ya atrapa cualquier excepción y la reporta como `[ERROR]` sin abortar el resto del script. Si una corrida del cron rápido falla (ej. rate limit de ClickUp), la siguiente corrida 15 min después reintenta sola — mismo criterio de "la próxima corrida resuelve" que ya usa `renovar_diario.yml` para el resto de las frecuencias.

## Testing

`main()` ya tiene tests que invocan la función completa con `monkeypatch.setattr(sys, "argv", ...)` y `patch("renovar_tareas.parse_excel"/"ClickUpClient"/"run")` (ej. `test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group`). Se agrega un test en `tests/test_renovar_tareas.py` siguiendo ese mismo patrón:

- `test_main_solo_bajo_demanda_filtra_solo_frecuencia_s_necesidad`: `parse_excel` devuelve dos `tarea_def` de la misma empresa/sucursal con `frecuencia` distinta (`"Mensual"` y `"S/necesidad"`), `sys.argv` incluye `--solo-bajo-demanda`, se patchea `renovar_tareas.run` → se verifica `mock_run.call_count == 1` y que la única llamada corresponde a la `tarea_def` con `frecuencia == "S/necesidad"`.

Sin tests de integración contra ClickUp real ni contra GitHub Actions (convención del proyecto).

## Fuera de alcance

- Webhook real de ClickUp para detección instantánea — descartado a favor del polling de 15 min.
- Un script nuevo separado de `renovar_tareas.py` — el flag sobre el script existente alcanza y evita duplicar setup.
- Cambios en `create_tasks.py`, `limpiar_tareas.py`, `exportar_tareas.py`, `reasignar_auditor.py` o el panel — ninguno depende de la cadencia de creación de instancias `S/necesidad`.
- Ajustar el intervalo (15 min) o la ventana horaria (6am-8pm) — se puede revisar más adelante si la demora sigue siendo un problema o si el volumen de corridas se vuelve un costo relevante de GitHub Actions.
- Migrar o agregar filas al Excel con esta frecuencia — queda a criterio del usuario.
