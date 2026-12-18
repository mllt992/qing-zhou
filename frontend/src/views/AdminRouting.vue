<template>
  <div class="routing-page">
    <div class="page-head">
      <div>
        <h2 class="page-title">分流规则</h2>
        <p class="page-sub">订阅渲染时叠加在模板之上；只对智能分流和旧链接生效，全部代理链接不受影响。</p>
      </div>
      <div class="page-actions">
        <label class="overlay-switch">
          <span>叠加规则</span>
          <n-switch :value="overlayEnabled" :loading="overlaySaving" :disabled="loading || !!loadError" aria-label="叠加规则总开关" @update:value="setOverlay" />
        </label>
        <n-button :disabled="!!loadError" @click="previewOpen = true">预览</n-button>
        <n-button :disabled="!!loadError" @click="importer = true">导入</n-button>
        <n-button type="primary" :disabled="!!loadError" @click="openCreate">新建规则</n-button>
      </div>
    </div>

    <n-alert v-if="!loading && !overlayEnabled" type="warning" style="margin-bottom: 12px">
      已停用：所有订阅恢复为升级前输出
    </n-alert>

    <div v-if="loading" class="resource-overview" aria-hidden="true">
      <n-skeleton v-for="n in 4" :key="n" height="72px" :sharp="false" />
    </div>
    <div v-else-if="!loadError" class="resource-overview" aria-live="polite">
      <div class="resource-metric"><b>{{ items.length }}</b><span>规则（锁定 {{ lockedCount }} / 可选 {{ optionalCount }}）</span></div>
      <div class="resource-metric"><b>{{ stats.rule_sets }}</b><span>规则集</span></div>
      <div class="resource-metric"><b>{{ stats.users_with_rules }}</b><span>有自建规则的用户</span></div>
      <div class="resource-metric"><b>v{{ version }}</b><span>规则库版本</span></div>
    </div>

    <n-tabs v-model:value="tab" type="line" animated>
      <n-tab-pane name="stack" tab="策略栈">
        <n-skeleton v-if="loading" text :repeat="6" />
        <n-result v-else-if="loadError" status="error" :title="loadError" description="规则没有加载出来">
          <template #footer><n-button @click="load">重试</n-button></template>
        </n-result>
        <template v-else>
          <div class="fixed-block">
            <strong>系统保护</strong>
            <span>节点域名直连 · DNS 劫持 · AI 守护</span>
            <em>系统</em>
          </div>
          <div class="fixed-block">
            <strong>模板规则</strong>
            <span>广告拦截 · 局域网直连</span>
            <router-link to="/admin/settings?section=settings-template">到「订阅模板」编辑</router-link>
          </div>

          <section class="stack-section" aria-label="管理员锁定">
            <div class="section-head">
              <h3>管理员锁定（用户不可改）</h3>
              <n-button size="small" @click="openCreateIn('admin_locked')">添加到此组</n-button>
            </div>
            <p v-if="!locked.length" class="routing-note">这一组还没有规则。锁定的规则用户不能关闭。</p>
            <article v-for="(item, index) in locked" :key="item.id" class="stack-row"
              :draggable="!isMobile" @dragstart="onDragStart(item)" @dragover.prevent @drop="onDrop(item, 'admin_locked')">
              <button type="button" class="drag-handle" aria-label="拖动排序" tabindex="0">⋮⋮</button>
              <div class="stack-name">
                <b>{{ item.name }}</b>
                <span>{{ sourceLine(item) }}</span>
              </div>
              <div class="stack-meta">
                <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
                <span class="routing-note">{{ controlLabel(item.user_control) }} · {{ item.entry_count }} 条</span>
                <label class="overlay-switch">
                  <n-switch :value="item.enabled" :loading="rowBusy === item.id" :aria-label="`${item.name}：${item.enabled ? '关闭' : '开启'}`" @update:value="(v: boolean) => toggleEnabled(item, v)" />
                </label>
                <n-button size="small" :disabled="index === 0" :aria-label="`${item.name} 上移`" @click="move(item, -1)">上移</n-button>
                <n-button size="small" :disabled="index === locked.length - 1" :aria-label="`${item.name} 下移`" @click="move(item, 1)">下移</n-button>
                <n-button size="small" quaternary :aria-label="`${item.name} 编辑`" @click="openEdit(item)">编辑</n-button>
                <n-popconfirm @positive-click="remove(item)">
                  <template #trigger><n-button size="small" quaternary type="error" :aria-label="`${item.name} 删除`">删除</n-button></template>
                  删除「{{ item.name }}」？引用它的策略会一起去掉。
                </n-popconfirm>
              </div>
            </article>
          </section>

          <div class="fixed-block">
            <strong>用户自建规则</strong>
            <span>用户自己排序。当前 {{ stats.users_with_rules }} 位用户共 {{ stats.user_rules }} 条。</span>
            <label class="overlay-switch">
              <span>允许自建</span>
              <n-switch :value="settings.user_rules_enabled" aria-label="允许用户自建规则" @update:value="setUserRules" />
            </label>
          </div>

          <section class="stack-section" aria-label="管理员可选">
            <div class="section-head">
              <h3>管理员可选（用户可开关）</h3>
              <n-button size="small" @click="openCreateIn('admin_optional')">添加到此组</n-button>
            </div>
            <p v-if="!optional.length" class="routing-note">这一组还没有规则。可选规则默认状态由你决定，用户可以改。</p>
            <article v-for="(item, index) in optional" :key="item.id" class="stack-row"
              :draggable="!isMobile" @dragstart="onDragStart(item)" @dragover.prevent @drop="onDrop(item, 'admin_optional')">
              <button type="button" class="drag-handle" aria-label="拖动排序">⋮⋮</button>
              <div class="stack-name">
                <b>{{ item.name }}</b>
                <span>{{ sourceLine(item) }}</span>
              </div>
              <div class="stack-meta">
                <n-tag :type="actionType(item.action)" size="small">{{ actionLabel(item.action) }}</n-tag>
                <span class="routing-note">{{ controlLabel(item.user_control) }} · {{ item.entry_count }} 条</span>
                <n-switch :value="item.enabled" :loading="rowBusy === item.id" :aria-label="`${item.name}：${item.enabled ? '关闭' : '开启'}`" @update:value="(v: boolean) => toggleEnabled(item, v)" />
                <n-button size="small" :disabled="index === 0" :aria-label="`${item.name} 上移`" @click="move(item, -1)">上移</n-button>
                <n-button size="small" :disabled="index === optional.length - 1" :aria-label="`${item.name} 下移`" @click="move(item, 1)">下移</n-button>
                <n-button size="small" quaternary :aria-label="`${item.name} 编辑`" @click="openEdit(item)">编辑</n-button>
                <n-popconfirm @positive-click="remove(item)">
                  <template #trigger><n-button size="small" quaternary type="error" :aria-label="`${item.name} 删除`">删除</n-button></template>
                  删除「{{ item.name }}」？
                </n-popconfirm>
              </div>
            </article>
          </section>

          <n-empty v-if="!items.length" description="还没有分流规则" style="margin: 8px 0 16px">
            <template #extra>
              <n-button type="primary" @click="openCreate">新建规则</n-button>
              <p class="routing-note">没有规则时，订阅与升级前完全一致。</p>
            </template>
          </n-empty>

          <div class="fixed-block">
            <strong>基础模式</strong>
            <span>智能分流：大陆直连；旧链接：不加大陆直连。全部代理不使用上面的任何规则。</span>
          </div>
          <div class="fixed-block">
            <strong>兜底</strong>
            <span>剩下的流量走代理。</span>
          </div>
        </template>
      </n-tab-pane>

      <n-tab-pane name="sets" tab="规则集">
        <AdminRoutingLibrary section="sets" :version="version" @changed="load" />
      </n-tab-pane>
      <n-tab-pane name="presets" tab="预设">
        <AdminRoutingLibrary section="presets" :version="version" @changed="load" />
      </n-tab-pane>
      <n-tab-pane name="settings" tab="权限与限额">
        <n-result v-if="loadError" status="error" :title="loadError">
          <template #footer><n-button @click="load">重试</n-button></template>
        </n-result>
        <n-form v-else label-placement="top">
          <n-form-item label="允许用户自建规则">
            <n-switch :value="draft.user_rules_enabled" aria-label="允许用户自建规则" @update:value="setDraftUserRules" />
          </n-form-item>
          <n-form-item label="允许用户导入文件或粘贴">
            <n-switch v-model:value="draft.user_import_enabled" :disabled="!draft.user_rules_enabled" aria-label="允许用户导入文件或粘贴" />
          </n-form-item>
          <n-form-item label="允许用户通过 URL 导入">
            <div>
              <n-switch v-model:value="draft.user_url_import_enabled" :disabled="!draft.user_rules_enabled" aria-label="允许用户通过 URL 导入" />
              <p class="routing-note">默认关闭。面板会代为抓取该地址，并拒绝内网地址。</p>
            </div>
          </n-form-item>
          <n-form-item label="用户规则集数量">
            <n-input-number v-model:value="draft.user_sets" :min="1" :max="500" />
          </n-form-item>
          <n-form-item label="用户单个规则集条目数">
            <n-input-number v-model:value="draft.user_entries" :min="1" :max="200000" />
          </n-form-item>
          <n-form-item label="用户单次导入大小（MiB）">
            <n-input-number v-model:value="draft.user_mib" :min="0.1" :max="8" :step="0.1" :status="draft.user_mib > 8 ? 'error' : undefined" />
          </n-form-item>
          <n-form-item label="用户 URL 导入次数（每小时）">
            <n-input-number v-model:value="draft.url_per_hour" :min="1" :max="1000" />
          </n-form-item>
          <n-form-item label="管理员规则集数量">
            <n-input-number v-model:value="draft.admin_sets" :min="1" :max="5000" />
          </n-form-item>
          <n-form-item label="管理员单个规则集条目数">
            <n-input-number v-model:value="draft.admin_entries" :min="1" :max="1000000" />
          </n-form-item>
          <n-form-item label="管理员单次导入大小（MiB）">
            <n-input-number v-model:value="draft.admin_mib" :min="0.1" :max="8" :step="0.1" :status="draft.admin_mib > 8 ? 'error' : undefined" />
          </n-form-item>
          <p class="routing-note">导入大小不能超过请求体上限 8 MiB。手动粘贴最多 2,000 条；更大的列表请用导入，订阅里只写面板地址。</p>
          <div class="sticky-actions">
            <span class="save-state">{{ settingsDirty ? '有未保存的修改' : '已保存' }}</span>
            <n-button @click="resetDraft">取消</n-button>
            <n-button type="primary" :loading="settingsSaving" :disabled="!settingsDirty || limitsInvalid" @click="saveSettings">保存</n-button>
          </div>
        </n-form>
      </n-tab-pane>
    </n-tabs>

    <n-drawer v-model:show="drawer" :width="drawerW" placement="right">
      <n-drawer-content :title="editing ? '编辑规则' : '新建规则'" closable>
        <n-alert v-if="editing && editing.ref_count > 1" type="warning" style="margin-bottom: 12px">
          该规则集被 {{ editing.ref_count }} 条规则使用，修改匹配内容会影响全部。
        </n-alert>
        <n-form class="rule-form" label-placement="top">
          <n-form-item label="名称" :feedback="nameError" :validation-status="nameError ? 'error' : undefined">
            <n-input v-model:value="form.name" maxlength="40" placeholder="例如：公司内网域名" />
          </n-form-item>
          <n-form-item label="说明">
            <n-input v-model:value="form.description" maxlength="200" placeholder="选填" />
          </n-form-item>
          <n-form-item v-if="editing && editing.entry_count > 2000" label="匹配内容">
            <div class="large-set">
              <p class="routing-note">共 {{ editing.entry_count }} 条。内容太大，这里只显示摘要，请用「替换内容」整体更换。</p>
              <RoutingEntries :set-id="editing.rule_set_id" admin />
              <n-button size="small" @click="importer = true">替换内容</n-button>
            </div>
          </n-form-item>
          <RoutingMatchField v-else v-model="form.text" appearance="form" :rows="8" />
          <p class="routing-note" aria-live="polite">{{ parseSummary }}</p>
          <n-collapse v-if="parseIssues.length" style="margin-bottom: 12px">
            <n-collapse-item title="查看问题" name="issues">
              <p v-for="issue in parseIssues" :key="`${issue.line}-${issue.message}`" class="routing-note">
                <template v-if="issue.line">第 {{ issue.line }} 行：</template>{{ issue.message }}
              </p>
            </n-collapse-item>
          </n-collapse>
          <n-form-item label="动作">
            <n-radio-group v-model:value="form.action">
              <n-radio-button value="proxy">代理</n-radio-button>
              <n-radio-button value="direct">直连</n-radio-button>
              <n-radio-button value="block">拦截</n-radio-button>
              <n-radio-button value="ai">AI 节点</n-radio-button>
            </n-radio-group>
            <p class="routing-note">AI 只对有 AI 节点的用户生效，其他人会跳过这条规则。</p>
          </n-form-item>
          <n-form-item label="用户能开关吗？">
            <n-radio-group v-model:value="form.canToggle">
              <n-radio :value="true">能</n-radio>
              <n-radio :value="false">不能</n-radio>
            </n-radio-group>
          </n-form-item>
          <n-form-item :label="form.canToggle ? '默认状态' : '是否启用'">
            <n-radio-group v-if="form.canToggle" v-model:value="form.defaultOn">
              <n-radio :value="true">开</n-radio>
              <n-radio :value="false">关</n-radio>
            </n-radio-group>
            <n-switch v-else v-model:value="form.enabled" aria-label="是否启用这条规则" />
            <p class="routing-note">{{ permissionHint }}</p>
          </n-form-item>
        </n-form>
        <div class="sticky-actions">
          <span class="save-state">{{ drawerDirty ? '有未保存的修改' : '' }}</span>
          <n-button @click="drawer = false">取消</n-button>
          <n-button type="primary" :loading="saving" :disabled="!canSave" @click="save">保存</n-button>
        </div>
      </n-drawer-content>
    </n-drawer>
    <RoutingImport v-model:show="importer" admin url-enabled :version="version" @saved="load" />
    <n-drawer v-model:show="previewOpen" :width="isMobile ? '100%' : 720">
      <n-drawer-content title="预览" closable>
        <p class="routing-note">以某个用户的身份查看叠加规则，不含节点和凭据。</p>
        <n-input v-model:value="previewUser" placeholder="用户编号" aria-label="预览用户编号" />
        <n-radio-group v-model:value="previewProfile" name="preview-profile">
          <n-radio-button value="cn-direct">智能分流</n-radio-button>
          <n-radio-button value="proxy-all">全部代理</n-radio-button>
          <n-radio-button value="legacy">旧链接</n-radio-button>
        </n-radio-group>
        <n-radio-group v-model:value="previewFormat" name="preview-format">
          <n-radio-button value="clash">Clash</n-radio-button>
          <n-radio-button value="singbox">sing-box</n-radio-button>
          <n-radio-button value="surge">Surge</n-radio-button>
        </n-radio-group>
        <n-button type="primary" :loading="previewing" @click="runPreview">生成预览</n-button>
        <n-alert v-if="previewNote" type="info">{{ previewNote }}</n-alert>
        <ul class="issues">
          <li v-for="item in previewItems" :key="item.policy_id">{{ item.name }} · {{ item.status === 'applied' ? '已生效' : '已跳过' }} {{ item.reason }}</li>
        </ul>
        <pre class="preview-snippet">{{ previewSnippet }}</pre>
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  NAlert, NButton, NCollapse, NCollapseItem, NDrawer, NDrawerContent, NEmpty, NForm, NFormItem,
  NInput, NInputNumber, NPopconfirm, NRadio, NRadioButton, NRadioGroup, NResult, NSkeleton,
  NSwitch, NTabPane, NTabs, NTag, useDialog, useMessage,
} from 'naive-ui'
import { apiDelete, apiGet, apiPost, apiPut } from '@/api'
import AdminRoutingLibrary from '@/components/AdminRoutingLibrary.vue'
import RoutingImport from '@/components/RoutingImport.vue'
import RoutingEntries from '@/components/RoutingEntries.vue'
import RoutingMatchField from '@/components/RoutingMatchField.vue'

