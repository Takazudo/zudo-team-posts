"""Single-use PR 398 observer. Only fixed identifiers and numeric evidence reach stdout."""

import json
import math
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from threading import Event, Thread

REPO = "Takazudo/zudo-team-posts"
BASE = "9aee8f96f0f7cbde400e07dc6d4ab28738342e25"
BRANCH = "verify/398-215ee471"
TARGET = "fix/397-search-focus"
SHA = "215ee4718183e8b7d57c2e8aeac1d84979fb6326"
TREE = "95cc6243d47373a464820e287d38eca874df851a"
WORKFLOW = ".github/workflows/verify-aggregate.yml"
PREVIOUS = "e7c45443994ee9f2322c87b0112a0a0ae0a46858"
FILES = (WORKFLOW, ".github/aggregate/observe.py", ".github/aggregate/test_observe.py")
# Foundation 52818963943, test 163499503913 and browser (motion) 163499503839.
PARTITIONS = (("test", "notation", 20), ("test", "remaining", 381), ("browser:motion", "protocol", 1))
FIELDS = ("tests", "pass", "fail", "cancelled", "skipped", "todo")
LANGUAGES = set("""bash css diff go ini javascript json markdown python rust scss sql typescript xml
yaml sh shell zsh console patch golang toml conf js jsx mjs cjs jsonc json5 md mdx py rs ts tsx
mts cts html svg xhtml vue yml""".split())
CHROME = "/usr/bin/google-chrome"
STAGES = """verify verify:checks lint lint:md build typecheck docs catalog themes
sites sites:browser boundary dry-run isolated test browser browser:writing
browser:screens browser:motion""".split()


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def report(**data):
    print(json.dumps(data, separators=(",", ":")), flush=True)


def output(*args):
    return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=30).strip()


def get(path):
    return json.loads(output("gh", "api", "--hostname", "github.com", "--method", "GET",
                             f"repos/{REPO}/{path}"))


def repository(repo):
    require(repo["id"] == 1498986557 and repo["full_name"] == REPO, "repository")


def owner(user):
    require(user["type"] == "User" and user["login"] == "Takazudo" and user["id"] == 128233,
            "owner")


def draft(pr, number, branch, sha):
    require(pr["number"] == number and pr["state"] == "open" and pr["draft"] is True, "draft")
    for side, name, commit in [(pr["head"], branch, sha), (pr["base"], "develop", BASE)]:
        repository(side["repo"])
        require(side["ref"] == name and side["sha"] == commit, "PR revision")


def oid(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value)
            and value != "0" * 40, "Git object ID")
    return value


def reconcile(query, reviewed, merge, opening, live):
    # The manager must approve the OUT-OF-TREE manifest after independent
    # review and lease resolution. The owner's opening body must reproduce it
    # exactly. No approval is generated in CI. GitHub cannot inspect the lease.
    head = query("git/commits/" + reviewed)
    merged = query("git/commits/" + merge)
    target = query("git/commits/" + SHA)
    tree = oid(head["tree"]["sha"])
    require(head["sha"] == reviewed and [p["sha"] for p in head["parents"]] == [PREVIOUS]
            and merged["sha"] == merge and [p["sha"] for p in merged["parents"]] == [BASE, reviewed]
            and oid(merged["tree"]["sha"]) == tree, "workflow revision")
    require(target["sha"] == SHA and target["tree"]["sha"] == TREE, "target revision")
    diff = query(f"compare/{BASE}...{reviewed}")
    require(diff["status"] == "ahead" and diff["merge_base_commit"]["sha"] == BASE
            and [c["sha"] for c in diff["commits"]] == [PREVIOUS, reviewed]
            and len(diff["files"]) == len(FILES), "workflow history")
    inventory = {f["filename"]: oid(f["sha"]) for f in diff["files"] if f["status"] == "added"}
    require(set(inventory) == set(FILES), "workflow inventory")
    manifest = dict(base=BASE, workflow_commit=reviewed, workflow_tree=tree, files=inventory,
                    target_commit=SHA, target_tree=TREE, exclusive=True, manager_approved=True)
    receipt = json.dumps(manifest, sort_keys=True, separators=(",", ":"))
    require(opening["body"] == live["body"] == receipt, "manager manifest")
    report(workflow_tree=tree, inventory=inventory, target=SHA, target_tree=TREE)


