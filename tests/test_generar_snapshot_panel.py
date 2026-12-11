import json
import pytest
from unittest.mock import MagicMock, patch
from datetime import datetime, timezone
import generar_snapshot_panel
from upstash_json import comprimir, descomprimir
from generar_snapshot_panel import _epoch_ms_to_iso, _is_current_year, checklist_criterios, instance_to_dict, fetch_instances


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


def test_checklist_criterios_preserves_decimal_evidencia():
    task = {
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Incumplimiento de procedimiento — Evidencia: 27,52 kg", "resolved": True},
            ]}
        ]
    }
    result = checklist_criterios(task)
    assert result == [
        {"criterio": "Incumplimiento de procedimiento", "resuelto": True, "evidencia": 27.52},
    ]


def test_checklist_criterios_handles_comma_thousands_separator_evidencia():
    """Regresion (tarea real 86e2djvam): evidencia tipeada como 3,424,209 (comas
    de miles estilo internacional) rompia checklist_criterios con
    "could not convert string to float: '3.424.209'" -- en produccion esto
    tiraba la tarea entera fuera del snapshot via _fetch_one, tras 3 reintentos
    inutiles (el error es deterministico, no transitorio)."""
    task = {
        "checklists": [
            {"name": "CRITERIOS", "items": [
                {"name": "Faltante — Evidencia: 3,424,209", "resolved": True},
            ]}
        ]
    }
    result = checklist_criterios(task)
    assert result == [
        {"criterio": "Faltante", "resuelto": True, "evidencia": 3424209},
    ]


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
    return {("APOLO IMPORT SA", 12, "CDE", ""): {"tipo": "Preventivo", "area": "TESORERÍA", "frecuencia": "Diario"}}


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
    assert row["tipo"] == "Preventivo"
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
    assert row["responsable"] == ""


def test_instance_to_dict_includes_raw_status_name():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["status"] == "pendiente"


def test_instance_to_dict_missing_excel_lookup_leaves_area_frecuencia_blank():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup={},
    )
    assert row["tipo"] == ""
    assert row["area"] == ""
    assert row["frecuencia"] == ""


def test_instance_to_dict_responsable_empty_string_when_no_assignees():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == ""


def test_instance_to_dict_responsable_single_assignee():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"email": "auditor1@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "auditor1@apolo.com.py"


def test_instance_to_dict_responsable_joins_multiple_emails():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"email": "auditor1@apolo.com.py"}, {"email": "auditor2@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "auditor1@apolo.com.py, auditor2@apolo.com.py"


def test_instance_to_dict_responsable_uses_username_when_present():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"username": "José Fonteina", "email": "controlinternoauditorcampo9@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "José Fonteina"


def test_instance_to_dict_includes_comentario_custom_field():
    tarea = _tarea_fixture()
    tarea["custom_fields"].append({"name": "6 COMENTARIOS", "value": "Revisar la próxima semana"})
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["comentario"] == "Revisar la próxima semana"


def test_instance_to_dict_comentario_empty_string_when_field_absent():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["comentario"] == ""


def test_instance_to_dict_includes_date_updated():
    tarea = _tarea_fixture()
    tarea["date_updated"] = "1784100000000"
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["date_updated"] == _epoch_ms_to_iso("1784100000000")


def test_instance_to_dict_date_updated_none_when_absent():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["date_updated"] is None


def _mock_client_basico():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000"},   # año 2026
        {"id": "sub_2025", "name": "Tarea 12: Arqueo de caja - 2025-07-15",
         "parent": "cont_1", "start_date": "1721001600000"},   # año 2024 (fuera de rango)
    ]
    client.get_task_detail.return_value = {
        "id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }
    return client


def test_fetch_instances_skips_folder_not_in_excel(capsys):
    client = _mock_client_basico()
    client.get_folders.return_value = [
        {"id": "f1", "name": "APOLO IMPORT SA"},
        {"id": "f2", "name": "OTRA EMPRESA"},
    ]
    fetch_instances(client, excel_lookup={}, año=2026, mapa=_mapa_fixture(), space_id="s1")
    client.get_lists.assert_called_once_with("f1")
    assert "OTRA EMPRESA" in capsys.readouterr().out


def test_fetch_instances_aborta_ante_subfolder_en_folder_del_sistema():
    # Publicar un snapshot sin las Lists del Subfolder haria desaparecer esas
    # tareas del panel en silencio; abortar deja el snapshot anterior intacto.
    client = _mock_client_basico()
    client.get_folders.return_value = [
        {"id": "f1", "name": "APOLO IMPORT SA"},
        {"id": "f9", "name": "SUCURSALES", "parent_folder": "f1"},
    ]
    with pytest.raises(ValueError, match="Subfolder"):
        fetch_instances(client, excel_lookup={}, año=2026, mapa=_mapa_fixture(), space_id="s1")
    client.get_lists.assert_not_called()


def test_fetch_instances_filters_by_year_before_fetching_detail():
    client = _mock_client_basico()
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    # sub_2025 esta fuera del año -> nunca se pide su detalle
    client.get_task_detail.assert_called_once_with("sub_2026")


def test_fetch_instances_returns_instance_dicts():
    client = _mock_client_basico()
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    assert len(result) == 1
    assert result[0]["cod"] == 12
    assert result[0]["sector_lista"] == "Tarea 12: Arqueo de caja"


def test_fetch_instances_retries_transient_failure_then_succeeds(monkeypatch):
    """Verifica que fetch_instances reintenta en caso de fallo transitorio."""
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    call_count = {"n": 0}

    def flaky_detail(task_id):
        call_count["n"] += 1
        if call_count["n"] < 2:
            raise ConnectionError("timeout")
        return {
            "id": task_id, "name": "Tarea 12: Arqueo de caja - 2026-07-15",
            "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
            "date_closed": None, "custom_fields": [], "checklists": [],
        }

    client.get_task_detail.side_effect = flaky_detail
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    assert len(result) == 1
    assert call_count["n"] == 2


def test_fetch_instances_skips_task_after_exhausting_retries(monkeypatch, capsys):
    """Verifica que fetch_instances omita tarea que falla después de reintentos."""
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_task_detail.side_effect = ConnectionError("timeout")
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    assert result == []
    assert client.get_task_detail.call_count == 3  # exactly 3 attempts for 1 task
    assert "[WARN]" in capsys.readouterr().out


def test_fetch_instances_raises_when_majority_of_tasks_fail(monkeypatch):
    """Verifica que fetch_instances levante RuntimeError si >50% de tareas fallan."""
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_a", "name": "Tarea 12: Arqueo de caja - 2026-07-01",
         "parent": "cont_1", "start_date": "1782864000000"},
        {"id": "sub_b", "name": "Tarea 12: Arqueo de caja - 2026-07-02",
         "parent": "cont_1", "start_date": "1782950400000"},
    ]
    client.get_task_detail.side_effect = ConnectionError("timeout")
    try:
        fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
        assert False, "debía levantar RuntimeError"
    except RuntimeError as e:
        assert "2 de 2" in str(e)


