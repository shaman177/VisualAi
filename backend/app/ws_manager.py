import asyncio
import json
import logging
from typing import Any
from fastapi import WebSocket

logger = logging.getLogger("plantguard.ws")


class LiveConnectionManager:
    """In-memory WebSocket connection registry scoped by org_id and optional plant_id."""

    def __init__(self) -> None:
        self._connections: list[tuple[WebSocket, int, int | None]] = []
        self._loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    async def connect(self, ws: WebSocket, org_id: int, plant_id: int | None) -> None:
        await ws.accept()
        self._connections.append((ws, org_id, plant_id))

    def disconnect(self, ws: WebSocket) -> None:
        self._connections = [item for item in self._connections if item[0] is not ws]

    async def broadcast(
        self,
        event_type: str,
        payload: dict[str, Any],
        *,
        org_id: int,
        plant_id: int | None = None,
    ) -> None:
        if not self._connections:
            return
        message = json.dumps({"type": event_type, "payload": payload}, default=str)
        dead: list[WebSocket] = []
        for ws, conn_org, conn_plant in list(self._connections):
            if conn_org != org_id:
                continue
            if conn_plant is not None and plant_id is not None and conn_plant != plant_id:
                continue
            try:
                await ws.send_text(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    def broadcast_sync(
        self,
        event_type: str,
        payload: dict[str, Any],
        *,
        org_id: int,
        plant_id: int | None = None,
    ) -> None:
        if not self._connections or self._loop is None or self._loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(
                self.broadcast(event_type, payload, org_id=org_id, plant_id=plant_id),
                self._loop,
            )
        except Exception as exc:
            logger.debug("WS broadcast_sync skipped: %s", exc)


ws_manager = LiveConnectionManager()
