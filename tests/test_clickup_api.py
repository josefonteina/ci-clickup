import pytest
from unittest.mock import patch, MagicMock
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


def test_create_list_view_returns_existing_id_without_recreating(client):
    existing_views = {"views": [{"id": "view_abc", "name": "Vista CI"}]}
    with patch('requests.Session.request', return_value=mock_response(existing_views)) as mock_req:
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"
    assert len(mock_req.call_args_list) == 1  # only the GET, no DELETE/POST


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
