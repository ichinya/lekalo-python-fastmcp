"""Verify the exact v1.3.9 CLI against a candidate and its pinned counterparts."""
import json
import os
from pathlib import Path
import subprocess
import unittest

from test_portable_runtime import RuntimeCase, PACKAGE, RULE

ROOT = Path.cwd().resolve()
VERSIONS = {"lekalo-python": "0.3.3", "lekalo-python-fastapi": "0.3.0", PACKAGE: "0.3.1"}
PINS = {
    PACKAGE: "ab135fc101894d9e550899e7b25aee6428495886",
    "lekalo-python": "6af904b06fda6e39da6782ec40dd7e8a81415c03",
    "lekalo-python-fastapi": "a6f77776b9299d0637848e73445ad6db29ece97a",
}
MANIFEST = json.loads((ROOT / "lekalo.package.json").read_bytes())
CANDIDATE = MANIFEST["id"]


def source(package):
    return "path:" + str(ROOT) if package == CANDIDATE else f"gh/ichinya/{package}#{PINS[package]}"


class ReleasedHost(RuntimeCase):
    def setUp(self):
        self.assertEqual(MANIFEST["version"], VERSIONS[CANDIDATE])
        proc = subprocess.run([os.environ["LEKALO_BIN"], "--version"], capture_output=True, timeout=30)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stdout.strip(), b"lekalo 1.3.9")

    def qualify(self, name, package, filename, body):
        path = self.project(name, "app", source("lekalo-python"), source(package), filename, body)
        lock = self.runtime("lock")["lock"]
        component = lock["components"][name]
        self.assertEqual(len(component["rules"]), 1)
        for key, actual in [("lekalo-python", component["runtime"]["package"]), (package, component["rules"][0])]:
            self.assertEqual(actual["manifest"]["id"], key)
            self.assertEqual(actual["manifest"]["version"], VERSIONS[key])
            if key != CANDIDATE:
                self.assertEqual(actual["revision"], PINS[key])
        self.assertEqual(self.runtime("lock", "--offline")["lock"], lock)
        self.check()
        return path

    def assert_rejection(self, rule):
        errors = self.check(1)["diagnostics"]
        self.assertTrue(any(d["id"] == "runtime.rule-failed" and d["data"]["rule"] == rule for d in errors), errors)

    if CANDIDATE != "lekalo-python-fastapi":
        def test_factory_in_loop(self):
            path = self.qualify("mcp", PACKAGE, "server.py", '''from fastmcp import FastMCP


def build_server(spec, api_url) -> FastMCP:
    descriptors = build_tool_descriptors(spec)
    server = FastMCP(name="PushHard")

    for descriptor in descriptors:
        server.add_tool(
            SpecTool(descriptor=descriptor)
        )

    return server
''')
            tools = self.exported()["tool_registrations"]
            self.assertEqual(tools["static_tools"], [])
            self.assertEqual(tools["duplicate_static_names"], [])
            self.assert_dynamic(tools, 9)
            path.write_bytes(b'from fastmcp import FastMCP\ndef build_server():\n    server=FastMCP("empty")\n    return server\n')
            self.assert_rejection(RULE)

    if CANDIDATE != PACKAGE:
        def test_health_route(self):
            health = "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/health')\ndef health(): return 'ok'\n"
            package = "lekalo-python-fastapi"
            path = self.qualify("api", package, "main.py", health)
            fact = self.exported(package, "health-route")
            self.assertEqual(fact["routes"], [{"method": "GET", "path": "/health"}])
            path.write_bytes(health.replace("/health", "/ready").encode())
            self.assert_rejection("health-route")


if __name__ == "__main__":
    unittest.main()
