from datetime import datetime, timezone, timedelta
import pytest
import requests
import purgar_instancias_antiguas
from archivar_no_ejecutadas import primer_dia_mes_actual
from purgar_instancias_antiguas import (
    cutoff_actual, es_purgable, clave_natural,
    FRECUENCIAS_PURGABLES, COD_EXCLUIDOS, ESTADOS_PURGABLES, PARAGUAY_TZ,
)

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status="no ejecutado", due_date="1780000000000"):
    return {"status": {"status": status}, "due_date": due_date}


def test_frecuencias_purgables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_PURGABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_los_siete_codigos():
    assert COD_EXCLUIDOS == {2, 10, 26, 29, 69, 158, 159}


def test_cod_excluidos_es_superset_del_de_archivar():
    """Un cod excluido de archivar nunca llega a NO EJECUTADO y por lo tanto
    nunca es purgable, pero si se saca de archivar sin sacarlo de aca queda
    archivandose y acumulandose para siempre. Los dos sets se mueven juntos."""
    from archivar_no_ejecutadas import COD_EXCLUIDOS as COD_EXCLUIDOS_ARCHIVAR
    assert COD_EXCLUIDOS_ARCHIVAR <= COD_EXCLUIDOS


def test_estados_purgables_incluye_solo_no_ejecutado():
    assert ESTADOS_PURGABLES == {"no ejecutado"}


def _due(dt):
    return str(int(dt.timestamp() * 1000))


def test_cutoff_actual_es_el_primer_dia_del_mes_anterior():
    ahora = datetime(2026, 9, 5, 8, 43, tzinfo=PARAGUAY_TZ)
    resultado = cutoff_actual(ahora)
    assert (resultado.year, resultado.month, resultado.day) == (2026, 8, 1)
    assert (resultado.hour, resultado.minute, resultado.second, resultado.microsecond) == (0, 0, 0, 0)


def test_cutoff_actual_cruza_el_cambio_de_anio():
    resultado = cutoff_actual(datetime(2027, 1, 5, 8, 43, tzinfo=PARAGUAY_TZ))
    assert (resultado.year, resultado.month, resultado.day) == (2026, 12, 1)


def test_cutoff_actual_toma_el_mes_anterior_aunque_sea_febrero():
    # Restar 30 dias fijos desde el 1ro de marzo caeria en enero.
    resultado = cutoff_actual(datetime(2027, 3, 5, 8, 43, tzinfo=PARAGUAY_TZ))
    assert (resultado.year, resultado.month, resultado.day) == (2027, 2, 1)


def test_la_corrida_del_dia_5_purga_el_mes_calendario_completo():
    # Regresion de la corrida real del 05/09/2026: con el umbral movil de 60
    # dias el corte cayo el 07/07 y julio quedo a medio purgar (1 sola tarea).
    # Las due_date que genera renovar_tareas.py son 23:59:59 UTC del ultimo dia
    # del periodo, asi que el limite de mes tiene que quedar exacto.
    cutoff = cutoff_actual(datetime(2026, 9, 5, 8, 43, tzinfo=PARAGUAY_TZ))
    fin_de_julio = _due(datetime(2026, 7, 31, 23, 59, 59, tzinfo=timezone.utc))
    arranque_de_agosto = _due(datetime(2026, 8, 1, 23, 59, 59, tzinfo=timezone.utc))
    assert es_purgable(_task(due_date=fin_de_julio), "Diario", cod=61, cutoff=cutoff) is True
    assert es_purgable(_task(due_date=arranque_de_agosto), "Diario", cod=61, cutoff=cutoff) is False


def test_el_corte_de_la_purga_va_un_mes_atras_del_de_archivar():
    # Invariante entre las dos etapas: nada se borra sin haber pasado un mes
    # calendario entero como NO EJECUTADO. Si los dos cortes se igualaran, la
    # purga del dia 5 borraria lo que archivar acaba de marcar ese mismo dia.
    ahora = datetime(2026, 9, 5, 8, 43, tzinfo=PARAGUAY_TZ)
    corte_archivar = primer_dia_mes_actual(ahora)
    corte_purga = cutoff_actual(ahora)
    assert corte_purga < corte_archivar
    assert (corte_archivar - corte_purga).days == 31  # agosto entero de gracia


