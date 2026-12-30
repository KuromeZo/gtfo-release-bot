"""Posts every new GTFO mod release from Thunderstore to a Discord webhook.

Nothing is filtered by category, so "AI Generated" mods are posted too.
Standard library only. Usage:
  python bot.py              normal run (needs DISCORD_WEBHOOK_URL)
  python bot.py --preview 3  print the cards of the 3 newest releases, send nothing
"""
import argparse
import gzip
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API_URL = os.environ.get(
    "THUNDERSTORE_API", "https://thunderstore.io/c/gtfo/api/v1/package/")
STATE_FILE = Path(os.environ.get("STATE_FILE", "state.json"))
POST_NSFW = os.environ.get("POST_NSFW") == "1"
MAX_POSTS_PER_RUN = 25  # the rest goes out on the next run
USER_AGENT = "gtfo-release-bot/1.0"
COLOR = 4474879  # same colour as Thunderstore's own webhook


class WebhookGone(Exception):
    """The webhook was deleted or its URL is wrong."""


def fetch_packages():
    req = urllib.request.Request(
        API_URL, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
            packages = json.loads(body)
            if not isinstance(packages, list) or not packages:
                raise ValueError("unexpected answer from Thunderstore")
            return packages
        except (OSError, ValueError, EOFError) as e:
            if attempt == 2:
                raise
            print(f"Thunderstore: {e}, retrying")
            time.sleep(5 * (attempt + 1))


def version_key(number):
    return tuple(int(x) for x in number.split("."))


def newest(package):
    return max(package["versions"], key=lambda v: version_key(v["version_number"]))


def find_releases(packages, seen):
    """Releases not posted yet, oldest first.

    A known mod gives every version above the last posted one. A mod seen for
    the first time gives only its newest version. Comparing versions and not
    dates means a mod approved days after its upload is still posted.
    """
    found = []
    for p in packages:
        if not p["versions"] or (p.get("has_nsfw_content") and not POST_NSFW):
            continue
        last = seen.get(p["full_name"])
        if last is None:
            versions = [newest(p)]
        else:
            versions = [v for v in p["versions"]
                        if version_key(v["version_number"]) > version_key(last)]
        found += [(p, v) for v in versions]
    found.sort(key=lambda r: (r[1]["date_created"], version_key(r[1]["version_number"])))
    return found


def make_message(package, version):
    downloads = sum(v["downloads"] for v in package["versions"])
    return {
        "allowed_mentions": {"parse": []},
        "embeds": [{
            "author": {"name": package["owner"]},
            "title": f"{version['name']} v{version['version_number']}"[:256],
            "url": package["package_url"],
            "description": version["description"][:4000],
            "color": COLOR,
            "timestamp": version["date_created"],
            "thumbnail": {"url": version["icon"]},
            "fields": [
                {"name": "Total downloads", "value": str(downloads)},
                {"name": "Categories",
                 "value": ", ".join(sorted(package["categories"]))[:1024] or "None"},
            ],
        }],
    }


def send(webhook, message):
    """True if posted, False if Discord rejected this one card."""
    data = json.dumps(message).encode()
    for _ in range(5):
        req = urllib.request.Request(webhook, data=data, headers={
            "Content-Type": "application/json", "User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=30):
                return True
        except urllib.error.HTTPError as e:
            if e.code == 429:
                try:
                    wait = float(json.loads(e.read()).get("retry_after", 5))
                except (ValueError, AttributeError):
                    wait = 5
                time.sleep(min(wait, 60) + 0.5)
            elif e.code in (401, 403, 404):
                raise WebhookGone(f"Discord answered {e.code}: check the webhook") from None
            elif e.code == 400:
                print("Discord rejected the card:", e.read().decode(errors="replace")[:300])
                return False
            else:
                time.sleep(5)
    raise RuntimeError("Discord is not accepting messages, will retry on the next run")


def save_state(seen):
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(seen, indent=0, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(STATE_FILE)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", type=int, metavar="N")
    args = parser.parse_args()

    if args.preview:
        for p, v in find_releases(fetch_packages(), {})[-args.preview:]:
            print(json.dumps(make_message(p, v), indent=2, ensure_ascii=False))
        return 0

    webhook = os.environ.get("DISCORD_WEBHOOK_URL", "").strip()
    if not webhook:
        print("DISCORD_WEBHOOK_URL is not set yet, nothing to do")
        return 0

    packages = fetch_packages()
    if not STATE_FILE.exists():
        # First run: remember what already exists instead of posting all of it.
        seen = {p["full_name"]: newest(p)["version_number"]
                for p in packages if p["versions"]}
        save_state(seen)
        print(f"First run: remembered {len(seen)} mods, posting starts with the next release")
        return 0

    seen = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    releases = find_releases(packages, seen)
    print(f"{len(packages)} mods, {len(releases)} new releases")
    for p, v in releases[:MAX_POSTS_PER_RUN]:
        posted = send(webhook, make_message(p, v))
        print("posted" if posted else "skipped", v["full_name"])
        last = seen.get(p["full_name"])
        if last is None or version_key(v["version_number"]) > version_key(last):
            seen[p["full_name"]] = v["version_number"]
        save_state(seen)  # after every card, so a crash never causes repeats
        time.sleep(1)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (WebhookGone, RuntimeError) as e:
        sys.exit(str(e))
