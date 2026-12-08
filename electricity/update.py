"""Refresh the public GPV-UA regional aggregates (not individual schedules)."""
import json
import re
from datetime import datetime, date
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo
from bs4 import BeautifulSoup

URL = "https://gpv-ua.com/analityka"
TARGET = Path(__file__).with_name("data.json")
MONTHS = "січня лютого березня квітня травня червня липня серпня вересня жовтня листопада грудня".split()
NAMES = set("""Київ|Дніпропетровська область (ЦЕК)|Дніпропетровська область|Запорізька область|Київська область|Житомирська область|Чернігівська область|Сумська область|Полтавська область|Харківська область|Кіровоградська область|Хмельницька область|Одеська область|Черкаська область|Вінницька область|Чернівецька область|Миколаївська область|Закарпатська область|Рівненська область|Івано-Франківська область|Тернопільська область|Львівська область|Волинська область|Херсонська область|Донецька область|Луганська область""".split("|"))

def extract(html, now):
    soup = BeautifulSoup(html, "html.parser")
    clean = lambda node: " ".join(node.stripped_strings)
    all_text = clean(soup)
    stamp = re.search(r"Оновлено\s+(\d{1,2})\s+(\w+)\s+(?:о\s+)?(\d{1,2}:\d{2})", all_text, re.I)
    if not stamp or stamp[2].lower() not in MONTHS:
        raise ValueError("No recognizable source update timestamp")
    month = MONTHS.index(stamp[2].lower()) + 1
    dates = [date(now.year + shift, month, int(stamp[1])) for shift in (-1,0,1)]
    source_date = min(dates, key=lambda d: abs((d-now.date()).days))
    if abs((source_date-now.date()).days)>1:
        raise ValueError("Source date is stale")
    rows = {}
    for a in soup.find_all("a"):
        name = clean(a)
        if name not in NAMES:
            continue
        for parent in list(a.parents)[:5]:
            if parent.name in ("main", "body", "html", "ul", "ol", "section"):
                break
            t = clean(parent)
            today = re.search(r"сьогодні\s+(\d+(?:[,.]\d+)?)\s*год",t,re.I)
            week = re.search(r"7\s*днів\s+(\d+(?:[,.]\d+)?)\s*год",t,re.I)
            if not (today or week):
                continue
            # A container for multiple operators must not be interpreted as one row.
            names = {clean(link) for link in parent.find_all("a")} & NAMES
            if names - {name}:
                break
            vals = [float(m[1].replace(",", ".")) if m else None for m in (today,week)]
            if any(v is not None and not 0 <= v <= 24 for v in vals):
                raise ValueError("Invalid duration")
            previous = rows.get(name)
            if previous is None or sum(v is not None for v in vals) > sum(v is not None for v in previous):
                rows[name] = vals
            if all(v is not None for v in vals):
                break
    if len(rows) < 15 or sum(v[1] is not None for v in rows.values()) < 15:
        raise ValueError(f"Only {len(rows)} usable rows: refusing to overwrite prior snapshot")
    return {"date": source_date.isoformat(), "updated": f"{stamp[1]} {stamp[2]} о {stamp[3]}", "rows": rows}

def main():
    req = Request(URL, headers={"User-Agent": "ArtJockey-ElectricityMap/1.0 (public regional analytics; source attribution on map)"})
    with urlopen(req, timeout=30) as response:
        html = response.read().decode("utf-8")
    data = extract(html, datetime.now(ZoneInfo("Europe/Kyiv")))
    TARGET.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True)+"\n", encoding="utf-8")
    print(f"Updated {len(data['rows'])} operators for {data['date']}")

if __name__ == "__main__":
    main()
