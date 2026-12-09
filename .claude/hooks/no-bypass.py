#!/usr/bin/env python3
"""A PreToolUse hook for Bash: refuses git hook bypasses in agent sessions.

Why: agents must never push or commit around .githooks/pre-push or .githooks/commit-msg,
nor repoint or unset core.hooksPath. This hook binds Claude Code agent sessions only;
the owner's own terminal is never hooked. Exit 2 refuses the call and prints the reason.
"""
import json
import re
import shlex
import sys

HOOKS_PATH_RE = re.compile(r"core\.hookspath", re.IGNORECASE)
ENV_ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=(.*)$")
CONFIG_READ_FLAGS = {
    "--get",
    "--get-all",
    "--get-regexp",
    "--get-urlmatch",
    "--list",
    "-l",
}
CONFIG_WRITE_FLAGS = {
    "--unset",
    "--unset-all",
    "--add",
    "--replace-all",
    "--remove-section",
    "--rename-section",
}
CONFIG_VALUE_FLAGS = {
    "-f",
    "--file",
    "--blob",
    "--type",
    "--default",
}
GIT_ARG_FLAGS = {
    "-C",
    "-c",
    "--git-dir",
    "--work-tree",
    "--namespace",
    "--super-prefix",
    "--config-env",
    "--exec-path",
}


def split_segments(command: str) -> list[list[str]] | None:
    """Split a shell command into token lists per simple command, respecting quotes."""
    command = command.replace("\\\n", " ")
    try:
        lex = shlex.shlex(command, posix=True, punctuation_chars=";&|\n")
        lex.whitespace_split = True
        lex.whitespace = " \t\r"
        lex.commenters = ""
        tokens = list(lex)
    except ValueError:
        return None
    segments: list[list[str]] = []
    cur: list[str] = []
    for tok in tokens:
        if tok and all(ch in ";&|\n" for ch in tok):
            if cur:
                segments.append(cur)
                cur = []
        else:
            cur.append(tok)
    if cur:
        segments.append(cur)
    return segments


def is_git_cmd(token: str) -> bool:
    return token == "git" or token.endswith("/git")


