import json
from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch
import archivar_no_ejecutadas
from archivar_no_ejecutadas import es_candidata, primer_dia_mes_actual, FRECUENCIAS_ARCHIVABLES, COD_EXCLUIDOS
from archivar_no_ejecutadas import procesar_lista, run, _guardar_historico
from archivar_no_ejecutadas import es_revertible, revertir_lista, _purgar_historico
from upstash_json import comprimir, descomprimir


def _guardado_comprimido(mock_post):
    """Lo que se mandó a Upstash, exigiendo que haya viajado comprimido (ver upstash_json.py)."""
    data = mock_post.call_args.kwargs["data"]
    assert data.startswith(b"gz:")
    return descomprimir(data.decode("ascii"))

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


def test_cod_excluidos_son_los_siete_codigos():
    assert COD_EXCLUIDOS == {2, 10, 26, 29, 69, 158, 159}


def test_es_candidata_false_para_cada_cod_excluido():
    for cod in COD_EXCLUIDOS:
        assert es_candidata(_task(), "Diario", cod=cod, cutoff=CUTOFF) is False


def test_es_revertible_true_para_cod_excluido_en_no_ejecutado():
    task = {"status": {"status": "NO EJECUTADO", "type": "done"}}
    assert es_revertible(task, cod=10) is True


def test_es_revertible_false_para_cod_no_excluido():
    task = {"status": {"status": "NO EJECUTADO", "type": "done"}}
    assert es_revertible(task, cod=61) is False


def test_es_revertible_false_si_no_esta_en_no_ejecutado():
    for estado in ("PENDIENTE", "EN EJECUCIÓN", "EJECUTADO"):
        assert es_revertible({"status": {"status": estado}}, cod=10) is False


def test_es_revertible_ignora_frecuencia_y_fecha():
    """Una vez que el cod entra en la excepcion, ninguna instancia suya debe
    quedar archivada -- no importa de que periodo sea ni cuando vencio."""
    task = {"status": {"status": "no ejecutado"}, "due_date": None}
    assert es_revertible(task, cod=159) is True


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
    # Finding 7: pinnea el shape exacto del registro de historico contra lo
    # que espera panel/js/render.js (historicoBase en render.test.js) -- si
    # un campo se renombra/agrega en un solo lado, esto debe fallar.
    assert set(registros[0]) == {
        "empresa", "sucursal", "sector_lista", "cod",
        "nombre", "periodo", "due_date", "archivado_en",
    }
    assert registros[0]["sector_lista"] == "Tarea 61: Verificacion cierres"
    # due_date fixture = "1784084400000" ms -> ISO UTC via _epoch_ms_to_iso
    assert registros[0]["due_date"] == "2026-07-15T03:00:00+00:00"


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


def test_procesar_lista_omite_tarea_manual_con_nombre_no_conforme(capsys):
    """Regresion (CASAGRANDE SA / MATRIZ, contenedora 'Finanzas' -> subtarea
    'RR.HH.'): una subtarea creada manualmente en ClickUp, ajena al sistema de
    auditoria, no sigue el formato 'Tarea {cod}: {nombre} - {periodo}' -- antes
    de este fix, parse_task_name reventaba con ValueError y (via el
    try/except de run()) tiraba abajo el archivado de TODA la sucursal, mes
    tras mes, por esta unica tarea ajena."""
    client = _mock_client_con_tareas([
        {"id": "sub_manual", "name": "RR.HH.", "parent": "cont_manual",
         "status": {"type": "open"}, "due_date": "1750000000000"},
    ])
    client.get_all_tasks.return_value.append({"id": "cont_manual", "name": "Finanzas", "parent": None})
    registros = procesar_lista(client, "l1", "APOLO IMPORT SA", "CDE", _excel_lookup(), CUTOFF, dry_run=False)
    client.update_task_status.assert_not_called()
    assert registros == []
    assert "[WARN]" in capsys.readouterr().out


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
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "Tarea 61: Verificacion cierres", "parent": None},
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"type": "open"}, "due_date": "1784084400000"},
    ]
    return client