def test_fetch_instances_excludes_task_with_unrecognized_cod(capsys):
    """Verifica que fetch_instances omita tareas con cod no reconocido en el Excel."""
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 99: Tarea fantasma", "parent": None},
        {"id": "sub_99", "name": "Tarea 99: Tarea fantasma - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000"},
    ]
    client.get_task_detail.return_value = {
        "id": "sub_99", "name": "Tarea 99: Tarea fantasma - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }
    # excel_lookup solo conoce el cod 12 (via _excel_lookup_fixture), no el 99
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    assert result == []
    output = capsys.readouterr().out
    assert "[WARN]" in output
    assert "99" in output
    # Verifica que get_task_detail nunca se llamó (la exclusión ocurre antes de la API)
    client.get_task_detail.assert_not_called()


def test_fetch_instances_skips_subtask_with_name_not_matching_period_format(capsys):
    """Regresion (CASAGRANDE SA / MATRIZ, contenedora 'Finanzas' -> subtarea
    'RR.HH.'): un subtarea creada manualmente en ClickUp, ajena al sistema de
    auditoria, no sigue el formato 'Tarea {cod}: {nombre} - {periodo}' -- antes
    de este fix, parse_task_name reventaba con ValueError ('not enough values
    to unpack') y tiraba abajo toda la corrida de generar_snapshot_panel.py."""
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Finanzas", "parent": None},
        {"id": "sub_manual", "name": "RR.HH.", "parent": "cont_1", "start_date": "1784084400000"},
    ]
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026, mapa=_mapa_fixture(), space_id="s1")
    assert result == []
    output = capsys.readouterr().out
    assert "[WARN]" in output
    assert "RR.HH." in output
    client.get_task_detail.assert_not_called()


def test_fetch_instances_reusa_instancia_cacheada_si_date_updated_no_cambio():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              mapa=_mapa_fixture(), space_id="s1", cache=cache)
    client.get_task_detail.assert_not_called()
    assert result == [{"cod": 12, "marca": "desde_cache"}]


def test_fetch_instances_forzar_ids_ignora_cache_aunque_date_updated_coincida():
    """Regresion (Tarea 53 APOLO IMPORT SA/VE, 2026-08-11): ClickUp no bombea
    date_updated al editar solo un item de checklist de una tarea ya cerrada,
    asi que una correccion hecha directo en ClickUp queda invisible para el
    cache incremental para siempre. forzar_ids es la via soportada para
    refetchear esa tarea puntual igual, sin tocar el cache del resto."""
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              mapa=_mapa_fixture(), space_id="s1", cache=cache,
                              forzar_ids={"sub_2026"})
    client.get_task_detail.assert_called_once_with("sub_2026")
    assert result[0]["cod"] == 12
    assert "marca" not in result[0]
    assert cache["sub_2026"]["date_updated"] == "1784090000000"


def test_fetch_instances_forzar_ids_no_afecta_otras_tareas_del_mismo_run():
    """La reusa normal del cache sigue intacta para tareas que no estan en forzar_ids."""
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              mapa=_mapa_fixture(), space_id="s1", cache=cache,
                              forzar_ids={"otra_tarea_no_relacionada"})
    client.get_task_detail.assert_not_called()
    assert result == [{"cod": 12, "marca": "desde_cache"}]


def test_fetch_instances_refetchea_si_date_updated_cambio():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {"sub_2026": {"date_updated": "OTRO_VALOR_VIEJO", "instance": {"cod": 12, "marca": "desde_cache"}}}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              mapa=_mapa_fixture(), space_id="s1", cache=cache)
    client.get_task_detail.assert_called_once_with("sub_2026")
    assert result[0]["cod"] == 12
    assert "marca" not in result[0]
    assert cache["sub_2026"]["date_updated"] == "1784090000000"


def test_fetch_instances_actualiza_cache_tras_fetch_exitoso():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {}
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                     mapa=_mapa_fixture(), space_id="s1", cache=cache)
    assert "sub_2026" in cache
    assert cache["sub_2026"]["date_updated"] == "1784090000000"
    assert cache["sub_2026"]["instance"]["cod"] == 12


def test_fetch_instances_poda_entradas_de_tareas_que_ya_no_existen():
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    cache = {
        "sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12}},
        "tarea_borrada": {"date_updated": "999", "instance": {"cod": 99}},
    }
    fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                     mapa=_mapa_fixture(), space_id="s1", cache=cache)
    assert "tarea_borrada" not in cache
    assert "sub_2026" in cache


def test_fetch_instances_no_cachea_fetch_fallido(monkeypatch):
    monkeypatch.setattr("generar_snapshot_panel.time.sleep", lambda s: None)
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    client.get_task_detail.side_effect = ConnectionError("timeout")
    cache = {}
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                              mapa=_mapa_fixture(), space_id="s1", cache=cache)
    assert result == []
    assert "sub_2026" not in cache


def test_build_snapshot_has_generated_at_and_instances():
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 1}])
    assert snapshot["instances"] == [{"cod": 1}]
    assert "generated_at" in snapshot
    # parseable como ISO 8601
    datetime.fromisoformat(snapshot["generated_at"])
    # Sin tabla de unidades el panel igual recibe la clave, vacía (nunca ausente).
    assert snapshot["unidades_evidencia"] == {"grupos": {}, "unidades": {}}


def test_build_snapshot_publica_la_tabla_de_unidades_de_evidencia():
    tabla = {"grupos": {"NEOMARKET SA": "BOX"}, "unidades": {"BOX|50|faltante": "gs"}}
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 50}], tabla)
    assert snapshot["unidades_evidencia"] == tabla


def test_build_snapshot_publica_las_coordenadas_de_sucursales():
    coords = [{"empresa": "NEOMARKET SA", "sucursal": "BOX MOG", "lat": -25.36, "lng": -57.51}]
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 1}], None, coords)
    assert snapshot["sucursales_coords"] == coords
    # Sin coordenadas la clave igual viaja, vacía (nunca ausente).
    assert generar_snapshot_panel.build_snapshot([])["sucursales_coords"] == []


def test_cargar_coordenadas_lee_el_json_del_repo(tmp_path):
    p = tmp_path / "c.json"
    p.write_text('[{"empresa": "A", "sucursal": "B", "lat": -25.1, "lng": -57.2}]', encoding="utf-8")
    assert generar_snapshot_panel.cargar_coordenadas_sucursales(str(p)) == [
        {"empresa": "A", "sucursal": "B", "lat": -25.1, "lng": -57.2}]


def test_cargar_coordenadas_no_rompe_el_snapshot_si_falta_el_archivo(tmp_path, capsys):
    """El mapa es accesorio: un archivo ausente o roto no puede costar el snapshot entero."""
    assert generar_snapshot_panel.cargar_coordenadas_sucursales(str(tmp_path / "no.json")) == []
    roto = tmp_path / "roto.json"
    roto.write_text("{no es json", encoding="utf-8")
    assert generar_snapshot_panel.cargar_coordenadas_sucursales(str(roto)) == []
    assert "[WARN]" in capsys.readouterr().out


