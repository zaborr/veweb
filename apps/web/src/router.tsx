import { QueryClient } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import { CustomerShell } from './components/Shell';
import { Card } from './components/ui';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: true },
  },
});

const rootRoute = createRootRoute({
  component: () => (
    <CustomerShell>
      <Outlet />
    </CustomerShell>
  ),
  notFoundComponent: () => (
    <Card>
      <h1 className="m-0 text-2xl">No encontramos esta página</h1>
      <p className="m-0 text-ink-muted">Puede que el enlace esté mal o que ya no exista.</p>
    </Card>
  ),
});

/** Screens of later phases show this until they are built. */
function Soon({ title }: { title: string }) {
  return (
    <Card>
      <h1 className="m-0 text-2xl">{title}</h1>
      <p className="m-0 text-ink-muted">Esta parte de la web está en construcción.</p>
    </Card>
  );
}

const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => <Soon title="Tus GB" />,
});
const cartRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/carrito',
  component: () => <Soon title="Carrito" />,
});
const ordersRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pedidos',
  component: () => <Soon title="Tus pedidos" />,
});
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/cuenta',
  component: () => <Soon title="Mi cuenta" />,
});

const routeTree = rootRoute.addChildren([homeRoute, cartRoute, ordersRoute, accountRoute]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
