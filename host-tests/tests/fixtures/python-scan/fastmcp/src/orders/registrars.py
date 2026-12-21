from .handlers import lookup_order


def register_order_tools(mcp):
    mcp.tool(name="orders.lookup", description="Look up an order")(lookup_order)

    @mcp.tool(name="orders.ping")
    def ping() -> str:
        """Nested ping tool."""
        return "pong"