def test_publish_snapshot_sends_post_with_bearer_token_and_json_body():
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel.publish_snapshot(
            {"instances": []}, upstash_url="https://x.upstash.io", upstash_token="tok123",
        )
    args, kwargs = mock_post.call_args
    assert args[0] == "https://x.upstash.io/set/panel:snapshot"
    assert kwargs["headers"]["Authorization"] == "Bearer tok123"
    # Comprimido: el snapshot plano (~9 MB) agotó el ancho de banda mensual de Upstash.
    assert kwargs["data"].startswith(b"gz:")
    assert descomprimir(kwargs["data"].decode("ascii")) == {"instances": []}


def test_upstash_set_comprime_el_cache_de_instancias():
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel._upstash_set(
            "panel:instances_cache", {"schema": 1, "entries": {}}, "https://x.upstash.io", "tok123",
        )
    data = mock_post.call_args.kwargs["data"]
    assert data.startswith(b"gz:")
    assert descomprimir(data.decode("ascii")) == {"schema": 1, "entries": {}}


def test_cargar_instancias_archivadas_lee_la_clave_comprimida():
    archivadas = [{"cod": 61, "start_date": "2026-07-01"}]
    with patch("generar_snapshot_panel._upstash_get", return_value=comprimir(archivadas)):
        assert generar_snapshot_panel.cargar_instancias_archivadas(2026, "u", "t") == archivadas


def test_publish_snapshot_escribe_la_version_despues_del_snapshot():
    # El auto-refresh del panel lee la version para decidir si baja el snapshot: escrita antes,
    # un panel podria ver la version nueva con el snapshot viejo todavia publicado.
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel.publish_snapshot(
            {"generated_at": "2026-10-15T12:00:00+00:00", "instances": []},
            upstash_url="https://x.upstash.io", upstash_token="tok123",
        )
    urls = [c.args[0] for c in mock_post.call_args_list]
    assert urls == [
        "https://x.upstash.io/set/panel:snapshot",
        "https://x.upstash.io/set/panel:snapshot_generated_at",
    ]
    assert mock_post.call_args_list[1].kwargs["data"] == b'"2026-10-15T12:00:00+00:00"'


def test_upstash_get_devuelve_el_campo_result():
    with patch("generar_snapshot_panel.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": '{"a": 1}'}
        mock_get.return_value.raise_for_status = lambda: None
        result = generar_snapshot_panel._upstash_get("some:key", "https://x.upstash.io", "tok123")
    mock_get.assert_called_once_with(
        "https://x.upstash.io/get/some:key", headers={"Authorization": "Bearer tok123"}
    )
    assert result == '{"a": 1}'


def test_upstash_set_envia_post_con_bearer_token_y_json():
    with patch("generar_snapshot_panel.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        generar_snapshot_panel._upstash_set("some:key", {"a": 1}, "https://x.upstash.io", "tok123")
    args, kwargs = mock_post.call_args
    assert args[0] == "https://x.upstash.io/set/some:key"
    assert kwargs["headers"]["Authorization"] == "Bearer tok123"
    assert kwargs["data"] == b'{"a": 1}'


def test_build_snapshot_ya_no_embebe_el_historico():
    """La pestaña Histórico se quitó del panel (2026-11-26): el snapshot no debe
    volver a cargar panel:historico_no_ejecutadas, que solo engordaba el JSON."""
    snapshot = generar_snapshot_panel.build_snapshot([{"cod": 1}])
    assert "historico" not in snapshot
    assert snapshot["instances"] == [{"cod": 1}]


def test_generate_no_lee_panel_historico_no_ejecutadas(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []
    claves_leidas = []

    def fake_upstash_get(key, url, token):
        claves_leidas.append(key)
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks),          patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client),          patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get),          patch("generar_snapshot_panel._upstash_set"),          patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    assert "panel:historico_no_ejecutadas" not in claves_leidas
    assert "historico" not in snapshot


def test_generate_orchestrates_excel_clickup_and_publish(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set") as mock_upstash_set, \
         patch("generar_snapshot_panel.publish_snapshot") as mock_publish:
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    mock_client.get_space_by_name.assert_called_once_with("team1", generar_snapshot_panel.CLICKUP_SPACE_NAME)
    mock_publish.assert_called_once()
    mock_upstash_set.assert_any_call(
        "panel:instances_cache",
        {"schema": generar_snapshot_panel.CACHE_SCHEMA, "entries": {}},
        "https://x.upstash.io", "tok123",
    )
    assert snapshot["instances"] == []


def test_generate_resolves_frecuencia_per_sucursal_not_globally_by_cod(monkeypatch):
    """Regresión: dos sucursales con el mismo cod pero distinta frecuencia en el
    Excel no deben pisarse entre sí (bug real detectado en Tarea 138, donde
    todas las sucursales mostraban 'Diario' aunque algunas eran 'Semanal')."""
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [
        {"empresa": "NEOMARKET SA", "cod": 138, "sucursal": "BOX ABASTO",
         "tipo": "Preventivo", "area": "CALIDAD", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 138, "sucursal": "LJ JACARANDA",
         "tipo": "Preventivo", "area": "CALIDAD", "frecuencia": "Semanal"},
    ]

    def fake_get_all_tasks(list_id, include_subtasks=False):
        return [
            {"id": f"cont_{list_id}", "name": "Tarea 138: Control de temperatura", "parent": None},
            {"id": f"sub_{list_id}", "name": "Tarea 138: Control de temperatura - 2026-07-21",
             "parent": f"cont_{list_id}", "start_date": "1784592000000"},   # 2026-07-21T00:00:00+00:00
        ]

    def fake_task_detail(task_id):
        return {
            "id": task_id, "name": "Tarea 138: Control de temperatura - 2026-07-21",
            "status": {"type": "open"}, "start_date": "1784592000000", "due_date": None,
            "date_closed": None, "custom_fields": [], "checklists": [],
        }

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [
        {"id": "l1", "name": "BOX ABASTO"},
        {"id": "l2", "name": "LJ JACARANDA"},
    ]
    mock_client.get_all_tasks.side_effect = fake_get_all_tasks
    mock_client.get_task_detail.side_effect = fake_task_detail

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    por_sucursal = {i["sucursal"]: i["frecuencia"] for i in snapshot["instances"]}
    assert por_sucursal == {"BOX ABASTO": "Diario", "LJ JACARANDA": "Semanal"}


def test_generate_resolves_frecuencia_per_sector_when_same_cod_and_sucursal(monkeypatch):
    """Regresión: Tarea 96 en NEOMARKET SA repite cod+sucursal bajo dos sectores
    (MATRIZ=Diario, ADMINISTRACION=S/necesidad) dentro de la misma lista — sin el
    sector en la clave de excel_lookup, la fila de ADMINISTRACION pisaba a la de
    MATRIZ y las instancias diarias quedaban etiquetadas S/necesidad (bug real,
    LJ JACARANDA mostraba 'sin datos' en el panel porque S/necesidad se ignora)."""
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [
        {"empresa": "NEOMARKET SA", "cod": 96, "sucursal": "LJ JACARANDA", "sector": "MATRIZ",
         "tipo": "ANÁLISIS", "area": "Operaciones", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 96, "sucursal": "LJ JACARANDA", "sector": "ADMINISTRACION",
         "tipo": "ANÁLISIS", "area": "Operaciones", "frecuencia": "S/necesidad"},
    ]

    def fake_get_all_tasks(list_id, include_subtasks=False):
        return [
            {"id": "cont_matriz", "name": "MATRIZ", "parent": None},
            {"id": "cont_admin", "name": "ADMINISTRACION", "parent": None},
            {"id": "sub_diario", "name": "Tarea 96: Confirmación de ajustes de stock - 2026-07-21",
             "parent": "cont_matriz", "start_date": "1784592000000"},
            {"id": "sub_demanda", "name": "Tarea 96: Confirmación de ajustes de stock - 2026-07-20",
             "parent": "cont_admin", "start_date": "1784505600000"},
        ]

    def fake_task_detail(task_id):
        nombre = "Tarea 96: Confirmación de ajustes de stock"
        if task_id == "sub_diario":
            return {"id": task_id, "name": f"{nombre} - 2026-07-21", "status": {"type": "open"},
                     "start_date": "1784592000000", "due_date": None, "date_closed": None,
                     "custom_fields": [], "checklists": []}
        return {"id": task_id, "name": f"{nombre} - 2026-07-20", "status": {"type": "open"},
                 "start_date": "1784505600000", "due_date": None, "date_closed": None,
                 "custom_fields": [], "checklists": []}

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "LJ JACARANDA"}]
    mock_client.get_all_tasks.side_effect = fake_get_all_tasks
    mock_client.get_task_detail.side_effect = fake_task_detail

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    por_periodo = {i["periodo"]: i["frecuencia"] for i in snapshot["instances"]}
    assert por_periodo == {"2026-07-21": "Diario", "2026-07-20": "S/necesidad"}


