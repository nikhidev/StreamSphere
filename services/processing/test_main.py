from fastapi.testclient import TestClient
from main import app

client = TestClient(app)
headers = {"X-Service-Key": "test-service-only"}

def test_recommendations_cold_start_and_personalization(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY","test-service-only")
    items = [{"id":"peak","genre":"Nature","year":2026},{"id":"bay","genre":"Ocean","year":2024}]
    cold = client.post("/recommend",json={"items":items,"history":[]},headers=headers)
    assert cold.json()["items"][0]["id"] == "peak"
    warm = client.post("/recommend",json={"items":items,"history":[{"genre":"Ocean","seconds":35}]},headers=headers)
    assert warm.json()["items"][0]["id"] == "bay"
    assert warm.json()["seconds_by_genre"] == {"Ocean":35}

def test_transcode_rejects_unauthenticated_or_invalid_keys(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY","test-service-only")
    data = {"source":"../private.txt","output":"outputs/123"}
    assert client.post("/transcode",json=data).status_code == 401
    assert client.post("/transcode",json=data,headers=headers).status_code == 422
