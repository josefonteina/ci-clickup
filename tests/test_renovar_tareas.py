from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest
import requests

from renovar_tareas import checklist_item_text, _es_sin_anomalias, _group_by_list, folder_name_for, container_name_for, get_or_create_container, CUSTOM_FIELDS_DEF, RESULTADO_FIELD_NAME, build_custom_field_values, period_label, generate_periods, _crear_tarea, _run_bajo_demanda, run, AREA_COMO_FOLDER, mapa_ubicaciones, list_name_for, resolver_ubicacion, folders_conocidos, verificar_sin_subfolders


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


def _fila(empresa, sucursal, area, cod=1):
    """Fila mínima de Excel: mapa_ubicaciones solo mira empresa/sucursal/area."""
    return {"empresa": empresa, "sucursal": sucursal, "area": area, "cod": cod,
            "nombre": "X", "sector": "", "frecuencia": "Mensual",
            "correos": [], "criterios": []}


EXCEL_MIXTO = [
    _fila("NEOMARKET SA", "BOX LUQUE", "Finanzas"),
    _fila("NEOMARKET SA", "BOX ARATIRI", "Inventarios"),
    _fila("BETANZOS SA", "MATRIZ", "PATRIMONIALES"),
    _fila("COTA SA", "MATRIZ", "PATRIMONIALES"),
]


def test_folder_name_for_is_empresa_name_directly():
    mapa = mapa_ubicaciones([_fila("NEOMARKET SA", "BOX LUQUE", "Finanzas"),
                             _fila("APOLO IMPORT SA", "CDE", "Inventarios")])
    assert folder_name_for(mapa, "NEOMARKET SA") == "NEOMARKET SA"
    assert folder_name_for(mapa, "APOLO IMPORT SA") == "APOLO IMPORT SA"


def test_mapa_ubicaciones_empresa_normal_conserva_folder_empresa_y_lista_sucursal():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert mapa[("NEOMARKET SA", "BOX LUQUE")] == ("NEOMARKET SA", "BOX LUQUE")
    assert mapa[("NEOMARKET SA", "BOX ARATIRI")] == ("NEOMARKET SA", "BOX ARATIRI")


def test_mapa_ubicaciones_empresa_patrimonial_va_a_folder_unico_con_lista_empresa():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert mapa[("BETANZOS SA", "MATRIZ")] == (AREA_COMO_FOLDER, "BETANZOS SA")
    assert mapa[("COTA SA", "MATRIZ")] == (AREA_COMO_FOLDER, "COTA SA")


def test_mapa_ubicaciones_ignora_mayusculas_y_espacios_del_area():
    mapa = mapa_ubicaciones([_fila("TIEAGRI SA", "MATRIZ", "  patrimoniales ")])
    assert mapa[("TIEAGRI SA", "MATRIZ")] == (AREA_COMO_FOLDER, "TIEAGRI SA")


def test_mapa_ubicaciones_empresa_con_areas_mezcladas_es_error():
    # Una empresa vive en un solo Folder: si el Excel no lo dice sin ambigüedad
    # es un error de carga que hay que ver, no absorber.
    mezcla = [_fila("COTA SA", "MATRIZ", "PATRIMONIALES"),
              _fila("COTA SA", "MATRIZ", "Finanzas", cod=2)]
    with pytest.raises(ValueError, match="COTA SA"):
        mapa_ubicaciones(mezcla)


def test_resolver_ubicacion_invierte_los_dos_layouts():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert resolver_ubicacion(mapa, "NEOMARKET SA", "BOX LUQUE") == ("NEOMARKET SA", "BOX LUQUE")
    assert resolver_ubicacion(mapa, AREA_COMO_FOLDER, "BETANZOS SA") == ("BETANZOS SA", "MATRIZ")


