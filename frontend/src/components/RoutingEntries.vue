<template>
  <div class="entry-browser">
    <n-input :value="query" placeholder="搜索条目" aria-label="搜索条目" @update:value="onQuery" />
    <p class="entry-meta" aria-live="polite">{{ total }} 条<span v-if="opaque"> · 二进制规则集，不能在界面中编辑</span></p>
    <div ref="scroller" class="entry-window" @scroll="onScroll">
      <div class="entry-spacer" :style="{ height: `${Math.max(loaded.length, 1) * rowHeight}px` }">
        <div
          v-for="row in visible"
          :key="row.index"
          class="entry-row"
          :style="{ transform: `translateY(${row.index * rowHeight}px)` }"
        >
          {{ typeLabel(row.item.type) }} {{ row.item.value }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { NInput } from 'naive-ui'
import { apiGet } from '@/api'

const props = defineProps<{ setId: number; admin?: boolean }>()
const rowHeight = 36
const query = ref('')
const total = ref(0)
const opaque = ref(false)
const loaded = ref<{ type: string; value: string }[]>([])
const offset = ref(0)
const scrollTop = ref(0)
const scroller = ref<HTMLElement | null>(null)
let timer = 0

const visible = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / rowHeight) - 2)
  const count = 14
  return loaded.value.slice(start, start + count).map((item, i) => ({ item, index: start + i }))
})

function typeLabel(type: string) {
  return ({ domain: '域名', domain_suffix: '域名后缀', domain_keyword: '关键词', ip_cidr: 'IP 段', geosite: 'geosite', geoip: 'geoip' } as Record<string, string>)[type] || type
}

async function load(reset: boolean) {
  if (reset) {
    offset.value = 0
    loaded.value = []
  }
  const base = props.admin ? '/api/admin/routing/rule-sets' : '/api/user/routing/rule-sets'
  const page = await apiGet<{ total: number; items: { type: string; value: string }[]; opaque?: boolean }>(
    `${base}/${props.setId}/entries?offset=${offset.value}&limit=80&q=${encodeURIComponent(query.value)}`,
  )
  total.value = page?.total || 0
  opaque.value = Boolean(page?.opaque)
  loaded.value = reset ? (page?.items || []) : loaded.value.concat(page?.items || [])
  offset.value = loaded.value.length
}

function onQuery(value: string) {
  query.value = value
  window.clearTimeout(timer)
  timer = window.setTimeout(() => load(true), 300)
}

function onScroll(event: Event) {
  const el = event.target as HTMLElement
  scrollTop.value = el.scrollTop
  if (loaded.value.length < total.value && el.scrollTop + el.clientHeight > el.scrollHeight - 80) {
    load(false)
  }
}

watch(() => props.setId, () => load(true))
onMounted(() => load(true))
</script>

<style scoped>
.entry-browser { min-width: 0; }
.entry-meta { color: var(--text-3); font-size: 12px; }
.entry-window { height: 360px; overflow: auto; border: 1px solid var(--border); border-radius: var(--r-sm); background: var(--card); }
.entry-spacer { position: relative; }
.entry-row {
  position: absolute; left: 0; right: 0; height: 36px; line-height: 36px;
  padding: 0 12px; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
</style>
