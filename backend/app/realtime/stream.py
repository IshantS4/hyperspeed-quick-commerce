import asyncio
import logging
from collections import OrderedDict
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from math import ceil
from time import monotonic
from uuid import UUID

import psycopg
from psycopg import sql
from pydantic import ValidationError
from redis.asyncio import Redis
from redis.asyncio.retry import Retry
from redis.backoff import NoBackoff
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings

from .events import CHANNEL_SQL, CommittedNotice
from .sla_events import WarningStates, publish_sla_changes

LOGGER = logging.getLogger(__name__)
RECONNECT_SECONDS = 1.0
REDIS_TIMEOUT_SECONDS = 0.25
SLA_SCAN_SECONDS = 5.0
MAX_PENDING_MESSAGES = 1024
RECENT_EVENT_LIMIT = 8192

# Each backend listens to PostgreSQL. One Redis publish fans each commit out to all workers.
PUBLISH_ONCE = """
if redis.call('SET', KEYS[1], '1', 'NX', 'EX', 120) then
    return redis.call('PUBLISH', ARGV[1], ARGV[2])
end
return 0
"""

Subscriber = asyncio.Queue[CommittedNotice | None]


class OperationsStream:
    def __init__(self, factory: sessionmaker[Session], settings: Settings) -> None:
        self.factory = factory
        self.settings = settings
        self.first_attempt = asyncio.Event()
        self.postgres_ready = False
        self.redis_ready = asyncio.Event()
        self.subscribers: set[Subscriber] = set()
        self.recent: OrderedDict[UUID, None] = OrderedDict()
        self.waiting: tuple[UUID, asyncio.Event] | None = None

    @asynccontextmanager
    async def running(self) -> AsyncIterator[None]:
        task = asyncio.create_task(self.run())
        try:
            yield
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def subscribe(self) -> Subscriber | None:
        try:
            await asyncio.wait_for(
                self.first_attempt.wait(),
                timeout=2 * self.settings.dependency_health_timeout_seconds,
            )
        except TimeoutError:
            return None
        if not self.postgres_ready:
            return None
        queue: Subscriber = asyncio.Queue(MAX_PENDING_MESSAGES)
        self.subscribers.add(queue)
        return queue

    def disconnect(self, subscriber: Subscriber) -> None:
        self.subscribers.discard(subscriber)
        while not subscriber.empty():
            subscriber.get_nowait()
        subscriber.put_nowait(None)

    def broadcast(self, notice: CommittedNotice) -> None:
        if self.waiting and self.waiting[0] == notice.event_id:
            self.waiting[1].set()
        if notice.event_id in self.recent:
            return
        self.recent[notice.event_id] = None
        if len(self.recent) > RECENT_EVENT_LIMIT:
            self.recent.popitem(last=False)
        for subscriber in tuple(self.subscribers):
            if subscriber.full():
                self.disconnect(subscriber)
            else:
                subscriber.put_nowait(notice)

    def channel(self) -> str:
        with self.factory() as session:
            name = session.scalar(text(f"SELECT {CHANNEL_SQL}"))
            assert isinstance(name, str)
            return name

    async def run(self) -> None:
        engine = self.factory.kw["bind"]
        url = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
        while True:
            try:
                channel = await asyncio.to_thread(self.channel)
                async with await psycopg.AsyncConnection.connect(
                    url,
                    autocommit=True,
                    connect_timeout=ceil(self.settings.dependency_health_timeout_seconds),
                ) as connection:
                    await connection.execute(sql.SQL("LISTEN {}").format(sql.Identifier(channel)))
                    self.postgres_ready = True
                    self.first_attempt.set()
                    await self.consume_postgres(connection, channel)
            except (psycopg.Error, SQLAlchemyError):
                LOGGER.warning("Operations stream is waiting for PostgreSQL")
            finally:
                self.postgres_ready = False
                self.first_attempt.set()
                for subscriber in tuple(self.subscribers):
                    self.disconnect(subscriber)
            await asyncio.sleep(RECONNECT_SECONDS)

    async def consume_postgres(self, connection: psycopg.AsyncConnection, channel: str) -> None:
        leader = False
        warnings: WarningStates = {}
        next_scan = monotonic() + SLA_SCAN_SECONDS
        async with Redis.from_url(
            self.settings.redis_url.get_secret_value(),
            socket_connect_timeout=REDIS_TIMEOUT_SECONDS,
            socket_timeout=REDIS_TIMEOUT_SECONDS,
            retry=Retry(NoBackoff(), 0),
        ) as redis:
            subscriber = asyncio.create_task(self.consume_redis(redis, channel))
            try:
                while True:
                    async for item in connection.notifies(timeout=1, stop_after=128):
                        notice = self.parse(item.payload)
                        if notice is not None:
                            await self.relay(redis, channel, notice)
                    if monotonic() < next_scan:
                        continue
                    next_scan = monotonic() + SLA_SCAN_SECONDS
                    if not leader:
                        cursor = await connection.execute(
                            "SELECT pg_try_advisory_lock(hashtext(%s), 16)", (channel,)
                        )
                        row = await cursor.fetchone()
                        leader = bool(row and row[0])
                    if leader:
                        warnings = await asyncio.to_thread(
                            publish_sla_changes,
                            self.factory,
                            self.settings.sla_at_risk_window_seconds,
                            warnings,
                        )
            finally:
                subscriber.cancel()
                await asyncio.gather(subscriber, return_exceptions=True)

    @staticmethod
    def parse(payload: str | bytes) -> CommittedNotice | None:
        try:
            return CommittedNotice.model_validate_json(payload)
        except ValidationError:
            LOGGER.warning("Discarded an invalid operations event")
            return None

    async def consume_redis(self, redis: Redis, channel: str) -> None:
        while True:
            try:
                async with redis.pubsub() as subscriber:
                    await subscriber.subscribe(channel)
                    while True:
                        message = await subscriber.get_message(timeout=1)
                        if message is None:
                            continue
                        if message["type"] == "subscribe":
                            self.redis_ready.set()
                        elif message["type"] == "message":
                            notice = self.parse(message["data"])
                            if notice is not None:
                                self.broadcast(notice)
            except RedisError:
                pass
            finally:
                self.redis_ready.clear()
            await asyncio.sleep(RECONNECT_SECONDS)

    async def relay(self, redis: Redis, channel: str, notice: CommittedNotice) -> None:
        if notice.event_id in self.recent:
            return
        if self.redis_ready.is_set():
            confirmation = asyncio.Event()
            self.waiting = notice.event_id, confirmation
            try:
                await redis.eval(
                    PUBLISH_ONCE,
                    1,
                    f"{channel}:seen:{notice.event_id}",
                    channel,
                    notice.model_dump_json(),
                )
                await asyncio.wait_for(confirmation.wait(), timeout=REDIS_TIMEOUT_SECONDS)
                return
            except (RedisError, TimeoutError):
                pass
            finally:
                self.waiting = None
        self.broadcast(notice)
