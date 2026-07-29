# Frecuencia Cuatrimestral y prueba de carga multiempresa Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar la frecuencia Cuatrimestral, dar descripción real a las 13 empresas de prueba, y permitir procesar varias empresas en una sola corrida de `create_tasks.py`/`limpiar_tareas.py`, para poder ejecutar y luego limpiar una prueba de carga sobre todas las empresas del Excel menos NEOMARKET SA.

**Architecture:** Cambios puntuales sobre archivos existentes, sin scripts nuevos. `renovar_tareas.py` gana un tercer patrón de período (Cuatrimestral) junto a Trimestral/Semestral/Anual. `doc_builder.py` extiende un diccionario de mapeo ya existente. `create_tasks.py`/`limpiar_tareas.py` mueven la resolución de "qué empresas procesar" a `main()`, iterando y aislando errores por empresa, sin tocar las funciones `dry_run()`/`run()` que ya usan los tests actuales.

**Tech Stack:** Python 3 (pytest), JavaScript (node:test, usado por el panel).

## Global Constraints

- No crear scripts nuevos — todo se resuelve adaptando `create_tasks.py`, `limpiar_tareas.py`, `renovar_tareas.py`, `doc_builder.py` y `panel/js/metrics.js`.
- Las firmas de `create_tasks.dry_run()` y `create_tasks.run()` no cambian (siguen tomando una sola empresa) — el soporte multiempresa vive únicamente en `main()`.
- `limpiar_tareas.py` no obtiene `--todas`/`--excluir` — solo `--empresa` con `nargs="+"` (a propósito, por ser un borrado en cascada).
- Todo texto de UI/mensajes nuevo va en español, siguiendo el estilo ya usado en cada archivo (ej. `[ERROR]`, `[WARN]`, `[ACCIÓN MANUAL]`).
- Cuatrimestral = 3 períodos fijos por año: Ene-Abr, May-Ago, Sep-Dic.

---

### Task 1: Frecuencia Cuatrimestral en `renovar_tareas.py`

**Files:**
- Modify: `renovar_tareas.py:9-16` (docstring de ejemplos), `renovar_tareas.py:143` (constantes de ordinal), `renovar_tareas.py:148-168` (`period_label`), `renovar_tareas.py:171-260` (`generate_periods`)
- Test: `tests/test_renovar_tareas.py`

**Interfaces:**
- Produces: `period_label("Cuatrimestral", period_start: datetime) -> str` (ej. `"2do Cuatrimestre 2026"`); `generate_periods("Cuatrimestral", año: int, until: datetime, desde: datetime = None) -> list[tuple[datetime, datetime]]` (3 tuplas `(inicio, fin)` por año).

- [ ] **Step 1: Escribir los tests que fallan**

Agregar en `tests/test_renovar_tareas.py`, inmediatamente después de `test_period_label_trimestral_q4` (los imports de `period_label`/`generate_periods` ya están en la línea 7 del archivo, no hace falta tocarlos):

```python
def test_period_label_cuatrimestral_c1():
    assert period_label("Cuatrimestral", datetime(2026, 2, 15, tzinfo=timezone.utc)) == "1er Cuatrimestre 2026"


def test_period_label_cuatrimestral_c2():
    assert period_label("Cuatrimestral", datetime(2026, 6, 1, tzinfo=timezone.utc)) == "2do Cuatrimestre 2026"


def test_period_label_cuatrimestral_c3():
    assert period_label("Cuatrimestral", datetime(2026, 11, 30, tzinfo=timezone.utc)) == "3er Cuatrimestre 2026"


def test_generate_periods_cuatrimestral_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Cuatrimestral", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 4, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 5, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 8, 31, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 9, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_cuatrimestral_partial_overlap_keeps_active_cuatrimestre():
    desde = datetime(2026, 6, 15, tzinfo=timezone.utc)
    until = datetime(2026, 6, 15, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Cuatrimestral", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 5, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 8, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_renovar_tareas.py -k cuatrimestral -v`
Expected: 4 FAIL (`period_label`/`generate_periods` no reconocen `"Cuatrimestral"` — `period_label` devuelve `""`, `generate_periods` devuelve `[]`).

