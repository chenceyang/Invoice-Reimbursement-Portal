"""Validation and evaluation for team review and finance mappings."""

import json
import re
from decimal import Decimal, InvalidOperation
from pathlib import Path


REVIEW_FIELDS = {
    "buyer_name": "购买方名称",
    "buyer_tax_no": "购买方税号",
    "seller_name": "销售方名称",
    "project_name": "项目名称",
    "file_path": "发票附件",
}
FINANCE_FIELDS = {
    "invoice_no": "发票号码",
    "employee_no": "工号",
    "employee_name": "员工",
    "invoice_date": "开票日期",
    "type_name": "发票类型",
    "project_name": "项目名称",
    "buyer_name": "购买方名称",
    "buyer_tax_no": "购买方税号",
    "seller_name": "销售方名称",
    "seller_tax_no": "销售方税号",
    "amount": "票面金额",
    "approved_amount": "核准金额",
    "reimbursed_amount": "已核销金额",
    "remaining_amount": "待核销金额",
    "finance_comment": "财务备注",
}
DEFAULT_FINANCE_COLUMNS = (
    "invoice_no", "employee_no", "employee_name", "invoice_date", "project_name",
    "approved_amount", "reimbursed_amount", "remaining_amount",
)


def default_settings():
    return {
        "policy": {"required_fields": [], "buyer_tax_numbers": [], "max_amounts": {}},
        "template": {
            "sheet_name": "财务导入",
            "columns": [
                {"field": field, "label": FINANCE_FIELDS[field]}
                for field in DEFAULT_FINANCE_COLUMNS
            ],
        },
    }


def load_settings(cursor):
    cursor.execute("SELECT settings FROM team_workflow_settings WHERE id=1")
    row = cursor.fetchone()
    return json.loads(row["settings"]) if row else default_settings()


def approved_amount_sql(alias=""):
    # Historical rows used zero as a fallback to the face amount.
    prefix = f"{alias}." if alias else ""
    return (
        f"CASE WHEN {prefix}approved_amount_recorded=0 AND {prefix}approved_amount=0 "
        f"THEN {prefix}amount ELSE {prefix}approved_amount END"
    )


def effective_approved_amount(invoice):
    if not invoice["approved_amount_recorded"] and not invoice["approved_amount"]:
        return invoice["amount"]
    return invoice["approved_amount"]


def normalize_tax_number(value):
    return "".join((value or "").split()).upper()


def validate_settings(payload, allowed_type_ids):
    if not isinstance(payload, dict):
        raise ValueError("请提交团队规则和导入模板。")
    policy = payload.get("policy")
    template = payload.get("template")
    if not isinstance(policy, dict) or not isinstance(template, dict):
        raise ValueError("请提交团队规则和导入模板。")

    required = policy.get("required_fields")
    if not isinstance(required, list) or any(
        not isinstance(field, str) or field not in REVIEW_FIELDS for field in required
    ):
        raise ValueError("请选择有效的必填字段。")
    tax_values = policy.get("buyer_tax_numbers")
    if not isinstance(tax_values, list) or len(tax_values) > 100:
        raise ValueError("允许的购买方税号最多填写 100 条。")
    if any(
        not isinstance(value, str)
        or not re.fullmatch(r"[A-Z0-9]{1,50}", normalize_tax_number(value))
        for value in tax_values
    ):
        raise ValueError("购买方税号须为 1 至 50 个字母或数字。")
    limits = policy.get("max_amounts")
    if not isinstance(limits, dict) or not limits.keys() <= allowed_type_ids:
        raise ValueError("请选择有效的发票类型设置限额。")
    normalized_limits = {}
    for type_id, value in limits.items():
        try:
            limit = Decimal(str(value))
            if not limit.is_finite() or not 0 <= limit <= Decimal("9999999999.99"):
                raise InvalidOperation
            if limit != limit.quantize(Decimal("0.01")):
                raise InvalidOperation
        except InvalidOperation:
            raise ValueError("单张发票限额须为非负金额，最多两位小数。") from None
        normalized_limits[type_id] = format(limit, ".2f")

    sheet_name = template.get("sheet_name")
    if not isinstance(sheet_name, str) or not re.fullmatch(
        r"[^\[\]:*?/\\\x00-\x1f]{1,31}", sheet_name.strip()
    ) or sheet_name.strip().startswith("'") or sheet_name.strip().endswith("'"):
        raise ValueError("工作表名称须为 1 至 31 个有效字符。")
    columns = template.get("columns")
    if not isinstance(columns, list) or not 2 <= len(columns) <= len(FINANCE_FIELDS):
        raise ValueError("请选择有效的导入列。")
    mapped = {}
    for column in columns:
        if not isinstance(column, dict):
            raise ValueError("请选择有效的导入列。")
        field, label = column.get("field"), column.get("label")
        if not isinstance(field, str) or field not in FINANCE_FIELDS or field in mapped:
            raise ValueError("每个导入字段只能使用一次。")
        if not isinstance(label, str) or not re.fullmatch(r"[^\x00-\x1f]{1,100}", label.strip()):
            raise ValueError("导入列名须为 1 至 100 个有效字符。")
        mapped[field] = label.strip()
    if len(set(mapped.values())) != len(mapped):
        raise ValueError("导入列名不能重复。")
    if not {"invoice_no", "remaining_amount"} <= mapped.keys():
        raise ValueError("导入模板必须包含发票号码和待核销金额。")

    return {
        "policy": {
            "required_fields": list(dict.fromkeys(required)),
            "buyer_tax_numbers": list(dict.fromkeys(map(normalize_tax_number, tax_values))),
            "max_amounts": normalized_limits,
        },
        "template": {
            "sheet_name": sheet_name.strip(),
            "columns": [{"field": field, "label": label} for field, label in mapped.items()],
        },
    }


def review_reasons(invoice, policy, upload_folder):
    reasons = []
    for field in policy["required_fields"]:
        value = str(invoice.get(field) or "").strip()
        if field == "file_path" and value:
            folder = Path(upload_folder).resolve()
            filename = value.replace("\\", "/").rsplit("/", 1)[-1]
            if not re.fullmatch(r'[^<>:"/\\|?*\x00-\x1f]+', filename):
                value = ""
            else:
                attachment = (folder / filename).resolve()
                if attachment.parent != folder or not attachment.is_file():
                    value = ""
        if not value:
            reasons.append(f"缺少{REVIEW_FIELDS[field]}")
    tax_numbers = policy["buyer_tax_numbers"]
    tax_number = normalize_tax_number(invoice.get("buyer_tax_no"))
    if tax_numbers and tax_number not in tax_numbers:
        if tax_number:
            reasons.append("购买方税号不在团队允许名单")
        elif "buyer_tax_no" not in policy["required_fields"]:
            reasons.append("缺少购买方税号")
    limit = policy["max_amounts"].get(str(invoice["invoice_type_id"]))
    if limit is not None and Decimal(str(invoice["amount"])) > Decimal(limit):
        reasons.append(f"票面金额超过该发票类型单张限额（{limit} 元）")
    return reasons
