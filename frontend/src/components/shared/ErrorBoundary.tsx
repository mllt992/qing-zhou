import React, { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '页面渲染出现未知错误' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Page error caught by ErrorBoundary:', error, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="panel flex flex-col items-center justify-center gap-3 bg-card p-8 text-center"
        >
          <AlertCircle className="h-7 w-7 text-[var(--status-danger)]" />
          <h2 className="text-base font-semibold text-foreground">页面加载遇到异常</h2>
          <p className="max-w-md text-xs text-muted-foreground break-words">{this.state.message}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              this.setState({ hasError: false, message: '' })
              window.location.reload()
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> 重新加载页面
          </Button>
        </div>
      )
    }
    return this.props.children
  }
}