def test_guardar_historico_agrega_a_lista_existente(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("archivar_no_ejecutadas.requests.get") as mock_get, \
         patch("archivar_no_ejecutadas.requests.post") as mock_post:
        mock_get.return_value.json.return_value = {"result": json.dumps([{"cod": 1}])}
        mock_get.return_value.raise_for_status = lambda: None
        mock_post.return_value.raise_for_status = lambda: None
        _guardar_historico([{"cod": 61}])
    body = _guardado_comprimido(mock_post)
    assert body == [{"cod": 1}, {"cod": 61}]


def test_guardar_historico_arranca_vacio_si_no_hay_clave_previa(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("archivar_no_ejecutadas.requests.get") as mock_get, \
         patch("archivar_no_ejecutadas.requests.post") as mock_post:
        mock_get.return_value.json.return_value = {"result": None}
        mock_get.return_value.raise_for_status = lambda: None
        mock_post.return_value.raise_for_status = lambda: None
        _guardar_historico([{"cod": 61}])
    body = _guardado_comprimido(mock_post)
    assert body == [{"cod": 61}]


def test_run_procesa_todas_las_empresas_del_excel_por_defecto(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx")
    assert mock_client.get_lists.call_count == 2
    registros = mock_guardar.call_args.args[0]
    assert len(registros) == 2  # una tarea archivada por sucursal


def test_run_filtra_por_empresa(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    mock_client.get_lists.assert_called_once_with("f1")
    assert len(mock_guardar.call_args.args[0]) == 1


def test_run_dry_run_nunca_llama_guardar_historico(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        run("dummy.xlsx", dry_run=True)
    mock_guardar.assert_not_called()


def test_run_continua_tras_error_en_una_sucursal_y_sale_con_codigo_1(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    mock_client.get_all_tasks.side_effect = [Exception("429 boom"), mock_client.get_all_tasks.return_value]
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico"):
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1


def test_run_continua_tras_error_en_get_lists_de_una_empresa_y_sale_con_codigo_1(monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    mock_client.get_lists.side_effect = lambda folder_id: (
        (_ for _ in ()).throw(Exception("429 boom")) if folder_id == "f1"
        else [{"id": "l2", "name": "MATRIZ"}]
    )
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico") as mock_guardar:
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
    # NEOMARKET SA (f2) se procesó igual pese al fallo de APOLO IMPORT SA (f1)
    mock_guardar.assert_called_once()
    registros = mock_guardar.call_args.args[0]
    assert len(registros) == 1
    assert registros[0]["empresa"] == "NEOMARKET SA"


def test_run_avisa_si_empresa_filtro_no_existe_en_excel(monkeypatch, capsys):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT S.A."])  # typo: punto extra
    salida = capsys.readouterr().out
    assert "[WARN]" in salida
    assert "APOLO IMPORT S.A." in salida
    # No procesa ninguna empresa: el filtro no matcheo nada real.
    mock_client.get_lists.assert_not_called()


def test_run_no_avisa_cuando_todas_las_empresas_del_filtro_existen(capsys, monkeypatch):
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico"):
        run("dummy.xlsx", empresas_filtro=["APOLO IMPORT SA"])
    assert "[WARN]" not in capsys.readouterr().out


def test_run_guardar_historico_falla_no_crashea_imprime_recuperacion_y_sale_con_codigo_1(monkeypatch, capsys):
    """Finding 4: si _guardar_historico falla despues de que ClickUp ya se
    mutó (tareas archivadas), run() no debe crashear -- debe imprimir los
    registros perdidos (recuperables del log de GitHub Actions) y terminar
    con sys.exit(1) para que quede visible que algo fallo."""
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    mock_client = _mock_client_dos_empresas()
    with patch("archivar_no_ejecutadas.parse_excel", return_value=_excel_tasks()), \
         patch("archivar_no_ejecutadas.ClickUpClient", return_value=mock_client), \
         patch("archivar_no_ejecutadas.primer_dia_mes_actual", return_value=CUTOFF), \
         patch("archivar_no_ejecutadas._guardar_historico", side_effect=Exception("upstash caido")):
        try:
            run("dummy.xlsx")
            assert False, "debia salir con sys.exit(1)"
        except SystemExit as e:
            assert e.code == 1
    salida = capsys.readouterr().out
    assert "[ERROR] No se pudo guardar el histórico en Upstash: upstash caido" in salida
    assert "[RECUPERACION]" in salida
    # Los registros perdidos quedan impresos como JSON, recuperables del log.
    registros_impresos = json.loads(salida.split("[RECUPERACION]")[1].strip().split("\n")[1])
    assert registros_impresos[0]["empresa"] == "APOLO IMPORT SA"


def _mock_client_para_revertir(tareas):
    client = MagicMock()
    client.get_all_tasks.return_value = [
        {"id": "cont_1", "name": "SALA VENTA", "parent": None},
        *tareas,
    ]
    return client


def test_revertir_lista_devuelve_a_pendiente_los_cods_excluidos():
    client = _mock_client_para_revertir([
        {"id": "sub_1", "name": "Tarea 10: Arqueo caja - 2026-07-15",
         "parent": "cont_1", "status": {"status": "NO EJECUTADO", "type": "done"}},
    ])
    revertidos = revertir_lista(client, "l1", "NEOMARKET SA", "MATRIZ", dry_run=False)
    client.update_task_status.assert_called_once_with("sub_1", "PENDIENTE")
    assert revertidos == [{
        "empresa": "NEOMARKET SA", "sucursal": "MATRIZ", "sector_lista": "SALA VENTA",
        "cod": 10, "periodo": "2026-07-15",
    }]


def test_revertir_lista_no_toca_cods_no_excluidos_ni_otros_estados():
    client = _mock_client_para_revertir([
        {"id": "sub_1", "name": "Tarea 61: Verificacion cierres - 2026-07-15",
         "parent": "cont_1", "status": {"status": "NO EJECUTADO", "type": "done"}},
        {"id": "sub_2", "name": "Tarea 10: Arqueo caja - 2026-07-16",
         "parent": "cont_1", "status": {"status": "PENDIENTE", "type": "open"}},
        {"id": "sub_3", "name": "Tarea 26: Control stock - Junio 2026",
         "parent": "cont_1", "status": {"status": "EJECUTADO", "type": "closed"}},
    ])
    revertidos = revertir_lista(client, "l1", "NEOMARKET SA", "MATRIZ", dry_run=False)
    client.update_task_status.assert_not_called()
    assert revertidos == []


def test_revertir_lista_dry_run_no_escribe(capsys):
    client = _mock_client_para_revertir([
        {"id": "sub_1", "name": "Tarea 158: Control gastos - Junio 2026",
         "parent": "cont_1", "status": {"status": "NO EJECUTADO", "type": "done"}},
    ])
    revertidos = revertir_lista(client, "l1", "NEOMARKET SA", "MATRIZ", dry_run=True)
    client.update_task_status.assert_not_called()
    assert revertidos == []
    salida = capsys.readouterr().out
    assert "[DRY-RUN]" in salida
    assert "158" in salida


def test_revertir_lista_omite_nombres_no_conformes():
    client = _mock_client_para_revertir([
        {"id": "sub_manual", "name": "RR.HH.", "parent": "cont_1",
         "status": {"status": "NO EJECUTADO", "type": "done"}},
    ])
    assert revertir_lista(client, "l1", "NEOMARKET SA", "MATRIZ", dry_run=False) == []


def test_revertir_lista_continua_tras_error_en_una_tarea(capsys):
    client = _mock_client_para_revertir([
        {"id": "sub_1", "name": "Tarea 10: Arqueo caja - 2026-07-15",
         "parent": "cont_1", "status": {"status": "NO EJECUTADO", "type": "done"}},
        {"id": "sub_2", "name": "Tarea 10: Arqueo caja - 2026-07-16",
         "parent": "cont_1", "status": {"status": "NO EJECUTADO", "type": "done"}},
    ])
    client.update_task_status.side_effect = [Exception("500 boom"), None]
    revertidos = revertir_lista(client, "l1", "NEOMARKET SA", "MATRIZ", dry_run=False)
    assert len(revertidos) == 1
    assert revertidos[0]["periodo"] == "2026-07-16"
    assert "[ERROR]" in capsys.readouterr().out


def test_purgar_historico_saca_solo_los_registros_revertidos():
    historico = [
        {"empresa": "NEOMARKET SA", "sucursal": "MATRIZ", "sector_lista": "SALA VENTA",
         "cod": 10, "periodo": "2026-07-15", "archivado_en": "x"},
        {"empresa": "NEOMARKET SA", "sucursal": "MATRIZ", "sector_lista": "DEPOSITO",
         "cod": 10, "periodo": "2026-07-15", "archivado_en": "x"},
        {"empresa": "NEOMARKET SA", "sucursal": "MATRIZ", "sector_lista": "SALA VENTA",
         "cod": 61, "periodo": "2026-07-15", "archivado_en": "x"},
    ]
    revertidos = [{"empresa": "NEOMARKET SA", "sucursal": "MATRIZ",
                   "sector_lista": "SALA VENTA", "cod": 10, "periodo": "2026-07-15"}]
    env = {"UPSTASH_REDIS_REST_URL": "http://up", "UPSTASH_REDIS_REST_TOKEN": "t"}
    with patch.dict(archivar_no_ejecutadas.os.environ, env), patch.object(
            archivar_no_ejecutadas.requests, "get") as mock_get, patch.object(
            archivar_no_ejecutadas.requests, "post") as mock_post:
        mock_get.return_value.json.return_value = {"result": json.dumps(historico)}
        _purgar_historico(revertidos)
    enviado = _guardado_comprimido(mock_post)
    # El sector_lista es parte de la clave: la de DEPOSITO no se toca aunque
    # comparta empresa/sucursal/cod/periodo con la revertida.
    assert [(h["sector_lista"], h["cod"]) for h in enviado] == [("DEPOSITO", 10), ("SALA VENTA", 61)]


def test_es_candidata_false_si_ya_esta_en_no_ejecutado():
    """NO EJECUTADO es status type "done", no "closed", asi que una tarea ya
    archivada volvia a salir candidata y su registro se duplicaba en
    panel:historico_no_ejecutadas en cada corrida. En la operacion normal esta
    enmascarado (purgar_instancias_antiguas.py la borra un mes despues, antes de
    que llegue un segundo archivado), y solo muerde con una poblacion que
    sobrevive a la purga -- medido el 2026-09-08 sobre las 3 instancias de
    CAMARAS/BOX MARIANO restauradas de un archivado manual en la UI, que ya
    estaban en el historico desde el 05/08. Mismo criterio que open_subtareas en
    reasignar_auditor.py, que tambien excluye ("closed", "done")."""
    assert es_candidata(_task(status_type="done"), "Diario", cod=61, cutoff=CUTOFF) is False


def test_guardar_historico_entiende_el_historico_ya_comprimido(monkeypatch):
    monkeypatch.setenv("UPSTASH_REDIS_REST_URL", "https://x.upstash.io")
    monkeypatch.setenv("UPSTASH_REDIS_REST_TOKEN", "tok123")
    with patch("archivar_no_ejecutadas.requests.get") as mock_get, \
         patch("archivar_no_ejecutadas.requests.post") as mock_post:
        mock_get.return_value.json.return_value = {"result": comprimir([{"cod": 1}])}
        mock_get.return_value.raise_for_status = lambda: None
        mock_post.return_value.raise_for_status = lambda: None
        _guardar_historico([{"cod": 61}])
    assert _guardado_comprimido(mock_post) == [{"cod": 1}, {"cod": 61}]
