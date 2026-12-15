#!/usr/bin/env python3
"""Collect Korea Customs Service trade statistics into compact annual JSON shards.

The API key is read only from CUSTOMS_API_KEY. Monthly source observations are
summed into annual records because the dashboard exposes annual periods only.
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
DATA_DIR = Path(__file__).resolve().parents[1] / "data"
MANIFEST = DATA_DIR / "manifest.json"
LEGACY_FILE = DATA_DIR / "trade-data.json"
API_DELAY_SECONDS = float(os.getenv("CUSTOMS_API_DELAY_SECONDS", "1.0"))
RETRY_COUNT = 5
TOP_COUNTRIES = int(os.getenv("TOP_COUNTRIES", "150"))
MAX_SHARD_BYTES = 90 * 1024 * 1024


def yyyymm(year: int, month: int) -> str:
    return f"{year:04d}{month:02d}"


def completed_year_windows(now: datetime, years: int) -> list[tuple[str, str]]:
    last_year = now.year - 1
    return [(f"{year:04d}01", f"{year:04d}12")
            for year in range(last_year - years + 1, last_year + 1)]


def refresh_window(now: datetime) -> tuple[str, str]:
    # In January, refresh the just-completed prior year. Otherwise refresh
    # January through the latest complete month of the current year.
    if now.month == 1:
        return f"{now.year - 1:04d}01", f"{now.year - 1:04d}12"
    return f"{now.year:04d}01", yyyymm(now.year, now.month - 1)


def parse_month(value: str) -> str:
    raw = str(value or "").strip()
    if raw in ("", "총계", "계"):
        return ""
    digits = "".join(ch for ch in raw if ch.isdigit())
    return digits[:6] if len(digits) >= 6 else ""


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
            items = root.findall(".//body/items/item") or root.findall(".//items/item")
            time.sleep(API_DELAY_SECONDS)
            return items
        except (urllib.error.URLError, TimeoutError, ConnectionError, http.client.HTTPException,
                ET.ParseError, RuntimeError) as exc:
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
    period = parse_month(child_text(element, "year"))
    if not code or code == "-" or not period:
        return None
    return {
        "year": period[:4],
        "countryCode": code,
        "countryName": child_text(element, "statCdCntnKor1") or code,
        "exportUsd": numeric(child_text(element, "expDlr")),
        "importUsd": numeric(child_text(element, "impDlr")),
        "tradeBalanceUsd": numeric(child_text(element, "balPayments")),
    }


def normalize_item(element: ET.Element) -> dict | None:
    code = child_text(element, "statCd").upper()
    period = parse_month(child_text(element, "year"))
    hs_code = child_text(element, "hsCd").strip()
    if not code or code == "-" or not period or not hs_code or hs_code == "-":
        return None
    return {
        "year": period[:4],
        "countryCode": code,
        "countryName": child_text(element, "statCdCntnKor1") or code,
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
    return [row for element in rows if (row := normalize_nation(element)) is not None]


def call_items(start: str, end: str, country_code: str, service_key: str) -> list[dict]:
    rows = fetch_xml(ITEM_URL, {"strtYymm": start, "endYymm": end, "cntyCd": country_code}, service_key)
    return [row for element in rows if (row := normalize_item(element)) is not None]


def aggregate_nation(rows: list[dict]) -> list[dict]:
    result: dict[tuple[str, str], dict] = {}
    for row in rows:
        key = (row["year"], row["countryCode"])
        target = result.setdefault(key, {**row, "exportUsd": 0, "importUsd": 0, "tradeBalanceUsd": 0})
        target["countryName"] = row["countryName"] or target["countryName"]
        for field in ("exportUsd", "importUsd", "tradeBalanceUsd"):
            target[field] += numeric(row.get(field))
    return sorted(result.values(), key=lambda r: (r["year"], r["countryCode"]))


def aggregate_items(rows: list[dict]) -> list[dict]:
    result: dict[tuple[str, str, str], dict] = {}
    for row in rows:
        key = (row["year"], row["countryCode"], row["hsCode"])
        target = result.setdefault(key, {
            **row, "exportWeightKg": 0, "exportUsd": 0, "importWeightKg": 0,
            "importUsd": 0, "tradeBalanceUsd": 0
        })
        target["countryName"] = row["countryName"] or target["countryName"]
        target["itemName"] = row["itemName"] or target["itemName"]
        for field in ("exportWeightKg", "exportUsd", "importWeightKg", "importUsd", "tradeBalanceUsd"):
            target[field] += numeric(row.get(field))
    return sorted(result.values(), key=lambda r: (r["year"], r["countryCode"], r["hsCode"]))


def load_old_data() -> tuple[dict, list[dict], list[dict]]:
    if MANIFEST.exists():
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        nation_rows, item_rows = [], []
        for relative in manifest.get("files", []):
            shard = json.loads((DATA_DIR / relative).read_text(encoding="utf-8"))
            nation_rows.extend(shard.get("nationRows", []))
            item_rows.extend(shard.get("itemRows", []))
        return manifest, nation_rows, item_rows
    if LEGACY_FILE.exists():
        try:
            old = json.loads(LEGACY_FILE.read_text(encoding="utf-8"))
            return old, old.get("nationRows", []), old.get("itemRows", [])
        except (json.JSONDecodeError, OSError):
            pass
    return {}, [], []


def json_bytes(value: dict) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def write_year_shards(nation_rows: list[dict], item_rows: list[dict]) -> list[str]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    files: list[str] = []
    years = sorted({row["year"] for row in nation_rows} | {row["year"] for row in item_rows})
    for year in years:
        year_nation = [row for row in nation_rows if row["year"] == year]
        year_items = [row for row in item_rows if row["year"] == year]
        country_codes = sorted(
            {row["countryCode"] for row in year_nation}
            | {row["countryCode"] for row in year_items}
        )
        sequence = 0

        def emit(codes: list[str], nation_subset: list[dict], item_subset: list[dict]) -> None:
            nonlocal sequence
            payload = {"year": year, "nationRows": nation_subset, "itemRows": item_subset}
            encoded = json_bytes(payload)
            if len(encoded) <= MAX_SHARD_BYTES:
                sequence += 1
                filename = f"trade-data-{year}-{sequence:03d}.json"
                (DATA_DIR / filename).write_bytes(encoded)
                files.append(filename)
                print(f"저장 shard: {filename} | {len(encoded) / 1024 / 1024:.2f} MiB")
                return

            if len(codes) > 1:
                midpoint = len(codes) // 2
                left, right = codes[:midpoint], codes[midpoint:]
                left_set, right_set = set(left), set(right)
                emit(left, [r for r in nation_subset if r["countryCode"] in left_set],
                     [r for r in item_subset if r["countryCode"] in left_set])
                emit(right, [r for r in nation_subset if r["countryCode"] in right_set],
                     [r for r in item_subset if r["countryCode"] in right_set])
                return

            if len(item_subset) > 1:
                midpoint = len(item_subset) // 2
                emit(codes, nation_subset, item_subset[:midpoint])
                emit(codes, [], item_subset[midpoint:])
                return

            raise RuntimeError(
                f"{year}년 단일 국가 데이터도 {len(encoded) / 1024 / 1024:.1f}MiB입니다. "
                "GitHub 파일 제한을 넘지 않도록 추가 압축이 필요합니다."
            )

        if country_codes:
            emit(country_codes, year_nation, year_items)
    return files

def main() -> int:
    key_value = os.getenv("CUSTOMS_API_KEY", "").strip()
    if not key_value:
        print("ERROR: GitHub Secret CUSTOMS_API_KEY가 설정되지 않았습니다.", file=sys.stderr)
        return 2
    service_key = urllib.parse.unquote(key_value)
    now = datetime.now(timezone.utc)
    old_manifest, old_nation, old_items = load_old_data()
    bootstrap_complete = bool(old_manifest.get("meta", {}).get("bootstrapComplete"))
    if bootstrap_complete:
        windows = [refresh_window(now)]
        selected_codes = [str(code).upper() for code in old_manifest.get("meta", {}).get("selectedCountryCodes", [])]
    else:
        windows = completed_year_windows(now, int(os.getenv("BOOTSTRAP_YEARS", "5")))
        current_start, current_end = refresh_window(now)
        if int(current_start[:4]) == now.year:
            windows.append((current_start, current_end))
        selected_codes = []

    print(f"수집 기간: {', '.join(f'{a}~{b}' for a, b in windows)}")
    fresh_nation: list[dict] = []
    refreshed_years = set()
    for start, end in windows:
        refreshed_years.add(start[:4])
        rows = call_nation(start, end, service_key)
        fresh_nation.extend(rows)
        print(f"국가별 API {start}~{end}: {len(rows):,}행")

    nation_rows = [row for row in old_nation if row["year"] not in refreshed_years]
    nation_rows = aggregate_nation(nation_rows + fresh_nation)

    if not selected_codes:
        scores: dict[str, int] = {}
        for row in nation_rows:
            code = row["countryCode"]
            if len(code) == 2 and code.isalpha():
                scores[code] = scores.get(code, 0) + numeric(row.get("exportUsd")) + numeric(row.get("importUsd"))
        selected_codes = [
            code for code, _ in sorted(scores.items(), key=lambda pair: (-pair[1], pair[0]))[:TOP_COUNTRIES]
        ]
    selected_set = set(selected_codes)
    if not selected_set:
        raise RuntimeError("국가별 API에서 상위 국가를 선정하지 못했습니다.")

    print(f"품목별 API 대상: 무역액 상위 {len(selected_codes)}개국")
    fresh_items: list[dict] = []
    for start, end in windows:
        year = start[:4]
        print(f"품목별 API 수집 시작: {start}~{end}, 국가 {len(selected_codes):,}개")
        for index, code in enumerate(selected_codes, start=1):
            rows = call_items(start, end, code, service_key)
            fresh_items.extend(rows)
            country_label = rows[0]["countryName"] if rows else code
            print(f"  진행: {index}/{len(selected_codes)}개 국가 | {code} ({country_label}) | {len(rows):,}행")

    item_rows = [row for row in old_items if row["year"] not in refreshed_years]
    item_rows = aggregate_items(item_rows + fresh_items)
    nation_rows = [row for row in nation_rows if row["countryCode"] and row["countryCode"].isalpha()]
    item_rows = [row for row in item_rows if row["countryCode"] in selected_set]

    files = write_year_shards(nation_rows, item_rows)
    manifest = {
        "status": "ready",
        "meta": {
            "provider": "관세청",
            "collectedAt": datetime.now(timezone.utc).isoformat(),
            "latestCompleteMonth": refresh_window(now)[1],
            "bootstrapComplete": True,
            "nationRows": len(nation_rows),
            "itemRows": len(item_rows),
            "selectedCountryCount": len(selected_codes),
            "selectedCountryCodes": selected_codes,
            "selectionMethod": f"초기 수집 기간 국가별 수출액+수입액 합계 상위 {len(selected_codes)}개국",
            "aggregation": "월별 원천 데이터를 연도·국가·HS코드 단위로 합산",
            "shardCount": len(files),
            "currency": "USD",
            "exportPriceBasis": "FOB",
            "importPriceBasis": "CIF",
            "sourceUrls": [
                "https://www.data.go.kr/data/15101612/openapi.do",
                "https://www.data.go.kr/data/15100475/openapi.do",
            ],
            "note": "산업군 통계는 공식 HS-MTI 매핑 검증 전까지 생성하지 않습니다."
        },
        "files": files
    }
    (DATA_DIR / "manifest.json").write_bytes(json_bytes(manifest))
    # Remove obsolete files created by earlier versions; retain only current manifest shards.
    keep = set(files) | {"manifest.json"}
    for path in DATA_DIR.glob("trade-data*.json"):
        if path.name not in keep:
            path.unlink(missing_ok=True)
    print(f"저장 완료: 국가별 {len(nation_rows):,}행 / 품목별 {len(item_rows):,}행")
    print(f"국가별 API 대상: 전체 / 품목별 API 대상: 상위 {len(selected_codes)}개국")
    print(f"분할 파일 수: {len(files)}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise
