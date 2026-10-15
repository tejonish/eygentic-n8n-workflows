# Set up n8n and share workflow changes

You will run your own n8n instance and share its workflow definitions through
this repository. Keys stay in your local n8n credentials.

## 1. Install the tools and clone the repository

Install Docker Desktop, Git, and Node.js 20.11 or later. Open PowerShell and check:

```powershell
docker compose version
git --version
node --version
```

Clone the repository:

```powershell
git clone https://github.com/tejonish/eygentic-n8n-workflows.git
cd eygentic-n8n-workflows
node scripts/sync.mjs setup
```

The last command creates the folders used by the sync script.
If you already have a clone, enter that folder and pull the setup commit instead.

## 2. Start your local n8n

**Already running n8n?** Use [the existing Docker guide](EXISTING-DOCKER.md), then
continue at step 3 below. Keep your current data volume and database settings.

For a NEW local instance, copy the example settings:

```powershell
Copy-Item .env.example .env
```

Edit `.env`. Set `N8N_VERSION` to the exact version used by the other developer.
They can check it with `docker exec THEIR_CONTAINER n8n --version`. Do not use
`latest`. Set a new, unused data-volume name for this instance:

```dotenv
N8N_VERSION=REPLACE_WITH_THE_MATCHING_VERSION
N8N_DATA_VOLUME=eygentic_n8n_dev_data
N8N_PORT=5678
TZ=Asia/Tokyo
```

Replace the version placeholder, save the file, then run:

```powershell
docker volume create eygentic_n8n_dev_data
docker compose config --quiet
docker compose up -d n8n
```

Open http://localhost:5678 and create your local owner account. If port 5678 is
already occupied, choose another `N8N_PORT` in `.env` and use it in the browser.

The supplied Compose file uses a new local SQLite database. It mounts your
repository's `workflows/` folder read-only and `.sync-state/` read/write. Docker
keeps the database in the named volume. Never Git-track the database.

## 3. Create your credentials once

In n8n, open **Credentials** and create these connections with these exact names:

| Credential type | Name | Used for |
| --- | --- | --- |
| Header Auth | `Header Auth account` | Tavily requests in the research workflow |
| OpenRouter | `OpenRouter account` | The OpenRouter model node |
| Ollama | `Ollama account` | The two Ollama model nodes |

Enter real keys only in n8n's credential forms. Configure Header Auth with the
header/value required by your Tavily account. Configure Ollama with the address
reachable from the Docker container and have the models selected in the workflow
available on that Ollama server. `localhost` inside Docker refers to the container,
not your Windows computer; a Windows-hosted Ollama service commonly uses
`http://host.docker.internal:11434` as its base URL.

Create the local ID-mapping file:

```powershell
Copy-Item credentials.example.json credentials.local.json
```

Open each saved credential in n8n. Copy its ID from the credential URL. In
`credentials.local.json`, replace each `REPLACE_WITH_LOCAL_...` value with that
credential's ID. Keep the names unchanged. **Use credential IDs, not API keys.**
This file is ignored by Git. Do not copy this file from another computer because
its credential IDs will be different.

The research export also contains a Gemini model node with no credential selected.
This setup preserves that node. Configure it separately if you choose to use it.

## 4. Import the two workflows

Pause canvas editing, then run:

```powershell
node scripts/sync.mjs import --dry-run
node scripts/sync.mjs import
```

The dry run checks the proposed import without changing workflow definitions.
The second command imports both workflows and restarts n8n briefly. Reload the
editor. You should see the Blog Writing Agent and Research Engine, with the blog
workflow still calling the research workflow.

Test the credential connections and each workflow using test inputs. Imported
workflows start inactive. Activate/publish only when you want them running on
this computer. A webhook workflow needs activation for its production URL.

## 5. Start a change

Save, export, and commit any unfinished work on its existing branch before
switching branches. Then receive the reviewed version and create a new branch:

```powershell
git switch main
node scripts/sync.mjs pull
git switch -c feature/describe-your-change
```

Use a new branch name for each task. Agree with your teammate on one editor per
workflow at a time. Edit and save in n8n, then test with test data.

## 6. Share your change

```powershell
node scripts/sync.mjs export
git diff -- workflows/
git add workflows/
git commit -m "Describe what you changed"
git push -u origin HEAD
```

Review the diff for tokens, passwords, and private data before committing.
Open GitHub, create a pull request from your branch into `main`, and request a
review. Describe the change and how you tested it.

For a brand-new workflow, first export it by the ID in its workflow URL:

```powershell
node scripts/sync.mjs export --id YOUR_NEW_WORKFLOW_ID
```

Subsequent ordinary exports include every workflow already in `workflows/`.

## 7. Receive changes after merge

Once your work is exported and committed:

```powershell
git switch main
node scripts/sync.mjs pull
```

Reload n8n and test again. `pull` means Git pull plus n8n import. It stops if your
local canvas contains changes that would be overwritten.

If a command stops, read [Troubleshooting](TROUBLESHOOTING.md). Do not use
`--overwrite-local`, force-push, or delete your data volume just to clear an error.