def admit(env, event, query):
    number = event["number"]
    require(type(number) is int and number > 398, "dedicated PR")
    ref = f"refs/pull/{number}/merge"
    merge = env["GITHUB_SHA"]
    reviewed = event["pull_request"]["head"]["sha"]
    for sha in (merge, reviewed):
        oid(sha)
    expected = dict(GITHUB_REPOSITORY=REPO, GITHUB_REPOSITORY_ID="1498986557",
                    GITHUB_EVENT_NAME="pull_request", GITHUB_BASE_REF="develop",
                    GITHUB_HEAD_REF=BRANCH, GITHUB_REF=ref, GITHUB_WORKFLOW_SHA=merge,
                    GITHUB_WORKFLOW_REF=f"{REPO}/{WORKFLOW}@{ref}", GITHUB_ACTOR="Takazudo",
                    GITHUB_ACTOR_ID="128233", GITHUB_TRIGGERING_ACTOR="Takazudo",
                    GITHUB_RUN_NUMBER="1", GITHUB_RUN_ATTEMPT="1", RUNNER_OS="Linux",
                    RUNNER_ARCH="X64", RUNNER_ENVIRONMENT="github-hosted", ImageOS="ubuntu24")
    for key, value in expected.items():
        require(env.get(key) == value, key)
    require(re.fullmatch(r"[0-9]+(?:\.[0-9]+)+", env["ImageVersion"]), "runner image")
    require(event["action"] == "opened", "action")
    repository(event["repository"])
    owner(event["sender"])
    # Only the owner's opening event can attest the external exclusive grant.
    # An edit cannot supply it, and removing it invalidates pending evidence.
    live = query(f"pulls/{number}")
    for pr in [event["pull_request"], live]:
        draft(pr, number, BRANCH, reviewed)
        owner(pr["user"])
        require(pr["title"] == f"Exclusive lease confirmed for #398 at {SHA} via {reviewed}",
                "exclusive grant")
    draft(query("pulls/398"), 398, TARGET, SHA)
    for branch, sha in [("develop", BASE), (BRANCH, reviewed), (TARGET, SHA)]:
        require(query("git/ref/heads/" + branch)["object"]["sha"] == sha, "stale branch")
    reconcile(query, reviewed, merge, event["pull_request"], live)
    require(live["merge_commit_sha"] == merge, "stale merge")
    run_id = env["GITHUB_RUN_ID"]
    require(re.fullmatch("[1-9][0-9]*", run_id), "run id")
    run = query("actions/runs/" + run_id)
    repository(run["repository"])
    repository(run["head_repository"])
    owner(run["actor"])
    owner(run["triggering_actor"])
    require(run["id"] == int(run_id) and run["path"] == WORKFLOW and run["event"] == "pull_request"
            and run["head_branch"] == BRANCH and run["head_sha"] == reviewed
            and run["run_number"] == run["run_attempt"] == 1
            and run["status"] == "in_progress" and run["conclusion"] is None, "run")
    report(run=run_id, reviewed=reviewed, merge=merge, base=BASE, image=env["ImageVersion"])


def identity():
    require(output("git", "rev-parse", "HEAD") == SHA
            and output("git", "rev-parse", "HEAD^{tree}") == TREE
            and not output("git", "status", "--porcelain"), "candidate")
    report(candidate=SHA, tree=TREE)


def qualify():
    require(platform.machine() == "x86_64" and platform.freedesktop_os_release()["ID"] == "ubuntu"
            and platform.freedesktop_os_release()["VERSION_ID"] == "24.04", "host")
    require(not any(os.getenv(k) for k in (
        "GH_TOKEN", "GITHUB_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN", "ACTIONS_ID_TOKEN_REQUEST_URL",
        "NODE_OPTIONS", "PROTOCOL_BROWSER", "PROTOCOL_GENERATED", "PROTOCOL_SHOTS"
    )), "unexpected environment")
    for tool, expected in [("node", "v26.15.0"), ("pnpm", "12.29.0"), ("npm", "11.9.0")]:
        require(output(tool, "--version") == expected, tool)
        report(tool=tool, version=expected)
    require(Path(CHROME).resolve(strict=True) == Path("/opt/google/chrome/google-chrome"),
            "Chrome path")
    version = output(CHROME, "--version")
    require(re.fullmatch(r"Google Chrome [0-9]+(?:\.[0-9]+){3}", version), "Chrome version")
    require(output("dpkg-query", "-W", "-f=${Status} ${Version}", "google-chrome-stable")
            .startswith("install ok installed " + version.split()[-1] + "-"), "Chrome package")
    report(browser=version, executable=CHROME)


