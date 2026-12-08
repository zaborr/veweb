import { t } from './i18n';
import { QueryClient } from '@tanstack/react-query';
import { createRootRoute, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { CustomerShell } from './components/Shell';
import { StaffShell } from './components/StaffShell';
import { Card } from './components/ui';
import { meQuery } from './features/auth/session';
import { AdminPage } from './pages/admin';
import { CatalogPage, ProductPage, HomePage } from './pages/customer';
import { CartsPage, CheckoutPage, OrderPage, OrdersPage, PayPage } from './pages/orders';
import { OrderChangePage } from './pages/orderChange';
import { HowItWorksPage } from './pages/howItWorks';
import { InvitationsPage } from './pages/invitations';
import { ServerPage } from './pages/server';
import { UserPage, UsersPage } from './pages/users';
import { InboxPage, StaffBroadcastPage, StaffTestingsPage, TestingsPage } from './pages/phase5';
import { StaffOrderPage, StaffOrdersPage, StaffPaymentsPage, StaffSetupPage } from './pages/staffOrders';
import { BuyerPage, BuyersPage } from './pages/buyers';
import { NewOrderPage } from './pages/newOrder';
import {
  ProductEditorPage,
  StaffGbPage,
  StaffHomePage,
  StaffListsPage,
  StaffProductsPage,
} from './pages/staff';
import {
  AccountPage,
  ClaimPage,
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
        <h1 className="m-0 text-2xl">{t('No encontramos esta página')} </h1>
        <p className="m-0 text-ink-muted">{t('Puede que el enlace esté mal o que ya no exista.')} </p>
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
// The guards ask with fetchQuery, not ensureQueryData: after signing in, the
// code or signing out, "me" is invalidated, and a stale answer from before
// (no account) must not send someone back to /entrar.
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

const claimRoute = createRoute({
  getParentRoute: () => publicLayout,
  path: '/completar-cuenta',
  beforeLoad: async () => {
    const me = await queryClient.fetchQuery(meQuery);
    if (!me.account) throw redirect({ to: '/entrar' });
    if (!me.account.needsEmail) throw redirect({ to: '/' });
  },
  component: ClaimPage,
});

/** Everything else needs an account: without one, go to /entrar. */
const appLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async () => {
    const me = await queryClient.fetchQuery(meQuery);
    if (!me.account) throw redirect({ to: '/entrar' });
    if (me.account.needsEmail) throw redirect({ to: '/completar-cuenta' });
  },
  component: () => (
    <CustomerShell>
      <EmailBanner />
      <Outlet />
    </CustomerShell>
  ),
});

const homeRoute = createRoute({ getParentRoute: () => appLayout, path: '/', component: HomePage });
const catalogRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/gb/$slug',
  component: CatalogPage,
});
const cartRoute = createRoute({ getParentRoute: () => appLayout, path: '/carrito', component: CartsPage });
const ordersRoute = createRoute({ getParentRoute: () => appLayout, path: '/pedidos', component: OrdersPage });
const orderRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/pedidos/$id',
  component: OrderPage,
});
const payRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/pedidos/$id/pagar',
  component: PayPage,
});
const orderChangeRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/pedidos/$id/cambiar',
  component: OrderChangePage,
});
const howItWorksRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/como-funciona',
  component: HowItWorksPage,
});
const productRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/gb/$slug/producto/$productId',
  component: ProductPage,
});
const testingsRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/gb/$slug/testings',
  component: TestingsPage,
});
const inboxRoute = createRoute({ getParentRoute: () => appLayout, path: '/buzon', component: InboxPage });
const checkoutRoute = createRoute({
  getParentRoute: () => appLayout,
  path: '/gb/$slug/carrito',
  component: CheckoutPage,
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
    const me = await queryClient.fetchQuery(meQuery);
    if (!me.account) throw redirect({ to: '/entrar' });
    if (me.account.needsEmail) throw redirect({ to: '/completar-cuenta' });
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
const staffOrdersRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/pedidos',
  validateSearch: (search: Record<string, unknown>): { estado?: string } =>
    typeof search.estado === 'string' && search.estado ? { estado: search.estado } : {},
  component: StaffOrdersPage,
});
const staffOrderRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/pedido/$orderId',
  component: StaffOrderPage,
});
const staffNewOrderRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/pedidos/nuevo',
  component: NewOrderPage,
});
const staffBuyersRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/compradores',
  component: BuyersPage,
});
const staffBuyerRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/comprador/$accountId',
  component: BuyerPage,
});
const staffPaymentsRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/pagos',
  component: StaffPaymentsPage,
});
const staffSetupRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/envio-y-pagos',
  component: StaffSetupPage,
});
const staffTestingsRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/testings',
  component: StaffTestingsPage,
});
const staffBroadcastRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/gb/$id/mensajes',
  component: StaffBroadcastPage,
});
const invitationsRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/invitaciones',
  component: InvitationsPage,
});
const usersRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/usuarios',
  component: UsersPage,
});
const userRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/usuarios/$userId',
  component: UserPage,
});
const serverRoute = createRoute({
  getParentRoute: () => staffLayout,
  path: '/staff/servidor',
  component: ServerPage,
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
    claimRoute,
  ]),
  appLayout.addChildren([
    homeRoute,
    catalogRoute,
    checkoutRoute,
    cartRoute,
    ordersRoute,
    orderRoute,
    payRoute,
    orderChangeRoute,
    testingsRoute,
    productRoute,
    howItWorksRoute,
    inboxRoute,
    accountRoute,
  ]),
  staffLayout.addChildren([
    staffHomeRoute,
    staffGbRoute,
    staffProductsRoute,
    productEditorRoute,
    staffListsRoute,
    staffOrdersRoute,
    staffOrderRoute,
    staffPaymentsRoute,
    staffBuyersRoute,
    staffNewOrderRoute,
    staffBuyerRoute,
    staffSetupRoute,
    staffTestingsRoute,
    staffBroadcastRoute,
    invitationsRoute,
    usersRoute,
    userRoute,
    serverRoute,
    adminRoute,
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
