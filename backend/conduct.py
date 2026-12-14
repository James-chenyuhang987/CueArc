"""临时指挥房间。手机发送动作采样，由电脑端解析并控制播放。"""

import asyncio
import json
import logging
import secrets
from dataclasses import dataclass, field

from fastapi import WebSocket, WebSocketDisconnect

logger = logging.getLogger(__name__)

ROOM_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
ROOM_TTL = 2 * 60 * 60
MAX_ROOMS = 32
MAX_REMOTES_PER_ROOM = 4
MAX_MESSAGE_SIZE = 4096
RECEIVE_TIMEOUT = 60.0
SOCKET_TIMEOUT = 2.0

SENSOR_FIELDS = {
    "orientation": ("alpha", "beta", "gamma"),
    "acceleration": ("x", "y", "z"),
    "rotationRate": ("alpha", "beta", "gamma"),
}


@dataclass
class ConductRoom:
    stage_token: str
    remote_token: str
    expires_at: float
    expiry: asyncio.TimerHandle | None = None
    stage: WebSocket | None = None
    remotes: dict[str, WebSocket] = field(default_factory=dict)

    def permits(self, role: str, token: str) -> bool:
        if self.expires_at <= asyncio.get_running_loop().time() or not token.isascii():
            return False
        if role == "stage":
            return secrets.compare_digest(token, self.stage_token)
        return role == "remote" and secrets.compare_digest(token, self.remote_token)


class ConductHub:
    def __init__(self) -> None:
        self._rooms: dict[str, ConductRoom] = {}
        self._lock = asyncio.Lock()

    async def create_room(self) -> dict[str, str]:
        loop = asyncio.get_running_loop()
        async with self._lock:
            if len(self._rooms) >= MAX_ROOMS:
                raise RuntimeError("指挥房间已满，请结束不用的房间。")

            room_id = self._new_room_code()
            while room_id in self._rooms:
                room_id = self._new_room_code()
            room = ConductRoom(secrets.token_urlsafe(32), secrets.token_urlsafe(32), loop.time() + ROOM_TTL)
            self._rooms[room_id] = room
            room.expiry = loop.call_at(room.expires_at, self._schedule_expiry, room_id, room)
            return {"room_id": room_id, "stage_token": room.stage_token, "remote_token": room.remote_token}

    @staticmethod
    def _new_room_code() -> str:
        return "".join(secrets.choice(ROOM_ALPHABET) for _ in range(6))

    def _schedule_expiry(self, room_id: str, room: ConductRoom) -> None:
        asyncio.create_task(self._expire(room_id, room))

    async def _expire(self, room_id: str, room: ConductRoom) -> None:
        async with self._lock:
            if self._rooms.get(room_id) is not room:
                return
            del self._rooms[room_id]
        await _close_room(room)

    async def revoke(self, room_id: str, stage_token: str) -> bool:
        async with self._lock:
            room = self._rooms.get(room_id)
            if room is None or not room.permits("stage", stage_token):
                return False
            del self._rooms[room_id]
            if room.expiry is not None:
                room.expiry.cancel()
        await _close_room(room)
        return True

    async def join(self, room_id: str, role: str, ws: WebSocket, token: str) -> str:
        """验证对应角色的凭证后，接入现有房间并返回连接标识。"""
        old_stage = None
        async with self._lock:
            room = self._rooms.get(room_id)
            if room is None or not room.permits(role, token):
                error = "invalid room credentials"
            elif role == "remote" and len(room.remotes) >= MAX_REMOTES_PER_ROOM:
                error = "room full"
            else:
                error = None
                try:
                    await asyncio.wait_for(ws.accept(subprotocol="cuearc"), timeout=SOCKET_TIMEOUT)
                except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect) as exc:
                    raise RuntimeError("could not accept WebSocket") from exc
                if role == "stage":
                    old_stage = room.stage
                    room.stage = ws
                    peer_id = "stage"
                else:
                    peer_id = secrets.token_hex(8)
                    room.remotes[peer_id] = ws

                stage_ws = room.stage
                remotes = tuple(room.remotes.values())

        if error is not None:
            await _safe_close(ws, code=1008)
            raise RuntimeError(error)

        if role == "stage":
            if old_stage is not None:
                await _safe_send(old_stage, {"t": "replaced"})
                await _safe_close(old_stage, code=1008)
            await _safe_send(ws, {"t": "joined", "role": "stage", "remotes": len(remotes)})
            await asyncio.gather(*(_safe_send(remote, {"t": "stage_ready"}) for remote in remotes))
        else:
            await _safe_send(ws, {"t": "joined", "role": "remote", "peer": peer_id})
            await _safe_send(ws, {"t": "stage_ready" if stage_ws else "no_stage"})
            if stage_ws is not None:
                await _safe_send(stage_ws, {"t": "remote_joined", "peer": peer_id})

        logger.info("conduct: %s joined room=%s peer=%s", role, room_id, peer_id)
        return peer_id

    async def leave(self, room_id: str, role: str, peer_id: str, ws: WebSocket) -> None:
        async with self._lock:
            room = self._rooms.get(room_id)
            if room is None:
                return
            if role == "stage":
                if room.stage is not ws:
                    return
                room.stage = None
            else:
                if room.remotes.get(peer_id) is not ws:
                    return
                del room.remotes[peer_id]
            stage_ws = room.stage
            remotes = tuple(room.remotes.values())

        if role == "stage":
            await asyncio.gather(*(_safe_send(remote, {"t": "stage_gone"}) for remote in remotes))
        elif stage_ws is not None:
            await _safe_send(stage_ws, {"t": "remote_left", "peer": peer_id})

        logger.info("conduct: %s left room=%s peer=%s", role, room_id, peer_id)

    async def relay_from_remote(self, room_id: str, peer_id: str, payload: dict, ws: WebSocket) -> None:
        """转发已配对手机的传感器采样。"""
        sample = _sensor_sample(payload)
        if sample is None:
            return
        async with self._lock:
            room = self._rooms.get(room_id)
            if (room is None or room.remotes.get(peer_id) is not ws
                    or room.expires_at <= asyncio.get_running_loop().time()):
                return
            stage_ws = room.stage

        if stage_ws is not None:
            await _safe_send(stage_ws, {"t": "sensor", "d": sample, "peer": peer_id})


