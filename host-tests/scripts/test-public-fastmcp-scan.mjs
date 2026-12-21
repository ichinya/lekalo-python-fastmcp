#!/usr/bin/env node
// FastMCP issue #1: public CLI, actual confined Python adapter; all app sources are synthetic.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--validate-contracts'));
const contractMode = process.argv.includes('--validate-contracts');
const scriptDir = dirname(fileURLToPath(import.meta.url));
const repo = resolve(scriptDir, '..');
const evidencePackage = process.env.LEKALO_FASTMCP_EVIDENCE_PACKAGE ?? resolve(repo, '..', 'evidence');
const schemas = process.env.LEKALO_TEST_CONTRACTS ?? join(repo, 'contracts');
const suffix = process.platform === 'win32' ? '.exe' : '';
const binary = process.env.LEKALO_BIN ?? join(repo, `target/debug/lekalo${suffix}`);
const adapter = process.env.LEKALO_PYTHON_ADAPTER_BIN ?? join(repo, `tests/external/lekalo-python/target/debug/lekalo-target-python${suffix}`);

const parent = realpathSync(tmpdir());
const root = mkdtempSync(join(parent, 'lekalo-public-fastmcp-'));
const profile = {
  id: 'standalone',
  mode: 'observed',
  target: 'python',
  readRoots: [{ kind: 'tree', path: 'src' }],
  exclusions: [],
  provenance: { origin: 'declared', revision: 'fastmcp-public-gate', disposition: 'public-fixture' },
};

const sha256 = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

