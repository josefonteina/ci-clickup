from renovar_tareas import checklist_item_text, evidencia_field_name, _es_sin_anomalias, _group_by_list, folder_name_for, list_name_for


def test_evidencia_field_name_simple_criterio():
    assert evidencia_field_name("Faltante") == "EVIDENCIA FALTANTE"


def test_evidencia_field_name_collapses_newline():
    criterio = "Diferencia entre Declaración vs sistema\nMonto Gs."
    assert evidencia_field_name(criterio) == "EVIDENCIA DIFERENCIA ENTRE DECLARACIÓN VS SISTEMA MONTO GS."


def test_evidencia_field_name_collapses_multiple_spaces():
    assert evidencia_field_name("Sobrante   de   caja") == "EVIDENCIA SOBRANTE DE CAJA"


def test_es_sin_anomalias_exact_match():
    assert _es_sin_anomalias("Sin anomalías") is True


def test_es_sin_anomalias_case_insensitive():
    assert _es_sin_anomalias("SIN ANOMALÍAS") is True


def test_es_sin_anomalias_with_padding_whitespace():
    assert _es_sin_anomalias("  sin anomalías  ") is True


def test_es_sin_anomalias_false_for_other_criterio():
    assert _es_sin_anomalias("Faltante") is False


def test_group_by_list_groups_by_sector_when_present():
    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
        {"cod": 56, "nombre": "Cambio sucursales", "sector": "DEPOSITO"},
    ]
    groups = _group_by_list(tareas)
    assert len(groups) == 2
    sala_venta = next(g for g in groups if g[0]["sector"] == "SALA VENTA")
    assert {t["cod"] for t in sala_venta} == {55, 65}
    deposito = next(g for g in groups if g[0]["sector"] == "DEPOSITO")
    assert {t["cod"] for t in deposito} == {56}


def test_group_by_list_one_group_per_task_when_no_sector():
    tareas = [
        {"cod": 2, "nombre": "Conciliacion", "sector": ""},
        {"cod": 29, "nombre": "Pagos IPS", "sector": ""},
    ]
    groups = _group_by_list(tareas)
    assert len(groups) == 2
    assert sorted(g[0]["cod"] for g in groups) == [2, 29]


def test_folder_name_for_with_sector_drops_empresa_prefix():
    tareas = [{"cod": 55, "sector": "SALA VENTA"}]
    assert folder_name_for("NEOMARKET SA", "BOX MINGA GUAZU", tareas) == "PANEL BOX MINGA GUAZU"


def test_folder_name_for_without_sector_keeps_empresa_prefix():
    tareas = [{"cod": 51, "sector": ""}]
    assert folder_name_for("APOLO IMPORT SA", "CDE", tareas) == "PANEL APOLO IMPORT SA - CDE"


def test_list_name_for_with_sector_is_sector_name():
    group = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
    ]
    assert list_name_for(group) == "SALA VENTA"


def test_list_name_for_without_sector_is_tarea_label():
    group = [{"cod": 51, "nombre": "Verificación de Arqueos de Tesoreria", "sector": ""}]
    assert list_name_for(group) == "Tarea 51: Verificación de Arqueos de Tesoreria"


def test_checklist_item_text_appends_evidencia_suffix():
    assert checklist_item_text("Sobrante") == "Sobrante — Evidencia: 0"


def test_checklist_item_text_sin_anomalias_has_no_suffix():
    assert checklist_item_text("Sin anomalías") == "Sin anomalías"


def test_checklist_item_text_sin_anomalias_case_insensitive_no_suffix():
    assert checklist_item_text("SIN ANOMALÍAS") == "SIN ANOMALÍAS"
