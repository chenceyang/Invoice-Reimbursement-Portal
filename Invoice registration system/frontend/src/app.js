import { createApp } from "vue/dist/vue.esm-bundler.js";
import "./style.css";

const money = value => Number(value || 0).toLocaleString("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const statusLabel = status => ({
  Pending: "待审核",
  Approved: "待核销",
  Rejected: "核销未通过",
  Reimbursed: "已核销"
})[status] || status || "";

const roleLabel = role => ({ admin: "管理员", employee: "员工" })[role] || role || "";

function queryString(values) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== "" && value !== null && value !== undefined) params.set(key, value);
  });
  const text = params.toString();
  return text ? `?${text}` : "";
}

async function getJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { Accept: "application/json", ...options.headers }
  });
  let data = {};
  try { data = await response.json(); } catch (_) { data = {}; }
  if (response.status === 401) {
    window.history.replaceState({}, "", "/auth/login");
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  if (!response.ok) throw new Error(data.message || "请求失败，请稍后重试。");
  return data;
}

const Loadable = {
  data() { return { loading: true, error: "" }; },
  methods: {
    async loadSafely(loader) {
      this.loading = true;
      this.error = "";
      try { await loader(); } catch (error) { this.error = error.message; }
      finally { this.loading = false; }
    }
  }
};

const LoginPage = {
  data: () => ({ employeeNo: "", password: "", submitting: false }),
  methods: {
    async login() {
      this.submitting = true;
      const form = new FormData();
      form.set("employee_no", this.employeeNo);
      form.set("password", this.password);
      const target = await this.$root.submitForm("/backend/auth/login", form);
      this.submitting = false;
      this.password = "";
      if (target) this.$root.navigate(target, true);
    }
  },
  template: `
    <div class="card auth-card">
      <h1>登录</h1>
      <form class="form-grid" @submit.prevent="login">
        <label for="employee_no">工号</label>
        <input id="employee_no" v-model.trim="employeeNo" autocomplete="username" required>
        <label for="password">密码</label>
        <input id="password" v-model="password" type="password" autocomplete="current-password" required>
        <button class="btn primary" :disabled="submitting">{{ submitting ? '登录中…' : '登录' }}</button>
      </form>
    </div>`
};

