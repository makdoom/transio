import { AlertCircle, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Catches unexpected render or lazy-chunk errors and provides a recovery action.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  override render() {
    if (this.state.hasError) {
      return (
        <Alert
          variant="destructive"
          className="border-destructive/50 bg-destructive/10 text-red-200"
        >
          <AlertCircle className="h-4 w-4 text-destructive" aria-hidden="true" />
          <AlertTitle className="text-red-100">Something went wrong</AlertTitle>
          <AlertDescription className="gap-3 text-xs leading-relaxed text-red-200/90">
            <span>An unexpected error occurred while rendering this view.</span>
            <Button
              type="button"
              size="xs"
              onClick={this.handleReload}
              className="cursor-pointer font-semibold"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reload</span>
            </Button>
          </AlertDescription>
        </Alert>
      );
    }

    return this.props.children;
  }
}
