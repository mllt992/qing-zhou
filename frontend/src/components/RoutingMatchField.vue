<template>
  <div class="routing-match">
    <template v-if="appearance === 'form'">
      <n-form-item v-if="mode === 'typed'" label="匹配类型">
        <select :id="typeId" class="match-select" aria-label="匹配类型" :value="matchType" @change="onType">
          <option v-for="item in MATCH_TYPES" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select>
      </n-form-item>
      <n-form-item label="匹配内容">
        <div class="match-body">
          <n-input
            :value="editorText"
            type="textarea"
            :rows="autosize ? undefined : rows"
            :autosize="autosize"
            :placeholder="placeholder"
            :input-props="textProps"
            @update:value="onText"
          />
          <p v-if="mode === 'raw'" class="match-note">{{ MIXED_NOTE }}</p>
        </div>
      </n-form-item>
    </template>
    <template v-else>
      <div v-if="mode === 'typed'" class="field">
        <label :for="typeId">匹配类型</label>
        <select :id="typeId" class="match-select" aria-label="匹配类型" :value="matchType" @change="onType">
          <option v-for="item in MATCH_TYPES" :key="item.value" :value="item.value">{{ item.label }}</option>
        </select>
      </div>
      <div class="field">
        <label :for="textId">匹配内容</label>
        <n-input
          :value="editorText"
          type="textarea"
          :rows="autosize ? undefined : rows"
          :autosize="autosize"
          :placeholder="placeholder"
          :input-props="textProps"
          @update:value="onText"
        />
        <p v-if="mode === 'raw'" class="match-note">{{ MIXED_NOTE }}</p>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { NFormItem, NInput } from 'naive-ui'
import {
  MATCH_TYPES, MIXED_NOTE, RAW_PLACEHOLDER,
  classifyRuleText, composeRuleText, matchPlaceholder, shouldAdoptRuleText, typeForBareValues,
  type MatchType,
} from '@/utils/routingMatch'

const props = withDefaults(defineProps<{
  modelValue: string
  appearance?: 'form' | 'plain'
  rows?: number
  autosize?: { minRows?: number; maxRows?: number }
}>(), {
  appearance: 'form',
  rows: 8,
})

const emit = defineEmits<{ 'update:modelValue': [string] }>()

const typeId = useId()
const textId = useId()
const mode = ref<'typed' | 'raw'>('typed')
// What the user picked. Bare IPs under the default 域名后缀 display as IP / 网段
// without treating that correction as an explicit choice.
const chosenType = ref<MatchType>('domain_suffix')
const matchType = ref<MatchType>('domain_suffix')
const valuesText = ref('')
const rawText = ref('')

const editorText = computed(() => mode.value === 'raw' ? rawText.value : valuesText.value)
const placeholder = computed(() => mode.value === 'raw' ? RAW_PLACEHOLDER : matchPlaceholder(matchType.value))
const textProps = computed(() => ({ id: textId, 'aria-label': '匹配内容' }))

function emitText(text: string) {
  if (text === props.modelValue) return
  emit('update:modelValue', text)
}

function applyExternal(text: string) {
  const found = classifyRuleText(text)
  mode.value = found.mode
  chosenType.value = found.type
  matchType.value = found.type
  if (found.mode === 'typed') {
    valuesText.value = found.values
    rawText.value = text
    return
  }
  rawText.value = text
  valuesText.value = ''
}

function sameOutgoing(text: string): boolean {
  if (mode.value === 'raw') return text === rawText.value
  return normalize(text) === normalize(composeRuleText(matchType.value, valuesText.value))
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n+$/g, '').trim()
}

function showType(text: string) {
  const shown = typeForBareValues(chosenType.value, text)
  matchType.value = shown
  return shown
}

function onType(event: Event) {
  const next = (event.target as HTMLSelectElement).value as MatchType
  if (!MATCH_TYPES.some(item => item.value === next)) return
  chosenType.value = next
  emitText(composeRuleText(showType(valuesText.value), valuesText.value))
}

function onText(value: string) {
  if (mode.value === 'raw') {
    rawText.value = value
    emitText(value)
    return
  }
  const kind = shouldAdoptRuleText(value)
  if (kind === 'raw') {
    mode.value = 'raw'
    rawText.value = value
    emitText(value)
    return
  }
  if (kind === 'adopt') {
    const found = classifyRuleText(value)
    chosenType.value = found.type
    matchType.value = found.type
    valuesText.value = found.values
    emitText(composeRuleText(found.type, found.values))
    return
  }
  valuesText.value = value
  emitText(composeRuleText(showType(value), value))
}

watch(() => props.modelValue, (text) => {
  if (sameOutgoing(text)) return
  applyExternal(text)
}, { immediate: true })
</script>

<style scoped>
.routing-match { min-width: 0; }
.match-body { width: 100%; min-width: 0; flex: 1; }
.match-select {
  width: 100%;
  flex: 1;
  min-width: 0;
  min-height: 34px;
  box-sizing: border-box;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  padding: 6px 10px;
  background: var(--card);
  color: var(--text);
  font: inherit;
}
.match-select:focus { outline: none; box-shadow: var(--focus-ring); }
.field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; min-width: 0; }
.field label { color: var(--text-2); font-size: 13px; font-weight: 560; }
.match-note { color: var(--text-3); font-size: 12px; line-height: 1.6; margin: 4px 0 0; }
</style>
