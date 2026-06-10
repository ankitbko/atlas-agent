"""AtlasHost — the invocations host wiring (design §0/§4.1).

Exposes the AG-UI bridge over the invocations protocol's first-class WebSocket transport
(``@app.ws_handler`` → ``/invocations_ws``). The plain ``/invocations`` POST is kept as a simple
status/health endpoint.
"""

from __future__ import annotations

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.websockets import WebSocket

from azure.ai.agentserver.invocations import InvocationAgentServerHost

from .agui.protocol import handle_ws


def build_host() -> InvocationAgentServerHost:
    app = InvocationAgentServerHost()

    @app.invoke_handler
    async def handle_invoke(request: Request) -> Response:
        return JSONResponse(
            {
                "agent": "atlas",
                "transport": "Connect a browser to the /invocations_ws WebSocket.",
            }
        )

    @app.ws_handler
    async def ws(websocket: WebSocket) -> None:
        await handle_ws(websocket)

    return app
