# X-TOOLS 个人招聘工作站（PCB / 制造垂直版）

面向国内制造 / PCB 行业（制造、工程、工艺、研发、品质、设备等工程师及经理/总监岗）的个人招聘工作站（当前版本：**v1.1.0**）。  
**零 Python 依赖、零 C++ 原生编译、离线中文 OCR**，支持本地运行、Windows 免安装绿色便携包、云端 Docker / Caddy HTTPS 自托管部署，以及 PCB 人才网浏览器提效插件联动。

## 核心功能

1. **本地多格式简历解析 + 离线 OCR + 左右分屏人工复核**
   - 支持批量拖拽上传 `.pdf` / `.docx` / `.doc` / `.png` / `.jpg`（图片走本地 PaddleOCR ONNX 离线识图）。
   - 自动识别 **BOSS直聘 / 猎聘 / PCB人才网** 简历模板，内置 PCB 行业技能与证书词典。
   - **人工复核机制**：自动体检缺失关键字段并标黄预警；左右分屏对照原件修改；已核实字段自动加锁，重跑 DeepSeek 精提绝不覆盖人工修订。
   - 防撞单查重 + 一键导出 Excel（含发给用人经理的**隐私脱敏版**）。

2. **岗位需求、自定义红线、10 维度打分与看板推进**
   - **一人多岗关联与岗位看板（Kanban）**：同一候选人可关联多个在招岗位，支持看板拖拽推进阶段与独立打分。
   - **灵活岗位红线（预设多选 + 任意自定义）**：如研发岗要求“全日制本科”、设备岗要求“低压电工证”、经理岗要求“带队 ≥ 5 人”、禁止频繁跳槽等。
   - **10 维度加权雷达图 & 履历时间轴**：覆盖工作年限、学历、年龄、对标公司（内置 20 家 PCB 标杆库）、岗位匹配、职责与技能、稳定性、求职意向度、意向城市、薪资期望范围，并可视化展示工作履历跨度、对标大厂与空窗期。
   - 支持可选调用 **DeepSeek API** 做简历深度精提与岗位职责语义加评。

3. **招聘数据统计、全域联动看板与汇报生成**
   - 兼容导入现有的《招聘面试邀约统计表》Excel（支持追加/覆盖），并支持反向导出标准 Excel。
   - ECharts 可视化：全流程招聘漏斗与环节转化预警、部门面试/录用统计、渠道 ROI、薪资对标、岗位健康度与待办提醒。
   - 内置**汇报报告生成弹窗**，一键汇总周期数据，支持复制文本或打印输出。

4. **PCB 人才网 Chrome 提效插件（`extension/`）**
   - 纯本地、零额外爬虫请求：仅读取当前浏览页面 DOM，绝不自动点击「查看联系方式」。
   - 支持列表页无感查重、PCB 标杆大厂高亮、查看电话前 1 秒 10 维快速打分，以及下载简历后自动归档入库 X-TOOLS。

5. **多设备同步 & 云端安全鉴权**
   - 所有业务数据与原始简历统一存放在 `data/` 目录，可在「模型/对标/同步」页面一键导出/导入 `.zip` 同步包。
   - 支持通过环境变量 `XTOOLS_AUTH_PASSWORD` 启用全站密码登录门禁与签名会话 Cookie，满足公网云端安全访问。

---

## 快速启动

### 方式一：本地开发 / 日常使用（Windows / macOS / Linux）

- **Windows 一键启动**：双击根目录下的 `start.bat` 自动启动并打开浏览器。
- **命令行启动**：
  ```bash
  npm install
  npm run dev
  ```
  前端访问：`http://localhost:5173`，后端 API：`http://localhost:3100`。

### 方式二：打包 Windows x64 绿色便携版

在 Windows（x64）环境下执行以下命令，会在根目录生成免 Node.js 安装的 `X-TOOLS-Portable/` 目录（自动内嵌 Node.js 运行时、裁剪后的后端生产依赖、前端构建产物与浏览器插件）：

```bash
npm run pack:portable
```

> 产物 `X-TOOLS-Portable/` 可直接拷入 U 盘或另一台 Windows 电脑使用。

### 方式三：云端 Docker / Oracle Always Free 一键部署

支持 Ubuntu ARM64 / AMD64（包含 Oracle Cloud 永久免费实例，脚本会在内存 `< 2GB` 时交互提示创建 4GB Swap 防离线 OCR 内存溢出）：

```bash
bash deploy/oracle-deploy.sh
```

也可以手动配置环境变量后使用 Docker Compose 启动：

```bash
cp .env.example .env
# 编辑 .env 设置 XTOOLS_AUTH_PASSWORD、XTOOLS_SESSION_SECRET 及可选的 XTOOLS_DOMAIN

# 仅启动工作站（默认绑定 127.0.0.1:3100）
docker compose up -d --build

# 启用 Caddy 自动 HTTPS（需填写 XTOOLS_DOMAIN 并开放 80/443 端口）
docker compose --profile https up -d --build
```

关键环境变量说明（详见 `.env.example`）：

| 变量名 | 说明 |
| --- | --- |
| `XTOOLS_AUTH_PASSWORD` | 工作站登录密码；配置后自动开启全站登录门禁 |
| `XTOOLS_SESSION_SECRET` | 会话 Cookie 签名密钥（建议 32 位以上随机字符） |
| `XTOOLS_DOMAIN` | Caddy 自动申请 HTTPS 证书所使用的域名（可选） |
| `XTOOLS_BIND_HOST` / `XTOOLS_PORT` | 宿主机监听地址与端口（默认 `127.0.0.1:3100`） |
| `XTOOLS_ALLOWED_ORIGINS` | 额外允许的跨域来源，英文逗号分隔（可选） |

---

## 安装 PCB 人才网浏览器插件

1. 打开 Chrome / Edge，访问 `chrome://extensions/`（或 `edge://extensions/`），开启右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择仓库中的 `extension/` 目录。
3. 点击浏览器工具栏中的 **X-TOOLS 招聘提效助手** 图标：
   - 填写 X-TOOLS 后端地址（本地默认 `http://127.0.0.1:3100`）。
   - 从 X-TOOLS「设置」页复制 **本机联动密钥（Bridge Token）** 并填入。
   - 点击「保存并测试连接」，显示连接成功后即可在 `pcbjob.com` 列表页与简历页生效。
