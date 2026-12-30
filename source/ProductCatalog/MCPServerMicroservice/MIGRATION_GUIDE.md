# ProductCatalog MCP Server - Streamable HTTP Migration Guide

## Overview

This document describes the upgrade of the ProductCatalog MCP Server from the legacy HTTP+SSE transport to the modern Streamable HTTP transport, as specified in the Model Context Protocol specification 2025-06-18. It was then upgraded to MCP 2026-07-28 with MCP Python SDK 2.x, described in the next section.

## Upgrade to MCP 2026-07-28 and MCP Python SDK 2.x

The server now runs on `mcp>=2.3.0,<3`. Behaviour of the tools, resources and prompts is unchanged.

### Protocol changes

- **Stateless Streamable HTTP.** There are no sessions and no `initialize` handshake. The server never sets `Mcp-Session-Id`. Clients call `server/discover` instead.
- **Required headers.** Every POST must carry `MCP-Protocol-Version`; a request without it gets HTTP 400. `Mcp-Method` and, for `tools/call`, `prompts/get` and `resources/read`, `Mcp-Name` must match the request body, or the request gets HTTP 400.
- **Origin validation.** A request whose `Origin` header is not allowed gets HTTP 403. Requests without an `Origin` header and requests from `localhost`, `127.0.0.1` and `[::1]` are always allowed. Add other browser origins, comma-separated, with `MCP_ALLOWED_ORIGINS`. CORS uses the same list, where it used to allow `*`.
- **Cache hints.** `tools/list` returns `ttlMs` (300000) and `cacheScope` (`private`).

### Breaking changes in the SDK that affect this code

| MCP Python SDK 1.x | MCP Python SDK 2.x |
|---|---|
| `from mcp.server.fastmcp import FastMCP` | `from mcp.server.mcpserver import MCPServer` |
| `FastMCP(name=..., host=..., port=...)` | `MCPServer(name=...)`. Host and port are no longer constructor parameters: pass them to `run()`, or bind them with `uvicorn.run()` as `__main__` does |
| `FastMCP.streamable_http_app()` served sessions | `streamable_http_app(stateless_http=True, transport_security=...)` |
| `MCP_*` settings read by the SDK | Not read. This server reads `MCP_HOST` and `MCP_PORT` itself |
| Client: `streamablehttp_client` + `ClientSession` + `initialize()` | `Client(url)`, which probes `server/discover` |
| Client: `result.isError`, `server_info`-style camelCase fields such as `serverInfo` | snake_case attributes: `is_error`, `structured_content`, `server_info` |
| `httpx` pulled in by `mcp` | `mcp` uses `httpx2`. `httpx` stays a direct dependency of `product_catalog_api.py` |
| SDK DNS rebinding check defaulted to the 127.0.0.1 hosts when mounted | Switched off with `TransportSecuritySettings(enable_dns_rebinding_protection=False)`, because the allowed Host values are not fixed in Kubernetes. `McpRequestGuard` validates `Origin` instead |

The SDK's own sub-app lifespan is still propagated to the outer Starlette app when `COMPONENT_NAME` is set.

### Tests

`test_mcp_integration.py` uses the 2.x `Client`. `test_streamable_http.py` sends raw stateless requests. Both run with `pytest -m mcp --url http://localhost:8000/mcp` and still run as scripts.

```bash
uv sync
uv run pytest -m "baseline or mcp"
```

## What Changed

### Transport Layer
- **Before**: HTTP+SSE (Server-Sent Events) transport with separate message and SSE endpoints
- **After**: Streamable HTTP transport with unified `/mcp` endpoint

### Benefits of Streamable HTTP

1. **Unified Endpoint**: All MCP traffic flows through a single `/mcp` endpoint, simplifying configuration and routing
2. **Better Security**: Easier to secure behind firewalls, API gateways, and reverse proxies
3. **Cloud-Friendly**: Works well in serverless and containerized environments
4. **Flexible Responses**: Supports both immediate JSON responses and SSE streams as needed
5. **Session Management**: Built-in support for stateful and stateless operation
6. **Modern Standard**: Aligns with MCP specification 2025-06-18

## Server Changes

### Before (SSE Transport)
```python
# Create a main FastAPI app
main_app = FastAPI(title="Product Catalog MCP Server")

# Create the SSE app
mcp_app = mcp.sse_app()

# Mount the MCP server app
main_app.mount("/" + url + "/mcp", mcp_app)

# Run with uvicorn
uvicorn.run(main_app, host="0.0.0.0", port=port)
```

