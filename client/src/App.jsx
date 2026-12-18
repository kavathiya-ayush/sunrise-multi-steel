import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router';
import { ShieldOff } from 'lucide-react';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { DataProvider } from './hooks/useSettings';
import { FeedbackProvider } from './components/feedback';
import { EmptyState, Spinner } from './components/ui';
import { AppLayout } from './layouts/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { SettingsPage } from './pages/SettingsPage';
import { BackupsPage } from './pages/BackupsPage';
import { TallyPage } from './pages/TallyPage';
import { BilletEntriesPage, BilletStockPage } from './features/billets/BilletPages';
import { PhonesPage } from './pages/PhonesPage';
import { SwitchPage, UnitsPage } from './features/units/UnitPages';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { MaterialsPage } from './features/stock/MaterialsPage';
import { StockEntriesPage } from './features/stock/MovementPages';
import { Section } from './layouts/sections';
import { AdjustmentsPage } from './features/stock/AdjustmentsPage';
import { CurrentStockPage } from './features/stock/CurrentStockPage';
import { LedgerPage } from './features/stock/LedgerPage';
import { SuppliersPage } from './features/suppliers/SuppliersPage';
import { SupplierDetailPage } from './features/suppliers/SupplierDetailPage';
import { PurchasesPage } from './features/purchases/PurchasesPage';
import { PurchaseFormPage } from './features/purchases/PurchaseFormPage';
import { PurchaseDetailPage } from './features/purchases/PurchaseDetailPage';
import { RecordPaymentPage } from './features/payments/RecordPaymentPage';
import { PaymentHistoryPage } from './features/payments/PaymentHistoryPage';
import { PaymentReceiptPage } from './features/payments/PaymentReceiptPage';
import { OutstandingPage } from './features/payments/OutstandingPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { ExpensesPage } from './features/expenses/ExpensesPage';
import { LabourPaymentsPage, LabourersPage } from './features/labour/LabourPages';

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <Spinner label="Checking your login" />;
  if (!user) return <Navigate to="/login" replace />;
  return <DataProvider><AppLayout /></DataProvider>;
}

/** Hides a page from roles without the permission; the API refuses them too. */
function Need({ perm, children }) {
  const { can } = useAuth();
  return can(perm) ? children
    : <EmptyState icon={ShieldOff} title="You do not have access to this page" text="Ask the admin if you need it for your work" />;
}

const page = (perm, el) => <Need perm={perm}>{el}</Need>;

/** Old stock inward / outward links open the merged stock in and out page. */
function OldStockLink({ type }) {
  const [params] = useSearchParams();
  const q = new URLSearchParams({ type, ...(params.get('new') ? { new: type === 'IN' ? 'in' : 'out' } : {}) });
  return <Navigate to={`/stock/entries?${q}`} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <FeedbackProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/switch" element={<SwitchPage />} />
            <Route element={<Protected />}>
              <Route index element={page('dashboard.view', <DashboardPage />)} />
              <Route path="units" element={page('units.switch', <UnitsPage />)} />
              <Route element={<Section id="stock" />}>
                <Route path="stock" element={<Navigate to="/stock/current" replace />} />
                <Route path="stock/current" element={page('stock.view', <CurrentStockPage />)} />
                <Route path="stock/entries" element={page('stock.view', <StockEntriesPage />)} />
                <Route path="stock/adjustments" element={page('stock.view', <AdjustmentsPage />)} />
                <Route path="stock/ledger" element={page('stock.view', <LedgerPage />)} />
                <Route path="materials" element={page('stock.view', <MaterialsPage />)} />
              </Route>
              <Route path="stock/inward" element={<OldStockLink type="IN" />} />
              <Route path="stock/outward" element={<OldStockLink type="OUT" />} />
              <Route element={<Section id="billets" />}>
                <Route path="billets" element={page('billets.view', <BilletStockPage />)} />
                <Route path="billets/entries" element={page('billets.view', <BilletEntriesPage />)} />
              </Route>
              <Route element={<Section id="purchases" />}>
                <Route path="purchases" element={page('purchases.view', <PurchasesPage />)} />
                <Route path="purchases/new" element={page('purchases.create', <PurchaseFormPage />)} />
                <Route path="purchases/:id" element={page('purchases.view', <PurchaseDetailPage />)} />
                <Route path="suppliers" element={page('suppliers.view', <SuppliersPage />)} />
                <Route path="suppliers/:id" element={page('suppliers.view', <SupplierDetailPage />)} />
              </Route>
              <Route element={<Section id="payments" />}>
                <Route path="payments/outstanding" element={page('payments.view', <OutstandingPage />)} />
                <Route path="payments/new" element={page('payments.create', <RecordPaymentPage />)} />
                <Route path="payments" element={page('payments.view', <PaymentHistoryPage />)} />
                <Route path="payments/:id" element={page('payments.view', <PaymentReceiptPage />)} />
              </Route>
              <Route element={<Section id="expenses" />}>
                <Route path="expenses" element={page('expenses.view', <ExpensesPage />)} />
              </Route>
              <Route element={<Section id="labour" />}>
                <Route path="labour" element={page('labour.view', <LabourPaymentsPage />)} />
                <Route path="labour/people" element={page('labour.view', <LabourersPage />)} />
              </Route>
              <Route element={<Section id="reports" />}>
                <Route path="reports/:group" element={<ReportsPage />} />
              </Route>
              <Route element={<Section id="settings" />}>
                <Route path="settings" element={<SettingsPage />} />
                <Route path="users" element={page('users.manage', <UsersPage />)} />
                <Route path="settings/phones" element={page('phones.setup', <PhonesPage />)} />
                <Route path="settings/backups" element={page('settings.manage', <BackupsPage />)} />
                <Route path="settings/tally/*" element={page('tally.manage', <TallyPage />)} />
              </Route>
              <Route path="*" element={<EmptyState title="Page not found" text="Use the menu to find what you need" />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </FeedbackProvider>
    </AuthProvider>
  );
}
