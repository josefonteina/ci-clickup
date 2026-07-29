# Frecuencia Cuatrimestral y prueba de carga multiempresa

## Contexto

Se necesita hacer una prueba de carga de creación de tareas en ClickUp usando
varias empresas del Excel además de NEOMARKET SA (que ya está creada). El
Excel ya trae 13 empresas de prueba (DUCHEFF SA, LOGIPAR SA, DON JOSE
AGROGANADERA SA, TRENTINO SA, CASAGRANDE SA, BETANZOS SA, SANTA MONICA SA,
TIEAGRI SA, COTA SA, MONTA SA, EMPOWER SA, SINERGIS SA, GREENPOINT SA), cuyos
códigos de tarea son subconjuntos exactos de los de APOLO IMPORT SA (fueron
clonadas desde ahí). Como parte de la prueba, también se necesita soporte
para la frecuencia Cuatrimestral (Trimestral ya existía en el código, no era
nueva).

## Objetivo

1. Agregar soporte para la frecuencia `Cuatrimestral`.
2. Que las 13 empresas de prueba tengan descripción real (Metodología /
   Premisas / Evidencia) en sus tareas, no el placeholder vacío.
3. Poder crear (y luego limpiar) tareas para varias empresas en una sola
   corrida, sin tener que invocar `create_tasks.py`/`limpiar_tareas.py` una
   vez por empresa a mano.

## 1. Frecuencia Cuatrimestral

3 períodos fijos por año: Ene-Abr, May-Ago, Sep-Dic. Mismo patrón que
Trimestral/Semestral.

- **`renovar_tareas.py`**
  - `CUATRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er"}`.
  - `period_label()`: nuevo caso `"Cuatrimestral"` → `f"{ordinal} Cuatrimestre {año}"`
    (ej. `"1er Cuatrimestre 2026"`), con `ordinal = CUATRIMESTRE_ORDINAL[(mes - 1) // 4 + 1]`.
  - `generate_periods()`: nuevo branch `"Cuatrimestral"` que genera las 3
    tuplas `(inicio, fin)` de 4 meses cada una, filtradas con el mismo
    `overlaps()` que usan los demás branches.
  - Actualizar el docstring de ejemplo del encabezado del archivo (líneas
    10-16) agregando la fila de Cuatrimestral.

- **`tests/test_renovar_tareas.py`**: agregar el mismo set de tests que ya
  existe para Trimestral, adaptado a Cuatrimestral:
  - 3 tests de `period_label` (uno por tercio del año: Ene-Abr, May-Ago, Sep-Dic).
  - `test_generate_periods_cuatrimestral_full_year` (año completo → 3 períodos).
  - `test_generate_periods_cuatrimestral_partial_overlap_keeps_active_cuatrimestre`
    (overlap parcial → devuelve solo el cuatrimestre activo).

- **`panel/js/metrics.js`**: agregar `"Cuatrimestral"` a `VENTANA_FRECUENCIAS.anio`
  y a `FRECUENCIAS_BAJA_MES` — mismo tratamiento que Trimestral/Semestral/Anual
  (solo entra al % de cumplimiento en la ventana "Año completo", y aparece en
  el kanban de baja frecuencia del Resumen).

- **`CLAUDE.md`**: actualizar la tabla de frecuencias y la lista de ejemplos
  de `period_label` para incluir Cuatrimestral.

## 2. Descripción real para las 13 empresas de prueba

`doc_builder.py:EMPRESA_TO_KEY` agrega las 13 empresas apuntando a la misma
clave `"GRUPO APOLO"` que ya usa APOLO IMPORT SA (correcto porque sus
códigos de tarea son un subconjunto exacto de los de APOLO IMPORT SA — el
contenido de Metodología/Premisas/Evidencia en el Excel ya está bajo ese
marcador). No hace falta tocar `KNOWN_MARKERS`.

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

## 3. Multi-empresa en `create_tasks.py` y `limpiar_tareas.py`

Se adapta el `main()` de ambos scripts para procesar varias empresas en una
corrida. Las funciones `dry_run()`/`run()` de `create_tasks.py` **no
cambian de firma** (siguen tomando una sola empresa) — el loop vive en
`main()`, así que los tests existentes que las llaman directamente con un
solo string de empresa siguen funcionando sin cambios.

### `create_tasks.py`