### After (Streamable HTTP)
```python
# Initialize FastMCP with host and port
mcp = FastMCP(
    name="product_catalog",
    host=os.environ.get("MCP_HOST", "0.0.0.0"),
    port=int(os.environ.get("MCP_PORT", 8000)),
)

# ... define tools, resources, prompts ...

# Run with Streamable HTTP transport
mcp.run(transport="streamable-http")
```

## Configuration

### Environment Variables
- `MCP_HOST`: Host address to bind to (default: 0.0.0.0)
- `MCP_PORT`: Port for the server (default: 8000)

### Command-Line Arguments
```bash
python3 product_catalog_mcp_server.py --host 0.0.0.0 --port 8000
```

## Running the Server

### Development
```bash
cd source/ProductCatalog/MCPServerMicroservice
python3 product_catalog_mcp_server.py
```

The server will start on `http://localhost:8000` with the MCP endpoint at `http://localhost:8000/mcp`.

### Production
```bash
# With custom configuration
MCP_HOST=0.0.0.0 MCP_PORT=8080 python3 product_catalog_mcp_server.py
```

## Testing

### Integration Tests
```bash
# Start the server
python3 product_catalog_mcp_server.py

# In another terminal, run tests
python3 test_mcp_integration.py --url http://localhost:8000/mcp
```

Expected output:
```
Test Results: 7/7 passed
✓ All tests passed!
```

### Using MCP Inspector
```bash
# Start the server
python3 product_catalog_mcp_server.py

# In another terminal
npx @modelcontextprotocol/inspector
```

Then connect to `http://localhost:8000/mcp` in the Inspector UI.

## Client Integration

### Claude Desktop

Add to your Claude Desktop configuration (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "product-catalog": {
      "url": "http://localhost:8000/mcp",
      "transport": "http"
    }
  }
}
```

### GitHub Copilot

Add to VS Code settings:

```json
{
  "github.copilot.advanced": {
    "mcp": {
      "servers": {
        "product-catalog": {
          "url": "http://localhost:8000/mcp",
          "transport": "http"
        }
      }
    }
  }
}
```

### Python MCP Client

```python
from mcp import Client

async with Client("http://localhost:8000/mcp") as client:
    # List available tools
    tools = await client.list_tools()
    print(f"Available tools: {len(tools.tools)}")

    # Call a tool
    result = await client.call_tool("catalog_get", arguments={})
    print(result)
```

## Available MCP Features

### Tools (20)
- Catalog management: catalog_get, catalog_create, catalog_update, catalog_delete
- Category management: category_get, category_create, category_update, category_delete
- Product Specification: product_specification_get, product_specification_create, etc.
- Product Offering: product_offering_get, product_offering_create, etc.
- Product Offering Price: product_offering_price_get, product_offering_price_create, etc.

### Resources (5)
- schema://tmf620/catalog
- schema://tmf620/category
- schema://tmf620/productSpecification
- schema://tmf620/productOffering
- schema://tmf620/productOfferingPrice

### Prompts (13)
Templates for common operations like creating catalogs, categories, product specifications, etc.

## Troubleshooting

### Port Already in Use
```bash
# Use a different port
python3 product_catalog_mcp_server.py --port 8001
```

### Connection Refused
- Verify the server is running: `curl http://localhost:8000/mcp`
- Check firewall rules
- Ensure correct host/port configuration

### SSL/TLS Issues in Development
For development with self-signed certificates:
- Configure MCP clients to accept self-signed certificates
- Use HTTP for local development
- Use proper TLS certificates in production

## Migration Checklist

- [x] Update server code to use Streamable HTTP
- [x] Remove SSE-specific code
- [x] Update configuration and command-line arguments
- [x] Update documentation
- [x] Create integration tests
- [x] Verify all tools work correctly
- [x] Test with MCP Inspector
- [x] Document client integration examples

## References

- [MCP Specification - Transports](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)
- [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk)
- [FastMCP Documentation](https://github.com/modelcontextprotocol/python-sdk)
- [MCP Inspector](https://github.com/modelcontextprotocol/inspector)

## Support

For issues or questions, please refer to:
- Project README: `source/ProductCatalog/MCPServerMicroservice/README.md`
- Integration tests: `test_mcp_integration.py`
- MCP community resources
