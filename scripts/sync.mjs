#!/usr/bin/env node
// Requires Node.js 20+. No npm packages. Run from any working directory.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stable = value => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])])) : value;
export const hash = value => crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(stable(value), null, 2) + '\n');
  fs.renameSync(temp, file);
};

export function definition(workflow) {
  return {
    id: workflow.id, name: workflow.name, nodes: workflow.nodes,
    connections: workflow.connections, settings: workflow.settings ?? {},
    nodeGroups: workflow.nodeGroups ?? [], description: workflow.description ?? '',
  };
}

export function portable(workflow) {
  const result = structuredClone(definition(workflow));
  // References only. Secrets inside node parameters still require human review.
  for (const node of result.nodes) {
    for (const credential of Object.values(node.credentials ?? {})) {
      delete credential.id;
    }
  }
  return result;
}

export function validate(workflow) {
  if (!workflow || typeof workflow.id !== 'string' || !/^[\w-]+$/.test(workflow.id)
    || typeof workflow.name !== 'string' || !Array.isArray(workflow.nodes)
    || !workflow.connections || typeof workflow.connections !== 'object') {
    throw new Error('Invalid workflow JSON: require a safe string id, name, nodes and connections.');
  }
  return workflow;
}

export function readWorkflows(workspace) {
  const result = new Map();
  const directory = path.join(workspace, 'workflows');
  for (const file of fs.readdirSync(directory).filter(f => f.endsWith('.json'))) {
    const workflow = validate(read(path.join(directory, file)));
    if (file !== `${workflow.id}.json`) throw new Error(`Use the stable workflow ID as filename: ${workflow.id}.json`);
    if (result.has(workflow.id)) throw new Error(`Duplicate workflow ID: ${workflow.id}`);
    result.set(workflow.id, workflow);
  }
  return result;
}

export function dockerTarget(workspace, execute = run) {
  const configFile = path.join(workspace, 'sync.local.json');
  const config = fs.existsSync(configFile) ? read(configFile) : {};
  const invoke = (...args) => execute('docker', args, workspace);
  if (config.container) {
    if (typeof config.container !== 'string' || config.container.startsWith('-')) throw new Error('Invalid container name.');
    return {
      cli: (...args) => invoke('exec', '--user', 'node', '--env', 'N8N_LOG_LEVEL=debug', config.container, 'n8n', ...args),
      restart: () => invoke('restart', config.container),
    };
  }
  const composeFile = config.composeFile ?? 'compose.yaml';
  const service = config.service ?? 'n8n';
  if (typeof composeFile !== 'string' || typeof service !== 'string' || !/^[\w.-]+$/.test(service)) {
    throw new Error('sync.local.json needs a composeFile path and a valid Compose service name.');
  }
  const compose = (...args) => invoke('compose', '-f', path.resolve(workspace, composeFile), ...args);
  return {
    cli: (...args) => compose('exec', '-T', '--user', 'node', '--env', 'N8N_LOG_LEVEL=debug', service, 'n8n', ...args),
    restart: () => compose('restart', service),
  };
}

export function importPayload(incoming, current, mappings) {
  const result = structuredClone(definition(incoming));
  for (const node of result.nodes) {
    const localNode = current?.nodes.find(n => n.id === node.id);
    for (const [type, ref] of Object.entries(node.credentials ?? {})) {
      const key = `${type}:${ref.name}`;
      const previous = localNode?.credentials?.[type];
      const match = mappings[key] ?? (previous?.name === ref.name ? previous : undefined);
      if (typeof match?.id !== 'string' || !match.id.trim() || /REPLACE|YOUR_|LOCAL_ID/i.test(match.id) || match.name !== ref.name) {
        throw new Error(`Missing local credential mapping for ${key} in ${incoming.name}. See README.`);
      }
      node.credentials[type] = structuredClone(match);
    }
  }
  // Local credentials and IDs resolved above. Execution state never comes from Git.
  return {
    ...result, active: false, pinData: current?.pinData ?? {},
    staticData: current?.staticData ?? null, tags: current?.tags ?? [],
  };
}