def test_cutoff_actual_usa_ahora_real_si_no_se_pasa_argumento():
    resultado = cutoff_actual()
    assert resultado.tzinfo is not None


def test_clave_natural_distingue_dos_sectores_de_la_misma_sucursal():
    """En NEOMARKET la contenedora es el SECTOR: un mismo cod corre en varios
    sectores de una sucursal en el mismo periodo. Sin el sector en la clave, la
    dedup de procesar_lista da por archivada la tarea del sector B porque ya
    archivo la del sector A, y la borra de ClickUp sin persistirla -- perdida
    irreversible. Caso real: LJ JACARANDA / cod 76 / Semana 30 2026, 4 sectores."""
    a = clave_natural("N", "LJ JACARANDA", 76, "Semana 30 2026", "COCINA")
    b = clave_natural("N", "LJ JACARANDA", 76, "Semana 30 2026", "PRODUCCION")
    assert a != b


def test_clave_natural_es_igual_para_la_misma_instancia():
    a = clave_natural("N", "LJ JACARANDA", 76, "Semana 30 2026", "COCINA")
    b = clave_natural("N", "LJ JACARANDA", 76, "Semana 30 2026", "COCINA")
    assert a == b


def test_es_purgable_true_para_status_no_ejecutado_frecuencia_purgable_y_vencida():
    assert es_purgable(_task(status="no ejecutado"), "Mensual", cod=61, cutoff=CUTOFF) is True