def _generate_env(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")


@pytest.mark.parametrize("codificar", [json.dumps, comprimir], ids=["json_plano_viejo", "comprimido"])
def test_generate_usa_el_cache_cuando_el_schema_coincide(monkeypatch, codificar):
    """Un cache con el schema vigente se reusa normalmente (no se trata como vacio), tanto
    el comprimido como el JSON plano que quedo en Upstash de antes de comprimir."""
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]

    # Nota (Task 8): un cache real siempre viene de instance_to_dict(), que
    # incluye empresa/sucursal/periodo -- se agregan aca para que la clave
    # natural que usa merge_instancias() pueda resolverse sin KeyError,
    # igual que con cualquier instancia real reusada del cache.
    cache_previo = {
        "schema": generar_snapshot_panel.CACHE_SCHEMA,
        "entries": {"sub_2026": {"date_updated": "1784090000000", "instance": {
            "empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 12,
            "periodo": "2026-07-15", "marca": "desde_cache",
        }}},
    }

    def fake_upstash_get(key, url, token):
        if key == "panel:instances_cache":
            return codificar(cache_previo)
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    mock_client.get_task_detail.assert_not_called()
    assert snapshot["instances"] == [{
        "empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 12,
        "periodo": "2026-07-15", "marca": "desde_cache",
    }]


def test_generate_ignora_cache_con_schema_desactualizado(monkeypatch):
    """Un cache con schema viejo/ausente se trata como cache miss total (refetch completo),
    nunca como si tuviera el shape actual."""
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    mock_client.get_task_detail.return_value = {
        "id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }

    # Schema viejo (0, nunca asignado) -- simula un bump de CACHE_SCHEMA.
    cache_viejo = {
        "schema": 0,
        "entries": {"sub_2026": {"date_updated": "1784090000000", "instance": {"cod": 12, "marca": "desde_cache"}}},
    }

    def fake_upstash_get(key, url, token):
        if key == "panel:instances_cache":
            return json.dumps(cache_viejo)
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    # Se refetcheo (no vino del cache): el "marca" de la instancia cacheada no aparece.
    mock_client.get_task_detail.assert_called_once_with("sub_2026")
    assert snapshot["instances"][0]["cod"] == 12
    assert "marca" not in snapshot["instances"][0]


def test_generate_persiste_el_cache_con_envelope_de_schema(monkeypatch):
    """El blob persistido en Upstash tiene la forma {"schema": N, "entries": {...}}."""
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set") as mock_upstash_set, \
         patch("generar_snapshot_panel.publish_snapshot"):
        generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    llamada_cache = next(c for c in mock_upstash_set.call_args_list
                         if c.args[0] == "panel:instances_cache")
    assert llamada_cache.args[1] == {"schema": generar_snapshot_panel.CACHE_SCHEMA, "entries": {}}


def test_generate_no_falla_si_la_persistencia_del_cache_falla(monkeypatch):
    """Finding 5: un fallo al persistir panel:instances_cache no debe tirar abajo
    el job entero -- el snapshot ya se publico con exito antes de este paso."""
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    def fake_upstash_set(key, value, url, token):
        if key == "panel:instances_cache":
            raise RuntimeError("upstash caido")

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", return_value=None), \
         patch("generar_snapshot_panel._upstash_set", side_effect=fake_upstash_set), \
         patch("generar_snapshot_panel.publish_snapshot") as mock_publish:
        # No debe levantar excepcion.
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    mock_publish.assert_called_once()
    assert snapshot["instances"] == []


def test_año_de_instancia_extrae_el_año_de_start_date():
    assert generar_snapshot_panel._año_de_instancia(
        {"start_date": "2026-07-15T03:00:00+00:00"}) == 2026


def test_año_de_instancia_devuelve_none_si_no_hay_start_date():
    assert generar_snapshot_panel._año_de_instancia({"start_date": None}) is None


def test_cargar_instancias_archivadas_filtra_por_año():
    archivadas = [
        {"cod": 1, "start_date": "2026-07-15T03:00:00+00:00"},
        {"cod": 2, "start_date": "2025-12-01T03:00:00+00:00"},
    ]
    with patch("generar_snapshot_panel._upstash_get", return_value=json.dumps(archivadas)):
        resultado = generar_snapshot_panel.cargar_instancias_archivadas(2026, "https://x.upstash.io", "tok123")
    assert resultado == [archivadas[0]]


def test_cargar_instancias_archivadas_devuelve_lista_vacia_si_no_hay_clave():
    with patch("generar_snapshot_panel._upstash_get", return_value=None):
        resultado = generar_snapshot_panel.cargar_instancias_archivadas(2026, "https://x.upstash.io", "tok123")
    assert resultado == []


def test_merge_instancias_combina_vivas_y_archivadas_sin_solapar():
    vivas = [{"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15"}]
    archivadas = [{"empresa": "A", "sucursal": "CDE", "cod": 2, "periodo": "2026-05-01"}]
    resultado = generar_snapshot_panel.merge_instancias(vivas, archivadas)
    assert resultado == vivas + archivadas


def test_merge_instancias_prefiere_la_viva_si_hay_conflicto_de_clave():
    viva = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15", "status": "ejecutado"}
    archivada_duplicada = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15", "status": "obsoleto"}
    resultado = generar_snapshot_panel.merge_instancias([viva], [archivada_duplicada])
    assert resultado == [viva]


def test_merge_instancias_no_colapsa_dos_sectores_con_el_mismo_cod_y_periodo():
    """Regresion medida el 05/09/2026, en la primera purga masiva: la clave
    natural sin sector borro 16 instancias del panel. En NEOMARKET un mismo cod
    corre en varios sectores de la misma sucursal (la contenedora es el SECTOR),
    asi que empresa+sucursal+cod+periodo NO identifica una instancia. Caso real:
    LJ MORA CUE / cod 76 / Semana 30 2026 tenia 3 sectores purgados y 1 vivo --
    la viva hacia que las 3 archivadas se descartaran por "ya esta viva"."""
    viva = {"empresa": "N", "sucursal": "LJ MORA CUE", "cod": 76,
            "periodo": "Semana 30 2026", "sector_lista": "PATIO"}
    archivadas = [
        {"empresa": "N", "sucursal": "LJ MORA CUE", "cod": 76,
         "periodo": "Semana 30 2026", "sector_lista": s}
        for s in ("COCINA", "PRODUCCION", "ADMINISTRACION")
    ]
    resultado = generar_snapshot_panel.merge_instancias([viva], archivadas)
    assert len(resultado) == 4
    assert {i["sector_lista"] for i in resultado} == {
        "PATIO", "COCINA", "PRODUCCION", "ADMINISTRACION"}


def test_merge_instancias_sigue_prefiriendo_la_viva_en_el_mismo_sector():
    viva = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15",
            "sector_lista": "CAJA", "status": "ejecutado"}
    archivada = {"empresa": "A", "sucursal": "CDE", "cod": 1, "periodo": "2026-07-15",
                 "sector_lista": "CAJA", "status": "obsoleto"}
    assert generar_snapshot_panel.merge_instancias([viva], [archivada]) == [viva]