function cli(args, expected = 0, cwd = root) {
  const env = { ...process.env };
  delete env.LEKALO_PROJECT;
  const result = spawnSync(binary, ['--json', ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return JSON.parse(result.stdout.trim() || result.stderr.trim());
}

function inventory(path) {
  return readdirSync(path, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => entry.isDirectory()
      ? inventory(join(path, entry.name)).map(([p, d]) => [`${entry.name}/${p}`, d])
      : [[entry.name, createHash('sha256').update(readFileSync(join(path, entry.name))).digest('hex')]]);
}

function validateContracts(index, pin) {
  const require = createRequire(process.env.LEKALO_AJV_NODE_PATH ? `${process.env.LEKALO_AJV_NODE_PATH}/` : import.meta.url);
  assert.equal(require('ajv/package.json').version, '8.20.0');
  const Ajv = require('ajv/dist/2020.js').default;
  const ajv = new Ajv({ strict: true, allErrors: true });
  const schema = (name) => JSON.parse(readFileSync(join(schemas, `${name}.json`), 'utf8'));

  const indexValidator = ajv.compile(schema('observed-index.schema.v1.3.0'));
  assert(indexValidator(index), JSON.stringify(indexValidator.errors));

  const payloadSchema = JSON.parse(readFileSync(join(evidencePackage, 'payload.schema.json'), 'utf8'));
  const payloadValidator = ajv.compile(payloadSchema);
  for (const record of index.evidence_groups[0].facts) {
    assert(payloadValidator(record.fact.payload), JSON.stringify(payloadValidator.errors));
  }

  const request = {
    protocol: 'lekalo.target/v1',
    protocol_version: '1.4.0',
    operation: 'scan',
    project_root: '.',
    target: 'python',
    profile: profile.id,
    request_id: `req-${'0'.repeat(64)}`,
  };
  const raw = spawnSync(adapter, [
    '--lekalo-project-profile-json', JSON.stringify(profile),
    '--lekalo-evidence-pins-json', JSON.stringify({ 'fastmcp-tools': { package_digest: pin.package_digest, schema_digest: pin.schema_digest } }),
  ], { cwd: root, input: JSON.stringify(request), encoding: 'utf8', timeout: 20_000, maxBuffer: 16 * 1024 * 1024 });
  assert.ifError(raw.error);
  assert.equal(raw.status, 0, raw.stderr);
  const wire = JSON.parse(raw.stdout);
  const wireValidator = ajv.compile(schema('target-protocol.schema.v1.4.0'));
  assert(wireValidator(wire), JSON.stringify(wireValidator.errors));
}

try {
  const fixture = join(repo, 'tests/fixtures/python-scan/fastmcp');
  cpSync(join(fixture, 'src'), join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'pyproject.toml'), '[project]\nname="fastmcp-fixture"\nversion="0.0.0"\n');
  const sourceBefore = inventory(join(root, 'src'));

  cli(['init', '--adopt', '--target', 'python', '--project-id', 'fastmcp_orders', '--project', '.']);
  if (!existsSync(join(root, 'lekalo/modules/orders'))) {
    cli(['module', 'new', 'orders', '--project', '.']);
  }
  cpSync(join(fixture, 'entities.yaml'), join(root, 'lekalo/modules/orders/entities.yaml'));
  const modelBefore = inventory(join(root, 'lekalo'));

  const runScan = () => cli([
    'scan', '--target', 'python', '--profile', 'standalone', '--project', '.',
    '--', adapter, '--lekalo-project-profile-json', JSON.stringify(profile),
  ]);

  // 1. Disabled provider (no lekalo.evidence.json) preserves the generic Python scan.
  const genericSummary = runScan();
  assert.equal(genericSummary.status, 'valid');
  const indexPath = join(root, '.lekalo/import/observed/index.json');
  const genericIndex = JSON.parse(readFileSync(indexPath, 'utf8'));
  assert.equal(genericIndex.schema_version, 'lekalo/observed-index/v1.1.0');
  assert.equal(genericIndex.evidence_groups, undefined);

  // 2. Enable opt-in FastMCP evidence package via lekalo.evidence.json.
  const packageDir = join(root, 'fastmcp-evidence');
  cpSync(evidencePackage, packageDir, { recursive: true });
  const packFiles = Object.fromEntries(
    ['lekalo.package.json', 'payload.schema.json'].map((file) => [file, sha256(readFileSync(join(packageDir, file)))]),
  );
  const pin = {
    source: 'path:fastmcp-evidence',
    package_digest: sha256(JSON.stringify(packFiles)),
    schema_digest: packFiles['payload.schema.json'],
  };
  const producerDigest = sha256(readFileSync(adapter));
  writeFileSync(join(root, 'lekalo.evidence.json'), JSON.stringify({
    schema: 'lekalo/evidence-config/v1',
    scans: [{
      target: 'python',
      profile: 'standalone',
      producer: genericIndex.adapter,
      program_digest: producerDigest,
      entry_digest: producerDigest,
      families: { 'fastmcp-tools': pin },
    }],
  }));

  // 3. Deterministic scan with FastMCP provider enabled.
  const cold = runScan();
  assert.equal(cold.status, 'valid');
  const bytes = readFileSync(indexPath);
  runScan();
  assert.deepEqual(readFileSync(indexPath), bytes, 'repeat FastMCP scan must be byte-identical');
  const index = JSON.parse(bytes);
  assert.equal(index.schema_version, 'lekalo/observed-index/v1.3.0');
  if (contractMode) validateContracts(index, pin);

  assert.equal(index.evidence_groups.length, 1);
  const [group] = index.evidence_groups;
  assert.equal(group.family, 'fastmcp-tools');
  assert.equal(group.coverage, 'complete');
  const byName = new Map(group.facts.map((record) => [record.fact.payload.name, record]));
  assert.deepEqual(
    [...byName.keys()].sort(),
    ['list_status', 'orders.health', 'orders.lookup', 'orders.ping'],
  );

  // Check explicit name, description, provable annotations, cross-file source closure, and runtime limitation.
  const lookupRecord = byName.get('orders.lookup');
  assert(lookupRecord);
  const lookupSymbol = index.symbols.find((s) => s.id === 'orders.handlers.lookup_order');
  assert(lookupSymbol);
  assert.equal(lookupRecord.fact.subject, lookupSymbol.stable_key);
  assert.equal(lookupRecord.fact.payload.handler_native, lookupSymbol.stable_key);
  assert.equal(lookupRecord.fact.payload.description, 'Look up an order');
  assert.equal(lookupRecord.fact.payload.return_annotation, 'dict[str, str]');
  assert.deepEqual(lookupRecord.fact.payload.parameters, [
    { annotation: 'str', has_default: false, name: 'order_id' },
    { annotation: 'int', has_default: true, name: 'limit' },
  ]);
  assert(lookupRecord.fact.payload.limitations.includes('runtime-catalog-unobserved'));
  assert.deepEqual(
    lookupRecord.fact.sources.map((s) => s.path),
    ['src/orders/base.py', 'src/orders/handlers.py', 'src/orders/main.py', 'src/orders/registrars.py', 'src/orders/server.py'],
  );

  // 4. Proposal -> confirmation -> audit -> inspect / impact / context.
  const propose = () => cli(['bindings', 'propose', '--project', '.']).proposals
    .find((p) => p.symbol === 'orders.handlers.lookup_order');
  const proposed = propose();
  assert(proposed);
  assert.equal(proposed.ambiguous, false);

  // Drift in registration file before confirmation refuses confirmation without writing.
  const regPath = join(root, 'src/orders/registrars.py');
  const regOriginal = readFileSync(regPath, 'utf8');
  writeFileSync(regPath, `${regOriginal}\n# registration drift before confirm\n`);
  cli(['bindings', 'confirm', proposed.proposal, '--project', '.'], 1);
  assert.deepEqual(readFileSync(indexPath), bytes, 'stale confirmation must refuse without writing');
  writeFileSync(regPath, regOriginal);

  cli(['bindings', 'confirm', proposed.proposal, '--project', '.']);
  cli(['bindings', 'audit', '--project', '.']);
  cli(['validate', '--strict', '--project', '.']);

  for (const command of [['observe', 'inspect'], ['observe', 'impact'], ['inspect'], ['impact'], ['context']]) {
    const out = cli([
      ...command,
      'orders.handlers.lookup_order',
      ...(command[0] === 'context' ? ['--budget', '4000'] : []),
      '--project', '.',
    ]);
    assert(out && typeof out === 'object', `${command.join(' ')} returned valid JSON`);
  }

  // Zero mutation of canonical model and source tree.
  assert.deepEqual(inventory(join(root, 'lekalo')), modelBefore);
  assert.deepEqual(inventory(join(root, 'src')), sourceBefore);

  // 5. Changing registration while handler file is unchanged makes confirmed binding stale.
  writeFileSync(regPath, regOriginal.replace('orders.lookup', 'orders.lookup_v2'));
  const staleAudit = cli(['bindings', 'audit', '--project', '.'], 1);
  assert(
    staleAudit.diagnostics.some((d) => d.id === 'observed.stale-binding' && d.data?.symbol === 'orders.handlers.lookup_order'),
    JSON.stringify(staleAudit),
  );
  assert.deepEqual(
    inventory(join(root, 'src')).find(([p]) => p === 'orders/handlers.py'),
    sourceBefore.find(([p]) => p === 'orders/handlers.py'),
    'handler source file stayed unchanged',
  );
  writeFileSync(regPath, regOriginal);

  // 6. Negative fixtures: lookalike, rebinding, dynamic name, conditional, uncalled registrar -> partial coverage + uncertainty.
  const mainPath = join(root, 'src/orders/main.py');
  const mainOriginal = readFileSync(mainPath, 'utf8');
  for (const [label, extra, expectedDetail] of [
    ['lookalike', "from fake_mcp import FastMCP as FakeMCP\nfake = FakeMCP('x')\n@fake.tool()\ndef bad_fake(): return 1\n", 'fastmcp-lookalike-server'],
    ['dynamic-name', "@server.tool(name=compute_name())\ndef dyn(): return 1\n", 'fastmcp-dynamic-tool-name'],
    ['conditional', "if FEATURE_FLAG:\n    @server.tool()\n    def cond(): return 1\n", 'fastmcp-conditional-registration'],
    ['uncalled-registrar', "def register_later(mcp):\n    @mcp.tool()\n    def ghost(): return 1\n", 'fastmcp-uncalled-registrar'],
    ['rebinding', "server = object()\n", 'fastmcp-server-rebound'],
  ]) {
    writeFileSync(mainPath, `${mainOriginal}\n${extra}`);
    runScan();
    const negIndex = JSON.parse(readFileSync(indexPath, 'utf8'));
    assert.equal(negIndex.evidence_groups[0].coverage, 'partial', `${label} must not claim complete coverage`);
    assert(
      negIndex.native_uncertainty.some((u) => u.detail === expectedDetail),
      `${label}: expected uncertainty ${expectedDetail}, got ${JSON.stringify(negIndex.native_uncertainty)}`,
    );
  }
  writeFileSync(mainPath, mainOriginal);

  console.log(JSON.stringify({
    ok: true,
    gate: 'public-fastmcp-scan',
    tools: [...byName.keys()].sort(),
    genericPreservedWhenDisabled: true,
    crossFileStaleness: true,
    negativeFixturesPartial: true,
    runtimeCatalogLimitationPreserved: true,
    independentContracts: contractMode,
  }));
} finally {
  const checked = realpathSync(root);
  assert.equal(dirname(checked), parent);
  assert(basename(checked).startsWith('lekalo-public-fastmcp-'));
  rmSync(checked, { recursive: true, force: true, maxRetries: 3 });
}
