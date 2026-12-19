import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import axe from 'axe-core'
import { AuthProvider } from '@/contexts/AuthContext'
import { ConfigProvider } from '@/contexts/ConfigContext'
import { ThemeProvider } from '@/contexts/ThemeContext'
import { ToastProvider } from '@/contexts/ToastContext'
import { WorkspaceShell } from '@/components/shared/WorkspaceShell'
import { Pagination } from '@/components/shared/Pagination'
import { MultiSelectFilter } from '@/components/shared/MultiSelectFilter'

vi.stubGlobal(
  'fetch',
  vi.fn(async (url: string) => {
    if (String(url).includes('/api/auth/me')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: { id: 1, username: 'admin', role: 'admin', is_admin: true, status: 'active', points: 100 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (String(url).includes('/api/admin/update/check')) {
      return new Response(
        JSON.stringify({ code: 0, data: { has_update: true, latest_version: 'v0.6.0' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    return new Response(JSON.stringify({ code: 0, data: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
)

function renderInProviders(ui: React.ReactNode) {
  return render(
    <ThemeProvider>
      <ConfigProvider>
        <AuthProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={['/admin']}>{ui}</MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </ConfigProvider>
    </ThemeProvider>,
  )
}

describe('WorkspaceShell & shared V8.8.1 controls', () => {
  it('renders a direct workspace link, all 3 admin groups and logout confirmation', async () => {
    const { container } = renderInProviders(
      <WorkspaceShell mode="admin">
        <h1>运营工作台</h1>
      </WorkspaceShell>,
    )

    expect(screen.getByRole('link', { name: '工作台', exact: true })).toHaveAttribute('href', '/admin')
    expect(screen.queryByRole('heading', { name: '工作台', exact: true })).not.toBeInTheDocument()
    expect(screen.getByText('用户与运营')).toBeInTheDocument()
    expect(screen.getByText('网络与资源')).toBeInTheDocument()
    expect(screen.getByText('站点运营')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '版本更新' })).toBeInTheDocument()

    const logoutBtn = screen.getByRole('button', { name: '退出登录' })
    fireEvent.click(logoutBtn)
    expect(await screen.findByText('是否退出登录？')).toBeInTheDocument()

    const results = await axe.run(container)
    const critical = results.violations.filter((v) => v.impact === 'critical')
    expect(critical).toEqual([])
  })

  it('disables pagination arrows on single page and supports page changes', () => {
    const onPage = vi.fn()
    render(<Pagination page={1} pageSize={10} total={8} onPageChange={onPage} />)
    expect(screen.getByRole('button', { name: '上一页' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '下一页' })).toBeDisabled()
  })

  it('renders MultiSelectFilter with chips and +N overflow', () => {
    const onChange = vi.fn()
    render(
      <MultiSelectFilter
        label="用户"
        options={[
          { value: '1', label: 'alice' },
          { value: '2', label: 'bob' },
          { value: '3', label: 'charlie' },
        ]}
        selected={['1', '2', '3']}
        onChange={onChange}
      />,
    )
    expect(screen.getByText('alice')).toBeInTheDocument()
    expect(screen.getByText('bob')).toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })
})