def test_merge_instancias_con_listas_vacias():
    assert generar_snapshot_panel.merge_instancias([], []) == []


def test_registro_de_instance_to_dict_sobrevive_el_lado_lector_completo():
    """Seam test (Fix 4): prueba que el shape que instance_to_dict() produce --
    el mismo que purgar_instancias_antiguas.py's procesar_lista() persiste en
    panel:instancias_archivadas -- efectivamente sobrevive intacto al pasar por
    el lado lector completo: cargar_instancias_archivadas() (via _año_de_instancia,
    que hace datetime.fromisoformat sobre el start_date que produce
    _epoch_ms_to_iso) y merge_instancias(). No depende de purgar_instancias_antiguas.py."""
    tarea_cruda = {
        "id": "86e23vp5v",
        "name": "Tarea 61: Verificacion cierres - 2026-05-01",
        "status": {"status": "no ejecutado", "type": "done"},
        "start_date": "1777593600000",   # 2026-05-01T00:00:00+00:00
        "due_date": "1777680000000",     # 2026-05-02T00:00:00+00:00
        "date_closed": None,
        "custom_fields": [],
        "checklists": [],
    }
    excel_lookup = {("APOLO IMPORT SA", 61, "CDE", ""): {"frecuencia": "Diario"}}
    registro = instance_to_dict(tarea_cruda, "APOLO IMPORT SA", "CDE", "", excel_lookup)
    registro["archivado_en"] = "2026-08-05T00:00:00+00:00"
    registro["schema"] = generar_snapshot_panel.CACHE_SCHEMA

    with patch("generar_snapshot_panel._upstash_get", return_value=json.dumps([registro])):
        archivadas_2026 = generar_snapshot_panel.cargar_instancias_archivadas(
            2026, "https://x.upstash.io", "tok123")
    assert archivadas_2026 == [registro]

    with patch("generar_snapshot_panel._upstash_get", return_value=json.dumps([registro])):
        archivadas_2025 = generar_snapshot_panel.cargar_instancias_archivadas(
            2025, "https://x.upstash.io", "tok123")
    assert archivadas_2025 == []

    merged = generar_snapshot_panel.merge_instancias([], archivadas_2026)
    assert merged == [registro]


def test_extraer_task_id_de_url_clickup():
    assert generar_snapshot_panel._extraer_task_id("https://app.clickup.com/t/86e2kk0y8") == "86e2kk0y8"


def test_extraer_task_id_de_url_clickup_con_slash_final():
    assert generar_snapshot_panel._extraer_task_id("https://app.clickup.com/t/86e2kk0y8/") == "86e2kk0y8"


def test_extraer_task_id_id_crudo_sin_url():
    assert generar_snapshot_panel._extraer_task_id("86e2kk0y8") == "86e2kk0y8"


def test_extraer_task_id_recorta_espacios():
    assert generar_snapshot_panel._extraer_task_id("  86e2kk0y8  ") == "86e2kk0y8"


def test_generate_forzar_ignora_cache_para_esa_tarea_puntual(monkeypatch):
    """Fin a fin: --forzar con la URL de la tarea hace que generate() la refetchee
    aunque el cache tenga su date_updated exacto, y republique el snapshot con el
    dato corregido -- sin afectar el resto de las tareas cacheadas."""
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE", "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "date_updated": "1784090000000"},
    ]
    mock_client.get_task_detail.return_value = {
        "id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
        "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [
            {"name": "CRITERIOS", "items": [{"name": "Sobrante — Evidencia: 42", "resolved": True}]},
        ],
    }

    cache_previo = {
        "schema": generar_snapshot_panel.CACHE_SCHEMA,
        "entries": {"sub_2026": {"date_updated": "1784090000000", "instance": {
            "empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 12,
            "periodo": "2026-07-15", "criterios": [{"criterio": "Sobrante Minimo— Evidencia: 42",
                                                     "resuelto": True, "evidencia": None}],
        }}},
    }

    def fake_upstash_get(key, url, token):
        if key == "panel:instances_cache":
            return json.dumps(cache_previo)
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate(
            "dummy.xlsx", año=2026, forzar=["https://app.clickup.com/t/sub_2026"],
        )

    mock_client.get_task_detail.assert_called_once_with("sub_2026")
    assert len(snapshot["instances"]) == 1
    assert snapshot["instances"][0]["criterios"] == [
        {"criterio": "Sobrante", "resuelto": True, "evidencia": 42},
    ]


