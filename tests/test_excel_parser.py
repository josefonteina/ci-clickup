import pytest
from excel_parser import parse_excel, normalize_columns

def test_normalize_columns_removes_newlines():
    cols = ["COD.\n TAREA", "ÁREA DE CONTROL"]
    result = normalize_columns(cols)
    assert result == ["COD. TAREA", "ÁREA DE CONTROL"]

def test_parse_excel_returns_correct_count(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Conciliación Cuentas Banco"],
        "COD.\n TAREA": [2],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Diferencia de saldo"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["CLARA AVEIRO"],
        "CORREO RESPONSABLE": ["campo8@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": ["GRUPO APOLO: pasos del control"],
        "PREMISAS": ["GRUPO APOLO: premisa 1"],
        "EVIDENCIA": ["GRUPO APOLO: cargar monto"],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert len(tasks) == 1

def test_parse_excel_fields(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["CAMPO"],
        "ÁREA DE CONTROL": ["Operaciones"],
        "CONTROLES ESPECÍFICOS": ["Auditoría de Carga"],
        "COD.\n TAREA": [74],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Sobrante"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["GABRIEL, CESAR"],
        "CORREO RESPONSABLE": ["campo1@apolo.com.py, campo2@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": ["GRUPO APOLO: metodologia"],
        "PREMISAS": ["GRUPO APOLO: premisas"],
        "EVIDENCIA": ["GRUPO APOLO: evidencia"],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    t = tasks[0]
    assert t["cod"] == 74
    assert t["nombre"] == "Auditoría de Carga"
    assert t["tipo"] == "CAMPO"
    assert t["area"] == "Operaciones"
    assert t["frecuencia"] == "Mensual"
    assert t["empresa"] == "APOLO IMPORT SA"
    assert t["correos"] == ["campo1@apolo.com.py", "campo2@apolo.com.py"]
    assert t["criterios"] == ["Sin anomalías", "Sobrante"]

def test_parse_excel_filters_empty_criterios(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Control X"],
        "COD.\n TAREA": [1],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": [None],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Diario"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["JUAN"],
        "CORREO RESPONSABLE": ["juan@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["criterios"] == ["Sin anomalías"]

def test_parse_excel_sector_present(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["CAMPO"],
        "ÁREA DE CONTROL": ["Operaciones"],
        "CONTROLES ESPECÍFICOS": ["Arqueo en riñoneras de supervisores"],
        "COD.\n TAREA": [55],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": ["Sobrante"],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Semanal"],
        "EMPRESA": ["NEOMARKET SA"],
        "SUCURSAL": ["BOX MINGA GUAZU"],
        "SECTOR": ["SALA VENTA"],
        "RESPONSABLE": [""],
        "CORREO RESPONSABLE": [""],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["sector"] == "SALA VENTA"


def test_parse_excel_sector_absent_defaults_to_empty_string(tmp_path):
    import pandas as pd
    data = {
        "TIPO DE TAREA": ["ANÁLISIS"],
        "ÁREA DE CONTROL": ["Finanzas"],
        "CONTROLES ESPECÍFICOS": ["Conciliación Cuentas Banco"],
        "COD.\n TAREA": [2],
        "CRITERIO 0": ["Sin anomalías"],
        "CRITERIO 1": [None],
        "CRITERIO 2": [None],
        "CRITERIO 3": [None],
        "CRITERIO 4": [None],
        "CRITERIO 5": [None],
        "CRITERIO 6": [None],
        "FRECUENCIA": ["Mensual"],
        "EMPRESA": ["APOLO IMPORT SA"],
        "RESPONSABLE": ["CLARA AVEIRO"],
        "CORREO RESPONSABLE": ["campo8@apolo.com.py"],
        "METODOLOGÍA ACTUALIZADA 2026": [""],
        "PREMISAS": [""],
        "EVIDENCIA": [""],
    }
    xl_path = tmp_path / "test.xlsx"
    pd.DataFrame(data).to_excel(xl_path, index=False)

    tasks = parse_excel(str(xl_path))
    assert tasks[0]["sector"] == ""
