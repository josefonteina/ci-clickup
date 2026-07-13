import pytest
import pandas as pd
from unittest.mock import MagicMock, patch
import reasignar_auditor
from reasignar_auditor import (
    parse_swaps, find_folder_id, find_list_id, tasks_to_reassign, reassign_task, process_swap,
    expected_correos_by_sucursal, open_subtareas, sync_sucursal,
)


def test_parse_swaps_returns_list_of_dicts(tmp_path):
    data = {
        "EMPRESA": ["APOLO IMPORT SA", "NEOMARKET SA"],
        "SUCURSAL": ["CDE", "BOX MINGA GUAZU"],
        "CORREO_ANTERIOR": ["a@apolo.com.py", "b@apolo.com.py"],
        "CORREO_NUEVO": ["c@apolo.com.py", "d@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    swaps = parse_swaps(str(path))

    assert swaps == [
        {"empresa": "APOLO IMPORT SA", "sucursal": "CDE",
         "correo_anterior": "a@apolo.com.py", "correo_nuevo": "c@apolo.com.py"},
        {"empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "correo_anterior": "b@apolo.com.py", "correo_nuevo": "d@apolo.com.py"},
    ]


def test_parse_swaps_tolera_correo_anterior_vacio(tmp_path):
    data = {
        "EMPRESA": ["NEOMARKET SA"],
        "SUCURSAL": ["BOX ABASTO"],
        "CORREO_ANTERIOR": [None],
        "CORREO_NUEVO": ["c@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    swaps = parse_swaps(str(path))

    assert swaps == [
        {"empresa": "NEOMARKET SA", "sucursal": "BOX ABASTO",
         "correo_anterior": "", "correo_nuevo": "c@apolo.com.py"},
    ]


def test_parse_swaps_missing_column_raises_value_error(tmp_path):
    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
    }
    path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(path, index=False)

    with pytest.raises(ValueError, match="CORREO_NUEVO"):
        parse_swaps(str(path))


def test_find_folder_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_folders.return_value = [
        {"id": "f_apolo", "name": "APOLO IMPORT SA"},
        {"id": "f_neo", "name": "NEOMARKET SA"},
    ]
    assert find_folder_id(client, "space_1", "NEOMARKET SA") == "f_neo"


def test_find_folder_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f_apolo", "name": "APOLO IMPORT SA"}]
    assert find_folder_id(client, "space_1", "EMPRESA INEXISTENTE") is None


def test_find_list_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_lists.return_value = [
        {"id": "l_cde", "name": "CDE"},
        {"id": "l_matriz", "name": "MATRIZ"},
    ]
    assert find_list_id(client, "folder_1", "CDE") == "l_cde"


def test_find_list_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_lists.return_value = [{"id": "l_cde", "name": "CDE"}]
    assert find_list_id(client, "folder_1", "SUCURSAL INEXISTENTE") is None


def _task(name, status_type, assignee_ids, parent="container_1"):
    return {
        "id": f"id_{name}",
        "name": name,
        "status": {"type": status_type},
        "assignees": [{"id": aid, "email": f"{aid}@apolo.com.py"} for aid in assignee_ids],
        "parent": parent,
    }


def test_tasks_to_reassign_includes_open_task_with_old_auditor():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    result = tasks_to_reassign(client, "list_1", old_id=111)
    assert [t["name"] for t in result] == ["Tarea 1"]
    client.get_all_tasks.assert_called_once_with("list_1", include_subtasks=True)


def test_tasks_to_reassign_excludes_closed_task():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_excludes_task_without_old_auditor():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [222])]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_excludes_container_without_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert tasks_to_reassign(client, "list_1", old_id=111) == []


def test_tasks_to_reassign_includes_task_with_co_responsable():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111, 999])]
    result = tasks_to_reassign(client, "list_1", old_id=111)
    assert len(result) == 1


def test_tasks_to_reassign_con_old_id_none_matchea_subtareas_sin_asignar():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    result = tasks_to_reassign(client, "list_1", old_id=None)
    assert [t["name"] for t in result] == ["Tarea 1"]


