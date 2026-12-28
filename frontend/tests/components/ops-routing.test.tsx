import { useState } from 'react'
import { fireEvent, render, screen, within, cleanup } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { OpsRoutingSettings } from '@/pages/admin/OpsRoutingSettings'

function Form() {
  const [settings, update] = useState({ alert_routes: '{"critical":["email"]}', alert_webhook_url: '***' })
  return <><OpsRoutingSettings settings={settings} onChange={(key, value) => update({ ...settings, [key]: value })} /><output>{settings.alert_routes}</output></>
}
afterEach(cleanup)
it('per-type overrides inherit once, allow mute, and reset independently', () => {
  render(<Form />)
  const toggle = screen.getByLabelText('离线（严重）')
  fireEvent.click(toggle)
  const group = within(screen.getByRole('group', { name: '离线渠道' }))
  fireEvent.click(group.getByLabelText('邮件'))
  expect(screen.getByRole('status').textContent).toBe('{"critical":["email"],"offline":[]}')
  fireEvent.click(group.getByLabelText('Webhook'))
  expect(screen.getByRole('status').textContent).toBe('{"critical":["email"],"offline":["webhook"]}')
  fireEvent.click(toggle)
  expect(screen.getByRole('status').textContent).toBe('{"critical":["email"]}')
})