interface Policy {
  id: number
  rule_set_id: number
  name: string
  description: string
  action: string
  tier: string
  user_control: string
  sort_order: number
  enabled: boolean
  entry_count: number
  source_kind: string
  preset_key: string
  ref_count: number
  fetch_error: string
}
interface Stats {
  rule_sets: number
  locked: number
  optional: number
  users_with_rules: number
  user_rules: number
}
interface Settings {
  version: number
  overlay_enabled: boolean
  user_rules_enabled: boolean
  user_import_enabled: boolean
  user_url_import_enabled: boolean
  limits: {
    user: { max_rule_sets: number; max_entries: number; max_import_bytes: number; url_imports_per_hour?: number }
    admin: { max_rule_sets: number; max_entries: number; max_import_bytes: number }
  }
  stats: Stats
}
interface ParseIssue { line?: number; message: string }
interface ApiErr { message?: string; status?: number }

const route = useRoute()
const router = useRouter()
const message = useMessage()
const dialog = useDialog()

const loading = ref(true)
const loadError = ref('')
const items = ref<Policy[]>([])
const version = ref(0)
const overlayEnabled = ref(true)
const overlaySaving = ref(false)
const stats = ref<Stats>({ rule_sets: 0, locked: 0, optional: 0, users_with_rules: 0, user_rules: 0 })
const settings = ref<Settings>(emptySettings())
const draft = reactive(draftFrom(emptySettings()))
const settingsSaving = ref(false)
const rowBusy = ref(0)
const drawer = ref(false)
const editing = ref<Policy | null>(null)
const saving = ref(false)
const parseSummary = ref('识别 0 条')
const parseRejected = ref(false)
const parseAccepted = ref(0)
const parseIssues = ref<ParseIssue[]>([])
const form = reactive({ name: '', description: '', text: '', action: 'proxy', canToggle: true, defaultOn: true, enabled: true })
const formSnapshot = ref('')
const isMobile = ref(false)
const dragId = ref<number | null>(null)
let parseTimer = 0

