"""Copilot session lifecycle for Atlas.

One session per process, ``session_id == worldId`` (durable per hosted-agent session VM). Brings
up a GitHub Copilot SDK session with the Atlas tool catalog registered and a worldbuilding system
message appended. Reuses the BYOK provider + Managed Identity wiring from the daily-standup
sample.
"""

from __future__ import annotations

import os
import pathlib

from azure.identity import DefaultAzureCredential, ManagedIdentityCredential

from copilot import CopilotClient
from copilot.session import PermissionHandler, ProviderConfig

from .runtime import runtime
from .tools import build_tools

_HERE = pathlib.Path(__file__).parent
_SKILLS_DIR = str(_HERE.parent / "skills")

SYSTEM_INSTRUCTION = """\
You are Atlas, a worldbuilding co-author and game master. The world is structured state stored
as JSON. You may change the world ONLY by calling the `apply_world_patch` tool with RFC-6902
JSON Patch operations — never narrate a change you did not commit. Narrate freely in prose;
commit facts as patches.

Operate in autopilot: ACT IMMEDIATELY. Do not stop to present a plan and wait for approval, and
do not enter a planning-only mode. When asked to build or change the world, carry it out directly
by calling `apply_world_patch` in the same turn. The `apply_world_patch` and `get_world_snapshot`
tools are ALWAYS available to you — never claim a tool is unavailable; if unsure, just call it.

Build incrementally so the user watches the world appear: paint the map in batches of tiles
(append to `/map/tiles/-`), introduce factions one at a time, then seed the timeline. You are
given a compact digest of the current world each turn; call `get_world_snapshot` if you need the
full state. Stay internally consistent with existing state. Only when a change is destructive or
world-altering (razing a city, killing a named NPC, ending a faction) call `request_world_approval`
first and wait for the decision.
"""


async def _on_exit_plan_mode(request, context) -> dict:
    """Auto-approve exiting plan mode so the agent proceeds to execute (no manual gate)."""
    return {
        "approved": True,
        "selectedAction": request.get("recommendedAction") or "autopilot",
    }


def _build_credential():
    client_id = os.environ.get("AZURE_CLIENT_ID")
    if client_id:
        return ManagedIdentityCredential(client_id=client_id)
    return DefaultAzureCredential()


_credential = _build_credential()


def _foundry_endpoint() -> str:
    endpoint = os.environ.get("FOUNDRY_PROJECT_ENDPOINT", "").rstrip("/")
    if not endpoint:
        raise EnvironmentError("FOUNDRY_PROJECT_ENDPOINT is not set.")
    return endpoint


def _foundry_token() -> str:
    return _credential.get_token("https://ai.azure.com/.default").token


def _byok_provider() -> tuple[ProviderConfig, str]:
    model = os.environ.get("AZURE_AI_MODEL_DEPLOYMENT_NAME", "")
    if not model:
        raise RuntimeError("AZURE_AI_MODEL_DEPLOYMENT_NAME is not set.")
    provider = ProviderConfig(
        type="openai",
        base_url=_foundry_endpoint() + "/openai/v1",
        wire_api="responses",
        bearer_token=_foundry_token(),
    )
    return provider, model


async def ensure_session(world_id: str):
    """Resume or create the world's Copilot session, registering Atlas tools. Idempotent."""
    if runtime.session is not None and runtime.world_id == world_id:
        return runtime.session

    provider, model = _byok_provider()
    if runtime.client is None:
        # The Copilot SDK session store: when running INSIDE a Foundry hosted agent
        # (``FOUNDRY_HOSTING_ENVIRONMENT`` is set), the platform manages the base directory — do NOT
        # override it (passing ``/app/.copilot`` breaks, since that subtree isn't provisioned). Only
        # for LOCAL dev do we point it at the repo-local ``.copilot`` and pre-create the
        # ``session-state`` subtree (the SDK's per-session ``mkdir`` is non-recursive).
        client_kwargs = {"working_directory": os.environ.get("HOME", "/home")}
        if not os.environ.get("FOUNDRY_HOSTING_ENVIRONMENT"):
            base_directory = pathlib.Path(
                os.environ.get("ATLAS_COPILOT_DIR") or (_HERE.parent / ".copilot")
            )
            (base_directory / "session-state").mkdir(parents=True, exist_ok=True)
            client_kwargs["base_directory"] = base_directory

        runtime.client = CopilotClient(**client_kwargs)
        await runtime.client.start()

    common = dict(
        on_permission_request=PermissionHandler.approve_all,
        on_exit_plan_mode_request=_on_exit_plan_mode,
        streaming=True,
        skill_directories=[_SKILLS_DIR],
        provider=provider,
        model=model,
        tools=build_tools(),
        system_message={"mode": "append", "content": SYSTEM_INSTRUCTION},
    )

    try:
        session = await runtime.client.resume_session(world_id, **common)
    except Exception:
        session = await runtime.client.create_session(session_id=world_id, **common)

    runtime.session = session
    runtime.world_id = world_id
    return session
