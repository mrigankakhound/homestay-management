import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BedDouble,
  Bell,
  CalendarDays,
  ClipboardList,
  CreditCard,
  FileText,
  Home,
  IndianRupee,
  KeyRound,
  LogOut,
  Menu,
  Receipt,
  Settings,
  Tag,
  TrendingUp,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api, getErrorMessage } from '../services/api';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  permission?: string;
}

export const AppLayout: React.FC = () => {
  const { user, logout, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState<{ type: 'success' | 'danger'; text: string } | null>(null);

  const navItems: NavItem[] = [
    { to: '/', label: 'Dashboard', icon: <Home size={17} />, permission: 'dashboard:view' },
    { to: '/rooms', label: 'Rooms', icon: <BedDouble size={17} />, permission: 'rooms:read' },
    { to: '/pricing', label: 'Room Pricing', icon: <Tag size={17} />, permission: 'pricing:read' },
    { to: '/guests', label: 'Guests', icon: <Users size={17} />, permission: 'guests:read' },
    { to: '/bookings', label: 'Bookings', icon: <ClipboardList size={17} />, permission: 'bookings:read' },
    { to: '/calendar', label: 'Calendar', icon: <CalendarDays size={17} />, permission: 'bookings:read' },
    { to: '/stays', label: 'Check-In & Stays', icon: <UserCheck size={17} />, permission: 'stays:read' },
    { to: '/payments', label: 'Payments', icon: <CreditCard size={17} />, permission: 'payments:read' },
    { to: '/invoices', label: 'Invoices', icon: <FileText size={17} />, permission: 'invoices:read' },
    { to: '/expenses', label: 'Expenses', icon: <Receipt size={17} />, permission: 'expenses:read' },
    { to: '/reports', label: 'Reports', icon: <TrendingUp size={17} />, permission: 'reports:read' },
    { to: '/notifications', label: 'Notifications', icon: <Bell size={17} />, permission: 'notifications:read' },
    { to: '/settings', label: 'Settings', icon: <Settings size={17} />, permission: 'settings:read' },
  ];

  const visibleNav = navItems.filter((item) => !item.permission || hasPermission(item.permission));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdMsg(null);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setPwdMsg({ type: 'success', text: 'Password updated. Logging out...' });
      setTimeout(async () => {
        setShowPwdModal(false);
        await logout();
        navigate('/login');
      }, 1000);
    } catch (err) {
      setPwdMsg({ type: 'danger', text: getErrorMessage(err) });
    }
  };

  const renderLinks = (onClick?: () => void) => (
    <nav className="d-flex flex-column gap-1 p-2">
      {visibleNav.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === '/'}
          onClick={onClick}
          className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
        >
          {item.icon}
          <span>{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="app-sidebar d-none d-lg-flex">
        <div className="px-3 py-3 border-bottom d-flex align-items-center gap-2">
          <IndianRupee size={20} className="text-primary-navy" />
          <div>
            <div className="fw-bold text-primary-navy" style={{ fontSize: '0.95rem' }}>
              Homestay Desk
            </div>
            <div className="text-muted" style={{ fontSize: '0.75rem' }}>
              Property Management
            </div>
          </div>
        </div>
        <div className="flex-grow-1 overflow-auto py-1">{renderLinks()}</div>
        <div className="p-3 border-top bg-light">
          <div className="fw-semibold small text-truncate">{user?.fullName}</div>
          <div className="text-muted" style={{ fontSize: '0.75rem' }}>
            {user?.roleName}
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-lg-none"
          style={{ zIndex: 1050, backgroundColor: 'rgba(0,0,0,0.4)' }}
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="bg-white h-100 d-flex flex-column"
            style={{ width: '260px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 border-bottom d-flex justify-content-between align-items-center">
              <span className="fw-bold text-primary-navy">Homestay Desk</span>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-grow-1 overflow-auto">
              {renderLinks(() => setMobileMenuOpen(false))}
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="app-main">
        <header className="app-topbar">
          <div className="d-flex align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-lg-none"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <span className="fw-semibold text-dark d-none d-sm-inline">
              Single-Property Operations
            </span>
          </div>

          <div className="d-flex align-items-center gap-2">
            <span className="text-muted small d-none d-md-inline me-2">
              {user?.email} ({user?.roleCode})
            </span>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={() => {
                setPwdMsg(null);
                setCurrentPassword('');
                setNewPassword('');
                setShowPwdModal(true);
              }}
            >
              <KeyRound size={14} />
              <span className="d-none d-sm-inline">Password</span>
            </button>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
              onClick={handleLogout}
            >
              <LogOut size={14} />
              <span>Logout</span>
            </button>
          </div>
        </header>

        <main className="p-3 p-md-4 flex-grow-1">
          <Outlet />
        </main>
      </div>

      {/* Change Password Modal */}
      {showPwdModal && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-sm modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleChangePassword}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">Change Password</h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setShowPwdModal(false)}
                  />
                </div>
                <div className="modal-body">
                  {pwdMsg && <div className={`alert alert-${pwdMsg.type} py-2 small`}>{pwdMsg.text}</div>}
                  <div className="mb-2">
                    <label className="form-label small fw-semibold">Current Password</label>
                    <input
                      type="password"
                      className="form-control form-control-sm"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                  </div>
                  <div className="mb-2">
                    <label className="form-label small fw-semibold">New Password (min 8 chars)</label>
                    <input
                      type="password"
                      className="form-control form-control-sm"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setShowPwdModal(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Update Password
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
