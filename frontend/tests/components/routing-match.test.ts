import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RoutingMatchField from '@/components/RoutingMatchField.vue'
import { classifyRuleText, composeRuleText, shouldAdoptRuleText, typeForBareValues } from '@/utils/routingMatch'

describe('routing match text', () => {
  it('classifies one stored type, including bare and prefixed lines', () => {
    expect(classifyRuleText('')).toEqual({ mode: 'typed', type: 'domain_suffix', values: '' })
    expect(classifyRuleText('openai.com\n+.example.com\n*.b.com\n.a.com\n')).toEqual({
      mode: 'typed', type: 'domain_suffix', values: 'openai.com\nexample.com\nb.com\na.com',
    })
    expect(classifyRuleText('DOMAIN-SUFFIX,OpenAI.com,DIRECT\ndomain-suffix,example.com\n')).toMatchObject({
      mode: 'typed', type: 'domain_suffix', values: 'OpenAI.com\nexample.com',
    })
    expect(classifyRuleText('DOMAIN,www.openai.com\n')).toMatchObject({ mode: 'typed', type: 'domain', values: 'www.openai.com' })
    expect(classifyRuleText('DOMAIN-KEYWORD,openai\n')).toMatchObject({ mode: 'typed', type: 'domain_keyword', values: 'openai' })
    expect(classifyRuleText('IP-CIDR,91.108.4.0/22,PROXY,no-resolve\nIP-CIDR6,2001:db8::/32\n1.2.3.4\n')).toEqual({
      mode: 'typed', type: 'ip_cidr', values: '91.108.4.0/22\n2001:db8::/32\n1.2.3.4',
    })
    expect(classifyRuleText('GEOSITE,openai\n')).toMatchObject({ mode: 'typed', type: 'geosite', values: 'openai' })
    expect(classifyRuleText('GEOIP,cn,DIRECT\n')).toMatchObject({ mode: 'typed', type: 'geoip', values: 'cn' })
    expect(classifyRuleText('1.1.1.1 example.com\n')).toEqual({ mode: 'typed', type: 'domain_suffix', values: 'example.com' })
  })

  it('keeps mixed, commented, and unsupported text raw', () => {
    expect(classifyRuleText('DOMAIN-SUFFIX,openai.com\nIP-CIDR,1.2.3.0/24\n').mode).toBe('raw')
    expect(classifyRuleText('GEOSITE,openai\nGEOIP,cn\n').mode).toBe('raw')
    expect(classifyRuleText('DOMAIN-REGEX,^a\n').mode).toBe('raw')
    expect(classifyRuleText('DST-PORT,443\nNETWORK,tcp\n').mode).toBe('raw')
    expect(classifyRuleText('{"type":"logical"}\n').mode).toBe('raw')
    expect(classifyRuleText('# keep\nDOMAIN-SUFFIX,openai.com\n').mode).toBe('raw')
    expect(classifyRuleText('payload:\n  - openai.com\n').mode).toBe('raw')
    expect(shouldAdoptRuleText('DOMAIN,www.a.com\nIP-CIDR,1.2.3.0/24\n')).toBe('raw')
    expect(shouldAdoptRuleText('openai.com\n1.2.3.4')).toBe('raw')
    expect(shouldAdoptRuleText('openai.com')).toBe('bare')
    expect(shouldAdoptRuleText('1.2.3.4')).toBe('bare')
    expect(shouldAdoptRuleText('DOMAIN-SUFFIX,openai.com')).toBe('adopt')
  })

  it('saves bare IP and CIDR lines as IP-CIDR when the default type is still 域名后缀', () => {
    for (const line of ['1.2.3.4', '91.108.4.0/22', '2001:db8::1']) {
      expect(typeForBareValues('domain_suffix', line)).toBe('ip_cidr')
      expect(composeRuleText(typeForBareValues('domain_suffix', line), line)).toBe(`IP-CIDR,${line}`)
    }
    const many = '1.2.3.4\n91.108.4.0/22\n2001:db8::1'
    expect(typeForBareValues('domain_suffix', many)).toBe('ip_cidr')
    expect(composeRuleText('ip_cidr', many)).toBe('IP-CIDR,1.2.3.4\nIP-CIDR,91.108.4.0/22\nIP-CIDR,2001:db8::1')
    expect(typeForBareValues('domain_suffix', 'openai.com')).toBe('domain_suffix')
    expect(typeForBareValues('domain', '1.2.3.4')).toBe('domain')
    expect(shouldAdoptRuleText('openai.com\n1.2.3.4')).toBe('raw')
  })

  it('composes the prefix the parser already accepts', () => {
    expect(composeRuleText('domain_suffix', ' openai.com \n+.example.com\n')).toBe('DOMAIN-SUFFIX,openai.com\nDOMAIN-SUFFIX,example.com')
    expect(composeRuleText('domain', 'www.openai.com')).toBe('DOMAIN,www.openai.com')
    expect(composeRuleText('domain_keyword', 'openai')).toBe('DOMAIN-KEYWORD,openai')
    expect(composeRuleText('ip_cidr', '91.108.4.0/22')).toBe('IP-CIDR,91.108.4.0/22')
    expect(composeRuleText('geosite', 'openai')).toBe('GEOSITE,openai')
    expect(composeRuleText('geoip', 'cn')).toBe('GEOIP,cn')
  })
})

describe('RoutingMatchField', () => {
  it('adopts prefixed paste and leaves mixed paste unchanged', async () => {
    const wrapper = mount(RoutingMatchField, { props: { modelValue: '', appearance: 'plain' } })
    const area = wrapper.get('textarea')
    await area.setValue('GEOSITE,openai')
    await flushPromises()
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['GEOSITE,openai'])
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('geosite')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('openai')

    const emitted = () => wrapper.emitted('update:modelValue')?.length || 0
    const beforeLoad = emitted()
    await wrapper.setProps({ modelValue: 'DOMAIN-SUFFIX,openai.com\n' })
    await flushPromises()
    expect(emitted()).toBe(beforeLoad)
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('domain_suffix')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('openai.com')

    await wrapper.setProps({ modelValue: 'DOMAIN,www.a.com\nGEOIP,cn\n' })
    await flushPromises()
    expect(emitted()).toBe(beforeLoad)
    expect(wrapper.find('select').exists()).toBe(false)
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('DOMAIN,www.a.com\nGEOIP,cn\n')
    await wrapper.get('textarea').setValue('DOMAIN,www.a.com\nGEOIP,cn\nDOMAIN-SUFFIX,example.com')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['DOMAIN,www.a.com\nGEOIP,cn\nDOMAIN-SUFFIX,example.com'])
    wrapper.unmount()
  })

  it('switches the dropdown to IP / 网段 for bare addresses and leaves a mixed paste raw', async () => {
    const wrapper = mount(RoutingMatchField, { props: { modelValue: '', appearance: 'plain' } })
    await wrapper.get('textarea').setValue('1.2.3.4')
    await flushPromises()
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('ip_cidr')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['IP-CIDR,1.2.3.4'])

    await wrapper.get('textarea').setValue('91.108.4.0/22\n2001:db8::1')
    await flushPromises()
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('ip_cidr')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['IP-CIDR,91.108.4.0/22\nIP-CIDR,2001:db8::1'])

    await wrapper.get('textarea').setValue('openai.com\n1.2.3.4')
    await flushPromises()
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['openai.com\n1.2.3.4'])
    wrapper.unmount()
  })
})
