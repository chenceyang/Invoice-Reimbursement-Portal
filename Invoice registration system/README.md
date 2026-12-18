# 发票登记系统

项目已经拆分为独立的 Flask 后端和 Vue 3 前端：

- 后端：Flask + MySQL，负责登录会话、数据库、OCR、附件、审核、核销和 Excel 导出。
- 前端：Vue 3 + Vite，负责全部页面和交互，通过开发代理访问 Flask。

## 环境要求

- Windows 10/11
- Python 3.10 或兼容版本
- MySQL 8.0+
- Node.js 18+

## 团队审核与财务导入

已有数据库请先运行以下升级命令。升级会增加团队配置表和核准金额标记，保留原有发票和核销记录。

```powershell
.\.venv_paddle\Scripts\python.exe .\database\upgrade.py
```

1. 管理员在「配置项 → 团队审核与财务导入」设置必填字段、允许的购买方税号和各票种的单张限额。
2. 「财务核销 → 待复核清单」自动汇总触发规则的待审核发票，可下载 Excel。所有发票仍由财务审批。有异常的发票要通过时，须填写财务复核说明。
3. 在配置页设置财务系统要求的工作表名、列名与顺序，并可下载空模板。发票号码和待核销金额为必需字段。待审核、驳回、已核销和无剩余金额的票据不会出现在财务导入表中。
4. 审核通过明细分别显示票面和核准金额。财务导入金额等于核准金额减去已核销金额。下载表格不会登记核销，将文件导入财务系统时请按发票号码校验重复记录。

自定义模板是单工作表的 `.xlsx`。正式使用前，在目标财务系统的测试账套导入一次，确认列名、金额和日期格式符合要求。

## 首次安装

### 后端

在项目根目录执行：

```powershell
py -m venv .venv_paddle
.\.venv_paddle\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```

在 `.env` 中填写数据库密码。新数据库执行 `database/schema.sql`；已有数据库升级执行：

```powershell
.\.venv_paddle\Scripts\python.exe .\database\upgrade.py
```

### 前端

进入 `frontend` 目录并安装依赖：

```powershell
cd .\frontend
npm install
```

## 开发启动

开发时需要两个终端窗口。

终端一，在项目根目录启动后端：

```powershell
.\.venv_paddle\Scripts\python.exe .\run.py
```

终端二，在 `frontend` 目录启动前端：

```powershell
cd .\frontend
npm run dev
```

浏览器访问 <http://127.0.0.1:5173>。`5000` 端口是后端服务地址，不再作为日常前端入口。

## 前端构建

```powershell
cd .\frontend
npm run build
```

构建结果位于 `frontend/dist`。部署时应由静态网站服务托管该目录，并把以下请求转发到 Flask：

- `/api`
- `/auth/api`
- `/invoice/api`
- `/admin/api`
- `/uploads`
- `/backend`，转发时去掉 `/backend` 前缀

## 项目结构

- `frontend/`：独立 Vue 3/Vite 前端项目
- `frontend/src/app.js`：Vue 页面、组件和前端路由
- `frontend/src/style.css`：前端样式
- `app/`：Flask 后端业务代码
- `database/schema.sql`：完整数据库结构
- `database/upgrade.py`：已有数据库升级程序
- `requirements.txt`：Python 后端依赖
- `.env.example`：后端环境变量示例
