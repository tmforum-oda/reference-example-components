# Resource Inventory API module: requests to the component's TMF639 API.
#
# The MCP server uses /resource, which v4 and v5 both serve: a physical or logical resource is a
# resource with "@type": "PhysicalResource" or "LogicalResource". The chart sets TMF639_API_URL to
# the v5 API when component.tmf639v5.enabled is true (the default), otherwise to the v4 API.
import json
import logging
import os
import warnings
from typing import Any

import httpx
from dotenv import load_dotenv
from httpx import Timeout

warnings.filterwarnings("ignore", message="Unverified HTTPS request")
VALIDATE_SSL = False

load_dotenv()

RELEASE_NAME = os.environ.get("RELEASE_NAME", "local")
logger = logging.getLogger("resource-inventory-api")

if os.environ.get("TMF639_API_URL"):
    API_URL = os.environ["TMF639_API_URL"].rstrip("/")
elif RELEASE_NAME == "local":
    API_URL = "https://localhost/r1-resourceinventory/tmf-api/resourceInventory/v5"
else:
    API_URL = f"http://{RELEASE_NAME}-resourceinventoryapiv5:8080/{RELEASE_NAME}-resourceinventory/tmf-api/resourceInventory/v5"
logger.info(f"API URL: {API_URL}")

HEADERS = {"Content-Type": "application/json;charset=utf-8", "Accept": "application/json;charset=utf-8"}
TIMEOUT = Timeout(connect=10.0, read=30.0, write=10.0, pool=5.0)


async def _request(method: str, path: str, params: dict | None = None, body: dict | None = None,
                   content_type: str | None = None) -> Any:
    """One request to the API. Returns the JSON body, True for 204, or an {"error": ...} dict."""
    url = f"{API_URL}/{path}"
    headers = dict(HEADERS, **({"Content-Type": content_type} if content_type else {}))
    logger.info(f"{method} {url} params={params or {}}")
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, verify=VALIDATE_SSL) as client:
            response = await client.request(method, url, headers=headers, params=params,
                                            content=json.dumps(body) if body is not None else None)
    except httpx.HTTPError as e:
        logger.error(f"HTTP error: {e}")
        return {"error": f"request failed: {e}"}
    logger.info(f"Response status: {response.status_code}")
    if response.status_code == 204:
        return True
    try:
        data = response.json()
    except json.JSONDecodeError:
        data = {"body": response.text}
    if response.status_code >= 400:
        return {"error": f"HTTP {response.status_code}", "detail": data}
    return data


async def get_resource(resource_id: str = None, fields: str = None, offset: int = None, limit: int = None,
                       filter: dict = None) -> Any:
    """Retrieve one resource by id, or list resources (with fields, paging and attribute filters)."""
    params = {k: v for k, v in (("fields", fields), ("offset", offset), ("limit", limit)) if v is not None}
    params.update(filter or {})
    return await _request("GET", f"resource/{resource_id}" if resource_id else "resource", params=params)


async def create_resource(resource_data: dict[str, Any]) -> Any:
    """Create a resource. Set "@type" to PhysicalResource or LogicalResource for a subtype."""
    return await _request("POST", "resource", body=resource_data)


async def update_resource(resource_id: str, resource_data: dict[str, Any]) -> Any:
    """Change a resource with a JSON merge patch."""
    return await _request("PATCH", f"resource/{resource_id}", body=resource_data,
                          content_type="application/merge-patch+json")


async def delete_resource(resource_id: str) -> Any:
    """Delete a resource."""
    return await _request("DELETE", f"resource/{resource_id}")
