#!/usr/bin/env bash
set -euo pipefail

# X-TOOLS Oracle Cloud Always Free（Ubuntu ARM64 / AMD64）一键交互部署脚本
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${PROJECT_DIR}/.env"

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
  local key="$1"
  if [[ -f "${ENV_FILE}" ]]; then
    local line
    line="$(grep -E "^${key}=" "${ENV_FILE}" | tail -n 1 || true)"
    if [[ -n "${line}" ]]; then
      trim_val "${line#*=}"
      return 0
    fi
  fi
  printf ''
}

echo "============================================================"
echo "  X-TOOLS 个人招聘工作站 — Oracle 永久免费云一键部署向导"
echo "============================================================"

ARCH="$(uname -m)"
MEM_MB="$(free -m | awk '/^Mem:/{print $2}')"
echo "当前主机架构: ${ARCH} | 物理内存: ${MEM_MB} MB"

# 1. 若是 1GB 小内存实例（E2.1.Micro），建议启用 4GB Swap 防 OCR 内存溢出
if [[ "${MEM_MB}" -lt 2048 ]] && ! swapon --show | grep -q '/swapfile'; then
  echo ""
  echo "⚠️  检测到物理内存小于 2GB，运行离线 PaddleOCR 容易 OOM。"
  read -r -p "是否自动创建 4GB Swap 虚拟内存？[Y/n] (推荐回车确认): " CREATE_SWAP
  CREATE_SWAP="${CREATE_SWAP:-Y}"
  if [[ "${CREATE_SWAP}" =~ ^[Yy]$ ]]; then
    sudo fallocate -l 4G /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=4096 status=progress
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    if ! grep -q '/swapfile' /etc/fstab; then
      echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    fi
    echo "✅ 4GB Swap 已启用"
  fi
fi

# 2. 检查并安装 Docker 与 Docker Compose 插件
if ! command -v docker >/dev/null 2>&1; then
  echo ""
  echo "📦 未检测到 Docker，正在安装官方 Docker Engine..."
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "${USER}" || true
  echo "✅ Docker 安装完成"
fi

DOCKER_CMD="docker"
if ! docker info >/dev/null 2>&1; then
  DOCKER_CMD="sudo docker"
fi

# 3. 交互式配置访问密码、密钥与 HTTPS 域名（严禁明文回显已有密码）
OLD_PWD="$(read_existing_env XTOOLS_AUTH_PASSWORD)"
OLD_SECRET="$(read_existing_env XTOOLS_SESSION_SECRET)"
OLD_DOMAIN="$(read_existing_env XTOOLS_DOMAIN)"

echo ""
echo "【第 1 项】设置工作站登录密码（必填，保护公网简历隐私）"
if [[ -n "${OLD_PWD}" ]]; then
  echo "当前状态: 已配置（已脱敏，直接回车保留原密码）"
else
  echo "当前状态: 未配置（至少 8 位，建议字母+数字组合）"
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

PUBLIC_IP="$(curl -4 -fsSL --max-time 5 https://api.ipify.org 2>/dev/null || curl -4 -fsSL --max-time 5 https://ifconfig.me 2>/dev/null || true)"
SUGGESTED_DOMAIN="${OLD_DOMAIN}"
if [[ -z "${SUGGESTED_DOMAIN}" && -n "${PUBLIC_IP}" ]]; then
  SUGGESTED_DOMAIN="${PUBLIC_IP}.sslip.io"
fi

echo ""
echo "【第 2 项】选择访问方式（强烈推荐方式 1：自动免费 HTTPS）"
echo "  1) 自动 HTTPS（推荐：填自己的域名，或直接使用免费 ${SUGGESTED_DOMAIN:-<公网IP>.sslip.io}）"
echo "  2) 仅 IP + 3100 端口 HTTP（仅临时测试用，密码为明文传输）"
read -r -p "请选择 [1/2] (默认 1): " ACCESS_MODE
ACCESS_MODE="${ACCESS_MODE:-1}"

USE_HTTPS="true"
DOMAIN_VAL=""
BIND_HOST="127.0.0.1"

if [[ "${ACCESS_MODE}" == "2" ]]; then
  USE_HTTPS="false"
  BIND_HOST="0.0.0.0"
