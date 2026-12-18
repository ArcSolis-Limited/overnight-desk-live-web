import { Component, ErrorInfo, ReactNode } from 'react'

interface Props { children: ReactNode; fallback?: ReactNode }
interface State { hasError: boolean; error?: Error }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary]', error, errorInfo.componentStack)
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback ?? (
        <main className="shell offline">
          <h1>Something went wrong</h1>
          <p role="alert">{this.state.error?.message ?? 'An unexpected error occurred.'}</p>
          <button type="button" onClick={() => location.reload()}>Refresh page</button>
        </main>
      )
    }
    return this.props.children
  }
}
