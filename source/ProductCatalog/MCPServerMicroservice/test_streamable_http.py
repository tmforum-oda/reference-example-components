#!/usr/bin/env python3
"""
Test script for the Product Catalog MCP Server using stateless Streamable HTTP (MCP 2026-07-28).

This script sends raw HTTP requests to the MCP server's endpoint to verify:
1. server/discover works, with no session (no Mcp-Session-Id) and no initialize handshake
2. Tools can be discovered, and tools/list returns ttlMs and cacheScope
3. Tools can be called
4. The MCP-Protocol-Version, Mcp-Method and Mcp-Name headers are required and checked
5. The Origin header is validated

Usage:
    python test_streamable_http.py [--url http://localhost:8000/mcp]
    pytest -m mcp [--url http://localhost:8000/mcp]
"""

import argparse
import json
import logging
import sys
from typing import Any, Dict, Optional

import httpx
import pytest

pytestmark = pytest.mark.mcp

PROTOCOL_VERSION = "2026-07-28"

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("test_streamable_http")


def parse_body(response: httpx.Response) -> Dict[str, Any]:
    """Parse a JSON-RPC response sent either as JSON or as a single server-sent event."""
    text = response.text
    if response.headers.get("content-type", "").startswith("text/event-stream"):
        data_lines = [
            line[5:].strip() for line in text.splitlines() if line.startswith("data:")
        ]
        text = data_lines[-1]
    return json.loads(text)


class MCPStatelessClient:
    """Simple MCP client sending raw stateless Streamable HTTP requests."""

    def __init__(self, url: str):
        """Initialize the client with the MCP server URL."""
        self.url = url
        self.request_id = 0

    def build_headers(
        self,
        method: str,
        params: Optional[Dict[str, Any]] = None,
        **overrides: Optional[str],
    ) -> Dict[str, str]:
        """Build the headers a 2026-07-28 client sends. An override of None drops the header."""
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": PROTOCOL_VERSION,
            "Mcp-Method": method,
        }
        if method == "tools/call":
            headers["Mcp-Name"] = (params or {})["name"]
        headers.update(overrides)
        return {name: value for name, value in headers.items() if value is not None}

    def build_request(
        self, method: str, params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Build a JSON-RPC request carrying the per-request protocol envelope in _meta."""
        self.request_id += 1
        body_params = dict(params or {})
        body_params["_meta"] = {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientInfo": {
                "name": "test-client",
                "version": "1.0.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
        }
        return {
            "jsonrpc": "2.0",
            "id": self.request_id,
            "method": method,
            "params": body_params,
        }

    def post(
        self,
        method: str,
        params: Optional[Dict[str, Any]] = None,
        **header_overrides: Optional[str],
    ) -> httpx.Response:
        """Send one request and return the raw HTTP response."""
        request = self.build_request(method, params)
        headers = self.build_headers(method, params, **header_overrides)
        logger.debug(f"Sending request: {json.dumps(request, indent=2)}")
        return httpx.post(self.url, json=request, headers=headers, timeout=30.0)

    def send_request(
        self, method: str, params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Send one request and return the parsed JSON-RPC response."""
        response = self.post(method, params)
        response.raise_for_status()
        assert "mcp-session-id" not in response.headers, (
            "The server must not create sessions"
        )
        return parse_body(response)


@pytest.fixture
def client(mcp_url) -> MCPStatelessClient:
    return MCPStatelessClient(mcp_url)


def test_server_discover(client):
    """server/discover works without a session or an initialize handshake."""
    result = client.send_request("server/discover")
    assert "result" in result, result
    discovered = result["result"]
    assert PROTOCOL_VERSION in discovered["supportedVersions"]
    assert "tools" in discovered["capabilities"]
    logger.info(f"✓ Server: {discovered.get('serverInfo', {}).get('name', 'Unknown')}")


def test_tools_list_has_cache_hints(client):
    """tools/list returns ttlMs and cacheScope."""
    result = client.send_request("tools/list")["result"]
    assert result["tools"]
    assert isinstance(result["ttlMs"], int) and result["ttlMs"] > 0
    assert result["cacheScope"] in ("public", "private")
    logger.info(
        f"✓ {len(result['tools'])} tools, ttlMs={result['ttlMs']}, cacheScope={result['cacheScope']}"
    )


def test_resources_and_prompts_list(client):
    """Resources and prompts can be listed."""
    assert client.send_request("resources/list")["result"]["resources"]
    assert client.send_request("prompts/list")["result"]["prompts"]


def test_call_tool(client):
    """A tool can be called, with the Mcp-Name header naming it."""
    result = client.send_request("tools/call", {"name": "catalog_get", "arguments": {}})
    assert "result" in result, result
    assert not result["result"].get("isError"), result


def test_missing_protocol_version_header_is_rejected(client):
    """A request without MCP-Protocol-Version gets HTTP 400."""
    response = client.post("tools/list", **{"MCP-Protocol-Version": None})
    assert response.status_code == 400


def test_mismatched_method_header_is_rejected(client):
    """A request whose Mcp-Method header disagrees with the body gets HTTP 400."""
    response = client.post("tools/list", **{"Mcp-Method": "prompts/list"})
    assert response.status_code == 400


def test_mismatched_name_header_is_rejected(client):
    """A tools/call whose Mcp-Name header disagrees with the body gets HTTP 400."""
    response = client.post(
        "tools/call",
        {"name": "catalog_get", "arguments": {}},
        **{"Mcp-Name": "category_get"},
    )
    assert response.status_code == 400


def test_disallowed_origin_is_rejected(client):
    """A browser request from an origin that is not allowed gets HTTP 403."""
    response = client.post("tools/list", Origin="https://evil.example.com")
    assert response.status_code == 403


def test_loopback_origin_is_accepted(client):
    """A browser request from localhost (for example MCP Inspector) is accepted."""
    response = client.post("tools/list", Origin="http://localhost:6274")
    assert response.status_code == 200


def run_tests(server_url: str) -> bool:
    """Run all the tests from the command line."""
    logger.info(f"Testing MCP Server at: {server_url}")
    logger.info("=" * 70)

    stateless_client = MCPStatelessClient(server_url)
    tests = [
        test_server_discover,
        test_tools_list_has_cache_hints,
        test_resources_and_prompts_list,
        test_call_tool,
        test_missing_protocol_version_header_is_rejected,
        test_mismatched_method_header_is_rejected,
        test_mismatched_name_header_is_rejected,
        test_disallowed_origin_is_rejected,
        test_loopback_origin_is_accepted,
    ]
    failed = 0
    for test in tests:
        logger.info(f"\n{test.__name__}")
        logger.info("-" * 70)
        try:
            test(stateless_client)
            logger.info("✓ passed")
        except Exception as e:
            failed += 1
            logger.error(f"✗ failed: {e}")

    logger.info("\n" + "=" * 70)
    if failed:
        logger.error(f"✗ {failed} of {len(tests)} test(s) failed")
        return False
    logger.info("✓ All tests passed!")
    return True


def main():
    """Main entry point."""
    parser = argparse.ArgumentParser(
        description="Test Product Catalog MCP Server with stateless Streamable HTTP"
    )
    parser.add_argument(
        "--url",
        default="http://localhost:8000/mcp",
        help="MCP server URL (default: http://localhost:8000/mcp)",
    )
    parser.add_argument(
        "--verbose",
        "-v",
        action="store_true",
        help="Enable verbose debug logging",
    )

    args = parser.parse_args()

    if args.verbose:
        logging.getLogger().setLevel(logging.DEBUG)

    # Run the tests
    success = run_tests(args.url)

    sys.exit(0 if success else 1)


if __name__ == "__main__":
    main()
