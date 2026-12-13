// src/cache.ts
var cacheKey = (worktree) => JSON.stringify([worktree.hostId, worktree.path, worktree.branch]);
var Cache = class {
  entries = /* @__PURE__ */ new Map();
  get(key) {
    const entry = this.entries.get(key);
    return entry && { value: entry.value, isStale: Date.now() >= entry.expires };
  }
  set(key, value) {
    this.entries.set(key, { value, expires: Date.now() + (value.kind === "found" ? 6e4 : 3e4) });
  }
  invalidate(key) {
    this.entries.delete(key);
  }
};

// src/exec-utils.ts
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
function extendedPath() {
  return [
    process.env.PATH ?? "",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    join(homedir(), ".local/bin"),
    join(homedir(), ".nix-profile/bin")
  ].join(delimiter);
}
var run = (file, args, options) => new Promise((resolve, reject) => {
  execFile(file, args, {
    ...options,
    env: { ...process.env, PATH: extendedPath(), GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0" },
    timeout: 8e3,
    maxBuffer: 10 * 1024 * 1024,
    encoding: "utf8"
  }, (error, stdout, stderr) => {
    if (error) {
      reject(new Error(`${file}: ${stderr.trim() || error.message}`, { cause: error }));
    } else {
      resolve(stdout);
    }
  });
});
function spawnWithInput(command, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: { ...process.env, PATH: extendedPath() },
      stdio: ["pipe", "ignore", "pipe"]
    });
    let stderr = "";
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`${command}: timed out`));
    }, 3e3);
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => finish(new Error(`${command}: ${error.message}`, { cause: error })));
    child.on("close", (code) => {
      if (code === 0) finish();
      else finish(new Error(`${command}: ${stderr.trim() || `exited with code ${String(code)}`}`));
    });
    child.stdin.on("error", () => {
    });
    child.stdin.end(input);
  });
}
async function copyToClipboard(text) {
  if (process.platform === "darwin") {
    await spawnWithInput("pbcopy", [], text);
    return;
  }
  if (process.platform === "win32") {
    await spawnWithInput("clip", [], text);
    return;
  }
  const candidates = [
    ["wl-copy", []],
    ["xclip", ["-selection", "clipboard"]],
    ["xsel", ["--clipboard", "--input"]]
  ];
  let lastError;
  for (const [command, args] of candidates) {
    try {
      await spawnWithInput(command, args, text);
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No clipboard utility available");
}
function shellQuotePosix(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

// src/format.ts
var HIDDEN = { visible: false };
function formatResult(result, worktree) {
  if (result.kind === "none") return HIDDEN;
  const pr = result.pr;
  const login = pr.author.login.replace(/^app\//, "").trim();
  const name = pr.author.name.trim();
  const displayName = name || login;
  if (!displayName) return HIDDEN;
  const handle = login ? `@${login}` : "";
  const authorDetail = name && handle ? `${name} (${handle})` : name || handle;
  return {
    text: `${displayName} - ${worktree.branch}`,
    tone: "neutral",
    visible: true,
    tooltip: `PR #${pr.number}: ${pr.title}
Author: ${authorDetail}
Status: ${pr.isDraft ? "DRAFT" : pr.state}
Branch: ${worktree.branch} (${worktree.hostId})
Click to refresh`
  };
}
function formatError(_error) {
  return HIDDEN;
}

// src/git-url.ts
function parseGitUrl(input) {
  const value = input.trim();
  let host;
  let path;
  if (/^(https?|ssh):\/\//i.test(value)) {
    const url = new URL(value);
    host = url.hostname;
    path = url.pathname.replace(/^\/+/, "");
  } else {
    const match = /^(?:[^@/:]+@)?([^/:]+):(.+)$/.exec(value);
    if (!match) throw new Error("URL de remoto Git no compatible");
    host = match[1];
    path = match[2];
  }
  const parts = path.replace(/\.git\/?$/, "").replace(/\/$/, "").split("/");
  if (parts.length !== 2 || parts.some((part) => !part || part === "." || part === "..")) {
    throw new Error("El remoto Git no identifica un repositorio owner/repo");
  }
  if (/^github\.com-.+$/i.test(host)) host = "github.com";
  return { host, owner: parts[0], repo: parts[1] };
}
function repoArgument(repo) {
  return `${repo.host === "github.com" ? "" : `${repo.host}/`}${repo.owner}/${repo.repo}`;
}

// src/ssh-resolver.ts
import { readFile } from "node:fs/promises";
import { homedir as homedir2 } from "node:os";
import { join as join2 } from "node:path";
var configPath = join2(homedir2(), ".config", "orca-pr-author", "hosts.json");
async function optionalFile(path) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return void 0;
    throw error;
  }
}
function parseConfig(text, id) {
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("El mapa de hosts debe ser un objeto JSON");
  const entry = Object.entries(data).find(([key]) => key === id)?.[1];
  if (entry === void 0) return void 0;
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`Configuraci\xF3n SSH inv\xE1lida para ${id}`);
  const record = Object.fromEntries(Object.entries(entry));
  const { destination, port, identityFile } = record;
  if (typeof destination !== "string" || !destination || destination.startsWith("-") || /[\s\0]/.test(destination) || port !== void 0 && (!Number.isInteger(port) || port < 1 || port > 65535) || identityFile !== void 0 && (typeof identityFile !== "string" || !identityFile)) {
    throw new Error(`Configuraci\xF3n SSH inv\xE1lida para ${id}`);
  }
  return { destination, port, identityFile };
}
var SshResolver = class {
  constructor(run2) {
    this.run = run2;
  }
  run;
  hosts = [];
  async target(id, signal) {
    const config = await optionalFile(configPath);
    const explicit = config && parseConfig(config, id);
    if (explicit) return explicit;
    if (id.startsWith("runtime:")) {
      throw new Error(`No hay destino SSH verificable para ${id}; configura ${configPath}`);
    }
    if (!this.hosts.some((host2) => `ssh:${host2.id}` === id)) {
      const output = await this.run(process.env.ORCA_CLI_COMMAND || "orca", ["host", "list", "--json"], { signal });
      const result = JSON.parse(output);
      if (!result || typeof result !== "object" || !("result" in result) || !result.result || typeof result.result !== "object" || !("hosts" in result.result) || !Array.isArray(result.result.hosts)) throw new Error("Respuesta inv\xE1lida de orca host list");
      this.hosts = result.result.hosts.filter((host2) => !!host2 && typeof host2 === "object" && "id" in host2 && typeof host2.id === "string" && "name" in host2 && typeof host2.name === "string" && "kind" in host2 && typeof host2.kind === "string");
    }
    const host = this.hosts.find((row) => row.kind === "ssh" && `ssh:${row.id}` === id);
    const sshConfig = await optionalFile(join2(homedir2(), ".ssh", "config"));
    const aliases = sshConfig?.split(/\r?\n/).flatMap((line) => {
      const match = /^\s*Host\s+([^#]+?)(?:\s*#.*)?$/i.exec(line);
      return match ? match[1].trim().split(/\s+/) : [];
    }) ?? [];
    if (host && aliases.includes(host.name) && !/[*?!]/.test(host.name) && !host.name.startsWith("-")) {
      return { destination: host.name };
    }
    throw new Error(`No hay destino SSH verificable para ${id}; configura ${configPath}`);
  }
  async resolve(worktree, signal) {
    const target = await this.target(worktree.hostId, signal);
    const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5"];
    if (target.port) args.push("-p", String(target.port));
    if (target.identityFile) args.push("-i", target.identityFile);
    const script = `export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:$HOME/.local/bin:$HOME/bin"; cd -- ${shellQuotePosix(worktree.path)} || exit 1; if command -v gh >/dev/null 2>&1 && result=$(GH_PROMPT_DISABLED=1 gh pr view --json ${prFields} 2>/dev/null); then printf 'GH_JSON:%s\\n' "$result"; else printf 'ORIGIN_URL:'; git config --get remote.origin.url; fi`;
    args.push(target.destination, "sh", "-c", shellQuotePosix(script));
    return this.run("ssh", args, { signal });
  }
};

// src/pr-resolver.ts
var prFields = [
  "number",
  "title",
  "state",
  "url",
  "author",
  "isDraft",
  "additions",
  "deletions",
  "changedFiles",
  "labels",
  "baseRefName",
  "reviewDecision",
  "latestReviews",
  "reviewRequests",
  "mergeable",
  "mergeStateStatus",
  "statusCheckRollup",
  "createdAt",
  "updatedAt",
  "commits",
  "comments",
  "assignees"
].join(",");
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}
function parseLabels(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const rec = asRecord(entry);
    if (!rec || typeof rec.name !== "string" || !rec.name.trim()) return [];
    const rawColor = typeof rec.color === "string" ? rec.color.replace(/^#/, "").trim() : "";
    const color = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : "";
    const description = typeof rec.description === "string" && rec.description.trim() ? rec.description.trim() : void 0;
    return [{ name: rec.name.trim(), color, ...description ? { description } : {} }];
  });
}
function parsePerson(value) {
  const rec = asRecord(value);
  if (!rec) return null;
  const login = typeof rec.login === "string" ? rec.login.trim() : typeof rec.slug === "string" ? rec.slug.trim() : "";
  const name = typeof rec.name === "string" ? rec.name.trim() : "";
  if (!login && !name) return null;
  return { login, name };
}
function parsePeople(value) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const person = parsePerson(entry);
    return person ? [person] : [];
  });
}
function parseReviewers(latestReviews, reviewRequests) {
  const byKey = /* @__PURE__ */ new Map();
  if (Array.isArray(latestReviews)) {
    for (const entry of latestReviews) {
      const rec = asRecord(entry);
      const person = parsePerson(rec?.author);
      if (!rec || !person) continue;
      const rawState = typeof rec.state === "string" ? rec.state.toUpperCase() : "";
      if (rawState !== "APPROVED" && rawState !== "CHANGES_REQUESTED" && rawState !== "COMMENTED") continue;
      const key = (person.login || person.name).toLowerCase();
      byKey.set(key, { ...person, state: rawState });
    }
  }
  if (Array.isArray(reviewRequests)) {
    for (const entry of reviewRequests) {
      const person = parsePerson(entry);
      if (!person) continue;
      const key = (person.login || person.name).toLowerCase();
      if (!byKey.has(key)) byKey.set(key, { ...person, state: "PENDING" });
    }
  }
  const order = {
    CHANGES_REQUESTED: 0,
    APPROVED: 1,
    PENDING: 2,
    COMMENTED: 3
  };
  return [...byKey.values()].sort((a, b) => order[a.state] - order[b.state]);
}
function parseChecks(value) {
  const summary = { passed: 0, failed: 0, pending: 0, total: 0 };
  if (!Array.isArray(value)) return summary;
  for (const entry of value) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const status = typeof rec.status === "string" ? rec.status.toUpperCase() : "";
    const conclusion = typeof rec.conclusion === "string" ? rec.conclusion.toUpperCase() : "";
    const state = typeof rec.state === "string" ? rec.state.toUpperCase() : "";
    if (status || conclusion) {
      summary.total++;
      if (status && status !== "COMPLETED") {
        summary.pending++;
      } else if (conclusion === "SUCCESS" || conclusion === "NEUTRAL" || conclusion === "SKIPPED") {
        summary.passed++;
      } else if (conclusion) {
        summary.failed++;
      } else {
        summary.pending++;
      }
    } else if (state) {
      summary.total++;
      if (state === "SUCCESS") summary.passed++;
      else if (state === "PENDING" || state === "EXPECTED") summary.pending++;
      else summary.failed++;
    }
  }
  return summary;
}
function parseCommits(value) {
  const rec = asRecord(value);
  const rawList = Array.isArray(value) ? value : rec && Array.isArray(rec.nodes) ? rec.nodes : [];
  const commits = [];
  for (const entry of rawList) {
    const item = asRecord(entry);
    if (!item) continue;
    const oid = optionalString(item.oid) ?? "";
    const rawHeadline = optionalString(item.messageHeadline) ?? optionalString(item.message)?.split(/\r?\n/)[0]?.trim() ?? "";
    const messageHeadline = rawHeadline || (oid ? oid.slice(0, 7) : "");
    if (!messageHeadline && !oid) continue;
    const committedDate = optionalString(item.committedDate) ?? optionalString(item.authoredDate);
    const authors = Array.isArray(item.authors) ? parsePeople(item.authors) : [];
    const author = authors[0] ?? parsePerson(item.author) ?? void 0;
    commits.push({
      oid,
      messageHeadline,
      ...committedDate ? { committedDate } : {},
      ...author ? { author } : {}
    });
  }
  return commits.map((commit, index) => ({
    commit,
    index,
    ts: commit.committedDate ? Date.parse(commit.committedDate) : Number.NaN
  })).sort((a, b) => {
    const aValid = !Number.isNaN(a.ts);
    const bValid = !Number.isNaN(b.ts);
    if (aValid && bValid && a.ts !== b.ts) return b.ts - a.ts;
    return b.index - a.index;
  }).map((item) => item.commit);
}
function countCollection(value) {
  if (Array.isArray(value)) return value.length;
  const rec = asRecord(value);
  if (rec && typeof rec.totalCount === "number" && Number.isInteger(rec.totalCount) && rec.totalCount >= 0) {
    return rec.totalCount;
  }
  return nonNegativeInt(value);
}
function nonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}
function optionalString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function parsePr(value) {
  const record = asRecord(value);
  if (!record) throw new Error("Respuesta de PR inv\xE1lida");
  const author = asRecord(record.author);
  if (!Number.isInteger(record.number) || typeof record.title !== "string" || !["OPEN", "CLOSED", "MERGED"].includes(String(record.state)) || typeof record.url !== "string" || typeof record.isDraft !== "boolean" || !author || typeof author.login !== "string" && typeof author.name !== "string") {
    throw new Error("Respuesta de PR incompleta");
  }
  const baseRefName = optionalString(record.baseRefName);
  const reviewers = parseReviewers(record.latestReviews, record.reviewRequests);
  const rawDecision = optionalString(record.reviewDecision);
  const reviewDecision = rawDecision === "CHANGES_REQUESTED" ? "CHANGES_REQUESTED" : rawDecision !== "APPROVED" && reviewers.some((reviewer) => reviewer.state === "CHANGES_REQUESTED") ? "CHANGES_REQUESTED" : rawDecision === "APPROVED" || rawDecision === "REVIEW_REQUIRED" ? rawDecision : reviewers.some((reviewer) => reviewer.state === "APPROVED") ? "APPROVED" : void 0;
  const rawMergeable = optionalString(record.mergeable);
  const mergeable = rawMergeable === "MERGEABLE" || rawMergeable === "CONFLICTING" || rawMergeable === "UNKNOWN" ? rawMergeable : void 0;
  const mergeStateStatus = optionalString(record.mergeStateStatus);
  const createdAt = optionalString(record.createdAt);
  const updatedAt = optionalString(record.updatedAt);
  return {
    number: record.number,
    title: record.title,
    state: record.state,
    url: record.url,
    isDraft: record.isDraft,
    author: { login: typeof author.login === "string" ? author.login : "", name: typeof author.name === "string" ? author.name : "" },
    additions: nonNegativeInt(record.additions),
    deletions: nonNegativeInt(record.deletions),
    changedFiles: nonNegativeInt(record.changedFiles),
    labels: parseLabels(record.labels),
    ...baseRefName ? { baseRefName } : {},
    ...reviewDecision ? { reviewDecision } : {},
    reviewers,
    ...mergeable ? { mergeable } : {},
    ...mergeStateStatus ? { mergeStateStatus } : {},
    checks: parseChecks(record.statusCheckRollup),
    ...createdAt ? { createdAt } : {},
    ...updatedAt ? { updatedAt } : {},
    commitCount: countCollection(record.commits),
    commits: parseCommits(record.commits),
    commentCount: countCollection(record.comments),
    assignees: parsePeople(record.assignees)
  };
}
function parsePrSummary(value) {
  const record = asRecord(value);
  if (!record || !Number.isInteger(record.number) || !["OPEN", "CLOSED", "MERGED"].includes(String(record.state))) {
    throw new Error("Respuesta de lista de PR inv\xE1lida");
  }
  const title = optionalString(record.title);
  const headRefName = optionalString(record.headRefName);
  return {
    number: record.number,
    state: record.state,
    ...title ? { title } : {},
    ...headRefName ? { headRefName } : {}
  };
}
function slugify(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
function extractTicketKeys(value) {
  const matches = value.toLowerCase().match(/(?<![a-z0-9])[a-z]{2,10}-\d+(?![a-z0-9])/g);
  return matches ? [...new Set(matches)] : [];
}
function matchOpenPrForBranch(prs, branch) {
  const normalizedBranch = branch.trim().toLowerCase();
  if (!normalizedBranch) return void 0;
  const headMatches = prs.filter((item) => item.headRefName?.toLowerCase() === normalizedBranch);
  if (headMatches.length === 1) return headMatches[0];
  const branchTail = branch.includes("/") ? branch.slice(branch.indexOf("/") + 1) : branch;
  const branchSlugs = [...new Set([slugify(branchTail), slugify(branch)].filter((s) => s.length >= 8 && s.includes("-")))];
  if (branchSlugs.length) {
    const exactTitleMatches = prs.filter((item) => {
      if (!item.title) return false;
      const titleSlug = slugify(item.title);
      return branchSlugs.includes(titleSlug);
    });
    if (exactTitleMatches.length === 1) return exactTitleMatches[0];
    const prefixTitleMatches = prs.filter((item) => {
      if (!item.title) return false;
      const titleSlug = slugify(item.title);
      return branchSlugs.some(
        (slug) => slug.length >= 20 && titleSlug.startsWith(slug) || titleSlug.length >= 20 && slug.startsWith(titleSlug)
      );
    });
    if (prefixTitleMatches.length === 1) return prefixTitleMatches[0];
  }
  const branchTickets = extractTicketKeys(branch);
  if (branchTickets.length === 1) {
    const ticket = branchTickets[0];
    const ticketMatches = prs.filter((item) => {
      const candidates = [
        ...item.headRefName ? extractTicketKeys(item.headRefName) : [],
        ...item.title ? extractTicketKeys(item.title) : []
      ];
      return candidates.includes(ticket);
    });
    if (ticketMatches.length === 1) return ticketMatches[0];
  }
  return void 0;
}
var PrResolver = class {
  constructor(run2) {
    this.run = run2;
    this.ssh = new SshResolver(run2);
  }
  run;
  ssh;
  async viewByNumber(repo, number, signal) {
    const detail = await this.run("gh", ["pr", "view", String(number), "--repo", repo, "--json", prFields], { signal });
    return { kind: "found", pr: parsePr(JSON.parse(detail)) };
  }
  async list(origin, branch, signal) {
    const repo = repoArgument(parseGitUrl(origin));
    const output = await this.run("gh", ["pr", "list", "--repo", repo, "--head", branch, "--state", "all", "--limit", "100", "--json", "number,state"], { signal });
    const parsed = JSON.parse(output);
    if (!Array.isArray(parsed)) throw new Error("Respuesta de lista de PR inv\xE1lida");
    const prs = parsed.map(parsePrSummary);
    const selected = prs.find((item) => item.state === "OPEN") ?? prs[0];
    if (selected) return this.viewByNumber(repo, selected.number, signal);
    const openOutput = await this.run("gh", ["pr", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json", "number,state,title,headRefName"], { signal });
    const openParsed = JSON.parse(openOutput);
    if (!Array.isArray(openParsed)) return { kind: "none" };
    const openPrs = openParsed.map(parsePrSummary);
    const fallback = matchOpenPrForBranch(openPrs, branch);
    if (!fallback) return { kind: "none" };
    return this.viewByNumber(repo, fallback.number, signal);
  }
  async resolve(worktree, signal) {
    if (worktree.hostId === "local") {
      let output2;
      try {
        output2 = await this.run("gh", ["pr", "view", "--json", prFields], { cwd: worktree.path, signal });
      } catch (error) {
        if (signal.aborted) throw error;
        const origin = await this.run("git", ["-C", worktree.path, "config", "--get", "remote.origin.url"], { signal });
        return this.list(origin, worktree.branch, signal);
      }
      return { kind: "found", pr: parsePr(JSON.parse(output2)) };
    }
    if (!worktree.hostId.startsWith("ssh:") && !worktree.hostId.startsWith("runtime:")) {
      throw new Error(`Host no compatible: ${worktree.hostId}`);
    }
    if (worktree.linkedPrUrl) {
      let output2;
      try {
        output2 = await this.run("gh", ["pr", "view", worktree.linkedPrUrl, "--json", prFields], { signal });
      } catch (error) {
        if (signal.aborted) throw error;
        if (!worktree.remoteUrl) throw error;
      }
      if (output2 !== void 0) return { kind: "found", pr: parsePr(JSON.parse(output2)) };
    }
    if (worktree.remoteUrl) {
      return this.list(worktree.remoteUrl, worktree.branch, signal);
    }
    const output = await this.ssh.resolve(worktree, signal);
    if (output.startsWith("GH_JSON:")) return { kind: "found", pr: parsePr(JSON.parse(output.slice(8))) };
    if (output.startsWith("ORIGIN_URL:")) return this.list(output.slice(11).trim(), worktree.branch, signal);
    throw new Error("Respuesta SSH inesperada");
  }
};

// src/worktree-context.ts
function stripRefsHeads(branch) {
  return typeof branch === "string" ? branch.replace(/^refs\/heads\//, "") : "";
}
function asRecord2(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
}
function extractLinkedPrUrl(row) {
  const candidates = [
    ...row.linkedWorkItem ? [row.linkedWorkItem] : [],
    ...Array.isArray(row.linkedItems) ? row.linkedItems : []
  ];
  for (const item of candidates) {
    if (item?.provider === "github" && item.type === "pr" && typeof item.url === "string" && item.url) {
      return item.url;
    }
  }
  return void 0;
}
function extractRemoteFromWorktree(row) {
  if (typeof row.projectId === "string") {
    const match = /^github:([^/\s]+\/[^/\s]+)$/.exec(row.projectId.trim());
    if (match) return `https://github.com/${match[1]}.git`;
  }
  const identity = row.linkedTaskSourceContext?.providerIdentity;
  if (identity?.provider === "github" && typeof identity.owner === "string" && typeof identity.repo === "string" && identity.owner && identity.repo) {
    return `https://github.com/${identity.owner}/${identity.repo}.git`;
  }
  return void 0;
}
async function listEnvironments(run2, signal) {
  const output = await run2(process.env.ORCA_CLI_COMMAND || "orca", ["host", "list", "--json"], { signal });
  const parsed = asRecord2(JSON.parse(output));
  const result = asRecord2(parsed?.result);
  if (!Array.isArray(result?.hosts)) return [];
  return result.hosts.flatMap((entry) => {
    const host = asRecord2(entry);
    if (host?.kind === "environment" && typeof host.id === "string" && host.id) {
      return [{ id: host.id, name: typeof host.name === "string" ? host.name : host.id }];
    }
    return [];
  });
}
async function resolveRepoRemote(run2, envId, repoId, signal) {
  const output = await run2(process.env.ORCA_CLI_COMMAND || "orca", ["repo", "list", "--environment", envId, "--json"], { signal });
  const parsed = asRecord2(JSON.parse(output));
  const result = asRecord2(parsed?.result);
  if (!Array.isArray(result?.repos)) return void 0;
  for (const entry of result.repos) {
    const repo = asRecord2(entry);
    if (repo?.id !== repoId) continue;
    const identity = asRecord2(repo.gitRemoteIdentity);
    if (typeof identity?.remoteUrl === "string" && identity.remoteUrl.trim()) {
      return identity.remoteUrl.trim();
    }
    if (typeof identity?.canonicalKey === "string" && identity.canonicalKey.trim()) {
      return `https://${identity.canonicalKey.trim()}.git`;
    }
  }
  return void 0;
}
async function readFromEnvironments(context, run2, signal) {
  const envs = await listEnvironments(run2, signal);
  if (!envs.length) return { worktree: null, ambiguous: false };
  const cli = process.env.ORCA_CLI_COMMAND || "orca";
  const matches = [];
  for (const env2 of envs) {
    if (signal.aborted) throw new Error("Aborted");
    let output;
    try {
      output = await run2(cli, ["worktree", "list", "--environment", env2.id, "--limit", "500", "--json"], { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      continue;
    }
    const parsed = asRecord2(JSON.parse(output));
    const result = asRecord2(parsed?.result);
    if (!Array.isArray(result?.worktrees)) continue;
    const rows = result.worktrees.filter((item) => {
      const rec = asRecord2(item);
      return !!rec && typeof rec.id === "string" && typeof rec.path === "string";
    });
    const exact = context.workspaceId ? rows.filter((row2) => row2.id === context.workspaceId) : [];
    const found = exact.length ? exact : rows.filter((row2) => row2.displayName === context.displayName && stripRefsHeads(row2.branch) === context.branch);
    for (const row2 of found) matches.push({ env: env2, row: row2 });
  }
  if (matches.length !== 1) return { worktree: null, ambiguous: matches.length > 1 };
  const { env, row } = matches[0];
  const branch = stripRefsHeads(row.branch);
  if (!row.path || !branch || branch === "HEAD") return { worktree: null, ambiguous: false };
  if (branch !== context.branch) throw new Error("La rama del workspace est\xE1 cambiando");
  const linkedPrUrl = extractLinkedPrUrl(row);
  let remoteUrl = extractRemoteFromWorktree(row);
  if (!remoteUrl && row.repoId) {
    try {
      remoteUrl = await resolveRepoRemote(run2, env.id, row.repoId, signal);
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  return {
    worktree: {
      id: row.id,
      path: row.path,
      branch,
      hostId: `runtime:${env.id}`,
      ...linkedPrUrl ? { linkedPrUrl } : {},
      ...remoteUrl ? { remoteUrl } : {}
    },
    ambiguous: false
  };
}
async function readWorktree(orca, run2 = run, signal = new AbortController().signal) {
  const context = await orca.host.call("workspace.readContext");
  if (!context?.branch || context.branch === "HEAD") return null;
  const { workspaces, truncated } = await orca.host.call("workspace.list");
  const exact = context.workspaceId ? workspaces.filter((row) => row.id === context.workspaceId) : [];
  const matches = exact.length ? exact : workspaces.filter((row) => row.name === context.displayName && row.branch === context.branch);
  if (matches.length === 1) {
    const row = matches[0];
    if (row.kind !== "worktree" || !row.path || !row.branch || row.branch === "HEAD") return null;
    if (row.branch !== context.branch) throw new Error("La rama del workspace est\xE1 cambiando");
    return { id: row.id, path: row.path, branch: row.branch, hostId: row.hostId ?? "local" };
  }
  if (matches.length === 0) {
    const envMatch = await readFromEnvironments(context, run2, signal);
    if (envMatch.worktree) return envMatch.worktree;
    if (envMatch.ambiguous) {
      throw new Error("No se pudo identificar de forma inequ\xEDvoca el workspace activo");
    }
  }
  if (truncated || matches.length > 1 || context.workspaceId) {
    throw new Error("No se pudo identificar de forma inequ\xEDvoca el workspace activo");
  }
  return null;
}

// src/worker.ts
function toPanelState(result, worktree) {
  return result.kind === "found" ? { status: "found", worktree, pr: result.pr } : { status: "empty", worktree };
}
var Controller = class {
  constructor(read, resolve, update, log, onState) {
    this.read = read;
    this.resolve = resolve;
    this.update = update;
    this.log = log;
    this.onState = onState;
  }
  read;
  resolve;
  update;
  log;
  onState;
  cache = new Cache();
  seq = 0;
  abort;
  updates = Promise.resolve();
  activeKey;
  initialized = false;
  state = { status: "loading" };
  getState() {
    return this.state;
  }
  setState(state) {
    this.state = state;
    this.onState?.(state);
  }
  publish(seq, display) {
    this.updates = this.updates.then(async () => {
      if (seq === this.seq) await this.update(display);
    }).catch((error) => this.log(`Status bar: ${String(error)}`));
    return this.updates;
  }
  async refresh(force = false) {
    const seq = ++this.seq;
    this.abort?.abort();
    this.abort = new AbortController();
    const signal = this.abort.signal;
    if (!this.initialized) {
      this.initialized = true;
      await this.publish(seq, HIDDEN);
    }
    let worktree = null;
    try {
      worktree = await this.read(signal);
      if (seq !== this.seq) return;
      if (!worktree) {
        this.activeKey = void 0;
        this.setState({ status: "empty", worktree: null });
        await this.publish(seq, HIDDEN);
        return;
      }
      const key = cacheKey(worktree);
      const changedWorktree = key !== this.activeKey;
      if (force) this.cache.invalidate(key);
      const cached = this.cache.get(key);
      if (cached) {
        const display2 = formatResult(cached.value, worktree);
        this.activeKey = display2.visible ? key : void 0;
        this.setState(toPanelState(cached.value, worktree));
        await this.publish(seq, display2);
        if (!cached.isStale || seq !== this.seq) return;
      } else if (changedWorktree) {
        this.setState({ status: "loading", worktree });
        if (this.activeKey !== void 0) {
          this.activeKey = void 0;
          await this.publish(seq, HIDDEN);
        }
      }
      const result = await this.resolve(worktree, signal);
      if (seq !== this.seq) return;
      this.cache.set(key, result);
      const display = formatResult(result, worktree);
      this.activeKey = display.visible ? key : void 0;
      this.setState(toPanelState(result, worktree));
      await this.publish(seq, display);
    } catch (error) {
      if (seq !== this.seq || signal.aborted) return;
      const message = error instanceof Error ? error.message : String(error);
      this.log(`PR lookup: ${message}`);
      this.activeKey = void 0;
      this.setState({ status: "error", worktree, message });
      await this.publish(seq, formatError(error));
    }
  }
  dispose() {
    ++this.seq;
    this.abort?.abort();
  }
};
var dispose;
function activate(orca) {
  const resolver = new PrResolver(run);
  const controller = new Controller(
    (signal) => readWorktree(orca, run, signal),
    (worktree, signal) => resolver.resolve(worktree, signal),
    async (display) => {
      await orca.host.call("statusBar.update", { id: "pr-author-status", ...display });
    },
    (message) => orca.log(message),
    (state) => {
      orca.panels.post("pr.updated", state);
    }
  );
  const getHandler = orca.panels.handle("pr.get", () => controller.getState());
  const refreshHandler = orca.panels.handle("pr.refresh", async () => {
    await controller.refresh(true);
    return controller.getState();
  });
  const copyHandler = orca.panels.handle("pr.copy", async (input) => {
    const text = typeof input?.text === "string" ? input.text : "";
    if (!text) return { ok: false };
    try {
      await copyToClipboard(text);
      return { ok: true };
    } catch (error) {
      orca.log(`Clipboard: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false };
    }
  });
  const command = orca.commands.register("pr-author.refresh", () => {
    void controller.refresh(true);
  });
  const subscription = orca.events.on("workspace.changed", () => {
    void controller.refresh();
  });
  const timer = setInterval(() => {
    void controller.refresh();
  }, 12e4);
  void controller.refresh();
  dispose = () => {
    controller.dispose();
    clearInterval(timer);
    subscription.dispose();
    command.dispose();
    getHandler.dispose();
    refreshHandler.dispose();
    copyHandler.dispose();
  };
}
function deactivate() {
  dispose?.();
  dispose = void 0;
}
export {
  Controller,
  deactivate,
  activate as default
};
