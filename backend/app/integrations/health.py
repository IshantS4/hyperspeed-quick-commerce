import asyncio
from collections.abc import Awaitable, Callable
from math import ceil

import httpx
import psycopg
from redis.asyncio import Redis
from redis.exceptions import RedisError

from app.core.config import Settings
from app.domain.enums import DependencyStatus, HealthStatus
from app.schemas.operations import DependencyHealth, HealthResponse


def ping_postgres(settings: Settings) -> bool:
    url = settings.database_url.get_secret_value().replace(
        "postgresql+psycopg://", "postgresql://", 1
    )
    with psycopg.Connection.connect(
        url,
        connect_timeout=ceil(settings.dependency_health_timeout_seconds),
        options=f"-c statement_timeout={ceil(settings.dependency_health_timeout_seconds * 1000)}",
    ) as connection:
        cursor = connection.execute("SELECT 1")
        return cursor.fetchone() == (1,)


async def check_postgres(settings: Settings) -> bool:
    return await asyncio.to_thread(ping_postgres, settings)


async def check_redis(settings: Settings) -> bool:
    async with Redis.from_url(settings.redis_url.get_secret_value()) as redis:
        return bool(await redis.ping())


async def check_osrm(settings: Settings) -> bool:
    coordinates = f"{settings.osrm_health_longitude},{settings.osrm_health_latitude}"
    base_url = str(settings.osrm_base_url).rstrip("/")
    async with httpx.AsyncClient(trust_env=False) as client:
        response = await client.get(f"{base_url}/nearest/v1/driving/{coordinates}")
        response.raise_for_status()
        data = response.json()
        return isinstance(data, dict) and data.get("code") == "Ok" and bool(data.get("waypoints"))


async def probe(
    check: Callable[[Settings], Awaitable[bool]], settings: Settings
) -> DependencyStatus:
    try:
        async with asyncio.timeout(settings.dependency_health_timeout_seconds):
            if await check(settings):
                return DependencyStatus.AVAILABLE
    except (OSError, ValueError, psycopg.Error, RedisError, httpx.HTTPError):
        pass
    return DependencyStatus.UNAVAILABLE


async def probe_osrm(settings: Settings) -> DependencyStatus:
    if not settings.osrm_enabled:
        return DependencyStatus.DISABLED
    return await probe(check_osrm, settings)


async def get_dependency_health(settings: Settings) -> HealthResponse:
    postgres, redis, osrm = await asyncio.gather(
        probe(check_postgres, settings), probe(check_redis, settings), probe_osrm(settings)
    )
    return HealthResponse(
        status=(
            HealthStatus.DEGRADED
            if DependencyStatus.UNAVAILABLE in (postgres, redis, osrm)
            else HealthStatus.OK
        ),
        ready=postgres == DependencyStatus.AVAILABLE,
        dependencies=DependencyHealth(postgres=postgres, redis=redis, osrm=osrm),
    )