def pressure(kind):
    line = Path("/proc/pressure/" + kind).read_text()
    match = re.search(r"^some avg10=([0-9]+[.][0-9]+) .*total=([0-9]+)$", line, re.M)
    require(match and 0 <= float(match[1]) <= 100, "PSI")
    return dict(avg10=float(match[1]), total_us=int(match[2]))


def snapshot():
    # Walk the unified hierarchy. A parent may cap an unlimited leaf.
    group = Path(re.fullmatch(r"0::/(.*)", Path("/proc/self/cgroup").read_text().strip())[1])
    root = Path("/sys/fs/cgroup")
    cpus = sorted(os.sched_getaffinity(0))
    limits, counters, memory = [], [], []
    mem = Path("/proc/meminfo").read_text()
    available = int(re.search(r"^MemAvailable:\s+(\d+) kB", mem, re.M)[1]) * 1024
    for level in (group, *group.parents):
        directory = root / level
        enabled = [] if directory == root else (directory.parent / "cgroup.subtree_control").read_text().split()
        info = {}
        for key in ("current", "peak", "max", "events"):
            path = directory / ("memory." + key)
            if not path.exists():
                require("memory" not in enabled or key == "peak", "missing memory accounting")
                continue
            raw = path.read_text().strip()
            if key == "events":
                events = dict(line.split() for line in raw.splitlines())
                info.update({name: int(events[name]) for name in ("oom", "oom_kill")})
            else:
                info[key] = "max" if key == "max" and raw == "max" else int(raw)
        if info:
            require(all(v == "max" or v >= 0 for v in info.values()), "memory accounting")
            memory.append(info)
        if not (directory / "cpu.max").exists():
            require("cpu" not in enabled, "missing quota")
            continue
        quota, period = (directory / "cpu.max").read_text().split()
        require(int(period) > 0, "quota period")
        if quota != "max":
            limits.append(int(quota) / int(period))
        stat = dict(line.split() for line in (directory / "cpu.stat").read_text().splitlines())
        counters.append([int(stat[k]) for k in ("nr_periods", "nr_throttled", "throttled_usec")])
    require(cpus and counters and all(q > 0 for q in limits)
            and all(n >= 0 for row in counters for n in row), "CPU accounting")
    load = Path("/proc/loadavg").read_text().split()
    psi = {k: pressure(k) for k in ("cpu", "memory", "io")
           if k == "cpu" or Path("/proc/pressure/" + k).exists()}
    return dict(cpuset=cpus, quotas=limits or "max", effective=min([len(cpus), *limits]),
                cpu_stat=counters, psi=psi, memory=memory, available_bytes=available,
                disk_free=shutil.disk_usage(".").free, load=[float(n) for n in load[:3]],
                runnable=int(load[3].split("/")[0]))


def preflight():
    # Recommended admission floor, separate from the unchanged test deadlines.
    # Also usable as an isolated, read-only probe on a representative runner.
    data = snapshot()
    report(preflight=data)
    require(data["quotas"] == "max" and data["effective"] >= 4, "four uncapped CPUs")
    free = data["available_bytes"]
    for level in data["memory"]:
        if level.get("max", "max") != "max":
            free = min(free, level["max"] - level["current"])
    require(free >= 8 * 2**30 and data["disk_free"] >= 6 * 2**30, "memory or disk headroom")
    require(all(math.isfinite(v) and v >= 0 for v in data["load"])
            and data["load"][0] <= data["effective"] / 2
            and 0 < data["runnable"] <= data["effective"]
            and data["psi"]["cpu"]["avg10"] <= 10, "competing load")
    return data


def delta(before, after):
    for key in ("cpuset", "quotas", "effective"):
        require(before[key] == after[key], "CPU allocation changed")
    changes = [[b - a for a, b in zip(start, end, strict=True)]
               for start, end in zip(before["cpu_stat"], after["cpu_stat"], strict=True)]
    psi = {key: after["psi"][key]["total_us"] - value["total_us"] for key, value in before["psi"].items()}
    oom = []
    for start, end in zip(before["memory"], after["memory"], strict=True):
        require(start.keys() == end.keys() and start.get("max") == end.get("max"), "memory limits")
        if "oom" in start:
            oom.append([end[k] - start[k] for k in ("oom", "oom_kill")])
    report(periods_throttles_throttled_us=changes, pressure_us=psi, oom_and_kills=oom)
    require(all(v >= 0 for v in psi.values()) and all(n >= 0 for row in changes for n in row),
            "counter reset")
    require(all(n == 0 for row in oom for n in row), "OOM")


