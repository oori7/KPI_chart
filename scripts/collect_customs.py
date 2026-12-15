#!/usr/bin/env python3
"""Collect Korea Customs Service trade statistics into a public JSON data file.

The API key is read only from the CUSTOMS_API_KEY environment variable.
No synthetic records or inferred HS-to-industry mappings are generated.
"""
from __future__ import annotations

import http.client
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

BASE = "https://apis.data.go.kr/1220000"
NATION_URL = f"{BASE}/nationtrade/getNationtradeList"
ITEM_URL = f"{BASE}/nitemtrade/getNitemtradeList"
OUTPUT = Path(__file__).resolve().parents[1] / "data" / "trade-data.json"
API_DELAY_SECONDS = float(os.getenv("CUSTOMS_API_DELAY_SECONDS", "1.0"))
RETRY_COUNT = 5


def month_index(year: int, month: int) -> int:
    return year * 12 + month - 1


def from_month_index(value: int) -> tuple[int, int]:
    return value // 12, value % 12 + 1


def yyyymm(year: int, month: int) -> str:
    return f"{year:04d}{month:02d}"


def latest_complete_month_window(now: datetime) -> tuple[str, str]:
    current = month_index(now.year, now.month)
    end_year, end_month = from_month_index(current - 1)
    start_year, start_month = from_month_index(current - 12)
    return yyyymm(start_year, start_month), yyyymm(end_year, end_month)


def completed_year_windows(now: datetime, years: int) -> list[tuple[str, str]]:
    last_year = now.year - 1
    return [
        (f"{year:04d}01", f"{year:04d}12")
        for year in range(last_year - years + 1, last_year + 1)
    ]


def parse_month(value: str) -> str:
    raw = str(value or "").strip()
    if raw in ("", "총계", "계"):
        return ""
    digits = "".join(ch for ch in raw if ch.isdigit())
    if len(digits) >= 6:
        return digits[:6]
    return ""


def numeric(value: str | None) -> int:
    raw = str(value or "").strip().replace(",", "")
    if not raw:
        return 0
    try:
        return int(float(raw))
    except ValueError:
        return 0


def child_text(element: ET.Element, name: str) -> str:
    found = element.find(name)
    return (found.text or "").strip() if found is not None else ""


def fetch_xml(url: str, params: dict[str, str], service_key: str) -> list[ET.Element]:
    query = dict(params)
    query["serviceKey"] = service_key
    request_url = f"{url}?{urllib.parse.urlencode(query, quote_via=urllib.parse.quote)}"
    last_error_message = "알 수 없는 오류"
    for attempt in range(RETRY_COUNT):
        try:
            request = urllib.request.Request(
                request_url,
                headers={"User-Agent": "K-TRADE-INSIGHT/1.0", "Accept": "application/xml,text/xml"},
            )
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = response.read()
            root = ET.fromstring(payload)
            result_code = root.findtext(".//resultCode")
            result_message = root.findtext(".//resultMsg") or ""
            if result_code and result_code not in {"00", "0000"}:
                raise RuntimeError(f"관세청 API 오류 {result_code}: {result_message}")
            items = root.findall(".//body/items/item")
            if not items:
                items = root.findall(".//items/item")
            time.sleep(API_DELAY_SECONDS)
            return items
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException, ET.ParseError, RuntimeError) as exc:
            raw_message = str(exc)
            encoded_key = urllib.parse.quote(service_key, safe="")
            last_error_message = raw_message.replace(service_key, "[REDACTED]").replace(encoded_key, "[REDACTED]")
            if isinstance(exc, RuntimeError) and "오류 10:" in str(exc):
                break
            if attempt + 1 < RETRY_COUNT:
                wait_seconds = min(2 ** (attempt + 1), 30)
                print(f"  재시도 {attempt + 1}/{RETRY_COUNT - 1}: {last_error_message} ({wait_seconds}초 후)", file=sys.stderr)
                time.sleep(wait_seconds)
    raise RuntimeError(f"API 요청 실패 ({url.rsplit('/', 1)[-1]}): {last_error_message}")


def normalize_nation(element: ET.Element) -> dict | None:
    code = child_text(element, "statCd").upper()
    name = child_text(element, "statCdCntnKor1")
    period = parse_month(child_text(element, "year"))
    if not code or code == "-" or not period:
        return None
    return {
        "year": period[:4] + "." + period[4:],
        "countryCode": code,
        "countryName": name or code,
        "exportUsd": numeric(child_text(element, "expDlr")),
        "importUsd": numeric(child_text(element, "impDlr")),
        "tradeBalanceUsd": numeric(child_text(element, "balPayments")),
    }


def normalize_item(element: ET.Element) -> dict | None:
    code = child_text(element, "statCd").upper()
    name = child_text(element, "statCdCntnKor1")
    period = parse_month(child_text(element, "year"))
    hs_code = child_text(element, "hsCd").strip()
    if not code or code == "-" or not period or not hs_code or hs_code == "-":
        return None
    return {
        "year": period[:4] + "." + period[4:],
        "countryCode": code,
        "countryName": name or code,
        "hsCode": hs_code,
        "itemName": child_text(element, "statKor"),
        "exportWeightKg": numeric(child_text(element, "expWgt")),
        "exportUsd": numeric(child_text(element, "expDlr")),
        "importWeightKg": numeric(child_text(element, "impWgt")),
        "importUsd": numeric(child_text(element, "impDlr")),
        "tradeBalanceUsd": numeric(child_text(element, "balPayments")),
    }