def test_generate_mezcla_instancias_archivadas_con_las_vivas(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")

    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE",
                     "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []

    archivada = {"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 61,
                 "periodo": "2026-05-01", "start_date": "2026-05-01T03:00:00+00:00"}

    def fake_upstash_get(key, url, token):
        if key == "panel:instancias_archivadas":
            return json.dumps([archivada])
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set"), \
         patch("generar_snapshot_panel.publish_snapshot"):
        snapshot = generar_snapshot_panel.generate("dummy.xlsx", año=2026)

    assert archivada in snapshot["instances"]


# --- Revisión diaria de calidad -------------------------------------------------
#
# ClickUp no bombea date_updated cuando se edita solo un ítem de checklist de una
# tarea ya cerrada, así que el cache incremental sirve el dato viejo para siempre
# (medido el 05/09/2026: 1957 de 2585 instancias cerradas tienen date_updated ==
# date_closed, o sea que toda corrección posterior les es invisible). --forzar
# arregla el caso puntual pero hay que saber cuál forzar. Esto lo hace solo.



def _inst_calidad(**over):
    base = {"status_type": "closed", "resultado": "SIN ANOMALÍAS", "criterios": [],
            "due_date": "2026-09-01T23:59:59+00:00"}
    base.update(over)
    return base


def _tildado(evidencia=7):
    return {"criterio": "Incumplimiento", "resuelto": True, "evidencia": evidencia}


def test_necesita_revision_declara_sin_anomalias_con_criterio_tildado():
    inst = _inst_calidad(resultado="SIN ANOMALÍAS", criterios=[_tildado()])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_no_marca_la_cerrada_coherente():
    inst = _inst_calidad(resultado="SIN ANOMALÍAS",
                         criterios=[{"criterio": "X", "resuelto": False, "evidencia": 0}])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is False


SIN_ANOMALIAS_TILDADO = {"criterio": "Sin anomalías", "resuelto": True, "evidencia": None}


def test_necesita_revision_sin_anomalias_con_su_propio_criterio_tildado_esta_bien():
    """En ClickUp, una tarea SIN ANOMALIAS se cierra tildando justamente el criterio
    "Sin anomalias": es la carga correcta, no una contradiccion. inconsistenciasDeCarga
    (metrics.js) ya lo excluye con CRITERIO_SIN_ANOMALIAS; contarlo aca metia ~760
    tareas sanas en el barrido diario (medido 2026-12-05: 895 -> 136 en 45 dias)."""
    inst = _inst_calidad(resultado="SIN ANOMALÍAS", criterios=[
        SIN_ANOMALIAS_TILDADO, {"criterio": "Diferencia", "resuelto": False, "evidencia": 0}])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is False


def test_necesita_revision_sin_anomalias_tildado_junto_a_otro_criterio_tildado():
    """El caso que si es contradiccion: ademas de "Sin anomalias" hay un criterio real tildado."""
    inst = _inst_calidad(resultado="SIN ANOMALÍAS", criterios=[SIN_ANOMALIAS_TILDADO, _tildado()])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_con_anomalias_tildando_solo_sin_anomalias():
    """Igual que metrics.js: tildar solo "Sin anomalias" no alcanza para declarar CON ANOMALIAS."""
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[SIN_ANOMALIAS_TILDADO])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_con_anomalias_no_exige_evidencia_a_sin_anomalias():
    """"Sin anomalias" nace sin sufijo de evidencia (evidencia None): no es un faltante."""
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[SIN_ANOMALIAS_TILDADO, _tildado(evidencia=5)])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is False


def test_necesita_revision_declara_con_anomalias_sin_ningun_criterio_tildado():
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[
        {"criterio": "X", "resuelto": False, "evidencia": None}])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_no_marca_la_anomalia_bien_cargada():
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[_tildado(evidencia=42)])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is False


def test_necesita_revision_anomalia_con_criterio_tildado_y_evidencia_en_cero():
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[_tildado(evidencia=0)])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_anomalia_con_criterio_tildado_y_evidencia_ausente():
    inst = _inst_calidad(resultado="CON ANOMALÍAS", criterios=[_tildado(evidencia=None)])
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_cerrada_sin_resultado_cargado():
    assert generar_snapshot_panel.necesita_revision_de_calidad(_inst_calidad(resultado="")) is True


def test_necesita_revision_ignora_las_que_no_estan_cerradas():
    """Una NO EJECUTADO (type done) no tiene RESULTADO por definición y una abierta
    todavía no tiene por qué tenerlo -- misma regla que inconsistenciasDeCarga en
    metrics.js, que solo mira status_type "closed"."""
    for tipo in ("open", "done", "custom"):
        inst = _inst_calidad(status_type=tipo, resultado="", criterios=[_tildado()])
        assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is False


def test_ids_a_revisar_toma_del_cache_las_candidatas_recientes():
    cache = {
        "t_mala": {"date_updated": "1", "instance": _inst_calidad(criterios=[_tildado()])},
        "t_buena": {"date_updated": "1", "instance": _inst_calidad()},
    }
    ids = generar_snapshot_panel.ids_a_revisar_por_calidad(cache)
    assert ids == {"t_mala"}


def test_ids_a_revisar_toma_tambien_lo_vencido_hace_meses():
    """Sin ventana de tiempo: una correccion en ClickUp puede llegar en cualquier
    momento. Caso real 2026-12-05: la Tarea 158 de CASAGRANDE SA de Septiembre 2026
    (vencida el 30/09) se destildo en ClickUp despues de los 45 dias que miraba el
    barrido, y el panel la seguia marcando en Calidad. La ventana solo existia para
    contener el costo que inflaba "Sin anomalias" contado como tildado (ver el test
    de abajo); sin ese ruido el año entero sale mas barato que la ventana vieja."""
    cache = {"t_vieja": {"date_updated": "1", "instance": _inst_calidad(
        due_date="2026-04-01T23:59:59+00:00", criterios=[_tildado()])}}
    assert generar_snapshot_panel.ids_a_revisar_por_calidad(cache) == {"t_vieja"}


def test_ids_a_revisar_toma_la_sin_ninguna_fecha():
    """Sin ventana, las S/necesidad (sin due_date) y una entrada sin fechas entran
    igual que las demas: el barrido ya no depende de ninguna fecha."""
    cache = {
        "t_sin_due": {"date_updated": "1", "instance": _inst_calidad(
            due_date=None, start_date="2026-09-01T00:00:00+00:00", criterios=[_tildado()])},
        "t_sin_fecha": {"date_updated": "1", "instance": _inst_calidad(
            due_date=None, criterios=[_tildado()])},
    }
    assert generar_snapshot_panel.ids_a_revisar_por_calidad(cache) == {"t_sin_due", "t_sin_fecha"}


def test_ids_a_revisar_con_cache_vacio():
    assert generar_snapshot_panel.ids_a_revisar_por_calidad({}) == set()


# --- evidencia_atipica: el gemelo Python del detector de Calidad -------------------------
# Un valor imposible (ej. 462 mil millones de Gs en un Sobrante) se excluye de los totales de
# la vista Magnitud y se lista en Calidad. Cuando alguien lo corrige en ClickUp sobre una tarea
# cerrada, date_updated no se mueve: sin refetch el panel lo seguiria mostrando para siempre.

def _atipica(**over):
    # NEOMARKET SA -> grupo BOX; cod 50 Faltante -> gs (unidades_evidencia.py).
    base = {"empresa": "NEOMARKET SA", "cod": 50, "resultado": "CON ANOMALÍAS", "criterios": [
        {"criterio": "Faltante", "resuelto": True, "evidencia": 20_000_000_000}]}
    return _inst_calidad(**{**base, **over})


def test_necesita_revision_evidencia_por_encima_del_tope():
    assert generar_snapshot_panel.necesita_revision_de_calidad(_atipica()) is True


def test_necesita_revision_evidencia_atipica_tambien_en_tareas_abiertas():
    """Magnitud excluye el valor cualquiera sea el estado, y Calidad lo lista igual
    (inconsistenciasDeCarga en metrics.js): el refetch tiene que cubrir lo mismo."""
    inst = _atipica(status_type="open", resultado="")
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst) is True


