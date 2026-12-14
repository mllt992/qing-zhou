<template>
  <n-drawer :show="show" :width="isMobile ? '100%' : 640" placement="right" @update:show="emit('update:show', $event)">
    <n-drawer-content title="导入规则" closable>
      <n-steps :current="step + 1" size="small">
        <n-step title="来源" />
        <n-step title="识别与预览" />
        <n-step title="设置" />
        <n-step title="确认" />
      </n-steps>
      <div v-if="step === 0" class="step">
        <n-tabs v-model:value="source" type="segment">
          <n-tab-pane name="text" tab="粘贴文本">
            <n-input v-model:value="text" type="textarea" :autosize="{ minRows: 8, maxRows: 14 }" placeholder="每行一条，或粘贴 Clash / sing-box 规则" />
          </n-tab-pane>
          <n-tab-pane name="file" tab="上传文件">
            <input ref="fileInput" class="file" type="file" accept=".txt,.list,.yaml,.yml,.json,.srs" aria-label="上传规则文件" @change="onFile" />
            <p class="note">{{ filename || '支持 txt、list、yaml、json、srs' }}</p>
          </n-tab-pane>
          <n-tab-pane name="url" tab="URL" :disabled="!urlEnabled">
            <n-input v-model:value="url" :disabled="!urlEnabled" placeholder="https://example.com/rules.txt" aria-label="规则地址" />
            <p class="note">{{ urlEnabled ? '面板会代为抓取该地址，已拦截内网地址。' : '管理员未开启 URL 导入' }}</p>
          </n-tab-pane>
        </n-tabs>
      </div>
      <div v-else-if="step === 1" class="step">
        <n-spin :show="previewing">
          <p v-if="preview">识别 {{ preview.stats?.accepted || 0 }} 条 · 跳过 {{ preview.stats?.skipped || 0 }} 行 · {{ preview.format }}</p>
          <n-alert v-if="preview?.rejected" type="error">{{ preview.reject_reason || '无法导入' }}</n-alert>
          <ul class="sample">
            <li v-for="(row, index) in (preview?.sample || []).slice(0, 8)" :key="index">{{ row.type }} {{ row.value }}</li>
          </ul>
          <ul class="issues">
            <li v-for="issue in (preview?.issues || []).slice(0, 8)" :key="issue.line + issue.message">第 {{ issue.line }} 行：{{ issue.message }}</li>
          </ul>
        </n-spin>
      </div>
      <div v-else-if="step === 2" class="step">
        <n-input v-model:value="name" maxlength="40" placeholder="名称" aria-label="规则名称" />
        <n-radio-group v-model:value="action" name="import-action" class="gap">
          <n-radio-button value="proxy">代理</n-radio-button>
          <n-radio-button value="direct">直连</n-radio-button>
          <n-radio-button value="block">拦截</n-radio-button>
          <n-radio-button value="ai">AI 节点</n-radio-button>
        </n-radio-group>
        <template v-if="admin">
          <p class="note">用户能开关吗？</p>
          <n-switch v-model:value="canToggle" aria-label="用户能否开关" />
          <p class="note">默认{{ canToggle ? (defaultOn ? '开启' : '关闭') : '强制开启' }}</p>
          <n-switch v-if="canToggle" v-model:value="defaultOn" aria-label="默认状态" />
        </template>
      </div>
      <div v-else class="step">
        <p>{{ name }} · {{ actionLabel(action) }} · {{ preview?.stats?.accepted || 0 }} 条</p>
        <p class="note">保存后请在客户端更新订阅。</p>
      </div>
      <div class="wizard-actions">
        <n-button v-if="step > 0" @click="step -= 1">上一步</n-button>
        <n-button v-if="step < 3" type="primary" :disabled="!canNext" :loading="previewing" @click="next">下一步</n-button>
        <n-button v-else type="primary" :loading="saving" :disabled="!name.trim()" @click="save">保存</n-button>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { NAlert, NButton, NDrawer, NDrawerContent, NInput, NRadioButton, NRadioGroup, NSpin, NStep, NSteps, NSwitch, NTabPane, NTabs, useMessage } from 'naive-ui'
