# MCP Server on top of the TM Forum Resource Inventory component (TMFC012, TMF639).
# It follows the Product Catalog MCP server: FastMCP with Streamable HTTP transport, served at
# /<COMPONENT_NAME>/mcp so that it matches the Canvas ingress path.
#
# Port: --port=8000 or MCP_PORT=8000 (default 8000; the chart uses 8080).

import argparse
import logging
import os
import sys
from contextlib import asynccontextmanager

import uvicorn
from mcp.server.fastmcp import FastMCP
from starlette.applications import Starlette
from starlette.middleware.cors import CORSMiddleware
from starlette.routing import Mount

from resource_inventory_api import create_resource, delete_resource, get_resource, update_resource

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
                    handlers=[logging.StreamHandler(sys.stdout)])
logger = logging.getLogger("resource-inventory-mcp")
logger.info("Resource Inventory MCP Server")

mcp = FastMCP(name="resource_inventory", host=os.environ.get("MCP_HOST", "0.0.0.0"),
              port=int(os.environ.get("MCP_PORT", 8000)))

TYPES = ("Resource", "PhysicalResource", "LogicalResource")


@mcp.tool()
async def resource_get(resource_id: str = None, resource_type: str = None, fields: str = None,
                       offset: int = None, limit: int = None, filter: dict = None) -> dict | list:
    """Retrieve resources from the TM Forum Resource Inventory Management API (TMF639).

    Args:
        resource_id: Optional ID of one resource to retrieve.
        resource_type: Optional "PhysicalResource" or "LogicalResource", to list only that kind.
        fields: Optional comma-separated attribute names to include in the response.
        offset: Optional offset for pagination.
        limit: Optional limit for pagination.
        filter: Optional attribute filters, e.g. {"name": "router-01"} or {"resourceStatus": "available"}.

    Returns:
        The resource, a list of resources, or {"error": ...}.
    """
    f = dict(filter or {})
    if resource_type:
        if resource_type not in TYPES:
            return {"error": f"resource_type must be one of {', '.join(TYPES)}"}
        f["@type"] = resource_type
    logger.info(f"MCP Tool - resource_get id={resource_id or 'ALL'} filter={f}")
    return await get_resource(resource_id=resource_id, fields=fields, offset=offset, limit=limit, filter=f)


@mcp.tool()
async def resource_create(resource_data: dict) -> dict:
    """Create a resource in the inventory.

    Args:
        resource_data: The resource, as TMF639 defines it. Give "name" and "@type": "Resource",
            "PhysicalResource" (e.g. with serialNumber, manufactureDate) or "LogicalResource"
            (e.g. with value). Example: {"@type": "PhysicalResource", "name": "router-01",
            "serialNumber": "SN-0001", "resourceStatus": "available"}.

    Returns:
        The created resource with its id and href, or {"error": ...}.
    """
    logger.info("MCP Tool - resource_create")
    return await create_resource(resource_data)


@mcp.tool()
async def resource_update(resource_id: str, resource_data: dict) -> dict:
    """Change attributes of a resource (a JSON merge patch: only the attributes given change).

    Args:
        resource_id: ID of the resource to change.
        resource_data: The attributes to change, e.g. {"resourceStatus": "reserved"}.

    Returns:
        The updated resource, or {"error": ...}.
    """
    logger.info(f"MCP Tool - resource_update {resource_id}")
    return await update_resource(resource_id, resource_data)


@mcp.tool()
async def resource_delete(resource_id: str) -> dict:
    """Delete a resource from the inventory.

    Args:
        resource_id: ID of the resource to delete.

    Returns:
        {"deleted": resource_id}, or {"error": ...}.
    """
    logger.info(f"MCP Tool - resource_delete {resource_id}")
    result = await delete_resource(resource_id)
    return {"deleted": resource_id} if result is True else result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Resource Inventory MCP Server")
    parser.add_argument("--port", type=int, default=int(os.environ.get("MCP_PORT", 8000)),
                        help="Port to listen on (default: 8000)")
    parser.add_argument("--host", default=os.environ.get("MCP_HOST", "0.0.0.0"),
                        help="Host address to bind to (default: 0.0.0.0)")
    args = parser.parse_args()

    # The ingress routes /<component name>/mcp to this service, so serve at that full path.
    component_name = os.environ.get("COMPONENT_NAME", "")
    mcp_path = f"/{component_name}/mcp" if component_name else "/mcp"
    logger.info(f"MCP endpoint: http://{args.host}:{args.port}{mcp_path}")

    try:
        mcp_sub_app = mcp.streamable_http_app()
        if component_name:
            @asynccontextmanager
            async def lifespan(app):
                async with mcp_sub_app.router.lifespan_context(app):
                    yield

            app = Starlette(routes=[Mount(f"/{component_name}", app=mcp_sub_app)], lifespan=lifespan)
        else:
            app = mcp_sub_app
        # Browser-based clients (MCP Inspector) send a CORS preflight first
        app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=False, allow_methods=["*"],
                           allow_headers=["*"], expose_headers=["*"])
        uvicorn.run(app, host=args.host, port=args.port)
    except KeyboardInterrupt:
        logger.info("Server shutting down")
    except Exception:
        logger.exception("Server error")
        sys.exit(1)
