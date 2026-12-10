import asyncio
from itertools import count

from anyio import CancelScope
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, status

from app.realtime.stream import Subscriber

router = APIRouter()


async def send_updates(websocket: WebSocket, subscriber: Subscriber) -> None:
    for sequence in count(1):
        notice = await subscriber.get()
        if notice is None:
            await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER)
            return
        await websocket.send_json(notice.envelope(sequence).model_dump(mode="json"))


async def wait_for_disconnect(websocket: WebSocket) -> None:
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws/operations")
async def operations_socket(websocket: WebSocket) -> None:
    stream = getattr(websocket.app.state, "operations_stream", None)
    subscriber = await stream.subscribe() if stream else None
    await websocket.accept()
    if subscriber is None:
        await websocket.close(code=status.WS_1013_TRY_AGAIN_LATER)
        return
    tasks = (
        asyncio.create_task(send_updates(websocket, subscriber)),
        asyncio.create_task(wait_for_disconnect(websocket)),
    )
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        stream.subscribers.discard(subscriber)
        with CancelScope(shield=True):
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