def _sensor_number(value: object) -> bool:
    return type(value) in (int, float) and -1e12 <= value <= 1e12


def _sensor_sample(payload: dict) -> dict | None:
    data = payload.get("d")
    if payload.get("t") != "sensor" or not isinstance(data, dict):
        return None
    timestamp = data.get("timestamp")
    if not _sensor_number(timestamp):
        return None
    sample = {"timestamp": timestamp}
    for group, axes in SENSOR_FIELDS.items():
        vector = data.get(group)
        if not isinstance(vector, dict) or not all(_sensor_number(vector.get(axis)) for axis in axes):
            return None
        sample[group] = {axis: vector[axis] for axis in axes}
    return sample


async def _safe_send(ws: WebSocket, payload: dict) -> None:
    try:
        text = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        await asyncio.wait_for(ws.send_text(text), timeout=SOCKET_TIMEOUT)
    except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
        return


async def _safe_close(ws: WebSocket, *, code: int) -> None:
    try:
        await asyncio.wait_for(ws.close(code=code), timeout=SOCKET_TIMEOUT)
    except (TimeoutError, RuntimeError, OSError, WebSocketDisconnect):
        return


async def _close_room(room: ConductRoom) -> None:
    sockets = list(room.remotes.values())
    if room.stage is not None:
        sockets.append(room.stage)
    await asyncio.gather(*(_safe_close(ws, code=1008) for ws in sockets))


hub = ConductHub()
