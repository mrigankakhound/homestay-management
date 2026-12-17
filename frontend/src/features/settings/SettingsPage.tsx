import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Plus, Upload } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { StatusBadge } from '../../components/StatusBadge';

interface StaffUser {
  id: string;
  fullName: string;
  email: string;
  mobile?: string | null;
  isActive: boolean;
  role: { code: 'ADMIN' | 'RECEPTIONIST' | 'ACCOUNTANT'; name: string };
}

interface TaxRule {
  id: string;
  name: string;
  taxCategory: 'ACCOMMODATION' | 'FOOD' | 'SERVICE' | 'GENERAL';
  taxPercentage: string;
  cgstPercent: string;
  sgstPercent: string;
  sacCode?: string | null;
  minTariff?: string | null;
  maxTariff?: string | null;
  effectiveFrom: string;
  isActive: boolean;
}

export const SettingsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWriteSettings = hasPermission('settings:write');
  const canWriteGst = hasPermission('gst:write');
  const canManageUsers = hasPermission('users:write');
  const canReadAudit = hasPermission('audit:read');

  const [tab, setTab] = useState<'property' | 'gst' | 'staff' | 'audit'>('property');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [propertyForm, setPropertyForm] = useState({
    name: '',
    legalName: '',
    address: '',
    city: '',
    state: '',
    stateCode: '',
    postalCode: '',
    country: 'India',
    phone: '',
    email: '',
    website: '',
  });

  const [settingsForm, setSettingsForm] = useState({
    currencyCode: 'INR',
    currencySymbol: '₹',
    timezone: 'Asia/Kolkata',
    defaultCheckInTime: '13:00',
    defaultCheckOutTime: '11:00',
    bookingPrefix: 'BK',
    invoicePrefix: 'INV',
    creditNotePrefix: 'CN',
    receiptPrefix: 'RCP',
    invoiceFooterNote: '',
    invoiceTerms: '',
    authorizedSignatoryLabel: 'Authorized Signatory',
    isGstRegistered: false,
    gstin: '',
    applyGstOnRoom: true,
    applyGstOnServices: true,
  });

  const [taxRules, setTaxRules] = useState<TaxRule[]>([]);
  const [newTax, setNewTax] = useState({
    name: '',
    taxCategory: 'ACCOMMODATION' as TaxRule['taxCategory'],
    taxPercentage: 12,
    sacCode: '996311',
    minTariff: '',
    maxTariff: '',
    effectiveFrom: dayjs().format('YYYY-MM-DD'),
  });

  const [staff, setStaff] = useState<StaffUser[]>([]);
  const [newStaff, setNewStaff] = useState({
    fullName: '',
    email: '',
    mobile: '',
    password: '',
    roleCode: 'RECEPTIONIST' as 'ADMIN' | 'RECEPTIONIST' | 'ACCOUNTANT',
  });

  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: string;
      action: string;
      entityType: string;
      entityId: string;
      createdAt: string;
      user?: { fullName: string; email: string } | null;
    }>
  >([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const sRes = await api.get('/settings');
      const { property, settings, taxConfigurations } = sRes.data.data;
      setPropertyForm({
        name: property.name || '',
        legalName: property.legalName || '',
        address: property.address || '',
        city: property.city || '',
        state: property.state || '',
        stateCode: property.stateCode || '',
        postalCode: property.postalCode || '',
        country: property.country || 'India',
        phone: property.phone || '',
        email: property.email || '',
        website: property.website || '',
      });
      if (settings) {
        setSettingsForm({
          currencyCode: settings.currencyCode,
          currencySymbol: settings.currencySymbol,
          timezone: settings.timezone,
          defaultCheckInTime: settings.defaultCheckInTime,
          defaultCheckOutTime: settings.defaultCheckOutTime,
          bookingPrefix: settings.bookingPrefix,
          invoicePrefix: settings.invoicePrefix,
          creditNotePrefix: settings.creditNotePrefix,
          receiptPrefix: settings.receiptPrefix,
          invoiceFooterNote: settings.invoiceFooterNote || '',
          invoiceTerms: settings.invoiceTerms || '',
          authorizedSignatoryLabel: settings.authorizedSignatoryLabel,
          isGstRegistered: settings.isGstRegistered,
          gstin: settings.gstin || '',
          applyGstOnRoom: settings.applyGstOnRoom,
          applyGstOnServices: settings.applyGstOnServices,
        });
      }
      setTaxRules(taxConfigurations || []);

      if (canManageUsers) {
        const uRes = await api.get('/users', { params: { limit: 100 } });
        setStaff(uRes.data.data);
      }
      if (canReadAudit) {
        const aRes = await api.get('/audit-logs', { params: { limit: 50 } });
        setAuditLogs(aRes.data.data);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [canManageUsers, canReadAudit]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSavePropertyAndSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await api.put('/properties', propertyForm);
      await api.put('/settings', settingsForm);
      setSuccessMsg('Property profile and settings saved.');
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleLogoUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      const fd = new FormData();
      fd.append('logo', file);
      await api.post('/properties/logo', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSuccessMsg('Property logo uploaded.');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCreateTax = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/settings/taxes', {
        name: newTax.name,
        taxCategory: newTax.taxCategory,
        taxPercentage: Number(newTax.taxPercentage),
        sacCode: newTax.sacCode || null,
        minTariff: newTax.minTariff !== '' ? Number(newTax.minTariff) : null,
        maxTariff: newTax.maxTariff !== '' ? Number(newTax.maxTariff) : null,
        effectiveFrom: new Date(newTax.effectiveFrom).toISOString(),
        isActive: true,
      });
      setNewTax({
        name: '',
        taxCategory: 'ACCOMMODATION',
        taxPercentage: 12,
        sacCode: '996311',
        minTariff: '',
        maxTariff: '',
        effectiveFrom: dayjs().format('YYYY-MM-DD'),
      });
      setSuccessMsg('GST rule added.');
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.post('/users', newStaff);
      setNewStaff({
        fullName: '',
        email: '',
        mobile: '',
        password: '',
        roleCode: 'RECEPTIONIST',
      });
      setSuccessMsg('Staff user created.');
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleToggleUserActive = async (u: StaffUser) => {
    setError(null);
    try {
      await api.patch(`/users/${u.id}`, { isActive: !u.isActive });
      await loadAll();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="mb-3">
        <h5 className="mb-0 fw-bold text-primary-navy">Property Settings &amp; Administration</h5>
        <div className="text-muted small">
          Property profile, invoice prefixes, GST rules, staff roles, and audit trail
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'property' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('property')}
          >
            Property &amp; Invoice Settings
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'gst' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('gst')}
          >
            GST Configuration
          </button>
        </li>
        {canManageUsers && (
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${tab === 'staff' ? 'active fw-semibold' : ''}`}
              onClick={() => setTab('staff')}
            >
              Staff Users
            </button>
          </li>
        )}
        {canReadAudit && (
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${tab === 'audit' ? 'active fw-semibold' : ''}`}
              onClick={() => setTab('audit')}
            >
              Audit Logs
            </button>
          </li>
        )}
      </ul>

      {loading ? (
        <div className="panel-card p-4 text-center text-muted">Loading settings...</div>
      ) : tab === 'property' ? (
        <form onSubmit={handleSavePropertyAndSettings} className="panel-card p-3">
          <h6 className="fw-bold mb-2">Property Details</h6>
          <div className="row g-2 mb-3">
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Property Name</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.name}
                onChange={(e) => setPropertyForm({ ...propertyForm, name: e.target.value })}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Legal Name</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.legalName}
                onChange={(e) => setPropertyForm({ ...propertyForm, legalName: e.target.value })}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Logo Upload</label>
              <div className="input-group input-group-sm">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="form-control"
                  disabled={!canWriteSettings}
                  onChange={(e) => handleLogoUpload(e.target.files?.[0] || null)}
                />
                <span className="input-group-text">
                  <Upload size={13} />
                </span>
              </div>
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Address</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.address}
                onChange={(e) => setPropertyForm({ ...propertyForm, address: e.target.value })}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">City</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.city}
                onChange={(e) => setPropertyForm({ ...propertyForm, city: e.target.value })}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">State</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.state}
                onChange={(e) => setPropertyForm({ ...propertyForm, state: e.target.value })}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">PIN Code</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.postalCode}
                onChange={(e) => setPropertyForm({ ...propertyForm, postalCode: e.target.value })}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Phone</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.phone}
                onChange={(e) => setPropertyForm({ ...propertyForm, phone: e.target.value })}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Email</label>
              <input
                type="email"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.email}
                onChange={(e) => setPropertyForm({ ...propertyForm, email: e.target.value })}
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Website</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={propertyForm.website}
                onChange={(e) => setPropertyForm({ ...propertyForm, website: e.target.value })}
              />
            </div>
          </div>

          <h6 className="fw-bold mb-2">Operations &amp; Invoice Configuration</h6>
          <div className="row g-2 mb-3">
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Default Check-In</label>
              <input
                type="time"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.defaultCheckInTime}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultCheckInTime: e.target.value })
                }
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Default Check-Out</label>
              <input
                type="time"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.defaultCheckOutTime}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, defaultCheckOutTime: e.target.value })
                }
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Booking Prefix</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.bookingPrefix}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, bookingPrefix: e.target.value })
                }
              />
            </div>
            <div className="col-md-2">
              <label className="form-label small fw-semibold">Invoice Prefix</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.invoicePrefix}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, invoicePrefix: e.target.value })
                }
              />
            </div>
            <div className="col-md-4">
              <label className="form-label small fw-semibold">Signatory Label</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.authorizedSignatoryLabel}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, authorizedSignatoryLabel: e.target.value })
                }
              />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Invoice Footer Note</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.invoiceFooterNote}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, invoiceFooterNote: e.target.value })
                }
              />
            </div>
            <div className="col-md-6">
              <label className="form-label small fw-semibold">Invoice Terms</label>
              <input
                type="text"
                className="form-control form-control-sm"
                disabled={!canWriteSettings}
                value={settingsForm.invoiceTerms}
                onChange={(e) =>
                  setSettingsForm({ ...settingsForm, invoiceTerms: e.target.value })
                }
              />
            </div>
          </div>

          {canWriteSettings && (
            <button type="submit" className="btn btn-sm btn-primary">
              Save Property &amp; Invoice Settings
            </button>
          )}
        </form>
      ) : tab === 'gst' ? (
        <div className="panel-card p-3">
          <form onSubmit={handleSavePropertyAndSettings} className="border rounded p-3 bg-light mb-3">
            <div className="row g-2 align-items-end">
              <div className="col-md-3">
                <div className="form-check">
                  <input
                    type="checkbox"
                    className="form-check-input"
                    id="gstReg"
                    disabled={!canWriteGst}
                    checked={settingsForm.isGstRegistered}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, isGstRegistered: e.target.checked })
                    }
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="gstReg">
                    Property is GST Registered
                  </label>
                </div>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold">GSTIN (15 chars)</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  disabled={!canWriteGst || !settingsForm.isGstRegistered}
                  value={settingsForm.gstin}
                  onChange={(e) => setSettingsForm({ ...settingsForm, gstin: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <div className="form-check">
                  <input
                    type="checkbox"
                    className="form-check-input"
                    id="gstRoom"
                    disabled={!canWriteGst}
                    checked={settingsForm.applyGstOnRoom}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, applyGstOnRoom: e.target.checked })
                    }
                  />
                  <label className="form-check-label small" htmlFor="gstRoom">
                    Tax on Room
                  </label>
                </div>
              </div>
              <div className="col-md-3">
                {canWriteGst && (
                  <button type="submit" className="btn btn-sm btn-primary w-100">
                    Update GST Status
                  </button>
                )}
              </div>
            </div>
          </form>

          <h6 className="fw-bold small mb-2">Configured Tax Slabs</h6>
          <div className="table-responsive mb-3">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Category</th>
                  <th>Total %</th>
                  <th>CGST / SGST</th>
                  <th>Tariff Range</th>
                  <th>SAC</th>
                  <th>Effective</th>
                </tr>
              </thead>
              <tbody>
                {taxRules.map((t) => (
                  <tr key={t.id}>
                    <td className="small fw-semibold">{t.name}</td>
                    <td className="small">{t.taxCategory}</td>
                    <td className="small">{Number(t.taxPercentage).toFixed(2)}%</td>
                    <td className="small">
                      {Number(t.cgstPercent)}% + {Number(t.sgstPercent)}%
                    </td>
                    <td className="small">
                      {t.minTariff || '0'} – {t.maxTariff || 'No Limit'}
                    </td>
                    <td className="small">{t.sacCode || '-'}</td>
                    <td className="small">{dayjs(t.effectiveFrom).format('DD MMM YYYY')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canWriteGst && (
            <form onSubmit={handleCreateTax} className="border rounded p-2">
              <div className="fw-semibold small mb-2">Add Tax Rule</div>
              <div className="row g-2">
                <div className="col-md-3">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Rule Name"
                    required
                    value={newTax.name}
                    onChange={(e) => setNewTax({ ...newTax, name: e.target.value })}
                  />
                </div>
                <div className="col-md-2">
                  <select
                    className="form-select form-select-sm"
                    value={newTax.taxCategory}
                    onChange={(e) =>
                      setNewTax({ ...newTax, taxCategory: e.target.value as TaxRule['taxCategory'] })
                    }
                  >
                    <option value="ACCOMMODATION">ACCOMMODATION</option>
                    <option value="FOOD">FOOD</option>
                    <option value="SERVICE">SERVICE</option>
                    <option value="GENERAL">GENERAL</option>
                  </select>
                </div>
                <div className="col-md-1">
                  <input
                    type="number"
                    step="0.01"
                    className="form-control form-control-sm"
                    placeholder="%"
                    required
                    value={newTax.taxPercentage}
                    onChange={(e) =>
                      setNewTax({ ...newTax, taxPercentage: Number(e.target.value) })
                    }
                  />
                </div>
                <div className="col-md-2">
                  <input
                    type="number"
                    className="form-control form-control-sm"
                    placeholder="Min Tariff"
                    value={newTax.minTariff}
                    onChange={(e) => setNewTax({ ...newTax, minTariff: e.target.value })}
                  />
                </div>
                <div className="col-md-2">
                  <input
                    type="number"
                    className="form-control form-control-sm"
                    placeholder="Max Tariff"
                    value={newTax.maxTariff}
                    onChange={(e) => setNewTax({ ...newTax, maxTariff: e.target.value })}
                  />
                </div>
                <div className="col-md-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100">
                    <Plus size={13} /> Add Rule
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      ) : tab === 'staff' ? (
        <div className="panel-card p-3">
          <form onSubmit={handleCreateStaff} className="border rounded p-2 bg-light mb-3">
            <div className="fw-semibold small mb-2">Create Staff Account</div>
            <div className="row g-2">
              <div className="col-md-3">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Full Name"
                  required
                  value={newStaff.fullName}
                  onChange={(e) => setNewStaff({ ...newStaff, fullName: e.target.value })}
                />
              </div>
              <div className="col-md-3">
                <input
                  type="email"
                  className="form-control form-control-sm"
                  placeholder="Email"
                  required
                  value={newStaff.email}
                  onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <input
                  type="password"
                  className="form-control form-control-sm"
                  placeholder="Password (8+)"
                  minLength={8}
                  required
                  value={newStaff.password}
                  onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <select
                  className="form-select form-select-sm"
                  value={newStaff.roleCode}
                  onChange={(e) =>
                    setNewStaff({
                      ...newStaff,
                      roleCode: e.target.value as StaffUser['role']['code'],
                    })
                  }
                >
                  <option value="RECEPTIONIST">RECEPTIONIST</option>
                  <option value="ACCOUNTANT">ACCOUNTANT</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
              </div>
              <div className="col-md-2">
                <button type="submit" className="btn btn-sm btn-primary w-100">
                  Add User
                </button>
              </div>
            </div>
          </form>

          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th className="text-end">Action</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((u) => (
                  <tr key={u.id}>
                    <td className="small fw-semibold">{u.fullName}</td>
                    <td className="small">{u.email}</td>
                    <td className="small">{u.role.name}</td>
                    <td>
                      <StatusBadge status={u.isActive ? 'ACTIVE' : 'INACTIVE'} />
                    </td>
                    <td className="text-end">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        onClick={() => handleToggleUserActive(u)}
                      >
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="panel-card p-3">
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>User</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Entity ID</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="small">{dayjs(log.createdAt).format('DD MMM YY HH:mm:ss')}</td>
                    <td className="small">{log.user?.fullName || 'System'}</td>
                    <td className="small fw-semibold">{log.action}</td>
                    <td className="small">{log.entityType}</td>
                    <td className="small">
                      <code>{log.entityId.slice(0, 8)}...</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
