import asyncio
import json
from math import ceil

import psycopg
from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status
from sqlalchemy.engine import make_url

from app.realtime.dispatch_events import OPERATIONS_CHANNEL
from app.schemas.operations import OperationsEvent

router = APIRouter()


async def send_updates(websocket: WebSocket, connection: psycopg.AsyncConnection) -> None:
    sequence = 0
    async for notification in connection.notifies():
        sequence += 1
        data = json.loads(notification.payload)
        message = OperationsEvent(sequence=sequence, **data)
        await websocket.send_json(message.model_dump(mode="json"))


async def wait_for_disconnect(websocket: WebSocket) -> None:
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws/operations")
async def operations_socket(websocket: WebSocket) -> None:
    settings = websocket.app.state.settings
    url = make_url(settings.database_url.get_secret_value()).set(drivername="postgresql")
    accepted = False
    connection = None
    tasks = ()
    try:
        connection = await psycopg.AsyncConnection.connect(
            url.render_as_string(hide_password=False),
            autocommit=True,
            connect_timeout=ceil(settings.dependency_health_timeout_seconds),
        )
        await connection.execute(f"LISTEN {OPERATIONS_CHANNEL}")
        await websocket.accept()
        accepted = True
        tasks = (
            asyncio.create_task(send_updates(websocket, connection)),
            asyncio.create_task(wait_for_disconnect(websocket)),
        )
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except psycopg.Error:
        if not accepted:
            await websocket.accept()
        await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        with CancelScope(shield=True):
            for task in tasks:
                task.cancel()
            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)
            if connection is not None:
                await connection.close()
