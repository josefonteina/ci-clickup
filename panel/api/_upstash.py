import requests


class UpstashClient:
    def __init__(self, url: str, token: str):
        self.url = url.rstrip("/")
        self.token = token

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}"}

    def get(self, key: str):
        r = requests.get(f"{self.url}/get/{key}", headers=self._headers())
        r.raise_for_status()
        return r.json().get("result")

    def set(self, key: str, value: str) -> None:
        r = requests.post(f"{self.url}/set/{key}", headers=self._headers(), data=value.encode("utf-8"))
        r.raise_for_status()

    def incr(self, key: str) -> int:
        r = requests.post(f"{self.url}/incr/{key}", headers=self._headers())
        r.raise_for_status()
        return int(r.json().get("result"))

    def expire(self, key: str, seconds: int) -> None:
        r = requests.post(f"{self.url}/expire/{key}/{seconds}", headers=self._headers())
        r.raise_for_status()
