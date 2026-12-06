import { QueryClient } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { CustomerShell } from './components/Shell';
import { StaffShell } from './components/StaffShell';
import { Card } from './components/ui';
import { meQuery } from './features/auth/session';
import { AdminPage } from './pages/admin';
import { CatalogPage, HomePage } from './pages/customer';
import {
  ProductEditorPage,
  StaffGbPage,
  StaffHomePage,
  StaffListsPage,
  StaffProductsPage,
} from './pages/staff';
import {
  AccountPage,
  EmailBanner,
  ForgotPasswordPage,
  ResetPasswordPage,
  SecondStepPage,
  SignInPage,
  SignUpPage,
  TotpSetupPage,
  VerifyEmailPage,
} from './pages/auth';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: true },
  },
});

const text = (value: unknown) => (typeof value === 'string' ? value : '');

const rootRoute = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <div className="mx-auto max-w-[600px] p-6">
      <Card>
        <h1 className="m-0 text-2xl">No encontramos esta página</h1>
        <p className="m-0 text-ink-muted">Puede que el enlace esté mal o que ya no exista.</p>
      </Card>
    </div>
  ),
});

/** Pages without the menu: entering, creating an account, links from emails. */
const publicLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'public',
  component: () => (
    <div className="flex min-h-dvh flex-col bg-surface">
      <Outlet />
    </div>
  ),
});

const signInRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/entrar',
  component: SignInPage,
});
const signUpRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/alta',
  validateSearch: (search: Record<string, unknown>): { invitacion?: string } =>
    text(search.invitacion) ? { invitacion: text(search.invitacion) } : {},
  component: SignUpPage,
});
const verifyRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/verificar',
  validateSearch: (search: Record<string, unknown>): { codigo?: string } =>
    text(search.codigo) ? { codigo: text(search.codigo) } : {},
  component: VerifyEmailPage,
});
const forgotRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/recuperar',
  component: ForgotPasswordPage,
});
const resetRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/nueva-contrasena',
  validateSearch: (search: Record<string, unknown>): { codigo?: string } =>
    text(search.codigo) ? { codigo: text(search.codigo) } : {},
  component: ResetPasswordPage,
});
const secondStepRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/codigo',
  component: SecondStepPage,
});
const totpSetupRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/configurar-codigo',
  component: TotpSetupPage,
});

/** Everything else needs an account: without one, go to /entrar. */
const appLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (!me.account) throw redirect({ to: '/entrar' });
  },
  component: () => (
    <CustomerShell>
      <EmailBanner />
      <Outlet />
    </CustomerShell>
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

const homeRoute = createRoute({ getParentRoute: () => appLayout, path: '/', component: HomePage });
const catalogRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/gb/$slug',
  component: CatalogPage,
});
const cartRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/carrito',
  component: () => <Soon title="Carrito" />,
});
const ordersRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/pedidos',
  component: () => <Soon title="Tus pedidos" />,
});
const accountRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/cuenta',
  component: AccountPage,
});

/** Administration: admins past the app code only. */
const staffLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'staff',
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (!me.account) throw redirect({ to: '/entrar' });
    if (!me.isAdmin) throw redirect({ to: '/' });
    if (!me.elevated) throw redirect({ to: me.secondStep === 'setup' ? '/configurar-codigo' : '/codigo' });
    return { isSuperadmin: me.account.isSuperadmin };
  },
  component: function StaffLayout() {
    const { isSuperadmin } = staffLayout.useRouteContext();
    return (
      <StaffShell isSuperadmin={isSuperadmin}>
        <Outlet />
      </StaffShell>
    );
  },
});
const staffHomeRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff',
  component: StaffHomePage,
});
const staffGbRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id',
  component: StaffGbPage,
});
const staffProductsRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/productos',
  component: StaffProductsPage,
});
const productEditorRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/producto/$productId',
  component: ProductEditorPage,
});
const staffListsRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/listas',
  component: StaffListsPage,
});
const adminRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/admin',
  beforeLoad: ({ context }) => {
    if (!context.isSuperadmin) throw redirect({ to: '/staff' });
  },
  component: AdminPage,
});

const routeTree = rootRoute.addChildren([
  publicLayout.addChildren([
    signInRoute,
    signUpRoute,
    verifyRoute,
    forgotRoute,
    resetRoute,
    secondStepRoute,
    totpSetupRoute,
  ]),
  appLayout.addChildren([homeRoute, catalogRoute, cartRoute, ordersRoute, accountRoute]),
  staffLayout.addChildren([
    staffHomeRoute,
    staffGbRoute,
    staffProductsRoute,
    productEditorRoute,
    staffListsRoute,
    adminRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
