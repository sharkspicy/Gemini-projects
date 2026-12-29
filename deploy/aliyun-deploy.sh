#!/usr/bin/env bash
set -euo pipefail

# X-TOOLS 阿里云中国大陆（Ubuntu 22.04/24.04 · 2核2GB/4GB）原生极速一键交互部署脚本
# 特点：全程走国内镜像（npmmirror + 阿里云 APT），零 Docker Hub 超时风险、省内存、支持「私人加密版 + 简历公开演示版」双实例同机隔离运行

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WORK_ENV="${PROJECT_DIR}/.env.work"
DEMO_ENV="${PROJECT_DIR}/.env.demo"

cd "${PROJECT_DIR}"

trim_val() {
  local v="$1"
  v="${v#"${v%%[![:space:]]*}"}"
  v="${v%"${v##*[![:space:]]}"}"
  v="${v#\"}"
  v="${v%\"}"
  v="${v#\'}"
  v="${v%\'}"
  printf '%s' "$v"
}

read_existing_env() {
  local file="$1"
  local key="$2"
  if [[ -f "${file}" ]]; then
    local line
    line="$(grep -E "^${key}=" "${file}" | tail -n 1 || true)"
    if [[ -n "${line}" ]]; then
      trim_val "${line#*=}"
      return 0
    fi
  fi
  printf ''
}

echo "=================================================================="
echo "  X-TOOLS 个人招聘工作站 — 阿里云国内机房一键交互部署向导"
echo "=================================================================="

ARCH_RAW="$(uname -m)"
if [[ "${ARCH_RAW}" == "x86_64" ]]; then
  NODE_ARCH="x64"
elif [[ "${ARCH_RAW}" == "aarch64" ]]; then
  NODE_ARCH="arm64"
else
  echo "❌ 不支持的 CPU 架构: ${ARCH_RAW}"
  exit 1
fi

MEM_MB="$(free -m | awk '/^Mem:/{print $2}')"
SWAP_MB="$(free -m | awk '/^Swap:/{print $2}')"
echo "主机架构: ${ARCH_RAW} | 物理内存: ${MEM_MB} MB | 当前 Swap: ${SWAP_MB} MB"

# 1. 自动配置 4GB Swap（2GB 内存机器跑构建和离线 PaddleOCR 强烈必备）
if [[ "${MEM_MB}" -lt 3500 ]] && [[ "${SWAP_MB}" -lt 2048 ]]; then
  echo ""
  echo "⚙️  正在为 2GB 内存服务器配置 4GB Swap 虚拟内存（防构建与 OCR 内存溢出）..."
  sudo fallocate -l 4G /swapfile 2>/dev/null || sudo dd if=/dev/zero of=/swapfile bs=1M count=4096 status=progress
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  if ! grep -q '/swapfile' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
  echo "✅ 4GB Swap 已启用"
fi

# 2. 安装系统基础依赖（libgomp1 为离线中文 PaddleOCR 必需库）
echo ""
echo "📦 安装基础系统依赖 (curl, git, xz-utils, libgomp1)..."
sudo apt-get update -qq
sudo apt-get install -y -qq curl git xz-utils ca-certificates libgomp1 >/dev/null
echo "✅ 系统基础依赖就绪"

# 3. 从国内 npmmirror 镜像高速安装 Node.js v24（若本机尚无 Node 24+）
NEED_NODE="true"
if command -v node >/dev/null 2>&1; then
  CUR_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [[ "${CUR_MAJOR}" -ge 24 ]]; then
    echo "✅ 检测到已安装 Node.js $(node -v)"
    NEED_NODE="false"
  fi
fi

if [[ "${NEED_NODE}" == "true" ]]; then
  echo ""
  echo "⬇️  正在从国内 npmmirror 高速下载 Node.js v24 (${NODE_ARCH})..."
  MIRROR_BASE="https://npmmirror.com/mirrors/node/latest-v24.x"
  TAR_NAME="$(curl -fsSL "${MIRROR_BASE}/SHASUMS256.txt" | awk -v arch="${NODE_ARCH}" '$2 ~ "linux-" arch "\\.tar\\.xz$" {print $2; exit}')"
  if [[ -z "${TAR_NAME}" ]]; then
    echo "❌ 无法从国内镜像获取 Node v24 文件名，请检查网络连通性。"
    exit 1
  fi
  TMP_TAR="/tmp/${TAR_NAME}"
  curl -fL --progress-bar "${MIRROR_BASE}/${TAR_NAME}" -o "${TMP_TAR}"
  sudo mkdir -p /usr/local/node24
  sudo tar -xJf "${TMP_TAR}" -C /usr/local/node24 --strip-components=1
  rm -f "${TMP_TAR}"
  sudo ln -sf /usr/local/node24/bin/node /usr/local/bin/node
  sudo ln -sf /usr/local/node24/bin/npm /usr/local/bin/npm
  sudo ln -sf /usr/local/node24/bin/npx /usr/local/bin/npx
  echo "✅ Node.js $(node -v) 安装完成"
fi

# 4. 使用国内 npmmirror 源安装依赖并编译前后端（跳过纯 CPU 服务器用不到的 NVIDIA CUDA12 GPU 扩展下载）
echo ""
echo "🔨 正在安装项目依赖并编译前后端（使用国内淘宝镜像源）..."
npm config set registry https://registry.npmmirror.com
ONNXRUNTIME_NODE_INSTALL=skip npm ci --registry=https://registry.npmmirror.com
npm run build
npm run build:server
echo "✅ 前后端生产构建完成"

# 5. 交互选择部署模式（私人加密版 / 简历公开演示版 / 双实例同时运行）
echo ""
echo "【第 1 项】选择要启动的服务模式："
echo "  1) 同时启动（推荐）：私人加密工作站 (3100端口) + 简历公开演示版 (3101端口)"
echo "  2) 仅启动：私人加密工作站 (3100端口，需密码登录)"
echo "  3) 仅启动：简历公开演示版 (3101端口，免密只读+虚构PCB数据)"
read -r -p "请选择 [1/2/3] (默认回车选 1): " DEPLOY_MODE
DEPLOY_MODE="${DEPLOY_MODE:-1}"

ENABLE_WORK="false"
ENABLE_DEMO="false"
case "${DEPLOY_MODE}" in
  1) ENABLE_WORK="true"; ENABLE_DEMO="true" ;;
  2) ENABLE_WORK="true" ;;
  3) ENABLE_DEMO="true" ;;
  *) echo "⚠️ 无效选项，默认使用 1（双实例）"; ENABLE_WORK="true"; ENABLE_DEMO="true" ;;
