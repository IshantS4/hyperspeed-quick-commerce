import asyncio
import json
from datetime import UTC, datetime, timedelta
from threading import Event
from uuid import UUID

from fastapi.testclient import TestClient
from pydantic import SecretStr
from redis import Redis
from redis.asyncio.client import PubSub
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.main import create_app
from app.models import Order, RiderLocation
from app.realtime import stream
from app.schemas.operations import OperationsEvent
from app.schemas.orders import OrderCreateRequest
from app.services.demo_seed import seed_demo
from app.services.orders import create_order

SOCKET = "/api/v1/ws/operations"
ORDERS = "/api/v1/orders"
OFFLINE_REDIS = SecretStr("redis://127.0.0.1:1/0")
ORDER = {
    "customer_location": {"latitude": 12.9716, "longitude": 77.5946},
    "delivery_address_label": "Private delivery label",
    "items": [{"sku_id": "SKU-MILK-1L", "quantity": 1}],
    "priority": "normal",
    "is_simulated": True,
}


def operations_client(engine, **settings):
    app = create_app(Settings.model_construct(**settings))
    app.state.session_factory = sessionmaker(engine)
    return TestClient(app)


def next_event(socket):
    body = socket.receive_json()
    assert set(body) == {"event", "occurred_at", "sequence", "data"}
    assert body["occurred_at"].endswith("Z")
    assert "Private delivery label" not in json.dumps(body)
    return OperationsEvent.model_validate(body)


def post_order(client):
    response = client.post(ORDERS, json=ORDER)
    assert response.status_code == 201, response.text
    return response.json()["order"]["id"]


def test_offline_socket_skips_uncommitted_and_rolled_back_changes(db_engine):
    payload = OrderCreateRequest.model_validate(ORDER)
    settings = Settings.model_construct(redis_url=OFFLINE_REDIS)
    with operations_client(db_engine, redis_url=OFFLINE_REDIS) as client:
        with client.websocket_connect(SOCKET) as socket:
            with Session(db_engine) as session, session.begin():
                with session.begin_nested():
                    pending = create_order(session, payload, settings).order.id
                assert client.get(f"{ORDERS}/{pending}").status_code == 404
                marker = post_order(client)
                first = next_event(socket)
                assert first.event == "order.created"
                assert first.sequence == 1
                assert first.data == {"order_id": marker}
            second = next_event(socket)
            assert second.sequence == 2
            assert second.data == {"order_id": str(pending)}
            assert client.get(f"{ORDERS}/{pending}").status_code == 200

            with Session(db_engine) as session:
                with session.begin_nested():
                    rolled_back = create_order(session, payload, settings).order.id
                session.rollback()
            marker = post_order(client)
            third = next_event(socket)
            assert third.sequence == 3
            assert third.data == {"order_id": marker}
            assert client.get(f"{ORDERS}/{rolled_back}").status_code == 404

        with client.websocket_connect(SOCKET) as renewed:
            marker = post_order(client)
            event = next_event(renewed)
            assert event.sequence == 1
            assert event.data == {"order_id": marker}


async def wait_for_redis(stream_ready):
    await asyncio.wait_for(stream_ready.wait(), timeout=5)


async def wait_for_redis_disconnect(stream_ready):
    async def wait():
        while stream_ready.is_set():
            await asyncio.sleep(0.01)

    await asyncio.wait_for(wait(), timeout=5)


def test_redis_relays_committed_events_across_backend_instances(db_engine):
    url = Settings().redis_url
    with (
        operations_client(db_engine, redis_url=url) as first,
        operations_client(db_engine, redis_url=url) as second,
        Redis.from_url(url.get_secret_value(), socket_timeout=3) as redis,
        redis.pubsub() as observer,
        first.websocket_connect(SOCKET) as first_socket,
        second.websocket_connect(SOCKET) as second_socket,
    ):
        for client in (first, second):
            client.portal.call(wait_for_redis, client.app.state.operations_stream.redis_ready)
        observer.subscribe(first.app.state.operations_stream.channel())
        assert observer.get_message(timeout=3)["type"] == "subscribe"
        for sequence, writer in enumerate((first, second), start=1):
            order_id = post_order(writer)
            message = observer.get_message(timeout=3)
            assert message is not None and message["type"] == "message"
            packet = json.loads(message["data"])
            assert packet["event"] == "order.created"
            assert packet["data"] == {"order_id": order_id}
            for client, socket in ((first, first_socket), (second, second_socket)):
                event = next_event(socket)
                assert event.sequence == sequence
                assert event.data == packet["data"]
                assert client.get(f"{ORDERS}/{order_id}").status_code == 200


