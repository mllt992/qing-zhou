<template>
  <div class="routing-page">
    <div class="page-head">
      <div>
        <p class="crumb">
          <router-link to="/sub">订阅管理</router-link>
          <span aria-hidden="true"> › </span>
          <span>分流规则</span>
        </p>
        <h2 class="page-title">分流规则</h2>
        <p class="page-sub">只在智能分流和旧链接里生效。全部代理不使用这些规则。</p>
      </div>
    </div>

    <n-alert v-if="showHint" type="info" closable class="block" @close="dismissHint">
      分流规则只在智能分流订阅里生效；复制全部代理链接时不会应用。保存后请在客户端更新订阅。
    </n-alert>
    <n-alert v-if="view && !view.enabled" type="warning" class="block">
      管理员已停用叠加规则，订阅恢复为未配置规则时的输出。
    </n-alert>
    <n-alert v-if="view && !view.permissions.user_rules" type="warning" class="block">
      管理员已关闭自建规则，你已有的规则暂停生效。
    </n-alert>

    <n-skeleton v-if="loading" text :repeat="6" />
    <n-result v-else-if="loadError" status="error" :title="loadError" description="规则没有加载出来">
      <template #footer><n-button @click="load">重试</n-button></template>
    </n-result>

    <template v-else-if="view">
      <section v-if="locked.length || optional.length" class="panel" aria-labelledby="admin-rules-title">
        <h3 id="admin-rules-title" class="sec-title">管理员规则</h3>
        <div v-if="locked.length" class="group">
          <h4>锁定</h4>
          <div v-for="item in locked" :key="item.id" class="rule-row">
            <div class="rule-main">
              <b><span aria-hidden="true">🔒 </span>{{ item.name }}</b>
              <span>{{ detailLine(item) }}</span>
            </div>
            <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
            <span class="lock-note">{{ item.enabled ? '管理员设定 · 始终生效' : '管理员设定 · 不生效' }}</span>
            <n-button text size="small" :aria-label="`${item.name} 查看条目`" @click="toggleSample(item.id, item.rule_set_id)">
              {{ samples.open === item.id ? '收起' : '查看条目' }}
            </n-button>
            <ul v-if="samples.open === item.id" class="sample" aria-live="polite">
              <li v-if="samples.loading">正在加载</li>
              <li v-else-if="!samples.items.length">没有可显示的条目</li>
              <li v-for="(row, index) in samples.items" :key="index">{{ typeLabel(row.type) }} {{ row.value }}</li>
            </ul>
          </div>
        </div>
        <div v-if="optional.length" class="group">
          <h4>可选</h4>
          <div v-for="item in optional" :key="item.id" class="rule-row">
            <div class="rule-main">
              <b>{{ item.name }}</b>
              <span>{{ detailLine(item) }}</span>
            </div>
            <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
            <n-switch
              :value="item.enabled"
              :loading="rowBusy === item.id"
              :aria-label="`${item.name}：开启或关闭`"
              @update:value="value => togglePref(item, value)"
            />
            <n-button text size="small" :aria-label="`${item.name} 查看条目`" @click="toggleSample(item.id, item.rule_set_id)">
              {{ samples.open === item.id ? '收起' : '查看条目' }}
            </n-button>
            <ul v-if="samples.open === item.id" class="sample" aria-live="polite">
              <li v-if="samples.loading">正在加载</li>
              <li v-else-if="!samples.items.length">没有可显示的条目</li>
              <li v-for="(row, index) in samples.items" :key="index">{{ typeLabel(row.type) }} {{ row.value }}</li>
            </ul>
          </div>
        </div>
      </section>

      <section class="panel" aria-labelledby="my-rules-title">
        <div class="card-head">
          <div>
            <h3 id="my-rules-title" class="sec-title">我的规则</h3>
            <span class="sec-caption">靠前的先匹配</span>
          </div>
            <n-button v-if="canImport" size="small" @click="importer = true">导入</n-button>
            <n-button v-if="canEdit" size="small" type="primary" @click="openCreate">添加</n-button>
        </div>
        <n-empty v-if="!view.my_rules.length" description="还没有自建规则">
          <template v-if="canEdit" #extra><n-button size="small" @click="openCreate">添加</n-button></template>
        </n-empty>
        <div
          v-for="(item, index) in view.my_rules"
          :key="item.id"
          class="rule-row"
          :draggable="canEdit && !isMobile"
          @dragstart="onDragStart(item)"
          @dragover.prevent
          @drop="onDrop(item)"
        >
          <button v-if="canEdit && !isMobile" type="button" class="drag-handle" :aria-label="`${item.name} 拖动排序`" tabindex="-1">⋮⋮</button>
          <div class="rule-main">
            <b>{{ item.name }}</b>
            <span>{{ ownLine(item) }}</span>
          </div>
          <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
          <n-switch
            v-if="canEdit"
            :value="item.enabled"
            :loading="rowBusy === item.id"
            :aria-label="`${item.name}：开启或关闭`"
            @update:value="value => toggleOwn(item, value)"
          />
          <span v-else class="lock-note">已暂停</span>
          <n-button text size="small" :aria-label="`${item.name} 查看条目`" @click="toggleSample(item.id, item.rule_set_id)">
            {{ samples.open === item.id ? '收起' : '查看条目' }}
          </n-button>
          <ul v-if="samples.open === item.id" class="sample" aria-live="polite">
            <li v-if="samples.loading">正在加载</li>
            <li v-else-if="!samples.items.length">没有可显示的条目</li>
            <li v-for="(row, index) in samples.items" :key="index">{{ typeLabel(row.type) }} {{ row.value }}</li>
          </ul>
          <div v-if="canEdit" class="row-actions">
            <n-button size="small" :disabled="index === 0" :aria-label="`${item.name} 上移`" @click="move(item, -1)">上移</n-button>
            <n-button size="small" :disabled="index === view.my_rules.length - 1" :aria-label="`${item.name} 下移`" @click="move(item, 1)">下移</n-button>
            <n-button size="small" @click="openEdit(item)">编辑</n-button>
            <n-popconfirm @positive-click="remove(item)">
              <template #trigger><n-button size="small" :aria-label="`删除 ${item.name}`">删除</n-button></template>
              删除「{{ item.name }}」？客户端更新订阅后不再使用它。
            </n-popconfirm>
          </div>
        </div>
      </section>

      <section class="panel" aria-labelledby="effective-title">
        <h3 id="effective-title" class="sec-title">生效清单</h3>
        <n-radio-group v-model:value="effectiveProfile" name="effective-profile" @update:value="loadEffective">
          <n-radio-button value="cn-direct">智能分流</n-radio-button>
          <n-radio-button value="legacy">旧链接</n-radio-button>
          <n-radio-button value="proxy-all">全部代理</n-radio-button>
        </n-radio-group>
        <p v-if="effectiveNote" class="lock-note">{{ effectiveNote }}</p>
        <div v-for="item in effectiveItems" :key="item.policy_id" class="rule-row">
          <div class="rule-main"><b>{{ item.name }}</b><span>{{ item.status === 'applied' ? '已生效' : '已跳过' }} {{ item.reason }}</span></div>
          <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
        </div>
      </section>

      <div class="routing-foot">
        <span>{{ dirty ? '已修改，客户端更新订阅后生效（默认每 12 小时自动更新）' : '修改后需在客户端更新订阅才生效' }}</span>
        <n-button v-if="dirty" size="small" type="primary" @click="copySub">复制订阅链接</n-button>
      </div>
    </template>

    <n-drawer v-model:show="drawer" :width="drawerW" placement="right">
      <n-drawer-content :title="editing ? '编辑规则' : '添加规则'" closable>
        <div class="field">
          <label for="rule-name">名称</label>
          <n-input id="rule-name" v-model:value="form.name" maxlength="40" placeholder="例如：公司网站" />
        </div>
        <div class="field">
          <span id="rule-action">动作</span>
          <n-radio-group v-model:value="form.action" name="action" aria-labelledby="rule-action">
            <n-radio-button value="proxy">代理</n-radio-button>
            <n-radio-button value="direct">直连</n-radio-button>
            <n-radio-button value="block">拦截</n-radio-button>
            <n-radio-button value="ai">AI 节点</n-radio-button>
          </n-radio-group>
        </div>
        <n-alert v-if="form.action === 'ai' && view && !view.has_ai_nodes" type="warning" class="block">
          你目前没有 AI 节点，该规则暂不生效。
        </n-alert>
        <div class="field">
          <label for="rule-text">内容</label>
          <n-input
            id="rule-text"
            v-model:value="form.text"
            type="textarea"
            :autosize="{ minRows: 8, maxRows: 16 }"
            placeholder="每行一条，例如：openai.com 或 DOMAIN-SUFFIX,openai.com"
            @update:value="scheduleParse"
          />
          <p class="parse-line" aria-live="polite">{{ parseSummary }}</p>
          <ul v-if="parseIssues.length" class="issues">
            <li v-for="issue in parseIssues.slice(0, 8)" :key="`${issue.line}-${issue.message}`">
              {{ issue.line ? `第 ${issue.line} 行：` : '' }}{{ issue.message }}
            </li>
          </ul>
        </div>
        <div class="drawer-actions">
          <span v-if="dirtyForm" class="save-state">有未保存的修改</span>
          <n-button @click="drawer = false">取消</n-button>
          <n-button type="primary" :loading="saving" :disabled="!canSave" @click="save">保存</n-button>
        </div>
      </n-drawer-content>
    </n-drawer>
    <RoutingImport v-if="view" v-model:show="importer" :url-enabled="view.permissions.user_url_import" :version="view.version" @saved="load" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import {
  NAlert, NButton, NDrawer, NDrawerContent, NEmpty, NInput, NPopconfirm,
  NRadioButton, NRadioGroup, NResult, NSkeleton, NSwitch, NTag, useDialog, useMessage,
} from 'naive-ui'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'
import RoutingImport from '@/components/RoutingImport.vue'
import { copyText } from '@/utils/clipboard'

