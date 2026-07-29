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


def test_run_calls_renovar_run_with_assign_true():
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

    assert mock_renovar_run.call_args.kwargs["assign"] is True


def test_dry_run_returns_total_periodos():
    tareas = [
        {"cod": 90, "nombre": "Auditoria general", "tipo": "", "area": "", "frecuencia": "Anual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "", "correos": [], "criterios": [],
         "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 91, "nombre": "Otra auditoria", "tipo": "", "area": "", "frecuencia": "Anual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "", "correos": [], "criterios": [],
         "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    with patch("create_tasks.parse_excel", return_value=tareas):
        total = create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx")
    assert total == 2


def test_main_con_empresa_explicita_llama_dry_run_por_cada_una(monkeypatch, capsys):
    import sys
    monkeypatch.setattr(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "DUCHEFF SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ])

    tareas = [{"empresa": "APOLO IMPORT SA"}, {"empresa": "DUCHEFF SA"}]

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.dry_run", return_value=3) as mock_dry_run:
        create_tasks.main()

    empresas_llamadas = [call.args[0] for call in mock_dry_run.call_args_list]
    assert empresas_llamadas == ["APOLO IMPORT SA", "DUCHEFF SA"]
    out = capsys.readouterr().out
    assert "Total de periodos a crear (todas las empresas): 6" in out


def test_main_con_todas_excluye_las_indicadas():
    import sys
    from unittest.mock import patch as _patch

    tareas = [
        {"empresa": "NEOMARKET SA"},
        {"empresa": "APOLO IMPORT SA"},
        {"empresa": "DUCHEFF SA"},
    ]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--todas", "--excluir", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0) as mock_dry_run:
        create_tasks.main()

    empresas_llamadas = {call.args[0] for call in mock_dry_run.call_args_list}
    assert empresas_llamadas == {"APOLO IMPORT SA", "DUCHEFF SA"}


def test_main_continua_tras_error_en_una_empresa():
    import sys
    import pytest
    from unittest.mock import patch as _patch

    def fake_dry_run(empresa, *a, **kw):
        if empresa == "APOLO IMPORT SA":
            raise RuntimeError("boom")
        return 1

    tareas = [{"empresa": "APOLO IMPORT SA"}, {"empresa": "DUCHEFF SA"}]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "DUCHEFF SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", side_effect=fake_dry_run) as mock_dry_run:
        with pytest.raises(SystemExit) as exc_info:
            create_tasks.main()

    assert exc_info.value.code == 1
    assert mock_dry_run.call_count == 2


# ---------------------------------------------------------------------------
# Finding 1: --excluir con un nombre que no coincide con ninguna empresa del
# Excel debe advertir (en vez de fallar en silencio).
# ---------------------------------------------------------------------------

def test_main_con_todas_excluir_nombre_inexistente_advierte(capsys):
    import sys
    from unittest.mock import patch as _patch

    tareas = [
        {"empresa": "NEOMARKET SA"},
        {"empresa": "APOLO IMPORT SA"},
    ]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--todas", "--excluir", "NEOMARKET",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0) as mock_dry_run:
        create_tasks.main()

    # El typo no excluyo nada -> las 2 empresas del Excel se procesan igual.
    empresas_llamadas = {call.args[0] for call in mock_dry_run.call_args_list}
    assert empresas_llamadas == {"NEOMARKET SA", "APOLO IMPORT SA"}

    out = capsys.readouterr().out
    assert "[WARN] --excluir 'NEOMARKET' no coincide con ninguna empresa del Excel — ignorado." in out


def test_main_con_todas_excluir_valido_no_advierte(capsys):
    import sys
    from unittest.mock import patch as _patch

    tareas = [
        {"empresa": "NEOMARKET SA"},
        {"empresa": "APOLO IMPORT SA"},
    ]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--todas", "--excluir", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0):
        create_tasks.main()

    out = capsys.readouterr().out
    assert "[WARN]" not in out


# ---------------------------------------------------------------------------
# Finding 2: una empresa pedida (por --empresa o resuelta via --todas) que no
# tiene ninguna fila en el Excel debe marcarse como error SIN llamar a
# dry_run()/run() -> nunca debe llegar a crear un folder en ClickUp.
# ---------------------------------------------------------------------------

def test_main_empresa_inexistente_en_excel_no_llama_dry_run(capsys):
    import sys
    import pytest
    from unittest.mock import patch as _patch

    tareas = [{"empresa": "APOLO IMPORT SA"}]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "EMPRESA TYPO SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=1) as mock_dry_run:
        # La empresa typo'd queda registrada como error -> main() termina con
        # sys.exit(1) (mismo comportamiento que cualquier otro error de empresa).
        with pytest.raises(SystemExit) as exc_info:
            create_tasks.main()

    assert exc_info.value.code == 1
    empresas_llamadas = [call.args[0] for call in mock_dry_run.call_args_list]
    assert empresas_llamadas == ["APOLO IMPORT SA"]

    out = capsys.readouterr().out
    assert "[ERROR] 'EMPRESA TYPO SA': no existe ninguna tarea para esa empresa en el Excel." in out


def test_main_empresa_inexistente_en_excel_no_llama_run_real():
    import sys
    import pytest
    from unittest.mock import patch as _patch

    tareas = [{"empresa": "APOLO IMPORT SA"}]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "EMPRESA TYPO SA",
        "--anio", "2026", "--excel", "dummy.xlsx",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.run") as mock_run:
        with pytest.raises(SystemExit):
            create_tasks.main()

    # run() -> get_or_create_folder nunca se llega a invocar para la empresa typo'd.
    mock_run.assert_not_called()


# ---------------------------------------------------------------------------
# Finding 3: --sucursal debe intersectarse con las sucursales reales de la
# empresa — un valor que no existe para esa empresa no debe procesar nada
# (ni crear List/campos/vista en ClickUp).
# ---------------------------------------------------------------------------

def test_dry_run_sucursal_inexistente_para_la_empresa_no_procesa_nada(capsys):
    tareas = [
        {"cod": 1, "nombre": "X", "tipo": "", "area": "", "frecuencia": "Mensual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    with patch("create_tasks.parse_excel", return_value=tareas):
        total = create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx", sucursal="CDE")

    out = capsys.readouterr().out
    # "CDE" no es una sucursal real de esta empresa -> no debe procesarse
    # como si lo fuera (antes del fix, se creaba una "Lista: CDE" vacia/bogus).
    assert "Lista: CDE" not in out
    assert "Lista: MATRIZ" not in out
    assert total == 0


def test_dry_run_sucursal_existente_procesa_solo_esa(capsys):
    tareas = [
        {"cod": 1, "nombre": "X", "tipo": "", "area": "", "frecuencia": "Mensual",
         "empresa": "APOLO IMPORT SA", "sucursal": "MATRIZ", "sector": "",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
        {"cod": 2, "nombre": "Y", "tipo": "", "area": "", "frecuencia": "Mensual",
         "empresa": "APOLO IMPORT SA", "sucursal": "CDE", "sector": "",
         "correos": [], "criterios": [], "metodologia": "", "premisas": "", "evidencia_instruc": ""},
    ]
    with patch("create_tasks.parse_excel", return_value=tareas):
        create_tasks.dry_run("APOLO IMPORT SA", 2026, "dummy.xlsx", sucursal="CDE")

    out = capsys.readouterr().out
    assert "Lista: CDE" in out
    assert "Lista: MATRIZ" not in out


def test_run_sucursal_inexistente_para_la_empresa_no_crea_ninguna_lista(monkeypatch):
    from unittest.mock import patch, MagicMock

    tareas = [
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

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run"):
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx", sucursal="CDE")

    mock_client.create_list.assert_not_called()


def test_run_sucursal_existente_crea_solo_esa_lista(monkeypatch):
    from unittest.mock import patch, MagicMock

    tareas = [
        {"cod": 55, "nombre": "Arqueo riñoneras", "empresa": "NEOMARKET SA", "sucursal": "BOX SAN JOSE",
         "sector": "", "tipo": "", "area": "", "frecuencia": "Mensual",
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
    mock_client.create_list.return_value = "list_1"
    mock_client.create_custom_field.return_value = "field_1"
    mock_client.create_dropdown_field.return_value = "resultado_1"
    mock_client.get_all_tasks.return_value = []
    mock_client.create_task.return_value = "container_1"

    with patch("create_tasks.parse_excel", return_value=tareas), \
         patch("create_tasks.ClickUpClient", return_value=mock_client), \
         patch("create_tasks.renovar_run") as mock_renovar_run:
        create_tasks.run("NEOMARKET SA", 2026, "dummy.xlsx", sucursal="BOX MINGA GUAZU")

    mock_client.create_list.assert_called_once_with("folder_1", "BOX MINGA GUAZU")
    assert mock_renovar_run.call_count == 1
    assert mock_renovar_run.call_args.kwargs["tarea_def"]["cod"] == 70


# ---------------------------------------------------------------------------
# Finding 9: --excluir pasado junto a --empresa (sin --todas) no tiene ningun
# efecto -> debe advertirlo en vez de quedarse en silencio.
# ---------------------------------------------------------------------------

def test_main_excluir_sin_todas_advierte_que_no_tiene_efecto(capsys):
    import sys
    from unittest.mock import patch as _patch

    tareas = [{"empresa": "APOLO IMPORT SA"}]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA", "--excluir", "NEOMARKET SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0):
        create_tasks.main()

    out = capsys.readouterr().out
    assert "[WARN] --excluir no tiene efecto sin --todas — se ignora." in out


def test_main_sin_excluir_no_advierte_nada_de_excluir(capsys):
    import sys
    from unittest.mock import patch as _patch

    tareas = [{"empresa": "APOLO IMPORT SA"}]

    with _patch.object(sys, "argv", [
        "create_tasks.py", "--empresa", "APOLO IMPORT SA",
        "--anio", "2026", "--excel", "dummy.xlsx", "--dry-run",
    ]), _patch("create_tasks.parse_excel", return_value=tareas), \
         _patch("create_tasks.dry_run", return_value=0):
        create_tasks.main()

    out = capsys.readouterr().out
    assert "--excluir" not in out