def test_resolver_ubicacion_par_desconocido_es_none():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert resolver_ubicacion(mapa, "GERENCIA", "Pendientes") is None
    # El folder existe pero esa lista no es de ninguna empresa del Excel.
    assert resolver_ubicacion(mapa, AREA_COMO_FOLDER, "SINERGIS SA") is None


def test_folders_conocidos_son_los_folders_que_el_excel_pide():
    assert folders_conocidos(mapa_ubicaciones(EXCEL_MIXTO)) == {"NEOMARKET SA", AREA_COMO_FOLDER}


# GET /space/{id}/folder devuelve los Subfolders en la misma lista plana que los
# Folders, con `parent_folder`. Folders reales del Space al 2026-09-28 (ninguno
# es Subfolder todavía).
FOLDERS_SPACE = [
    {"id": "f_ger", "name": "GERENCIA"},
    {"id": "f_neo", "name": "NEOMARKET SA"},
    {"id": "f_pat", "name": AREA_COMO_FOLDER},
]


def test_verificar_sin_subfolders_acepta_el_space_sin_subfolders():
    verificar_sin_subfolders(FOLDERS_SPACE, mapa_ubicaciones(EXCEL_MIXTO))


def test_verificar_sin_subfolders_rechaza_subfolder_dentro_de_folder_del_sistema():
    # Si alguien arma un Subfolder "BOX" en NEOMARKET y le mete las Lists de las
    # sucursales BOX, el cron deja de verlas y crea Lists nuevas vacías.
    folders = FOLDERS_SPACE + [{"id": "f_box", "name": "BOX", "parent_folder": "f_neo"}]
    with pytest.raises(ValueError, match="'BOX'"):
        verificar_sin_subfolders(folders, mapa_ubicaciones(EXCEL_MIXTO))


def test_verificar_sin_subfolders_rechaza_subfolder_con_nombre_de_folder_del_sistema():
    # Un Subfolder bajo GERENCIA llamado como una empresa se confundiría con su
    # Folder real en cualquier búsqueda por nombre.
    folders = FOLDERS_SPACE + [{"id": "f_x", "name": "NEOMARKET SA", "parent_folder": "f_ger"}]
    with pytest.raises(ValueError, match="NEOMARKET SA"):
        verificar_sin_subfolders(folders, mapa_ubicaciones(EXCEL_MIXTO))


def test_verificar_sin_subfolders_ignora_subfolders_de_folders_ajenos():
    folders = FOLDERS_SPACE + [{"id": "f_x", "name": "Reuniones", "parent_folder": "f_ger"}]
    verificar_sin_subfolders(folders, mapa_ubicaciones(EXCEL_MIXTO))


def test_folder_y_list_name_for_leen_el_mapa():
    mapa = mapa_ubicaciones(EXCEL_MIXTO)
    assert folder_name_for(mapa, "BETANZOS SA") == AREA_COMO_FOLDER
    assert list_name_for(mapa, "BETANZOS SA", "MATRIZ") == "BETANZOS SA"
    assert folder_name_for(mapa, "NEOMARKET SA") == "NEOMARKET SA"
    assert list_name_for(mapa, "NEOMARKET SA", "BOX LUQUE") == "BOX LUQUE"


def test_empresa_fuera_del_mapa_cae_al_layout_clasico():
    # Fallback deliberado: sin este, agregar el mapa rompería cualquier call site
    # que reciba una empresa que el Excel no declara.
    assert folder_name_for({}, "APOLO IMPORT SA") == "APOLO IMPORT SA"
    assert list_name_for({}, "APOLO IMPORT SA", "CDE") == "CDE"


def test_container_name_for_with_sector_is_sector_name():
    group = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "sector": "SALA VENTA"},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "sector": "SALA VENTA"},
    ]
    assert container_name_for(group) == "SALA VENTA"


def test_container_name_for_without_sector_is_tarea_label():
    group = [{"cod": 51, "nombre": "Verificación de Arqueos de Tesoreria", "sector": ""}]
    assert container_name_for(group) == "Tarea 51: Verificación de Arqueos de Tesoreria"