interface AdminRule {
  id: number
  rule_set_id: number
  name: string
  description: string
  action: string
  control: 'locked' | 'optional'
  enabled: boolean
  entry_count: number
  source: string
}
interface OwnRule {
  id: number
  rule_set_id: number
  name: string
  description: string
  action: string
  enabled: boolean
  sort_order: number
  entry_count: number
  source_kind: string
  fetch_error: string
  opaque?: boolean
  text?: string
}
interface RoutingView {
  version: number
  enabled: boolean
  permissions: { user_rules: boolean; user_import: boolean; user_url_import: boolean }
  has_ai_nodes: boolean
  admin_rules: AdminRule[]
  my_rules: OwnRule[]
}
interface RoutingPayload extends Omit<RoutingView, 'admin_rules' | 'my_rules'> {
  admin_rules: AdminRule[] | null
  my_rules: OwnRule[] | null
}
interface ParseIssue { line?: number; message: string }
interface ApiErr { message?: string; status?: number }

const hintKey = 'qz_routing_hint_dismissed'
const message = useMessage()
const dialog = useDialog()
const loading = ref(true)
const loadError = ref('')
const view = ref<RoutingView | null>(null)
const rowBusy = ref(0)
const dirty = ref(false)
const drawer = ref(false)
const editing = ref<OwnRule | null>(null)
const saving = ref(false)
const textReady = ref(true)
const isMobile = ref(false)
const dragId = ref<number | null>(null)
const showHint = ref(true)
const form = reactive({ name: '', text: '', action: 'proxy', enabled: true })
const formSnapshot = ref('')
const parseSummary = ref('识别 0 条')
const parseRejected = ref(true)
const parseIssues = ref<ParseIssue[]>([])
const samples = reactive({ open: 0, loading: false, items: [] as { type: string; value: string }[] })
let parseTimer = 0

