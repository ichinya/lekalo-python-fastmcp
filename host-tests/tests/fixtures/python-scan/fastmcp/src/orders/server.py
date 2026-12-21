from .base import OrdersMCP

server = OrdersMCP("orders")


@server.tool()
def list_status() -> str:
    """Return service status."""
    return "ready"


@server.tool(name="orders.health", description="Explicit health probe")
def health_probe(verbose: bool = False) -> dict[str, str]:
    return {"status": "ok"}
