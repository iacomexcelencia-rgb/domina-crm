"""Import a birthday workbook into one DOMINA account, idempotently.

Requires openpyxl and requests. It reads Supabase credentials from .env.local,
never writes the workbook, and skips contacts/deals already imported.
"""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
from datetime import date, datetime
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from openpyxl import load_workbook


def load_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def normalized_name(value: str) -> str:
    plain = unicodedata.normalize("NFKD", value)
    return " ".join(
        "".join(char for char in plain if not unicodedata.combining(char))
        .casefold()
        .split()
    )


def parse_birthday(value: object, row_number: int) -> tuple[int, int, int | None]:
    if isinstance(value, (datetime, date)):
        return value.day, value.month, value.year
    text = str(value or "").strip().replace("//", "/")
    match = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{4}))?/?", text)
    if not match:
        raise ValueError(f"Linha {row_number}: aniversario invalido: {text!r}")
    day, month = int(match.group(1)), int(match.group(2))
    year = int(match.group(3)) if match.group(3) else None
    validation_year = year or 2000
    date(validation_year, month, day)
    return day, month, year


class SupabaseRest:
    def __init__(self, url: str, service_key: str) -> None:
        self.base = f"{url.rstrip('/')}/rest/v1"
        self.headers = {
            "apikey": service_key,
            "Authorization": f"Bearer {service_key}",
            "Content-Type": "application/json",
        }

    def get(self, table: str, params: dict[str, str]) -> list[dict]:
        url = f"{self.base}/{table}?{urlencode(params)}"
        request = Request(url, headers=self.headers, method="GET")
        return self._json(request)

    def post(self, table: str, rows: list[dict]) -> list[dict]:
        if not rows:
            return []
        request = Request(
            f"{self.base}/{table}",
            headers={**self.headers, "Prefer": "return=representation"},
            data=json.dumps(rows, ensure_ascii=False).encode("utf-8"),
            method="POST",
        )
        return self._json(request)

    @staticmethod
    def _json(request: Request) -> list[dict]:
        try:
            with urlopen(request, timeout=60) as response:
                payload = response.read().decode("utf-8")
        except HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Supabase retornou HTTP {error.code}: {detail}") from error
        return json.loads(payload) if payload else []


