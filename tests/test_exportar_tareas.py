from exportar_tareas import parse_checklist_item, sucursal_from_folder_name, parse_task_name


def test_parse_checklist_item_with_evidencia_suffix():
    assert parse_checklist_item("Sobrante — Evidencia: 3") == ("Sobrante", "3")


def test_parse_checklist_item_sin_anomalias_no_suffix():
    assert parse_checklist_item("Sin anomalías") == ("Sin anomalías", None)


def test_parse_checklist_item_unmatched_text_returns_none_evidencia():
    assert parse_checklist_item("texto editado manualmente") == ("texto editado manualmente", None)


def test_sucursal_from_folder_name_with_empresa_prefix():
    assert sucursal_from_folder_name("PANEL APOLO IMPORT SA - CDE", "APOLO IMPORT SA") == "CDE"


def test_sucursal_from_folder_name_without_empresa_prefix():
    assert sucursal_from_folder_name("PANEL BOX MINGA GUAZU", "NEOMARKET SA") == "BOX MINGA GUAZU"


def test_parse_task_name_simple():
    result = parse_task_name("Tarea 55: Arqueo en riñoneras - Semana 26 2026")
    assert result == ("55", "Arqueo en riñoneras", "Semana 26 2026")


def test_parse_task_name_with_internal_hyphen_in_nombre():
    result = parse_task_name("Tarea 2: Conciliación Banco-Efectivo - Enero 2026")
    assert result == ("2", "Conciliación Banco-Efectivo", "Enero 2026")
