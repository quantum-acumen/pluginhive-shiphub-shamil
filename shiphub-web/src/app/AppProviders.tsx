import type { ReactNode } from "react";
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
type AppProvidersProps = {
  children: ReactNode;
};

export function AppProviders({ children }: Readonly<AppProvidersProps>) {
  return (
    <ErrorBoundary>
        {/* <AuthProvider> */}
            {children}
        {/* </AuthProvider> */}
    </ErrorBoundary>
  );
}
