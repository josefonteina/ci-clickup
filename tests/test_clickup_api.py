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


def test_create_list_view_updates_existing_instead_of_skipping(client):
    existing_views = {"views": [{"id": "view_abc", "name": "Vista CI"}]}
    put_response = {"id": "view_abc"}
    with patch('requests.Session.request', side_effect=[
        mock_response(existing_views),
        mock_response(put_response),
    ]) as mock_req:
        view_id = client.create_list_view("list_xyz")
    assert view_id == "view_abc"
    calls = mock_req.call_args_list
    assert calls[1][0][0] == "PUT"
    assert "/view/view_abc" in calls[1][0][1]


def test_create_list_view_includes_custom_fields_in_payload(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]) as mock_req:
        client.create_list_view("list_xyz", custom_field_ids=["fid_1", "fid_2"])
    post_payload = mock_req.call_args_list[1][1]["json"]
    custom_cols = [
        f for f in post_payload["columns"]["fields"]
        if f.get("field_id")
    ]
    assert len(custom_cols) == 2
    assert {"field": "custom_fields", "field_id": "fid_1", "hidden": False} in custom_cols
    assert {"field": "custom_fields", "field_id": "fid_2", "hidden": False} in custom_cols


def test_create_list_view_without_custom_fields_omits_custom_cols(client):
    no_views = {"views": []}
    created_view = {"view": {"id": "view_abc"}}
    with patch('requests.Session.request', side_effect=[
        mock_response(no_views),
        mock_response(created_view),
    ]) as mock_req:
        client.create_list_view("list_xyz")
    post_payload = mock_req.call_args_list[1][1]["json"]
    custom_cols = [
        f for f in post_payload["columns"]["fields"]
        if f.get("field_id")
    ]
    assert custom_cols == []
