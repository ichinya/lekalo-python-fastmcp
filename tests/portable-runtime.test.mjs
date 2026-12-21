import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const rulesRoot = fileURLToPath(new URL('../', import.meta.url));
const contractFixture = JSON.parse(readFileSync(new URL('../test/portable-contract.json', import.meta.url), 'utf8'));
const runtimeSource = process.env.LEKALO_PYTHON_RUNTIME_DIR
  ? `path:${process.env.LEKALO_PYTHON_RUNTIME_DIR}`
  : contractFixture.runtime;

function setupProject(t, serverPy, extraFiles = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'fastmcp-runtime-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const project = join(scratch, 'project');
  const appDir = join(project, 'src', 'mcp_server');
  mkdirSync(appDir, { recursive: true });
  writeFileSync(join(appDir, 'server.py'), serverPy);
  for (const [rel, content] of Object.entries(extraFiles)) {
    writeFileSync(join(appDir, rel), content);
  }
  const settings = join(project, 'lekalo.yaml');
  writeFileSync(
    settings,
    [
      'schema: lekalo/runtime-config/v1',
      'components:',
      '  app:',
      '    path: src/mcp_server',
      `    runtime: ${JSON.stringify(runtimeSource)}`,
      '    rules:',
      `      - ${JSON.stringify('path:' + rulesRoot)}`,
      '',
    ].join('\n'),
  );
  const env = { ...process.env, LEKALO_PACKAGE_HOME: join(scratch, 'cache') };
  delete env.LEKALO_PROJECT;
  delete env.LEKALO_SERVICES;

  function run(args, exit = 0) {
    const result = spawnSync(process.env.LEKALO_BIN || 'lekalo', ['--json', 'runtime', ...args], {
      cwd: project,
      encoding: 'utf8',
      timeout: 120_000,
      env,
    });
    assert.ifError(result.error);
    assert.equal(result.status, exit, result.stderr || result.stdout);
    return JSON.parse(exit === 0 ? result.stdout : result.stderr);
  }
  return { scratch, project, settings, run };
}

test('accepts decorators, literal add_tool, and dynamic loop add_tool with explicit uncertainty; rejects empty and duplicates', (t) => {
  // 1. Dynamic loop add_tool (exact PushHard scenario from lekalo-python#22)
  const { project, run } = setupProject(
    t,
    [
      'from fastmcp import FastMCP',
      'server = FastMCP(name="PushHard")',
      'for descriptor in build_tool_descriptors(spec):',
      '    server.add_tool(SpecTool(descriptor=descriptor, introspector=introspector, proxy=proxy))',
      '',
    ].join('\n'),
  );
  const locked = run(['lock']).lock.components.app;
  assert.equal(locked.rules[0].manifest.version, '0.3.0');
  run(['lock', '--offline']);
  run(['check', '--component', 'app']);

  const exportedDyn = run([
    'export', '--component', 'app',
    '--package', 'lekalo-python-fastmcp', '--rule', 'registered-tools',
  ]).contract.fact.tool_registrations;
  assert.equal(exportedDyn.static_count, 0);
  assert.equal(exportedDyn.dynamic_count, 1);
  assert.equal(exportedDyn.total_sites, 1);
  assert.equal(exportedDyn.names_statically_known, false);
  assert.equal(exportedDyn.uncertainty, 'dynamic-tool-names');
  assert.deepEqual(exportedDyn.dynamic_registrations, [
    {
      path: 'server.py',
      line: 4,
      receiver: 'server',
      mechanism: 'add_tool',
      context: 'loop',
      reason: 'dynamic-tool-name',
    },
  ]);

  // 2. Programmatic literal add_tool + decorator
  const serverPath = join(project, 'src', 'mcp_server', 'server.py');
  writeFileSync(
    serverPath,
    [
      'from fastmcp import FastMCP',
      'server = FastMCP("literal")',
      '@server.tool()',
      'def health():',
      '    return "ok"',
      'def ping():',
      '    return "pong"',
      'server.add_tool(ping, name="ping_v1")',
      'server.add_tool(Tool(name="spec_literal"))',
      '',
    ].join('\n'),
  );
  run(['check', '--component', 'app']);
  const exportedStatic = run([
    'export', '--component', 'app',
    '--package', 'lekalo-python-fastmcp', '--rule', 'registered-tools',
  ]).contract.fact.tool_registrations;
  assert.equal(exportedStatic.static_count, 3);
  assert.equal(exportedStatic.dynamic_count, 0);
  assert.equal(exportedStatic.names_statically_known, true);
  assert.equal(exportedStatic.uncertainty, 'none');
  assert.deepEqual(exportedStatic.static_tools.map((row) => row.name), ['health', 'ping_v1', 'spec_literal']);

  // 3. Duplicate static tool names fail registered-tools
  writeFileSync(
    serverPath,
    [
      'from fastmcp import FastMCP',
      'server = FastMCP("dup")',
      '@server.tool(name="same")',
      'def a(): pass',
      'def b(): pass',
      'server.add_tool(b, name="same")',
      '',
    ].join('\n'),
  );
  const dupFail = run(['check', '--component', 'app'], 1).diagnostics[0];
  assert.equal(dupFail.id, 'runtime.rule-failed');
  assert.equal(dupFail.data.rule, 'registered-tools');

  // 4. Empty FastMCP server fails registered-tools
  writeFileSync(
    serverPath,
    'from fastmcp import FastMCP\nserver = FastMCP("empty")\ndef helper(): pass\n',
  );
  const emptyFail = run(['check', '--component', 'app'], 1).diagnostics[0];
  assert.equal(emptyFail.id, 'runtime.rule-failed');
  assert.equal(emptyFail.data.rule, 'registered-tools');
});
