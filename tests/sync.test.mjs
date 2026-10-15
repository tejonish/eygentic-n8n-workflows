import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sync, portable, importPayload, definition, dockerTarget, readWorkflows } from '../scripts/sync.mjs';

const workflow = (id = 'testID') => ({
  id, name: 'Example', nodes: [{ id: 'node1', name: 'Start', type: 'n8n-nodes-base.manualTrigger',
    typeVersion: 1, position: [0, 0], parameters: {} }], connections: {}, settings: {},
  active: true, updatedAt: 'runtime-metadata', staticData: { cursor: 12 }, pinData: { Start: [] }, tags: [],
});
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

function environment(t, initial = [workflow()]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'n8n-sync-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'workflows'));
  const db = new Map(initial.map(w => [w.id, structuredClone(w)]));
  const calls = [];
  let failImport = false, emptyExportError = false, driftAfterImport = false, editDuringPreflight = false;
  let exportCount = 0;
  // Model the Docker transport while exercising the real serialization,
  // filesystem, conflict checks, import plan, baseline, and verification code.
  function execute(command, args) {
    calls.push(args);
    if (command === 'git') {
      if (args[0] === 'rev-parse') return root;
      return '';
    }
    if (args.includes('restart')) return '';
    const output = args.find(arg => arg.startsWith('--output='));
    const input = args.find(arg => arg.startsWith('--input='));
    const hostPath = value => path.join(root, '.sync-state', value.split('/sync-state/')[1]);
    if (output) {
      exportCount++;
      if (editDuringPreflight && exportCount === 3) db.values().next().value.name = 'Concurrent edit';
      if (emptyExportError && !db.size) return 'Error exporting workflows. No workflows found with specified filters';
      write(hostPath(output.slice('--output='.length)), [...db.values()]);
    }
    if (input) {
      if (failImport) throw new Error('simulated import failure');
      for (const w of read(hostPath(input.slice('--input='.length)))) db.set(w.id, w);
      if (driftAfterImport) db.values().next().value.connections = { wrong: {} };
    }
    return '';
  }
  const exec = (command, opts = {}) => sync(command, opts, root, execute);
  return { root, db, calls, exec, fail: () => { failImport = true; },
    empty: () => { emptyExportError = true; }, drift: () => { driftAfterImport = true; },
    concurrent: () => { editDuringPreflight = true; },
    file: id => path.join(root, 'workflows', `${id}.json`) };
}

test('export/import round trip keeps IDs, strips runtime data, and skips repeat imports', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  const output = read(env.file('testID'));
  assert.equal(output.id, 'testID');
  assert.equal(output.active, undefined);
  assert.equal(output.staticData, undefined);
  assert.equal(output.pinData, undefined);
  output.name = 'Changed in Git';
  write(env.file('testID'), output);
  env.exec('import');
  assert.equal(env.db.get('testID').name, 'Changed in Git');
  assert.equal(env.db.get('testID').active, false);
  assert.deepEqual(env.db.get('testID').staticData, { cursor: 12 });
  const imports = () => env.calls.filter(args => args.includes('import:workflow')).length;
  assert.equal(imports(), 1);
  env.exec('import');
  assert.equal(imports(), 1);
});

test('blocks local canvas edits, but explicit overwrite takes a recovery snapshot', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  env.db.get('testID').name = 'Unexported local work';
  assert.throws(() => env.exec('import'), /Local edits/);
  assert.equal(env.db.get('testID').name, 'Unexported local work');
  env.exec('import', { overwrite: true });
  assert.equal(env.db.get('testID').name, 'Example');
  const snapshots = fs.readdirSync(path.join(env.root, '.sync-state', 'runs'));
  assert.ok(snapshots.some(dir => read(path.join(env.root, '.sync-state', 'runs', dir, 'before.json'))[0].name === 'Unexported local work'));
});

test('export refuses to replace repository changes not yet imported', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  const incoming = read(env.file('testID'));
  incoming.name = 'Colleague change';
  write(env.file('testID'), incoming);
  assert.throws(() => env.exec('export'), /Repository JSON changed/);
  assert.equal(read(env.file('testID')).name, 'Colleague change');
});

test('new colleague gets same workflow ID; dry-run leaves database alone', t => {
  const env = environment(t, []);
  write(env.file('testID'), portable(workflow()));
  env.exec('import', { dry: true });
  assert.equal(env.db.size, 0);
  env.exec('import');
  assert.equal(env.db.size, 1);
  assert.equal(env.db.get('testID').id, 'testID');
});

test('credentials are resolved per instance and missing mappings stop before any import', t => {
  const source = workflow();
  source.nodes[0].credentials = { httpBasicAuth: { id: 'source-secret-id', name: 'Test account' } };
  const file = portable(source);
  assert.equal(file.nodes[0].credentials.httpBasicAuth.id, undefined);
  const env = environment(t, []);
  write(env.file('testID'), file);
  write(env.file('second'), portable(workflow('second')));
  assert.throws(() => env.exec('import'), /Missing local credential mapping/);
  assert.equal(env.db.size, 0);
  const mappings = { 'httpBasicAuth:Test account': { id: 'colleague-id', name: 'Test account' } };
  write(path.join(env.root, 'credentials.local.json'), mappings);
  env.exec('import');
  assert.equal(env.db.get('testID').nodes[0].credentials.httpBasicAuth.id, 'colleague-id');
  assert.equal(importPayload(file, env.db.get('testID'), {}).nodes[0].credentials.httpBasicAuth.id, 'colleague-id');
});

