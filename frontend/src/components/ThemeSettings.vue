<template>
  <div class="theme-settings">
    <n-alert v-if="state.theme_forced_builtin" type="warning" :show-icon="true" style="margin-bottom: 14px">
      环境变量 <code>QZ_THEME=builtin</code> 正在强制使用内置 Vue，已安装主题和浏览器试用都不会对外展示。确认恢复正常后可去掉该变量并重启。
    </n-alert>

    <n-alert v-if="state.web_dir_override" type="warning" :show-icon="true" style="margin-bottom: 14px">
      检测到环境变量 <code>QZ_WEB_DIR</code> 正在生效：当前前端由外部目录直接接管，主题切换与试用暂不生效。如需启用主题包系统，请移除 <code>QZ_WEB_DIR</code> 后重启轻舟。
    </n-alert>

    <n-alert type="warning" :show-icon="true" style="margin-bottom: 14px">
      {{ state.trust_warning }}
      如新主题白屏，可访问独立恢复页
      <a :href="state.recovery_url || '/_qz/recovery'" target="_blank" rel="noopener"><code>{{ state.recovery_url || '/_qz/recovery' }}</code></a>
      。没有本地密码的 OIDC 管理员请在服务器设置 <code>QZ_THEME=builtin</code> 后重启，或执行 <code>qingzhou theme reset</code>。
    </n-alert>

    <n-alert v-if="unverifiedCatalog" type="warning" :show-icon="true" style="margin-bottom: 14px">
      当前主题目录未通过官方签名校验（{{ catalogTrustLabel }}）。从该目录安装的主题视为未验证来源，试用和设为全站默认前需要再次确认。
    </n-alert>

    <n-card size="small" title="当前主题状态" style="margin-bottom: 14px">
      <template #header-extra>
        <n-space :size="8">
          <n-button size="small" :loading="loading" @click="load(true)">刷新目录与状态</n-button>
          <n-button size="small" type="primary" ghost :loading="uploading" @click="triggerUpload">离线导入 ZIP</n-button>
          <input ref="fileInput" type="file" accept=".zip,application/zip" style="display: none" @change="handleUploadFile" />
        </n-space>
      </template>

      <div class="theme-summary-grid">
        <div class="theme-stat">
          <div class="theme-stat-label">全站默认前端</div>
          <div class="theme-stat-value">{{ formatRef(state.active) }}</div>
          <div v-if="state.active_missing" class="theme-stat-warn">磁盘缺少该版本文件，已自动回退内置 Vue</div>
        </div>
        <div class="theme-stat">
          <div class="theme-stat-label">上一回滚版本</div>
          <div class="theme-stat-value">{{ formatRef(state.previous) }}</div>
        </div>
        <div class="theme-stat">
          <div class="theme-stat-label">当前浏览器试用</div>
          <div class="theme-stat-value">{{ state.trial ? `${state.trial.id}@${state.trial.version}` : '未开启' }}</div>
          <div v-if="trialRemainText" class="theme-meta">{{ trialRemainText }}</div>
        </div>
      </div>

      <n-space style="margin-top: 12px" :size="8" wrap>
        <n-button v-if="state.trial" size="small" type="warning" :loading="busyKey === 'stop-trial'" @click="stopTrial">
          退出浏览器试用
        </n-button>
        <n-button v-if="canRollback" size="small" :loading="busyKey === 'rollback'" @click="rollbackTheme">
          回滚到上一版本
        </n-button>
        <n-button v-if="!isBuiltin(state.active)" size="small" type="error" ghost :loading="busyKey === 'builtin'" @click="activateBuiltin">
          恢复内置默认（Vue 3）
        </n-button>
      </n-space>
    </n-card>

    <n-alert v-if="job.status === 'running' || job.status === 'error'" :type="job.status === 'error' ? 'error' : 'info'" style="margin-bottom: 14px">
      <template #header>{{ job.status === 'running' ? '正在安装主题' : '主题安装失败' }}</template>
      {{ job.theme_id }}@{{ job.version }}：{{ job.message }}
    </n-alert>

    <n-card size="small" title="已安装主题版本" style="margin-bottom: 14px">
      <div v-if="!state.installed.length" class="theme-empty">
        尚未安装外部主题，当前使用内置默认（Vue 3）。官方目录发布下载地址后可在线安装；当前请使用右上角「离线导入 ZIP」。
      </div>
      <div v-else class="theme-list">
        <div v-for="item in state.installed" :key="`${item.id}@${item.version}`" class="theme-card">
          <div class="theme-card-layout">
            <img v-if="item.preview_url" :src="item.preview_url" :alt="item.name" class="theme-preview" loading="lazy" />
            <div class="theme-card-main">
              <div class="theme-card-head">
                <div>
                  <strong>{{ item.name }}</strong>
                  <span class="theme-ver">{{ item.id }}@{{ item.version }}</span>
                  <n-tag v-if="isRef(state.active, item)" size="small" type="success" style="margin-left: 6px">全站默认</n-tag>
                  <n-tag v-if="isTrial(item)" size="small" type="warning" style="margin-left: 6px">试用中</n-tag>
                  <n-tag v-if="item.verified" size="small" type="info" style="margin-left: 6px">官方签名已校验</n-tag>
                  <n-tag v-else size="small" type="warning" style="margin-left: 6px">未验证来源</n-tag>
                  <n-tag v-if="routingTag(item)" size="small" :type="routingTag(item)!.type" style="margin-left: 6px">{{ routingTag(item)!.text }}</n-tag>
                </div>
                <div class="theme-meta">作者：{{ item.author }} · 契约 v{{ item.apiContract }} · {{ formatSize(item.total_bytes) }}</div>
              </div>
              <p v-if="item.description" class="theme-desc">{{ item.description }}</p>
              <p v-if="compatWarnings(item).length" class="theme-meta">{{ compatWarnings(item).join(' ') }}</p>
              <div class="theme-sha">SHA-256: <code>{{ item.sha256.slice(0, 16) }}…</code></div>
              <n-space :size="8" style="margin-top: 10px" wrap>
                <n-button size="small" :disabled="item.compat?.blocked" :loading="busyKey === `trial:${item.id}@${item.version}`" @click="startTrial(item.id, item.version)">
                  在本浏览器试用
                </n-button>
                <n-button
                  size="small"
                  type="primary"
                  :disabled="isRef(state.active, item) || item.compat?.blocked"
                  :loading="busyKey === `activate:${item.id}@${item.version}`"
                  @click="activateTheme(item.id, item.version)"
                >
                  设为全站默认
                </n-button>
                <n-button
                  size="small"
                  type="error"
                  ghost
                  :disabled="isRef(state.active, item) || isRef(state.previous, item)"
                  :loading="busyKey === `del:${item.id}@${item.version}`"
                  @click="deleteTheme(item.id, item.version, item.name)"
                >
                  删除
                </n-button>
              </n-space>
            </div>
          </div>
        </div>
      </div>
    </n-card>

    <n-card size="small" title="官方主题目录">
      <n-alert v-if="state.catalog_error" type="warning" style="margin-bottom: 10px">
        {{ state.catalog_error }}
      </n-alert>
      <div class="theme-list">
        <div v-for="t in catalogThemes" :key="t.id" class="theme-card">
          <div class="theme-card-head">
            <div>
              <strong>{{ t.name }}</strong>
              <span class="theme-ver">{{ t.id }}</span>
            </div>
            <div class="theme-meta">作者：{{ t.author }} · 覆盖：{{ (t.pages || []).join(' / ') }}</div>
          </div>
          <p class="theme-desc">{{ t.description }}</p>
          <div v-for="rel in t.releases || []" :key="rel.version" class="theme-release-row">
            <div>
              <b>v{{ rel.version }}</b>
              <span class="theme-meta"> · 适配轻舟 {{ rel.minQingzhou || 'v0.3+' }} · 契约 v{{ rel.apiContract }}</span>
              <n-tag v-if="routingTag(rel)" size="small" :type="routingTag(rel)!.type" style="margin-left: 6px">{{ routingTag(rel)!.text }}</n-tag>
              <div v-if="rel.notes" class="theme-notes">{{ rel.notes }}</div>
            </div>
            <n-space :size="6" align="center">
              <template v-if="isInstalled(t.id, rel.version)">
                <n-tag size="small" type="success">已安装</n-tag>
                <n-button
                  size="small"
                  :loading="busyKey === `trial:${t.id}@${rel.version}`"
                  @click="startTrial(t.id, rel.version)"
                >
                  在本浏览器试用
                </n-button>
              </template>
              <n-button
                v-else-if="rel.downloadUrl && rel.sha256"
                size="small"
                type="primary"
                :disabled="rel.compat?.blocked"
                :loading="job.status === 'running' && job.theme_id === t.id && job.version === rel.version"
                @click="installAndTry(t.id, rel.version)"
              >
                下载并试用
              </n-button>
              <n-tag v-else size="small">请使用离线 ZIP 导入</n-tag>
            </n-space>
          </div>
        </div>
      </div>
    </n-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { NAlert, NButton, NCard, NSpace, NTag, useDialog, useMessage } from 'naive-ui'