const locked = computed(() => (view.value?.admin_rules || []).filter(item => item.control === 'locked'))
const optional = computed(() => (view.value?.admin_rules || []).filter(item => item.control === 'optional'))
const canEdit = computed(() => Boolean(view.value?.permissions.user_rules))
const canImport = computed(() => canEdit.value && Boolean(view.value?.permissions.user_import))
const importer = ref(false)
const effectiveProfile = ref('cn-direct')
const effectiveItems = ref<{ policy_id: number; name: string; action: string; status: string; reason: string }[]>([])
const effectiveNote = ref('')
const drawerW = computed(() => isMobile.value ? '100%' : 480)
const dirtyForm = computed(() => JSON.stringify(form) !== formSnapshot.value)
const canSave = computed(() => canEdit.value && textReady.value && form.name.trim() !== '' && !parseRejected.value && !saving.value)

function actionLabel(action: string) {
  return ({ proxy: '代理', direct: '直连', block: '拦截', ai: 'AI' } as Record<string, string>)[action] || action
}
function actionType(action: string): 'info' | 'success' | 'error' | 'warning' | 'default' {
  if (action === 'proxy') return 'info'
  if (action === 'direct') return 'success'
  if (action === 'block') return 'error'
  if (action === 'ai') return 'warning'
  return 'default'
}
function typeLabel(type: string) {
  return ({
    domain: '域名', domain_suffix: '域名后缀', domain_keyword: '域名关键词', domain_regex: '正则',
    ip_cidr: 'IP 段', geosite: 'geosite', geoip: 'geoip', port: '端口', port_range: '端口范围', network: '网络',
  } as Record<string, string>)[type] || type
}
function countLabel(n: number) {
  if (n >= 10000) {
    const value = Math.round((n / 10000) * 10) / 10
    return `${value} 万条`
  }
  return `${n} 条`
}
function detailLine(item: AdminRule) {
  return [item.description, countLabel(item.entry_count)].filter(Boolean).join(' · ')
}
function ownLine(item: OwnRule) {
  const bits = [countLabel(item.entry_count)]
  if (item.fetch_error) bits.push(`上次刷新失败：${item.fetch_error}`)
  return bits.join(' · ')
}
function errText(err: unknown, fallback: string) {
  const text = (err as ApiErr)?.message
  return text && text.trim() ? text : fallback
}
function checkMobile() { isMobile.value = window.matchMedia('(max-width: 768px)').matches }
function dismissHint() {
  showHint.value = false
  try { localStorage.setItem(hintKey, '1') } catch { /* private mode */ }
}