def call_nation(start: str, end: str, service_key: str) -> list[dict]:
    rows = fetch_xml(NATION_URL, {"strtYymm": start, "endYymm": end}, service_key)
    return [item for element in rows if (item := normalize_nation(element)) is not None]


def call_items(start: str, end: str, country_code: str, service_key: str) -> list[dict]:
    # The official specification marks cntyCd as required and hsSgn as optional.
    rows = fetch_xml(
        ITEM_URL,
        {"strtYymm": start, "endYymm": end, "cntyCd": country_code},
        service_key,
    )
    return [item for element in rows if (item := normalize_item(element)) is not None]


def nation_key(row: dict) -> tuple[str, str]:
    return row["year"], row["countryCode"]


def item_key(row: dict) -> tuple[str, str, str]:
    return row["year"], row["countryCode"], row["hsCode"]


def in_windows(period: str, windows: list[tuple[str, str]]) -> bool:
    month = period.replace(".", "")
    return any(start <= month <= end for start, end in windows)


def main() -> int:
    key_value = os.getenv("CUSTOMS_API_KEY", "").strip()
    if not key_value:
        print("ERROR: GitHub Secret CUSTOMS_API_KEY가 설정되지 않았습니다.", file=sys.stderr)
        return 2
    # data.go.kr may provide a URL-encoded key. Decode once, then encode as a query value.
    service_key = urllib.parse.unquote(key_value)

    now = datetime.now(timezone.utc)
    latest_window = latest_complete_month_window(now)
    if OUTPUT.exists():
        try:
            old = json.loads(OUTPUT.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            old = {}
    else:
        old = {}

    bootstrap_complete = bool(old.get("meta", {}).get("bootstrapComplete"))
    if bootstrap_complete:
        windows = [latest_window]
        nation_rows = list(old.get("nationRows", []))
        item_rows = list(old.get("itemRows", []))
        country_codes = {
            str(row.get("countryCode", "")).upper()
            for row in nation_rows + item_rows
            if row.get("countryCode")
        }
    else:
        windows = completed_year_windows(now, int(os.getenv("BOOTSTRAP_YEARS", "5")))
        windows.append(latest_window)
        nation_rows = []
        item_rows = []
        country_codes = set()

    print(f"수집 기간: {', '.join(f'{a}~{b}' for a, b in windows)}")
    refreshed_months = set()
    fresh_nation = []
    fresh_items = []
    for start, end in windows:
        for year in range(int(start[:4]), int(end[:4]) + 1):
            for month in range(1, 13):
                month_value = yyyymm(year, month)
                if start <= month_value <= end:
                    refreshed_months.add(month_value)
        new_rows = call_nation(start, end, service_key)
        fresh_nation.extend(new_rows)
        country_codes.update(row["countryCode"] for row in new_rows)
        print(f"국가별 API {start}~{end}: {len(new_rows):,}행")

    country_codes = {code for code in country_codes if len(code) == 2 and code.isalpha()}
    if not country_codes:
        raise RuntimeError("국가별 API 응답에서 국가코드를 확인하지 못했습니다. 품목별 API 수집을 중단합니다.")

    item_windows = windows if not bootstrap_complete else [latest_window]
    for start, end in item_windows:
        print(f"품목별 API 수집 시작: {start}~{end}, 국가 {len(country_codes):,}개")
        for index, code in enumerate(sorted(country_codes), start=1):
            rows = call_items(start, end, code, service_key)
            fresh_items.extend(rows)
            country_label = rows[0]["countryName"] if rows else code
            print(f"  진행: {index}/{len(country_codes)}개 국가 | {code} ({country_label}) | {len(rows):,}행")

    nation_rows = [row for row in nation_rows if row.get("year", "").replace(".", "") not in refreshed_months]
    nation_rows.extend(fresh_nation)
    item_rows = [row for row in item_rows if row.get("year", "").replace(".", "") not in refreshed_months]
    item_rows.extend(fresh_items)

    # De-duplicate stable row keys. Last fetched version wins.
    nation_map = {nation_key(row): row for row in nation_rows}
    item_map = {item_key(row): row for row in item_rows}
    nation_rows = sorted(nation_map.values(), key=lambda r: (r["year"], r["countryCode"]))
    item_rows = sorted(item_map.values(), key=lambda r: (r["year"], r["countryCode"], r["hsCode"]))

    payload = {
        "status": "ready",
        "meta": {
            "provider": "관세청",
            "collectedAt": datetime.now(timezone.utc).isoformat(),
            "latestCompleteMonth": latest_window[1],
            "bootstrapComplete": True,
            "nationRows": len(nation_rows),
            "itemRows": len(item_rows),
            "currency": "USD",
            "exportPriceBasis": "FOB",
            "importPriceBasis": "CIF",
            "sourceUrls": [
                "https://www.data.go.kr/data/15101612/openapi.do",
                "https://www.data.go.kr/data/15100475/openapi.do",
            ],
            "note": "산업군 통계는 공식 HS-MTI 매핑 검증 전까지 생성하지 않습니다.",
        },
        "nationRows": nation_rows,
        "itemRows": item_rows,
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"저장 완료: 국가별 {len(nation_rows):,}행 / 품목별 {len(item_rows):,}행")
    print(f"파일 크기: {OUTPUT.stat().st_size / (1024 * 1024):.2f} MiB")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise
