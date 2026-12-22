#!/usr/bin/env python3
"""
Integration test for the Product Catalog MCP Server using the official MCP Python SDK 2.x client.

The client connects with MCP 2026-07-28: stateless Streamable HTTP, discovered with
server/discover, with no sessions and no initialize handshake.

This script tests the MCP server's Streamable HTTP endpoint to verify:
1. The server is discovered and reports its capabilities
2. Tools can be discovered and called
3. Resources can be accessed
4. Prompts can be listed and used

Usage:
    python test_mcp_integration.py [--url http://localhost:8000/mcp]
    pytest -m mcp [--url http://localhost:8000/mcp]
"""

import argparse
import asyncio
import logging
import sys
from contextlib import asynccontextmanager

import pytest
from mcp import Client

pytestmark = pytest.mark.mcp

EXPECTED_TOOLS = {
    f"{resource}_{action}"
    for resource in (
        "catalog",
        "category",
        "product_specification",
        "product_offering",
        "product_offering_price",
    )
    for action in ("get", "create", "update", "delete")
}
READ_TOOLS = sorted(name for name in EXPECTED_TOOLS if name.endswith("_get"))

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("test_mcp_integration")


@asynccontextmanager
async def create_mcp_client(url: str):
    """Create an MCP client connected to the server with server/discover."""
    logger.info(f"Connecting to MCP server at: {url}")

    async with Client(url) as client:
        logger.info(f"✓ Connected using MCP protocol version {client.protocol_version}")
        server_info = client.server_info
        if server_info:
            logger.info(f"  Server: {server_info.name}")
            logger.info(f"  Version: {server_info.version}")

        yield client


async def check_protocol_version(client: Client) -> None:
    """The server must be spoken to with the 2026-07-28 revision."""
    assert client.protocol_version == "2026-07-28"


async def check_list_tools(client: Client) -> None:
    """List the tools and check every existing tool is still there."""
    tools_result = await client.list_tools()
    tools = tools_result.tools
    logger.info(f"✓ Found {len(tools)} tools")
    for tool in tools[:10]:  # Show first 10
        logger.info(f"  - {tool.name}")
    names = {tool.name for tool in tools}
    assert EXPECTED_TOOLS <= names, f"Missing tools: {sorted(EXPECTED_TOOLS - names)}"


async def check_list_resources(client: Client) -> None:
    """List the resources."""
    resources_result = await client.list_resources()
    resources = resources_result.resources
    logger.info(f"✓ Found {len(resources)} resources")
    for resource in resources[:10]:  # Show first 10
        logger.info(f"  - {resource.uri}")
    assert resources


async def check_list_prompts(client: Client) -> None:
    """List the prompts."""
    prompts_result = await client.list_prompts()
    prompts = prompts_result.prompts
    logger.info(f"✓ Found {len(prompts)} prompts")
    for prompt in prompts[:10]:  # Show first 10
        logger.info(f"  - {prompt.name}")
    assert prompts


async def check_call_tools(client: Client) -> None:
    """Call every read tool without arguments, as catalog_get always was."""
    for name in READ_TOOLS:
        result = await client.call_tool(name, arguments={})
        assert not result.is_error, f"{name} returned an error: {result.content}"
        logger.info(f"✓ Tool {name} executed successfully")


async def check_tool_returns_data(client: Client) -> None:
    """A read tool returns the seeded product offerings through the new client."""
    result = await client.call_tool("product_offering_get", arguments={})
    assert not result.is_error, result.content
    assert result.content, "product_offering_get returned no content"
    logger.info(f"✓ product_offering_get returned {len(result.content)} content items")


async def check_read_resource(client: Client) -> None:
    """Read the catalog schema resource."""
    result = await client.read_resource("schema://tmf620/catalog")
    assert result.contents
    first_content = result.contents[0]
    assert getattr(first_content, "text", None)
    logger.info(f"✓ Resource read, {len(first_content.text)} characters")


CHECKS = [
    check_protocol_version,
    check_list_tools,
    check_list_resources,
    check_list_prompts,
    check_call_tools,
    check_tool_returns_data,
    check_read_resource,
]


async def run_check(url: str, check) -> None:
    """Run one check with its own client."""
    async with create_mcp_client(url) as client:
        await check(client)


@pytest.mark.parametrize("check", CHECKS, ids=lambda check: check.__name__)
def test_mcp_server(mcp_url, check):
    """Each check works through the 2.x client against the running server."""
    asyncio.run(run_check(mcp_url, check))


async def run_all_tests(server_url: str) -> bool:
    """Run all integration tests."""
    logger.info("=" * 70)
    logger.info("Product Catalog MCP Server - Integration Tests")
    logger.info("=" * 70)

    results = []
    try:
        async with create_mcp_client(server_url) as client:
            for check in CHECKS:
                logger.info("\n" + "=" * 70)
                logger.info(f"Test: {check.__name__}")
                logger.info("=" * 70)
                try:
                    await check(client)
                    results.append(True)
                except Exception as e:
                    logger.error(f"✗ {check.__name__} failed: {e}")
                    import traceback

                    traceback.print_exc()
                    results.append(False)
    except Exception as e:
        logger.error(f"✗ Test suite failed with exception: {e}")
        import traceback

        traceback.print_exc()
        return False

    # Summary
    logger.info("\n" + "=" * 70)
    passed = sum(results)
    total = len(results)
    logger.info(f"Test Results: {passed}/{total} passed")
    logger.info("=" * 70)

    if passed == total:
        logger.info("✓ All tests passed!")
        return True
    logger.error(f"✗ {total - passed} test(s) failed")
    return False


def main():
    """Main entry point."""
    parser = argparse.ArgumentParser(
        description="Integration test for Product Catalog MCP Server"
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
    success = asyncio.run(run_all_tests(args.url))
    
    sys.exit(0 if success else 1)


if __name__ == "__main__":
    main()