test('failed import restarts service and leaves the baseline unchanged', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  const stateFile = path.join(env.root, '.sync-state', 'baseline.json');
  const before = read(stateFile);
  const incoming = read(env.file('testID'));
  incoming.name = 'New version';
  write(env.file('testID'), incoming);
  env.fail();
  assert.throws(() => env.exec('import'), /simulated import failure/);
  assert.ok(env.calls.some(args => args.includes('restart')));
  assert.deepEqual(read(stateFile), before);
});

test('pull checks local edits before changing Git', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  env.db.get('testID').nodes[0].position = [300, 0];
  assert.throws(() => env.exec('pull'), /Local edits/);
  assert.ok(!env.calls.some(args => args.includes('pull')));
});

test('renamed files cannot silently create duplicate workflow definitions', t => {
  const env = environment(t, []);
  write(path.join(env.root, 'workflows', 'friendly-name.json'), portable(workflow()));
  assert.throws(() => env.exec('import'), /stable workflow ID as filename/);
});

test('first import handles the actual n8n empty-database export response', t => {
  const env = environment(t, []);
  env.empty();
  write(env.file('testID'), portable(workflow()));
  env.exec('import');
  assert.equal(env.db.get('testID').name, 'Example');
});

test('placeholder credential IDs cannot reach the import command', () => {
  const w = workflow();
  w.nodes[0].credentials = { ollamaApi: { name: 'Ollama account' } };
  assert.throws(() => importPayload(w, undefined, {
    'ollamaApi:Ollama account': { id: 'REPLACE_WITH_LOCAL_OLLAMA_CREDENTIAL_ID', name: 'Ollama account' },
  }), /Missing local credential mapping/);
});

test('node groups, descriptions and graph data survive the portable conversion', () => {
  const w = workflow();
  w.nodeGroups = [{ id: 'group1', name: 'Research' }];
  w.description = 'Workflow description';
  assert.deepEqual(portable(w), definition(w));
});

test('read-back differences fail without advancing the baseline', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  const stateFile = path.join(env.root, '.sync-state', 'baseline.json');
  const baseline = read(stateFile);
  const incoming = read(env.file('testID'));
  incoming.name = 'Incoming';
  write(env.file('testID'), incoming);
  env.drift();
  assert.throws(() => env.exec('import'), /Read-back differs/);
  assert.deepEqual(read(stateFile), baseline);
});

test('edit during preflight stops before an import is attempted', t => {
  const env = environment(t);
  env.exec('export', { ids: ['testID'] });
  const incoming = read(env.file('testID'));
  incoming.name = 'Incoming';
  write(env.file('testID'), incoming);
  env.concurrent();
  assert.throws(() => env.exec('import'), /changed during preflight/);
  assert.ok(!env.calls.some(args => args.includes('import:workflow')));
});

test('existing deployments can select a different Compose service or a container', t => {
  const env = environment(t, []);
  const commands = [];
  const execute = (cmd, args) => { commands.push(args); return ''; };
  write(path.join(env.root, 'sync.local.json'), { composeFile: 'compose.local.yaml', service: 'automation' });
  const compose = dockerTarget(env.root, execute);
  compose.cli('--version');
  compose.restart();
  assert.ok(commands[0].includes(path.join(env.root, 'compose.local.yaml')));
  assert.equal(commands[0].at(-3), 'automation');
  assert.deepEqual(commands[1].slice(-2), ['restart', 'automation']);
  write(path.join(env.root, 'sync.local.json'), { container: 'my-existing-n8n' });
  dockerTarget(env.root, execute).cli('--version');
  assert.equal(commands[2][0], 'exec');
  assert.ok(commands[2].includes('my-existing-n8n'));
});

test('repository workflows retain the blog-to-research dependency and have no local credential IDs or pinned data', () => {
  const workspace = fileURLToPath(new URL('..', import.meta.url));
  const workflows = readWorkflows(workspace);
  const blog = workflows.get('OxVp2VSDXnvHSTjd');
  const research = workflows.get('AsBpCSZlpFaMb7et');
  assert.ok(blog);
  assert.ok(research);
  assert.ok(blog.nodes.some(n => n.type === 'n8n-nodes-base.executeWorkflow' && n.parameters.workflowId.value === research.id));
  for (const w of workflows.values()) {
    assert.equal(w.pinData, undefined);
    for (const n of w.nodes) {
      for (const ref of Object.values(n.credentials ?? {})) {
        assert.equal(ref.id, undefined);
        assert.ok(ref.name);
      }
    }
  }
});

test('the actual shared workflows round-trip through a new instance with local credential mappings', t => {
  const source = readWorkflows(fileURLToPath(new URL('..', import.meta.url)));
  const env = environment(t, []);
  env.empty();
  const mappings = {};
  for (const [id, w] of source) {
    write(env.file(id), w);
    for (const n of w.nodes) for (const [type, ref] of Object.entries(n.credentials ?? {})) {
      mappings[`${type}:${ref.name}`] = { id: `test-local-${type}`, name: ref.name };
    }
  }
  write(path.join(env.root, 'credentials.local.json'), mappings);
  env.exec('import');
  env.exec('export');
  for (const [id, w] of source) {
    assert.deepEqual(read(env.file(id)), w);
    assert.equal(env.db.get(id).active, false);
  }
});