const HomePage = {
  mixins: [Loadable],
  data: () => ({ data: null }),
  mounted() { this.loadSafely(async () => { this.data = await getJson(`/api/home${location.search}`); }); },
  methods: {
    money, statusLabel,
    page(number) { this.$root.navigate(`/${queryString({ recent_page: number })}`); }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div>
    <div v-else-if="error" class="card error-card">{{ error }}</div>
    <template v-else>
      <h1>欢迎，{{ $root.user.name }}</h1>
      <div class="stats">
        <div class="stat-card"><div class="label">总额度</div><div class="value">{{ money(data.quota_total) }}</div></div>
        <div class="stat-card"><div class="label">已使用额度</div><div class="value">{{ money(data.quota_used) }}</div></div>
        <div class="stat-card"><div class="label">剩余额度</div><div class="value">{{ money(data.quota_remaining) }}</div></div>
        <div class="stat-card"><div class="label">我的发票数量</div><div class="value">{{ data.my_invoice_count }}</div></div>
        <div v-if="$root.isAdmin" class="stat-card accent"><div class="label">待处理发票</div><div class="value">{{ data.admin_pending_count }}</div></div>
      </div>
      <div class="actions">
        <a class="btn primary" href="/invoice/create" @click.prevent="$root.navigate('/invoice/create')">登记发票</a>
        <a class="btn" href="/invoice/my" @click.prevent="$root.navigate('/invoice/my')">我的发票</a>
        <a class="btn" href="/invoice/records" @click.prevent="$root.navigate('/invoice/records')">我的消费记录</a>
        <a v-if="$root.isAdmin" class="btn danger" href="/admin/reimburse" @click.prevent="$root.navigate('/admin/reimburse')">核销</a>
        <a v-if="$root.isAdmin" class="btn" href="/admin/consumption" @click.prevent="$root.navigate('/admin/consumption')">消费记录</a>
      </div>
      <div class="card">
        <h2>最近发票</h2>
        <table class="table">
          <thead><tr><th>发票号</th><th>项目</th><th>金额</th><th>类型</th><th>状态</th><th>提交时间</th></tr></thead>
          <tbody>
            <tr v-for="row in data.recent_invoices" :key="row.id">
              <td>{{ row.invoice_no }}</td><td>{{ row.project_name || '-' }}</td><td>{{ money(row.amount) }}</td>
              <td>{{ row.type_name }}</td><td><span class="badge" :class="row.status.toLowerCase()">{{ statusLabel(row.status) }}</span></td><td>{{ row.created_at }}</td>
            </tr>
            <tr v-if="!data.recent_invoices.length"><td colspan="6" class="muted">暂无发票记录</td></tr>
          </tbody>
        </table>
        <div class="table-summary">
          <span class="muted">共 {{ data.recent_total }} 条数据</span>
          <div class="pagination">
            <button class="btn small" :disabled="data.recent_page <= 1" @click="page(data.recent_page - 1)">上一页</button>
            <span class="muted">第 {{ data.recent_page }} / {{ data.recent_total_pages || 1 }} 页</span>
            <button class="btn small" :disabled="!data.recent_total_pages || data.recent_page >= data.recent_total_pages" @click="page(data.recent_page + 1)">下一页</button>
          </div>
        </div>
      </div>
    </template>`
};

const InvoiceCreatePage = {
  mixins: [Loadable],
  data: () => ({
    invoiceTypes: [], form: {}, uploading: false, dragging: false, uploadStatus: "", previewUrl: "", previewIsPdf: false
  }),
  mounted() {
    this.loadSafely(async () => {
      const data = await getJson("/invoice/api/create");
      this.invoiceTypes = data.invoice_types;
      this.form = data.ocr;
    });
  },
  methods: {
    selectFile(event) { const file = event.target.files[0]; if (file) this.upload(file); },
    dropFile(event) { this.dragging = false; const file = event.dataTransfer.files[0]; if (file) this.upload(file); },
    async upload(file) {
      if (this.uploading) return;
      this.previewIsPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      if (this.previewUrl.startsWith("blob:")) URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = URL.createObjectURL(file);
      this.uploading = true;
      this.uploadStatus = `正在上传并识别：${file.name}`;
      const body = new FormData();
      body.set("action", "upload");
      body.set("invoice_file", file);
      try {
        const response = await fetch("/backend/invoice/api/create/upload", { method: "POST", body, headers: { Accept: "application/json" } });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "识别失败。");
        this.form = data.ocr;
        this.previewUrl = `/uploads/${encodeURIComponent(data.ocr.file_path)}`;
        this.previewIsPdf = String(data.ocr.pdf_filename || "").toLowerCase().endsWith(".pdf");
        this.uploadStatus = data.message;
      } catch (error) {
        this.uploadStatus = error.message;
        window.alert(error.message);
      } finally { this.uploading = false; }
    },
    async submit() {
      const body = new FormData();
      body.set("action", "submit");
      Object.entries(this.form).forEach(([key, value]) => body.set(key, value ?? ""));
      const target = await this.$root.submitForm("/backend/invoice/create", body);
      if (target) this.$root.navigate(target);
    }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div>
    <div v-else-if="error" class="card error-card">{{ error }}</div>
    <template v-else>
      <div class="invoice-create-heading"><div><h1>登记发票</h1><p>上传发票后自动识别，请在右侧核对信息并提交。</p></div></div>
      <div class="invoice-create-layout">
        <section class="card invoice-upload-panel">
          <div class="invoice-panel-header"><div><h2>上传发票</h2><p>支持 PDF、PNG、JPG、JPEG，文件大小不超过 20 MB</p></div></div>
          <form @submit.prevent>
            <input ref="fileInput" id="invoiceFileInput" class="invoice-file-input" type="file" accept=".pdf,.png,.jpg,.jpeg" @change="selectFile">
            <label for="invoiceFileInput" class="invoice-dropzone" :class="{'is-uploading':uploading,'is-dragging':dragging}"
              @dragenter.prevent="dragging=true" @dragover.prevent="dragging=true" @dragleave.prevent="dragging=false" @drop.prevent="dropFile">
              <span class="invoice-upload-icon"><svg viewBox="0 0 24 24"><path d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14.5v3A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5v-3"/></svg></span>
              <strong>将发票拖拽到此处</strong><span>或 <b>点击选择文件</b></span><small>选择后将自动上传并识别</small>
            </label>
            <div class="invoice-upload-status">{{ uploadStatus }}</div>
          </form>
          <div class="invoice-preview-section">
            <div class="invoice-preview-heading"><h3>发票预览</h3><span :title="form.pdf_filename">{{ form.pdf_filename }}</span></div>
            <div class="invoice-inline-preview">
              <iframe v-if="previewUrl && previewIsPdf" :src="previewUrl" title="发票 PDF 预览"></iframe>
              <img v-else-if="previewUrl" :src="previewUrl" alt="发票预览">
              <div v-else class="invoice-preview-empty"><span>⌑</span><p>上传后将在这里显示发票预览</p></div>
            </div>
          </div>
        </section>
        <section class="card invoice-info-panel">
          <div class="invoice-panel-header"><div><h2>检查并提交发票信息</h2><p>请核对识别结果，带 * 的项目为必填项</p></div><span v-if="form.file_path" class="invoice-recognition-badge">识别完成</span></div>
          <form class="invoice-info-form" @submit.prevent="submit">
            <div class="invoice-field"><label>收票日期</label><input type="date" v-model="form.receipt_date"></div>
            <div class="invoice-field"><label>交票人</label><input class="readonly" readonly v-model="form.submitter_name"></div>
            <div class="invoice-field invoice-field-wide"><label>文档名称</label><input class="readonly" readonly v-model="form.pdf_filename"></div>
            <div class="invoice-field"><label>开票日期</label><input type="date" v-model="form.invoice_date"></div>
            <div class="invoice-field"><label>发票号码 <em>*</em></label><input required v-model.trim="form.invoice_no"></div>
            <div class="invoice-field"><label>购买方信息名称</label><input v-model.trim="form.buyer_name"></div>
            <div class="invoice-field"><label>购买方统一社会信用代码</label><input v-model.trim="form.buyer_tax_no"></div>
            <div class="invoice-field"><label>销售方信息名称</label><input v-model.trim="form.seller_name"></div>
            <div class="invoice-field"><label>销售方统一社会信用代码</label><input v-model.trim="form.seller_tax_no"></div>
            <div class="invoice-field"><label>金额（价税合计小写） <em>*</em></label><input type="number" step="0.01" required v-model="form.amount"></div>
            <div class="invoice-field"><label>项目名称</label><input v-model.trim="form.project_name"></div>
            <div class="invoice-field invoice-field-wide"><label>开票类型 <em>*</em></label><select required v-model="form.invoice_type_id"><option value="">请选择</option><option v-for="type in invoiceTypes" :key="type.id" :value="String(type.id)">{{ type.type_name }}</option></select></div>
            <div class="invoice-submit-row"><span>提交前请确认发票号码、金额及开票类型</span><button class="btn primary invoice-submit-button">提交发票</button></div>
          </form>
        </section>
      </div>
    </template>`
};

const InvoiceListPage = {
  mixins: [Loadable],
  data: () => ({ data: null, jumpPage: 1 }),
  mounted() { this.load(); },
  methods: {
    money,
    load() { this.loadSafely(async () => { this.data = await getJson(`/invoice/api/my${location.search}`); this.jumpPage = this.data.page; }); },
    page(number) { this.$root.navigate(`/invoice/my${queryString({ page: number })}`); },
    async remove(row) {
      if (!confirm("确定要删除这张发票吗？")) return;
      const target = await this.$root.submitForm(`/backend/invoice/${row.id}/delete`, new FormData());
      if (target && target !== location.pathname) this.$root.navigate(target); else this.load();
    }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{ error }}</div>
    <template v-else><h1>我的发票</h1><div class="card"><table class="table"><thead><tr><th>ID</th><th>姓名</th><th>发票类型</th><th>附件</th><th>操作</th></tr></thead><tbody>
      <tr v-for="(row,index) in data.items" :key="row.id"><td>{{ (data.page-1)*10+index+1 }}</td><td>{{ row.employee_name || $root.user.name }}</td><td>{{ row.type_name || '-' }}</td>
        <td><div v-if="row.file_path" class="invoice-file-actions"><a class="btn small" :href="'/backend/invoice/'+row.id+'/file'" target="_blank">查看</a><a class="btn small" :href="'/backend/invoice/'+row.id+'/download'">下载</a></div><span v-else class="muted">无附件</span></td>
        <td><template v-if="['Pending','Rejected'].includes(row.status)"><a class="btn small" :href="'/invoice/'+row.id+'/edit'" @click.prevent="$root.navigate('/invoice/'+row.id+'/edit')">编辑</a> <button class="btn small danger" @click="remove(row)">删除</button></template><span v-else class="muted">不可编辑 / 不可删除</span></td>
      </tr><tr v-if="!data.items.length"><td colspan="5" class="muted">暂无数据</td></tr></tbody></table></div>
      <div class="card"><div class="table-summary"><strong>汇总金额：{{ money(data.total_amount) }}</strong><div class="pagination"><span class="muted">共 {{ data.total }} 条数据</span><button class="btn small" :disabled="data.page<=1" @click="page(data.page-1)">上一页</button><span class="muted">第 {{ data.page }} / {{ data.total_pages || 1 }} 页</span><button class="btn small" :disabled="!data.total_pages||data.page>=data.total_pages" @click="page(data.page+1)">下一页</button><label class="muted">跳转到</label><input class="page-input" type="number" min="1" :max="data.total_pages||1" v-model.number="jumpPage"><button class="btn small" @click="page(jumpPage)">跳转</button></div></div></div>
    </template>`
};

const ReimburseRecordsPage = {
  mixins: [Loadable],
  data: () => ({ data: null, filters: { start_date: "", end_date: "" }, jumpPage: 1 }),
  mounted() { this.load(); },
  methods: {
    money,
    load() { this.loadSafely(async () => { this.data = await getJson(`/invoice/api/records${location.search}`); this.filters.start_date=this.data.start_date; this.filters.end_date=this.data.end_date; this.jumpPage=this.data.page; }); },
    search(page=1) { this.$root.navigate(`/invoice/records${queryString({...this.filters,page})}`); },
    reset() { this.$root.navigate('/invoice/records'); }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{ error }}</div><template v-else>
      <h1>消费记录</h1><div class="card"><h2>按日期筛选</h2><form class="filter-form" @submit.prevent="search()"><div class="filter-grid"><div><label>开始日期</label><input type="date" v-model="filters.start_date"></div><div><label>结束日期</label><input type="date" v-model="filters.end_date"></div></div><div class="filter-actions"><button class="btn primary">搜索</button><button type="button" class="btn" @click="reset">重置</button></div></form></div>
      <div class="card"><h2>我的消费记录</h2><table class="table"><thead><tr><th>ID</th><th>核销日期</th><th>核销金额</th><th>核销事项</th><th>发票号</th><th>项目名称</th><th>备注</th></tr></thead><tbody><tr v-for="(row,index) in data.records" :key="index"><td>{{(data.page-1)*10+index+1}}</td><td>{{row.reimbursed_at}}</td><td>{{money(row.reimburse_amount)}}</td><td>{{row.reimburse_item_name}}</td><td>{{row.invoice_no||'-'}}</td><td>{{row.project_name||'-'}}</td><td>{{row.comment||'-'}}</td></tr><tr v-if="!data.records.length"><td colspan="7" class="muted">暂无消费记录</td></tr></tbody></table><div class="table-summary"><div><strong>汇总金额：{{money(data.total_amount)}}</strong> <span class="muted">共 {{data.total}} 条数据</span></div><div class="pagination"><button class="btn small" :disabled="data.page<=1" @click="search(data.page-1)">上一页</button><span class="muted">第 {{data.page}} / {{data.total_pages||1}} 页</span><button class="btn small" :disabled="!data.total_pages||data.page>=data.total_pages" @click="search(data.page+1)">下一页</button><label class="muted">跳转到</label><input class="page-input" type="number" min="1" :max="data.total_pages||1" v-model.number="jumpPage"><button class="btn small" @click="search(jumpPage)">跳转</button></div></div></div>
    </template>`
};

const InvoiceEditPage = {
  mixins: [Loadable],
  props: ["invoiceId"],
  data: () => ({ item: {}, invoiceTypes: [] }),
  mounted() { this.loadSafely(async () => { const data=await getJson(`/invoice/api/${this.invoiceId}/edit`); this.item=data.item; this.item.invoice_type_id=String(this.item.invoice_type_id); this.invoiceTypes=data.invoice_types; }); },
  methods: {
    async submit() { const body=new FormData(); Object.entries(this.item).forEach(([k,v])=>body.set(k,v??"")); const target=await this.$root.submitForm(`/backend/invoice/${this.invoiceId}/edit`,body); if(target)this.$root.navigate(target); }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{error}}</div><template v-else><h1>编辑发票 #{{item.id}}</h1><div class="card"><form class="form-grid two-col" @submit.prevent="submit">
      <label>收票日期</label><input type="date" v-model="item.receipt_date"><label>交票人</label><input v-model="item.submitter_name"><label>文档名称</label><input v-model="item.pdf_filename"><label>开票日期</label><input type="date" v-model="item.invoice_date"><label>发票号码 *</label><input required v-model="item.invoice_no"><label>购买方信息名称</label><input v-model="item.buyer_name"><label>购买方统一社会信用代码</label><input v-model="item.buyer_tax_no"><label>销售方信息名称</label><input v-model="item.seller_name"><label>销售方统一社会信用代码</label><input v-model="item.seller_tax_no"><label>金额 *</label><input type="number" step="0.01" required v-model="item.amount"><label>项目名称</label><input v-model="item.project_name"><label>开票类型 *</label><select required v-model="item.invoice_type_id"><option v-for="type in invoiceTypes" :key="type.id" :value="String(type.id)">{{type.type_name}}</option></select><div class="full actions"><button class="btn primary">保存修改</button><a class="btn" href="/invoice/my" @click.prevent="$root.navigate('/invoice/my')">返回</a></div>
    </form></div></template>`
};

const AdminReimbursePage = {
  mixins: [Loadable],
  data: () => ({ data:null, filters:{keyword:"",invoice_type_id:""}, modal:{open:false,userId:"",userName:"",quota:0,maximum:0,amount:"",reimburseItemId:"",comment:""} }),
  computed: { remaining(){return Math.max(this.modal.quota-Number(this.modal.amount||0),0).toFixed(2);} },
  mounted(){this.load();},
  methods:{
    money,
    load(){this.loadSafely(async()=>{this.data=await getJson(`/admin/api/reimburse${location.search}`);this.filters.keyword=this.data.keyword;this.filters.invoice_type_id=String(this.data.invoice_type_id||"");});},
    search(page=1){this.$root.navigate(`/admin/reimburse${queryString({...this.filters,page})}`);},
    reset(){this.$root.navigate('/admin/reimburse');},
    rowStatus(row){if(row.pending_count>0&&row.approved_count>0)return['pending','待审核 / 待核销'];if(row.pending_count>0)return['pending','待审核'];if(row.available_amount>0)return['approved','待核销'];if(row.reimbursed_count>0)return['reimbursed','已核销'];return['rejected','无可核销'];},
    openModal(row){const quota=Number(row.remaining_quota||0);const maximum=Math.min(quota,Number(row.available_amount||0));this.modal={open:true,userId:String(row.user_id),userName:row.employee_name,quota,maximum,amount:maximum.toFixed(2),reimburseItemId:"",comment:""};},
    async reimburse(){const body=new FormData();body.set('action','reimburse');body.set('user_id',this.modal.userId);body.set('amount',this.modal.amount);body.set('reimburse_item_id',this.modal.reimburseItemId);body.set('finance_comment',this.modal.comment);await this.$root.submitForm('/backend/admin/reimburse',body);this.modal.open=false;this.load();}
  },
  template:`
    <div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{error}}</div><template v-else><h1>财务核销中心</h1><div class="stats"><div class="stat-card"><div class="label">员工当前总可核销额度</div><div class="value">{{money(data.total_quota_sum)}}</div></div><div class="stat-card"><div class="label">员工累计已核销</div><div class="value">{{money(data.used_quota_sum)}}</div></div><div class="stat-card"><div class="label">待核销发票金额</div><div class="value">{{money(data.total_amount)}}</div></div></div>
      <div class="card"><h2>搜索与筛选</h2><form class="filter-form" @submit.prevent="search()"><div class="filter-grid"><div><label>员工姓名 / 工号</label><input v-model.trim="filters.keyword" placeholder="例如 Ceyang / E1001"></div><div><label>发票类型</label><select v-model="filters.invoice_type_id"><option value="">全部类型</option><option v-for="type in data.invoice_types" :key="type.id" :value="String(type.id)">{{type.type_name}}</option></select></div></div><div class="filter-actions"><button class="btn primary">搜索</button><button class="btn" type="button" @click="reset">重置</button><a class="btn" href="/admin/settings/invoice-types" @click.prevent="$root.navigate('/admin/settings/invoice-types')">配置项</a></div></form></div>
      <div class="card"><h2>员工核销列表</h2><table class="table"><thead><tr><th>ID</th><th>姓名</th><th>发票额度</th><th>剩余额度</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="(row,index) in data.items" :key="row.user_id"><td>{{(data.page-1)*10+index+1}}</td><td><a :href="'/admin/employee/'+row.user_id" @click.prevent="$root.navigate('/admin/employee/'+row.user_id)">{{row.employee_name}}</a></td><td>{{money(row.invoice_total_amount)}}</td><td>{{money(row.remaining_quota)}}</td><td><span class="badge" :class="rowStatus(row)[0]">{{rowStatus(row)[1]}}</span></td><td><a v-if="row.pending_count>0" class="btn small primary" :href="'/admin/employee/'+row.user_id" @click.prevent="$root.navigate('/admin/employee/'+row.user_id)">去审核</a> <button v-if="row.available_amount>0" class="btn small danger" @click="openModal(row)">核销</button></td></tr><tr v-if="!data.items.length"><td colspan="6" class="muted">暂无核销相关记录</td></tr></tbody></table><div class="table-summary"><strong>汇总金额：{{money(data.total_amount)}}</strong><div class="pagination"><button class="btn small" :disabled="data.page<=1" @click="search(data.page-1)">上一页</button><span class="muted">第 {{data.page}} / {{data.total_pages||1}} 页</span><button class="btn small" :disabled="!data.total_pages||data.page>=data.total_pages" @click="search(data.page+1)">下一页</button></div></div></div>
      <div v-if="modal.open" class="modal-mask" @click.self="modal.open=false"><div class="modal-card"><div class="modal-header"><h3>员工核销</h3><button class="modal-close" @click="modal.open=false">×</button></div><form @submit.prevent="reimburse"><div class="modal-body"><div class="form-grid two-col"><label>员工姓名</label><input class="readonly" readonly :value="modal.userName"><label>可核销金额</label><input class="readonly" readonly :value="modal.quota.toFixed(2)"><label>核销金额 *</label><input type="number" step="0.01" min="0.01" required :max="modal.maximum.toFixed(2)" v-model="modal.amount"><label>核销事项 *</label><select required v-model="modal.reimburseItemId"><option value="">请选择</option><option v-for="item in data.reimburse_items" :key="item.id" :value="String(item.id)">{{item.item_name}}</option></select><label>剩余可核销金额</label><input class="readonly" readonly :value="remaining"><label>备注</label><textarea maxlength="1000" rows="4" v-model="modal.comment"></textarea></div></div><div class="modal-footer"><button type="button" class="btn" @click="modal.open=false">取消</button><button class="btn danger">确认核销</button></div></form></div></div>
    </template>`
};

const AdminEmployeePage={
  mixins:[Loadable],props:['userId'],data:()=>({data:null,selected:[],comment:""}),mounted(){this.load();},methods:{money,statusLabel,roleLabel,load(){this.loadSafely(async()=>{this.data=await getJson(`/admin/api/employee/${this.userId}`);this.data.invoices.forEach(row=>row.approved_input=Number(row.status==='Approved'?(row.approved_amount||0):(row.amount||0)).toFixed(2));});},toggleAll(event){this.selected=event.target.checked?this.data.invoices.filter(row=>row.status!=='Reimbursed').map(row=>String(row.id)):[];},async review(action){if(!this.selected.length){alert('请先选择发票。');return;}const body=new FormData();body.set('action',action);body.set('finance_comment',this.comment);this.selected.forEach(id=>body.append('invoice_ids',id));this.data.invoices.forEach(row=>body.set(`approved_amount_${row.id}`,row.approved_input));await this.$root.submitForm(`/backend/admin/employee/${this.userId}`,body);this.selected=[];this.load();}},
  template:`<div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{error}}</div><template v-else><h1>员工额度明细</h1><div class="card section-title-row"><div><h2>{{data.user.name}}</h2><div class="muted">工号：{{data.user.employee_no}} ｜ 角色：{{roleLabel(data.user.role)}}</div></div><a class="btn" href="/admin/reimburse" @click.prevent="$root.navigate('/admin/reimburse')">返回核销中心</a></div><div class="stats"><div class="stat-card"><div class="label">总额度</div><div class="value">{{money(data.total_quota)}}</div></div><div class="stat-card"><div class="label">已使用额度</div><div class="value">{{money(data.used_quota)}}</div></div><div class="stat-card"><div class="label">剩余额度</div><div class="value">{{money(data.remaining_quota)}}</div></div></div><div class="stats"><div class="stat-card"><div class="label">总发票数</div><div class="value">{{data.total_count}}</div></div><div class="stat-card accent"><div class="label">待审核</div><div class="value">{{data.pending_count}}</div></div><div class="stat-card"><div class="label">待核销</div><div class="value">{{data.approved_count}}</div></div><div class="stat-card"><div class="label">核销未通过</div><div class="value">{{data.rejected_count}}</div></div><div class="stat-card"><div class="label">已核销</div><div class="value">{{data.reimbursed_count}}</div></div></div><div class="card"><h2>该员工全部发票</h2><div class="batch-actions"><input v-model.trim="comment" maxlength="255" placeholder="财务备注（异常通过须填写）"><button class="btn primary" @click="review('approve')">批量通过</button><button class="btn warning" @click="review('reject')">批量驳回</button></div><table class="table invoice-detail-table"><thead><tr><th><input type="checkbox" @change="toggleAll"></th><th>ID</th><th>发票号</th><th>项目名称</th><th>金额</th><th>分配额度</th><th>开票类型</th><th>状态</th><th>附件</th><th>财务备注</th><th>提交时间</th></tr></thead><tbody><tr v-for="row in data.invoices" :key="row.id"><td><input v-if="row.status!=='Reimbursed'" type="checkbox" :value="String(row.id)" v-model="selected"></td><td>{{row.id}}</td><td>{{row.invoice_no}}</td><td>{{row.project_name||'-'}}</td><td>{{money(row.amount)}}</td><td><input v-if="row.status!=='Reimbursed'" class="amount-input" type="number" step="0.01" min="0" :max="row.amount||0" v-model="row.approved_input"><span v-else>{{money(row.approved_amount)}}</span></td><td>{{row.type_name}}</td><td><span class="badge" :class="row.status.toLowerCase()">{{statusLabel(row.status)}}</span><ul v-if="row.review_reasons?.length"><li v-for="reason in row.review_reasons" :key="reason">{{reason}}</li></ul></td><td><template v-if="row.file_path"><a class="btn small" :href="'/backend/admin/invoice/'+row.id+'/file'" target="_blank">查看</a> <a class="btn small" :href="'/backend/admin/invoice/'+row.id+'/download'">下载</a></template><span v-else class="muted">无附件</span></td><td>{{row.finance_comment||'-'}}</td><td>{{row.created_at}}</td></tr><tr v-if="!data.invoices.length"><td colspan="11" class="muted">该员工暂无发票记录</td></tr></tbody></table></div></template>`
};

const AdminSettingsPage={
  mixins:[Loadable],props:['kind'],data:()=>({data:null,itemName:""}),mounted(){this.load();},methods:{load(){const path=this.kind==='reimburse_item'?'reimburse-items':'invoice-types';this.loadSafely(async()=>{this.data=await getJson(`/admin/api/settings/${path}`);});},async add(){const body=new FormData();body.set('item_name',this.itemName);await this.$root.submitForm(this.kind==='reimburse_item'?'/backend/admin/settings/reimburse-items':'/backend/admin/settings/invoice-types',body);this.itemName='';this.load();},async toggle(item){const body=new FormData();body.set('item_kind',this.kind);body.set('item_id',item.id);await this.$root.submitForm('/backend/admin/settings/items/toggle',body);this.load();}},
  template:`<div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{error}}</div><template v-else><h1>{{data.title}}</h1><div class="actions"><a class="btn" :class="{primary:kind==='invoice_type'}" href="/admin/settings/invoice-types" @click.prevent="$root.navigate('/admin/settings/invoice-types')">发票事项</a><a class="btn" :class="{primary:kind==='reimburse_item'}" href="/admin/settings/reimburse-items" @click.prevent="$root.navigate('/admin/settings/reimburse-items')">核销事项</a><a class="btn" href="/admin/reimburse" @click.prevent="$root.navigate('/admin/reimburse')">返回核销</a></div><div class="card"><h2>新增{{data.item_label}}</h2><form class="filter-form" @submit.prevent="add"><div class="filter-grid"><div><label>名称</label><input required maxlength="100" v-model.trim="itemName" :placeholder="'请输入'+data.item_label+'名称'"></div></div><div class="filter-actions"><button class="btn primary">添加</button></div></form></div><div class="card"><h2>{{data.list_title}}</h2><table class="table"><thead><tr><th>ID</th><th>名称</th><th>状态</th><th>操作</th></tr></thead><tbody><tr v-for="item in data.items" :key="item.id"><td>{{item.id}}</td><td>{{item.item_name}}</td><td>{{item.is_active?'启用':'停用'}}</td><td><button class="btn small" @click="toggle(item)">{{item.is_active?'停用':'启用'}}</button></td></tr><tr v-if="!data.items.length"><td colspan="4" class="muted">暂无{{data.item_label}}</td></tr></tbody></table></div></template>`
};

const AdminConsumptionPage={
  mixins:[Loadable],data:()=>({data:null,filters:{keyword:"",invoice_type_id:"",start_date:"",end_date:""},jumpPage:1}),mounted(){this.load();},methods:{money,load(){this.loadSafely(async()=>{this.data=await getJson(`/admin/api/consumption${location.search}`);['keyword','invoice_type_id','start_date','end_date'].forEach(k=>this.filters[k]=String(this.data[k]||''));this.jumpPage=this.data.page;});},search(page=1){this.$root.navigate(`/admin/consumption${queryString({...this.filters,page})}`);},reset(){this.$root.navigate('/admin/consumption');},exportUrl(kind){const base=kind==='entry'?'/backend/admin/reimburse/export-entry':'/backend/admin/reimburse/export-reimbursed';return `${base}${queryString(this.filters)}`;}},
  template:`<div v-if="loading" class="card muted">加载中…</div><div v-else-if="error" class="card error-card">{{error}}</div><template v-else><h1>消费记录</h1><div class="card"><h2>搜索与筛选</h2><form class="filter-form" @submit.prevent="search()"><div class="filter-grid"><div><label>员工姓名 / 工号</label><input v-model.trim="filters.keyword" placeholder="例如 Ceyang / E1001"></div><div><label>发票类型</label><select v-model="filters.invoice_type_id"><option value="">全部类型</option><option v-for="type in data.invoice_types" :key="type.id" :value="String(type.id)">{{type.type_name}}</option></select></div><div><label>开始日期</label><input type="date" v-model="filters.start_date"></div><div><label>结束日期</label><input type="date" v-model="filters.end_date"></div></div><div class="filter-actions"><button class="btn primary">搜索</button><button type="button" class="btn" @click="reset">重置</button><a class="btn" :href="exportUrl('reimbursed')">导出消费记录</a></div></form></div><div class="card"><div class="section-title-row"><h2>消费记录</h2><a class="btn" :href="exportUrl('entry')">导出录入明细</a></div><table class="table"><thead><tr><th>ID</th><th>核销日期</th><th>姓名</th><th>核销金额</th><th>核销事项</th><th>发票号</th><th>项目名称</th><th>备注</th></tr></thead><tbody><tr v-for="(row,index) in data.records" :key="index"><td>{{(data.page-1)*10+index+1}}</td><td>{{row.reimbursed_at}}</td><td>{{row.employee_name}}</td><td>{{money(row.reimburse_amount)}}</td><td>{{row.reimburse_item_name}}</td><td>{{row.invoice_no||'-'}}</td><td>{{row.project_name||'-'}}</td><td>{{row.comment||'-'}}</td></tr><tr v-if="!data.records.length"><td colspan="8" class="muted">暂无消费记录</td></tr></tbody></table><div class="table-summary"><div><strong>汇总金额：{{money(data.total_amount)}}</strong> <span class="muted">共 {{data.total}} 条数据</span></div><div class="pagination"><button class="btn small" :disabled="data.page<=1" @click="search(data.page-1)">上一页</button><span class="muted">第 {{data.page}} / {{data.total_pages||1}} 页</span><button class="btn small" :disabled="!data.total_pages||data.page>=data.total_pages" @click="search(data.page+1)">下一页</button><label class="muted">跳转到</label><input class="page-input" type="number" min="1" :max="data.total_pages||1" v-model.number="jumpPage"><button class="btn small" @click="search(jumpPage)">跳转</button></div></div></div></template>`
};

const TeamWorkflowPage = {
  mixins: [Loadable],
  data: () => ({ data: null, taxNumbers: "", saving: false, feedback: "", saveError: "" }),
  mounted() {
    this.loadSafely(async () => this.setData(await getJson("/admin/api/workflow-settings")));
  },
  methods: {
    setData(data) {
      this.data = data;
      this.taxNumbers = data.settings.policy.buyer_tax_numbers.join("\n");
    },
    addColumn() {
      const columns = this.data.settings.template.columns;
      const unused = Object.keys(this.data.finance_fields).find(field => !columns.some(col => col.field === field));
      if (unused) columns.push({ field: unused, label: this.data.finance_fields[unused] });
    },
    moveColumn(index, direction) {
      const columns = this.data.settings.template.columns;
      const [column] = columns.splice(index, 1);
      columns.splice(index + direction, 0, column);
    },
    updateColumnLabel(column) {
      column.label = this.data.finance_fields[column.field];
    },
    async save() {
      this.saving = true;
      this.feedback = "";
      this.saveError = "";
      const { policy, template } = this.data.settings;
      const limits = Object.fromEntries(Object.entries(policy.max_amounts).filter(([, amount]) =>
        amount !== "" && amount !== null && amount !== undefined
      ));
      const buyerNumbers = this.taxNumbers.split(/[,，\n]/).map(value => value.trim()).filter(Boolean);
      try {
        this.setData(await getJson("/admin/api/workflow-settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            policy: { ...policy, buyer_tax_numbers: buyerNumbers, max_amounts: limits },
            template
          })
        }));
        this.feedback = "已保存。新规则立即应用于待审核发票。";
      } catch (error) {
        this.saveError = error.message;
      } finally {
        this.saving = false;
      }
    }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div>
    <div v-else-if="error" class="card error-card" role="alert">{{ error }}</div>
    <template v-else>
      <h1>团队审核与财务导入</h1>
      <form @submit.prevent="save">
        <section class="card form-grid">
          <h2>审核规则</h2>
          <div>
            <strong>核对必填字段</strong>
            <div class="filter-actions">
              <label v-for="(label, field) in data.review_fields" :key="field">
                <input type="checkbox" :value="field" v-model="data.settings.policy.required_fields"> {{ label }}
              </label>
            </div>
          </div>
          <label for="buyer-tax-numbers">允许的购买方税号（每行一个，留空不限制）</label>
          <textarea id="buyer-tax-numbers" v-model="taxNumbers" rows="3"></textarea>
          <div>
            <strong>单张票面金额上限（元，留空不限制）</strong>
            <div class="filter-grid">
              <label v-for="type in data.invoice_types" :key="type.id">
                {{ type.type_name }}<span v-if="!type.is_active">（停用）</span>
                <input type="number" min="0" step="0.01" max="9999999999.99"
                  v-model="data.settings.policy.max_amounts[type.id]">
              </label>
            </div>
          </div>
        </section>
        <section class="card form-grid">
          <div class="section-title-row">
            <h2>财务导入模板</h2>
            <a class="btn" href="/admin/api/finance-import/template">下载已保存的空模板</a>
          </div>
          <label for="finance-sheet">工作表名称</label>
          <input id="finance-sheet" v-model.trim="data.settings.template.sheet_name" required maxlength="31">
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>来源字段</th><th>目标列名</th><th>顺序</th></tr></thead>
              <tbody>
                <tr v-for="(column, index) in data.settings.template.columns" :key="index">
                  <td>
                    <select v-model="column.field" :aria-label="'来源字段 ' + (index+1)"
                      @change="updateColumnLabel(column)">
                      <option v-for="(label, field) in data.finance_fields" :key="field" :value="field">{{ label }}</option>
                    </select>
                  </td>
                  <td><input v-model.trim="column.label" :aria-label="'目标列名 ' + (index+1)" required maxlength="100"></td>
                  <td>
                    <button class="btn small" type="button" :disabled="index===0" @click="moveColumn(index,-1)">上移</button>
                    <button class="btn small" type="button" :disabled="index===data.settings.template.columns.length-1"
                      @click="moveColumn(index,1)">下移</button>
                    <button class="btn small" type="button" @click="data.settings.template.columns.splice(index,1)">删除</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="filter-actions">
            <button class="btn" type="button" @click="addColumn">添加字段</button>
            <span class="muted">必含发票号码和待核销金额（核准金额减已核销金额）。</span>
          </div>
        </section>
        <div class="filter-actions">
          <button class="btn primary" :disabled="saving">{{ saving ? '保存中…' : '保存配置' }}</button>
          <span v-if="feedback" role="status">{{ feedback }}</span>
          <span v-if="saveError" role="alert">{{ saveError }}</span>
        </div>
      </form>
    </template>`
};