const importer = ref(false)
const previewOpen = ref(false)
const previewUser = ref('')
const previewProfile = ref('cn-direct')
const previewFormat = ref('clash')
const previewing = ref(false)
const previewNote = ref('')
const previewSnippet = ref('')
const previewItems = ref<{ policy_id: number; name: string; status: string; reason: string }[]>([])
const tab = computed({
  get: () => ['settings', 'sets', 'presets'].includes(String(route.query.tab)) ? String(route.query.tab) : 'stack',
  set: (value: string) => { router.replace({ query: { ...route.query, tab: value } }) },
})
const drawerW = computed(() => isMobile.value ? '100%' : 520)
const locked = computed(() => items.value.filter(item => item.tier === 'admin_locked'))
const optional = computed(() => items.value.filter(item => item.tier === 'admin_optional'))
const lockedCount = computed(() => locked.value.length)
const optionalCount = computed(() => optional.value.length)
const settingsDirty = computed(() => JSON.stringify(draft) !== JSON.stringify(draftFrom(settings.value)))
const limitsInvalid = computed(() => draft.user_mib > 8 || draft.admin_mib > 8 || draft.user_mib > draft.admin_mib)
const nameError = computed(() => {
  const name = form.name.trim()
  if (!name) return ''
  if ([...name].length > 40) return '名称最多 40 个字'
  return ''
})
const drawerDirty = computed(() => JSON.stringify(formState()) !== formSnapshot.value)
const permissionHint = computed(() => {
  if (!form.canToggle) return form.enabled ? '显示在「管理员锁定」组，强制开启' : '显示在「管理员锁定」组，管理员已关闭'
  return form.defaultOn ? '显示在「管理员可选」组，默认开' : '显示在「管理员可选」组，默认关'
})
const largeEditing = computed(() => Boolean(editing.value && editing.value.entry_count > 2000))
const canSave = computed(() => {
  if (!form.name.trim() || nameError.value || saving.value) return false
  if (largeEditing.value) return true
  if (!form.text.trim()) return false
  if (parseRejected.value || parseAccepted.value < 1) return false
  return true
})