def chunks(rows: list[dict], size: int = 100) -> list[list[dict]]:
    return [rows[index : index + size] for index in range(0, len(rows), size)]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("workbook", type=Path)
    parser.add_argument("--account-name", required=True)
    parser.add_argument("--pipeline-name", default="Funil de vendas")
    parser.add_argument("--stage-name", default="Pós-Venda")
    parser.add_argument("--sheet", default="Plan1")
    args = parser.parse_args()

    env = load_env(Path(".env.local"))
    db = SupabaseRest(
        env["NEXT_PUBLIC_SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"]
    )

    accounts = db.get(
        "accounts",
        {"select": "id,name,owner_user_id", "name": f"eq.{args.account_name}"},
    )
    if len(accounts) != 1:
        raise RuntimeError(f"Conta nao localizada de forma unica: {args.account_name}")
    account = accounts[0]

    pipelines = db.get(
        "pipelines",
        {
            "select": "id,name",
            "account_id": f"eq.{account['id']}",
            "name": f"eq.{args.pipeline_name}",
        },
    )
    if len(pipelines) != 1:
        raise RuntimeError(f"Funil nao localizado de forma unica: {args.pipeline_name}")
    pipeline = pipelines[0]

    stages = db.get(
        "pipeline_stages",
        {
            "select": "id,name,position,color",
            "pipeline_id": f"eq.{pipeline['id']}",
            "order": "position.asc",
        },
    )
    stage = next(
        (item for item in stages if item["name"].casefold() == args.stage_name.casefold()),
        None,
    )
    created_stage = False
    if stage is None:
        [stage] = db.post(
            "pipeline_stages",
            [
                {
                    "pipeline_id": pipeline["id"],
                    "name": args.stage_name,
                    "position": max((item["position"] for item in stages), default=-1) + 1,
                    "color": "#0ea5e9",
                }
            ],
        )
        created_stage = True

    workbook = load_workbook(args.workbook, read_only=True, data_only=True)
    sheet = workbook[args.sheet]
    source: list[dict] = []
    for row_number, (raw_name, raw_birthday) in enumerate(
        sheet.iter_rows(min_row=2, max_col=2, values_only=True), start=2
    ):
        name = str(raw_name or "").strip()
        if not name:
            raise ValueError(f"Linha {row_number}: nome vazio")
        day, month, year = parse_birthday(raw_birthday, row_number)
        source.append(
            {
                "name": name,
                "birthday_day": day,
                "birthday_month": month,
                "birthday_year": year,
            }
        )

    existing = db.get(
        "contacts",
        {
            "select": "id,name,birthday_day,birthday_month,birthday_year",
            "account_id": f"eq.{account['id']}",
        },
    )
    existing_keys = {
        (
            normalized_name(item.get("name") or ""),
            item.get("birthday_day"),
            item.get("birthday_month"),
            item.get("birthday_year"),
        )
        for item in existing
    }

    new_contacts = []
    for item in source:
        key = (
            normalized_name(item["name"]),
            item["birthday_day"],
            item["birthday_month"],
            item["birthday_year"],
        )
        if key in existing_keys:
            continue
        existing_keys.add(key)
        new_contacts.append(
            {
                **item,
                "phone": "",
                "user_id": account["owner_user_id"],
                "account_id": account["id"],
            }
        )

    inserted_contacts: list[dict] = []
    for batch in chunks(new_contacts):
        inserted_contacts.extend(db.post("contacts", batch))

    all_contacts = db.get(
        "contacts",
        {
            "select": "id,name,birthday_day,birthday_month,birthday_year",
            "account_id": f"eq.{account['id']}",
        },
    )
    contact_by_key = {
        (
            normalized_name(item.get("name") or ""),
            item.get("birthday_day"),
            item.get("birthday_month"),
            item.get("birthday_year"),
        ): item["id"]
        for item in all_contacts
    }
    contact_ids = [
        contact_by_key[
            (
                normalized_name(item["name"]),
                item["birthday_day"],
                item["birthday_month"],
                item["birthday_year"],
            )
        ]
        for item in source
    ]

    existing_deals = db.get(
        "deals",
        {
            "select": "contact_id",
            "account_id": f"eq.{account['id']}",
            "pipeline_id": f"eq.{pipeline['id']}",
            "stage_id": f"eq.{stage['id']}",
        },
    )
    deal_contact_ids = {item["contact_id"] for item in existing_deals}
    deals = [
        {
            "user_id": account["owner_user_id"],
            "account_id": account["id"],
            "pipeline_id": pipeline["id"],
            "stage_id": stage["id"],
            "contact_id": contact_id,
            "title": next(
                item["name"]
                for item in source
                if contact_by_key[
                    (
                        normalized_name(item["name"]),
                        item["birthday_day"],
                        item["birthday_month"],
                        item["birthday_year"],
                    )
                ]
                == contact_id
            ),
            "value": 0,
            "currency": "BRL",
            "status": "open",
        }
        for contact_id in contact_ids
        if contact_id not in deal_contact_ids
    ]
    inserted_deals: list[dict] = []
    for batch in chunks(deals):
        inserted_deals.extend(db.post("deals", batch))

    print(
        json.dumps(
            {
                "account": account["name"],
                "pipeline": pipeline["name"],
                "stage": stage["name"],
                "stage_created": created_stage,
                "source_rows": len(source),
                "contacts_inserted": len(inserted_contacts),
                "contacts_total_for_source": len(contact_ids),
                "deals_inserted": len(inserted_deals),
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
