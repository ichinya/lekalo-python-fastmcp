"""Public FastMCP registrations and cross-file binding freshness."""
from pathlib import Path

from lekalo_evidence import EvidenceCase, digest, main, package


class FastMCP(EvidenceCase):
    name = "fastmcp"
    symbol = "orders.handlers.lookup_order"

    def test_public_scan(self):
        self.adopt("fastmcp_orders", {"orders": {"entities.yaml": "entities.yaml"}})
        evidence = package("FASTMCP", Path(__file__).resolve().parents[2] / "evidence")
        index, facts = self.enable("fastmcp-tools", evidence)
        tools = {fact["payload"]["name"]: fact for fact in facts}
        self.assertEqual(sorted(tools), ["list_status", "orders.health", "orders.lookup", "orders.ping"])
        lookup = tools["orders.lookup"]
        symbol = next(s for s in index["symbols"] if s["id"] == self.symbol)
        self.assertEqual(lookup["subject"], symbol["stable_key"])
        payload = lookup["payload"]
        self.assertEqual(payload["handler_native"], symbol["stable_key"])
        self.assertEqual(payload["description"], "Look up an order")
        self.assertEqual(payload["return_annotation"], "dict[str, str]")
        self.assertEqual(payload["parameters"], [
            {"annotation": "str", "has_default": False, "name": "order_id"},
            {"annotation": "int", "has_default": True, "name": "limit"},
        ])
        self.assertIn("runtime-catalog-unobserved", payload["limitations"])
        self.assertEqual([s["path"] for s in lookup["sources"]], [
            "src/orders/base.py", "src/orders/handlers.py", "src/orders/main.py",
            "src/orders/registrars.py", "src/orders/server.py",
        ])

        registrar = self.src / "orders/registrars.py"
        original = registrar.read_bytes()
        self.check_confirmation(registrar, original + b"\n# registration drift before confirm\n")
        self.queries()
        self.check_unchanged()

        registrar.write_bytes(original.replace(b"orders.lookup", b"orders.lookup_v2", 1))
        self.check_stale()
        self.assertEqual(digest((self.src / "orders/handlers.py").read_bytes()),
                         self.originals["orders/handlers.py"])
        registrar.write_bytes(original)
        self.partial(self.src / "orders/main.py", {
            "fastmcp-lookalike-server": (
                "from fake_mcp import FastMCP as FakeMCP\nfake = FakeMCP('x')\n"
                "@fake.tool()\ndef bad_fake(): return 1\n"
            ),
            "fastmcp-dynamic-tool-name": "@server.tool(name=compute_name())\ndef dyn(): return 1\n",
            "fastmcp-conditional-registration": "if FEATURE_FLAG:\n    @server.tool()\n    def cond(): return 1\n",
            "fastmcp-uncalled-registrar": (
                "def register_later(mcp):\n    @mcp.tool()\n    def ghost(): return 1\n"
            ),
            "fastmcp-server-rebound": "server = object()\n",
        })
        self.check_unchanged()
        self.report(tools=sorted(tools), genericPreservedWhenDisabled=True, crossFileStaleness=True,
                    negativeFixturesPartial=True, runtimeCatalogLimitationPreserved=True,
                    independentContracts=self.contracts)


if __name__ == "__main__":
    main()
