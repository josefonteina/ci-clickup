from pathlib import Path

import pytest

import doc_builder
import unidades_evidencia as ue
from excel_parser import parse_excel

EXCEL = Path(__file__).resolve().parent.parent / "ci_clickup.xlsx"


# --- normalizar_criterio ------------------------------------------------------

@pytest.mark.parametrize("crudo, esperado", [
    ("Incumplimiento de procedimientos", "incumplimiento de procedimientos"),
    # singular y plural son el mismo criterio (los dos conviven en el Excel y en ClickUp)
    ("Incumplimiento de procedimiento", "incumplimiento de procedimientos"),
    ("Incumplimiento de Procedimientos.", "incumplimiento de procedimientos"),
    # salto de linea del Excel, tildes y espacios dobles
    ("Limpieza/ Orden/ Exhibición\nSALA", "limpieza/ orden/ exhibicion sala"),
    ("Días de atraso en el traslado de la mercaderia", "dias de atraso en el traslado de la mercaderia"),
    ("Días de atraso en el traslado de la mercadería", "dias de atraso en el traslado de la mercaderia"),
    # typo cargado en el Excel
    ("Discrepanacias entre reportes", "discrepancias entre reportes"),
    ("  Faltante  ", "faltante"),
])
def test_normalizar_criterio(crudo, esperado):
    assert ue.normalizar_criterio(crudo) == esperado


# --- unidad_de ----------------------------------------------------------------

def test_unidad_de_arqueo_es_gs():
    assert ue.unidad_de(50, "Faltante", "BOX") == "gs"
    assert ue.unidad_de(50, "Sobrante", "GRUPO APOLO") == "gs"


def test_unidad_de_incumplimiento_es_cantidad_aunque_venga_en_singular():
    assert ue.unidad_de(115, "Incumplimiento de procedimiento", "BOX") == "cantidad"


def test_unidad_de_128_depende_del_grupo():
    # El Excel pide Gs en LJ/BOX e items en GRUPO APOLO: mismo cod, misma etiqueta.
    assert ue.unidad_de(128, "Faltante", "BOX") == "gs"
    assert ue.unidad_de(128, "Faltante", "GRUPO APOLO") == "unidades"
    assert ue.unidad_de(128, "Incumplimiento de procedimientos", "GRUPO APOLO") == "cantidad"


def test_unidad_de_desconocida_es_none():
    assert ue.unidad_de(9999, "Faltante", "BOX") is None
    assert ue.unidad_de(50, "Criterio inventado", "BOX") is None


def test_sin_anomalias_no_tiene_unidad():
    assert ue.unidad_de(50, "Sin anomalías", "BOX") is None


def test_todas_las_unidades_son_validas():
    usadas = set()
    for crits in ue.UNIDADES.values():
        usadas |= set(crits.values())
    for crits in ue.OVERRIDES_POR_GRUPO.values():
        usadas |= set(crits.values())
    assert usadas <= ue.UNIDADES_VALIDAS


# --- tabla publicada en el snapshot -------------------------------------------

def _filas(empresa, cod, criterios, sucursal="MATRIZ"):
    return {"empresa": empresa, "cod": cod, "criterios": criterios, "sucursal": sucursal}


def test_tabla_para_snapshot_expande_por_grupo_y_mapea_empresas():
    filas = [
        _filas("NEOMARKET SA", 128, ["Faltante", "Sin anomalías"]),
        _filas("APOLO IMPORT SA", 128, ["Faltante"]),
    ]
    tabla = ue.tabla_para_snapshot(filas)
    assert tabla["grupos"] == {"NEOMARKET SA": "BOX", "APOLO IMPORT SA": "GRUPO APOLO"}
    assert tabla["unidades"] == {
        "BOX|128|faltante": "gs",
        "GRUPO APOLO|128|faltante": "unidades",
    }


def test_tabla_para_snapshot_omite_criterios_sin_unidad():
    # Nunca inventa una unidad: lo no declarado queda afuera y el panel lo trata como desconocido.
    tabla = ue.tabla_para_snapshot([_filas("NEOMARKET SA", 9999, ["Faltante"])])
    assert tabla["unidades"] == {}


# --- cobertura contra el Excel real -------------------------------------------

@pytest.mark.skipif(not EXCEL.exists(), reason="ci_clickup.xlsx no disponible")
def test_todo_criterio_del_excel_tiene_unidad_declarada():
    """Si este test falla, se agregó un criterio (o una tarea) al Excel sin declarar en
    unidades_evidencia.py en qué unidad se carga su evidencia: el panel no sabría si sumarla
    como guaraníes, unidades de mercadería o cantidad de incumplimientos."""
    faltantes = set()
    for fila in parse_excel(str(EXCEL)):
        grupo = ue.grupo_de(fila["empresa"])
        for criterio in fila["criterios"]:
            if ue.es_sin_anomalias(criterio):
                continue
            if ue.unidad_de(fila["cod"], criterio, grupo) is None:
                faltantes.add((fila["cod"], grupo, criterio))
    assert not faltantes, f"Criterios sin unidad declarada: {sorted(faltantes)}"


