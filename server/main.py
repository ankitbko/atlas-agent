# Copyright (c) Microsoft. All rights reserved.

"""Atlas hosted agent entry point.

A worldbuilding co-author: the GitHub Copilot SDK as the loop, an in-process AG-UI bridge over the
invocations WebSocket transport, and durable per-session world state. See ``atlas-design.md``.

Required environment variables:
  FOUNDRY_PROJECT_ENDPOINT        — Foundry project endpoint (auto-injected when hosted)
  AZURE_AI_MODEL_DEPLOYMENT_NAME  — model deployment name (declared in agent.yaml)
"""

import logging
import os
import sys

from dotenv import load_dotenv

from atlas.host import build_host

load_dotenv(override=False)

logging.basicConfig(level=logging.INFO)
for _noisy in (
    "azure.monitor.opentelemetry.exporter",
    "azure.core.pipeline.policies.http_logging_policy",
):
    logging.getLogger(_noisy).setLevel(logging.WARNING)

app = build_host()


if __name__ == "__main__":
    required = ["FOUNDRY_PROJECT_ENDPOINT", "AZURE_AI_MODEL_DEPLOYMENT_NAME"]
    missing = [v for v in required if not os.environ.get(v)]
    if missing:
        sys.exit(f"Error: missing required environment variables: {missing}")
    app.run()
