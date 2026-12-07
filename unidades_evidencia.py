"""Unidad en la que se carga la evidencia de cada criterio de anomalía.

El número al final de cada item del checklist CRITERIOS ("Faltante — Evidencia: 45000") no
tiene la misma unidad en todas las tareas: en un arqueo son guaraníes, en una recepción de
mercadería son unidades de producto, en un incumplimiento es la cantidad de casos. Sin saber
cuál es cuál, el panel no puede sumar nada sin mezclar guaraníes con cajas.

La fuente es la columna EVIDENCIA del Excel ("*Sobrantes y Faltantes: cargar el Monto en
Gs."), pero ese texto NO se parsea en cada corrida: tiene copias de otra tarea (62 = 61,
111 = 109, 159 = 151), tareas sin texto (16, 47, 52 BOX, 155 BOX, 164) y redacciones que no
nombran al criterio. El mapa se armó una vez leyendo ese texto contra los valores reales
cargados en producción (2026-12-04), y se mantiene a mano.

test_unidades_evidencia.py falla si el Excel tiene un criterio sin unidad declarada acá
(se agregó una tarea o un criterio y nadie dijo en qué se mide) o si acá queda una entrada
que el Excel ya no tiene.

Unidades:
  gs         monto en guaraníes (faltante/sobrante de dinero o de inventario valorizado)
  cantidad   cantidad de casos: incumplimientos, anomalías, registros, documentos, legajos
  unidades   unidades físicas: productos, ítems, SKU, pallets
  dias       días de atraso
  kg         kilogramos
  litros     litros de combustible
  porcentaje puntaje de una evaluación (66, 97): no es una anomalía, no se suma
"""

import re
import unicodedata

from doc_builder import EMPRESA_TO_KEY

UNIDADES_VALIDAS = {"gs", "cantidad", "unidades", "dias", "kg", "litros", "porcentaje"}

_INCUMPLIMIENTO = "Incumplimiento de procedimientos"

# Arqueos e inventarios valorizados: faltante/sobrante en Gs, incumplimiento en cantidad.
_FS_GS = {"Faltante": "gs", "Sobrante": "gs", _INCUMPLIMIENTO: "cantidad"}
# Movimientos de mercadería: todo se cuenta en unidades de producto.
_MERCADERIA = {"Faltante": "unidades", "Sobrante": "unidades", "Averiados": "unidades",
               "Invertidos": "unidades", _INCUMPLIMIENTO: "cantidad"}
_SOLO_INCUMPLIMIENTO = {_INCUMPLIMIENTO: "cantidad"}