- [ ] **Step 3: Implementar Cuatrimestral en `renovar_tareas.py`**

En `renovar_tareas.py:143`, agregar junto a `TRIMESTRE_ORDINAL`:

```python
TRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er", 4: "4to"}
CUATRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er"}
```

En `period_label()` (línea ~160), agregar el caso entre Trimestral y Semestral:

```python
    if frecuencia == "Trimestral":
        ordinal = TRIMESTRE_ORDINAL[(period_start.month - 1) // 3 + 1]
        return f"{ordinal} Trimestre {period_start.year}"
    if frecuencia == "Cuatrimestral":
        ordinal = CUATRIMESTRE_ORDINAL[(period_start.month - 1) // 4 + 1]
        return f"{ordinal} Cuatrimestre {period_start.year}"
    if frecuencia == "Semestral":
```

En `generate_periods()` (línea ~235), agregar el branch entre Trimestral y Semestral:

```python
    elif frecuencia == "Trimestral":
        for q_start_month in (1, 4, 7, 10):
            q_end_month = q_start_month + 2
            last_day = calendar.monthrange(año, q_end_month)[1]
            start = datetime(año, q_start_month, 1, 0, 0, 0, tzinfo=timezone.utc)
            end   = datetime(año, q_end_month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Cuatrimestral":
        for c_start_month in (1, 5, 9):
            c_end_month = c_start_month + 3
            last_day = calendar.monthrange(año, c_end_month)[1]
            start = datetime(año, c_start_month, 1, 0, 0, 0, tzinfo=timezone.utc)
            end   = datetime(año, c_end_month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Semestral":
```

Actualizar el docstring de ejemplos en `renovar_tareas.py:9-16`:

```python
Nomenclatura de nombres:
  Diario        -> "Tarea 61: Verificacion cierres - 2026-06-26"
  Semanal       -> "Tarea 30: Arqueo caja          - Semana 27 2026"
  Quincenal     -> "Tarea 40: Revision stock        - 1ra Quincena Julio 2026"
  Mensual       -> "Tarea 2:  Conciliacion Banco    - Junio 2026"
  Trimestral    -> "Tarea 80: Revision presupuesto  - 3er Trimestre 2026"
  Cuatrimestral -> "Tarea 85: Revision inventario   - 2do Cuatrimestre 2026"
  Semestral     -> "Tarea 71: Inventario facturas   - H1 2026"
  Anual         -> "Tarea 90: Auditoria general     - Año 2026"
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_renovar_tareas.py -v`
Expected: PASS (todos, incluidos los 4 nuevos de Cuatrimestral y los ya existentes de Trimestral/Semestral/Anual sin regresión).

- [ ] **Step 5: Commit**

```bash
git add renovar_tareas.py tests/test_renovar_tareas.py
git commit -m "feat: agregar frecuencia Cuatrimestral (3 periodos de 4 meses por anio)"
```

---

### Task 2: Cuatrimestral en el Panel de Control (`panel/js/metrics.js`)

**Files:**
- Modify: `panel/js/metrics.js:41-44` (`VENTANA_FRECUENCIAS`), `panel/js/metrics.js:72` (`FRECUENCIAS_BAJA_MES`)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: nada de Task 1 (el panel consume el snapshot ya generado por `generar_snapshot_panel.py`, que guarda `frecuencia` como texto libre tal cual viene del Excel/ClickUp — no requiere cambios).
- Produces: `frecuenciasParaVentana("anio")` ahora incluye `"Cuatrimestral"`; sin cambios en la firma de ninguna función exportada.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar en `panel/js/metrics.test.js`, después del test existente `"frecuenciasParaVentana: anio incluye Trimestral/Semestral/Anual, nunca S/necesidad"` (línea ~72-77):

