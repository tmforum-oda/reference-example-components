# Service Order Management MCP Server

MCP Server for the TMFC007 ServiceOrderManagement ODA Component (TMF641 API).

Each tool carries MCP annotations: the `*_get` tools are read-only, the `service_order_update`, `service_order_delete` and `cancel_service_order_create` tools are destructive, and `service_order_create` is a non-destructive write. The update, delete and cancel descriptions tell the agent to ask the user which order is meant when it is not clear. This needs `mcp` 1.8.0 or later and below 2.
