"""Regression coverage for authenticated, temporary conductor rooms."""

import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from backend import conduct


def socket():
    return SimpleNamespace(accept=AsyncMock(), close=AsyncMock(), send_text=AsyncMock())


class ConductHubTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.hub = conduct.ConductHub()
        self.room = await self.hub.create_room()
        self.room_id = self.room["room_id"]
        self.addAsyncCleanup(self.hub.revoke, self.room_id, self.room["stage_token"])

    async def test_room_access_is_scoped_to_the_role(self):
        remote = socket()
        with self.assertRaises(RuntimeError):
            await self.hub.join(self.room_id, "stage", remote, self.room["remote_token"])
        remote.accept.assert_not_awaited()
        remote.close.assert_awaited_once_with(code=1008)

    async def test_replaced_stage_cleanup_preserves_the_new_stage(self):
        original, new_stage, remote = socket(), socket(), socket()
        stage_token, remote_token = self.room["stage_token"], self.room["remote_token"]
        stage_peer = await self.hub.join(self.room_id, "stage", original, stage_token)
        remote_peer = await self.hub.join(self.room_id, "remote", remote, remote_token)
        await self.hub.join(self.room_id, "stage", new_stage, stage_token)
        await self.hub.leave(self.room_id, "stage", stage_peer, original)

        sample = {
            "orientation": {"alpha": 1, "beta": 2, "gamma": 3},
            "rotationRate": {"alpha": 4, "beta": 5, "gamma": 6},
            "acceleration": {"x": 0, "y": 1, "z": 9.8},
            "timestamp": 102.25,
        }
        await self.hub.relay_from_remote(self.room_id, remote_peer, {"t": "sensor", "d": sample}, remote)

        new_stage.accept.assert_awaited_once_with(subprotocol="cuearc")
        original.close.assert_awaited_once_with(code=1008)
        message = json.loads(new_stage.send_text.await_args.args[0])
        self.assertEqual(message, {"t": "sensor", "d": sample, "peer": remote_peer})

    async def test_revoking_a_room_closes_its_connections(self):
        stage, remote = socket(), socket()
        await self.hub.join(self.room_id, "stage", stage, self.room["stage_token"])
        await self.hub.join(self.room_id, "remote", remote, self.room["remote_token"])
        self.assertFalse(await self.hub.revoke(self.room_id, self.room["remote_token"]))
        self.assertTrue(await self.hub.revoke(self.room_id, self.room["stage_token"]))
        stage.close.assert_awaited_once_with(code=1008)
        remote.close.assert_awaited_once_with(code=1008)

    async def test_expired_room_is_closed_and_its_slot_is_freed(self):
        hub = conduct.ConductHub()
        with patch.object(conduct, "MAX_ROOMS", 1), patch.object(conduct, "ROOM_TTL", 0.2):
            room = await hub.create_room()
            stage = socket()
            closed = asyncio.Event()

            async def record_close(*, code):
                closed.set()

            stage.close.side_effect = record_close
            await hub.join(room["room_id"], "stage", stage, room["stage_token"])
            await asyncio.wait_for(closed.wait(), timeout=1)
            stage.close.assert_awaited_once_with(code=1008)
            replacement = await hub.create_room()
            self.assertNotEqual(replacement["stage_token"], room["stage_token"])
            await hub.revoke(replacement["room_id"], replacement["stage_token"])
