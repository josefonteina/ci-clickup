import pytest
import requests
from unittest.mock import patch, MagicMock
import clickup_api
from clickup_api import ClickUpClient

BASE = "https://api.clickup.com/api/v2"

@pytest.fixture
def client():
    return ClickUpClient("pk_test_key")

def mock_response(data: dict, status: int = 200) -> MagicMock:
    m = MagicMock()
    m.status_code = status
    m.json.return_value = data
    m.raise_for_status = MagicMock()
    return m

def test_get_members_returns_email_to_id_map(client):
    members_data = {
        "team": {
            "members": [
                {"user": {"id": 111, "email": "a@apolo.com.py"}},
                {"user": {"id": 222, "email": "b@apolo.com.py"}},
            ]
        }
    }
    with patch('requests.Session.request', return_value=mock_response(members_data)):
        result = client.get_members("90171024921")
    assert result == {"a@apolo.com.py": 111, "b@apolo.com.py": 222}

def test_get_or_create_folder_creates_when_not_exists(client):
    folders_data = {"folders": []}
    create_data = {"id": "folder_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(folders_data),
        mock_response(create_data),
    ]):
        folder_id = client.get_or_create_folder("90176162847", "APOLO IMPORT SA")
    assert folder_id == "folder_abc"

def test_get_or_create_folder_reuses_existing(client):
    folders_data = {"folders": [{"id": "existing_folder", "name": "APOLO IMPORT SA"}]}
    with patch('requests.Session.request', return_value=mock_response(folders_data)):
        folder_id = client.get_or_create_folder("90176162847", "APOLO IMPORT SA")
    assert folder_id == "existing_folder"

def test_create_list_returns_list_id(client):
    list_data = {"id": "list_xyz"}
    with patch('requests.Session.request', return_value=mock_response(list_data)):
        list_id = client.create_list("folder_abc", "CONTROLES 2026")
    assert list_id == "list_xyz"

def test_create_task_returns_task_id(client):
    task_data = {"id": "task_123"}
    with patch('requests.Session.request', return_value=mock_response(task_data)):
        task_id = client.create_task(
            list_id="list_xyz",
            name="Tarea 2: Conciliación [ENE 2026]",
            assignee_ids=[111],
            start_ms=1767225600000,
            due_ms=1769731199000,
            private=True,
            custom_fields=[],
        )
    assert task_id == "task_123"

def test_create_task_omite_due_date_si_es_none(client):
    task_data = {"id": "task_123"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="Tarea 82: Revision especial - 2026-07-02",
            assignee_ids=[111],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert "due_date" not in payload
    assert "due_date_time" not in payload
    assert payload["start_date"] == 1767225600000

def test_create_labels_field_returns_id_and_option_map(client):
    no_fields = {"fields": []}
    created_field = {
        "field": {
            "id": "field_labels_1",
            "name": "CRITERIOS CUMPLIDOS",
            "type": "labels",
            "type_config": {
                "options": [
                    {"id": "opt_a", "label": "Criterio A", "color": "#FF0000"},
                    {"id": "opt_b", "label": "Criterio B", "color": "#FF7F00"},
                ]
            }
        }
    }
    with patch('requests.Session.request', side_effect=[
        mock_response(no_fields),
        mock_response(created_field),
    ]):
        field_id, opts = client.create_labels_field("list_xyz", "CRITERIOS CUMPLIDOS", ["Criterio A", "Criterio B"])
    assert field_id == "field_labels_1"
    assert opts == {"Criterio A": "opt_a", "Criterio B": "opt_b"}

def test_create_labels_field_reuses_existing(client):
    existing_fields = {
        "fields": [{
            "id": "field_labels_1",
            "name": "CRITERIOS CUMPLIDOS",
            "type": "labels",
            "type_config": {
                "options": [
                    {"id": "opt_a", "label": "Criterio A", "color": "#FF0000"},
                ]
            }
        }]
    }
    with patch('requests.Session.request', return_value=mock_response(existing_fields)):
        field_id, opts = client.create_labels_field("list_xyz", "CRITERIOS CUMPLIDOS", ["Criterio A"])
    assert field_id == "field_labels_1"
    assert opts == {"Criterio A": "opt_a"}

def test_create_list_view_creates_when_not_exists(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]):
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"


