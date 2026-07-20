# Cron rápido para frecuencia "S/necesidad" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reducir la demora entre que un auditor cierra una tarea de frecuencia `S/necesidad` y la aparición de la siguiente instancia, de hasta ~24hs (cron diario) a hasta ~15 min, sin webhooks ni infraestructura nueva.

**Architecture:** Un flag `--solo-bajo-demanda` en `renovar_tareas.py` filtra las `tarea_def` a procesar dejando solo las de `frecuencia == "S/necesidad"` antes del loop de sucursales en `main()`. Un nuevo workflow de GitHub Actions (`renovar_bajo_demanda.yml`) corre ese comando cada 15 min (6am-8pm hora Paraguay) para ambas empresas, en paralelo al cron diario existente (que sigue cubriendo todas las frecuencias sin cambios).

**Tech Stack:** Python 3.11, pytest + `unittest.mock`, GitHub Actions (cron).

## Global Constraints

- No se toca `renovar_diario.yml` ni el comportamiento de ninguna frecuencia calendario (Diario/Semanal/Quincenal/Mensual/Trimestral/Semestral/Anual).
- No se crea ningún script nuevo — el cambio de código vive enteramente en `renovar_tareas.py`.
- El nuevo workflow reusa los secrets ya existentes en GitHub (`CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`) — no se agregan secrets nuevos.
- Spec de referencia: `docs/superpowers/specs/2026-07-20-renovar-bajo-demanda-cron-design.md`.

---

### Task 1: Flag `--solo-bajo-demanda` en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:424-433` (bloque de `parser.add_argument`), `renovar_tareas.py:460` (línea de `empresa_tasks`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Consumes: constante ya existente `FRECUENCIA_BAJO_DEMANDA = "S/necesidad"` (`renovar_tareas.py:141`).
- Produces: nuevo argumento CLI `--solo-bajo-demanda` (`args.solo_bajo_demanda: bool`, default `False`). No introduce ninguna función/símbolo nuevo — nada más en el archivo depende de esto.

Estado actual relevante de `main()` (ya verificado en el archivo):

```python
    parser.add_argument("--desde",     default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    args = parser.parse_args()
```
y más abajo:
```python
    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
```

- [ ] **Step 1: Escribir el test que falla**

Agregar en `tests/test_renovar_tareas.py`, al final del archivo (mismo estilo que `test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group`, que ya patchea `parse_excel`/`ClickUpClient`/`run` con `monkeypatch.setattr(sys, "argv", ...)`):

```python
def test_main_solo_bajo_demanda_filtra_solo_frecuencia_s_necesidad(monkeypatch):
    import sys
    from unittest.mock import patch

    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 82, "nombre": "Revision especial", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "", "tipo": "", "area": "", "frecuencia": "S/necesidad",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--solo-bajo-demanda",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = [{"id": "container_1", "name": "Tarea 82: Revision especial"}]

    with patch("renovar_tareas.parse_excel", return_value=tareas), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client), \
         patch("renovar_tareas.run") as mock_run:
        import renovar_tareas
        renovar_tareas.main()

    # Solo la tarea 82 (S/necesidad) debe procesarse; la 55 (Mensual) se filtra.
    assert mock_run.call_count == 1
    assert mock_run.call_args.kwargs["tarea_def"]["cod"] == 82
```

- [ ] **Step 2: Correr el test para confirmar que falla**

Run: `python -m pytest tests/test_renovar_tareas.py::test_main_solo_bajo_demanda_filtra_solo_frecuencia_s_necesidad -v`
Expected: FAIL — `argparse` con `error: unrecognized arguments: --solo-bajo-demanda` (el flag todavía no existe), o `mock_run.call_count == 2` si el error de argparse no detiene el test como se espera. En cualquier caso, no debe pasar.

- [ ] **Step 3: Implementar el cambio mínimo**

En `renovar_tareas.py`, agregar el argumento al parser (justo después del bloque de `--desde`, antes de `args = parser.parse_args()`):

```python
    parser.add_argument("--desde",     default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    parser.add_argument("--solo-bajo-demanda", action="store_true", dest="solo_bajo_demanda",
                        help="Procesar solo tareas con frecuencia S/necesidad (usado por el cron rápido)")
    args = parser.parse_args()
```

Y agregar el filtro justo después de calcular `empresa_tasks`:

```python
    all_tasks     = parse_excel(args.excel)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    if args.solo_bajo_demanda:
        empresa_tasks = [t for t in empresa_tasks if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
```

- [ ] **Step 4: Correr el test para confirmar que pasa**

Run: `python -m pytest tests/test_renovar_tareas.py::test_main_solo_bajo_demanda_filtra_solo_frecuencia_s_necesidad -v`
Expected: PASS

- [ ] **Step 5: Correr toda la suite para confirmar que no rompió nada existente**

Run: `python -m pytest tests/ -v`
Expected: todos los tests PASS (incluidos los `test_main_*` existentes, que no pasan `--solo-bajo-demanda` y deben seguir procesando todas las frecuencias sin cambios, ya que el default de `action="store_true"` es `False`).

