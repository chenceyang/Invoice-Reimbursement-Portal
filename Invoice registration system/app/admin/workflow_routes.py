import json
from datetime import date

from flask import Blueprint, current_app, request, send_file

from ..db import get_db
from ..excel_service import finance_import_workbook
from ..utils import admin_required, json_response, login_required
from ..workflow import FINANCE_FIELDS, REVIEW_FIELDS, approved_amount_sql, load_settings, review_reasons, validate_settings


workflow_bp = Blueprint("workflow", __name__, url_prefix="/admin/api")
QUEUE_PAGE_SIZE = 25


@workflow_bp.route("/workflow-settings", methods=["GET", "PUT"])
@login_required
@admin_required
def workflow_settings():
    db = get_db()
    with db.cursor() as cursor:
        cursor.execute("SELECT id, type_name, is_active FROM invoice_types ORDER BY is_active DESC, type_name")
        types = cursor.fetchall()
        if request.method == "PUT":
            try:
                settings = validate_settings(
                    request.get_json(silent=True), {str(row["id"]) for row in types}
                )
            except ValueError as error:
                return json_response({"message": str(error)}, 400)
            encoded = json.dumps(settings, ensure_ascii=False)
            cursor.execute("""
                INSERT INTO team_workflow_settings (id, settings) VALUES (1, %s)
                ON DUPLICATE KEY UPDATE settings=%s
            """, (encoded, encoded))
            db.commit()
        else:
            settings = load_settings(cursor)
    return json_response({
        "settings": settings,
        "invoice_types": types,
        "review_fields": REVIEW_FIELDS,
        "finance_fields": FINANCE_FIELDS,
    })


@workflow_bp.route("/review-queue")
@login_required
@admin_required
def review_queue():
    page = max(1, request.args.get("page", 1, type=int))
    with get_db().cursor() as cursor:
        policy = load_settings(cursor)["policy"]
        cursor.execute("""
            SELECT i.id, i.user_id, i.invoice_type_id, i.invoice_no, i.invoice_date,
                   i.amount, i.buyer_name, i.buyer_tax_no, i.seller_name,
                   i.project_name, i.file_path, u.name AS employee_name, u.employee_no,
                   it.type_name
            FROM invoices i
            JOIN users u ON u.id=i.user_id
            JOIN invoice_types it ON it.id=i.invoice_type_id
            WHERE i.status='Pending'
            ORDER BY i.id DESC
        """)
        pending = cursor.fetchall()
    exceptions = []
    upload_folder = current_app.config["UPLOAD_FOLDER"]
    for row in pending:
        reasons = review_reasons(row, policy, upload_folder)
        if reasons:
            exceptions.append({
                **{key: row[key] for key in (
                    "id", "user_id", "invoice_no", "invoice_date", "amount",
                    "employee_name", "employee_no", "type_name",
                )},
                "reasons": reasons,
            })
    if request.args.get("format") == "xlsx":
        columns = {
            "invoice_no": "发票号码", "employee_no": "工号", "employee_name": "员工",
            "invoice_date": "开票日期", "type_name": "发票类型", "amount": "票面金额",
            "reasons": "待复核原因",
        }
        template = {
            "sheet_name": "待复核清单",
            "columns": [{"field": field, "label": label} for field, label in columns.items()],
        }
        rows = ({**row, "reasons": "；".join(row["reasons"])} for row in exceptions)
        return download_workbook(template, rows, f"review-queue-{date.today():%Y%m%d}.xlsx")
    pages = max(1, (len(exceptions) + QUEUE_PAGE_SIZE - 1) // QUEUE_PAGE_SIZE)
    page = min(page, pages)
    offset = (page - 1) * QUEUE_PAGE_SIZE
    return json_response({
        "items": exceptions[offset:offset + QUEUE_PAGE_SIZE],
        "page": page,
        "pages": pages,
        "exception_count": len(exceptions),
        "pending_count": len(pending),
        "policy_configured": any(policy.values()),
    })


@workflow_bp.route("/finance-import/template", defaults={"empty": True})
@workflow_bp.route("/finance-import/export", defaults={"empty": False})
@login_required
@admin_required
def finance_import(empty):
    rows = []
    with get_db().cursor() as cursor:
        template = load_settings(cursor)["template"]
        if not empty:
            approval = approved_amount_sql("i")
            cursor.execute(f"""
                SELECT i.invoice_no, i.invoice_date, i.project_name, i.buyer_name, i.buyer_tax_no,
                       i.seller_name, i.seller_tax_no, i.amount, {approval} AS approved_amount, i.finance_comment,
                       u.employee_no, u.name AS employee_name, it.type_name,
                       COALESCE(rl.reimbursed_amount, 0) AS reimbursed_amount,
                       ({approval}) - COALESCE(rl.reimbursed_amount, 0) AS remaining_amount
                FROM invoices i
                JOIN users u ON u.id=i.user_id
                JOIN invoice_types it ON it.id=i.invoice_type_id
                LEFT JOIN (
                    SELECT invoice_id, SUM(amount) AS reimbursed_amount
                    FROM reimbursement_logs
                    GROUP BY invoice_id
                ) rl ON rl.invoice_id=i.id
                WHERE i.status='Approved'
                  AND ({approval}) > COALESCE(rl.reimbursed_amount, 0)
                ORDER BY i.id ASC
            """)
            rows = cursor.fetchall()
    filename = "finance-import-template.xlsx" if empty else f"finance-import-{date.today():%Y%m%d}.xlsx"
    return download_workbook(template, rows, filename)


def download_workbook(template, rows, filename):
    response = send_file(
        finance_import_workbook(template, rows),
        download_name=filename,
        as_attachment=True,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        max_age=0,
    )
    response.cache_control.no_store = True
    return response
