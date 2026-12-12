<template>
  <div>
    <template v-if="section === 'sets'">
        <div v-if="isMobile" class="cards">
          <article v-for="item in pageItems" :key="item.id" class="list-card">
            <b>{{ item.name }}</b>
            <p>{{ item.source_kind }} · {{ item.entry_count }} 条<span v-if="item.fetch_error"> · 上次刷新失败：{{ item.fetch_error }}</span></p>
            <n-button size="small" @click="openEntries(item)">查看条目</n-button>
            <n-button v-if="item.source_kind === 'url'" size="small" @click="refresh(item)">刷新</n-button>
          </article>
        </div>
        <n-data-table v-else :columns="columns" :data="pageItems" :pagination="false" />
        <div class="pager">
          <n-button size="small" :disabled="page === 1" @click="page -= 1">上一页</n-button>
          <span>第 {{ page }} 页</span>
          <n-button size="small" :disabled="page * pageSize >= sets.length" @click="page += 1">下一页</n-button>
        </div>
    </template>
    <template v-else>
        <n-alert type="info">{{ note }}</n-alert>
        <div class="card-grid">
          <article v-for="item in presets" :key="item.key" class="list-card">
            <b>{{ item.name }}</b>
            <p>{{ item.description }}</p>
            <p>{{ item.default_action === 'block' ? '拦截' : item.default_action === 'direct' ? '直连' : '代理' }} · {{ item.enabled ? '已添加' : '未添加' }}<span v-if="item.preset_update"> · 有新版本</span></p>
            <n-button v-if="!item.enabled" size="small" type="primary" @click="enable(item)">添加</n-button>
            <span v-else class="note">{{ item.customized ? '已自定义' : '已添加' }}</span>
          </article>
        </div>
    </template>
    <n-drawer v-model:show="entriesOpen" :width="isMobile ? '100%' : 520">
      <n-drawer-content :title="current?.name || '条目'" closable>
        <RoutingEntries v-if="current" :set-id="current.id" admin />
      </n-drawer-content>
    </n-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, h, onMounted, ref } from 'vue'
import { NAlert, NButton, NDataTable, NDrawer, NDrawerContent, useMessage } from 'naive-ui'
import { apiGet, apiPost } from '@/api'
import RoutingEntries from '@/components/RoutingEntries.vue'

interface SetRow { id: number; name: string; source_kind: string; entry_count: number; fetch_error: string; byte_size: number }
interface Preset { key: string; name: string; description: string; default_action: string; enabled: boolean; customized: boolean; preset_update: boolean }
const props = defineProps<{ version: number; section: 'sets' | 'presets' }>()
const emit = defineEmits<{ changed: [] }>()
const message = useMessage()
const sets = ref<SetRow[]>([])
const presets = ref<Preset[]>([])
const note = ref('')
const page = ref(1)
const pageSize = 20
const isMobile = ref(typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches)
const entriesOpen = ref(false)
const current = ref<SetRow | null>(null)
const pageItems = computed(() => sets.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const columns = [
  { title: '名称', key: 'name' },
  { title: '来源', key: 'source_kind' },
  { title: '条目', key: 'entry_count' },
  { title: '状态', key: 'fetch_error', render: (row: SetRow) => row.fetch_error ? `上次刷新失败：${row.fetch_error}` : '正常' },
  { title: '操作', key: 'ops', render: (row: SetRow) => h('span', [
    h(NButton, { size: 'small', onClick: () => openEntries(row) }, { default: () => '查看条目' }),
    row.source_kind === 'url' ? h(NButton, { size: 'small', onClick: () => refresh(row) }, { default: () => '刷新' }) : null,
  ]) },
]

async function load() {
  const [setRes, presetRes] = await Promise.all([
    apiGet<{ items: SetRow[] | null }>('/api/admin/routing/rule-sets'),
    apiGet<{ note?: string; items: Preset[] | null }>('/api/admin/routing/presets'),
  ])
  sets.value = setRes?.items || []
  presets.value = presetRes?.items || []
  note.value = presetRes?.note || ''
}
function openEntries(item: SetRow) { current.value = item; entriesOpen.value = true }
async function refresh(item: SetRow) {
  try {
    await apiPost(`/api/admin/routing/rule-sets/${item.id}/refresh`)
    message.success('已刷新')
    await load()
  } catch (err) {
    message.error((err as { message?: string })?.message || '刷新失败')
  }
}
async function enable(item: Preset) {
  try {
    await apiPost(`/api/admin/routing/presets/${item.key}/enable`, { version: props.version })
    message.success('已添加')
    emit('changed')
    await load()
  } catch (err) {
    message.error((err as { message?: string })?.message || '添加失败')
  }
}
onMounted(() => {
  load().catch(err => message.error((err as { message?: string })?.message || '加载失败'))
  const media = window.matchMedia('(max-width: 768px)')
  const apply = () => { isMobile.value = media.matches }
  media.addEventListener?.('change', apply)
})
</script>

<style scoped>
.cards, .card-grid { display: grid; gap: 10px; }
.card-grid { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.list-card { min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card); }
.list-card p, .note { color: var(--text-3); font-size: 12px; overflow-wrap: anywhere; }
.pager { display: flex; gap: 8px; align-items: center; margin-top: 12px; flex-wrap: wrap; }
@media (max-width: 768px) {
  .card-grid { grid-template-columns: 1fr; }
}
</style>