def check_git_args(args: list[str]) -> str | None:
    """Inspect the arguments following a `git` invocation for hook bypasses."""
    subcmd: str | None = None
    sub_args: list[str] = []
    j = 0
    while j < len(args):
        a = args[j]
        if a == "--":
            sub_args.extend(args[j + 1 :])
            break
        if subcmd is None:
            if a == "-c" and j + 1 < len(args):
                if HOOKS_PATH_RE.search(args[j + 1]):
                    return (
                        "Refused: overriding core.hooksPath with `git -c` is not allowed "
                        "in agent sessions. Leave .githooks active."
                    )
                j += 2
                continue
            if a.startswith("-c") and len(a) > 2 and HOOKS_PATH_RE.search(a[2:]):
                return (
                    "Refused: overriding core.hooksPath with `git -c` is not allowed "
                    "in agent sessions. Leave .githooks active."
                )
            if a.startswith("--config-env") and HOOKS_PATH_RE.search(a):
                return (
                    "Refused: overriding core.hooksPath with `--config-env` is not allowed "
                    "in agent sessions. Leave .githooks active."
                )
            if a == "--config-env" and j + 1 < len(args) and HOOKS_PATH_RE.search(args[j + 1]):
                return (
                    "Refused: overriding core.hooksPath with `--config-env` is not allowed "
                    "in agent sessions. Leave .githooks active."
                )
            if a in GIT_ARG_FLAGS and j + 1 < len(args):
                j += 2
                continue
            if a.startswith("-"):
                j += 1
                continue
            subcmd = a
            sub_args = args[j + 1 :]
            break
        j += 1

    if subcmd is None:
        return None

    # Check --no-verify on any git subcommand (and short -n on git commit).
    k = 0
    while k < len(sub_args):
        a = sub_args[k]
        if a == "--":
            break
        if a == "--no-verify":
            return (
                f"Refused: `git {subcmd} --no-verify` bypasses the repository hooks. "
                "Fix the failing check instead of skipping verification."
            )
        if subcmd == "commit":
            if a in {"-m", "--message", "-F", "--file", "-C", "-c", "--author", "--date", "-t", "--template"}:
                k += 2
                continue
            if a == "-n" or (a.startswith("-") and not a.startswith("--") and "n" in a[1:]):
                # Short combined flag like -an or -nm (stop before m if value is attached like -mfoo).
                flags = a[1:]
                m_idx = flags.find("m")
                flag_part = flags[:m_idx] if m_idx != -1 else flags
                if "n" in flag_part:
                    return (
                        "Refused: `git commit -n` is shorthand for `--no-verify` and bypasses "
                        "the commit-msg hook. Remove `-n` and fix any hook failure."
                    )
        k += 1

    # Check core.hooksPath mutations in `git config`.
    if subcmd == "config":
        read_mode = False
        write_mode = False
        positionals: list[str] = []
        p = 0
        while p < len(sub_args):
            a = sub_args[p]
            if a == "--":
                positionals.extend(sub_args[p + 1 :])
                break
            if a in CONFIG_READ_FLAGS:
                read_mode = True
                p += 1
                continue
            if a in CONFIG_WRITE_FLAGS:
                write_mode = True
                p += 1
                continue
            if a in CONFIG_VALUE_FLAGS and p + 1 < len(sub_args):
                p += 2
                continue
            if a.startswith("-"):
                p += 1
                continue
            positionals.append(a)
            p += 1

        # Allow enabling the repository hooks via `git config core.hooksPath .githooks` (AGENTS.md setup).
        if not write_mode and (
            (
                len(positionals) == 2
                and HOOKS_PATH_RE.fullmatch(positionals[0]) is not None
                and positionals[1] == ".githooks"
            )
            or (
                len(positionals) == 3
                and positionals[0] == "set"
                and HOOKS_PATH_RE.fullmatch(positionals[1]) is not None
                and positionals[2] == ".githooks"
            )
        ):
            return None

        # Support modern `git config set/unset` subcommands as well as classic `git config <key> <val>`.
        if positionals and positionals[0] in {"set", "unset"}:
            if any(HOOKS_PATH_RE.search(x) for x in positionals[1:]):
                return (
                    "Refused: changing core.hooksPath via `git config` is not allowed "
                    "in agent sessions. Leave .githooks active."
                )
        elif positionals and HOOKS_PATH_RE.search(positionals[0]):
            if write_mode or (not read_mode and (len(positionals) >= 2 or "=" in positionals[0])):
                return (
                    "Refused: changing core.hooksPath via `git config` is not allowed "
                    "in agent sessions. Leave .githooks active."
                )

    return None


def check_git_segment(tokens: list[str]) -> str | None:
    """Inspect a single simple command segment for git hook bypasses anywhere in the segment."""
    for tok in tokens:
        cleaned = tok.lstrip("({`$").rstrip(")`")
        if (
            ENV_ASSIGN_RE.match(cleaned)
            and cleaned.upper().startswith("GIT_CONFIG_")
            and HOOKS_PATH_RE.search(cleaned)
        ):
            return (
                "Refused: changing core.hooksPath via GIT_CONFIG_* environment variables "
                "is not allowed in agent sessions. Leave .githooks active."
            )

    for i, tok in enumerate(tokens):
        if is_git_cmd(tok.lstrip("({`$")):
            reason = check_git_args([t.rstrip(")`") for t in tokens[i + 1 :]])
            if reason:
                return reason
    return None


def check_command(command: str) -> str | None:
    segments = split_segments(command)
    if segments is None:
        # Unparseable quoting: fall back to conservative check so malformed quotes cannot bypass.
        if re.search(r"\bgit\b[^\n;|&]*--no-verify\b", command):
            return "Refused: `--no-verify` is not allowed in agent sessions."
        if re.search(r"\bgit\b[^\n;|&]*core\.hookspath", command, re.IGNORECASE):
            return "Refused: changing core.hooksPath is not allowed in agent sessions."
        return None
    for seg in segments:
        reason = check_git_segment(seg)
        if reason:
            return reason
    return None


def main() -> int:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return 0
    given = payload.get("tool_input", {}) if isinstance(payload, dict) else {}
    command = given.get("command", "") if isinstance(given, dict) else ""
    if not isinstance(command, str) or not command.strip():
        return 0
    reason = check_command(command)
    if reason:
        print(reason, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
