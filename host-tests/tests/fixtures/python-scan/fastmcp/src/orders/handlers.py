def lookup_order(order_id: str, limit: int = 10) -> dict[str, str]:
    """Look up an order by identifier."""
    return {"id": order_id}
