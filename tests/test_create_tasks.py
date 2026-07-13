from unittest.mock import patch

import create_tasks


def _tarea_bajo_demanda():
    return {
        "cod": 82, "nombre": "Revision especial", "tipo": "CAMPO", "area": "Finanzas",
        "frecuencia": "S/necesidad", "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ",
        "sector": "", "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
        "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }


def test_dry_run_s_necesidad_no_genera_periodos(capsys):
    with patch("create_tasks.parse_excel", return_value=[_tarea_bajo_demanda()]):
        create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx")
    out = capsys.readouterr().out
    assert "S/necesidad — no genera periodos fijos." in out
    assert "Periodos a crear: 0" not in out
    assert "Total tareas a crear: 0" in out


def test_run_resolves_space_by_fixed_constant(monkeypatch):
    from unittest.mock import patch, MagicMock
    from renovar_tareas import CLICKUP_SPACE_NAME

    tarea = {
        "cod": 1, "nombre": "X", "empresa": "APOLO IMPORT SA", "sucursal": None,
        "sector": "", "correos": [], "criterios": [], "tipo": "", "area": "",
        "frecuencia": "Mensual", "metodologia": "", "premisas": "", "evidencia_instruc": "",
    }
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}

    with patch("create_tasks.parse_excel", return_value=[tarea]), \
         patch("create_tasks.ClickUpClient", return_value=mock_client):
        create_tasks.run("APOLO IMPORT SA", 2026, "dummy.xlsx")

    mock_client.get_space_by_name.assert_called_once_with("team1", CLICKUP_SPACE_NAME)


def test_run_creates_folder_once_per_empresa_list_once_per_sucursal_container_once_per_group(monkeypatch):
    from unittest.mock import patch, MagicMock

    # 2 sucursales distintas + 2 grupos (sectores distintos) dentro de la MISMA
    # sucursal ("BOX SAN JOSE"), para poder distinguir "una vez por empresa" de
    # "una vez por sucursal" y "una vez por sucursal" de "una vez por grupo".
    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "SALA VENTA", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 65, "nombre": "Arqueo fondo fijo", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "DEPOSITO", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 70, "nombre": "Arqueo caja fuerte", "empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1}
    mock_client.get_or_create_folder.return_value = "folder_1"
    # Un list_id distinto por sucursal (nombre incluido), para poder verificar
    # que las 2 sucursales NO terminan compartiendo lista.
    mock_client.create_list.side_effect = lambda folder_id, sucursal: f"list_{sucursal}"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    # Ninguna tarea contenedora preexistente: los 3 grupos pasan por create_task.
    mock_client.get_all_tasks.return_value = []
    mock_client.create_task.side_effect = [f"container_{i}" for i in range(10)]

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run") as mock_renovar_run:
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    # Folder: una sola vez pese a 2 sucursales.
    mock_client.get_or_create_folder.assert_called_once_with(mock_client.get_space_by_name.return_value, "NEOMARKET SA")

    # Lista: una vez por sucursal (2 sucursales -> 2 listas), con las 2 sucursales
    # distintas como argumento — nunca colapsadas en una sola lista compartida.
    assert mock_client.create_list.call_count == 2
    sucursales_llamadas = {call.args[1] for call in mock_client.create_list.call_args_list}
    assert sucursales_llamadas == {"BOX SAN JOSE", "BOX MINGA GUAZU"}
    folder_ids_llamados = {call.args[0] for call in mock_client.create_list.call_args_list}
    assert folder_ids_llamados == {"folder_1"}

    # renovar_run: una llamada por tarea (3 tareas en total).
    assert mock_renovar_run.call_count == 3
    por_cod = {call.kwargs["tarea_def"]["cod"]: call.kwargs for call in mock_renovar_run.call_args_list}

    # Las 2 tareas de "BOX SAN JOSE" (sectores SALA VENTA / DEPOSITO) comparten
    # la misma lista de su sucursal...
    assert por_cod[55]["list_id"] == por_cod[65]["list_id"] == "list_BOX SAN JOSE"
    # ...pero cada grupo/sector obtiene su PROPIO contenedor — no se colapsan en uno solo.
    assert por_cod[55]["container_id"] != por_cod[65]["container_id"]

    # La tarea de la otra sucursal cae en una lista distinta.
    assert por_cod[70]["list_id"] == "list_BOX MINGA GUAZU"
    assert por_cod[70]["list_id"] != por_cod[55]["list_id"]


def test_responsables_for_sucursal_returns_sorted_unique_emails():
    suc_tasks = [
        {"correos": ["b@apolo.com.py", "a@apolo.com.py"]},
        {"correos": ["a@apolo.com.py"]},
    ]
    assert create_tasks._responsables_for_sucursal(suc_tasks) == ["a@apolo.com.py", "b@apolo.com.py"]


def test_share_list_with_responsables_calls_add_guest_for_each_known_email(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    client.add_guest_to_list.return_value = True
    members = {"a@apolo.com.py": 111, "b@apolo.com.py": 222}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE",
                                                ["a@apolo.com.py", "b@apolo.com.py"], members)

    client.add_guest_to_list.assert_any_call("list_1", 111)
    client.add_guest_to_list.assert_any_call("list_1", 222)
    out = capsys.readouterr().out
    assert "[OK]" in out


def test_share_list_with_responsables_warns_on_unknown_email(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    members = {}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE", ["x@apolo.com.py"], members)

    client.add_guest_to_list.assert_not_called()
    out = capsys.readouterr().out
    assert "[WARN]" in out


def test_share_list_with_responsables_prints_manual_action_on_api_failure(capsys):
    from unittest.mock import MagicMock
    client = MagicMock()
    client.add_guest_to_list.return_value = False
    members = {"a@apolo.com.py": 111}

    create_tasks._share_list_with_responsables(client, "list_1", "CDE", ["a@apolo.com.py"], members)

    out = capsys.readouterr().out
    assert "[ACCIÓN MANUAL]" in out


def test_run_shares_new_list_with_responsables_from_excel(monkeypatch):
    from unittest.mock import patch, MagicMock

    tareas = [
        {"cod": 70, "nombre": "Arqueo caja fuerte", "empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": ["auditor9@apolo.com.py"], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setenv("CLICKUP_ADMIN_EMAIL", "admin@apolo.com.py")

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1, "auditor9@apolo.com.py": 9}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = []
    mock_client.create_task.return_value = "container_1"
    mock_client.add_guest_to_list.return_value = True

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run"):
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    mock_client.add_guest_to_list.assert_called_once_with("list_1", 9)


def test_run_calls_renovar_run_with_assign_false():
    from unittest.mock import patch, MagicMock
    import os

    tareas = [
        {"cod": 70, "nombre": "Arqueo caja fuerte", "empresa": "NEOMARKET SA", "sucursal": "BOX MINGA GUAZU",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
         "correos": ["auditor9@apolo.com.py"], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    os.environ["CLICKUP_API_KEY"] = "key"
    os.environ["CLICKUP_TEAM_ID"] = "team1"
    os.environ["CLICKUP_ADMIN_EMAIL"] = "admin@apolo.com.py"

    mock_client = MagicMock()
    mock_client.get_members.return_value = {"admin@apolo.com.py": 1, "auditor9@apolo.com.py": 9}
    mock_client.get_or_create_folder.return_value = "folder_1"
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = []
    mock_client.create_task.return_value = "container_1"
    mock_client.add_guest_to_list.return_value = True

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run") as mock_renovar_run:
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx")

    assert mock_renovar_run.call_args.kwargs["assign"] is False