- `--empresa` pasa de string único a `nargs='+'` (una o más).
- Nuevo `--todas` (`store_true`): resuelve la lista de empresas leyendo las
  `EMPRESA` únicas del Excel.
- Nuevo `--excluir` (`nargs='+'`, opcional): resta esas empresas de la lista
  resuelta por `--todas` (no tiene efecto si se usa `--empresa` explícito).
- Validación: exactamente uno de `--empresa`/`--todas` debe estar presente;
  error claro si no se pasa ninguno o se pasan ambos.
- `main()` itera la lista final y llama a `dry_run(empresa, ...)` /
  `run(empresa, ...)` una vez por empresa, dentro de un `try/except` **por
  empresa**: si una falla (rate limit, dato faltante, etc.) se imprime el
  error y se sigue con las demás — mismo patrón de aislamiento que
  `renovar_tareas.py:main()` ya usa por sucursal desde el incidente del 429
  (ver CLAUDE.md, sección "Segunda vez (2026-07-29)").
- `dry_run()` pasa a `return total_periodos` (hoy solo lo imprime) para que
  `main()` pueda sumar el total across empresas en el resumen final. No
  rompe el único call site actual, que ignora el valor de retorno.
- Al final, `main()` imprime un resumen: empresas OK vs. empresas con error
  (y total de períodos en modo `--dry-run`), y sale con `sys.exit(1)` si
  alguna empresa falló.
- `--sucursal` sigue aplicando igual, pero ahora filtra dentro de **cada**
  empresa de la lista resultante.

### `limpiar_tareas.py`

- `--empresa` pasa de string único a `nargs='+'` (una o más), con el mismo
  `try/except` por empresa y resumen final.
- **Sin `--todas`/`--excluir` acá, a propósito**: es un borrado en cascada de
  listas y tareas — se prefiere que el usuario liste siempre explícitamente
  qué empresas limpiar, en vez de tener un comodín que podría borrar de más
  por un error en el Excel o en el filtro de exclusión.

## 4. Cómo correr la prueba de carga

```bash
# 1. Dry-run de las 14 empresas (APOLO + las 13 de prueba), sin tocar ClickUp
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-07-29 --dry-run

# 2. Revisar el resumen (total de períodos, empresas con error si las hay)

# 3. Ejecución real
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-07-29

# 4. Cuando termine la prueba, limpiar las 13 empresas de prueba (lista explícita)
python limpiar_tareas.py --empresa "DUCHEFF SA" "LOGIPAR SA" "DON JOSE AGROGANADERA SA" "TRENTINO SA" "CASAGRANDE SA" "BETANZOS SA" "SANTA MONICA SA" "TIEAGRI SA" "COTA SA" "MONTA SA" "EMPOWER SA" "SINERGIS SA" "GREENPOINT SA"
```

`--desde 2026-07-29` acota los períodos generados a partir de hoy (no
backfill completo desde 01/01/2026), para no generar un volumen de tareas
atrasadas innecesario en las empresas de prueba.

## Testing

- `tests/test_renovar_tareas.py`: tests nuevos de Cuatrimestral (ver sección 1).
- `tests/test_create_tasks.py`: test nuevo para `main()` verificando que
  `--todas --excluir "X"` resuelve la lista de empresas correctamente
  (leyendo el Excel mockeado) y que una empresa que falla no aborta las
  demás.
- `tests/test_limpiar_tareas.py` (si no existe, se crea): test de que
  `--empresa "A" "B"` procesa ambas y que una falla en una no aborta la otra.
- `panel/js/metrics.test.js`: test de que `"Cuatrimestral"` entra en
  `frecuenciasParaVentana("anio")` y no en `frecuenciasParaVentana("mes")`.

## Fuera de alcance

- No se crea ningún script nuevo — todo se resuelve adaptando
  `create_tasks.py` y `limpiar_tareas.py` existentes.
- No se agrega un modo `--cleanup` combinado dentro de `create_tasks.py`;
  la limpieza se hace con `limpiar_tareas.py` por separado.
- No se optimiza el volumen de llamadas a la API más allá de lo que ya hace
  `create_tasks.py` hoy (una sola vez `get_all_tasks` por lista) — si la
  prueba de carga en sí dispara un 429, ya existe el retry con backoff
  documentado en CLAUDE.md.
