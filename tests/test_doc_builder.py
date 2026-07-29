import pytest
from doc_builder import extract_company_section, build_doc_content

def test_extract_grupo_apolo_only():
    text = "LOS JARDINES: contenido jardines\nGRUPO APOLO: contenido apolo"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "contenido apolo" in result
    assert "contenido jardines" not in result

def test_extract_combined_section_matches_apolo():
    text = "LOS JARDINES - BOX: no aplica\nGRUPO APOLO - BOX: consiste en verificar el proceso"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "consiste en verificar el proceso" in result
    assert "no aplica" not in result

def test_extract_all_companies_matches_apolo():
    text = "GRUPO APOLO - LOS JARDINES - BOX: aplica para todos"
    result = extract_company_section(text, "GRUPO APOLO")
    assert "aplica para todos" in result

def test_extract_no_sections_returns_full_text():
    text = "Texto sin secciones de empresa"
    result = extract_company_section(text, "GRUPO APOLO")
    assert result == "Texto sin secciones de empresa"

def test_extract_empty_text_returns_empty():
    assert extract_company_section("", "GRUPO APOLO") == ""
    assert extract_company_section(None, "GRUPO APOLO") == ""

def test_build_doc_content_includes_all_sections():
    task = {
        'cod': 2,
        'nombre': 'Conciliación Cuentas Banco',
        'metodologia': 'GRUPO APOLO: pasos del control',
        'premisas': 'GRUPO APOLO: premisa 1',
        'evidencia_instruc': 'GRUPO APOLO: cargar cantidad',
    }
    content = build_doc_content(task, "APOLO IMPORT SA")
    assert "Tarea 2" in content
    assert "Conciliación Cuentas Banco" in content
    assert "pasos del control" in content
    assert "premisa 1" in content
    assert "cargar cantidad" in content

def test_build_doc_content_handles_empty_fields():
    task = {
        'cod': 29,
        'nombre': 'Pagos de IPS',
        'metodologia': '',
        'premisas': '',
        'evidencia_instruc': '',
    }
    content = build_doc_content(task, "APOLO IMPORT SA")
    assert "Tarea 29" in content
    assert "Sin información registrada" in content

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
