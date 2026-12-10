import time
import requests

REQUEST_TIMEOUT = 30  # segundos — sin esto, una request colgada esperaba
                       # indefinidamente en vez de fallar y reintentar
                       # (incidente real 2026-07-29: "Read timed out
                       # (read timeout=None)" durante la prueba de carga
                       # multiempresa, crasheaba la corrida entera).

STATUSES = [
    {"status": "PENDIENTE",    "type": "open",   "color": "#d3d3d3"},
    {"status": "EN EJECUCIÓN", "type": "custom", "color": "#4169e1"},
    {"status": "EJECUTADO",    "type": "closed", "color": "#008000"},
    # type "done", no "closed": ClickUp solo permite un status "closed" por
    # lista (rechaza el override con 400 "Closed is a required status type
    # and there can only be one" si hay dos) — confirmado contra la API real
    # el 2026-08-01. isCumplida (panel/js/metrics.js) ya excluye "no ejecutado"
    # por nombre sin mirar el type, así que el % de cumplimiento no se ve
    # afectado. Consecuencia aceptada: date_closed no se completa automático
    # en un status "done", así que diasAtraso ya no se congela para tareas
    # archivadas (sigue creciendo como si la tarea siguiera abierta).
    {"status": "NO EJECUTADO", "type": "done", "color": "#b00020"},
]