esac

# 6. 配置私人加密版密码（脱敏输入 + 600 权限）
if [[ "${ENABLE_WORK}" == "true" ]]; then
  OLD_PWD="$(read_existing_env "${WORK_ENV}" XTOOLS_AUTH_PASSWORD)"
  OLD_SECRET="$(read_existing_env "${WORK_ENV}" XTOOLS_SESSION_SECRET)"

  echo ""
  echo "【第 2 项】设置「私人正式工作站 (3100端口)」访问密码（必填）"
  if [[ -n "${OLD_PWD}" ]]; then
    echo "当前状态: 已配置（已脱敏，直接回车保留原密码）"
  else
    echo "当前状态: 未配置（至少 8 位，建议字母+数字）"
  fi

  AUTH_PWD=""
  while true; do
    read -r -s -p "请输入访问密码: " INPUT_PWD
    echo ""
    INPUT_PWD="$(trim_val "${INPUT_PWD}")"
    if [[ -z "${INPUT_PWD}" ]]; then
      if [[ -n "${OLD_PWD}" ]]; then
        AUTH_PWD="${OLD_PWD}"
        echo "→ 已保留原密码"
        break
      fi
      echo "❌ 公网部署必须设置登录密码，请重新输入。"
      continue
    fi
    if [[ "${#INPUT_PWD}" -lt 8 ]]; then
      echo "❌ 密码长度至少 8 位，请重新输入。"
      continue
    fi
    read -r -s -p "请再次确认密码: " INPUT_PWD2
    echo ""
    INPUT_PWD2="$(trim_val "${INPUT_PWD2}")"
    if [[ "${INPUT_PWD}" != "${INPUT_PWD2}" ]]; then
      echo "❌ 两次输入的密码不一致，请重新输入。"
      continue
    fi
    AUTH_PWD="${INPUT_PWD}"
    break
  done

  SESSION_SECRET="${OLD_SECRET}"
  if [[ -z "${SESSION_SECRET}" || "${#SESSION_SECRET}" -lt 32 ]]; then
    SESSION_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  fi

  mkdir -p "${PROJECT_DIR}/data-work/uploads" "${PROJECT_DIR}/data-work/backups"
  umask 077
  cat > "${WORK_ENV}" <<EOF
