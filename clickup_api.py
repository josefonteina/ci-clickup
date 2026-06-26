import requests

STATUSES = [
    {"status": "PENDIENTE", "type": "open", "color": "#d3d3d3"},
    {"status": "EN PROCESO", "type": "custom", "color": "#4169e1"},
    {"status": "COMPLETADA", "type": "closed", "color": "#008000"},
]

class ClickUpClient:
    BASE = "https://api.clickup.com/api/v2"

    def __init__(self, api_key: str):
        self.session = requests.Session()
        self.session.headers.update({
            "Authorization": api_key,
            "Content-Type": "application/json",
        })

    def _get(self, path: str) -> dict:
        r = self.session.request("GET", f"{self.BASE}{path}")
        r.raise_for_status()
        return r.json()

    def _post(self, path: str, json: dict) -> dict:
        r = self.session.request("POST", f"{self.BASE}{path}", json=json)
        r.raise_for_status()
        return r.json()

    def _put(self, path: str, json: dict) -> dict:
        r = self.session.request("PUT", f"{self.BASE}{path}", json=json)
        r.raise_for_status()
        return r.json()

    def get_members(self, team_id: str) -> dict:
        data = self._get(f"/team/{team_id}")
        return {
            m["user"]["email"]: m["user"]["id"]
            for m in data["team"]["members"]
        }

    def get_or_create_folder(self, space_id: str, name: str) -> str:
        folders = self._get(f"/space/{space_id}/folder")["folders"]
        for f in folders:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/space/{space_id}/folder", {"name": name})["id"]

    def create_list(self, folder_id: str, name: str) -> str:
        lists = self._get(f"/folder/{folder_id}/list").get("lists", [])
        for l in lists:
            if l["name"] == name:
                return l["id"]
        return self._post(f"/folder/{folder_id}/list", {"name": name, "statuses": STATUSES})["id"]

    def create_custom_field(self, list_id: str, name: str, field_type: str) -> str:
        existing = self._get(f"/list/{list_id}/field").get("fields", [])
        for f in existing:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/list/{list_id}/field", {"name": name, "type": field_type, "required": False})["field"]["id"]

    def set_field_value(self, task_id: str, field_id: str, value) -> None:
        self._post(f"/task/{task_id}/field/{field_id}", {"value": value})

    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int, private: bool,
                    custom_fields: list, description: str = "") -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "due_date": due_ms,
            "due_date_time": True,
            "private": private,
            "custom_fields": custom_fields,
            "status": "PENDIENTE",
        }
        return self._post(f"/list/{list_id}/task", payload)["id"]

    def get_open_tasks(self, list_id: str) -> list:
        tasks, page = [], 0
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=false&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks

    def get_all_tasks(self, list_id: str) -> list:
        """Retorna todas las tareas incluyendo cerradas (COMPLETADA), paginado."""
        tasks, page = [], 0
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=true&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks

    def delete_list(self, list_id: str) -> None:
        r = self.session.request("DELETE", f"{self.BASE}/list/{list_id}")
        r.raise_for_status()

    def add_watcher(self, task_id: str, user_id: int) -> None:
        self._put(f"/task/{task_id}", {"watchers": {"add": [user_id]}})

    def create_checklist(self, task_id: str, name: str) -> str:
        return self._post(f"/task/{task_id}/checklist", {"name": name})["checklist"]["id"]

    def add_checklist_item(self, task_id: str, checklist_id: str, item_name: str) -> None:
        self._post(f"/checklist/{checklist_id}/checklist_item", {"name": item_name})

    def create_doc(self, workspace_id: str, folder_id: str, name: str) -> str:
        payload = {
            "name": name,
            "parent": {"id": folder_id, "type": 4},
        }
        return self._post(f"/workspaces/{workspace_id}/docs", payload)["id"]

    def create_doc_page(self, doc_id: str, name: str, content: str) -> None:
        self._post(f"/docs/{doc_id}/pages", {"name": name, "content": content})