# cod -> {criterio (como en el Excel; se normaliza al cargar) -> unidad}
UNIDADES = {
    2: {"Diferencia de saldo entre Sistema y Banco": "cantidad", _INCUMPLIMIENTO: "cantidad"},
    3: {"Diferencia Fisico versus sistema": "cantidad", "Sin gestión de cobranza": "cantidad"},
    8: {"Con anomalia": "cantidad"},
    10: {"Con anomalia": "cantidad"},
    # Sin texto en el Excel; se asume Gs como el resto de los inventarios (89, 116, 149, 150).
    16: _FS_GS,
    26: {"Con anomalia": "cantidad"},
    29: {"Diferencia entre Declaración vs sistema Colaboradores": "cantidad",
         "Diferencia entre Declaración vs sistema Monto Gs.": "gs"},
    33: {"Faltante": "cantidad", "Sobrante": "cantidad", "Ausencia de evidencia": "cantidad",
         _INCUMPLIMIENTO: "cantidad"},
    36: {"Faltante": "litros", "Sobrante": "litros", "Desvios en consumo": "litros",
         "Desvios en traslado": "litros", _INCUMPLIMIENTO: "cantidad"},
    38: {"Faltante": "cantidad", "Sobrante": "cantidad", _INCUMPLIMIENTO: "cantidad"},
    # Sin texto en el Excel; una diferencia de saldo contra el reporte de la tarjeta es plata.
    47: {"Diferencia de saldo entre Sistema y Reporte FLOTA": "gs"},
    50: _FS_GS,
    51: {**_FS_GS, "Discrepancias entre reportes": "cantidad"},
    52: _FS_GS,
    53: _FS_GS,
    55: _FS_GS,
    58: {"Vencidos/Prox. A vencer": "unidades", "Etiquetado": "unidades",
         "Limpieza/ Orden/ Exhibición SALA": "cantidad",
         "Limpieza/ Orden/ Exhibición DEPOSITO": "cantidad",
         "Limpieza/ Orden/ Exhibición CAMARA": "cantidad", _INCUMPLIMIENTO: "cantidad"},
    59: {"Ítems con stock negativo": "unidades", "Ítems con más de 30 días de permanencia": "unidades"},
    60: _SOLO_INCUMPLIMIENTO,
    61: {**_FS_GS, "Falta justificación/vale": "cantidad"},
    62: _SOLO_INCUMPLIMIENTO,
    # El Excel pide "cantidad de unidades de productos con devolución Sin Gestión".
    63: {_INCUMPLIMIENTO: "unidades"},
    65: _FS_GS,
    66: {"Critico": "porcentaje", "Optimo": "porcentaje", "Preventivo": "porcentaje"},
    69: {"Consultas realizadas": "cantidad"},
    71: {"Ausencia de comprobante respaldatorio": "cantidad", _INCUMPLIMIENTO: "cantidad"},
    73: {"Faltante": "unidades", "Sobrante": "unidades",
         "Días de atraso en el traslado de la mercaderia": "dias",
         "Ausencia de claseo de productos (Pallets)": "unidades", _INCUMPLIMIENTO: "cantidad"},
    74: _MERCADERIA,
    75: _SOLO_INCUMPLIMIENTO,
    76: {"Diferencia entre cantidades autorizadas vs fisico": "unidades"},
    78: _MERCADERIA,
    79: _MERCADERIA,
    80: _MERCADERIA,
    82: {"Faltante": "gs", "Sobrante": "gs", "Gestión de carga": "cantidad",
         "Instalaciones": "cantidad", "Mercaderias": "cantidad", _INCUMPLIMIENTO: "cantidad"},
    86: _FS_GS,
    89: _FS_GS,
    91: _SOLO_INCUMPLIMIENTO,
    95: {"Consultas realizadas": "cantidad"},
    97: {"Excelente": "porcentaje", "Bueno Mejorar": "porcentaje",
         "Regular Atender": "porcentaje", "Alerta Intervenir": "porcentaje"},
    # El Excel pide "Cantidad de KG con rastros de carne" bajo el criterio Incumplimiento.
    100: {_INCUMPLIMIENTO: "kg"},
    103: {"Identificación Personal y Legal": "cantidad", "Vinculo Laboral": "cantidad",
          "Formación / Competencias": "cantidad", "Salud Laboral": "cantidad",
          "Antecedentes / Legalidad": "cantidad", "Documentación Interna.": "cantidad"},
    105: _SOLO_INCUMPLIMIENTO,
    108: {"Perdida Real": "gs"},
    109: {"Faltante": "gs", "Sobrante": "gs"},
    # El texto del Excel es una copia del de la 109 (habla de Sobrantes y Faltantes): se
    # asume cantidad de promociones sin NC / sin respaldo.
    111: {"Ausencia de NC de reconocimiento": "cantidad", "Ausencia de respaldo": "cantidad"},
    112: _FS_GS,
    115: _SOLO_INCUMPLIMIENTO,
    116: _FS_GS,
    120: _FS_GS,
    # BOX: el Excel pide KG (texto copiado de la 100); GRUPO APOLO: cantidad. Ver override.
    121: {_INCUMPLIMIENTO: "kg"},
    123: _SOLO_INCUMPLIMIENTO,
    124: _FS_GS,
    125: _FS_GS,
    126: {"Desvios en compras": "cantidad", "Desvios en mortandad": "cantidad",
          "Desvios en nacimientos": "cantidad", "Desvios en recategorización": "cantidad",
          "Desvios en traslados": "cantidad", "Desvios en ventas": "cantidad"},
    127: {"Mal conteo": "unidades"},
    # BOX: Gs. GRUPO APOLO cuenta ítems: ver override.
    128: _FS_GS,
    130: _FS_GS,
    131: {"Cantidad de vencidos": "unidades"},
    133: _SOLO_INCUMPLIMIENTO,
    135: _SOLO_INCUMPLIMIENTO,
    136: _SOLO_INCUMPLIMIENTO,
    137: _SOLO_INCUMPLIMIENTO,
    138: _SOLO_INCUMPLIMIENTO,
    139: _SOLO_INCUMPLIMIENTO,
    140: _SOLO_INCUMPLIMIENTO,
    141: _SOLO_INCUMPLIMIENTO,
    142: _SOLO_INCUMPLIMIENTO,
    149: _FS_GS,
    150: _FS_GS,
    151: _SOLO_INCUMPLIMIENTO,
    155: {"Estado fisico interno y externo": "cantidad", "Documentación": "cantidad",
          "Mantenimiento": "cantidad"},
    156: _FS_GS,
    158: {"Diferencia fisica entre legajo versus Sistema": "cantidad"},
    # El texto del Excel es una copia de la 151; los valores cargados (160.000 a 500.000.000)
    # son saldos en Gs.
    159: {"Con saldo": "gs"},
    160: _SOLO_INCUMPLIMIENTO,
    161: {"Registros anulados sin respaldo": "cantidad"},
    162: {"Registros con mas de 30 dias de permanencia": "cantidad"},
    # Sin texto en el Excel: cantidad de básculas con el problema.
    164: {"Báscula Descalibrada": "cantidad",
          "Báscula sin evidencia de registros de mantenimiento": "cantidad",
          "Básculas sin evidencia de calibración vigente": "cantidad", "Inoperativa": "cantidad"},
}

