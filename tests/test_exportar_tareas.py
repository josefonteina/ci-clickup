import pandas as pd

from exportar_tareas import parse_checklist_item, parse_task_name, task_to_row, _sanitize_cell, _dropdown_option_name, _format_epoch_ms, build_excel_lookup, resolve_excel_def, responsables_str


def test_parse_checklist_item_with_evidencia_suffix():
    assert parse_checklist_item("Sobrante — Evidencia: 3") == ("Sobrante", "3")


def test_parse_checklist_item_sin_anomalias_no_suffix():
    assert parse_checklist_item("Sin anomalías") == ("Sin anomalías", None)


def test_parse_checklist_item_unmatched_text_returns_none_evidencia():
    assert parse_checklist_item("texto editado manualmente") == ("texto editado manualmente", None)


def test_parse_task_name_simple():
    result = parse_task_name("Tarea 55: Arqueo en riñoneras - Semana 26 2026")
    assert result == ("55", "Arqueo en riñoneras", "Semana 26 2026")


def test_parse_task_name_with_internal_hyphen_in_nombre():
    result = parse_task_name("Tarea 2: Conciliación Banco-Efectivo - Enero 2026")
    assert result == ("2", "Conciliación Banco-Efectivo", "Enero 2026")


def _tarea_55_fixture():
    return {
        "id": "86e23vp5v",
        "name": "Tarea 55: Arqueo en riñoneras de supervisores - Semana 26 2026",
        "status": {"status": "pendiente", "color": "#d3d3d3", "type": "open", "orderindex": 0},
        "date_created": "1782910181871",
        "date_updated": "1782910185939",
        "date_closed": None,
        "start_date": "1782086400000",
        "due_date": "1782691199000",
        "assignees": [
            {"id": 101242559, "username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"},
        ],
        "custom_fields": [
            {"id": "f3", "name": "6 COMENTARIOS", "type": "text"},
            {
                "id": "f5", "name": "5 RESULTADO", "type": "drop_down",
                "type_config": {"options": [
                    {"name": "SIN ANOMALÍAS", "orderindex": 0},
                    {"name": "CON ANOMALÍAS", "orderindex": 1},
                ]},
                "value": 1,
            },
        ],
        "checklists": [
            {
                "id": "chk1", "name": "CRITERIOS",
                "items": [
                    {"id": "i1", "name": "Faltante — Evidencia: 0", "resolved": False},
                    {"id": "i2", "name": "Incumplimiento de procedimientos — Evidencia: 0", "resolved": True},
                    {"id": "i3", "name": "Sobrante — Evidencia: 0", "resolved": False},
                    {"id": "i4", "name": "Sin anomalías", "resolved": True},
                ],
            }
        ],
    }


def _excel_lookup_fixture():
    return {
        ("NEOMARKET SA", 55, "BOX SAN JOSE", "SALA VENTA"): {"tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Semanal"},
    }


def test_task_to_row_extracts_fields_and_expands_checklist():
    row = task_to_row(
        _tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", container_name="SALA VENTA",
        excel_lookup=_excel_lookup_fixture(),
    )

    assert row["Empresa"] == "NEOMARKET SA"
    assert row["Sucursal"] == "BOX SAN JOSE"
    assert row["Sector/Lista"] == "SALA VENTA"
    assert row["Cod. Tarea"] == "55"
    assert row["Nombre"] == "Arqueo en riñoneras de supervisores"
    assert row["Periodo"] == "Semana 26 2026"
    assert row["Tipo de Tarea"] == "CAMPO"
    assert row["Área de Control"] == "Finanzas"
    assert row["Frecuencia"] == "Semanal"
    assert row["Resultado"] == "CON ANOMALÍAS"
    assert row["Comentarios"] == ""
    assert row["Responsable(s)"] == "José Fonteina"
    assert row["Status"] == "pendiente"
    assert row["Fecha Inicio"] == "2026-06-21 21:00"
    assert row["Fecha Vencimiento"] == "2026-06-28 20:59"
    assert row["Fecha Actualización/Cierre"] == "2026-07-01 09:49"
    assert row["Criterio 1"] == "Incumplimiento de procedimientos"
    assert row["Evidencia 1"] == "0"
    assert row["Criterio 2"] == "Sin anomalías"
    assert row["Evidencia 2"] == ""
    assert "Criterio 3" not in row
    assert "Evidencia 3" not in row
    assert "Criterio 4" not in row
    assert "Evidencia 4" not in row


def test_task_to_row_missing_excel_lookup_leaves_fixed_fields_blank():
    row = task_to_row(
        _tarea_55_fixture(), empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", container_name="SALA VENTA",
        excel_lookup={},
    )
    assert row["Tipo de Tarea"] == ""
    assert row["Área de Control"] == ""
    assert row["Frecuencia"] == ""


