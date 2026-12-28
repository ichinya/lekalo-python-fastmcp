"""Portable registration rules for decorators and add_tool."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "lekalo-python-fastmcp"
RULE = "registered-tools"


class RuntimeCase(unittest.TestCase):
    def project(self, component, directory, runtime, rules, filename, content):
        temp = tempfile.TemporaryDirectory(prefix="fastmcp-runtime-")
        self.addCleanup(temp.cleanup)
        scratch = Path(temp.name).resolve()
        self.cwd = scratch / "project"
        self.component = component
        self.env = dict(os.environ, LEKALO_PACKAGE_HOME=str(scratch / "cache"))
        for key in ("LEKALO_PROJECT", "LEKALO_SERVICES"):
            self.env.pop(key, None)
        source = self.cwd / directory / filename
        source.parent.mkdir(parents=True)
        source.write_bytes(content.encode())
        settings = {"schema": "lekalo/runtime-config/v1", "components": {
            component: {"path": directory, "runtime": runtime, "rules": [rules]}
        }}
        if component == "app":
            config = f"""schema: lekalo/runtime-config/v1
components:
  app:
    path: {directory}
    runtime: {json.dumps(runtime)}
    rules:
      - {json.dumps(rules)}
"""
        else:
            config = json.dumps(settings)
        (self.cwd / "lekalo.yaml").write_bytes(config.encode())
        return source

    def runtime(self, *args, exit=0):
        proc = subprocess.run([os.environ.get("LEKALO_BIN", "lekalo"), "--json", "runtime", *args],
                              cwd=self.cwd, env=self.env, capture_output=True, timeout=120)
        self.assertEqual(proc.returncode, exit, proc.stderr or proc.stdout)
        return json.loads(proc.stderr if exit else proc.stdout)

    def check(self, exit=0):
        return self.runtime("check", "--component", self.component, exit=exit)

    def exported(self, package=PACKAGE, rule=RULE):
        result = self.runtime("export", "--component", self.component, "--package", package, "--rule", rule)
        contract = result["contract"]
        self.assertEqual(contract["package"], package)
        self.assertEqual(contract["rule"], rule)
        return contract["fact"]

    def assert_dynamic(self, data, line):
        self.assertEqual(data["static_count"], 0)
        self.assertEqual(data["dynamic_count"], 1)
        self.assertEqual(data["total_sites"], 1)
        self.assertIs(data["names_statically_known"], False)
        self.assertEqual(data["uncertainty"], "dynamic-tool-names")
        self.assertEqual(data["dynamic_registrations"], [
            dict(path="server.py", line=line, receiver="server", mechanism="add_tool",
                 context="loop", reason="dynamic-tool-name")
        ])


class RegisteredTools(RuntimeCase):
    def test_dynamic_literal_duplicate_and_empty(self):
        local = os.environ.get("LEKALO_PYTHON_RUNTIME_DIR")
        runtime = "path:" + local if local else json.loads((ROOT / "test/portable-contract.json").read_bytes())["runtime"]
        server = self.project("app", "src/mcp_server", runtime, "path:" + str(ROOT), "server.py",
                              '''from fastmcp import FastMCP
server = FastMCP(name="PushHard")
for descriptor in build_tool_descriptors(spec):
    server.add_tool(SpecTool(descriptor=descriptor, introspector=introspector, proxy=proxy))
''')
        lock = self.runtime("lock")["lock"]["components"]["app"]
        self.assertEqual(lock["rules"][0]["manifest"]["version"], "0.3.1")
        self.runtime("lock", "--offline")
        self.check()
        self.assert_dynamic(self.exported()["tool_registrations"], 4)
        server.write_bytes(b'''from fastmcp import FastMCP
server = FastMCP("literal")
@server.tool()
def health():
    return "ok"
def ping():
    return "pong"
server.add_tool(ping, name="ping_v1")
server.add_tool(Tool(name="spec_literal"))
''')
        self.check()
        tools = self.exported()["tool_registrations"]
        self.assertEqual(tools["static_count"], 3)
        self.assertEqual(tools["dynamic_count"], 0)
        self.assertIs(tools["names_statically_known"], True)
        self.assertEqual(tools["uncertainty"], "none")
        self.assertEqual([tool["name"] for tool in tools["static_tools"]], ["health", "ping_v1", "spec_literal"])
        for invalid in [b'''from fastmcp import FastMCP
server = FastMCP("dup")
@server.tool(name="same")
def a(): pass
def b(): pass
server.add_tool(b, name="same")
''', b'from fastmcp import FastMCP\nserver = FastMCP("empty")\ndef helper(): pass\n']:
            server.write_bytes(invalid)
            failure = self.check(1)["diagnostics"][0]
            self.assertEqual(failure["id"], "runtime.rule-failed")
            self.assertEqual(failure["data"]["rule"], RULE)


if __name__ == "__main__":
    unittest.main()