# (cod, grupo) -> {criterio -> unidad}: pisa a UNIDADES solo para ese grupo de empresas.
OVERRIDES_POR_GRUPO = {
    (128, "GRUPO APOLO"): {"Faltante": "unidades", "Sobrante": "unidades"},
    (121, "GRUPO APOLO"): {_INCUMPLIMIENTO: "cantidad"},
}

_TYPOS = {"discrepanacias": "discrepancias"}


def normalizar_criterio(texto: str) -> str:
    """Clave estable de un criterio: sin tildes, minúsculas, espacios colapsados, sin punto
    final, singular/plural de "procedimiento" unificados y typos conocidos corregidos.

    El panel (metrics.js) tiene que normalizar igual para encontrar la unidad: si se cambia
    algo acá, cambiarlo allá también."""
    t = unicodedata.normalize("NFKD", texto or "")
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"\s+", " ", t).strip().lower().rstrip(".").strip()
    t = re.sub(r"\bprocedimiento\b", "procedimientos", t)
    for mal, bien in _TYPOS.items():
        t = t.replace(mal, bien)
    return t


def es_sin_anomalias(criterio: str) -> bool:
    return normalizar_criterio(criterio) == "sin anomalias"


def _normalizados(crits: dict) -> dict:
    return {normalizar_criterio(k): v for k, v in crits.items()}


_UNIDADES_N = {cod: _normalizados(c) for cod, c in UNIDADES.items()}
_OVERRIDES_N = {k: _normalizados(c) for k, c in OVERRIDES_POR_GRUPO.items()}


def grupo_de(empresa: str) -> str:
    """Grupo de empresas del Excel (GRUPO APOLO / BOX), el mismo que usa doc_builder para
    elegir la sección de Metodología/Evidencia."""
    return EMPRESA_TO_KEY.get(empresa, empresa)


def unidad_de(cod, criterio: str, grupo: str):
    """Unidad de la evidencia de ese criterio, o None si no está declarada (o es "Sin
    anomalías", que no lleva evidencia)."""
    clave = normalizar_criterio(criterio)
    try:
        cod = int(cod)
    except (TypeError, ValueError):
        return None
    override = _OVERRIDES_N.get((cod, grupo), {})
    if clave in override:
        return override[clave]
    return _UNIDADES_N.get(cod, {}).get(clave)