def test_seeded_rider_location_event_refers_to_committed_record(db_engine):
    with operations_client(db_engine, redis_url=OFFLINE_REDIS) as client:
        with client.websocket_connect(SOCKET) as socket:
            with Session(db_engine) as session, session.begin():
                seed_demo(session, Settings.model_construct())
            event = next_event(socket)
            assert event.event == "rider.location_updated"
            assert event.sequence == 1
            data = event.data
            rider_id = UUID(data["rider_id"])
            with Session(db_engine) as session:
                location = session.scalar(
                    select(RiderLocation).where(RiderLocation.rider_id == rider_id)
                )
                assert location
                assert data == {
                    "rider_id": str(rider_id),
                    "location": {"latitude": location.latitude, "longitude": location.longitude},
                    "heading_degrees": location.heading_degrees,
                    "recorded_at": location.recorded_at.isoformat().replace("+00:00", "Z"),
                }
            assert next_event(socket).event == "rider.status_updated"


def test_open_socket_falls_back_and_recovers_after_redis_disconnect(db_engine, monkeypatch):
    unavailable = Event()
    original_get_message = PubSub.get_message

    async def get_message(self, *args, **kwargs):
        if unavailable.is_set():
            raise RedisConnectionError
        return await original_get_message(self, *args, **kwargs)

    monkeypatch.setattr(PubSub, "get_message", get_message)
    monkeypatch.setattr(stream, "RECONNECT_SECONDS", 0.05)
    redis_url = Settings().redis_url
    with (
        operations_client(db_engine, redis_url=redis_url) as client,
        Redis.from_url(redis_url.get_secret_value(), socket_timeout=3) as redis,
        redis.pubsub() as observer,
        client.websocket_connect(SOCKET) as socket,
    ):
        broker = client.app.state.operations_stream
        observer.subscribe(broker.channel())
        assert observer.get_message(timeout=3)["type"] == "subscribe"
        client.portal.call(wait_for_redis, broker.redis_ready)
        first_order = post_order(client)
        assert next_event(socket).data["order_id"] == first_order
        assert (
            json.loads(observer.get_message(timeout=3)["data"])["data"]["order_id"] == first_order
        )

        unavailable.set()
        client.portal.call(wait_for_redis_disconnect, broker.redis_ready)
        second_order = post_order(client)
        fallback = next_event(socket)
        assert fallback.sequence == 2 and fallback.data["order_id"] == second_order

        unavailable.clear()
        client.portal.call(wait_for_redis, broker.redis_ready)
        third_order = post_order(client)
        recovered = next_event(socket)
        assert recovered.sequence == 3 and recovered.data["order_id"] == third_order
        assert (
            json.loads(observer.get_message(timeout=3)["data"])["data"]["order_id"] == third_order
        )


def test_sla_monitor_warns_when_committed_order_becomes_at_risk_and_breached(
    db_engine, monkeypatch
):
    monkeypatch.setattr(stream, "SLA_SCAN_SECONDS", 0.05)
    with operations_client(db_engine, redis_url=OFFLINE_REDIS, order_sla_seconds=180) as client:
        with client.websocket_connect(SOCKET) as socket:
            order_id = post_order(client)
            assert next_event(socket).event == "order.created"
            warning = next_event(socket)
            assert warning.event == "sla.warning"
            assert warning.data["sla_state"] == "at_risk"
            assert warning.data["order_id"] == order_id
            with Session(db_engine) as session, session.begin():
                order = session.get(Order, UUID(order_id))
                order.placed_at = datetime.now(UTC) - timedelta(minutes=10)
                order.sla_deadline_at = order.placed_at + timedelta(minutes=3)
            breached = next_event(socket)
            assert breached.sequence == warning.sequence + 1
            assert breached.event == "sla.warning"
            assert breached.data["sla_state"] == "breached"
            assert breached.data["order_id"] == order_id
            snapshot = client.get(f"{ORDERS}/{order_id}").json()
            assert breached.data["sla_deadline_at"] == snapshot["sla_deadline_at"]