def test_tasks_to_reassign_con_old_id_none_excluye_contenedora_sin_asignar():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert tasks_to_reassign(client, "list_1", old_id=None) == []


def test_tasks_to_reassign_con_old_id_none_excluye_tareas_ya_asignadas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [999])]
    assert tasks_to_reassign(client, "list_1", old_id=None) == []


def test_reassign_task_calls_update_task_assignees():
    client = MagicMock()
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222)
    assert ok is True
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_reassign_task_dry_run_does_not_call_api():
    client = MagicMock()
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222, dry_run=True)
    assert ok is True
    client.update_task_assignees.assert_not_called()


def test_reassign_task_returns_false_on_api_error():
    client = MagicMock()
    client.update_task_assignees.side_effect = Exception("boom")
    task = _task("Tarea 1", "open", [111])
    ok = reassign_task(client, task, old_id=111, new_id=222)
    assert ok is False


def test_reassign_task_con_old_id_none_no_intenta_remover_nada():
    client = MagicMock()
    task = _task("Tarea 1", "open", [])
    ok = reassign_task(client, task, old_id=None, new_id=222)
    assert ok is True
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[])


MEMBERS = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}


def _swap(empresa="APOLO IMPORT SA", sucursal="CDE",
          correo_anterior="a@apolo.com.py", correo_nuevo="b@apolo.com.py"):
    return {"empresa": empresa, "sucursal": sucursal,
            "correo_anterior": correo_anterior, "correo_nuevo": correo_nuevo}


def test_sync_list_guest_access_shares_new_and_revokes_old(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    client.add_guest_to_list.assert_called_once_with("list_1", 222)
    client.remove_guest_from_list.assert_called_once_with("list_1", 111)
    out = capsys.readouterr().out
    assert "[OK]" in out


def test_sync_list_guest_access_prints_manual_action_when_add_fails(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = False
    client.remove_guest_from_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out
    assert "CDE" in out
    assert "b@apolo.com.py" in out


def test_sync_list_guest_access_prints_manual_action_when_remove_fails(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = False

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222,
    )

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out
    assert "a@apolo.com.py" in out


def test_sync_list_guest_access_dry_run_does_not_call_api(capsys):
    client = MagicMock()

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "a@apolo.com.py", "b@apolo.com.py",
        old_id=111, new_id=222, dry_run=True,
    )

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[DRY-RUN]" in out


def test_sync_list_guest_access_old_id_none_no_intenta_revocar(capsys):
    client = MagicMock()
    client.add_guest_to_list.return_value = True

    reasignar_auditor.sync_list_guest_access(
        client, "list_1", "CDE", "", "b@apolo.com.py",
        old_id=None, new_id=222,
    )

    client.add_guest_to_list.assert_called_once_with("list_1", 222)
    client.remove_guest_from_list.assert_not_called()


def test_process_swap_syncs_list_guest_access_even_with_zero_tasks():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = []

    process_swap(_swap(), client, "space_1", MEMBERS)

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_process_swap_dry_run_reports_guest_sync_without_calling_api(capsys):
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    process_swap(_swap(), client, "space_1", MEMBERS, dry_run=True)

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[DRY-RUN]" in out


def test_process_swap_reassigns_matching_open_tasks():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_process_swap_missing_folder_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = []

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_process_swap_missing_list_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = []

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_process_swap_unknown_email_is_error_and_skips():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]

    result = process_swap(_swap(correo_nuevo="desconocido@apolo.com.py"), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_process_swap_same_email_is_noop():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]

    result = process_swap(_swap(correo_nuevo="a@apolo.com.py"), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_all_tasks.assert_not_called()


def test_process_swap_no_matching_tasks_is_not_an_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [999])]

    result = process_swap(_swap(), client, "space_1", MEMBERS)

    assert result == {"reasignadas": 0, "errores": 0}


def test_process_swap_dry_run_does_not_call_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = process_swap(_swap(), client, "space_1", MEMBERS, dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_process_swap_correo_anterior_vacio_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 50: Arqueos de Tesorería - Julio 2026", "open", [])]
    members = {"c@apolo.com.py": 222}

    swap = {"empresa": "NEOMARKET SA", "sucursal": "BOX ABASTO",
            "correo_anterior": "", "correo_nuevo": "c@apolo.com.py"}

    result = process_swap(swap, client, "space_1", members)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 50: Arqueos de Tesorería - Julio 2026", add=[222], rem=[]
    )
    client.remove_guest_from_list.assert_not_called()