else
  echo "当前推荐域名: ${SUGGESTED_DOMAIN:-（请手动输入你的域名）}"
  read -r -p "请输入 HTTPS 域名（直接回车使用推荐值）: " INPUT_DOMAIN
  INPUT_DOMAIN="$(trim_val "${INPUT_DOMAIN}")"
  DOMAIN_VAL="${INPUT_DOMAIN:-${SUGGESTED_DOMAIN}}"
  if [[ -z "${DOMAIN_VAL}" ]]; then
    echo "⚠️ 未提供域名，回退为 3100 端口 HTTP 模式。"
    USE_HTTPS="false"
    BIND_HOST="0.0.0.0"
  fi
fi

# 4. 写入 .env 并设置严格权限 600
mkdir -p "${PROJECT_DIR}/data/uploads" "${PROJECT_DIR}/data/backups"
umask 077
cat > "${ENV_FILE}" <<EOF
XTOOLS_AUTH_PASSWORD=${AUTH_PWD}
XTOOLS_SESSION_SECRET=${SESSION_SECRET}
XTOOLS_DOMAIN=${DOMAIN_VAL}
XTOOLS_BIND_HOST=${BIND_HOST}
XTOOLS_PORT=3100
XTOOLS_ALLOWED_ORIGINS=
EOF
chmod 600 "${ENV_FILE}"
echo "✅ 配置文件已写入 ${ENV_FILE}（权限已锁定为 600）"

# 5. 放行 Oracle Ubuntu 内置 iptables 端口（Oracle 镜像默认 DROP 非 22 端口）
open_iptables_port() {
  local port="$1"
  if sudo iptables -C INPUT -p tcp --dport "${port}" -j ACCEPT >/dev/null 2>&1; then
    return 0
  fi
  local reject_line
  reject_line="$(sudo iptables -L INPUT --line-numbers -n | awk '/REJECT|DROP/{print $1; exit}')"
  if [[ -n "${reject_line}" ]]; then
    sudo iptables -I INPUT "${reject_line}" -p tcp --dport "${port}" -j ACCEPT
  else
    sudo iptables -A INPUT -p tcp --dport "${port}" -j ACCEPT
  fi
}

echo ""
echo "🔥 配置 Oracle Ubuntu 系统防火墙 (iptables)..."
if [[ "${USE_HTTPS}" == "true" ]]; then
  open_iptables_port 80
  open_iptables_port 443
  echo "→ 已放行本机 80 / 443 端口"
else
  open_iptables_port 3100
  echo "→ 已放行本机 3100 端口"
fi

if command -v netfilter-persistent >/dev/null 2>&1; then
  sudo netfilter-persistent save >/dev/null 2>&1 || true
elif [[ -d /etc/iptables ]]; then
  sudo sh -c 'iptables-save > /etc/iptables/rules.v4' || true
fi

# 6. 构建并启动 Docker 服务
echo ""
echo "🐳 正在构建并启动 X-TOOLS 容器（首次构建约需 2~4 分钟，请稍候）..."
if [[ "${USE_HTTPS}" == "true" ]]; then
  ${DOCKER_CMD} compose --profile https up -d --build
else
  ${DOCKER_CMD} compose up -d --build
fi

# 7. 启动后自动健康检查
echo ""
echo "🩺 正在校验服务健康状态..."
HEALTH_OK="false"
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3100/api/health 2>/dev/null | grep -q '"auth_enabled":true'; then
    HEALTH_OK="true"
    break
  fi
  sleep 2
done

echo ""
if [[ "${HEALTH_OK}" == "true" ]]; then
  echo "============================================================"
  echo "✅ X-TOOLS 已在 Oracle 云端成功启动并开启登录密码保护！"
  if [[ "${USE_HTTPS}" == "true" ]]; then
    echo "🌐 访问地址: https://${DOMAIN_VAL}"
    echo "⚠️  请务必确认 Oracle 控制台 VCN 安全列表已放行入站端口: 80, 443"
  else
    echo "🌐 访问地址: http://${PUBLIC_IP:-<你的公网IP>}:3100"
    echo "⚠️  请务必确认 Oracle 控制台 VCN 安全列表已放行入站端口: 3100"
  fi
  echo "💾 数据目录: ${PROJECT_DIR}/data（持久化挂载，重启容器不丢数据）"
  echo "============================================================"
else
  echo "❌ 服务健康检查超时，请查看容器日志排查："
  echo "   ${DOCKER_CMD} compose logs --tail=80 x-tools"
  exit 1
fi
