import os

import pytest


def pytest_addoption(parser):
    parser.addoption(
        "--url",
        default=os.environ.get("MCP_URL", "http://localhost:8000/mcp"),
        help="URL of the running Product Catalog MCP server (default: http://localhost:8000/mcp)",
    )


@pytest.fixture(scope="session")
def mcp_url(request) -> str:
    """URL of the running Product Catalog MCP server endpoint."""
    return request.config.getoption("--url")