def test_main_processes_all_swaps_and_prints_total(monkeypatch, tmp_path, capsys):
    import sys

    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
        "CORREO_NUEVO": ["b@apolo.com.py"],
    }
    swaps_path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(swaps_path, index=False)

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--swaps", str(swaps_path),
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 0 errores." in out


def test_main_dry_run_does_not_call_update(monkeypatch, tmp_path, capsys):
    import sys

    data = {
        "EMPRESA": ["APOLO IMPORT SA"],
        "SUCURSAL": ["CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py"],
        "CORREO_NUEVO": ["b@apolo.com.py"],
    }
    swaps_path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(swaps_path, index=False)

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--swaps", str(swaps_path), "--dry-run",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_not_called()


def test_main_continues_after_a_row_error_and_reassigns_the_next_row(monkeypatch, tmp_path, capsys):
    import sys

    data = {
        "EMPRESA": ["NEOMARKET SA", "APOLO IMPORT SA"],
        "SUCURSAL": ["BOX MINGA GUAZU", "CDE"],
        "CORREO_ANTERIOR": ["a@apolo.com.py", "a@apolo.com.py"],
        "CORREO_NUEVO": ["b@apolo.com.py", "b@apolo.com.py"],
    }
    swaps_path = tmp_path / "swaps.xlsx"
    pd.DataFrame(data).to_excel(swaps_path, index=False)

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--swaps", str(swaps_path),
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}
    mock_client.get_space_by_name.return_value = "space_1"
    # Solo existe el folder de APOLO IMPORT SA: la fila de NEOMARKET SA
    # (procesada primero) falla por folder inexistente; la de APOLO
    # (procesada despues) debe seguir su curso normal.
    mock_client.get_folders.return_value = [{"id": "f1", "name": "APOLO IMPORT SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "CDE"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 1 errores." in out


def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_expected_correos_by_sucursal_agrupa_y_dedupe():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py", "b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, empresa="APOLO IMPORT SA")
    assert result == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_sucursal():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, sucursal="BOX AHO AHO")
    assert result == {("NEOMARKET SA", "BOX AHO AHO"): ["b@apolo.com.py"]}


def test_expected_correos_by_sucursal_sin_correos_devuelve_lista_vacia():
    tasks = [_tarea("NEOMARKET SA", "BOX ABASTO", [])]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): []}


def test_expected_correos_by_sucursal_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    assert expected_correos_by_sucursal(tasks) == {}


def test_open_subtareas_excluye_cerradas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_excluye_contenedora():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_incluye_abiertas_con_y_sin_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        _task("Tarea 1", "open", [111]),
        _task("Tarea 2", "custom", []),
    ]
    result = open_subtareas(client, "list_1")
    assert [t["name"] for t in result] == ["Tarea 1", "Tarea 2"]


def test_open_subtareas_llama_get_all_tasks_con_include_subtasks():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    open_subtareas(client, "list_xyz")
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)


SYNC_MEMBERS = {"111@apolo.com.py": 111, "222@apolo.com.py": 222}


def test_sync_sucursal_ya_coincide_no_llama_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_assignee_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111], rem=[])


def test_sync_sucursal_auditor_distinto_remueve_y_agrega():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_sync_sucursal_co_responsables_asigna_todos():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                            ["111@apolo.com.py", "222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111, 222], rem=[111])


def test_sync_sucursal_sin_cambios_no_sincroniza_guest_access():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_con_cambios_comparte_y_revoca():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_sync_sucursal_correo_no_encontrado_en_workspace_es_error():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["desconocido@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_folders.assert_not_called()


def test_sync_sucursal_sin_correos_esperados_no_hace_nada():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", [], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_folders.assert_not_called()


def test_sync_sucursal_folder_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_sync_sucursal_list_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_sync_sucursal_dry_run_no_llama_api():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1", dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()