async function loadEffective() {
  try {
    const data = await apiGet<{ items?: { policy_id: number; name: string; action: string; status: string; reason: string }[]; note?: string }>(`/api/user/routing/effective?profile=${effectiveProfile.value}`)
    effectiveItems.value = data?.items || []
    effectiveNote.value = data?.note || ''
  } catch {
    effectiveItems.value = []
  }
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const data = await apiGet<RoutingPayload>('/api/user/routing')
    view.value = {
      ...data,
      admin_rules: data.admin_rules ?? [],
      my_rules: data.my_rules ?? [],
    }
    await loadEffective()
  } catch (err) {
    const status = (err as ApiErr)?.status
    loadError.value = status === 403 ? '需要登录' : errText(err, '网络异常，请重试')
  } finally {
    loading.value = false
  }
}

async function onWriteError(err: unknown) {
  const status = (err as ApiErr)?.status
  if (status === 409 && !String((err as ApiErr)?.message || '').includes('内容相同')) {
    message.warning('规则已被修改，已为你刷新')
    await load()
    return
  }
  message.error(errText(err, '保存失败'))
}

async function togglePref(item: AdminRule, value: boolean) {
  if (!view.value) return
  const prev = item.enabled
  item.enabled = value
  rowBusy.value = item.id
  try {
    const res = await apiPut<{ version: number }>(`/api/user/routing/policies/${item.id}/pref`, {
      enabled: value, version: view.value.version,
    })
    view.value.version = res.version
    dirty.value = true
  } catch (err) {
    item.enabled = prev
    await onWriteError(err)
  } finally {
    rowBusy.value = 0
  }
}

async function toggleOwn(item: OwnRule, value: boolean) {
  if (!view.value || !canEdit.value) return
  const prev = item.enabled
  item.enabled = value
  rowBusy.value = item.id
  try {
    const res = await apiPut<{ version: number }>(`/api/user/routing/rules/${item.id}`, {
      version: view.value.version, name: item.name, action: item.action, enabled: value,
    })
    view.value.version = res.version
    dirty.value = true
  } catch (err) {
    item.enabled = prev
    await onWriteError(err)
  } finally {
    rowBusy.value = 0
  }
}