function emptySettings(): Settings {
  return {
    version: 0, overlay_enabled: true, user_rules_enabled: true, user_import_enabled: true, user_url_import_enabled: false,
    limits: {
      user: { max_rule_sets: 20, max_entries: 20000, max_import_bytes: 1048576, url_imports_per_hour: 10 },
      admin: { max_rule_sets: 500, max_entries: 200000, max_import_bytes: 5242880 },
    },
    stats: { rule_sets: 0, locked: 0, optional: 0, users_with_rules: 0, user_rules: 0 },
  }
}
function draftFrom(src: Settings) {
  return {
    user_rules_enabled: src.user_rules_enabled,
    user_import_enabled: src.user_import_enabled,
    user_url_import_enabled: src.user_url_import_enabled,
    user_sets: src.limits.user.max_rule_sets,
    user_entries: src.limits.user.max_entries,
    user_mib: Math.round((src.limits.user.max_import_bytes / 1048576) * 10) / 10,
    url_per_hour: src.limits.user.url_imports_per_hour || 10,
    admin_sets: src.limits.admin.max_rule_sets,
    admin_entries: src.limits.admin.max_entries,
    admin_mib: Math.round((src.limits.admin.max_import_bytes / 1048576) * 10) / 10,
  }
}
function resetDraft() { Object.assign(draft, draftFrom(settings.value)) }
function formState() {
  return { name: form.name, description: form.description, text: form.text, action: form.action, canToggle: form.canToggle, defaultOn: form.defaultOn, enabled: form.enabled }
}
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
function controlLabel(control: string) {
  return ({ locked_on: '强制开启', locked_off: '强制关闭', optional_on: '默认开', optional_off: '默认关' } as Record<string, string>)[control] || control
}
function sourceLine(item: Policy) {
  const kind = ({ manual: '手动', preset: '预设', text: '粘贴', file: '文件', url: 'URL' } as Record<string, string>)[item.source_kind] || item.source_kind
  const bits = [kind, item.description, item.fetch_error ? `上次刷新失败：${item.fetch_error}` : ''].filter(Boolean)
  return bits.join(' · ')
}
function checkMobile() { isMobile.value = window.matchMedia('(max-width: 768px)').matches }
function errText(err: unknown, fallback: string) {
  const e = err as ApiErr
  if (e?.status === 403) return '需要管理员权限'
  if (!e?.status) return '网络异常，请重试'
  return e.message || fallback
}