import { apiDelete, apiGet, apiPost } from '@/api'
import { useAuthStore } from '@/stores/auth'

interface ThemeRef {
  id: string
  version: string
}

const msg = useMessage()
const dialog = useDialog()
const auth = useAuthStore()
const loading = ref(false)
const uploading = ref(false)
const busyKey = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
let pollTimer: number | null = null

const trustWarning = '主题包是第三方前端代码，会在管理员的浏览器里以完整管理权限运行：它可以读取登录状态并调用全部管理接口。请只从你信任的来源安装。离线上传，以及来自未签名或自定义目录的主题，在「试用」和「设为全站默认」之前必须再次确认。'

const state = reactive<{
  active: ThemeRef
  previous: ThemeRef
  active_missing: boolean
  web_dir_override: boolean
  theme_forced_builtin: boolean
  trust_warning: string
  catalog_trust: string
  trial: { id: string; version: string; exp: number } | null
  installed: any[]
  catalog: { themes?: any[] }
  catalog_error: string
  recovery_url: string
}>({
  active: { id: '', version: '' },
  previous: { id: '', version: '' },
  active_missing: false,
  web_dir_override: false,
  theme_forced_builtin: false,
  trust_warning: trustWarning,
  catalog_trust: 'builtin',
  trial: null,
  installed: [],
  catalog: { themes: [] },
  catalog_error: '',
  recovery_url: '/_qz/recovery',
})