def chrome_running(pid):
    # Only sample executable identity and ancestry. Never collect command lines.
    for exe in Path("/proc").glob("[0-9]*/exe"):
        try:
            if os.readlink(exe) != "/opt/google/chrome/chrome":
                continue
            parent = int(exe.parent.name)
            while parent > 1:
                if parent == pid:
                    return True
                status = Path(f"/proc/{parent}/status").read_text()
                parent = int(re.search(r"^PPid:\s+(\d+)$", status, re.M)[1])
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue
    return False


class Evidence:
    """Observe pnpm 12 command boundaries and Node 26 summaries, without changing reporters."""

    def __init__(self, scripts):
        self.commands = {"$ " + scripts[key]: key for key in STAGES}
        self.seen = []
        self.starts = {}
        self.launches = set()
        self.summary = []
        self.partial = {}
        self.incomplete = False
        self.failures = set()
        self.slow = set()
        self.hostile = False
        self.browser_results = []
        self.started = time.monotonic()

    def line(self, raw):
        if len(raw) > 8192:
            return
        line = re.sub(r"\x1b\[[0-9;]*m", "", raw).strip()
        if line in self.commands:
            stage = self.commands[line]
            if len(self.seen) >= len(STAGES):
                self.incomplete = True
                return
            now = time.monotonic()
            # The parent banners precede nested pnpm commands. Measure spans
            # up to the next sibling, or the aggregate exit for the last child.
            parents = {"verify", "verify:checks", "lint", "browser"}
            if self.seen and self.seen[-1] not in parents:
                self.finish(self.seen[-1], now)
            if stage in ("build", "test"):
                self.finish("lint" if stage == "build" else "verify:checks", now)
            self.starts[stage] = now
            self.seen.append(stage)
            report(start=stage, offset_s=round(now - self.started, 3))
        if not self.seen:
            return
        current = self.seen[-1]
        if "ERR_ASSERTION" in line:
            self.failures.add("assertion")
        if "TimeoutError" in line:
            self.failures.add("timeout")
        if line.startswith("✖ hostile input of the full length ends quickly"):
            self.failures.add("hostile-input")
        # Node prints assertion details after the failed notation summary.
        # Never relay a test, language sample, arbitrary string or stack trace.
        if current == "test" and len(self.slow) < 16 and (not self.summary or self.summary == [False]):
            for value in re.findall(r"""(?:^|['"])rows ([0-9]{4,7})(?:['"]|$)""", line):
                if 1500 <= int(value) <= 3600000:
                    self.slow.add(("rows", int(value), 1500))
            for lang, value in re.findall(r"""['"]([a-z0-9]{2,12}) [^']{1,32}? ([0-9]{3,7})['"]""", line):
                if lang in LANGUAGES and 800 <= int(value) <= 3600000:
                    self.slow.add(("highlight", int(value), 800))
        if len(self.browser_results) > 6:
            self.incomplete = True
            return
        if current == "test" and not self.summary and line.startswith("✔ hostile input of the full length ends quickly ("):
            self.hostile = True
        if current == "browser:writing" and line == "Comment composer, thread and notification history passed":
            self.browser_results.append("writing")
        if current == "browser:screens" and line == "Frame, footer and Starred passed":
            self.browser_results.append("screens")
        if current == "browser:motion":
            if line == "Page transitions, loading cover and reader boundaries passed":
                self.browser_results.append("transitions")
            if line == "Search panel passed":
                self.browser_results.append("search")
            if line == "copies browser checks passed":
                self.browser_results.append("copies")
            if line.startswith("✔ packaged Worker uses scoped grants for REST and stateless MCP ("):
                self.browser_results.append("protocol")
        if current in ("test", "browser:motion"):
            match = re.fullmatch(r"ℹ (tests|pass|fail|cancelled|skipped|todo) ([0-9]{1,5})", line)
            duration = re.fullmatch(r"ℹ duration_ms ([0-9]{1,7}(?:[.][0-9]{1,9})?)", line)
            if match:
                key = match[1]
                if key in self.partial or len(self.summary) >= len(PARTITIONS):
                    self.incomplete = True
                self.partial[key] = int(match[2])
            if duration:
                if len(self.summary) >= len(PARTITIONS) or tuple(self.partial) != FIELDS:
                    self.incomplete = True
                    return
                stage, name, expected = PARTITIONS[len(self.summary)]
                actual = self.partial
                self.partial = {}
                valid = (stage == current and actual["tests"] == actual["pass"] == expected
                         and not any(actual[k] for k in FIELDS[2:]) and 0 < float(duration[1]) <= 3600000)
                self.summary.append(valid)
                report(partition=name, expected=expected, counts=actual, duration_ms=float(duration[1]),
                       outcome="passed" if valid else "failed")

    def finish(self, stage, now, outcome="passed"):
        if stage in self.starts:
            report(stage=stage, elapsed_s=round(now - self.starts.pop(stage), 3), outcome=outcome)

    def result(self, status, now):
        for stage in list(self.starts):
            self.finish(stage, now, "failed" if status else "passed")
        if status and not self.failures and not self.slow:
            self.failures.add("signal" if status < 0 else "command")
        for kind, ms, limit in sorted(self.slow)[:16]:
            report(partition="notation", failure=kind, measured_ms=ms, limit_ms=limit)
        report(first_exit=status, elapsed_s=round(now - self.started, 3),
               last_stage=self.seen[-1] if self.seen else None, failures=sorted(self.failures),
               completed_partitions=len(self.summary), passed_partitions=sum(self.summary),
               partial_counts=self.partial, browser_results=self.browser_results)

    def observe_browser(self, pid, stop):
        while not stop.wait(1):
            stage = self.seen[-1] if self.seen else ""
            if stage.startswith("browser:") and stage not in self.launches and chrome_running(pid):
                self.launches.add(stage)
                report(chrome_observed=stage)

    def complete(self):
        require(self.seen == STAGES, "stage order")
        require(self.launches == set(STAGES[-3:]), "missing Chrome")
        require(not self.partial and not self.incomplete and self.summary == [True] * len(PARTITIONS),
                "missing, failed, reduced or skipped tests")
        require(not self.slow and not self.failures, "failure evidence")
        require(self.hostile, "missing hostile input assertion")
        require(self.browser_results == ["writing", "screens", "transitions", "search", "copies", "protocol"],
                "incomplete browser groups")
        report(passed=[count for _, _, count in PARTITIONS], browser_results=self.browser_results)


