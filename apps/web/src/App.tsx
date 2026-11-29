import { lazy, Suspense } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { axiosShareTransport, type ShareTransport } from '@/lib/share-transport';
import { parseShareLocation } from '@/lib/shares';

const SenderShareView = lazy(() =>
  import('@/components/SenderShareView').then((mod) => ({ default: mod.SenderShareView })),
);

const RecipientShareView = lazy(() =>
  import('@/components/RecipientShareView').then((mod) => ({ default: mod.RecipientShareView })),
);

export interface AppProps {
  transport?: ShareTransport;
}

export default function App({ transport = axiosShareTransport }: AppProps) {
  const recipientLocation = parseShareLocation(window.location.pathname, window.location.hash);

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <AppHeader transport={transport} />

      <main className="flex flex-1 items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-2xl">
          <ErrorBoundary>
            <Suspense
              fallback={
                <div className="h-72 animate-pulse rounded-xl border border-border bg-card" />
              }
            >
              {recipientLocation ? (
                <RecipientShareView
                  shareToken={recipientLocation.shareToken}
                  decryptionKey={recipientLocation.decryptionKey}
                  transport={transport}
                />
              ) : (
                <SenderShareView transport={transport} />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>
    </div>
  );
}