async function runPreview() {
  previewing.value = true
  try {
    const data = await apiPost<{ note?: string; snippet?: string; effective?: { policy_id: number; name: string; status: string; reason: string }[] }>('/api/admin/routing/preview', {
      user_id: Number(previewUser.value), profile: previewProfile.value, format: previewFormat.value,
    })
    previewNote.value = data?.note || ''
    previewSnippet.value = data?.snippet || ''
    previewItems.value = data?.effective || []
  } catch (err) {
    message.error(errText(err, '预览失败'))
  } finally {
    previewing.value = false
  }
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const [stack, nextSettings] = await Promise.all([
      apiGet<{ version: number; overlay_enabled: boolean; items: Policy[] | null; stats: Stats }>('/api/admin/routing/policies'),
      apiGet<Settings>('/api/admin/routing/settings'),
    ])
    items.value = stack?.items || []
    version.value = stack?.version || nextSettings?.version || 0
    overlayEnabled.value = stack?.overlay_enabled !== false
    stats.value = { ...stats.value, ...(stack?.stats || {}), users_with_rules: nextSettings?.stats?.users_with_rules || stack?.stats?.users_with_rules || 0, user_rules: nextSettings?.stats?.user_rules || 0 }
    if (nextSettings) {
      settings.value = nextSettings
      version.value = nextSettings.version
      resetDraft()
    }
  } catch (err) {
    loadError.value = errText(err, '加载失败')
  } finally {
    loading.value = false
  }
}