def test_get_or_create_container_reuses_existing_by_name():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "existing_container", "name": "TESORERIA"},
        {"id": "other_container", "name": "LINEA DE CAJA"},
    ]
    container_id = get_or_create_container(client, "list_xyz", "TESORERIA")
    assert container_id == "existing_container"
    client.create_task.assert_not_called()


def test_get_or_create_container_creates_when_not_found():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    client.create_task.return_value = "new_container"

    container_id = get_or_create_container(client, "list_xyz", "TESORERIA")

    assert container_id == "new_container"
    client.create_task.assert_called_once()
    kwargs = client.create_task.call_args.kwargs
    assert kwargs["list_id"] == "list_xyz"
    assert kwargs["name"] == "TESORERIA"
    assert kwargs["assignee_ids"] == []
    assert kwargs["due_ms"] is None


def test_checklist_item_text_appends_evidencia_suffix():
    assert checklist_item_text("Sobrante") == "Sobrante — Evidencia: 0"


def test_checklist_item_text_sin_anomalias_has_no_suffix():
    assert checklist_item_text("Sin anomalías") == "Sin anomalías"


def test_checklist_item_text_sin_anomalias_case_insensitive_no_suffix():
    assert checklist_item_text("SIN ANOMALÍAS") == "SIN ANOMALÍAS"


def test_custom_fields_def_and_resultado_use_numbered_names():
    assert [name for name, _ in CUSTOM_FIELDS_DEF] == [
        "4 TIPO DE TAREA", "1 AREA DE CONTROL", "2 COD. TAREA", "3 FRECUENCIA", "6 COMENTARIOS",
    ]
    assert RESULTADO_FIELD_NAME == "5 RESULTADO"


def test_build_custom_field_values_uses_numbered_field_names():
    task = {"tipo": "CAMPO", "area": "Finanzas", "cod": 55, "frecuencia": "Semanal"}
    field_ids = {
        "4 TIPO DE TAREA": "id_tipo",
        "1 AREA DE CONTROL": "id_area",
        "2 COD. TAREA": "id_cod",
        "3 FRECUENCIA": "id_frecuencia",
    }
    result = build_custom_field_values(task, field_ids)
    assert result == [
        {"id": "id_tipo", "value": "CAMPO"},
        {"id": "id_area", "value": "Finanzas"},
        {"id": "id_cod", "value": 55},
        {"id": "id_frecuencia", "value": "Semanal"},
    ]


def test_period_label_trimestral_q1():
    assert period_label("Trimestral", datetime(2026, 2, 15, tzinfo=timezone.utc)) == "1er Trimestre 2026"


def test_period_label_trimestral_q2():
    assert period_label("Trimestral", datetime(2026, 5, 1, tzinfo=timezone.utc)) == "2do Trimestre 2026"


def test_period_label_trimestral_q3():
    assert period_label("Trimestral", datetime(2026, 8, 20, tzinfo=timezone.utc)) == "3er Trimestre 2026"


def test_period_label_trimestral_q4():
    assert period_label("Trimestral", datetime(2026, 11, 30, tzinfo=timezone.utc)) == "4to Trimestre 2026"


def test_period_label_cuatrimestral_c1():
    assert period_label("Cuatrimestral", datetime(2026, 2, 15, tzinfo=timezone.utc)) == "1er Cuatrimestre 2026"


def test_period_label_cuatrimestral_c2():
    assert period_label("Cuatrimestral", datetime(2026, 6, 1, tzinfo=timezone.utc)) == "2do Cuatrimestre 2026"


def test_period_label_cuatrimestral_c3():
    assert period_label("Cuatrimestral", datetime(2026, 11, 30, tzinfo=timezone.utc)) == "3er Cuatrimestre 2026"


def test_period_label_anual():
    assert period_label("Anual", datetime(2026, 6, 1, tzinfo=timezone.utc)) == "Año 2026"