@pytest.mark.skipif(not EXCEL.exists(), reason="ci_clickup.xlsx no disponible")
def test_toda_empresa_del_excel_tiene_grupo():
    # Sin grupo, la empresa cae en su propio nombre y ninguna unidad le resuelve.
    empresas = {f["empresa"] for f in parse_excel(str(EXCEL))}
    assert empresas <= set(doc_builder.EMPRESA_TO_KEY)


def test_no_hay_entradas_muertas_en_el_mapa():
    """Una entrada declarada para un cod/criterio que el Excel ya no tiene es basura que
    confunde la próxima revisión. Solo se chequea si el Excel está."""
    if not EXCEL.exists():
        pytest.skip("ci_clickup.xlsx no disponible")
    en_excel = set()
    for fila in parse_excel(str(EXCEL)):
        for criterio in fila["criterios"]:
            en_excel.add((fila["cod"], ue.normalizar_criterio(criterio)))
    declaradas = {(cod, crit) for cod, crits in ue.UNIDADES.items() for crit in ue._normalizados(crits)}
    declaradas |= {(cod, crit) for (cod, _), crits in ue.OVERRIDES_POR_GRUPO.items()
                   for crit in ue._normalizados(crits)}
    assert not (declaradas - en_excel), f"Entradas sin criterio en el Excel: {sorted(declaradas - en_excel)}"


# --- valores atipicos: mismas reglas que panel/js/magnitud.js --------------------------------

def test_atipica_por_tope_de_su_unidad():
    assert ue.es_atipica(20_000_000_000, "gs") is True
    assert ue.es_atipica(500_000_000, "gs") is False
    assert ue.es_atipica(6_022_889, "cantidad") is True


def test_atipica_por_mediana_solo_si_hay_mediana():
    assert ue.es_atipica(5000, "cantidad", mediana=1) is True
    assert ue.es_atipica(5000, "cantidad", mediana=None) is False
    assert ue.es_atipica(900, "cantidad", mediana=1) is False


def test_en_gs_no_rige_la_mediana_solo_el_tope():
    """Casos reales 2026-12-07: Tarea 51 de APOLO CDE, Faltante 9.519 Gs contra mediana 1
    (los "1" son marcas, no montos), y Tarea 159 de COTA SA, saldo de 500 M contra mediana
    160 mil. Los dos son correctos."""
    assert ue.es_atipica(9519, "gs", mediana=1) is False
    assert ue.es_atipica(500_000_000, "gs", mediana=160_000) is False
    assert ue.es_atipica(20_000_000_000, "gs", mediana=160_000) is True


def test_medianas_de_evidencia_exige_cinco_valores_por_grupo():
    def inst(ev):
        return {"empresa": "NEOMARKET SA", "cod": 50, "criterios": [
            {"criterio": "Incumplimiento de procedimiento", "resuelto": True, "evidencia": ev}]}
    assert ue.medianas_de_evidencia([inst(v) for v in (1, 2, 3, 4)]) == {}
    assert ue.medianas_de_evidencia([inst(v) for v in (1, 2, 3, 4, 100)]) == {
        (50, "incumplimiento de procedimientos", "cantidad"): 3}


def test_medianas_ignoran_sin_tildar_cero_y_porcentaje():
    def inst(cod, criterio, ev, resuelto=True):
        return {"empresa": "NEOMARKET SA", "cod": cod,
                "criterios": [{"criterio": criterio, "resuelto": resuelto, "evidencia": ev}]}
    filas = [inst(50, "Faltante", 0)] * 5 + [inst(50, "Faltante", 9, resuelto=False)] * 5         + [inst(97, "Excelente", 90)] * 5
    assert ue.medianas_de_evidencia(filas) == {}


def test_topes_y_factor_coinciden_con_magnitud_js():
    """El panel (magnitud.js) decide que es atipico para excluirlo de los totales y listarlo
    en Calidad; este modulo decide que refetchear. Si las reglas se separan, el panel muestra
    un valor ya corregido en ClickUp como si siguiera mal (o al reves)."""
    import re
    js = (Path(__file__).resolve().parent.parent / "panel" / "js" / "magnitud.js").read_text(encoding="utf-8")
    bloque = re.search(r"TOPES_ATIPICO = \{(.*?)\};", js, re.S).group(1)
    topes_js = {k: int(v.replace("_", "")) for k, v in re.findall(r"(\w+): ([\d_]+)", bloque)}
    assert topes_js == ue.TOPES_ATIPICO
    assert int(re.search(r"FACTOR_MEDIANA = (\d+)", js).group(1)) == ue.FACTOR_MEDIANA
    assert int(re.search(r"MINIMO_PARA_MEDIANA = (\d+)", js).group(1)) == ue.MINIMO_PARA_MEDIANA
    bloque = re.search(r"UNIDADES_SIN_MEDIANA = new Set\(\[(.*?)\]\)", js).group(1)
    assert set(re.findall(r'"(\w+)"', bloque)) == ue.UNIDADES_SIN_MEDIANA