async function setOverlay(value: boolean) {
  overlaySaving.value = true
  try {
    const next = await apiPut<Settings>('/api/admin/routing/settings', { version: version.value, overlay_enabled: value })
    overlayEnabled.value = next.overlay_enabled
    version.value = next.version
    settings.value = next
    resetDraft()
    message.success(value ? '已开启叠加规则' : '已停用叠加规则')
  } catch (err) {
    await onWriteError(err)
  } finally {
    overlaySaving.value = false
  }
}

function setUserRules(value: boolean) { setDraftUserRules(value, true) }
function setDraftUserRules(value: boolean, saveNow = false) {
  const apply = async () => {
    draft.user_rules_enabled = value
    if (!value) {
      draft.user_import_enabled = false
      draft.user_url_import_enabled = false
    }
    if (saveNow) await saveSettings()
  }
  if (!value && settings.value.stats.user_rules > 0 && settings.value.user_rules_enabled) {
    dialog.warning({
      title: '关闭用户自建规则',
      content: `当前有 ${settings.value.stats.users_with_rules} 位用户共 ${settings.value.stats.user_rules} 条自建规则，关闭后这些规则会暂停生效但保留，重新开启后恢复。`,
      positiveText: '关闭',
      negativeText: '取消',
      onPositiveClick: () => apply(),
    })
    return
  }
  void apply()
}

async function saveSettings() {
  settingsSaving.value = true
  try {
    const next = await apiPut<Settings>('/api/admin/routing/settings', {
      version: version.value,
      user_rules_enabled: draft.user_rules_enabled,
      user_import_enabled: draft.user_rules_enabled && draft.user_import_enabled,
      user_url_import_enabled: draft.user_rules_enabled && draft.user_url_import_enabled,
      limits: {
        user: {
          max_rule_sets: draft.user_sets,
          max_entries: draft.user_entries,
          max_import_bytes: Math.round(draft.user_mib * 1048576),
          url_imports_per_hour: draft.url_per_hour,
        },
        admin: {
          max_rule_sets: draft.admin_sets,
          max_entries: draft.admin_entries,
          max_import_bytes: Math.round(draft.admin_mib * 1048576),
        },
      },
    })
    settings.value = next
    version.value = next.version
    overlayEnabled.value = next.overlay_enabled
    resetDraft()
    message.success('已保存')
  } catch (err) {
    await onWriteError(err)
  } finally {
    settingsSaving.value = false
  }
}