def test_resolve_excel_def_disambiguates_same_cod_and_sucursal_by_sector():
    """Regresión: Tarea 96 en NEOMARKET SA repite cod+sucursal bajo dos sectores
    distintos (MATRIZ=Diario, ADMINISTRACION=S/necesidad) — sin el sector en la
    clave, la segunda fila pisaba a la primera y todas las instancias de Tarea 96
    quedaban etiquetadas S/necesidad, incluidas las diarias."""
    excel_lookup = build_excel_lookup([
        {"empresa": "NEOMARKET SA", "cod": 96, "sucursal": "LJ JACARANDA", "sector": "MATRIZ",
         "tipo": "ANÁLISIS", "area": "Operaciones", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 96, "sucursal": "LJ JACARANDA", "sector": "ADMINISTRACION",
         "tipo": "ANÁLISIS", "area": "Operaciones", "frecuencia": "S/necesidad"},
    ])

    diario = resolve_excel_def(excel_lookup, "NEOMARKET SA", 96, "LJ JACARANDA", "MATRIZ")
    bajo_demanda = resolve_excel_def(excel_lookup, "NEOMARKET SA", 96, "LJ JACARANDA", "ADMINISTRACION")

    assert diario["frecuencia"] == "Diario"
    assert bajo_demanda["frecuencia"] == "S/necesidad"


def test_resolve_excel_def_falls_back_to_empty_sector_when_no_sector_column():
    """Empresas sin columna SECTOR (ej. APOLO IMPORT SA) guardan sector='' — la
    contenedora real se llama "Tarea {cod}: {nombre}", que nunca coincide con
    un sector, así que la resolución debe caer al fallback sector=''."""
    excel_lookup = build_excel_lookup([
        {"empresa": "APOLO IMPORT SA", "cod": 55, "sucursal": "CDE", "sector": "",
         "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Semanal"},
    ])

    resuelto = resolve_excel_def(
        excel_lookup, "APOLO IMPORT SA", 55, "CDE", "Tarea 55: Arqueo en riñoneras de supervisores",
    )

    assert resuelto["frecuencia"] == "Semanal"


def test_task_to_row_without_checklist_leaves_criterio_columns_absent():
    task = _tarea_55_fixture()
    task["checklists"] = []
    row = task_to_row(task, empresa="APOLO IMPORT SA", sucursal="CDE", container_name="Tarea 55: Arqueo en riñoneras de supervisores", excel_lookup=_excel_lookup_fixture())
    assert "Criterio 1" not in row
    assert "Evidencia 1" not in row


def test_task_to_row_without_assignees_gives_empty_responsable():
    task = _tarea_55_fixture()
    task["assignees"] = []
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", container_name="SALA VENTA", excel_lookup=_excel_lookup_fixture())
    assert row["Responsable(s)"] == ""


def test_sanitize_cell_prefixes_formula_injection_characters():
    assert _sanitize_cell("=cmd|'/c calc'!A1") == "'=cmd|'/c calc'!A1"
    assert _sanitize_cell("+1+1") == "'+1+1"
    assert _sanitize_cell("-1+1") == "'-1+1"
    assert _sanitize_cell("@SUM(A1)") == "'@SUM(A1)"
    assert _sanitize_cell("\ttabbed") == "'\ttabbed"
    assert _sanitize_cell("\rcarriage") == "'\rcarriage"


def test_sanitize_cell_leaves_normal_strings_unchanged():
    assert _sanitize_cell("texto normal") == "texto normal"
    assert _sanitize_cell("") == ""


def test_sanitize_cell_leaves_non_string_values_unchanged():
    assert _sanitize_cell(None) is None
    assert _sanitize_cell(3.14) == 3.14
    import math
    assert math.isnan(_sanitize_cell(float("nan")))


def test_dropdown_option_name_returns_matching_option():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [
            {"name": "SIN ANOMALÍAS", "orderindex": 0},
            {"name": "CON ANOMALÍAS", "orderindex": 1},
        ]},
        "value": 1,
    }
    assert _dropdown_option_name(field) == "CON ANOMALÍAS"


def test_dropdown_option_name_returns_empty_when_value_unset():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [{"name": "SIN ANOMALÍAS", "orderindex": 0}]},
    }
    assert _dropdown_option_name(field) == ""


def test_dropdown_option_name_returns_empty_when_value_has_no_matching_option():
    field = {
        "name": "RESULTADO", "type": "drop_down",
        "type_config": {"options": [{"name": "SIN ANOMALÍAS", "orderindex": 0}]},
        "value": 5,
    }
    assert _dropdown_option_name(field) == ""


def test_task_to_row_no_resolved_criterios_leaves_columns_absent():
    task = _tarea_55_fixture()
    for item in task["checklists"][0]["items"]:
        item["resolved"] = False
    row = task_to_row(task, empresa="NEOMARKET SA", sucursal="BOX SAN JOSE", container_name="SALA VENTA", excel_lookup=_excel_lookup_fixture())
    assert "Criterio 1" not in row
    assert "Evidencia 1" not in row


def test_format_epoch_ms_uses_paraguay_offset_not_utc():
    assert _format_epoch_ms("1782086400000") == "2026-06-21 21:00"


def test_parse_checklist_item_with_thousands_separator():
    assert parse_checklist_item("Sobrante — Evidencia: 5.400") == ("Sobrante", "5400")


def test_parse_checklist_item_with_larger_thousands_separator():
    assert parse_checklist_item("Faltante — Evidencia: 100.000") == ("Faltante", "100000")