export function assertImportSafe(incoming, current, baseline, overwrite) {
  if (!current || overwrite) return;
  const localHash = hash(definition(current));
  if (baseline?.local === localHash) return;
  if (hash(portable(incoming)) === hash(portable(current))) return;
  throw new Error(`Local edits or unknown baseline for ${incoming.id}. Export first, or use --overwrite-local deliberately.`);
}

export function assertExportSafe(file, baseline, next) {
  if (!file) return;
  const currentHash = hash(file);
  if (currentHash === hash(next) || baseline?.repo === currentHash) return;
  throw new Error(`Repository JSON changed for ${next.id}. Import or reconcile it before exporting.`);
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error) throw new Error(`Cannot start ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed:\n${result.stderr || result.stdout}`);
  return (command === 'docker' ? `${result.stdout}\n${result.stderr}` : result.stdout).trim();
}

export function main(argv = process.argv.slice(2)) {
  const command = argv.shift();
  if (!command || command === '--help') {
    console.log('Usage: node scripts/sync.mjs setup | export [--id ID ...] | import [--dry-run] [--overwrite-local] | pull');
    return;
  }
  if (!['setup', 'export', 'import', 'pull'].includes(command)) throw new Error(`Unknown command: ${command}`);
  const ids = [];
  let overwrite = false, dry = false;
  while (argv.length) {
    const arg = argv.shift();
    if (arg === '--id' && command === 'export' && argv[0] && /^[\w-]+$/.test(argv[0])) ids.push(argv.shift());
    else if (arg === '--overwrite-local' && command === 'import') overwrite = true;
    else if (arg === '--dry-run' && command === 'import') dry = true;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  fs.mkdirSync(path.join(root, '.sync-state'), { recursive: true });
  fs.mkdirSync(path.join(root, 'workflows'), { recursive: true });
  if (command === 'setup') {
    console.log('Created workflows/ and .sync-state/. Next: follow README.md to configure Docker and local credentials.');
    return;
  }
  const lock = path.join(root, '.sync-state', 'lock');
  try { fs.mkdirSync(lock); }
  catch { throw new Error('Another sync is running, or a prior run crashed. See README lock recovery.'); }
  try {
    sync(command, { ids, overwrite, dry });
  } finally { fs.rmdirSync(lock); }
}

export function sync(command, { ids = [], overwrite = false, dry = false }, workspace = root, execute = run) {
  const root = workspace;
  const stateFile = path.join(root, '.sync-state', 'baseline.json');
  const state = fs.existsSync(stateFile) ? read(stateFile) : {};
  const runId = crypto.randomUUID();
  const runDir = path.join(root, '.sync-state', 'runs', runId);
  fs.mkdirSync(runDir, { recursive: true });
  const containerDir = `/sync-state/runs/${runId}`;
  const { cli, restart } = dockerTarget(root, execute);
  const snapshot = name => {
    const snapshotFile = path.join(runDir, `${name}.json`);
    let logs;
    try { logs = cli('export:workflow', '--all', '--pretty', `--output=${containerDir}/${name}.json`); }
    catch (error) {
      if (!error.message.includes('No workflows found with specified filters')) throw error;
      logs = error.message;
    }
    // n8n reports an empty database as an export error, not an empty array.
    // Debug logging above exposes that specific diagnosis on current versions.
    if (!fs.existsSync(snapshotFile) && logs?.includes('No workflows found with specified filters')) write(snapshotFile, []);
    if (!fs.existsSync(snapshotFile)) throw new Error('Export did not appear on this computer. Check that /sync-state mounts THIS repository\'s .sync-state folder.');
    const values = read(snapshotFile);
    if (!Array.isArray(values)) throw new Error('Expected an array from n8n export:workflow --all.');
    return new Map(values.map(w => [validate(w).id, w]));
  };
  let files = readWorkflows(root);
  const current = snapshot('before');
  console.log(`Local recovery snapshot: .sync-state/runs/${runId}/before.json`);
  if (command === 'export') {
    const selected = ids.length ? [...new Set(ids)] : [...files.keys()];
    if (!selected.length) throw new Error('First export needs --id YOUR_WORKFLOW_ID.');
    const outputs = selected.map(id => {
      if (!current.has(id)) throw new Error(`Workflow ${id} is not in this n8n instance. No files written.`);
      const output = portable(current.get(id));
      assertExportSafe(files.get(id), state[id], output);
      return [id, output];
    });
    for (const [id, output] of outputs) {
      write(path.join(root, 'workflows', `${id}.json`), output);
      state[id] = { local: hash(definition(current.get(id))), repo: hash(output) };
      write(stateFile, state);
      console.log(`Exported ${id}`);
    }
    console.log('Review git diff for secrets and logic, then commit and push your branch.');
    return;
  }
  if (command === 'pull') {
    const gitRoot = path.resolve(execute('git', ['rev-parse', '--show-toplevel'], root));
    if (gitRoot !== root) throw new Error('Use this kit as its own Git repository before running pull.');
    if (execute('git', ['status', '--porcelain'], root)) throw new Error('Commit or stash repository changes before pull.');
    // Check ALL tracked local definitions before Git can change repository files.
    for (const [id, file] of files) assertImportSafe(file, current.get(id), state[id], false);
    execute('git', ['pull', '--ff-only'], root);
    files = readWorkflows(root);
  }
  if (!files.size) throw new Error('No workflows/*.json files found.');
  const mappingPath = path.join(root, 'credentials.local.json');
  const mappings = fs.existsSync(mappingPath) ? read(mappingPath) : {};
  const plan = [];
  // Complete every preflight check before importing any workflow.
  for (const [id, file] of files) {
    assertImportSafe(file, current.get(id), state[id], overwrite);
    const payload = importPayload(file, current.get(id), mappings);
    if (!current.has(id) || hash(definition(payload)) !== hash(definition(current.get(id)))) {
      plan.push([id, file, payload]);
    }
  }
  console.log(`Will import ${plan.length} workflow(s). Unchanged workflows are skipped.`);
  if (dry) { console.log('Dry run: no database changes.'); return; }
  if (!plan.length) {
    for (const [id, file] of files) state[id] = { local: hash(definition(current.get(id))), repo: hash(file) };
    write(stateFile, state);
    return;
  }
  write(path.join(runDir, 'incoming.json'), plan.map(([, , payload]) => payload));
  // A canvas edit during preflight must stop the import too. This is still not
  // an atomic database lock: pause editing for the entire import operation.
  const recheck = snapshot('pre-import');
  for (const [id] of plan) {
    if (hash(recheck.has(id) ? definition(recheck.get(id)) : null)
      !== hash(current.has(id) ? definition(current.get(id)) : null)) {
      throw new Error(`Workflow ${id} changed during preflight. Import stopped.`);
    }
  }
  try {
    cli('import:workflow', `--input=${containerDir}/incoming.json`);
  } finally {
    // Server CLI writes the database directly. Restart even after a partial
    // failure so the running process cannot keep stale trigger state.
    restart();
  }
  // Compose restart can return before n8n is ready; the Server CLI reads the DB
  // directly and doesn't require the HTTP server to be ready.
  const after = snapshot('after');
  for (const [id, file, payload] of plan) {
    if (!after.has(id) || hash(definition(after.get(id))) !== hash(definition(payload))) {
      throw new Error(`Read-back differs for ${id}. Inspect snapshots in ${runDir}; baseline not advanced.`);
    }
  }
  for (const [id, file] of files) state[id] = { local: hash(definition(after.get(id))), repo: hash(file) };
  write(stateFile, state);
  console.log('Imported and read back successfully. Reload the editor. Test, then activate/publish deliberately.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
