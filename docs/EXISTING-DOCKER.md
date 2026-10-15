# Connect your existing Docker instance

Keep your current n8n data mount, database settings, encryption-key settings,
image version, ports, and other configuration. Back up that installation before
recreating its container. This guide adds two mounts; it does not migrate n8n.

## Find the container and Compose file

In PowerShell:

```powershell
docker ps -a --format "table {{.Names}}\t{{.Image}}\t{{.Status}}"
docker compose ls -a
```

Find the n8n container name, then inspect only its mounts and Compose locations:

```powershell
$n8nContainer = "YOUR_CONTAINER_NAME"
$n8nInfo = (docker inspect --type container $n8nContainer | ConvertFrom-Json)[0]
$n8nInfo.Mounts | Format-Table Type, Name, Source, Destination -AutoSize
$n8nInfo.Config.Labels.'com.docker.compose.project.config_files'
$n8nInfo.Config.Labels.'com.docker.compose.project.working_dir'
docker exec $n8nContainer n8n --version
```

The mount at `/home/node/.n8n` is n8n's local data directory. For PostgreSQL,
workflow records are in that database instead. Preserve both the existing
database configuration and n8n data mount.

## Add the repository mounts

Clone this repository, enter its directory, then run:

```powershell
node scripts/sync.mjs setup
```

Open your ORIGINAL Compose file. Under the n8n service's existing `volumes:` list,
add these two entries. Replace the example Windows path with your actual clone:

```yaml
      - "C:/Users/YOUR_NAME/eygentic-n8n-workflows/workflows:/workflows:ro"
      - "C:/Users/YOUR_NAME/eygentic-n8n-workflows/.sync-state:/sync-state"
```

Keep all existing mounts. Absolute paths let the Compose file stay in its original
folder, preserving its relative paths, `.env`, and project configuration. On
Linux/macOS, use the equivalent absolute host paths. The container's `node` user
needs write access to `.sync-state`; on Linux, check its UID and set ownership
appropriately rather than making the directory world-writable.

From the ORIGINAL Compose directory, validate and apply the configuration:

```powershell
docker compose config --quiet
docker compose up -d YOUR_SERVICE_NAME
```

Use the same Compose files and project options that originally started the
installation. If it uses multiple Compose files or special launch options,
prefer the container-name configuration below. Confirm the existing workflows
are still visible after the container is recreated. Do not run `down -v`.

## Tell the sync script which container to use

Back in the repository, create an ignored `sync.local.json` with the existing
container's name. You do not need to modify the script:

```json
{
  "container": "YOUR_EXISTING_N8N_CONTAINER_NAME"
}
```

The script uses `docker exec` and `docker restart` for that container. It uses the
database and credentials already configured in the container. It never needs
your database password or n8n encryption key in this JSON file.

Alternatively, for a single Compose file, copy `sync.example.json` to
`sync.local.json` and set its absolute `composeFile` path and service name. Keep
the original Compose file at its existing path. Avoid copying it into a new
folder because that can change its project name and relative data paths.

If the container was created with `docker run`, there may be no Compose file.
You must recreate it with the same original configuration and data mounts plus
the two mounts above. Container mode selects a container; it cannot add mounts
to a running one. Keep the old configuration available before recreating it.

## Establish the first sync

Create local credentials/mappings as described in
[the junior guide](JUNIOR-GUIDE.md#3-create-your-credentials-once), then check:

```powershell
node scripts/sync.mjs import --dry-run
```

Matching local definitions can be adopted without overwriting them. If the
existing canvas differs from Git, the script stops because it has no baseline
yet. Read the conflict instructions before deciding which version to keep.
Do not overwrite existing work just to establish a baseline.

Then use `node scripts/sync.mjs import` and follow the daily routine.