const job = reactive<{ status: string; theme_id?: string; version?: string; message?: string }>({
  status: 'idle',
})

const catalogThemes = computed(() => state.catalog?.themes || [])
const unverifiedCatalog = computed(() => ['unsigned', 'invalid', 'custom'].includes(state.catalog_trust))
const catalogTrustLabel = computed(() => {
  switch (state.catalog_trust) {
    case 'unsigned': return '官方目录未签名'
    case 'invalid': return '官方目录签名无效'
    case 'custom': return '自定义目录，不视为已验证'
    default: return state.catalog_trust
  }
})
const canRollback = computed(() => !refsEqual(state.active, state.previous))
const trialNow = ref(Date.now())
let trialTick: number | null = null
const trialRemainText = computed(() => {
  if (!state.trial?.exp) return ''
  const left = state.trial.exp - trialNow.value / 1000
  if (left <= 0) return '试用已到期，刷新页面恢复默认'
  const mins = Math.max(1, Math.ceil(left / 60))
  return `约 ${mins} 分钟后自动恢复默认`
})

function isInstalled(id: string, version: string) {
  return state.installed.some((item) => item.id === id && item.version === version)
}

function isBuiltin(ref?: ThemeRef | null) {
  return !ref || !ref.id || ref.id === 'builtin-vue'
}

