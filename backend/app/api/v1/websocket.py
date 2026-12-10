from fastapi import APIRouter, WebSocket, status

router = APIRouter()


@router.websocket("/ws/operations")
async def operations_socket(websocket: WebSocket) -> None:
    await websocket.accept()
    await websocket.close(
        code=status.WS_1013_TRY_AGAIN_LATER, reason="Realtime publishing is pending."
    )