class ClickUpClient:
    BASE = "https://api.clickup.com/api/v2"

    def __init__(self, api_key: str):
        self.session = requests.Session()
        self.session.headers.update({
            "Authorization": api_key,
            "Content-Type": "application/json",
        })

    def _request(self, method: str, path: str, json: dict = None) -> requests.Response:
        """Reintenta con backoff ante 429 (respetando Retry-After si viene), ante
        un 5xx (falla transitoria del lado del servidor de ClickUp, ej. el 500
        real del 2026-08-05 en create_custom_field durante la corrida de
        NEOMARKET SA) o ante un timeout de red/servidor — para cualquier verbo
        HTTP, no solo GET. Cualquiera de estas fallas es tan posible en un
        POST/PUT/DELETE como en un GET bajo la misma ráfaga de requests y antes
        crasheaba la corrida entera sin reintentar (incidente 2026-07-29 para
        429/timeout). Un 4xx que no sea 429 es un error real (dato/permiso
        incorrecto), no transitorio, y debe propagarse sin reintento."""
        max_attempts = 6
        for attempt in range(max_attempts):
            try:
                r = self.session.request(method, f"{self.BASE}{path}", json=json,
                                          timeout=REQUEST_TIMEOUT)
            except requests.exceptions.Timeout:
                if attempt < max_attempts - 1:
                    time.sleep(2 ** attempt)
                    continue
                raise
            if (r.status_code == 429 or r.status_code >= 500) and attempt < max_attempts - 1:
                retry_after = r.headers.get("Retry-After")
                wait = float(retry_after) if retry_after else 2 ** attempt
                time.sleep(wait)
                continue
            r.raise_for_status()
            return r

    def _get(self, path: str) -> dict:
        return self._request("GET", path).json()

    def _post(self, path: str, json: dict) -> dict:
        return self._request("POST", path, json=json).json()

    def _put(self, path: str, json: dict) -> dict:
        return self._request("PUT", path, json=json).json()

    def get_members(self, team_id: str) -> dict:
        data = self._get(f"/team/{team_id}")
        return {
            m["user"]["email"]: m["user"]["id"]
            for m in data["team"]["members"]
        }

    def get_space_by_name(self, team_id: str, name: str) -> str:
        spaces = self._get(f"/team/{team_id}/space?archived=false").get("spaces", [])
        for s in spaces:
            if s["name"] == name:
                return s["id"]
        raise ValueError(
            f"No se encontró un Space llamado '{name}' en el workspace. "
            "Creálo manualmente en ClickUp antes de continuar."
        )

    def get_folders(self, space_id: str) -> list:
        return self._get(f"/space/{space_id}/folder")["folders"]

    def get_lists(self, folder_id: str) -> list:
        return self._get(f"/folder/{folder_id}/list").get("lists", [])

    def get_or_create_folder(self, space_id: str, name: str) -> str:
        folders = self.get_folders(space_id)
        for f in folders:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/space/{space_id}/folder", {"name": name})["id"]

    def create_list(self, folder_id: str, name: str) -> str:
        lists = self.get_lists(folder_id)
        for l in lists:
            if l["name"] == name:
                list_id = l["id"]
                break
        else:
            list_id = self._post(f"/folder/{folder_id}/list", {"name": name})["id"]
        # POST ignores statuses — must apply via PUT with override_statuses.
        # ClickUp aplica el override de forma asincrónica: si se crea una tarea
        # inmediatamente después, a veces responde 400 "Status not found"
        # porque el status "PENDIENTE" todavía no se propagó. Se reintenta el
        # PUT y se confirma consultando la lista antes de devolver el control.
        # También se verifica en listas ya existentes: una corrida anterior
        # interrumpida puede haber dejado una lista creada con los statuses
        # default de ClickUp (nunca se llegó a aplicar el override) — sin este
        # chequeo, create_list() la devolvía tal cual y create_task() fallaba
        # con "Status not found" en cada corrida siguiente (incidente 2026-08-01).
        statuses = {s["status"] for s in self._get(f"/list/{list_id}").get("statuses", [])}
        for attempt in range(5):
            if "pendiente" in statuses:
                break
            self.update_list_statuses(list_id)
            statuses = {s["status"] for s in self._get(f"/list/{list_id}").get("statuses", [])}
            if "pendiente" not in statuses:
                time.sleep(1.5)
        return list_id

    def create_custom_field(self, list_id: str, name: str, field_type: str) -> str:
        existing = self._get(f"/list/{list_id}/field").get("fields", [])
        for f in existing:
            if f["name"] == name:
                return f["id"]
        return self._post(f"/list/{list_id}/field", {"name": name, "type": field_type, "required": False})["field"]["id"]

    def create_dropdown_field(self, list_id: str, name: str, options: list) -> str:
        """Creates/gets a drop_down (single-select) field. Returns field_id."""
        existing = self._get(f"/list/{list_id}/field").get("fields", [])
        for f in existing:
            if f["name"] == name:
                return f["id"]
        COLORS = ["#008000", "#e8666a", "#FF7F00", "#4169e1", "#8A2BE2"]
        payload = {
            "name": name,
            "type": "drop_down",
            "required": False,
            "type_config": {
                "options": [
                    {"name": opt, "color": COLORS[i % len(COLORS)], "orderindex": i}
                    for i, opt in enumerate(options)
                ]
            }
        }
        return self._post(f"/list/{list_id}/field", payload)["field"]["id"]

    def create_labels_field(self, list_id: str, name: str, options: list) -> tuple:
        """Creates/gets a labels (multi-select) field. Returns (field_id, {label: option_id})."""
        existing = self._get(f"/list/{list_id}/field").get("fields", [])
        for f in existing:
            if f["name"] == name:
                opts = {o["label"]: o["id"] for o in f.get("type_config", {}).get("options", [])}
                return f["id"], opts
        COLORS = ["#FF0000", "#FF7F00", "#FFD700", "#32CD32", "#1E90FF", "#8A2BE2", "#FF69B4"]
        payload = {
            "name": name,
            "type": "labels",
            "required": False,
            "type_config": {
                "options": [
                    {"label": opt, "color": COLORS[i % len(COLORS)]}
                    for i, opt in enumerate(options)
                ]
            }
        }
        resp = self._post(f"/list/{list_id}/field", payload)
        field = resp["field"]
        opts = {o["label"]: o["id"] for o in field.get("type_config", {}).get("options", [])}
        return field["id"], opts

    def set_field_value(self, task_id: str, field_id: str, value) -> None:
        self._post(f"/task/{task_id}/field/{field_id}", {"value": value})

    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int = None, private: bool = True,
                    custom_fields: list = None, description: str = "",
                    parent: str = None) -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "private": private,
            "custom_fields": custom_fields or [],
            "status": "PENDIENTE",
        }
        if due_ms is not None:
            payload["due_date"] = due_ms
            payload["due_date_time"] = True
        if parent is not None:
            payload["parent"] = parent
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

    def get_all_tasks(self, list_id: str, include_subtasks: bool = False) -> list:
        """Retorna todas las tareas incluyendo cerradas (COMPLETADA), paginado.
        include_subtasks=True tambien incluye subtareas — el campo 'parent' de
        cada tarea distingue una contenedora (parent=None) de una subtarea
        (parent=id de su contenedora)."""
        tasks, page = [], 0
        subtasks_param = "&subtasks=true" if include_subtasks else ""
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=true{subtasks_param}&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks

    def get_archived_tasks(self, list_id: str, include_subtasks: bool = False) -> list:
        """Tareas ARCHIVADAS de una lista. get_all_tasks no las devuelve (la API v2
        asume archived=false), asi que una contenedora archivada desde la UI es
        invisible para todo el sistema: get_or_create_container crea una duplicada
        y las subtareas vivas que le cuelgan se quedan sin sector resoluble
        (bug real 2026-09-02, CAMARAS de BOX MARIANO)."""
        tasks, page = [], 0
        subtasks_param = "&subtasks=true" if include_subtasks else ""
        while True:
            batch = self._get(f"/list/{list_id}/task?include_closed=true&archived=true{subtasks_param}&page={page}").get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks

    def get_archived_tasks_in_space(self, team_id: str, space_id: str) -> list:
        """Todas las tareas ARCHIVADAS de un Space (contenedoras y subtareas), con
        un solo request paginado en vez de uno por List. Cada tarea trae
        task["list"]["id"]. Verificado contra ClickUp real (2026-12-10): con
        archived=true el endpoint de equipo devuelve solo las archivadas, incluidas
        las subtareas. Existe por costo: el snapshot ya va al tope de 100 req/min,
        así que 54 requests extra por corrida (uno por List) costaban ~30s de
        espera de cuota en cada una de las 6 corridas diarias de Actions."""
        tasks, page = [], 0
        while True:
            batch = self._get(
                f"/team/{team_id}/task?space_ids[]={space_id}&archived=true"
                f"&include_closed=true&subtasks=true&page={page}"
            ).get("tasks", [])
            tasks.extend(batch)
            if len(batch) < 100:
                break
            page += 1
        return tasks

    def unarchive_task(self, task_id: str) -> None:
        self._put(f"/task/{task_id}", {"archived": False})

    def get_task_detail(self, task_id: str) -> dict:
        return self._get(f"/task/{task_id}")

    def update_list_statuses(self, list_id: str) -> None:
        self._put(f"/list/{list_id}", {"statuses": STATUSES, "override_statuses": True})

    def update_list_name(self, list_id: str, name: str) -> None:
        self._put(f"/list/{list_id}", {"name": name})

    def rodar_task(self, task_id: str, name: str, start_ms: int) -> None:
        """Cambia nombre y start_date de una tarea en un solo PUT (instancia S/necesidad
        que rueda de fecha). Conserva checklist, campos, asignados y watchers."""
        self._put(f"/task/{task_id}", {"name": name, "start_date": start_ms,
                                        "start_date_time": True})

    def update_task_status(self, task_id: str, status: str) -> None:
        self._put(f"/task/{task_id}", {"status": status})

    def update_task_assignees(self, task_id: str, add: list = None, rem: list = None) -> None:
        self._put(f"/task/{task_id}", {"assignees": {"add": add or [], "rem": rem or []}})

    def delete_list(self, list_id: str) -> None:
        self._delete(f"/list/{list_id}")

    def delete_folder(self, folder_id: str) -> None:
        """Elimina un Folder. Solo se usa sobre folders ya vacíos: el borrado en
        cascada de listas y tareas se hace explícito con delete_list, para que
        nada se borre sin haber pasado antes por el filtro de empresa/sucursal."""
        self._delete(f"/folder/{folder_id}")

    def delete_task(self, task_id: str) -> None:
        self._delete(f"/task/{task_id}")

    def _delete(self, path: str) -> None:
        self._request("DELETE", path)

    def add_guest_to_list(self, list_id: str, guest_id: int, permission_level: str = "view") -> bool:
        """Comparte una List con un guest. Devuelve False (sin excepción) si la
        API no lo permite (ej. endpoint exclusivo del plan Enterprise) — quien
        llama debe mostrar una instrucción manual en ese caso."""
        try:
            self._post(f"/list/{list_id}/guest/{guest_id}", {"permission_level": permission_level})
            return True
        except Exception:
            return False

    def remove_guest_from_list(self, list_id: str, guest_id: int) -> bool:
        """Revoca el acceso de un guest a una List. Mismo contrato de error que
        add_guest_to_list: devuelve False en vez de propagar."""
        try:
            self._delete(f"/list/{list_id}/guest/{guest_id}")
            return True
        except Exception:
            return False

    def add_watcher(self, task_id: str, user_id: int) -> None:
        self._put(f"/task/{task_id}", {"watchers": {"add": [user_id]}})

    def create_checklist(self, task_id: str, name: str) -> str:
        return self._post(f"/task/{task_id}/checklist", {"name": name})["checklist"]["id"]

    def add_checklist_item(self, task_id: str, checklist_id: str, item_name: str) -> None:
        self._post(f"/checklist/{checklist_id}/checklist_item", {"name": item_name})

    def create_list_view(self, list_id: str, custom_field_ids: list = None) -> str:
        """Creates or updates 'Vista CI' list view with grouping by status.

        custom_field_ids is accepted for API compatibility but not applied — ClickUp API v2
        rejects custom field IDs in the columns payload with 400. Custom field columns
        (Resultado, Criterio, Evidencia) must be enabled manually via ClickUp UI.
        """
        grouping = {"field": "status", "dir": 1, "collapsed": [], "ignore": False}
        default_filters = {"op": "AND", "fields": [], "show_closed": True}
        columns = {
            "fields": [
                {"field": "priority",     "hidden": True},
                {"field": "startDate",    "hidden": True},
                {"field": "tag",          "hidden": True},
                {"field": "timeEstimate", "hidden": True},
                {"field": "assignee",     "hidden": False},
                {"field": "dueDate",      "hidden": False},
                {"field": "dateUpdated",  "hidden": False},
            ]
        }
        views = self._get(f"/list/{list_id}/view").get("views", [])
        for v in views:
            if v["name"] == "Vista CI":
                # Preserva los filtros actuales de la vista (ej. un filtro de
                # status agregado a mano en la UI de ClickUp para ocultar
                # EJECUTADO/NO EJECUTADO de la vista de pendientes) en vez de
                # pisarlos con el default en cada corrida diaria del cron —
                # sin esto, cualquier filtro manual se perdía sin aviso la
                # próxima vez que create_list_view tocaba esta lista.
                filters = v.get("filters") or default_filters
                self._put(f"/view/{v['id']}", {
                    "name": "Vista CI", "type": "list",
                    "columns": columns, "grouping": grouping, "filters": filters,
                })
                return v["id"]
        return self._post(f"/list/{list_id}/view", {
            "name": "Vista CI", "type": "list",
            "columns": columns, "grouping": grouping, "filters": default_filters,
        })["view"]["id"]

    def create_doc(self, workspace_id: str, folder_id: str, name: str) -> str:
        payload = {
            "name": name,
            "parent": {"id": folder_id, "type": 4},
        }
        return self._post(f"/workspaces/{workspace_id}/docs", payload)["id"]

    def create_doc_page(self, doc_id: str, name: str, content: str) -> None:
        self._post(f"/docs/{doc_id}/pages", {"name": name, "content": content})
