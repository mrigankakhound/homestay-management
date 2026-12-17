import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AppLayout } from './components/AppLayout';
import { LoginPage } from './features/auth/LoginPage';
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './features/auth/ResetPasswordPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { RoomsPage } from './features/rooms/RoomsPage';
import { PricingPage } from './features/rooms/PricingPage';
import { GuestsPage } from './features/guests/GuestsPage';
import { BookingsPage } from './features/bookings/BookingsPage';
import { CalendarPage } from './features/bookings/CalendarPage';
import { StaysPage } from './features/stays/StaysPage';
import { PaymentsPage } from './features/payments/PaymentsPage';
import { InvoicesPage } from './features/invoices/InvoicesPage';
import { ExpensesPage } from './features/expenses/ExpensesPage';
import { ReportsPage } from './features/reports/ReportsPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { NotificationsPage } from './features/notifications/NotificationsPage';

const routerBase =
  import.meta.env.BASE_URL && import.meta.env.BASE_URL !== '/'
    ? import.meta.env.BASE_URL.replace(/\/+$/, '')
    : undefined;

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <BrowserRouter basename={routerBase}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />

          <Route
            path="/"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          >
            <Route
              index
              element={
                <ProtectedRoute requiredPermission="dashboard:view">
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="rooms"
              element={
                <ProtectedRoute requiredPermission="rooms:read">
                  <RoomsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="pricing"
              element={
                <ProtectedRoute requiredPermission="pricing:read">
                  <PricingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="guests"
              element={
                <ProtectedRoute requiredPermission="guests:read">
                  <GuestsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="bookings"
              element={
                <ProtectedRoute requiredPermission="bookings:read">
                  <BookingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="calendar"
              element={
                <ProtectedRoute requiredPermission="bookings:read">
                  <CalendarPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="stays"
              element={
                <ProtectedRoute requiredPermission="stays:read">
                  <StaysPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="payments"
              element={
                <ProtectedRoute requiredPermission="payments:read">
                  <PaymentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="invoices"
              element={
                <ProtectedRoute requiredPermission="invoices:read">
                  <InvoicesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="expenses"
              element={
                <ProtectedRoute requiredPermission="expenses:read">
                  <ExpensesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="reports"
              element={
                <ProtectedRoute requiredPermission="reports:read">
                  <ReportsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="notifications"
              element={
                <ProtectedRoute requiredPermission="notifications:read">
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="settings"
              element={
                <ProtectedRoute requiredPermission="settings:read">
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
};

export default App;
