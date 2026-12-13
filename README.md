# Eygentic n8n workflows


What this is

Eygentic's n8n workflows for automated content, plus a small sync tool so the team can edit, review and share workflows through GitHub.

Blog Writing Agent: researches a topic, drafts, critiques and revises it, then sends it for human review. It cut research and drafting from ~8 hours to 7–12 minutes per blog, and we published 15 blogs in one week.
Research Engine: the research step the blog agent calls.
Sync tool (scripts/sync.mjs): one-command export and import between local n8n (Docker) and GitHub, with offline tests and no credentials in the repo.
Stack: n8n, OpenRouter, NVIDIA Nemotron, Tavily, Node.js, Docker

Edit workflows in your own n8n, export them with one command, and share changes
through GitHub. Import reviewed changes with one command. No manual JSON
downloads or uploads are needed after setup.

Start with [Junior setup and daily commands](docs/JUNIOR-GUIDE.md).
Already have n8n running? Follow [Connect your existing Docker instance](docs/EXISTING-DOCKER.md).

| Workflow | File |
| --- | --- |
| Blog Writing Agent | [OxVp2VSDXnvHSTjd.json](workflows/OxVp2VSDXnvHSTjd.json) |
| Research Engine | [AsBpCSZlpFaMb7et.json](workflows/AsBpCSZlpFaMb7et.json) |

The blog workflow calls the research workflow. Both IDs are preserved when
imported. The original root-level exports have moved into `workflows/`.
Node logic, settings, connections, and node groups are preserved. Pinned sample
data and local credential IDs are excluded from the shared definitions.

## Daily commands

```powershell
# Save your workflow in n8n first, then export changes into workflows/.
node scripts/sync.mjs export

# Review the files, commit, and push your feature branch.
git diff -- workflows/
git add workflows/
git commit -m "Describe the workflow change"
git push -u origin HEAD

# On the branch you want to receive, fetch GitHub changes and import them.
node scripts/sync.mjs pull
```

`pull` uses the current branch's upstream. For reviewed changes, switch to `main`
first. Keep one editor per workflow at a time. Git branches share the same local
n8n database, so import the selected branch before editing its workflow.

Imports briefly restart local n8n. Changed workflows are imported inactive;
unchanged workflows are skipped. Reload the editor, test, then activate/publish
only when the workflow should run on your computer.

## Repository layout

```text
workflows/                 Shared workflow definitions, named by stable ID
scripts/sync.mjs           Export, import, pull, and folder setup commands
tests/sync.test.mjs        Offline tests
docs/                     Setup, daily routine, and troubleshooting
compose.yaml              Example NEW local SQLite instance
.env.example              Example local Docker settings
credentials.example.json  Local credential-ID mapping template, no API keys
sync.example.json         Optional target configuration template
```

These files/folders are local and ignored by Git:

- `.env`: your Docker settings.
- `credentials.local.json`: your local credential IDs, never API keys.
- `sync.local.json`: the existing container or Compose service to use.
- `compose.local.yaml`: optional existing Compose configuration.
- `.sync-state/`: local baselines, temporary payloads, and recovery snapshots.

Actual keys and passwords belong in n8n's **Credentials** interface on each
computer. Review node parameters before committing; this script does not remove
hardcoded secrets from node parameters or Code nodes.

## Verification

```powershell
node --test tests/sync.test.mjs
```

Tests cover actual repository workflow definitions and the sync logic with a
simulated Docker transport. Docker and a running n8n instance were unavailable
when this setup was prepared. Test on a disposable local instance using your
exact n8n version before applying it to important workflows.

This tool targets a single-main development instance. It does not sync
credentials, execution history, installed nodes, environment variables, workflow
deletions, or activation. It is not a full database backup or production deployer.

See [Troubleshooting and command reference](docs/TROUBLESHOOTING.md) for conflict
handling, recovery, and implementation details.

## References

- [n8n Server CLI](https://docs.n8n.io/hosting/cli-commands/) documents Docker
  export/import commands, workflow IDs, and trigger-state caveats.
- [n8n workflow export/import](https://docs.n8n.io/workflows/export-import/)
  describes exported credential references and potentially sensitive fields.
- [Docker Compose mounts](https://docs.docker.com/reference/compose-file/services/#volumes)
  explains bind mounts.

### Community Wisdom: [The Best Workflow for Collaborating on a Shared GitHub Repository](https://dev.to/msnmongare/the-best-workflow-for-collaborating-on-a-shared-github-repository-2f5j)

> **Source**: [Sospeter Mong'are](https://dev.to/msnmongare)
> **Tags**: `github`, `git`, `webdev`, `beginners`
>
> The author recommends fetching changes before work, feature branches, and pull
> requests. That supports the collaboration routine here; it does not validate
> this repository's n8n integration.
>
> [Read Full Discussion](https://dev.to/msnmongare/the-best-workflow-for-collaborating-on-a-shared-github-repository-2f5j)