def test_generate_periods_trimestral_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Trimestral", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 3, 31, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 4, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 7, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 9, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 10, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_trimestral_partial_overlap_keeps_active_quarter():
    desde = datetime(2026, 5, 15, tzinfo=timezone.utc)
    until = datetime(2026, 5, 15, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Trimestral", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 4, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_cuatrimestral_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Cuatrimestral", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 4, 30, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 5, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 8, 31, 23, 59, 59, tzinfo=timezone.utc)),
        (datetime(2026, 9, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_cuatrimestral_partial_overlap_keeps_active_cuatrimestre():
    desde = datetime(2026, 6, 15, tzinfo=timezone.utc)
    until = datetime(2026, 6, 15, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Cuatrimestral", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 5, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 8, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_anual_full_year():
    until = datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Anual", 2026, until)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_generate_periods_anual_partial_overlap_keeps_year():
    desde = datetime(2026, 6, 1, tzinfo=timezone.utc)
    until = datetime(2026, 6, 1, 23, 59, 59, tzinfo=timezone.utc)
    periods = generate_periods("Anual", 2026, until, desde=desde)
    assert periods == [
        (datetime(2026, 1, 1, 0, 0, 0, tzinfo=timezone.utc),
         datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
    ]


def test_crear_tarea_success_calls_checklist_and_watchers():
    t = {"criterios": ["Sobrante", "Faltante"]}
    client = MagicMock()
    client.create_task.return_value = "task_123"
    client.create_checklist.return_value = "checklist_1"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[{"id": "f1", "value": "CAMPO"}], description="desc",
        watcher_ids=[111, 222],
    )

    assert ok is True
    client.create_task.assert_called_once_with(
        list_id="list_xyz",
        name="Tarea 82: Revision especial - 2026-07-02",
        assignee_ids=[111],
        start_ms=1767225600000,
        due_ms=None,
        private=True,
        custom_fields=[{"id": "f1", "value": "CAMPO"}],
        description="desc",
        parent="container_1",
    )
    client.create_checklist.assert_called_once_with("task_123", "CRITERIOS")
    assert client.add_checklist_item.call_count == 2
    assert client.add_watcher.call_count == 2


def test_crear_tarea_sin_criterios_omite_checklist():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.return_value = "task_123"

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is True
    client.create_checklist.assert_not_called()


def test_crear_tarea_devuelve_false_si_falla():
    t = {"criterios": []}
    client = MagicMock()
    client.create_task.side_effect = Exception("boom")

    ok = _crear_tarea(
        t, "APOLO IMPORT SA", "Tarea 82: Revision especial - 2026-07-02",
        start_ms=1767225600000, due_ms=None,
        client=client, list_id="list_xyz", parent_id="container_1", assignee_ids=[111],
        cf_values=[], description="desc", watcher_ids=[111],
    )

    assert ok is False


def _tarea_bajo_demanda():
    return {
        "cod": 82, "nombre": "Revision especial", "empresa": "APOLO IMPORT SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "S/necesidad",
        "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }


def test_run_bajo_demanda_crea_primera_instancia_si_no_hay_ninguna():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.create_task.return_value = "task_123"

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=[], existing_names=set(), now=now,
        client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_called_once()
    kwargs = client.create_task.call_args.kwargs
    assert kwargs["name"] == f"{base_name} - 2026-07-02"
    assert kwargs["due_ms"] is None
    assert kwargs["parent"] == "container_1"
    assert kwargs["start_ms"] == int(datetime(2026, 7, 2, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)


def test_run_bajo_demanda_rueda_de_fecha_la_instancia_abierta_sin_recrearla():
    """Una instancia abierta de un dia anterior (no ejecutada) no debe acumularse ni
    quedar con fecha vieja: se le cambia nombre y start_date a hoy con UN solo PUT.
    Antes se borraba y se recreaba (~9 requests por tarea, ~11 min diarios de
    NEOMARKET en Actions, y un email de asignacion diario al auditor)."""
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    container_tasks = [{"id": "task_old", "name": f"{base_name} - 2026-06-01", "status": {"type": "open"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks,
        existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.rodar_task.assert_called_once_with(
        "task_old", f"{base_name} - 2026-07-02",
        int(datetime(2026, 7, 2, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000),
    )
    client.create_task.assert_not_called()
    client.delete_task.assert_not_called()
    client.create_checklist.assert_not_called()
    client.add_watcher.assert_not_called()


def test_run_bajo_demanda_con_varias_abiertas_rueda_la_mas_nueva_y_borra_el_resto():
    """Nunca deberia haber mas de una abierta, pero si las hay no se acumulan."""
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    container_tasks = [
        {"id": "vieja", "name": f"{base_name} - 2026-05-01", "status": {"type": "open"}},
        {"id": "nueva", "name": f"{base_name} - 2026-07-01", "status": {"type": "custom"}},
    ]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks, existing_names=set(),
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={}, members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    assert client.rodar_task.call_args.args[0] == "nueva"
    client.delete_task.assert_called_once_with("vieja")
    client.create_task.assert_not_called()


def test_run_bajo_demanda_si_falla_el_put_no_crea_otra_ni_rompe():
    """Si el PUT falla la instancia vieja queda como estaba (la proxima corrida
    reintenta); crear una nueva al lado la duplicaria."""
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.rodar_task.side_effect = Exception("500")
    container_tasks = [{"id": "task_old", "name": f"{base_name} - 2026-06-01", "status": {"type": "open"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks, existing_names=set(),
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={}, members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_not_called()
    client.delete_task.assert_not_called()


def test_run_bajo_demanda_crea_siguiente_si_todas_cerradas():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    client.create_task.return_value = "task_456"
    container_tasks = [{"name": f"{base_name} - 2026-06-01", "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks,
        existing_names={f"{base_name} - 2026-06-01"},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_called_once()
    assert client.create_task.call_args.kwargs["name"] == f"{base_name} - 2026-07-02"
    client.delete_task.assert_not_called()


def test_run_bajo_demanda_no_duplica_mismo_dia():
    t = _tarea_bajo_demanda()
    base_name = f"Tarea {t['cod']}: {t['nombre']}"
    now = datetime(2026, 7, 2, 10, 0, 0, tzinfo=timezone.utc)
    client = MagicMock()
    hoy_name = f"{base_name} - 2026-07-02"
    container_tasks = [{"name": hoy_name, "status": {"type": "closed"}}]

    _run_bajo_demanda(
        t, t["empresa"], base_name, container_tasks=container_tasks, existing_names={hoy_name},
        now=now, client=client, list_id="list_xyz", container_id="container_1",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        members={"auditor@apolo.com.py": 111}, watcher_ids=[111],
    )

    client.create_task.assert_not_called()
    client.delete_task.assert_not_called()


def test_run_creates_subtask_scoped_to_its_own_container_not_siblings():
    """Dos contenedoras comparten Lista (mismo sector no, pero misma lista);
    las subtareas de la contenedora B no deben contarse como 'ya existentes'
    al generar los periodos de la contenedora A."""
    from unittest.mock import patch

    class _FixedDatetime(datetime):
        """Congela 'ahora' en medio de Junio 2026 para que generate_periods()
        solo encuentre el periodo de Junio, sin importar la fecha real en que
        corra la suite (evita flakiness por el paso del calendario)."""
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 6, 15, 10, 0, 0, tzinfo=tz)

    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": [], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    # get_all_tasks(list_id, include_subtasks=True) devuelve tareas de AMBAS contenedoras
    client.get_all_tasks.return_value = [
        {"id": "container_A", "name": "TESORERIA", "parent": None},
        {"id": "container_B", "name": "LINEA DE CAJA", "parent": None},
        {"id": "sub_other", "name": "Tarea 55: Arqueo riñoneras - Junio 2026", "parent": "container_B"},
    ]

    with patch("renovar_tareas.datetime", _FixedDatetime):
        run(
            tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
            client=client, members={}, admin_id=1,
            list_id="list_xyz", container_id="container_A",
            field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                       "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
            watcher_ids=[1],
        )

    # La subtarea "Junio 2026" pertenece a container_B, así que container_A
    # todavía no tiene ninguna subtarea propia -> se crea.
    client.create_task.assert_called_once()
    assert client.create_task.call_args.kwargs["parent"] == "container_A"
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)


def test_run_assign_false_crea_sin_asignados_pese_a_correos_validos():
    from unittest.mock import patch

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 6, 15, 10, 0, 0, tzinfo=tz)

    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": ["auditor@apolo.com.py"], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    client.get_all_tasks.return_value = []

    with patch("renovar_tareas.datetime", _FixedDatetime):
        run(
            tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
            client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
            list_id="list_xyz", container_id="container_A",
            field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                       "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
            watcher_ids=[1],
            assign=False,
        )

    assert client.create_task.call_args.kwargs["assignee_ids"] == []


def test_run_assign_true_por_defecto_sigue_asignando_igual_que_antes():
    from unittest.mock import patch

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2026, 6, 15, 10, 0, 0, tzinfo=tz)

    t = {
        "cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA",
        "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "Mensual",
        "correos": ["auditor@apolo.com.py"], "criterios": [],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    client = MagicMock()
    client.create_task.return_value = "sub_1"
    client.get_all_tasks.return_value = []

    with patch("renovar_tareas.datetime", _FixedDatetime):
        run(
            tarea_def=t, año=2026, desde=datetime(2026, 6, 1, tzinfo=timezone.utc),
            client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
            list_id="list_xyz", container_id="container_A",
            field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                       "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
            watcher_ids=[1],
        )

    assert client.create_task.call_args.kwargs["assignee_ids"] == [999]


def test_run_bajo_demanda_assign_false_crea_sin_asignados():
    t = _tarea_bajo_demanda()
    client = MagicMock()
    client.create_task.return_value = "task_1"
    client.get_all_tasks.return_value = []

    run(
        tarea_def=t, año=2026,
        client=client, members={"auditor@apolo.com.py": 999}, admin_id=1,
        list_id="list_xyz", container_id="container_A",
        field_ids={"4 TIPO DE TAREA": "id_tipo", "1 AREA DE CONTROL": "id_area",
                   "2 COD. TAREA": "id_cod", "3 FRECUENCIA": "id_frecuencia"},
        watcher_ids=[1],
        assign=False,
    )

    assert client.create_task.call_args.kwargs["assignee_ids"] == []


def test_main_resolves_space_by_fixed_constant(monkeypatch):
    import sys
    from unittest.mock import patch, MagicMock
    import renovar_tareas

    tarea = {
        "cod": 1, "nombre": "X", "empresa": "APOLO IMPORT SA", "sucursal": None,
        "sector": "", "correos": [], "criterios": [], "tipo": "", "area": "",
        "frecuencia": "Mensual", "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "APOLO IMPORT SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}

    with patch("renovar_tareas.parse_excel", return_value=[tarea]), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client):
        renovar_tareas.main()

    mock_client.get_space_by_name.assert_called_once_with("team1", renovar_tareas.CLICKUP_SPACE_NAME)


def test_main_creates_folder_once_list_once_per_sucursal_container_once_per_group(monkeypatch):
    import sys
    from unittest.mock import patch

    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = [{"id": "container_1", "name": "SALA VENTA"}]

    with patch("renovar_tareas.parse_excel", return_value=tareas), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client), \
         patch("renovar_tareas.run") as mock_run:
        import renovar_tareas
        renovar_tareas.main()

    mock_client.get_or_create_folder.assert_called_once_with(mock_client.get_space_by_name.return_value, "NEOMARKET SA")
    mock_client.create_list.assert_called_once_with("folder_1", "BOX SAN JOSE")
    # ambas tareas (55 y 65) comparten sector SALA VENTA -> una sola contenedora
    assert mock_run.call_count == 2
    for call in mock_run.call_args_list:
        assert call.kwargs["container_id"] == "container_1"
        assert call.kwargs["list_id"] == "list_1"
    # Regresión: get_all_tasks(list) se pide UNA sola vez por lista y se reutiliza
    # para el/los grupo(s) y cada definición de tarea de esa lista -- antes se
    # repetía por cada tarea (y por cada grupo), multiplicando las llamadas a la
    # API y disparando 429 Too Many Requests en listas con muchas tareas.
    mock_client.get_all_tasks.assert_called_once_with("list_1", include_subtasks=True)
    for call in mock_run.call_args_list:
        assert call.kwargs["all_list_tasks"] == mock_client.get_all_tasks.return_value


def test_main_una_sucursal_que_falla_no_bloquea_las_demas(monkeypatch):
    """Antes, una excepción sin capturar (ej. 429 agotando reintentos) en una
    sucursal abortaba el for entero y dejaba sin procesar todas las sucursales
    restantes -- lo que agranda la ráfaga de la corrida de respaldo 3hs después
    y puede volver a disparar el mismo 429 (incidente 2026-07-29, segunda vez)."""
    import sys
    from unittest.mock import patch

    tareas = [
        {"cod": 1, "nombre": "A", "empresa": "APOLO IMPORT SA", "sucursal": "CDE",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 2, "nombre": "B", "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "APOLO IMPORT SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.create_custom_field.return_value = "field_1"
    # CDE (procesada primero, orden alfabético) revienta al pedir la lista;
    # MATRIZ debe seguir procesándose igual.
    mock_client.create_list.side_effect = [
        requests.exceptions.HTTPError("429"),
        "list_matriz",
    ]
    mock_client.get_all_tasks.return_value = []

    with patch("renovar_tareas.parse_excel", return_value=tareas), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client), \
         patch("renovar_tareas.run") as mock_run:
        import renovar_tareas
        with pytest.raises(SystemExit) as exc_info:
            renovar_tareas.main()

    assert exc_info.value.code != 0
    # MATRIZ se proceso a pesar de que CDE fallo antes en el loop
    mock_client.create_list.assert_any_call("folder_1", "MATRIZ")
    assert mock_run.call_count == 1


def test_get_or_create_container_desarchiva_y_reusa_la_archivada():
    """Si alguien archiva una contenedora desde la UI de ClickUp, get_all_tasks deja
    de verla y antes se creaba una segunda contenedora con el mismo nombre — dejando
    a las subtareas vivas de la vieja sin sector resoluble (CAMARAS de BOX MARIANO,
    2026-09-02). Mientras el Excel siga pidiendo ese sector, archivarla fue un error:
    se desarchiva y se reusa."""
    client = MagicMock()
    client.get_all_tasks.return_value = [{"id": "otra", "name": "LINEA DE CAJA"}]
    client.get_archived_tasks.return_value = [{"id": "archivada", "name": "CAMARAS"}]

    container_id = get_or_create_container(client, "list_xyz", "CAMARAS")

    assert container_id == "archivada"
    client.unarchive_task.assert_called_once_with("archivada")
    client.create_task.assert_not_called()


def test_get_or_create_container_no_pide_archivadas_si_la_encuentra_viva():
    """El request extra solo se paga en el caso raro de 'no existe viva'."""
    client = MagicMock()
    client.get_all_tasks.return_value = [{"id": "viva", "name": "CAMARAS"}]

    assert get_or_create_container(client, "list_xyz", "CAMARAS") == "viva"
    client.get_archived_tasks.assert_not_called()


def test_get_or_create_container_crea_si_no_existe_ni_archivada():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    client.get_archived_tasks.return_value = []
    client.create_task.return_value = "nueva"

    assert get_or_create_container(client, "list_xyz", "CAMARAS") == "nueva"
    client.unarchive_task.assert_not_called()


# --- Guard: la contenedora siempre vuelve a PENDIENTE ---------------------------
# Una contenedora es puramente organizativa y nunca se cierra: si alguien la pasa a
# EJECUTADO desde la UI, una vista con "ocultar cerradas" la esconde y se lleva con
# ella sus subtareas pendientes — el auditor deja de ver su trabajo (caso real:
# TESORERIA de LJ LAGUNA GRANDE, 2026-09-11).

def test_get_or_create_container_devuelve_a_pendiente_la_que_esta_cerrada():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont", "name": "TESORERIA", "status": {"status": "ejecutado"}},
    ]

    assert get_or_create_container(client, "list_xyz", "TESORERIA") == "cont"
    client.update_task_status.assert_called_once_with("cont", "PENDIENTE")


def test_get_or_create_container_no_toca_la_que_ya_esta_pendiente():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont", "name": "TESORERIA", "status": {"status": "pendiente"}},
    ]

    assert get_or_create_container(client, "list_xyz", "TESORERIA") == "cont"
    client.update_task_status.assert_not_called()


def test_get_or_create_container_corrige_el_status_de_la_que_desarchiva():
    """Las dos patologías pueden venir juntas: archivada Y cerrada."""
    client = MagicMock()
    client.get_all_tasks.return_value = []
    client.get_archived_tasks.return_value = [
        {"id": "archivada", "name": "CAMARAS", "status": {"status": "ejecutado"}},
    ]

    assert get_or_create_container(client, "list_xyz", "CAMARAS") == "archivada"
    client.unarchive_task.assert_called_once_with("archivada")
    client.update_task_status.assert_called_once_with("archivada", "PENDIENTE")


def test_get_or_create_container_tolera_una_tarea_sin_status():
    """No inventar una corrección a partir de un dict incompleto."""
    client = MagicMock()
    client.get_all_tasks.return_value = [{"id": "cont", "name": "TESORERIA"}]

    assert get_or_create_container(client, "list_xyz", "TESORERIA") == "cont"
    client.update_task_status.assert_not_called()


def test_get_or_create_container_sigue_si_falla_la_correccion_de_status():
    """El guard es cosmético: la renovación diaria no se puede caer por él."""
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont", "name": "TESORERIA", "status": {"status": "ejecutado"}},
    ]
    client.update_task_status.side_effect = RuntimeError("400 Bad Request")

    assert get_or_create_container(client, "list_xyz", "TESORERIA") == "cont"


def test_main_crea_la_lista_de_una_empresa_patrimonial_bajo_el_folder_agrupado(monkeypatch):
    """El cron diario tiene que escribir en PATRIMONIALES/BETANZOS SA, no en
    BETANZOS SA/MATRIZ: si escribe en el lugar viejo, crea una List paralela
    vacia al lado de la que tiene todo el historial."""
    import sys
    from unittest.mock import patch

    tareas = [
        {"cod": 2, "nombre": "Conciliación", "empresa": "BETANZOS SA", "sucursal": "MATRIZ",
         "sector": "Finanzas", "tipo": "", "area": "PATRIMONIALES", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")
    monkeypatch.setattr(sys, "argv", [
        "renovar_tareas.py", "--empresa", "BETANZOS SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_pat"
    mock_client.create_list.return_value = "list_bet"
    mock_client.get_all_tasks.return_value = [{"id": "c1", "name": "Finanzas"}]

    with patch("renovar_tareas.parse_excel", return_value=tareas), \
         patch("renovar_tareas.ClickUpClient", return_value=mock_client), \
         patch("renovar_tareas.run"):
        import renovar_tareas
        renovar_tareas.main()

    mock_client.get_or_create_folder.assert_called_once_with(
        mock_client.get_space_by_name.return_value, "PATRIMONIALES")
    mock_client.create_list.assert_called_once_with("folder_pat", "BETANZOS SA")