def tabla_para_snapshot(filas_excel: list) -> dict:
    """Lo que viaja en el snapshot (clave "unidades_evidencia") para que el panel resuelva
    la unidad de cada criterio: {"grupos": {empresa: grupo},
    "unidades": {"grupo|cod|criterio normalizado": unidad}}.

    Se arma desde el Excel en cada corrida y FUERA del cache de instancias: si el mapa
    cambia, el panel lo ve en la corrida siguiente, sin --forzar."""
    grupos, unidades = {}, {}
    for fila in filas_excel:
        grupo = grupo_de(fila["empresa"])
        grupos[fila["empresa"]] = grupo
        for criterio in fila.get("criterios") or []:
            unidad = unidad_de(fila["cod"], criterio, grupo)
            if unidad:
                unidades[f"{grupo}|{int(fila['cod'])}|{normalizar_criterio(criterio)}"] = unidad
    return {"grupos": grupos, "unidades": unidades}


# --- Valores atipicos ------------------------------------------------------------------------
# Mismas reglas que panel/js/magnitud.js (un test compara las constantes): el panel decide ahi que
# valor excluir de los totales y listar en Calidad; aca se decide que instancia refetchear para que
# la correccion hecha en ClickUp llegue al panel (ver necesita_revision_de_calidad).

TOPES_ATIPICO = {
    "gs": 10_000_000_000,
    "cantidad": 10_000,
    "unidades": 1_000_000,
    "kg": 100_000,
    "litros": 1_000_000,
    "dias": 3_650,
}
FACTOR_MEDIANA = 1000
MINIMO_PARA_MEDIANA = 5
# En Gs solo rige el tope: los montos legitimos abarcan varios ordenes de magnitud y los "1"
# cargados como marca hunden la mediana (ver UNIDADES_SIN_MEDIANA en magnitud.js).
UNIDADES_SIN_MEDIANA = {"gs"}


def es_atipica(valor, unidad: str, mediana=None) -> bool:
    tope = TOPES_ATIPICO.get(unidad)
    if tope is not None and valor > tope:
        return True
    if unidad in UNIDADES_SIN_MEDIANA:
        return False
    return mediana is not None and valor > FACTOR_MEDIANA * mediana


def mediciones_de(inst: dict):
    """(cod, criterio normalizado, unidad, valor) de cada criterio tildado con evidencia > 0 y unidad
    sumable de la instancia -- el mismo universo que medicionesDe en magnitud.js."""
    grupo = grupo_de(inst.get("empresa", ""))
    for c in inst.get("criterios") or []:
        evidencia = c.get("evidencia")
        if not c.get("resuelto") or es_sin_anomalias(c.get("criterio", "")):
            continue
        if not isinstance(evidencia, (int, float)) or evidencia <= 0:
            continue
        unidad = unidad_de(inst.get("cod"), c.get("criterio", ""), grupo)
        if not unidad or unidad == "porcentaje":
            continue
        yield int(inst["cod"]), normalizar_criterio(c["criterio"]), unidad, evidencia


def medianas_de_evidencia(instancias) -> dict:
    """{(cod, criterio, unidad): mediana} de los grupos con MINIMO_PARA_MEDIANA valores o mas."""
    from statistics import median
    grupos = {}
    for inst in instancias:
        for cod, criterio, unidad, valor in mediciones_de(inst):
            grupos.setdefault((cod, criterio, unidad), []).append(valor)
    return {k: median(v) for k, v in grupos.items() if len(v) >= MINIMO_PARA_MEDIANA}


def tiene_evidencia_atipica(inst: dict, medianas: dict = None) -> bool:
    medianas = medianas or {}
    return any(es_atipica(valor, unidad, medianas.get((cod, criterio, unidad)))
               for cod, criterio, unidad, valor in mediciones_de(inst))