function refsEqual(a?: ThemeRef | null, b?: ThemeRef | null) {
  if (isBuiltin(a) && isBuiltin(b)) return true
  return Boolean(a && b && a.id === b.id && a.version === b.version)
}

function isRef(ref: ThemeRef, item: { id: string; version: string }) {
  return !isBuiltin(ref) && ref.id === item.id && ref.version === item.version
}

function routingTag(item?: { compat?: { routing_rules?: string; blocked?: boolean }; capabilities?: Record<string, number> } | null) {
  const compat = item?.compat
  if (!compat) return null
  if (compat.blocked) return { type: 'default' as const, text: '需要升级面板' }
  if (compat.routing_rules === 'ok') {
    const version = item?.capabilities?.routing_rules || 1
    return { type: 'success' as const, text: `已适配分流规则 v${version}` }
  }
  if (compat.routing_rules === 'newer') return { type: 'warning' as const, text: '分流接口较新' }
  return { type: 'warning' as const, text: '未适配分流规则' }
}
function compatWarnings(item?: { compat?: { warnings?: string[] } }) {
  return item?.compat?.warnings || []
}
function needsRoutingConfirm(item?: { compat?: { routing_rules?: string; blocked?: boolean } } | null) {
  if (item?.compat?.blocked) return false
  return !item?.compat || item.compat.routing_rules === 'missing'
}
function confirmRouting(action: string) {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    dialog.warning({
      title: '该主题未适配分流规则',
      content: `该主题没有自己的分流规则界面。订阅里的分流规则仍会生效；面板托管的分流页面将在后续版本提供。确定继续「${action}」？`,
      positiveText: '继续',
      negativeText: '取消',
      onPositiveClick: () => finish(true),
      onNegativeClick: () => finish(false),
      onClose: () => finish(false),
    })
  })
}

function isTrial(item: { id: string; version: string }) {
  return Boolean(state.trial && state.trial.id === item.id && state.trial.version === item.version)
}

function formatRef(ref?: ThemeRef | null) {
  if (isBuiltin(ref)) return '内置默认（Vue 3）'
  return `${ref!.id}@${ref!.version}`
}

function formatSize(bytes: number) {
  if (!bytes) return '0 B'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

async function load(withCatalog = false) {
  loading.value = true
  try {
    const data = await apiGet<any>(withCatalog ? '/api/admin/themes?catalog=1' : '/api/admin/themes')
    if (data) {
      state.active = data.active || { id: '', version: '' }
      state.previous = data.previous || { id: '', version: '' }
      state.active_missing = Boolean(data.active_missing)
      state.web_dir_override = Boolean(data.web_dir_override)
      state.theme_forced_builtin = Boolean(data.theme_forced_builtin)
      state.trust_warning = data.trust_warning || trustWarning
      state.catalog_trust = data.catalog_trust || 'builtin'
      state.trial = data.trial || null
      state.installed = Array.isArray(data.installed) ? data.installed : []
      state.catalog = data.catalog || { themes: [] }
      state.catalog_error = data.catalog_error || ''
      state.recovery_url = data.recovery_url || '/_qz/recovery'
      if (data.install_job) Object.assign(job, data.install_job)
    }
  } catch (e: any) {
    msg.error(e?.message || '读取主题列表失败')
  } finally {
    loading.value = false
  }
}

function triggerUpload() {
  fileInput.value?.click()
}

async function handleUploadFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  uploading.value = true
  try {
    const fd = new FormData()
    fd.append('file', file)
    const headers: Record<string, string> = {}
    if (auth.token) headers.Authorization = `Bearer ${auth.token}`
    const res = await fetch('/api/admin/themes/upload', {
      method: 'POST',
      headers,
      body: fd,
      credentials: 'include',
    })
    const body = await res.json().catch(() => null)
    if (!res.ok || body?.code !== 0) {
      throw new Error(body?.msg || `上传失败 (${res.status})`)
    }
    msg.success(body?.data?.message || '主题包已导入')
    await load(false)
  } catch (err: any) {
    msg.error(err?.message || '导入失败')
  } finally {
    uploading.value = false
  }
}

