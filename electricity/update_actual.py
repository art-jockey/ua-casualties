"""Yesterday's regional supply estimate, SvitloPulse public aggregates."""
import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

BASE = "https://svitlopulse.andrewboyko.name/api/v1"
CODES = "05 07 09 12 14 18 21 23 26 30 32 35 40 43 46 48 51 53 56 59 61 63 65 68 71 74 77".split()
TARGET = Path(__file__).with_name("actual.json")

def get(path):
    req = Request(BASE + path, headers={"Accept": "application/json", "User-Agent": "ArtJockey-RegionalMap/1.0"})
    with urlopen(req, timeout=15) as response:
        return json.load(response)

def numeric(x):
    return type(x) in (int, float) and math.isfinite(x)

def day_records(x, day):
    if isinstance(x, dict):
        if x.get("demo") is True:
            return
        if x.get("date") == day or x.get("day") == day:
            yield x
        for v in x.values():
            if isinstance(v, (dict, list)):
                yield from day_records(v, day)
    elif isinstance(x, list):
        for v in x:
            yield from day_records(v, day)

def estimate(record, minutes):
    # The regional avg_off_share is distinct from the categorical state.
    # An entire day can be partial/uncertain while the source still reports
    # an estimated average share of queues off. Preserve that uncertainty.
    stats = record.get("availability", record)
    if not isinstance(stats, dict):
        return None
    off = stats.get("avg_off_share")
    unknown = stats.get("unknown_min")
    maybe = stats.get("maybe_min")
    if not all(numeric(v) for v in (off, unknown, maybe)):
        return None
    if not 0 <= off <= 1 or not 0 <= unknown <= minutes or not 0 <= maybe <= minutes:
        return None
    if unknown > minutes * .05 or unknown + maybe > minutes + 0.01:
        return None
    return {"hours": round((1 - off) * minutes / 60, 3),
            "coverage": round(1 - unknown / minutes, 4),
            "uncertain_share": round(maybe / minutes, 4)}

def main():
    tz = ZoneInfo("Europe/Kyiv")
    today = datetime.now(tz).date()
    yesterday = today - timedelta(days=1)
    day = yesterday.isoformat()
    start = datetime.combine(yesterday, datetime.min.time(), tz)
    end = datetime.combine(today, datetime.min.time(), tz)
    minutes = (end.astimezone(timezone.utc) - start.astimezone(timezone.utc)).total_seconds() / 60
    summary = get("/summary")
    if summary.get("demo") is not False or summary.get("fact_enabled") is not True:
        raise RuntimeError("Source is demo or has not confirmed independent signals are enabled")
    rows = {}
    for code in CODES:
        iso = "UA-" + code
        try:
            payload = get("/history/daily/" + iso + "?days=3")
            records = list(day_records(payload, day))
            if payload.get("iso") != iso or payload.get("demo") is True:
                continue
            if len(records) == 1:
                result = estimate(records[0], minutes)
                if result is not None:
                    rows[iso] = result
                    print(iso, result)
        except Exception as exc:
            print(iso, type(exc).__name__, str(exc))
    print(f"Validated {len(rows)} regions for {day}")
    if not rows:
        raise RuntimeError("No valid historical daily estimates; refusing to publish empty or invented data")
    output = {"date": day, "source": "SvitloPulse", "day_hours": minutes / 60,
              "updated": datetime.now(tz).isoformat(timespec="minutes"), "rows": rows}
    TARGET.write_text(json.dumps(output, ensure_ascii=False, indent=2, sort_keys=True)+"\n", encoding="utf-8")

if __name__ == "__main__":
    main()