def verify():
    identity()
    qualify()
    require(os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH") == CHROME, "browser selection")
    version = output("node", "-p", "require('playwright/package.json').version")
    require(version == "1.58.2", "Playwright")
    report(playwright=version)
    scripts = json.loads(Path("package.json").read_text())["scripts"]
    require(scripts["browser:motion"].endswith(" && PROTOCOL_BROWSER=1 node --test tests/protocol.test.mjs"),
            "protocol command")
    before = preflight()
    evidence = Evidence(scripts)
    # Only the original command runs. Never replay output as runner commands.
    with subprocess.Popen(["pnpm", "verify"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace") as child:
        stop = Event()
        observer = Thread(target=evidence.observe_browser, args=(child.pid, stop), daemon=True)
        observer.start()
        try:
            for raw in child.stdout:
                evidence.line(raw)
            status = child.wait()
        finally:
            stop.set()
            observer.join()
    evidence.result(status, time.monotonic())
    try:
        after = snapshot()
        report(after=after)
        delta(before, after)
    finally:
        if status:
            sys.exit(status if status > 0 else 128 - status)
    evidence.complete()
    identity()


def main(mode):
    if mode == "admit":
        admit(os.environ, json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text()), get)
    elif mode == "preflight":
        preflight()
    elif mode == "identity":
        identity()
    elif mode == "prepare":
        qualify()
        preflight()
        subprocess.run(["pnpm", "install", "--frozen-lockfile"], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    elif mode == "verify":
        verify()
    else:
        raise ValueError("mode")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Exception as error:
        # No exception text from subprocesses, API payloads, or package output.
        trace = error.__traceback__
        while trace.tb_next and trace.tb_next.tb_frame.f_code.co_filename == __file__:
            trace = trace.tb_next
        report(rejected_at=trace.tb_lineno, error=type(error).__name__)
        sys.exit(1)
