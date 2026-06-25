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
            name="Tarea 2: Conciliación",
            assignee_ids=[111],
            start_ms=1735689600000,
            recur={"period": 1, "type": "month"},
            private=True,
            custom_fields=[],
        )
    assert task_id == "task_123"
