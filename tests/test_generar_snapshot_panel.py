from generar_snapshot_panel import _epoch_ms_to_iso, _is_current_year, checklist_criterios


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
        {"criterio": "Faltante", "resuelto": False, "evidencia": None},
        {"criterio": "Sobrante", "resuelto": True, "evidencia": 5},
        {"criterio": "Sin anomalías", "resuelto": False, "evidencia": None},
    ]


def test_checklist_criterios_no_checklist_returns_empty_list():
    assert checklist_criterios({"checklists": []}) == []
    assert checklist_criterios({}) == []