function startPoll(trialOnDone: boolean) {
  stopPoll()
  const id = job.theme_id || ''
  const version = job.version || ''
  pollTimer = window.setInterval(async () => {
    try {
      const st = await apiGet<any>('/api/admin/themes/install-status')
      if (!st) return
      Object.assign(job, st)
      if (st.status === 'done') {
        stopPoll()
        await load(false)
        if (trialOnDone) {
          msg.success(`已安装 ${id}@${version}，正在开启当前浏览器试用…`)
          await startTrial(id, version)
        } else {
          msg.success(`已安装 ${id}@${version}`)
        }
      } else if (st.status === 'error') {
        stopPoll()
        msg.error(st.message || '安装失败')
      }
    } catch {}
  }, 1000)
}

async function installAndTry(id: string, version: string) {
  try {
    await apiPost('/api/admin/themes/install', { id, version })
    Object.assign(job, { status: 'running', theme_id: id, version, message: '正在下载主题包…' })
    startPoll(true)
  } catch (e: any) {
    msg.error(e?.message || '启动下载失败')
  }
}

function installedTheme(id: string, version: string) {
  return state.installed.find((item) => item.id === id && item.version === version)
}

function confirmUnverified(action: string) {
  return new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    dialog.warning({
      title: '再次确认未验证主题',
      content: `该主题未通过官方目录签名校验。主题包是第三方代码，会在浏览器中以管理员完整权限运行。请只对你信任的来源执行「${action}」。确定继续？`,
      positiveText: '我信任来源，继续',
      negativeText: '取消',
      onPositiveClick: () => finish(true),
      onNegativeClick: () => finish(false),
      onClose: () => finish(false),
    })
  })
}

async function startTrial(id: string, version: string) {
  const installed = installedTheme(id, version)
  if (installed?.compat?.blocked) {
    msg.error(compatWarnings(installed).join(' ') || '该主题无法启用')
    return
  }
  const unverified = !installed?.verified
  const routingGap = needsRoutingConfirm(installed)
  if (unverified) {
    const accepted = await confirmUnverified('试用')
    if (!accepted) return
  }
  if (routingGap) {
    const accepted = await confirmRouting('试用')
    if (!accepted) return
  }
  busyKey.value = `trial:${id}@${version}`
  try {
    await apiPost('/api/admin/themes/trial', { id, version, confirm: unverified || routingGap })
    msg.success('已开启当前浏览器试用（连接真实数据），正在刷新…')
    window.setTimeout(() => window.location.reload(), 400)
  } catch (e: any) {
    msg.error(e?.message || '开启试用失败')
  } finally {
    busyKey.value = ''
  }
}

async function stopTrial() {
  busyKey.value = 'stop-trial'
  try {
    await apiDelete('/api/admin/themes/trial')
    msg.success('已退出主题试用，正在恢复默认前端…')
    window.setTimeout(() => window.location.reload(), 400)
  } catch (e: any) {
    msg.error(e?.message || '退出试用失败')
  } finally {
    busyKey.value = ''
  }
}

function activateTheme(id: string, version: string) {
  const installed = installedTheme(id, version)
  if (installed?.compat?.blocked) {
    msg.error(compatWarnings(installed).join(' ') || '该主题无法启用')
    return
  }
  const unverified = !installed?.verified
  const routingGap = needsRoutingConfirm(installed)
  dialog.warning({
    title: '设为全站默认主题',
    content: `确认将全站默认前端切换为 ${id}@${version} 吗？新打开或刷新的访客将立即使用该主题，旧标签页不受影响。`,
    positiveText: '确认启用',
    negativeText: '取消',
    onPositiveClick: async () => {
      if (unverified) {
        const accepted = await confirmUnverified('设为全站默认')
        if (!accepted) return
      }
      if (routingGap) {
        const accepted = await confirmRouting('设为全站默认')
        if (!accepted) return
      }
      busyKey.value = `activate:${id}@${version}`
      try {
        await apiPost('/api/admin/themes/activate', { id, version, confirm: unverified || routingGap })
        msg.success('已设为全站默认主题，正在刷新…')
        window.setTimeout(() => window.location.reload(), 400)
      } catch (e: any) {
        msg.error(e?.message || '启用失败')
      } finally {
        busyKey.value = ''
      }
    },
  })
}