function onDragStart(item: OwnRule) { dragId.value = item.id }
async function onDrop(target: OwnRule) {
  const from = dragId.value
  dragId.value = null
  if (!view.value || from == null || from === target.id) return
  const ids = view.value.my_rules.map(item => item.id)
  const at = ids.indexOf(from)
  const to = ids.indexOf(target.id)
  if (at < 0 || to < 0) return
  ids.splice(at, 1)
  ids.splice(to, 0, from)
  await reorder(ids)
}
async function move(item: OwnRule, dir: number) {
  if (!view.value) return
  const ids = view.value.my_rules.map(row => row.id)
  const at = ids.indexOf(item.id)
  const to = at + dir
  if (at < 0 || to < 0 || to >= ids.length) return
  const [moved] = ids.splice(at, 1)
  ids.splice(to, 0, moved)
  await reorder(ids)
}
async function reorder(ids: number[]) {
  if (!view.value) return
  const previous = view.value.my_rules.slice()
  const byID = new Map(previous.map(item => [item.id, item]))
  view.value.my_rules = ids.map(id => byID.get(id)).filter((item): item is OwnRule => Boolean(item))
  try {
    const res = await apiPost<{ version: number }>('/api/user/routing/rules/reorder', { version: view.value.version, ids })
    view.value.version = res.version
    dirty.value = true
  } catch (err) {
    view.value.my_rules = previous
    await onWriteError(err)
  }
}

async function remove(item: OwnRule) {
  if (!view.value) return
  try {
    const res = await apiDelete<{ version: number }>(`/api/user/routing/rules/${item.id}?version=${view.value.version}`)
    view.value.version = res.version
    dirty.value = true
    message.success('已删除')
    await load()
  } catch (err) {
    await onWriteError(err)
  }
}

function openCreate() {
  editing.value = null
  textReady.value = true
  Object.assign(form, { name: '', text: '', action: 'proxy', enabled: true })
  parseSummary.value = '识别 0 条'
  parseRejected.value = true
  parseIssues.value = []
  formSnapshot.value = JSON.stringify(form)
  drawer.value = true
}
async function openEdit(item: OwnRule) {
  editing.value = item
  textReady.value = false
  Object.assign(form, { name: item.name, text: '', action: item.action, enabled: item.enabled })
  parseSummary.value = '正在读取'
  parseRejected.value = true
  parseIssues.value = []
  drawer.value = true
  try {
    const full = await apiGet<OwnRule>(`/api/user/routing/rules/${item.id}`)
    form.text = full.text || ''
    textReady.value = true
    formSnapshot.value = JSON.stringify(form)
    scheduleParse(form.text)
  } catch (err) {
    message.error(errText(err, '无法读取规则内容'))
    drawer.value = false
  }
}

function scheduleParse(text: string) {
  window.clearTimeout(parseTimer)
  parseTimer = window.setTimeout(() => runParse(text), 400)
}
async function runParse(text: string) {
  if (!text.trim()) {
    parseSummary.value = '识别 0 条 · 跳过 0 行'
    parseRejected.value = true
    parseIssues.value = []
    return
  }
  try {
    const res = await apiPost<{ rejected?: boolean; reject_reason?: string; stats?: { accepted: number; skipped: number }; issues?: ParseIssue[] }>('/api/user/routing/parse', { text })
    const accepted = res?.stats?.accepted || 0
    parseRejected.value = Boolean(res?.rejected) || accepted < 1
    parseIssues.value = res?.issues || []
    parseSummary.value = `识别 ${accepted} 条 · 跳过 ${res?.stats?.skipped || 0} 行${res?.reject_reason ? ' · ' + res.reject_reason : ''}`
  } catch (err) {
    parseRejected.value = true
    parseSummary.value = errText(err, '无法识别')
  }
}