def test_parse_checklist_item_comma_thousands_separator_international_format():
    """Bug real de produccion (tarea 86e2djvam): un auditor tipeo la evidencia con
    comas de miles estilo internacional (3,424,209) en vez del formato paraguayo
    (3.424.209). rpartition(",") asumia una sola coma decimal y dejaba las comas
    de mas sin limpiar del "entero"; generar_snapshot_panel._evidencia_a_numero
    despues convertia esas comas sobrantes a puntos a ciegas, produciendo un
    string invalido para float() ("3.424.209") que tiraba la tarea entera fuera
    del snapshot tras 3 reintentos inutiles."""
    assert parse_checklist_item("Faltante — Evidencia: 3,424,209") == ("Faltante", "3424209")


def test_parse_checklist_item_negative_evidencia_becomes_absolute():
    assert parse_checklist_item("Faltante — Evidencia: -923.616") == ("Faltante", "923616")


def test_parse_checklist_item_strips_letters_and_units_but_keeps_decimal():
    assert parse_checklist_item("Incumplimiento de procedimiento — Evidencia: 27,52 kg") == (
        "Incumplimiento de procedimiento", "27,52",
    )


def test_parse_checklist_item_no_digits_in_evidencia_returns_none():
    assert parse_checklist_item("Sobrante — Evidencia: kg") == ("Sobrante", None)


def test_parse_checklist_item_thousands_and_decimal_combined():
    assert parse_checklist_item("Faltante — Evidencia: 1.234,56 kg") == ("Faltante", "1234,56")


def test_parse_checklist_item_criterio_con_salto_de_linea():
    assert parse_checklist_item("Limpieza/ Orden/ Exhibición\nSALA — Evidencia: 0") == (
        "Limpieza/ Orden/ Exhibición\nSALA", "0",
    )


def test_parse_checklist_item_sin_espacio_tras_dos_puntos():
    assert parse_checklist_item("Cantidad de vencidos — Evidencia:11") == (
        "Cantidad de vencidos", "11",
    )


def test_export_folder_matches_empresa_name_directly_and_splits_containers_from_subtasks(monkeypatch, tmp_path):
    from unittest.mock import patch, MagicMock
    import exportar_tareas

    excel_tasks = [{
        "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE", "sector": "SALA VENTA",
        "cod": 55, "nombre": "Arqueo", "tipo": "CAMPO", "area": "Finanzas",
        "frecuencia": "Semanal", "correos": [], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [
        {"id": "f_neo", "name": "NEOMARKET SA"},
        {"id": "f_unknown", "name": "OTRA EMPRESA"},
    ]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX SAN JOSE"}]
    mock_client.get_all_tasks.return_value = [
        {"id": "container_1", "name": "SALA VENTA", "parent": None},
        {"id": "sub_1", "name": "Tarea 55: Arqueo - Semana 27 2026", "parent": "container_1"},
    ]
    mock_client.get_task_detail.return_value = {
        "id": "sub_1", "name": "Tarea 55: Arqueo - Semana 27 2026",
        "status": {"status": "pendiente"}, "assignees": [], "custom_fields": [], "checklists": [],
    }

    output_path = str(tmp_path / "out.csv")

    with patch("exportar_tareas.parse_excel", return_value=excel_tasks), \
         patch("exportar_tareas.ClickUpClient", return_value=mock_client):
        exportar_tareas.export("dummy.xlsx", output_path=output_path)

    mock_client.get_space_by_name.assert_called_once_with("team1", exportar_tareas.CLICKUP_SPACE_NAME)
    mock_client.get_lists.assert_called_once_with("f_neo")
    mock_client.get_all_tasks.assert_called_once_with("l1", include_subtasks=True)
    # la contenedora (container_1) no genera fila propia -- solo la subtarea
    mock_client.get_task_detail.assert_called_once_with("sub_1")

    df = pd.read_csv(output_path)
    assert len(df) == 1
    assert df.iloc[0]["Empresa"] == "NEOMARKET SA"
    assert df.iloc[0]["Sucursal"] == "BOX SAN JOSE"
    assert df.iloc[0]["Sector/Lista"] == "SALA VENTA"


def test_parse_checklist_item_punto_decimal_un_digito():
    assert parse_checklist_item(
        "Incumplimiento de procedimiento — Evidencia: 157.2 sobrante venta en neg"
    ) == ("Incumplimiento de procedimiento", "157,2")


def test_parse_checklist_item_punto_decimal_dos_digitos():
    assert parse_checklist_item("Sobrante — Evidencia: 27.5") == ("Sobrante", "27,5")


def test_responsables_str_falls_back_to_email_when_username_missing():
    task = {"assignees": [{"email": "auditor1@apolo.com.py"}]}
    assert responsables_str(task) == "auditor1@apolo.com.py"


def test_responsables_str_mixes_username_and_email_fallback_per_assignee():
    task = {"assignees": [
        {"username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"},
        {"email": "auditor2@apolo.com.py"},
    ]}
    assert responsables_str(task) == "José Fonteina, auditor2@apolo.com.py"