def test_es_purgable_false_para_status_ejecutado():
    """EJECUTADO se excluye a proposito (2026-08-05): instance_to_dict no
    captura adjuntos/imagenes, y las tareas EJECUTADO suelen tenerlos
    cargados por el auditor -- borrarlas de ClickUp los perderia para
    siempre. NO EJECUTADO no arriesga esto porque nunca se ejecuto."""
    assert es_purgable(_task(status="ejecutado"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_status_pendiente():
    assert es_purgable(_task(status="pendiente"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_status_en_ejecucion():
    assert es_purgable(_task(status="en ejecución"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_no_purgable():
    assert es_purgable(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_purgable_false_para_frecuencia_bajo_demanda():
    assert es_purgable(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_purgable_false_para_cod_excluido():
    for cod in (2, 10, 29, 159, 69):
        assert es_purgable(_task(), "Mensual", cod=cod, cutoff=CUTOFF) is False


def test_es_purgable_false_si_no_tiene_due_date():
    assert es_purgable(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_purgable_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_purgable(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_clave_natural_devuelve_tupla_empresa_sucursal_cod_periodo_sector():
    assert clave_natural("APOLO IMPORT SA", "CDE", 61, "2026-07-15", "CAJA") == (
        "APOLO IMPORT SA", "CDE", 61, "2026-07-15", "CAJA")


from unittest.mock import MagicMock
from purgar_instancias_antiguas import procesar_lista


def _excel_lookup():
    return {
        ("APOLO IMPORT SA", 61, "CDE", ""): {"frecuencia": "Diario"},
        ("APOLO IMPORT SA", 2, "CDE", ""): {"frecuencia": "Mensual"},
        ("APOLO IMPORT SA", 80, "CDE", ""): {"frecuencia": "Trimestral"},
    }


def _mock_client_con_tareas(tareas):
    client = MagicMock()
    todas = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "cont_2", "name": "Tarea 2: Conciliacion Banco", "parent": None},
        {"id": "cont_3", "name": "Tarea 80: Revision presupuesto", "parent": None},
        *tareas,
    ]
    client.get_all_tasks.return_value = todas
    por_id = {t["id"]: t for t in todas}
    client.get_task_detail.side_effect = lambda tid: {
        **por_id[tid], "custom_fields": [], "assignees": [], "checklists": [],
    }
    return client


def test_procesar_lista_detecta_candidata_nueva_y_arma_registro_completo():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["task_id"] == "sub_1"
    registro = candidatas[0]["registro"]
    assert registro is not None
    assert registro["empresa"] == "APOLO IMPORT SA"
    assert registro["sucursal"] == "CDE"
    assert registro["cod"] == 61
    assert registro["periodo"] == "2026-07-15"
    assert "archivado_en" in registro
    assert registro["schema"] == purgar_instancias_antiguas.CACHE_SCHEMA
    client.get_task_detail.assert_called_once_with("sub_1")


def test_procesar_lista_candidata_ya_archivada_no_llama_get_task_detail():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    clave = ("APOLO IMPORT SA", "CDE", 61, "2026-07-15", "Tarea 61: Verificacion cierres")
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas={clave}, dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["task_id"] == "sub_1"
    assert candidatas[0]["registro"] is None
    client.get_task_detail.assert_not_called()


def test_procesar_lista_dry_run_no_llama_get_task_detail_pero_devuelve_candidatas_para_contar(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=True)
    assert len(candidatas) == 1
    assert candidatas[0]["registro"] is None
    client.get_task_detail.assert_not_called()
    salida = capsys.readouterr().out
    assert "[DRY-RUN]" in salida
    assert "61" in salida
    assert "Verificacion cierres" in salida


def test_procesar_lista_omite_frecuencia_no_purgable():
    client = _mock_client_con_tareas([
        {"id": "sub_3", "name": "Tarea 80: Revision presupuesto - 2do Trimestre 2026",
         "parent": "cont_3", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1750000000000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_cod_excluido():
    client = _mock_client_con_tareas([
        {"id": "sub_2", "name": "Tarea 2: Conciliacion Banco - Junio 2026",
         "parent": "cont_2", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1750000000000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_status_pendiente():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "pendiente", "type": "open"},
         "due_date": "1784084400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_due_date_posterior_al_corte():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-08-16",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1786838400000"},
    ])
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []


def test_procesar_lista_omite_tarea_con_nombre_no_conforme(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_manual", "name": "RR.HH.", "parent": "cont_manual",
         "status": {"status": "no ejecutado", "type": "done"}, "due_date": "1750000000000"},
    ])
    client.get_all_tasks.return_value.append({"id": "cont_manual", "name": "Finanzas", "parent": None})
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert candidatas == []
    assert "[WARN]" in capsys.readouterr().out


def test_procesar_lista_continua_tras_error_en_get_task_detail(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784084400000"},
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
         "due_date": "1784170800000"},
    ])
    client.get_task_detail.side_effect = [
        Exception("500 boom"),
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "status": {"status": "no ejecutado", "type": "done"}, "due_date": "1784170800000",
         "custom_fields": [], "assignees": [], "checklists": []},
    ]
    candidatas = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF,
                                 claves_archivadas=set(), dry_run=False)
    assert len(candidatas) == 1
    assert candidatas[0]["registro"]["periodo"] == "2026-07-16"
    assert "[ERROR]" in capsys.readouterr().out


import json
from unittest.mock import patch
from purgar_instancias_antiguas import _leer_archivo, _escribir_archivo
from upstash_json import comprimir, descomprimir


def _guardado_comprimido(mock_post):
    """Lo que se mandó a Upstash, exigiendo que haya viajado comprimido (ver upstash_json.py)."""
    data = mock_post.call_args.kwargs["data"]
    assert data.startswith(b"gz:")
    return descomprimir(data.decode("ascii"))


def test_leer_archivo_devuelve_lista_vacia_si_no_hay_clave_previa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        resultado = _leer_archivo()
    assert resultado == []


def test_leer_archivo_devuelve_lista_existente(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": json.dumps([{"cod": 61}])}
        mock_get.return_value.raise_for_status = lambda: None
        resultado = _leer_archivo()
    assert resultado == [{"cod": 61}]


def test_leer_archivo_usa_la_clave_instancias_archivadas(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        _leer_archivo()
    url = mock_get.call_args.args[0]
    assert "panel:instancias_archivadas" in url


def test_escribir_archivo_hace_post_con_la_lista_completa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        _escribir_archivo([{"cod": 61}, {"cod": 62}])
    body = _guardado_comprimido(mock_post)
    assert body == [{"cod": 61}, {"cod": 62}]
    url = mock_post.call_args.args[0]
    assert "panel:instancias_archivadas" in url


def test_leer_archivo_pasa_timeout_a_requests_get(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        _leer_archivo()
    assert mock_get.call_args.kwargs["timeout"] == purgar_instancias_antiguas.UPSTASH_TIMEOUT


def test_escribir_archivo_pasa_timeout_a_requests_post(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.post") as mock_post:
        mock_post.return_value.raise_for_status = lambda: None
        _escribir_archivo([{"cod": 61}])
    assert mock_post.call_args.kwargs["timeout"] == purgar_instancias_antiguas.UPSTASH_TIMEOUT


def test_leer_archivo_reintenta_en_timeout_y_tiene_exito(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    monkeypatch.setattr("purgar_instancias_antiguas.time.sleep", lambda s: None)
    exito = MagicMock()
    exito.json.return_value = {"result": json.dumps([{"cod": 61}])}
    exito.raise_for_status = lambda: None
    with patch("purgar_instancias_antiguas.requests.get",
               side_effect=[requests.exceptions.Timeout("Read timed out."), exito]) as mock_get:
        resultado = _leer_archivo()
    assert resultado == [{"cod": 61}]
    assert mock_get.call_count == 2


def test_leer_archivo_relanza_timeout_tras_agotar_reintentos(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    monkeypatch.setattr("purgar_instancias_antiguas.time.sleep", lambda s: None)
    with patch("purgar_instancias_antiguas.requests.get",
               side_effect=requests.exceptions.Timeout("Read timed out.")) as mock_get:
        with pytest.raises(requests.exceptions.Timeout):
            _leer_archivo()
    assert mock_get.call_count == 3


def test_escribir_archivo_reintenta_en_timeout_y_tiene_exito(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    monkeypatch.setattr("purgar_instancias_antiguas.time.sleep", lambda s: None)
    exito = MagicMock()
    exito.raise_for_status = lambda: None
    with patch("purgar_instancias_antiguas.requests.post",
               side_effect=[requests.exceptions.Timeout("Read timed out."), exito]) as mock_post:
        _escribir_archivo([{"cod": 61}])
    assert mock_post.call_count == 2


def test_escribir_archivo_relanza_timeout_tras_agotar_reintentos(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    monkeypatch.setattr("purgar_instancias_antiguas.time.sleep", lambda s: None)
    with patch("purgar_instancias_antiguas.requests.post",
               side_effect=requests.exceptions.Timeout("Read timed out.")) as mock_post:
        with pytest.raises(requests.exceptions.Timeout):
            _escribir_archivo([{"cod": 61}])
    assert mock_post.call_count == 3


def test_instancias_archivadas_key_es_compartida_entre_ambos_scripts():
    """Fix 4: la clave Upstash se importa desde generar_snapshot_panel, no se
    redefine como un literal separado -- un typo en un solo lugar quedaria
    detectado por esta identidad, no dos strings iguales por casualidad."""
    import generar_snapshot_panel
    assert purgar_instancias_antiguas.INSTANCIAS_ARCHIVADAS_KEY is generar_snapshot_panel.INSTANCIAS_ARCHIVADAS_KEY


from purgar_instancias_antiguas import run


def _excel_tasks():
    return [
        {"empresa": "APOLO IMPORT SA", "cod": 61, "sucursal": "CDE", "frecuencia": "Diario"},
        {"empresa": "NEOMARKET SA", "cod": 61, "sucursal": "MATRIZ", "frecuencia": "Diario"},
    ]


def _mock_client_dos_empresas():
    client = MagicMock()
    client.get_space_by_name.return_value = "space_1"
    client.get_folders.return_value = [
        {"id": "f1", "name": "APOLO IMPORT SA"},
        {"id": "f2", "name": "NEOMARKET SA"},
    ]
    client.get_lists.side_effect = lambda folder_id: (
        [{"id": "l1", "name": "CDE"}] if folder_id == "f1" else [{"id": "l2", "name": "MATRIZ"}]
    )
    tarea_viva = {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
                  "parent": "cont_1", "status": {"status": "no ejecutado", "type": "done"},
                  "due_date": "1784084400000"}
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        tarea_viva,
    ]
    client.get_task_detail.side_effect = lambda tid: {
        **tarea_viva, "custom_fields": [], "assignees": [], "checklists": [],
    }
    return client


def test_run_procesa_todas_las_empresas_del_excel_por_defecto(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx")
    assert mock_client.get_lists.call_count == 2
    assert mock_client.delete_task.call_count == 2
    assert mock_escribir.call_count == 2


def test_run_persiste_antes_de_borrar(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    llamadas = []
    mock_client.delete_task.side_effect = lambda tid: llamadas.append("borrar")
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo",
               side_effect=lambda a: llamadas.append("escribir")):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    assert llamadas == ["escribir", "borrar"]


def test_run_no_borra_si_falla_la_persistencia(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo", side_effect=Exception("upstash caido")):
        try:
            run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
    mock_client.delete_task.assert_not_called()


def test_run_reintenta_borrado_de_candidata_ya_archivada_sin_volver_a_escribir(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    archivo_previo = [{"empresa": "APOLO IMPORT SA", "sucursal": "CDE", "cod": 61,
                       "periodo": "2026-07-15", "sector_lista": "Tarea 61: Verificacion cierres"}]
    with patch("purgar_instancias_antiguas.parse_excel", return_value=[_excel_tasks()[0]]), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=archivo_previo), \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_escribir.assert_not_called()
    mock_client.delete_task.assert_called_once_with("sub_1")
    mock_client.get_task_detail.assert_not_called()


def test_run_dry_run_no_llama_upstash_ni_delete_task(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo") as mock_leer, \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx", dry_run=True)
    mock_leer.assert_not_called()
    mock_escribir.assert_not_called()
    mock_client.delete_task.assert_not_called()


def test_run_dry_run_reporta_el_conteo_real_de_candidatas(monkeypatch, capsys):
    """Fix 1: dry-run ya no reporta siempre 0 -- cuenta las candidatas detectadas
    por procesar_lista (sin persistir ni borrar nada)."""
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo") as mock_leer, \
         patch("purgar_instancias_antiguas._escribir_archivo") as mock_escribir:
        run("dummy.xlsx", dry_run=True)
    salida = capsys.readouterr().out
    assert "se purgarían" in salida
    assert "0 tarea(s) se purgarían" not in salida


def test_run_filtra_por_empresa(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_client.get_lists.assert_called_once_with("f1")


def test_run_avisa_si_empresa_filtro_no_existe_en_excel(monkeypatch, capsys):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT S.A."])
    salida = capsys.readouterr().out
    assert "[WARN]" in salida
    mock_client.get_lists.assert_not_called()


def test_run_continua_tras_error_en_una_sucursal_y_sale_con_codigo_1(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    mock_client.get_all_tasks.side_effect = [Exception("429 boom"), mock_client.get_all_tasks.return_value]
    with patch("purgar_instancias_antiguas.parse_excel", return_value=_excel_tasks()), \
         patch("purgar_instancias_antiguas.ClickUpClient", return_value=mock_client), \
         patch("purgar_instancias_antiguas.cutoff_actual", return_value=CUTOFF), \
         patch("purgar_instancias_antiguas._leer_archivo", return_value=[]), \
         patch("purgar_instancias_antiguas._escribir_archivo"):
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1


def test_leer_archivo_entiende_la_clave_comprimida(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("purgar_instancias_antiguas.requests.get") as mock_get:
        mock_get.return_value.json.return_value = {"result": comprimir([{"cod": 61}])}
        mock_get.return_value.raise_for_status = lambda: None
        assert _leer_archivo() == [{"cod": 61}]