```js
test("frecuenciasParaVentana: anio incluye Cuatrimestral", () => {
  assert.ok(frecuenciasParaVentana("anio").includes("Cuatrimestral"));
});

test("frecuenciasParaVentana: mes excluye Cuatrimestral", () => {
  assert.ok(!frecuenciasParaVentana("mes").includes("Cuatrimestral"));
});

test("tareasBajaFrecuencia: Cuatrimestral se trata como baja frecuencia en ventana mes", () => {
  const instances = [
    { cod: 200, nombre: "Revision cuatrimestral", sucursal: "MATRIZ", frecuencia: "Cuatrimestral",
      start_date: "2026-05-01T00:00:00Z", due_date: "2026-08-31T23:59:59Z", status_type: "open" },
  ];
  const columnas = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = columnas.en_plazo.map((t) => t.cod);
  assert.ok(cods.includes(200));
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run (desde `panel/`): `npm test`
Expected: FAIL en los 3 tests nuevos (`"Cuatrimestral"` no está en ninguno de los dos sets, así que `frecuenciasParaVentana` no lo incluye y `tareasBajaFrecuencia` no lo agrupa).

- [ ] **Step 3: Implementar el cambio**

En `panel/js/metrics.js:41-44`:

```js
const VENTANA_FRECUENCIAS = {
  mes: ["Diario", "Semanal", "Quincenal", "Mensual"],
  anio: ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral", "Cuatrimestral", "Semestral", "Anual"],
};
```

En `panel/js/metrics.js:72`:

```js
const FRECUENCIAS_BAJA_MES = new Set(["Trimestral", "Cuatrimestral", "Semestral", "Anual"]);
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run (desde `panel/`): `npm test`
Expected: PASS (todos, sin regresión en los tests de Trimestral/Semestral/Anual ya existentes).

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: tratar Cuatrimestral como baja frecuencia en el Panel de Control"
```

---

### Task 3: Mapear las 13 empresas de prueba en `doc_builder.py`

**Files:**
- Modify: `doc_builder.py:3-6` (`EMPRESA_TO_KEY`)
- Test: `tests/test_doc_builder.py`

**Interfaces:**
- Produces: `build_doc_content(task: dict, empresa: str) -> str` ahora devuelve contenido real (no el placeholder `"_Sin información registrada_"`) para las 13 empresas listadas abajo, igual que ya hace para `"APOLO IMPORT SA"`.

- [ ] **Step 1: Escribir el test que falla**

Agregar en `tests/test_doc_builder.py`, al final del archivo:

```python
def test_build_doc_content_maps_empresas_de_prueba_carga_a_grupo_apolo():
    task = {
        'cod': 47,
        'nombre': 'Control de combustible',
        'metodologia': 'GRUPO APOLO: pasos del control de combustible',
        'premisas': 'GRUPO APOLO: premisa combustible',
        'evidencia_instruc': 'GRUPO APOLO: cargar litros',
    }
    empresas_prueba = [
        "DUCHEFF SA", "LOGIPAR SA", "DON JOSE AGROGANADERA SA", "TRENTINO SA",
        "CASAGRANDE SA", "BETANZOS SA", "SANTA MONICA SA", "TIEAGRI SA",
        "COTA SA", "MONTA SA", "EMPOWER SA", "SINERGIS SA", "GREENPOINT SA",
    ]
    for empresa in empresas_prueba:
        content = build_doc_content(task, empresa)
        assert "pasos del control de combustible" in content, f"fallo para {empresa}"
        assert "Sin información registrada" not in content, f"fallo para {empresa}"
