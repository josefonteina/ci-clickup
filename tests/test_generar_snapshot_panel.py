from generar_snapshot_panel import _epoch_ms_to_iso, _is_current_year, checklist_criterios, instance_to_dict


def test_epoch_ms_to_iso_converts_to_utc_isoformat():
    assert _epoch_ms_to_iso("1782086400000") == "2026-06-22T00:00:00+00:00"


def test_epoch_ms_to_iso_none_input_returns_none():
    assert _epoch_ms_to_iso(None) is None
    assert _epoch_ms_to_iso("") is None


def test_is_current_year_true_when_start_date_in_year():
    task = {"start_date": "1782086400000"}  # 2026-06-22
    assert _is_current_year(task, 2026) is True


def test_is_current_year_false_when_start_date_in_other_year():
    task = {"start_date": "1782086400000"}  # 2026-06-22
    assert _is_current_year(task, 2027) is False


def test_is_current_year_missing_start_date_defaults_to_true():
    assert _is_current_year({}, 2026) is True


def test_checklist_criterios_includes_all_items_resolved_and_unresolved():
    task = {
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Faltante — Evidencia: 0", "resolved": False},
                {"name": "Sobrante — Evidencia: 5", "resolved": True},
                {"name": "Sin anomalías", "resolved": False},
            ]}
        ]
    }
    result = checklist_criterios(task)
    assert result == [
        {"criterio": "Faltante", "resuelto": False, "evidencia": 0},
        {"criterio": "Sobrante", "resuelto": True, "evidencia": 5},
        {"criterio": "Sin anomalías", "resuelto": False, "evidencia": None},
    ]


def test_checklist_criterios_no_checklist_returns_empty_list():
    assert checklist_criterios({"checklists": []}) == []
    assert checklist_criterios({}) == []


def _tarea_fixture():
    return {
        "id": "86e23vp5v",
        "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"status": "pendiente", "type": "open"},
        "start_date": "1784084400000",   # 2026-07-15T03:00:00+00:00
        "due_date": "1784170799000",     # 2026-07-16T02:59:59+00:00
        "date_closed": None,
        "custom_fields": [
            {
                "name": "5 RESULTADO", "type": "drop_down",
                "type_config": {"options": [
                    {"name": "SIN ANOMALÍAS", "orderindex": 0},
                    {"name": "CON ANOMALÍAS", "orderindex": 1},
                ]},
                "value": 1,
            },
        ],
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Efectivo cuadra con arqueo — Evidencia: 3", "resolved": True},
                {"name": "Sin anomalías", "resolved": False},
            ]},
        ],
    }


def _excel_lookup_fixture():
    return {("APOLO IMPORT SA", 12): {"area": "TESORERÍA", "frecuencia": "Diario"}}


def test_instance_to_dict_extracts_all_fields():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["empresa"] == "APOLO IMPORT SA"
    assert row["sucursal"] == "CDE"
    assert row["sector_lista"] == "Tarea 12: Arqueo de caja"
    assert row["cod"] == 12
    assert row["nombre"] == "Arqueo de caja"
    assert row["area"] == "TESORERÍA"
    assert row["frecuencia"] == "Diario"
    assert row["periodo"] == "2026-07-15"
    assert row["start_date"] == "2026-07-15T03:00:00+00:00"
    assert row["due_date"] == "2026-07-16T02:59:59+00:00"
    assert row["status_type"] == "open"
    assert row["date_closed"] is None
    assert row["resultado"] == "CON ANOMALÍAS"
    assert row["criterios"] == [
        {"criterio": "Efectivo cuadra con arqueo", "resuelto": True, "evidencia": 3},
        {"criterio": "Sin anomalías", "resuelto": False, "evidencia": None},
    ]


def test_instance_to_dict_missing_excel_lookup_leaves_area_frecuencia_blank():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup={},
    )
    assert row["area"] == ""
    assert row["frecuencia"] == ""
