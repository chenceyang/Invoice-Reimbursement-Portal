"""Integration checks against a disposable MySQL 8 server."""

import copy
import io
import os
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import pymysql
from openpyxl import load_workbook
from werkzeug.security import generate_password_hash

import app
from database import upgrade


@unittest.skipUnless(os.environ.get("INVOICE_TEST_MYSQL_PORT"), "Set the disposable MySQL port")
class TeamWorkflowTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.connection_options = {
            "host": "127.0.0.1",
            "port": int(os.environ["INVOICE_TEST_MYSQL_PORT"]),
            "user": os.environ.get("INVOICE_TEST_MYSQL_USER", "root"),
            "password": os.environ["INVOICE_TEST_MYSQL_PASSWORD"],
            "charset": "utf8mb4",
            "autocommit": True,
        }
        cls.database = f"invoice_test_{uuid4().hex}"
        root = Path(__file__).resolve().parents[1]
        schema = (root / "database" / "schema.sql").read_text(encoding="utf-8")
        schema = schema.replace("`invoice_system`", f"`{cls.database}`")
        with pymysql.connect(**cls.connection_options) as connection:
            with connection.cursor() as cursor:
                for statement in schema.split(";"):
                    if statement.strip():
                        cursor.execute(statement)
        cls.addClassCleanup(cls.drop_database)
        cls.scratch = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.scratch.cleanup)
        with patch.object(app, "warm_ocr_async"), patch.object(app.os, "makedirs"):
            cls.web = app.create_app()
        scratch = Path(cls.scratch.name)
        cls.web.config.update(
            TESTING=True,
            SECRET_KEY="test-only",
            DB_HOST="127.0.0.1",
            DB_PORT=cls.connection_options["port"],
            DB_USER=cls.connection_options["user"],
            DB_PASSWORD=cls.connection_options["password"],
            DB_NAME=cls.database,
            UPLOAD_FOLDER=str(scratch),
            EXPORT_FOLDER=str(scratch),
            EXCEL_EXPORT_PATH=str(scratch / "register.xlsx"),
        )
        cls.password = "test-only-invoice-password"
        employee_hash = generate_password_hash(cls.password)
        with cls.connect() as connection:
            with connection.cursor() as cursor:
                cursor.executemany(
                    "INSERT INTO users (employee_no, name, password, role) VALUES (%s,%s,%s,%s)",
                    [("ADMIN", "财务测试", employee_hash, "admin"), ("001", "测试员工", employee_hash, "employee")],
                )
                cursor.execute("SELECT id FROM users WHERE employee_no='001'")
                cls.employee_id = cursor.fetchone()[0]
                cursor.execute("SELECT id FROM invoice_types WHERE type_name='出租车发票'")
                cls.type_id = cursor.fetchone()[0]
                cursor.execute("SELECT id FROM reimburse_items ORDER BY id LIMIT 1")
                cls.item_id = cursor.fetchone()[0]

    @classmethod
    def connect(cls):
        return pymysql.connect(database=cls.database, **cls.connection_options)

    @classmethod
    def drop_database(cls):
        with pymysql.connect(**cls.connection_options) as connection:
            with connection.cursor() as cursor:
                cursor.execute(f"DROP DATABASE IF EXISTS `{cls.database}`")

    def setUp(self):
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DELETE FROM reimbursement_logs")
                cursor.execute("DELETE FROM invoices")
                cursor.execute("DELETE FROM team_workflow_settings")
                cursor.execute("UPDATE users SET total_quota=0, used_quota=0")
        self.admin = self.web.test_client()
        self.employee = self.web.test_client()
        for client, number in ((self.admin, "ADMIN"), (self.employee, "001")):
            response = client.post("/auth/login", data={"employee_no": number, "password": self.password})
            self.assertEqual(response.status_code, 302)

    def settings(self):
        return self.admin.get("/admin/api/workflow-settings").get_json()["settings"]

    def save(self, settings):
        return self.admin.put("/admin/api/workflow-settings", json=settings)

    def register(self, number, amount, tax_number, project, attachment=""):
        response = self.employee.post("/invoice/create", data={
            "invoice_no": number,
            "invoice_date": date.today().isoformat(),
            "invoice_type_id": self.type_id,
            "amount": amount,
            "buyer_name": "测试单位",
            "buyer_tax_no": tax_number,
            "seller_name": "测试供应商",
            "project_name": project,
            "file_path": attachment,
        })
        self.assertEqual(response.status_code, 302)
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT id FROM invoices WHERE invoice_no=%s", (number,))
                return cursor.fetchone()[0]

    def invoices(self):
        response = self.admin.get(f"/admin/api/employee/{self.employee_id}")
        self.assertEqual(response.status_code, 200)
        return {invoice["invoice_no"]: invoice for invoice in response.get_json()["invoices"]}

    def approve(self, amounts, note=""):
        response = self.admin.post(f"/admin/employee/{self.employee_id}", data={
            "action": "approve",
            "invoice_ids": [str(invoice_id) for invoice_id in amounts],
            "finance_comment": note,
            **{f"approved_amount_{invoice_id}": amount for invoice_id, amount in amounts.items()},
        })
        self.assertEqual(response.status_code, 302)

    def workbook(self, endpoint):
        with self.admin.get(endpoint) as response:
            self.assertEqual(response.status_code, 200)
            return load_workbook(io.BytesIO(response.data), read_only=True)

    def test_configuration_access_validation_and_migration(self):
        anonymous = self.web.test_client()
        self.assertEqual(anonymous.get("/admin/api/review-queue").status_code, 401)
        self.assertEqual(self.employee.get("/admin/api/finance-import/export").status_code, 403)
        self.assertEqual(self.employee.put("/admin/api/workflow-settings", json={}).status_code, 403)
        self.assertFalse(self.admin.get("/admin/api/review-queue").get_json()["policy_configured"])

        original = self.settings()
        malformed = copy.deepcopy(original)
        malformed["policy"]["max_amounts"] = {str(self.type_id): "NaN"}
        self.assertEqual(self.save(malformed).status_code, 400)
        malformed = copy.deepcopy(original)
        malformed["template"]["columns"] = [{"field": "invoice_no", "label": "发票号"}]
        self.assertEqual(self.save(malformed).status_code, 400)
        self.assertEqual(self.settings(), original)

        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute("DROP TABLE team_workflow_settings")
                cursor.execute("ALTER TABLE invoices DROP COLUMN approved_amount_recorded")
        with patch.dict(os.environ, {
            "DB_HOST": "127.0.0.1",
            "DB_PORT": str(self.connection_options["port"]),
            "DB_USER": self.connection_options["user"],
            "DB_PASSWORD": self.connection_options["password"],
            "DB_NAME": self.database,
        }):
            upgrade.main()
            upgrade.main()
        self.assertEqual(self.settings(), original)

    def test_legacy_approval_keeps_its_existing_amount(self):
        legacy = self.register("000010", "65.00", "TAX123", "旧项目")
        with self.connect() as connection:
            with connection.cursor() as cursor:
                cursor.execute("UPDATE invoices SET status='Approved' WHERE id=%s", (legacy,))
        export = self.workbook("/admin/api/finance-import/export")
        headers, row = tuple(export.active.values)
        self.assertEqual(row[headers.index("核准金额")], 65)
        self.assertEqual(row[headers.index("待核销金额")], 65)
        export.close()

    def test_rules_review_and_finance_workbooks(self):
        settings = self.settings()
        settings["policy"] = {
            "required_fields": ["project_name", "file_path"],
            "buyer_tax_numbers": ["  tax123  "],
            "max_amounts": {str(self.type_id): "100.00"},
        }
        settings["template"] = {
            "sheet_name": "目标账套",
            "columns": [
                {"field": "employee_no", "label": "员工编码"},
                {"field": "invoice_no", "label": "单据编号"},
                {"field": "approved_amount", "label": "审核额"},
                {"field": "remaining_amount", "label": "本次导入金额"},
                {"field": "finance_comment", "label": "备注"},
            ],
        }
        self.assertEqual(self.save(settings).status_code, 200)
        (Path(self.scratch.name) / "fixture.pdf").write_bytes(b"test attachment")
        good = self.register("000001", "100.00", "TAX123", "项目甲", "fixture.pdf")
        flagged = self.register("000002", "120.00", "OTHER", "", "missing.pdf")
        zero = self.register("000003", "99.00", "TAX123", "项目乙", "fixture.pdf")
        pending = self.admin.get("/admin/api/review-queue").get_json()
        self.assertEqual((pending["pending_count"], pending["exception_count"]), (3, 1))
        self.assertEqual(pending["items"][0]["invoice_no"], "000002")
        self.assertCountEqual(pending["items"][0]["reasons"], [
            "缺少项目名称", "缺少发票附件", "购买方税号不在团队允许名单",
            "票面金额超过该发票类型单张限额（100.00 元）",
        ])
        self.assertEqual(len(self.invoices()["000002"]["review_reasons"]), 4)
        queue_sheet = self.workbook("/admin/api/review-queue?format=xlsx")
        queue_headers, exception_row = tuple(queue_sheet.active.values)
        self.assertEqual(exception_row[queue_headers.index("发票号码")], "000002")
        self.assertIn("缺少项目名称", exception_row[queue_headers.index("待复核原因")])
        queue_sheet.close()
        self.approve({good: "80.00", flagged: "90.00"})
        self.assertEqual(self.invoices()["000001"]["status"], "Pending")
        self.assertEqual(self.invoices()["000002"]["status"], "Pending")

        self.approve({good: "80.00", zero: "0"})
        self.approve({flagged: "90.00"}, "=需人工复核")
        self.assertEqual(self.admin.get("/admin/api/review-queue").get_json()["exception_count"], 0)
        report = self.workbook("/admin/reimburse/export")
        report_header, *report_rows = list(report.active.values)
        first = next(row for row in report_rows if row[report_header.index("发票号")] == "000001")
        self.assertEqual((first[report_header.index("金额")], first[report_header.index("核准金额")]), (100, 80))
        formula_like_note = next(row for row in report.active.iter_rows(min_row=2)
                                 if row[report_header.index("发票号")].value == "000002")
        self.assertEqual(formula_like_note[report_header.index("财务备注")].data_type, "s")
        report.close()

        for invoice_id, amount in ((good, "30.00"), (flagged, "90.00"), (zero, "1.00")):
            response = self.admin.post("/admin/reimburse", data={
                "action": "reimburse", "invoice_id": invoice_id, "reimburse_item_id": self.item_id,
                "amount": amount,
            })
            self.assertEqual(response.status_code, 302)
        self.approve({good: "20.00"})
        self.assertEqual(self.invoices()["000001"]["approved_amount"], 80)
        self.assertEqual(self.invoices()["000002"]["status"], "Reimbursed")
        self.assertEqual(self.invoices()["000003"]["approved_amount"], 0)

        empty = self.workbook("/admin/api/finance-import/template")
        exported = self.workbook("/admin/api/finance-import/export")
        self.assertEqual(exported.active.title, "目标账套")
        expected_headers = ("员工编码", "单据编号", "审核额", "本次导入金额", "备注")
        self.assertEqual(tuple(empty.active.values), (expected_headers,))
        self.assertEqual(tuple(exported.active.values), (expected_headers, ("001", "000001", 80, 50, None)))
        empty.close()
        exported.close()