```

- [ ] **Step 2: Correr el test y verificar que falla**

Run: `python -m pytest tests/test_doc_builder.py -k prueba_carga -v`
Expected: FAIL en el primer `assert` (falla para "DUCHEFF SA") — `EMPRESA_TO_KEY.get(empresa, empresa)` cae al nombre de la empresa como `company_key`, que no matchea ningún header `"GRUPO APOLO"` del texto, así que `extract_company_section` devuelve `""` y el resultado es el placeholder.

- [ ] **Step 3: Implementar el mapeo**

En `doc_builder.py:3-6`:

```python
EMPRESA_TO_KEY = {
    "APOLO IMPORT SA": "GRUPO APOLO",
    "NEOMARKET SA": "BOX",
    "DUCHEFF SA": "GRUPO APOLO",
    "LOGIPAR SA": "GRUPO APOLO",
    "DON JOSE AGROGANADERA SA": "GRUPO APOLO",
    "TRENTINO SA": "GRUPO APOLO",
    "CASAGRANDE SA": "GRUPO APOLO",
    "BETANZOS SA": "GRUPO APOLO",
    "SANTA MONICA SA": "GRUPO APOLO",
    "TIEAGRI SA": "GRUPO APOLO",
    "COTA SA": "GRUPO APOLO",
    "MONTA SA": "GRUPO APOLO",
    "EMPOWER SA": "GRUPO APOLO",
    "SINERGIS SA": "GRUPO APOLO",
    "GREENPOINT SA": "GRUPO APOLO",
}
```

- [ ] **Step 4: Correr el test y verificar que pasa**

Run: `python -m pytest tests/test_doc_builder.py -v`
Expected: PASS (todos, incluido el nuevo, sin regresión en los tests existentes de APOLO IMPORT SA/NEOMARKET SA).

- [ ] **Step 5: Commit**

```bash
git add doc_builder.py tests/test_doc_builder.py
git commit -m "fix: mapear las 13 empresas de prueba de carga a GRUPO APOLO en doc_builder"
```

---

### Task 4: Multiempresa en `create_tasks.py`

**Files:**
- Modify: `create_tasks.py:74-123` (`dry_run`, agrega `return`), `create_tasks.py:208-236` (`main`)
- Test: `tests/test_create_tasks.py`

**Interfaces:**
- Consumes: `parse_excel(excel_path: str) -> list[dict]` (ya importado en `create_tasks.py:27`), `dry_run(empresa, año, excel_path, sucursal=None, desde=None) -> int` (firma sin cambios salvo el nuevo `return`), `run(empresa, año, excel_path, sucursal=None, desde=None, delete_old=True) -> None` (firma sin cambios).
- Produces: `main()` ahora resuelve una **lista** de empresas (por `--empresa` explícito o por `--todas`/`--excluir`) y llama a `dry_run()`/`run()` una vez por empresa, aislando errores por empresa.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar en `tests/test_create_tasks.py`, al final del archivo:

```python
def test_dry_run_returns_total_periodos():
    tareas = [
        {"cod": 90, "nombre": "Auditoria general", "tipo": "", "area": "", "frecuencia": "Anual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "", "correos": [], "criterios": [],
         "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 91, "nombre": "Otra auditoria", "tipo": "", "area": "", "frecuencia": "Anual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "", "correos": [], "criterios": [],
         "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    with patch("create_tasks.parse_excel", return_value=tareas):
        total = create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx")
    assert total == 2


def test_main_con_empresa_explicita_llama_dry_run_por_cada_una(monkeypatch, capsys):
    import sys
    monkeypatch.setattr(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "DUCHEFF SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ])

    with patch("create_tasks.dry_run", return_value=3) as mock_dry_run:
        create_tasks.main()

    empresas_llamadas = [call.args[0] for call in mock_dry_run.call_args_list]
    assert empresas_llamadas == ["APOLO IMPORT SA", "DUCHEFF SA"]
    out = capsys.readouterr().out
    assert "Total de periodos a crear (todas las empresas): 6" in out


def test_main_con_todas_excluye_las_indicadas():
    import sys
    from unittest.mock import patch as _patch

    tareas = [
        {"empresa": "NEOMARKET SA"},
        {"empresa": "APOLO IMPORT SA"},
        {"empresa": "DUCHEFF SA"},
    ]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--todas", "--excluir", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0) as mock_dry_run:
        create_tasks.main()

    empresas_llamadas = {call.args[0] for call in mock_dry_run.call_args_list}
    assert empresas_llamadas == {"APOLO IMPORT SA", "DUCHEFF SA"}


def test_main_continua_tras_error_en_una_empresa():
    import sys
    import pytest
    from unittest.mock import patch as _patch

    def fake_dry_run(empresa, *a, **kw):
        if empresa == "APOLO IMPORT SA":
            raise RuntimeError("boom")
        return 1

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "DUCHEFF SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.dry_run", side_effect=fake_dry_run) as mock_dry_run:
        with pytest.raises(SystemExit) as exc_info:
            create_tasks.main()

    assert exc_info.value.code == 1
    assert mock_dry_run.call_count == 2
```

Nota: `test_main_continua_tras_error_en_una_empresa` necesita `pytest` importado — usarlo local (`import pytest` dentro del test) es intencional, siguiendo el estilo ya usado en este archivo (ver `import os` dentro de `test_run_calls_renovar_run_with_assign_true`).

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: FAIL en los 4 tests nuevos — `dry_run` no tiene `return`, y `main()` todavía espera `--empresa` como string único obligatorio (sin `--todas`, sin loop, sin aislamiento de errores).

- [ ] **Step 3: Implementar el cambio**

Al final de `dry_run()` en `create_tasks.py` (después de la línea `print("  (Ejecutar sin --dry-run para crear en ClickUp)")`), agregar:

```python
    return total_periodos
```

Reemplazar `main()` completo (`create_tasks.py:208-236`) por:

```python
def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Setup inicial de Control Interno en ClickUp")
    empresa_group = parser.add_mutually_exclusive_group(required=True)
    empresa_group.add_argument("--empresa", nargs="+", default=None,
                        help="Una o mas empresas (nombre exacto del Excel)")
    empresa_group.add_argument("--todas", action="store_true",
                        help="Procesar todas las empresas del Excel (usar con --excluir para omitir alguna)")
    parser.add_argument("--excluir",    nargs="+", default=[],
                        help="Empresas a omitir cuando se usa --todas")
    parser.add_argument("--anio",       type=int, required=True, dest="año")
    parser.add_argument("--excel",      required=True)
    parser.add_argument("--sucursal",   default=None,
                        help="Procesar solo esta sucursal (default: todas)")
    parser.add_argument("--dry-run",    action="store_true")
    parser.add_argument("--desde",      default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    parser.add_argument("--keep-old",   action="store_true",
                        help="No eliminar listas antiguas CONTROLES YYYY")
    args = parser.parse_args()

    desde = (datetime.strptime(args.desde, "%Y-%m-%d").replace(tzinfo=timezone.utc)
             if args.desde else None)

    if args.todas:
        all_tasks = parse_excel(args.excel)
        excluidas = set(args.excluir)
        empresas = sorted({t["empresa"] for t in all_tasks if t.get("empresa")} - excluidas)
    else:
        empresas = args.empresa

    empresas_ok = []
    empresas_error = []
    total_periodos = 0

    for empresa in empresas:
        print(f"\n{'=' * 60}\nEmpresa: {empresa}\n{'=' * 60}")
        try:
            if args.dry_run:
                total_periodos += dry_run(empresa, args.año, args.excel,
                                           sucursal=args.sucursal, desde=desde) or 0
            else:
                run(empresa, args.año, args.excel,
                    sucursal=args.sucursal, desde=desde,
                    delete_old=not args.keep_old)
            empresas_ok.append(empresa)
        except Exception as e:
            print(f"[ERROR] '{empresa}': {e}")
            empresas_error.append(empresa)

    print(f"\n{'=' * 60}\nResumen\n{'=' * 60}")
    print(f"Empresas OK ({len(empresas_ok)}): {', '.join(empresas_ok) or '(ninguna)'}")
    if empresas_error:
        print(f"Empresas con error ({len(empresas_error)}): {', '.join(empresas_error)}")
    if args.dry_run:
        print(f"Total de periodos a crear (todas las empresas): {total_periodos}")

    if empresas_error:
        sys.exit(1)


if __name__ == "__main__":
    main()
```

(La línea `if __name__ == "__main__": main()` ya existe al final del archivo — no duplicarla, solo reemplazar el cuerpo de `main()` que la precede.)

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_create_tasks.py -v`
Expected: PASS (todos — los 4 nuevos y los 9 ya existentes, que siguen llamando `dry_run()`/`run()` directo con un string y no pasan por `main()`).

- [ ] **Step 5: Commit**

```bash
git add create_tasks.py tests/test_create_tasks.py
git commit -m "feat: soportar multiples empresas en create_tasks.py (--empresa + / --todas / --excluir)"
```

---

### Task 5: Multiempresa en `limpiar_tareas.py`

**Files:**
- Modify: `limpiar_tareas.py` (completo — es un archivo chico de 56 líneas)
- Test: `tests/test_limpiar_tareas.py`

**Interfaces:**
- Produces: `main()` acepta `--empresa` con `nargs="+"` (antes string único), procesa cada empresa con aislamiento de errores, y sale con `sys.exit(1)` si alguna falló.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar en `tests/test_limpiar_tareas.py`, al final del archivo (agregar también `import pytest` al inicio del archivo, junto a los imports existentes):

```python
def test_main_con_multiples_empresas_borra_cada_una(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "DUCHEFF SA", "TRENTINO SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_duch", "name": "DUCHEFF SA"},
                {"id": "f_tren", "name": "TRENTINO SA"},
                {"id": "f_apolo", "name": "APOLO IMPORT SA"},
            ]}
        if path == "/folder/f_duch/list":
            return {"lists": [{"id": "l_duch", "name": "MATRIZ"}]}
        if path == "/folder/f_tren/list":
            return {"lists": [{"id": "l_tren", "name": "CDE"}]}
        raise AssertionError(f"path inesperado: {path}")

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_any_call("l_duch")
    mock_client.delete_list.assert_any_call("l_tren")
    assert mock_client.delete_list.call_count == 2
    out = capsys.readouterr().out
    assert "APOLO IMPORT SA" not in out


def test_main_continua_tras_error_en_una_empresa(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "DUCHEFF SA", "TRENTINO SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_duch", "name": "DUCHEFF SA"},
                {"id": "f_tren", "name": "TRENTINO SA"},
            ]}
        if path == "/folder/f_duch/list":
            raise RuntimeError("boom")
        if path == "/folder/f_tren/list":
            return {"lists": [{"id": "l_tren", "name": "CDE"}]}
        raise AssertionError(f"path inesperado: {path}")

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        with pytest.raises(SystemExit) as exc_info:
            limpiar_tareas.main()

    assert exc_info.value.code == 1
    mock_client.delete_list.assert_called_once_with("l_tren")
    out = capsys.readouterr().out
    assert "[ERROR] 'DUCHEFF SA'" in out
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `python -m pytest tests/test_limpiar_tareas.py -v`
Expected: FAIL en los 2 tests nuevos — `--empresa` todavía es un string único (`argparse` rompe al recibir 2 valores) y no hay aislamiento de errores por empresa.

- [ ] **Step 3: Implementar el cambio**

Reemplazar el contenido completo de `limpiar_tareas.py` por:

```python
# -*- coding: utf-8 -*-
"""
Elimina todas las listas (y sus tareas/subtareas en cascada) del folder de
una o mas empresas, dentro del Space compartido `Control Interno`. El Folder
es literalmente el nombre de la empresa, así que no hace falta leer el Excel
para saber qué folder le pertenece — es una comparación directa de nombre.

Uso:
  python limpiar_tareas.py --empresa "APOLO IMPORT SA"
  python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
  python limpiar_tareas.py --empresa "DUCHEFF SA" "TRENTINO SA"
"""

import argparse
import os
import sys
from dotenv import load_dotenv
from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--empresa",  nargs="+", required=True)
    parser.add_argument("--sucursal", default=None)
    args = parser.parse_args()

    api_key  = os.environ["CLICKUP_API_KEY"]
    team_id  = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    folders  = client._get(f"/space/{space_id}/folder")["folders"]

    empresas_ok = []
    empresas_error = []

    for empresa in args.empresa:
        try:
            target_folders = [f for f in folders if f["name"] == empresa]

            if not target_folders:
                print(f"No se encontraron folders con ese criterio ({empresa}).")
                empresas_ok.append(empresa)
                continue

            for folder in target_folders:
                print(f"\nFolder: {folder['name']}")
                lists = client._get(f"/folder/{folder['id']}/list").get("lists", [])
                for lst in lists:
                    if args.sucursal is not None and lst["name"] != args.sucursal:
                        continue
                    print(f"  Eliminando lista '{lst['name']}' ({lst['id']}) ...", end=" ")
                    client.delete_list(lst["id"])
                    print("OK")
            empresas_ok.append(empresa)
        except Exception as e:
            print(f"[ERROR] '{empresa}': {e}")
            empresas_error.append(empresa)

    print(f"\nEmpresas procesadas ({len(empresas_ok)}): {', '.join(empresas_ok) or '(ninguna)'}")
    if empresas_error:
        print(f"Empresas con error ({len(empresas_error)}): {', '.join(empresas_error)}")

    print("\nLimpieza completa. Corré renovar_tareas.py para recrear las tareas.")

    if empresas_error:
        sys.exit(1)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `python -m pytest tests/test_limpiar_tareas.py -v`
Expected: PASS (todos — los 2 nuevos y los 3 ya existentes, que pasan un solo valor a `--empresa` y siguen funcionando porque ahora llega como lista de 1 elemento).

- [ ] **Step 5: Commit**

```bash
git add limpiar_tareas.py tests/test_limpiar_tareas.py
git commit -m "feat: soportar multiples empresas en limpiar_tareas.py (--empresa acepta varias)"
```

---

### Task 6: Actualizar `CLAUDE.md` y correr la suite completa

**Files:**
- Modify: `CLAUDE.md:28-45` (bloque "Cómo ejecutar"), `CLAUDE.md:108` (ejemplos de período), `CLAUDE.md:366` (tabla de columnas del Excel)

**Interfaces:**
- Ninguna — solo documentación.

- [ ] **Step 1: Actualizar el bloque "Cómo ejecutar" en `CLAUDE.md`**

Después de la línea `python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --keep-old` (línea 37), agregar:

```
# Varias empresas en una sola corrida (ej. prueba de carga)
python create_tasks.py --empresa "APOLO IMPORT SA" "DUCHEFF SA" "TRENTINO SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

# Todas las empresas del Excel menos las excluidas
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run
```

Reemplazar el bloque de `limpiar_tareas.py` (líneas 44-45):

```
python limpiar_tareas.py --empresa "APOLO IMPORT SA"
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
python limpiar_tareas.py --empresa "DUCHEFF SA" "TRENTINO SA"
```

- [ ] **Step 2: Actualizar los ejemplos de período en `CLAUDE.md:108`**

```
  - Trimestral → `3er Trimestre 2026`
  - Cuatrimestral → `2do Cuatrimestre 2026`
  - Semestral → `H1 2026`
```

- [ ] **Step 3: Actualizar la tabla de columnas del Excel en `CLAUDE.md:366`**

```
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Cuatrimestral / Semestral / Anual / S/necesidad |
```

- [ ] **Step 4: Correr toda la suite de tests**

Run: `python -m pytest tests/ -v`
Expected: PASS (todos, sin regresión — incluye los tests de Task 1, 3, 4, 5).

Run (desde `panel/`): `npm test`
Expected: PASS (todos, sin regresión — incluye los tests de Task 2).

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar frecuencia Cuatrimestral y soporte multiempresa en CLAUDE.md"
```

---

## Después del plan: correr la prueba de carga

Esto es una acción manual contra el workspace real de ClickUp — no es parte de la implementación ni debe automatizarse dentro de este plan. Una vez mergeados los 6 tasks:

```bash
# 1. Dry-run de las 14 empresas (APOLO + las 13 de prueba)
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-07-29 --dry-run

# 2. Revisar el resumen (total de periodos, empresas con error si las hay)

# 3. Ejecucion real
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-07-29

# 4. Cuando termine la prueba, limpiar las 13 empresas de prueba
python limpiar_tareas.py --empresa "DUCHEFF SA" "LOGIPAR SA" "DON JOSE AGROGANADERA SA" "TRENTINO SA" "CASAGRANDE SA" "BETANZOS SA" "SANTA MONICA SA" "TIEAGRI SA" "COTA SA" "MONTA SA" "EMPOWER SA" "SINERGIS SA" "GREENPOINT SA"
```