def test_create_list_view_updates_existing_instead_of_skipping(client):
    """Idempotente pero no un no-op: si "Vista CI" ya existe, la actualiza
    (PUT) con el grouping/filters/columns mas recientes en vez de dejarla
    tal cual — asi una corrida posterior que cambie el agrupamiento o los
    filtros default se ve reflejada en listas que ya tenian la vista creada
    (ver commits 8a483b8, cb4b589, a15c3e9: agrupar por estado, mostrar
    cerradas por defecto, no resetear columns al actualizar)."""
    existing_views = {"views": [{"id": "view_abc", "name": "Vista CI"}]}
    put_response = {"id": "view_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(existing_views),
        mock_response(put_response),
    ]) as mock_req:
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"
    calls = mock_req.call_args_list
    assert len(calls) == 2  # GET para buscarla, PUT para actualizarla
    assert calls[1][0][0] == "PUT"
    assert "/view/view_abc" in calls[1][0][1]
    put_payload = calls[1][1]["json"]
    assert put_payload["grouping"] == {"field": "status", "dir": 1, "collapsed": [], "ignore": False}
    assert put_payload["filters"] == {"op": "AND", "fields": [], "show_closed": True}
    assert put_payload["columns"]["fields"]  # no se resetean a vacio al actualizar


def test_create_list_view_preserves_manual_filters_on_existing_view(client):
    """El usuario agrega a mano en la UI de ClickUp un filtro "Status is not
    EJECUTADO / NO EJECUTADO" en la Vista CI para no ver tareas archivadas
    entre las pendientes. Antes de este fix, create_list_view sobreescribia
    filters con el default hardcodeado ({"fields": []}) en cada corrida diaria
    del cron, borrando ese filtro manual sin que el usuario se diera cuenta."""
    filtro_manual = {
        "op": "AND",
        "fields": [{"field": "status", "op": "NOT ANY", "values": ["ejecutado", "no ejecutado"]}],
        "show_closed": True,
    }
    existing_views = {"views": [{"id": "view_abc", "name": "Vista CI", "filters": filtro_manual}]}
    put_response = {"id": "view_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(existing_views),
        mock_response(put_response),
    ]) as mock_req:
        client.create_list_view("list_xyz")
    put_payload = mock_req.call_args_list[1][1]["json"]
    assert put_payload["filters"] == filtro_manual


def test_create_list_view_only_contains_builtin_cols(client):
    # ClickUp API v2 rejects custom field IDs in columns payload — only built-in fields accepted
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    BUILT_IN = {"priority", "startDate", "tag", "timeEstimate", "assignee", "dueDate", "dateUpdated"}
    for ids in [["fid_1", "fid_2"], None]:
        with patch('requests.Session.request', side_effect=[
            mock_response(no_views),
            mock_response(created_view),
        ]) as mock_req:
            client.create_list_view("list_xyz", custom_field_ids=ids)
        post_payload = mock_req.call_args_list[1][1]["json"]
        unknown_cols = [f for f in post_payload["columns"]["fields"] if f["field"] not in BUILT_IN]
        assert unknown_cols == []

def test_get_space_by_name_returns_id(client):
    spaces_data = {"spaces": [
        {"id": "space_apolo", "name": "APOLO IMPORT SA"},
        {"id": "space_neo", "name": "NEOMARKET SA"},
    ]}
    with patch('requests.Session.request', return_value=mock_response(spaces_data)):
        space_id = client.get_space_by_name("90171024921", "APOLO IMPORT SA")
    assert space_id == "space_apolo"

def test_get_space_by_name_raises_when_not_found(client):
    spaces_data = {"spaces": [{"id": "space_neo", "name": "NEOMARKET SA"}]}
    with patch('requests.Session.request', return_value=mock_response(spaces_data)):
        with pytest.raises(ValueError, match="APOLO IMPORT SA"):
            client.get_space_by_name("90171024921", "APOLO IMPORT SA")


