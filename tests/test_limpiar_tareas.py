from unittest.mock import patch, MagicMock

import limpiar_tareas


def test_main_borra_solo_folder_de_la_empresa_indicada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [
                {"id": "f_neo", "name": "NEOMARKET SA"},
                {"id": "f_apolo", "name": "APOLO IMPORT SA"},
            ]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    assert mock_client.delete_list.call_count == 2
    mock_client.delete_list.assert_any_call("l1")
    mock_client.delete_list.assert_any_call("l2")
    out = capsys.readouterr().out
    assert "APOLO IMPORT SA" not in out


def test_main_con_sucursal_borra_solo_esa_lista(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "NEOMARKET SA", "--sucursal", "BOX SAN JOSE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"

    def fake_get(path):
        if path == "/space/space_1/folder":
            return {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}
        return {"lists": [{"id": "l1", "name": "BOX SAN JOSE"}, {"id": "l2", "name": "BOX MINGA GUAZU"}]}

    mock_client._get.side_effect = fake_get

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_called_once_with("l1")


def test_main_sin_folder_coincidente_no_borra_nada(monkeypatch, capsys):
    import sys

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "limpiar_tareas.py", "--empresa", "EMPRESA INEXISTENTE",
    ])

    mock_client = MagicMock()
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client._get.return_value = {"folders": [{"id": "f_neo", "name": "NEOMARKET SA"}]}

    with patch("limpiar_tareas.ClickUpClient", return_value=mock_client):
        limpiar_tareas.main()

    mock_client.delete_list.assert_not_called()
    out = capsys.readouterr().out
    assert "No se encontraron folders" in out