import { apiPost } from '@/api'

const props = defineProps<{ show: boolean; admin?: boolean; urlEnabled?: boolean; version: number }>()
const emit = defineEmits<{ 'update:show': [boolean]; saved: [] }>()
const message = useMessage()
const step = ref(0)
const source = ref('text')
const text = ref('')
const url = ref('')
const filename = ref('')
const fileBody = ref('')
const name = ref('')
const action = ref('proxy')
const canToggle = ref(true)
const defaultOn = ref(false)
const previewing = ref(false)
const saving = ref(false)
const isMobile = ref(typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches)
const preview = ref<null | {
  preview_id: string
  format: string
  rejected?: boolean
  reject_reason?: string
  stats?: { accepted: number; skipped: number }
  sample?: { type: string; value: string }[]
  issues?: { line: number; message: string }[]
}>(null)

const canNext = computed(() => {
  if (step.value === 0) {
    if (source.value === 'text') return text.value.trim().length > 0
    if (source.value === 'file') return fileBody.value.length > 0
    return props.urlEnabled && url.value.trim().length > 0
  }
  if (step.value === 1) return Boolean(preview.value && !preview.value.rejected && (preview.value.stats?.accepted || preview.value.format === 'singbox-srs'))
  return name.value.trim().length > 0
})

function actionLabel(value: string) {
  return ({ proxy: '代理', direct: '直连', block: '拦截', ai: 'AI' } as Record<string, string>)[value] || value
}

function onFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (file.size > 8 * 1024 * 1024) {
    message.error('文件超过 8 MiB')
    return
  }
  filename.value = file.name
  const reader = new FileReader()
  reader.onload = () => { fileBody.value = String(reader.result || '') }
  reader.readAsText(file)
}

async function next() {
  if (step.value === 0) {
    previewing.value = true
    try {
      const path = props.admin
        ? (source.value === 'url' ? '/api/admin/routing/rule-sets/import-url' : '/api/admin/routing/rule-sets/import?dry_run=1')
        : (source.value === 'url' ? '/api/user/routing/rules/import-url' : '/api/user/routing/rules/import?dry_run=1')
      const body = source.value === 'url'
        ? { url: url.value.trim(), dry_run: true, version: props.version }
        : { text: source.value === 'file' ? fileBody.value : text.value, dry_run: true, version: props.version }
      preview.value = await apiPost(path, body)
      if (!name.value.trim()) name.value = filename.value.replace(/\.[^.]+$/, '') || '导入的规则'
      step.value = 1
    } catch (err) {
      message.error((err as { message?: string })?.message || '无法识别')
    } finally {
      previewing.value = false
    }
    return
  }
  step.value += 1
}

async function save() {
  if (!preview.value) return
  saving.value = true
  try {
    const path = props.admin
      ? (source.value === 'url' ? '/api/admin/routing/rule-sets/import-url' : '/api/admin/routing/rule-sets/import')
      : (source.value === 'url' ? '/api/user/routing/rules/import-url' : '/api/user/routing/rules/import')
    await apiPost(path, {
      preview_id: preview.value.preview_id,
      name: name.value.trim(),
      action: action.value,
      version: props.version,
      user_can_toggle: canToggle.value,
      default_on: defaultOn.value,
    })
    message.success('已导入。客户端更新订阅后生效')
    emit('saved')
    emit('update:show', false)
    step.value = 0
  } catch (err) {
    const status = (err as { status?: number })?.status
    message.error(status === 410 ? '预览已过期，请重新导入' : ((err as { message?: string })?.message || '保存失败'))
    if (status === 410) step.value = 0
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.step { margin-top: 16px; min-width: 0; }
.note { color: var(--text-3); font-size: 12px; }
.sample, .issues { padding-left: 18px; color: var(--text-2); font-size: 12px; }
.gap { margin: 12px 0; }
.file { max-width: 100%; }
.wizard-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
</style>