def test_necesita_revision_evidencia_atipica_por_mediana():
    inst = _inst_calidad(empresa="NEOMARKET SA", cod=50, resultado="CON ANOMALÍAS", criterios=[
        {"criterio": "Incumplimiento de procedimientos", "resuelto": True, "evidencia": 5000}])
    medianas = {(50, "incumplimiento de procedimientos", "cantidad"): 1}
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst, medianas) is True
    assert generar_snapshot_panel.necesita_revision_de_calidad(inst, {}) is False


def test_ids_a_revisar_toma_la_evidencia_atipica_vieja():
    """Son 3 instancias en todo el año (2026-12-04), y las conocidas (Tareas 10, 61, 128)
    son de septiembre y octubre: acotarlas por fecha dejaria la correccion invisible."""
    cache = {"t_vieja": {"date_updated": "1", "instance": _atipica(due_date="2026-04-01T23:59:59+00:00")}}
    assert generar_snapshot_panel.ids_a_revisar_por_calidad(cache) == {"t_vieja"}


def test_ids_a_revisar_calcula_las_medianas_sobre_todo_el_cache():
    def inc(ev, due="2026-04-01T23:59:59+00:00"):
        return _inst_calidad(empresa="NEOMARKET SA", cod=50, resultado="CON ANOMALÍAS", due_date=due,
                             criterios=[{"criterio": "Incumplimiento de procedimientos",
                                         "resuelto": True, "evidencia": ev}])
    cache = {f"t{i}": {"date_updated": "1", "instance": inc(ev)} for i, ev in enumerate([1, 1, 2, 1, 3])}
    cache["t_rara"] = {"date_updated": "1", "instance": inc(5000)}
    assert generar_snapshot_panel.ids_a_revisar_por_calidad(cache) == {"t_rara"}


def _generate_con_cache_de_calidad(monkeypatch, marca_previa):
    _generate_env(monkeypatch)
    excel_tasks = [{"empresa": "APOLO IMPORT SA", "cod": 12, "sucursal": "CDE",
                    "area": "TESORERÍA", "frecuencia": "Diario"}]
    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = []
    hoy = datetime.now(generar_snapshot_panel.PARAGUAY_TZ).date().isoformat()
    ayer = "2020-01-01"
    cache_previo = {
        "schema": generar_snapshot_panel.CACHE_SCHEMA,
        "entries": {"t_mala": {"date_updated": "1", "instance": _inst_calidad(
            due_date=datetime.now(timezone.utc).isoformat(), criterios=[_tildado()])}},
    }

    def fake_upstash_get(key, url, token):
        if key == "panel:instances_cache":
            return json.dumps(cache_previo)
        if key == generar_snapshot_panel.REVISION_CALIDAD_KEY:
            # _upstash_set serializa con json.dumps, asi que la marca vuelve entrecomillada.
            return json.dumps(hoy) if marca_previa == "hoy" else json.dumps(ayer)
        return None

    with patch("generar_snapshot_panel.parse_excel", return_value=excel_tasks), \
         patch("generar_snapshot_panel.ClickUpClient", return_value=mock_client), \
         patch("generar_snapshot_panel._upstash_get", side_effect=fake_upstash_get), \
         patch("generar_snapshot_panel._upstash_set") as mock_set, \
         patch("generar_snapshot_panel.fetch_instances", return_value=[]) as mock_fetch, \
         patch("generar_snapshot_panel.publish_snapshot"):
        generar_snapshot_panel.generate("dummy.xlsx", año=2026)
    return mock_fetch, mock_set, hoy


def test_generate_refresca_las_candidatas_de_calidad_una_vez_por_dia(monkeypatch):
    mock_fetch, mock_set, hoy = _generate_con_cache_de_calidad(monkeypatch, marca_previa="vieja")
    assert mock_fetch.call_args.kwargs["forzar_ids"] == {"t_mala"}
    claves = [c.args[0] for c in mock_set.call_args_list]
    assert generar_snapshot_panel.REVISION_CALIDAD_KEY in claves
    marca = next(c.args[1] for c in mock_set.call_args_list
                 if c.args[0] == generar_snapshot_panel.REVISION_CALIDAD_KEY)
    assert marca == hoy


def test_generate_no_repite_el_barrido_en_los_slots_siguientes_del_mismo_dia(monkeypatch):
    """Son 6 corridas por día: sin la marca, el barrido costaría 6 veces su precio."""
    mock_fetch, mock_set, _ = _generate_con_cache_de_calidad(monkeypatch, marca_previa="hoy")
    assert mock_fetch.call_args.kwargs["forzar_ids"] == set()
    assert generar_snapshot_panel.REVISION_CALIDAD_KEY not in [c.args[0] for c in mock_set.call_args_list]


def test_fetch_instances_resuelve_sector_de_contenedora_archivada():
    """Una subtarea viva cuyo padre fue archivado desde la UI no aparece en
    get_all_tasks como contenedora, y sin esto su sector queda "" -> el panel la
    descartaba en silencio (13 instancias de CAMARAS/BOX MARIANO, 2026-09-02)."""
    client = _mock_client_basico()
    client.get_all_tasks.return_value = [
        {"id": "cont_vivo", "name": "Tarea 12: Arqueo de caja", "parent": None},
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_archivado", "start_date": "1784084400000"},
    ]
    client.get_archived_tasks.return_value = [
        {"id": "cont_archivado", "name": "Tarea 12: Arqueo de caja", "parent": None},
    ]

    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                             mapa=_mapa_fixture(), space_id="s1")

    assert len(result) == 1
    assert result[0]["sector_lista"] == "Tarea 12: Arqueo de caja"


def test_fetch_instances_incluye_subtareas_archivadas_desde_la_ui():
    """Archivar una subtarea desde la UI de ClickUp no debe sacarla del panel.
    Caso real (2026-12-10, BOX MOG): alguien archivo a mano 170 subtareas (104 NO
    EJECUTADO de octubre) y el panel mostraba octubre con 23 esperadas y 100%,
    porque get_all_tasks no devuelve archivadas."""
    client = _mock_client_basico()
    client.get_archived_tasks_in_space.return_value = [
        {"id": "sub_archivada", "name": "Tarea 12: Arqueo de caja - 2026-07-16",
         "parent": "cont_1", "start_date": "1784170800000", "list": {"id": "l1"}},
        {"id": "de_otra_lista", "name": "Tarea 12: Arqueo de caja - 2026-07-17",
         "parent": "cont_x", "start_date": "1784257200000", "list": {"id": "l_otra"}},
    ]

    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                             mapa=_mapa_fixture(), space_id="s1", team_id="t1")

    pedidas = {c.args[0] for c in client.get_task_detail.call_args_list}
    assert pedidas == {"sub_2026", "sub_archivada"}
    assert len(result) == 2
    assert all(r["sector_lista"] == "Tarea 12: Arqueo de caja" for r in result)