NODE_ENV=production
HOST=0.0.0.0
PORT=3100
XTOOLS_DATA_DIR=${PROJECT_DIR}/data-work
XTOOLS_DIST_DIR=${PROJECT_DIR}/dist
XTOOLS_AUTH_PASSWORD=${AUTH_PWD}
XTOOLS_SESSION_SECRET=${SESSION_SECRET}
EOF
  chmod 600 "${WORK_ENV}"
  echo "✅ 私人工作站配置已写入 ${WORK_ENV}（权限 600）"
fi

# 7. 配置简历公开演示版（完全独立数据目录 + 只读保护）
if [[ "${ENABLE_DEMO}" == "true" ]]; then
  mkdir -p "${PROJECT_DIR}/data-demo/uploads" "${PROJECT_DIR}/data-demo/backups"
  cat > "${DEMO_ENV}" <<EOF
NODE_ENV=production
HOST=0.0.0.0
PORT=3101
XTOOLS_DATA_DIR=${PROJECT_DIR}/data-demo
XTOOLS_DIST_DIR=${PROJECT_DIR}/dist
XTOOLS_DEMO_MODE=1
EOF
  chmod 600 "${DEMO_ENV}"
  echo "✅ 公开演示版配置已写入 ${DEMO_ENV}（免密只读+虚构脱敏数据）"
fi

# 8. 注册并启动 systemd 常驻守护服务（崩溃自启 + 开机自启）
NODE_BIN="$(command -v node)"
RUN_USER="${USER}"

install_systemd_service() {
  local svc_name="$1"
  local desc="$2"
  local env_path="$3"
  sudo tee "/etc/systemd/system/${svc_name}.service" >/dev/null <<EOF
[Unit]
Description=${desc}
After=network.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${PROJECT_DIR}
EnvironmentFile=${env_path}
ExecStart=${NODE_BIN} ${PROJECT_DIR}/dist-server/server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
  sudo systemctl daemon-reload
  sudo systemctl enable --now "${svc_name}"
  sudo systemctl restart "${svc_name}"
}

echo ""
echo "🚀 正在注册并启动 systemd 后台守护服务..."
if [[ "${ENABLE_WORK}" == "true" ]]; then
  install_systemd_service "x-tools-work" "X-TOOLS Private Recruiting Workstation (Port 3100)" "${WORK_ENV}"
fi
if [[ "${ENABLE_DEMO}" == "true" ]]; then
  install_systemd_service "x-tools-demo" "X-TOOLS Public Portfolio Demo (Port 3101)" "${DEMO_ENV}"
fi

# 9. 若本机启用了 ufw 则自动放行对应端口
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  [[ "${ENABLE_WORK}" == "true" ]] && sudo ufw allow 3100/tcp >/dev/null || true
  [[ "${ENABLE_DEMO}" == "true" ]] && sudo ufw allow 3101/tcp >/dev/null || true
fi

# 10. 自动健康检查
check_port() {
  local port="$1"
  for _ in $(seq 1 20); do
    if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

PUBLIC_IP="$(curl -4 -fsSL --max-time 5 https://api.ipify.org 2>/dev/null || curl -4 -fsSL --max-time 5 https://ifconfig.me 2>/dev/null || echo '你的公网IP')"

echo ""
echo "=================================================================="
ALL_OK="true"
if [[ "${ENABLE_WORK}" == "true" ]]; then
  if check_port 3100; then
    echo "✅ 私人加密工作站已就绪: http://${PUBLIC_IP}:3100  （需输入刚才设置的密码）"
  else
    echo "❌ 3100 端口健康检查失败，请排查: sudo journalctl -u x-tools-work -n 50"
    ALL_OK="false"
  fi
fi
if [[ "${ENABLE_DEMO}" == "true" ]]; then
  if check_port 3101; then
    echo "✅ 简历公开演示版已就绪: http://${PUBLIC_IP}:3101  （免密只读，可直接放简历）"
  else
    echo "❌ 3101 端口健康检查失败，请排查: sudo journalctl -u x-tools-demo -n 50"
    ALL_OK="false"
  fi
fi
echo ""
echo "⚠️  最后一步必做：去阿里云轻量控制台 -> 防火墙 -> 添加规则放行 TCP 3100 和 3101！"
echo "   放行后 5 秒内即可在任意电脑/手机浏览器打开上述链接。"
echo "=================================================================="

[[ "${ALL_OK}" == "true" ]]