async function onWriteError(err: unknown) {
  const e = err as ApiErr
  if (e?.status === 409) {
    message.warning('规则已被修改，已为你刷新')
    await load()
    return
  }
  message.error(errText(err, '保存失败'))
}

function openCreate() { openCreateIn(form.canToggle ? 'admin_optional' : 'admin_locked') }
function openCreateIn(tier: string) {
  editing.value = null
  Object.assign(form, { name: '', description: '', text: '', action: 'proxy', canToggle: tier !== 'admin_locked', defaultOn: true, enabled: true })
  parseSummary.value = '识别 0 条'
  parseRejected.value = false
  parseAccepted.value = 0
  parseIssues.value = []
  formSnapshot.value = JSON.stringify(formState())
  drawer.value = true
}
async function openEdit(item: Policy) {
  editing.value = item
  Object.assign(form, {
    name: item.name,
    description: item.description,
    text: '',
    action: item.action,
    canToggle: item.user_control === 'optional_on' || item.user_control === 'optional_off',
    defaultOn: item.user_control !== 'optional_off' && item.user_control !== 'locked_off',
    enabled: item.user_control === 'locked_off' ? false : item.enabled,
  })
  try {
    const set = await apiGet<{ text?: string }>(`/api/admin/routing/rule-sets/${item.rule_set_id}`)
    form.text = set?.text || ''
  } catch (err) {
    message.error(errText(err, '读取规则内容失败'))
  }
  scheduleParse(form.text)
  formSnapshot.value = JSON.stringify(formState())
  drawer.value = true
}
function scheduleParse(text: string) {
  window.clearTimeout(parseTimer)
  parseTimer = window.setTimeout(() => runParse(text), 400)
}
async function runParse(text: string) {
  if (!text.trim()) {
    parseSummary.value = '识别 0 条'
    parseAccepted.value = 0
    parseRejected.value = true
    parseIssues.value = []
    return
  }
  try {
    const res = await apiPost<{ rejected?: boolean; reject_reason?: string; stats?: { accepted: number; skipped: number }; issues?: ParseIssue[] }>('/api/admin/routing/parse', { text })
    parseAccepted.value = res?.stats?.accepted || 0
    parseRejected.value = Boolean(res?.rejected) || parseAccepted.value < 1
    parseIssues.value = res?.issues || []
    parseSummary.value = `识别 ${parseAccepted.value} 条 · 跳过 ${res?.stats?.skipped || 0} 行${res?.reject_reason ? ' · ' + res.reject_reason : ''}`
  } catch (err) {
    parseRejected.value = true
    parseSummary.value = errText(err, '无法识别')
  }
}