def test_fetch_instances_pide_archivadas_una_sola_vez_para_todo_el_space():
    """Un solo request para el Space, nunca uno por List: la corrida ya va al tope
    de 100 req/min de ClickUp y 54 requests mas eran ~30s de cuota por corrida de
    Actions. La misma respuesta resuelve las contenedoras archivadas, asi que
    container_names_for_list no repite el pedido por lista."""
    client = _mock_client_basico()
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}, {"id": "l2", "name": "CDE"}]
    client.get_all_tasks.return_value = [
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_archivado", "start_date": "1784084400000"},
    ]
    client.get_archived_tasks_in_space.return_value = [
        {"id": "cont_archivado", "name": "Tarea 12: Arqueo de caja", "parent": None,
         "list": {"id": "l1"}},
    ]

    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                             mapa=_mapa_fixture(), space_id="s1", team_id="t1")

    client.get_archived_tasks_in_space.assert_called_once_with("t1", "s1")
    assert result[0]["sector_lista"] == "Tarea 12: Arqueo de caja"


def test_fetch_instances_no_duplica_una_tarea_que_viene_en_vivas_y_archivadas():
    client = _mock_client_basico()
    client.get_archived_tasks_in_space.return_value = [
        {"id": "sub_2026", "name": "Tarea 12: Arqueo de caja - 2026-07-15",
         "parent": "cont_1", "start_date": "1784084400000", "list": {"id": "l1"}},
    ]
    result = fetch_instances(client, excel_lookup=_excel_lookup_fixture(), año=2026,
                             mapa=_mapa_fixture(), space_id="s1", team_id="t1")
    assert len(result) == 1


def test_generate_pasa_team_id_a_fetch_instances(monkeypatch):
    """Sin team_id, fetch_instances no pide las archivadas y vuelven a desaparecer
    del panel sin ningun error."""
    mock_fetch, _, _ = _generate_con_cache_de_calidad(monkeypatch, marca_previa="hoy")
    assert mock_fetch.call_args.kwargs["team_id"]


def test_evidencia_a_numero_ilegible_es_none_y_no_revienta():
    """Un valor de evidencia que no queda numerico tras _normalizar_evidencia no
    debe costar la instancia completa. Caso real (2026-09-08, Tarea 128 de BOX
    LUQUE, Agosto 2026): el auditor cargo dos numeros en el mismo campo,
    "Faltante — Evidencia:-745.604 - Ajuste:133426", que se normaliza a
    "745,604-133426" -> float() reventaba -> instance_to_dict propagaba el error
    -> _fetch_one la descartaba tras 3 reintentos y la instancia desaparecia del
    panel en TODAS las corridas futuras (el fallo es determinista). Degradar a
    None la deja visible y, si el criterio esta tildado y la tarea declara CON
    ANOMALIAS, la pestaña Calidad la marca como anomalia_sin_evidencia."""
    from generar_snapshot_panel import _evidencia_a_numero
    assert _evidencia_a_numero("745,604-133426") is None
    assert _evidencia_a_numero("-") is None
    assert _evidencia_a_numero("1.2.3") is None
    # los casos validos siguen igual
    assert _evidencia_a_numero("27,52") == 27.52
    assert _evidencia_a_numero("5400") == 5400
    assert _evidencia_a_numero(None) is None


def test_checklist_criterios_no_descarta_la_instancia_por_evidencia_ilegible():
    task = {"checklists": [{"name": "CRITERIOS", "items": [
        {"name": "Faltante — Evidencia:-745.604 - Ajuste:133426", "resolved": True},
        {"name": "Sobrante — Evidencia: 3", "resolved": False},
    ]}]}
    result = checklist_criterios(task)
    assert result[0] == {"criterio": "Faltante", "resuelto": True, "evidencia": None}
    assert result[1]["evidencia"] == 3


def _mapa_fixture():
    """Mapa de ubicaciones equivalente al viejo set {"APOLO IMPORT SA"}: layout
    clásico, Folder = empresa y List = sucursal."""
    return {("APOLO IMPORT SA", "CDE"): ("APOLO IMPORT SA", "CDE")}


def test_fetch_instances_traduce_el_folder_agrupado_a_empresa_y_sucursal():
    """Una instancia que vive en PATRIMONIALES/BETANZOS SA tiene que salir del
    snapshot como empresa=BETANZOS SA, sucursal=MATRIZ: el panel, el histórico y
    las claves naturales no se enteran de que ClickUp la archiva agrupada."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "fp", "name": "PATRIMONIALES"}]
    client.get_lists.return_value = [{"id": "lb", "name": "BETANZOS SA"}]
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Finanzas", "parent": None},
        {"id": "sub_1", "name": "Tarea 2: Conciliación - Agosto 2026",
         "parent": "cont_1", "start_date": "1784084400000"},
    ]
    client.get_task_detail.return_value = {
        "id": "sub_1", "name": "Tarea 2: Conciliación - Agosto 2026",
        "status": {"type": "open"}, "start_date": "1784084400000", "due_date": None,
        "date_closed": None, "custom_fields": [], "checklists": [],
    }
    mapa = {("BETANZOS SA", "MATRIZ"): ("PATRIMONIALES", "BETANZOS SA")}
    excel_lookup = {("BETANZOS SA", 2, "MATRIZ", "Finanzas"):
                    {"tipo": "Preventivo", "area": "PATRIMONIALES", "frecuencia": "Mensual"}}

    result = fetch_instances(client, excel_lookup=excel_lookup, año=2026,
                             mapa=mapa, space_id="s1")

    assert len(result) == 1
    assert result[0]["empresa"] == "BETANZOS SA"
    assert result[0]["sucursal"] == "MATRIZ"
    assert result[0]["sector_lista"] == "Finanzas"


def test_fetch_instances_saltea_la_lista_hermana_que_no_esta_en_el_mapa(capsys):
    """Bajo un folder agrupado conviven listas de varias empresas. Una lista que
    el mapa no reconoce se saltea sola, sin contaminar a las demas del folder."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "fp", "name": "PATRIMONIALES"}]
    client.get_lists.return_value = [
        {"id": "lb", "name": "BETANZOS SA"},
        {"id": "lx", "name": "SINERGIS SA"},
    ]
    client.get_all_tasks.return_value = []
    mapa = {("BETANZOS SA", "MATRIZ"): ("PATRIMONIALES", "BETANZOS SA")}

    fetch_instances(client, excel_lookup={}, año=2026, mapa=mapa, space_id="s1")

    client.get_all_tasks.assert_called_once_with("lb", include_subtasks=True)
    assert "SINERGIS SA" in capsys.readouterr().out


def test_criterio_sin_anomalias_es_el_mismo_literal_que_metrics_js():
    """El barrido excluye "Sin anomalias" con comparacion exacta, igual que
    inconsistenciasDeCarga. Si los literales se separan, el gemelo Python podria
    excluir algo que el panel si marca y dejar de ser un superconjunto."""
    from pathlib import Path
    js = (Path(__file__).resolve().parent.parent / "panel" / "js" / "metrics.js").read_text(encoding="utf-8")
    assert f'const CRITERIO_SIN_ANOMALIAS = "{generar_snapshot_panel.CRITERIO_SIN_ANOMALIAS}";' in js