def test_get_retries_on_429_then_succeeds(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({"folders": []})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        result = client.get_folders("space_1")
    assert result == []
    assert len(mock_req.call_args_list) == 2


def test_get_raises_after_exhausting_retries_on_429(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    always_429 = MagicMock()
    always_429.status_code = 429
    always_429.headers = {}
    always_429.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    with patch('requests.Session.request', return_value=always_429) as mock_req:
        with pytest.raises(requests.exceptions.HTTPError):
            client.get_folders("space_1")
    assert len(mock_req.call_args_list) == 6


def test_get_honors_retry_after_header_on_429(client, monkeypatch):
    sleeps = []
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: sleeps.append(s))
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {"Retry-After": "5"}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({"folders": []})
    with patch('requests.Session.request', side_effect=[too_many, success]):
        result = client.get_folders("space_1")
    assert result == []
    assert sleeps == [5.0]


def test_post_retries_on_429_then_succeeds(client, monkeypatch):
    """create_task usa _post — debe reintentar ante 429 igual que _get, no
    crashear la corrida entera (incidente 2026-07-29: solo _get tenia retry)."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({"id": "task_123"})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        task_id = client.create_task(
            list_id="list_xyz", name="X", assignee_ids=[],
            start_ms=1767225600000, due_ms=None, private=True, custom_fields=[],
        )
    assert task_id == "task_123"
    assert len(mock_req.call_args_list) == 2


def test_put_retries_on_429_then_succeeds(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        client.update_task_status("task_1", "EJECUTADO")
    assert len(mock_req.call_args_list) == 2


def test_delete_task_retries_on_429_then_succeeds(client, monkeypatch):
    """Reproduce el error real: DELETE /task/{id} devolviendo 429 durante
    renovar_tareas.py (_run_bajo_demanda reemplazando una instancia vieja)."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        client.delete_task("86e2hbkm1")
    assert len(mock_req.call_args_list) == 2


def test_delete_task_raises_after_exhausting_retries_on_429(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    always_429 = MagicMock()
    always_429.status_code = 429
    always_429.headers = {}
    always_429.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    with patch('requests.Session.request', return_value=always_429) as mock_req:
        with pytest.raises(requests.exceptions.HTTPError):
            client.delete_task("86e2hbkm1")
    assert len(mock_req.call_args_list) == 6


def test_delete_list_retries_on_429_then_succeeds(client, monkeypatch):
    """delete_list llamaba a session.request directo, sin pasar por _delete
    ni por ninguna logica de retry — mismo bug, endpoint distinto."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    too_many = MagicMock()
    too_many.status_code = 429
    too_many.headers = {}
    too_many.raise_for_status.side_effect = requests.exceptions.HTTPError("429")
    success = mock_response({})
    with patch('requests.Session.request', side_effect=[too_many, success]) as mock_req:
        client.delete_list("list_xyz")
    assert len(mock_req.call_args_list) == 2


def test_get_retries_on_500_then_succeeds(client, monkeypatch):
    """Incidente real 2026-08-05: create_custom_field devolvio 500 Internal
    Server Error (falla transitoria del lado de ClickUp) durante la corrida
    de NEOMARKET SA (sucursal CD LUQUE) y no se reintento porque _request
    solo cubria 429 y timeout, no 5xx generico."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    server_error = MagicMock()
    server_error.status_code = 500
    server_error.headers = {}
    server_error.raise_for_status.side_effect = requests.exceptions.HTTPError("500")
    success = mock_response({"folders": []})
    with patch('requests.Session.request', side_effect=[server_error, success]) as mock_req:
        result = client.get_folders("space_1")
    assert result == []
    assert len(mock_req.call_args_list) == 2


def test_get_raises_after_exhausting_retries_on_500(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    always_500 = MagicMock()
    always_500.status_code = 500
    always_500.headers = {}
    always_500.raise_for_status.side_effect = requests.exceptions.HTTPError("500")
    with patch('requests.Session.request', return_value=always_500) as mock_req:
        with pytest.raises(requests.exceptions.HTTPError):
            client.get_folders("space_1")
    assert len(mock_req.call_args_list) == 6


def test_post_retries_on_503_then_succeeds(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    unavailable = MagicMock()
    unavailable.status_code = 503
    unavailable.headers = {}
    unavailable.raise_for_status.side_effect = requests.exceptions.HTTPError("503")
    success = mock_response({"id": "task_123"})
    with patch('requests.Session.request', side_effect=[unavailable, success]) as mock_req:
        task_id = client.create_task(
            list_id="list_xyz", name="X", assignee_ids=[],
            start_ms=1767225600000, due_ms=None, private=True, custom_fields=[],
        )
    assert task_id == "task_123"
    assert len(mock_req.call_args_list) == 2


def test_get_does_not_retry_on_404(client, monkeypatch):
    """4xx que no sea 429 sigue siendo un error real (no transitorio) y debe
    propagarse en el primer intento, sin retry."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    not_found = MagicMock()
    not_found.status_code = 404
    not_found.headers = {}
    not_found.raise_for_status.side_effect = requests.exceptions.HTTPError("404")
    with patch('requests.Session.request', return_value=not_found) as mock_req:
        with pytest.raises(requests.exceptions.HTTPError):
            client.get_folders("space_1")
    assert len(mock_req.call_args_list) == 1


def test_request_passes_timeout_to_session(client):
    with patch('requests.Session.request', return_value=mock_response({"folders": []})) as mock_req:
        client.get_folders("space_1")
    assert mock_req.call_args_list[0][1]["timeout"] == clickup_api.REQUEST_TIMEOUT


def test_get_retries_on_read_timeout_then_succeeds(client, monkeypatch):
    """Sin timeout configurado, una request colgada esperaba indefinidamente;
    con timeout configurado, un Read timed out debe reintentar como el 429,
    no crashear la corrida (visto en real: create_custom_field colgado durante
    la prueba de carga multiempresa)."""
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    success = mock_response({"folders": []})
    with patch('requests.Session.request', side_effect=[
        requests.exceptions.ReadTimeout("Read timed out."),
        success,
    ]) as mock_req:
        result = client.get_folders("space_1")
    assert result == []
    assert len(mock_req.call_args_list) == 2


def test_get_raises_after_exhausting_retries_on_timeout(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    with patch('requests.Session.request',
               side_effect=requests.exceptions.ReadTimeout("Read timed out.")) as mock_req:
        with pytest.raises(requests.exceptions.Timeout):
            client.get_folders("space_1")
    assert len(mock_req.call_args_list) == 6


def test_post_retries_on_connect_timeout_then_succeeds(client, monkeypatch):
    monkeypatch.setattr('clickup_api.time.sleep', lambda s: None)
    success = mock_response({"id": "task_123"})
    with patch('requests.Session.request', side_effect=[
        requests.exceptions.ConnectTimeout("Connection timed out."),
        success,
    ]) as mock_req:
        task_id = client.create_task(
            list_id="list_xyz", name="X", assignee_ids=[],
            start_ms=1767225600000, due_ms=None, private=True, custom_fields=[],
        )
    assert task_id == "task_123"
    assert len(mock_req.call_args_list) == 2


def test_get_folders_returns_list(client):
    data = {"folders": [{"id": "f1", "name": "PANEL BOX MINGA GUAZU"}]}
    with patch('requests.Session.request', return_value=mock_response(data)):
        folders = client.get_folders("space_1")
    assert folders == [{"id": "f1", "name": "PANEL BOX MINGA GUAZU"}]


def test_get_lists_returns_list(client):
    data = {"lists": [{"id": "l1", "name": "SALA VENTA"}]}
    with patch('requests.Session.request', return_value=mock_response(data)):
        lists = client.get_lists("folder_1")
    assert lists == [{"id": "l1", "name": "SALA VENTA"}]


def test_get_task_detail_returns_raw_task(client):
    data = {"id": "task_1", "name": "Tarea 55: X - Semana 26 2026", "custom_fields": []}
    with patch('requests.Session.request', return_value=mock_response(data)):
        task = client.get_task_detail("task_1")
    assert task == data


def test_create_task_sends_parent_when_provided(client):
    task_data = {"id": "subtask_1"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="Tarea 52: Arqueo sorpresivo a cajeros - Semana 27 2026",
            assignee_ids=[111],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
            parent="container_1",
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload["parent"] == "container_1"


def test_create_task_omits_parent_when_not_provided(client):
    task_data = {"id": "container_1"}
    with patch('requests.Session.request', return_value=mock_response(task_data)) as mock_req:
        client.create_task(
            list_id="list_xyz",
            name="TESORERIA",
            assignee_ids=[],
            start_ms=1767225600000,
            due_ms=None,
            private=True,
            custom_fields=[],
        )
    payload = mock_req.call_args_list[0][1]["json"]
    assert "parent" not in payload


def test_get_all_tasks_without_subtasks_omits_query_param(client):
    with patch('requests.Session.request', return_value=mock_response({"tasks": []})) as mock_req:
        client.get_all_tasks("list_xyz")
    url = mock_req.call_args_list[0][0][1]
    assert "subtasks=true" not in url


def test_get_all_tasks_with_subtasks_adds_query_param(client):
    with patch('requests.Session.request', return_value=mock_response({"tasks": []})) as mock_req:
        client.get_all_tasks("list_xyz", include_subtasks=True)
    url = mock_req.call_args_list[0][0][1]
    assert "subtasks=true" in url


def test_update_task_assignees_sends_add_and_rem(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_task_assignees("task_1", add=[222], rem=[111])
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload == {"assignees": {"add": [222], "rem": [111]}}


def test_update_task_assignees_defaults_empty_lists(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_task_assignees("task_1")
    payload = mock_req.call_args_list[0][1]["json"]
    assert payload == {"assignees": {"add": [], "rem": []}}


def test_add_guest_to_list_returns_true_on_success(client):
    with patch('requests.Session.request', return_value=mock_response({})):
        result = client.add_guest_to_list("list_xyz", 222)
    assert result is True


def test_add_guest_to_list_sends_permission_level_and_endpoint(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.add_guest_to_list("list_xyz", 222)
    url = mock_req.call_args_list[0][0][1]
    assert url == f"{BASE}/list/list_xyz/guest/222"
    assert mock_req.call_args_list[0][1]["json"] == {"permission_level": "view"}


def test_add_guest_to_list_returns_false_on_error(client):
    forbidden = MagicMock()
    forbidden.status_code = 403
    forbidden.raise_for_status.side_effect = requests.exceptions.HTTPError("403")
    with patch('requests.Session.request', return_value=forbidden):
        result = client.add_guest_to_list("list_xyz", 222)
    assert result is False


def test_remove_guest_from_list_returns_true_on_success(client):
    with patch('requests.Session.request', return_value=mock_response({})):
        result = client.remove_guest_from_list("list_xyz", 111)
    assert result is True


def test_remove_guest_from_list_calls_delete_on_correct_endpoint(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.remove_guest_from_list("list_xyz", 111)
    method = mock_req.call_args_list[0][0][0]
    url = mock_req.call_args_list[0][0][1]
    assert method == "DELETE"
    assert url == f"{BASE}/list/list_xyz/guest/111"


def test_remove_guest_from_list_returns_false_on_error(client):
    forbidden = MagicMock()
    forbidden.status_code = 403
    forbidden.raise_for_status.side_effect = requests.exceptions.HTTPError("403")
    with patch('requests.Session.request', return_value=forbidden):
        result = client.remove_guest_from_list("list_xyz", 111)
    assert result is False


def test_statuses_includes_no_ejecutado():
    from clickup_api import STATUSES
    no_ejecutado = next((s for s in STATUSES if s["status"] == "NO EJECUTADO"), None)
    assert no_ejecutado is not None
    # type "done", no "closed": ClickUp rechaza el override de statuses con
    # 400 "Closed is a required status type and there can only be one" si
    # hay más de un status type=closed (confirmado contra la API real el
    # 2026-08-01) — EJECUTADO ya ocupa el único "closed" que exige isCumplida.
    assert no_ejecutado["type"] == "done"


def test_statuses_has_exactly_one_closed_type():
    from clickup_api import STATUSES
    closed = [s for s in STATUSES if s["type"] == "closed"]
    assert len(closed) == 1


def test_update_list_name_sends_put_with_name(client):
    with patch('requests.Session.request', return_value=mock_response({})) as mock_req:
        client.update_list_name("list_xyz", "BOX MATRIZ")
    method = mock_req.call_args_list[0][0][0]
    url = mock_req.call_args_list[0][0][1]
    payload = mock_req.call_args_list[0][1]["json"]
    assert method == "PUT"
    assert url == f"{BASE}/list/list_xyz"
    assert payload == {"name": "BOX MATRIZ"}


def test_get_archived_tasks_pide_archived_true(client):
    """Las contenedoras/subtareas archivadas son invisibles para get_all_tasks
    (la API v2 asume archived=false) — este es el único punto que las pide."""
    with patch('requests.Session.request', return_value=mock_response({"tasks": []})) as req:
        client.get_archived_tasks("list_xyz")
    url = req.call_args.args[1] if len(req.call_args.args) > 1 else req.call_args.kwargs["url"]
    assert "archived=true" in url
    assert "/list/list_xyz/task" in url


def test_unarchive_task_manda_archived_false(client):
    with patch('requests.Session.request', return_value=mock_response({})) as req:
        client.unarchive_task("task_123")
    assert req.call_args.kwargs["json"] == {"archived": False}


def test_delete_folder_usa_el_endpoint_de_folder(client):
    """Borra el Folder, nunca sus listas: el borrado en cascada se hace explicito
    con delete_list, despues de filtrar que lista es de que empresa."""
    success = mock_response({})
    with patch('requests.Session.request', return_value=success) as mock_req:
        client.delete_folder("f_123")
    metodo, url = mock_req.call_args[0][0], mock_req.call_args[0][1]
    assert metodo == "DELETE"
    assert url.endswith("/folder/f_123")
