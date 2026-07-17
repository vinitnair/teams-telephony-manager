import { lazy, Suspense, useEffect } from 'react';
import { HashRouter as Router, Routes, Route } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { Provider as JotaiProvider } from 'jotai';

import Layout from '@/pages/_layout';
import { queryClient } from '@/lib/query-client';
import ErrorBoundary from '@/components/system/error-boundary';
import { Skeleton } from '@/components/ui/skeleton';

import LandingPage from '@/pages/landing';

const importDashboard = () => import('@/pages/dashboard');
const importUsers = () => import('@/pages/users');
const importHistory = () => import('@/pages/history');

const DashboardPage = lazy(importDashboard);
const UsersPage = lazy(importUsers);
const HistoryPage = lazy(importHistory);
const NotFoundPage = lazy(() => import('@/pages/not-found'));

function RouteFallback() {
  return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-8 w-1/3" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function App() {
  // Warm the heaviest in-app routes in the background once the landing page is
  // interactive, so navigating to them feels instant without bloating the
  // initial bundle. Runs when the browser is idle (falls back to a short timer).
  useEffect(() => {
    const prefetch = () => {
      importDashboard();
      importUsers();
      importHistory();
    };
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void) => number;
    }).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(prefetch);
    } else {
      const timer = setTimeout(prefetch, 1500);
      return () => clearTimeout(timer);
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary resetQueryCache>
        <JotaiProvider>
          <Router>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route element={<Layout />}>
                  <Route path="dashboard" element={<DashboardPage />} />
                  <Route path="users" element={<UsersPage />} />
                  <Route path="history" element={<HistoryPage />} />
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </Suspense>
          </Router>
        </JotaiProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}

export default App;
