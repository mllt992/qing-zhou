<template>
  <n-config-provider :theme-overrides="themeOverrides" :locale="zhCN" :date-locale="dateZhCN">
    <n-message-provider>
      <n-dialog-provider>
        <div v-if="trialTheme" class="qz-trial-bar">
          <span>
            正在试用主题 <b>{{ trialTheme.name || trialTheme.id }}@{{ trialTheme.version }}</b>（连接真实业务数据，仅当前浏览器生效）。
            <template v-if="trialRemain">{{ trialRemain }}</template>
            <template v-if="!trialTheme.verified">该主题未经官方目录签名校验，是以管理员完整权限运行的第三方代码，请确认来源可信。</template>
          </span>
          <div class="qz-trial-actions">
            <button type="button" class="qz-trial-primary" :disabled="trialBusy" @click="activateTrial">设为全站默认</button>
            <button type="button" :disabled="trialBusy" @click="exitTrial">退出试用</button>
            <a :href="trialTheme.recoveryUrl || '/_qz/recovery'">紧急恢复页</a>
          </div>
        </div>
        <router-view />
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NConfigProvider, NMessageProvider, NDialogProvider, zhCN, dateZhCN } from 'naive-ui'
import type { GlobalThemeOverrides } from 'naive-ui'
import { apiDelete, apiGet, apiPost } from '@/api'
import { useConfigStore } from '@/stores/config'

const runtimeTheme = (window as any).__QZ_THEME__
const trialTheme = runtimeTheme && runtimeTheme.trial ? runtimeTheme : null
const trialBusy = ref(false)
const trialNow = ref(Math.floor(Date.now() / 1000))
const trialExp = Number(trialTheme?.trialExp || 0)
let trialTick = 0
let trialReload = 0

const trialRemain = computed(() => {
  if (!trialExp) return ''
  const left = trialExp - trialNow.value
  if (left <= 0) return '试用已到期，正在恢复默认…'
  const mins = Math.max(1, Math.ceil(left / 60))
  return `约 ${mins} 分钟后自动恢复默认。`
})

onMounted(() => {
  if (!trialExp) return
  trialTick = window.setInterval(() => {
    trialNow.value = Math.floor(Date.now() / 1000)
  }, 30000)
  const wait = trialExp * 1000 - Date.now() + 5000
  trialReload = window.setTimeout(() => {
    window.location.reload()
  }, Math.max(0, wait))
})
onBeforeUnmount(() => {
  if (trialTick) window.clearInterval(trialTick)
  if (trialReload) window.clearTimeout(trialReload)
})

async function exitTrial() {
  trialBusy.value = true
  try {
    await apiDelete('/api/admin/themes/trial')
    window.location.reload()
  } catch {
    window.location.href = trialTheme?.recoveryUrl || '/_qz/recovery'
  }
}

async function activateTrial() {
  if (!trialTheme) return
  // Unverified themes need a second, explicit confirmation. The server rejects
  // the activate call unless confirm is true; this dialog is that confirmation.
  if (!trialTheme.verified) {
    const accepted = window.confirm('该主题未经官方目录签名校验。主题包会以管理员完整权限运行，只应启用来源可信的主题。确定设为全站默认？')
    if (!accepted) return
  }
  let routingGap = false
  try {
    const data = await apiGet<{ installed?: Array<{ id: string; version: string; compat?: { routing_rules?: string; blocked?: boolean; warnings?: string[] } }> }>('/api/admin/themes')
    const item = (data?.installed || []).find(theme => theme.id === trialTheme.id && theme.version === trialTheme.version)
    if (item?.compat?.blocked) {
      window.alert((item.compat.warnings || []).join('\n') || '该主题无法启用')
      return
    }
    routingGap = !item?.compat || item.compat.routing_rules === 'missing'
    if (routingGap) {
      const accepted = window.confirm('该主题没有自己的分流规则界面。订阅里的分流规则仍会生效；面板托管的分流页面将在后续版本提供。确定设为全站默认？')
      if (!accepted) return
    }
  } catch {
    routingGap = true
  }
  trialBusy.value = true
  try {
    await apiPost('/api/admin/themes/activate', {
      id: trialTheme.id,
      version: trialTheme.version,
      confirm: !trialTheme.verified || routingGap,
    })
    window.location.reload()
  } catch {
    trialBusy.value = false
    window.location.href = trialTheme.recoveryUrl || '/_qz/recovery'
  }
}

const themeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#1769a5',
    primaryColorHover: '#125b91',
    primaryColorPressed: '#0d4c78',
    primaryColorSuppl: '#1769a5',
    infoColor: '#1769a5',
    successColor: '#337a5c',
    warningColor: '#b66b20',
    errorColor: '#b6413a',
    borderRadius: '10px',
    borderColor: 'rgba(28, 48, 70, .1)',
    textColorBase: '#1d2733',
    fontFamily: '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei", "PingFang SC", system-ui, sans-serif',
  },
}

// 只拉站点配置；auth 由 router guard 负责初始化
const config = useConfigStore()
config.fetchConfig()
</script>

<style scoped>
.qz-trial-bar {
  position: sticky;
  top: 0;
  z-index: 2000;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 16px;
  background: #fef3c7;
  border-bottom: 1px solid #f59e0b;
  color: #78350f;
  font-size: 12.5px;
}
.qz-trial-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.qz-trial-actions button {
  background: #d97706;
  color: #fff;
  border: 0;
  border-radius: 6px;
  padding: 4px 10px;
  font-size: 12px;
  cursor: pointer;
}
.qz-trial-actions button.qz-trial-primary {
  background: #1769a5;
}
.qz-trial-actions button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.qz-trial-actions a {
  color: #92400e;
  text-decoration: underline;
}
</style>