async function activateBuiltin() {
  busyKey.value = 'builtin'
  try {
    await apiPost('/api/admin/themes/activate', { builtin: true })
    msg.success('已恢复内置默认（Vue 3），正在刷新…')
    window.setTimeout(() => window.location.reload(), 400)
  } catch (e: any) {
    msg.error(e?.message || '恢复失败')
  } finally {
    busyKey.value = ''
  }
}

async function rollbackTheme() {
  busyKey.value = 'rollback'
  try {
    await apiPost('/api/admin/themes/rollback')
    msg.success('已回滚到上一版本，正在刷新…')
    window.setTimeout(() => window.location.reload(), 400)
  } catch (e: any) {
    msg.error(e?.message || '回滚失败')
  } finally {
    busyKey.value = ''
  }
}

function deleteTheme(id: string, version: string, name?: string) {
  dialog.warning({
    title: '删除主题版本',
    content: `确认删除已安装的主题版本 ${name || id}（${id}@${version}）吗？删除后需重新导入或下载才能再次使用。`,
    positiveText: '确认删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      busyKey.value = `del:${id}@${version}`
      try {
        await apiDelete(`/api/admin/themes/${encodeURIComponent(id)}/${encodeURIComponent(version)}`)
        msg.success('已删除主题版本')
        await load(false)
      } catch (e: any) {
        msg.error(e?.message || '删除失败')
      } finally {
        busyKey.value = ''
      }
    },
  })
}

function stopPoll() {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer)
    pollTimer = null
  }
}

onMounted(async () => {
  trialTick = window.setInterval(() => { trialNow.value = Date.now() }, 30000)
  await load(false)
  if (job.status === 'running') startPoll(false)
  void load(true)
})
onBeforeUnmount(() => {
  stopPoll()
  if (trialTick !== null) window.clearInterval(trialTick)
})
</script>

<style scoped>
.theme-summary-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}
.theme-stat {
  border: 1px solid rgba(28, 48, 70, 0.1);
  border-radius: 10px;
  padding: 10px 12px;
}
.theme-stat-label {
  font-size: 12px;
  color: var(--text-3, #6b7280);
}
.theme-stat-value {
  margin-top: 4px;
  font-weight: 600;
  font-size: 14px;
}
.theme-stat-warn {
  margin-top: 4px;
  font-size: 12px;
  color: #b6413a;
}
.theme-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.theme-card {
  border: 1px solid rgba(28, 48, 70, 0.1);
  border-radius: 10px;
  padding: 12px 14px;
}
.theme-card-layout {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  flex-wrap: wrap;
}
.theme-card-main {
  flex: 1 1 260px;
  min-width: 0;
}
.theme-preview {
  width: 148px;
  height: 92px;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid rgba(28, 48, 70, 0.12);
  flex-shrink: 0;
}
.theme-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
}
.theme-ver {
  margin-left: 8px;
  font-size: 12px;
  color: var(--text-3, #6b7280);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.theme-meta {
  font-size: 12px;
  color: var(--text-3, #6b7280);
}
.theme-desc {
  margin: 6px 0;
  font-size: 13px;
  line-height: 1.6;
}
.theme-sha {
  font-size: 12px;
  color: var(--text-3, #6b7280);
}
.theme-release-row {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid rgba(28, 48, 70, 0.08);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.theme-notes {
  font-size: 12px;
  color: var(--text-2, #4b5563);
  margin-top: 2px;
}
.theme-empty {
  font-size: 13px;
  color: var(--text-3, #6b7280);
  padding: 10px 0;
}
</style>
