from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock
from archivar_no_ejecutadas import es_candidata, primer_dia_mes_actual, FRECUENCIAS_ARCHIVABLES, COD_EXCLUIDOS
from archivar_no_ejecutadas import procesar_lista

CUTOFF = datetime(2026, 8, 1, tzinfo=timezone.utc)


def _task(status_type="open", due_date="1780000000000"):
    return {"status": {"type": status_type}, "due_date": due_date}


def test_es_candidata_true_para_frecuencia_archivable_abierta_y_vencida():
    assert es_candidata(_task(), "Diario", cod=61, cutoff=CUTOFF) is True


def test_es_candidata_false_para_frecuencia_no_archivable():
    assert es_candidata(_task(), "Trimestral", cod=80, cutoff=CUTOFF) is False


def test_es_candidata_false_para_frecuencia_bajo_demanda():
    assert es_candidata(_task(), "S/necesidad", cod=96, cutoff=CUTOFF) is False


def test_es_candidata_false_para_cod_excluido():
    assert es_candidata(_task(), "Mensual", cod=2, cutoff=CUTOFF) is False


def test_es_candidata_false_si_ya_esta_cerrada():
    assert es_candidata(_task(status_type="closed"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_no_tiene_due_date():
    assert es_candidata(_task(due_date=None), "Diario", cod=61, cutoff=CUTOFF) is False


def test_es_candidata_false_si_due_date_es_posterior_al_corte():
    # 1786838400000 ms == 2026-08-16, posterior al corte (2026-08-01)
    assert es_candidata(_task(due_date="1786838400000"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_frecuencias_archivables_no_incluye_baja_frecuencia_ni_bajo_demanda():
    assert FRECUENCIAS_ARCHIVABLES == {"Diario", "Semanal", "Quincenal", "Mensual"}


def test_cod_excluidos_incluye_tarea_2():
    assert 2 in COD_EXCLUIDOS


def test_primer_dia_mes_actual_devuelve_primer_dia_a_medianoche():
    ahora = datetime(2026, 8, 15, 14, 30, tzinfo=timezone(timedelta(hours=-3)))
    resultado = primer_dia_mes_actual(ahora)
    assert (resultado.year, resultado.month, resultado.day) == (2026, 8, 1)
    assert (resultado.hour, resultado.minute, resultado.second) == (0, 0, 0)


def _excel_lookup():
    return {
        ("APOLO IMPORT SA", 61, "CDE", ""): {"frecuencia": "Diario"},
        ("APOLO IMPORT SA", 2, "CDE", ""): {"frecuencia": "Mensual"},
        ("APOLO IMPORT SA", 80, "CDE", ""): {"frecuencia": "Trimestral"},
    }


def _mock_client_con_tareas(tareas):
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "cont_2", "name": "Tarea 2: Conciliacion Banco", "parent": None},
        {"id": "cont_3", "name": "Tarea 80: Revision presupuesto", "parent": None},
        *tareas,
    ]
    return client


def test_procesar_lista_archiva_tarea_candidata_y_devuelve_registro():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},  # 2026-07-15T03:00:00Z
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_list_statuses.assert_called_once_with("l1")
    client.update_task_status.assert_called_once_with("sub_1", "NO EJECUTADO")
    assert len(registros) == 1
    assert registros[0]["empresa"] == "APOLO IMPORT SA"
    assert registros[0]["sucursal"] == "CDE"
    assert registros[0]["cod"] == 61
    assert registros[0]["nombre"] == "Verificacion cierres"
    assert registros[0]["periodo"] == "2026-07-15"
    assert "archivado_en" in registros[0]


def test_procesar_lista_no_archiva_tarea_de_conciliacion_excluida():
    client = _mock_client_con_tareas([
        {"id": "sub_2", "name": "Tarea 2: Conciliacion Banco - Junio 2026",
         "parent": "cont_2", "status": {"type": "open"}, "due_date": "1750000000000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_no_archiva_frecuencia_no_archivable():
    client = _mock_client_con_tareas([
        {"id": "sub_3", "name": "Tarea 80: Revision presupuesto - 2do Trimestre 2026",
         "parent": "cont_3", "status": {"type": "open"}, "due_date": "1750000000000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_ignora_tarea_ya_cerrada():
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "closed"}, "due_date": "1784084400000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []


def test_procesar_lista_no_llama_update_list_statuses_si_no_hay_candidatas():
    client = _mock_client_con_tareas([])
    procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_list_statuses.assert_not_called()


def test_procesar_lista_dry_run_no_llama_a_clickup_para_escribir(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
    ])
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=True)
    client.update_list_statuses.assert_not_called()
    client.update_task_status.assert_not_called()
    assert registros == []
    salida = capsys.readouterr().out
    assert "[DRY-RUN]" in salida
    assert "61" in salida
    assert "Verificacion cierres" in salida


def test_procesar_lista_continua_tras_error_en_una_tarea(capsys):
    client = _mock_client_con_tareas([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
        {"id": "sub_1b", "name": "Tarea 61: Verificacion cierres - 2026-07-16",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784170800000"},
    ])
    client.update_task_status.side_effect = [Exception("500 boom"), None]
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    assert len(registros) == 1
    assert registros[0]["periodo"] == "2026-07-16"
    assert "[ERROR]" in capsys.readouterr().out
