import type { ReactNode } from "react";
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { AuthProvider } from "@/features/Auth/context/AuthProvider";
type AppProvidersProps = {
  children: ReactNode;
};

export function AppProviders({ children }: Readonly<AppProvidersProps>) {
  return (
    <ErrorBoundary  fallback={<h2>Something went wrong!</h2>}>
        <AuthProvider>
            {children}
        </AuthProvider>
    </ErrorBoundary>
  );
}