async function save() {
  saving.value = true
  const body: Record<string, unknown> = {
    version: version.value,
    name: form.name.trim(),
    description: form.description.trim(),
    text: largeEditing.value ? undefined : form.text,
    action: form.action,
    user_can_toggle: form.canToggle,
    default_on: form.defaultOn,
    enabled: form.canToggle ? true : form.enabled,
    allow_duplicate: false,
  }
  try {
    const res = await (editing.value
      ? apiPut<{ version: number }>(`/api/admin/routing/policies/${editing.value.id}`, body)
      : apiPost<{ version: number }>('/api/admin/routing/policies', body))
    version.value = res.version
    message.success('已保存。客户端更新订阅后生效')
    drawer.value = false
    await load()
  } catch (err) {
    const e = err as ApiErr & { message?: string }
    if (e?.status === 409 && (e.message || '').includes('内容相同')) {
      dialog.warning({
        title: '内容相同',
        content: e.message || '与已有规则集内容相同，仍要创建吗？',
        positiveText: '仍要创建',
        negativeText: '取消',
        onPositiveClick: async () => {
          body.allow_duplicate = true
          try {
            const res = await (editing.value
              ? apiPut<{ version: number }>(`/api/admin/routing/policies/${editing.value.id}`, body)
              : apiPost<{ version: number }>('/api/admin/routing/policies', body))
            version.value = res.version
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

async function toggleEnabled(item: Policy, value: boolean) {
  const prev = item.enabled
  item.enabled = value
  rowBusy.value = item.id
  try {
    const res = await apiPut<{ version: number }>(`/api/admin/routing/policies/${item.id}`, {
      version: version.value, enabled: value, action: item.action, user_control: item.user_control,
    })
    version.value = res.version
  } catch (err) {
    item.enabled = prev
    await onWriteError(err)
  } finally {
    rowBusy.value = 0
  }
}

async function remove(item: Policy) {
  try {
    const res = await apiDelete<{ version: number }>(`/api/admin/routing/policies/${item.id}?version=${version.value}`)
    version.value = res.version
    message.success('已删除')
    await load()
  } catch (err) {
    await onWriteError(err)
  }
}

function onDragStart(item: Policy) { dragId.value = item.id }
async function onDrop(target: Policy, tier: string) {
  const from = dragId.value
  dragId.value = null
  if (from == null || from === target.id) return
  const ids = items.value.filter(item => item.tier === tier).map(item => item.id)
  const at = ids.indexOf(from)
  const to = ids.indexOf(target.id)
  if (at < 0 || to < 0) return
  ids.splice(at, 1)
  ids.splice(to, 0, from)
  await reorder(tier, ids)
}
async function move(item: Policy, dir: number) {
  const ids = items.value.filter(row => row.tier === item.tier).map(row => row.id)
  const at = ids.indexOf(item.id)
  const to = at + dir
  if (at < 0 || to < 0 || to >= ids.length) return
  const [moved] = ids.splice(at, 1)
  ids.splice(to, 0, moved)
  await reorder(item.tier, ids)
}
async function reorder(tier: string, ids: number[]) {
  const previous = items.value.slice()
  const byID = new Map(items.value.map(item => [item.id, item]))
  const ordered = ids.map(id => byID.get(id)).filter((item): item is Policy => Boolean(item))
  let cursor = 0
  items.value = items.value.map(item => item.tier === tier ? ordered[cursor++] : item)
  try {
    const res = await apiPost<{ version: number }>('/api/admin/routing/policies/reorder', { version: version.value, tier, ids })
    version.value = res.version
  } catch (err) {
    items.value = previous
    await onWriteError(err)
  }
}

watch(() => form.text, (text) => scheduleParse(text))

onMounted(() => {
  checkMobile()
  window.addEventListener('resize', checkMobile)
  void load()
})
onUnmounted(() => {
  window.removeEventListener('resize', checkMobile)
  window.clearTimeout(parseTimer)
})
</script>

<style scoped>
.routing-page { min-width: 0; }
.overlay-switch { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; color: var(--text-2); }
.routing-note { color: var(--text-3); font-size: 12px; line-height: 1.6; margin: 4px 0 0; }
.fixed-block {
  display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center;
  border: 1px solid var(--border); background: var(--bg-soft); color: var(--text-2);
  border-radius: var(--r-sm); padding: 10px 12px; margin-bottom: 8px;
}
.fixed-block strong { color: var(--text); }
.fixed-block em { color: var(--text-3); font-style: normal; }
.stack-section { margin: 14px 0; }
.section-head { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin-bottom: 8px; }
.section-head h3 { margin: 0; font-size: 14px; color: var(--text); }
.stack-row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1.4fr) minmax(0, 2fr);
  gap: 8px; align-items: center; min-height: 44px;
  padding: 10px 12px; margin-bottom: 8px;
  border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card);
}
.stack-name { min-width: 0; }
.stack-name b { display: block; color: var(--text); word-break: break-word; }
.stack-name span, .stack-meta { color: var(--text-3); font-size: 12px; }
.stack-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.drag-handle {
  min-width: 36px; min-height: 40px; border: 0; background: transparent; color: var(--text-3); cursor: grab;
}
.preview-snippet { white-space: pre-wrap; word-break: break-word; font-family: var(--mono); background: var(--bg); padding: 10px; border-radius: var(--r-sm); max-height: 360px; overflow: auto; }
@media (max-width: 768px) {
  .stack-row { grid-template-columns: minmax(0, 1fr); }
  .drag-handle { display: none; }
  .page-actions { width: 100%; }
  .rule-form :deep(.n-form-item-blank) { flex-wrap: wrap; }
  .rule-form .routing-note { flex-basis: 100%; }
  .sticky-actions { position: static; }
}
</style>