async function save() {
  if (!view.value || !canSave.value) return
  saving.value = true
  const body: Record<string, unknown> = {
    version: view.value.version,
    name: form.name.trim(),
    action: form.action,
    enabled: form.enabled,
    text: form.text,
    allow_duplicate: false,
  }
  const send = () => editing.value
    ? apiPut<{ version: number }>(`/api/user/routing/rules/${editing.value.id}`, body)
    : apiPost<{ version: number }>('/api/user/routing/rules', body)
  try {
    const res = await send()
    view.value.version = res.version
    dirty.value = true
    drawer.value = false
    message.success('已保存。客户端更新订阅后生效')
    await load()
  } catch (err) {
    const status = (err as ApiErr)?.status
    const text = (err as ApiErr)?.message || ''
    if (status === 409 && text.includes('内容相同')) {
      dialog.warning({
        title: '内容相同',
        content: text,
        positiveText: '仍要创建',
        negativeText: '取消',
        onPositiveClick: async () => {
          body.allow_duplicate = true
          try {
            const res = await send()
            if (view.value) view.value.version = res.version
            dirty.value = true
            drawer.value = false
            await load()
          } catch (again) {
            await onWriteError(again)
          }
        },
      })
      return
    }
    await onWriteError(err)
  } finally {
    saving.value = false
  }
}

async function toggleSample(id: number, setID: number) {
  if (samples.open === id) {
    samples.open = 0
    samples.items = []
    return
  }
  samples.open = id
  samples.loading = true
  samples.items = []
  try {
    const page = await apiGet<{ items?: { type: string; value: string }[] }>(`/api/user/routing/rule-sets/${setID}/entries?limit=20`)
    samples.items = page?.items || []
  } catch (err) {
    message.error(errText(err, '条目加载失败'))
    samples.open = 0
  } finally {
    samples.loading = false
  }
}

async function copySub() {
  try {
    const sub = await apiGet<{ url?: string }>('/api/user/subscription')
    const base = sub?.url || ''
    if (!base) { message.warning('暂无订阅'); return }
    const url = new URL(base, window.location.origin)
    url.searchParams.set('profile', 'cn-direct')
    if (await copyText(url.toString())) message.success('已复制智能分流订阅')
    else message.error('复制失败，请到订阅管理页复制')
  } catch (err) {
    message.error(errText(err, '复制失败'))
  }
}

onMounted(() => {
  try { showHint.value = localStorage.getItem(hintKey) !== '1' } catch { showHint.value = true }
  checkMobile()
  window.addEventListener('resize', checkMobile)
  load()
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', checkMobile)
  window.clearTimeout(parseTimer)
})
</script>

<style scoped>
.routing-page { min-width: 0; max-width: 100%; }
.page-title { font-size: 21px; margin: 0 0 4px; color: var(--text); }
.page-sub, .crumb { color: var(--text-2); margin: 0 0 8px; }
.crumb a { color: var(--accent); }
.block { margin-bottom: 12px; }
.panel {
  margin-bottom: 12px; padding: 12px 14px;
  border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card);
}
.sec-caption { margin-left: 8px; color: var(--text-3); font-size: 12px; }
.card-head, .routing-foot, .drawer-actions, .row-actions {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
}
.group h4 { margin: 8px 0; font-size: 13px; font-weight: 650; color: var(--text-2); }
.sec-title { margin: 0; font-size: 14px; font-weight: 650; color: var(--text); }
.rule-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  min-width: 0; min-height: 44px; margin-bottom: 8px; padding: 10px 12px;
  border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card);
}
.rule-main { flex: 1 1 160px; min-width: 0; }
.rule-main b, .rule-main span { display: block; overflow-wrap: anywhere; }
.rule-main span, .lock-note, .parse-line, .save-state { color: var(--text-3); font-size: 12px; }
.sample { flex-basis: 100%; margin: 0; padding-left: 18px; color: var(--text-2); font-size: 12px; }
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.issues { margin: 0; padding-left: 18px; color: var(--text-2); font-size: 12px; }
.drag-handle {
  min-width: 40px; min-height: 40px; border: 0; background: transparent; color: var(--text-3); cursor: grab;
}
.routing-foot {
  position: sticky; bottom: 0; padding: 10px 0; background: var(--bg); color: var(--text-2); font-size: 13px;
}
@media (max-width: 768px) {
  .drag-handle { display: none; }
  .rule-row { align-items: flex-start; }
}
</style>
