# PR Author for Orca

Shows the active worktree's Pull Request author and branch (`[Author] - [Branch]`) in Orca's status bar, and provides a **PR Details** sidebar panel with rich PR information at a glance.

<p align="center">
  <img src="assets/panel-dark.png" alt="PR Details sidebar panel" width="380" />
</p>

## Features

- **Status bar**: Displays `[Author] - [Branch]` when a PR is found for the focused worktree, and stays hidden when there is no PR or author. Click to refresh; also updates on workspace switches and every 2 minutes.
- **PR Details sidebar panel**:
  - PR number with provider icon (GitHub, GitLab, Bitbucket, etc.), state badge (`Open`, `Draft`, `Merged`, `Closed`), title, author, quick open in browser, and copy PR link.
  - Current branch (`→ base`) with one-click copy.
  - Diff stats (`+additions` / `-deletions`), changed files count, proportional diff bar, commits, comments, and relative timestamps.
  - Project labels with their real colors and descriptions.
  - Assignees, merge/conflict status, CI checks summary, and review status / reviewers.
- **Local & remote worktrees**: Works with local repositories, SSH hosts, and paired Orca environments (`runtime:`).

## Installation

Install directly from GitHub:

```sh
orca plugin install alienriquebm/orca-pr-author
```

Or install from the Orca Community Catalog (once indexed):

```sh
orca plugin install alienriquebm.pr-author
```

### Requirements

- Orca `>= 1.4.248`
- Git and GitHub CLI (`gh`) authenticated (`gh auth login`)

Orca will ask you to approve `trusted-worker` execution and the `workspace:read` capability before enabling the plugin.

## Remote hosts (optional)

For `ssh:` hosts, the plugin automatically recognizes names matching an explicit `Host` entry in `~/.ssh/config`. For other remote hosts (such as paired `runtime:` servers without a linked PR URL or remote URL metadata), create `~/.config/orca-pr-author/hosts.json`:

```json
{
  "ssh:ORCA-HOST-ID": { "destination": "my-ssh-alias" },
  "runtime:SERVER-ID": {
    "destination": "user@server",
    "port": 22,
    "identityFile": "/path/to/key"
  }
}
```

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
npm run validate
orca plugin dev load . --json
```

Logs: `orca plugin logs local.pr-author --json`.
