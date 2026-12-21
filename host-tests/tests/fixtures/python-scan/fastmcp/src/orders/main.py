from .registrars import register_order_tools
from .server import server

register_order_tools(server)

if __name__ == "__main__":
    server.run()