const ReviewQueuePage = {
  mixins: [Loadable],
  data: () => ({ data: null }),
  mounted() { this.load(1); },
  methods: {
    money,
    load(page) {
      this.loadSafely(async () => {
        this.data = await getJson("/admin/api/review-queue" + queryString({ page }));
      });
    }
  },
  template: `
    <div v-if="loading" class="card muted">加载中…</div>
    <div v-else-if="error" class="card error-card" role="alert">{{ error }}</div>
    <template v-else>
      <h1>待复核清单</h1>
      <div class="card">
        <div class="section-title-row">
          <p>待审核 {{ data.pending_count }} 张，其中 {{ data.exception_count }} 张触发团队规则。</p>
          <div class="filter-actions">
            <a class="btn" href="/admin/settings/workflow" @click.prevent="$root.navigate('/admin/settings/workflow')">配置规则与模板</a>
            <a class="btn" href="/admin/api/review-queue?format=xlsx">下载待复核清单</a>
            <a class="btn primary" href="/admin/api/finance-import/export">下载财务导入表</a>
          </div>
        </div>
        <p v-if="!data.policy_configured" class="muted">尚未配置团队审核规则。</p>
        <p v-else-if="!data.items.length" class="muted">当前待审核发票未触发团队规则。</p>
        <div v-else class="table-wrap">
          <table class="table">
            <thead><tr><th>发票号码</th><th>员工</th><th>发票类型</th><th>票面金额</th><th>待复核原因</th><th>操作</th></tr></thead>
            <tbody>
              <tr v-for="row in data.items" :key="row.id">
                <td>{{ row.invoice_no }}</td><td>{{ row.employee_name }}（{{ row.employee_no }}）</td>
                <td>{{ row.type_name }}</td><td>{{ money(row.amount) }}</td>
                <td><ul><li v-for="reason in row.reasons" :key="reason">{{ reason }}</li></ul></td>
                <td><a class="btn small" :href="'/admin/employee/'+row.user_id"
                  @click.prevent="$root.navigate('/admin/employee/'+row.user_id)">去复核</a></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="data.pages>1" class="pagination">
          <button class="btn small" :disabled="data.page<=1" @click="load(data.page-1)">上一页</button>
          <span>{{ data.page }} / {{ data.pages }}</span>
          <button class="btn small" :disabled="data.page>=data.pages" @click="load(data.page+1)">下一页</button>
        </div>
      </div>
    </template>`
};

