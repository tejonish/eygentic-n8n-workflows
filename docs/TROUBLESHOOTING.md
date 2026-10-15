# Troubleshooting and command reference

## Command reference

Run these commands in the repository directory:

| Command | Effect |
| --- | --- |
| `node scripts/sync.mjs setup` | Creates local folders; does not start Docker. |
| `node scripts/sync.mjs export` | Exports workflows already tracked in `workflows/`. |
| `node scripts/sync.mjs export --id ID` | Exports one workflow, including a new one. Repeat `--id` for more. |
| `node scripts/sync.mjs import --dry-run` | Checks definitions, local edits, and credential mappings; no workflow writes. |
| `node scripts/sync.mjs import` | Imports changed definitions and restarts local n8n. |
| `node scripts/sync.mjs pull` | Checks local edits and Git status, runs `git pull --ff-only`, then imports. |
| `node --test tests/sync.test.mjs` | Runs offline tests; no real Docker or service calls. |

`pull` follows the current branch's configured upstream, not always `main`.
The initial `git clone` configures `main` to track GitHub's `main`.
Sync does not automatically commit, push, merge conflicts, activate workflows,
or schedule background runs.

## Local edits or unknown baseline

The n8n canvas differs from the last synchronized definition. Export, review,
commit, and push local changes before receiving someone else's changes.

If Git already has different incoming changes, preserve both versions and
reconcile them with your teammate. Each sync attempt leaves a local recovery
snapshot under `.sync-state/runs/<run-id>/before.json`. It contains the saved
database version, not unsaved browser edits. Save in n8n before running sync.

For a deliberate first import where you want Git to replace the existing local
definition, `node scripts/sync.mjs import --overwrite-local` bypasses the local
edit check and still takes a snapshot. Review both versions first. This override
does not bypass missing credential mappings.

If the existing local version is the one to keep and a first export is blocked,
copy the incoming JSON to a separate safe location before replacing it. Establish
the Git version with an import only after deciding what to preserve, then reapply
and export the intended local changes. Do not delete the baseline or use a force
push to silence the check.

## Repository JSON changed

An export would replace repository changes that have not been imported into the
canvas. Import/reconcile them before exporting. Git branches do not provide
separate n8n databases. After switching branches, import the desired branch's
definitions before continuing to edit the canvas.

## Missing local credential mapping

Create the credential in local n8n first. Copy `credentials.example.json` to
`credentials.local.json` and replace every ID placeholder. Keep shared credential
names unchanged. The file contains IDs only; actual keys stay in n8n.

Existing nodes can reuse their configured local credentials if node ID, type,
and credential name match. Explicit local mappings take precedence. A missing
mapping or an unchanged placeholder stops preflight before any workflow import.
The script cannot verify that an arbitrary credential ID belongs to the intended
external account; test its connection in n8n.

## Export did not appear on this computer

The selected container must mount THIS clone's `.sync-state` directory at
`/sync-state`. Check Docker's `Mounts` output. Confirm the container is running
and its `node` user can write there. Other export failures also stop here; inspect
the container's CLI/database configuration. The script never treats an arbitrary
failed export as an empty database. It recognizes n8n's specific empty-workflows
diagnostic for a fresh instance.

## Git has uncommitted changes or branches diverged

Commit or stash repository changes before `pull`. Export local canvas edits
before switching branches. If branches diverge, reconcile them with a normal Git
merge/rebase. Review JSON conflicts and test the merged workflow in n8n. Do not
force-push `main` to resolve a conflict.

## Import or read-back failed

Database imports may be partial. Inspect the printed run folder's `before.json`,
`incoming.json`, and `after.json` if present. The baseline is not advanced on an
import/read-back failure, but database changes may already have happened. Resolve
the partial state before retrying. Do not assume the batch is transactional.

The script restarts n8n after an attempted import to refresh trigger state, even
if the CLI fails. It reads workflow definitions back and checks them against the
planned payload. A version that normalizes definitions differently can fail that
comparison; inspect the diff before accepting a new baseline.

Pause editing for the entire import. The script checks again just before writing
but cannot lock the browser or prevent an edit racing the actual database write.
Unchanged definitions are skipped. Changed imports are inactive; confirm n8n's
activation/publishing state after testing.

## Lock remains after a crash

Verify that no other sync process is running. Then remove only the empty
`.sync-state/lock` directory and rerun. Do not delete `.sync-state` or its baseline.

## Local recovery files and limits

Every snapshot exports all saved workflows to the ignored local run directory.
This includes untracked local workflows and potentially sensitive pinned data or
hardcoded node parameters. Keep the folder private. Delete old run directories
deliberately when they are no longer needed. These are workflow recovery files,
not complete database backups; they do not include credential secrets or the
encryption key.

Git definitions omit credential IDs, pinned samples, static execution state,
activation, tags, history, timestamps, and sharing metadata. Existing local tags,
pinned data, and static state are carried through an update. Node logic,
connections, settings, groups, descriptions, workflow IDs, and credential names
are tracked. Keep credential names distinct when they represent different accounts.

Deleting a JSON file does not delete its n8n workflow. The script doesn't sync
archives, execution history, installed community nodes, account configuration,
environment variables, or activation. Use the same n8n and node versions on both
computers. This setup is for single-main local development, not queue-mode or
multi-main production deployments.

n8n currently supports these Server CLI JSON commands, though its newer package
CLI is recommended for new migration work. Check command compatibility when
upgrading. Pin versions and test the Docker integration locally; offline tests
exercise a simulated transport rather than a real n8n installation.