- [ ] **Step 6: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar flag --solo-bajo-demanda para el cron rapido de S/necesidad"
```

---

### Task 2: Nuevo workflow `.github/workflows/renovar_bajo_demanda.yml`

**Files:**
- Create: `.github/workflows/renovar_bajo_demanda.yml`

**Interfaces:**
- Consumes: flag `--solo-bajo-demanda` de `renovar_tareas.py` (Task 1), secrets de GitHub ya existentes (`CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`).
- Produces: nada que otra tarea consuma — es el último eslabón operativo.

- [ ] **Step 1: Crear el archivo del workflow**

Crear `.github/workflows/renovar_bajo_demanda.yml` con este contenido exacto (mismo patrón que `.github/workflows/renovar_diario.yml` y `.github/workflows/panel_snapshot.yml`, ya existentes en el repo):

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

- [ ] **Step 2: Validar la sintaxis YAML**

Run: `python -c "import yaml; yaml.safe_load(open('.github/workflows/renovar_bajo_demanda.yml', encoding='utf-8'))"`
Expected: sin output ni error (si `PyYAML` no está instalado en el entorno local, correr `pip show pyyaml` primero; si falta, usar en su lugar `python -c "import json,sys; print('skip-json-check')"` no aplica — alternativa sin dependencias: `Get-Content` y revisión visual del archivo, ya que GitHub Actions valida la sintaxis real al primer trigger).

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/renovar_bajo_demanda.yml
git commit -m "feat: agregar cron cada 15 min para renovar tareas S/necesidad"
```

---

### Task 3: Documentar el cambio en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md` (sección "Arquitectura", sección "Frecuencia \"S/necesidad\" (tareas a demanda)", sección "GitHub Actions (automatización en la nube)")

**Interfaces:**
- Consumes: nada de código — es documentación.
- Produces: nada que otra tarea consuma.

- [ ] **Step 1: Agregar la línea del nuevo workflow al árbol de Arquitectura**

En `CLAUDE.md`, en el bloque de árbol de archivos, buscar:

```
.github/workflows/renovar_diario.yml  → GitHub Actions: corre renovar_tareas.py cada día a las 6am
.github/workflows/panel_snapshot.yml  → GitHub Actions: corre generar_snapshot_panel.py cada 15 min (6am-8pm Paraguay)
```

Reemplazar por:

```
.github/workflows/renovar_diario.yml  → GitHub Actions: corre renovar_tareas.py cada día a las 6am
.github/workflows/renovar_bajo_demanda.yml → GitHub Actions: corre renovar_tareas.py --solo-bajo-demanda cada 15 min (6am-8pm Paraguay) para tareas S/necesidad
.github/workflows/panel_snapshot.yml  → GitHub Actions: corre generar_snapshot_panel.py cada 15 min (6am-8pm Paraguay)
```

- [ ] **Step 2: Actualizar la sección "Frecuencia \"S/necesidad\" (tareas a demanda)"**

Buscar el bullet:

```
- Cuando el auditor cierra la instancia (`EJECUTADO`), la siguiente corrida diaria de `renovar_tareas.py` (cron 6am, ver sección GitHub Actions) detecta que no queda ninguna abierta y crea la próxima — demora de hasta ~24hs, no es instantáneo (el sistema no tiene webhooks de ClickUp).
```

Reemplazar por:

```
- Cuando el auditor cierra la instancia (`EJECUTADO`), el cron dedicado `.github/workflows/renovar_bajo_demanda.yml` (corre `renovar_tareas.py --solo-bajo-demanda` cada 15 min, 6am-8pm hora Paraguay) detecta que no queda ninguna abierta y crea la próxima — demora máxima ~15 min dentro de esa ventana horaria (antes, hasta ~24hs con solo el cron diario). No es instantáneo porque el sistema sigue sin webhooks de ClickUp: se decidió aceptar esta demora acotada en vez de construir un endpoint que reciba eventos de ClickUp (ver `docs/superpowers/specs/2026-07-20-renovar-bajo-demanda-cron-design.md`). Fuera de esa ventana horaria, la corrida diaria (cron 6am/9am, ver sección GitHub Actions) sigue cubriendo el caso como respaldo.
```

- [ ] **Step 3: Agregar la referencia cruzada en la sección "GitHub Actions"**

Buscar la línea (cerca de la tabla de secrets, después de la fila de `CLICKUP_WATCHER_EMAILS`):

```
`panel_snapshot.yml` (Panel de Control) reusa `CLICKUP_API_KEY`/`CLICKUP_TEAM_ID` y además necesita `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` — ver sección "Panel de Control" arriba.
```

Agregar debajo:

```
`renovar_bajo_demanda.yml` reusa los mismos secrets que `renovar_diario.yml` (`CLICKUP_API_KEY`, `CLICKUP_TEAM_ID`, `CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`) — ver sección "Frecuencia S/necesidad" arriba para el detalle del cron y la cadencia.
```

- [ ] **Step 4: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar el cron rapido de S/necesidad en CLAUDE.md"
```

---

## Verificación end-to-end

1. `python -m pytest tests/ -v` — toda la suite pasa, incluido el test nuevo de Task 1.
2. Revisión visual de `.github/workflows/renovar_bajo_demanda.yml` contra el YAML ya validado de `renovar_diario.yml`/`panel_snapshot.yml` (mismos steps, mismo estilo de indentación).
3. **Paso manual del usuario, fuera de este plan** (toca ClickUp real — no se ejecuta automáticamente): después de hacer push/merge, disparar manualmente el workflow una vez desde GitHub Actions → "Renovar tareas S/necesidad" → "Run workflow" (`workflow_dispatch`) para confirmar que corre sin errores contra el workspace real, y luego dejar que el cron programado (`*/15 9-23 * * *`) tome el control. GitHub puede tardar hasta 24hs en descubrir un cron recién creado (quirk ya documentado en `CLAUDE.md`), así que el primer disparo automático real podría demorar — el disparo manual sirve para validar la lógica de inmediato sin depender de ese descubrimiento.