const NotFoundPage={template:`<div class="card"><h1>页面不存在</h1><a href="/" @click.prevent="$root.navigate('/')">返回首页</a></div>`};

createApp({
  data:()=>({ready:false,user:null,current:`${location.pathname}${location.search}`}),
  computed:{
    isAdmin(){return this.user&&this.user.role==='admin';},
    path(){return this.current.split('?')[0];},
    page(){
      if(this.path==='/auth/login')return LoginPage;
      if(this.path==='/')return HomePage;
      if(this.path==='/invoice/create')return InvoiceCreatePage;
      if(this.path==='/invoice/my')return InvoiceListPage;
      if(this.path==='/invoice/records')return ReimburseRecordsPage;
      if(/^\/invoice\/\d+\/edit$/.test(this.path))return InvoiceEditPage;
      if(this.path==='/admin/reimburse')return AdminReimbursePage;
      if(this.path==='/admin/review-queue')return ReviewQueuePage;
      if(this.path==='/admin/settings/workflow')return TeamWorkflowPage;
      if(/^\/admin\/employee\/\d+$/.test(this.path))return AdminEmployeePage;
      if(this.path==='/admin/settings/invoice-types'||this.path==='/admin/settings/items')return AdminSettingsPage;
      if(this.path==='/admin/settings/reimburse-items')return AdminSettingsPage;
      if(this.path==='/admin/consumption')return AdminConsumptionPage;
      return NotFoundPage;
    },
    pageProps(){
      const invoice=this.path.match(/^\/invoice\/(\d+)\/edit$/);if(invoice)return{invoiceId:invoice[1]};
      const employee=this.path.match(/^\/admin\/employee\/(\d+)$/);if(employee)return{userId:employee[1]};
      if(this.path.includes('reimburse-items'))return{kind:'reimburse_item'};
      if(this.path.includes('/admin/settings/'))return{kind:new URLSearchParams(location.search).get('kind')==='reimburse_item'?'reimburse_item':'invoice_type'};
      return{};
    }
  },
  async mounted(){window.addEventListener('popstate',()=>{this.current=`${location.pathname}${location.search}`;});await this.refreshSession();if(!this.user&&this.path!=='/auth/login')this.navigate('/auth/login',true);else if(this.user&&this.path==='/auth/login')this.navigate('/',true);this.ready=true;},
  methods:{
    navigate(url,replace=false){if(replace)history.replaceState({},'',url);else history.pushState({},'',url);this.current=`${location.pathname}${location.search}`;window.scrollTo({top:0,behavior:'smooth'});},
    async refreshSession(showMessages=true){const data=await getJson('/auth/api/session');this.user=data.user;if(showMessages&&data.messages.length)alert(data.messages.join('\n'));return data;},
    async submitForm(url,body){try{const response=await fetch(url,{method:'POST',body,redirect:'follow'});const target=response.redirected?new URL(response.url).pathname+new URL(response.url).search:null;await this.refreshSession(true);return target;}catch(error){alert(error.message||'提交失败，请稍后重试。');return null;}},
    logout(){location.href='/backend/auth/logout';}
  },
  template:`
    <div v-if="ready">
      <header class="topbar"><div class="brand">发票登记系统</div><nav v-if="user" class="nav">
        <a href="/" @click.prevent="navigate('/')">首页</a><a href="/invoice/create" @click.prevent="navigate('/invoice/create')">登记发票</a><a href="/invoice/my" @click.prevent="navigate('/invoice/my')">我的发票</a><a href="/invoice/records" @click.prevent="navigate('/invoice/records')">我的消费记录</a>
        <span v-if="isAdmin" class="nav-menu"><span class="nav-menu-title">财务核销</span><span class="nav-menu-list"><a href="/admin/reimburse" @click.prevent="navigate('/admin/reimburse')">员工核销列表</a><a href="/admin/review-queue" @click.prevent="navigate('/admin/review-queue')">待复核清单</a><a href="/admin/consumption" @click.prevent="navigate('/admin/consumption')">消费记录</a></span></span>
        <span v-if="isAdmin" class="nav-menu"><span class="nav-menu-title">配置项</span><span class="nav-menu-list"><a href="/admin/settings/invoice-types" @click.prevent="navigate('/admin/settings/invoice-types')">发票事项</a><a href="/admin/settings/reimburse-items" @click.prevent="navigate('/admin/settings/reimburse-items')">核销事项</a><a href="/admin/settings/workflow" @click.prevent="navigate('/admin/settings/workflow')">团队审核与财务导入</a></span></span>
        <a href="/auth/logout" @click.prevent="logout">退出</a>
      </nav></header>
      <main class="container"><component :is="page" v-bind="pageProps" :key="current"></component></main>
    </div>`
}).mount('#app');
