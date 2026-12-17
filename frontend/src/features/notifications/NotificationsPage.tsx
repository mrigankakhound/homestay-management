import React, { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { Bell, RefreshCw, RotateCw, Send } from 'lucide-react';
import { api, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { PaginationMeta } from '../../types';
import { StatusBadge } from '../../components/StatusBadge';
import { DataTablePagination } from '../../components/DataTablePagination';

interface TemplateConfig {
  id: string;
  templateKey: string;
  metaTemplateName: string;
  languageCode: string;
  isEnabled: boolean;
  isApproved: boolean;
  hasHeader: boolean;
  headerParamCount: number;
  bodyParamCount: number;
  hasButton: boolean;
  buttonParamCount: number;
  paramMapping: { header: string[]; body: string[]; button: string[] };
  description?: string | null;
}

interface NotificationSettingsPayload {
  whatsapp: {
    envEnabled: boolean;
    propertyEnabled: boolean;
    effectivelyEnabled: boolean;
    configured: boolean;
    phoneNumberId: string | null;
    businessAccountId: string | null;
    graphApiVersion: string;
    accessTokenConfigured: boolean;
    appSecretConfigured: boolean;
    webhookVerifyTokenConfigured: boolean;
    webhookUrlPath: string;
    lastWebhookReceivedAt: string | null;
    counts: Record<string, number>;
  };
  telegram: {
    envEnabled: boolean;
    propertyEnabled: boolean;
    effectivelyEnabled: boolean;
    configured: boolean;
    botTokenConfigured: boolean;
    chatIdMasked: string | null;
    counts: Record<string, number>;
  };
  queue: {
    redisEnabled: boolean;
    redisConnected: boolean;
    workerRunning: boolean;
  };
  templates: TemplateConfig[];
}

interface WhatsAppHistoryRow {
  id: string;
  templateName: string;
  languageCode: string;
  recipientPhone: string;
  status: string;
  metaMessageId?: string | null;
  scheduledAt?: string | null;
  sentAt?: string | null;
  deliveredAt?: string | null;
  readAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  guest?: { id: string; fullName: string } | null;
  booking?: { id: string; bookingNumber: string } | null;
}

interface TelegramHistoryRow {
  id: string;
  eventType: string;
  chatId: string;
  messageText: string;
  status: string;
  telegramMessageId?: string | null;
  sentAt?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt: string;
  booking?: { id: string; bookingNumber: string } | null;
}

interface OutboxRow {
  id: string;
  eventType: string;
  aggregateType: string;
  status: string;
  scheduledFor: string;
  processedAt?: string | null;
  bullJobId?: string | null;
  errorMessage?: string | null;
  idempotencyKey: string;
}

export const NotificationsPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canWrite = hasPermission('notifications:write');
  const canRetry = hasPermission('notifications:retry');

  const [tab, setTab] = useState<'overview' | 'whatsapp' | 'telegram' | 'outbox'>('overview');
  const [settingsData, setSettingsData] = useState<NotificationSettingsPayload | null>(null);

  const [waHistory, setWaHistory] = useState<WhatsAppHistoryRow[]>([]);
  const [waMeta, setWaMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [waStatusFilter, setWaStatusFilter] = useState('');

  const [tgHistory, setTgHistory] = useState<TelegramHistoryRow[]>([]);
  const [tgMeta, setTgMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [tgStatusFilter, setTgStatusFilter] = useState('');

  const [outboxRows, setOutboxRows] = useState<OutboxRow[]>([]);
  const [outboxMeta, setOutboxMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });

  const [editingTemplate, setEditingTemplate] = useState<TemplateConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    const res = await api.get('/notifications/settings');
    setSettingsData(res.data.data);
  }, []);

  const loadWaHistory = useCallback(
    async (page = 1) => {
      const res = await api.get('/notifications/whatsapp', {
        params: { page, limit: 20, status: waStatusFilter || undefined },
      });
      setWaHistory(res.data.data);
      setWaMeta(res.data.meta);
    },
    [waStatusFilter],
  );

  const loadTgHistory = useCallback(
    async (page = 1) => {
      const res = await api.get('/notifications/telegram', {
        params: { page, limit: 20, status: tgStatusFilter || undefined },
      });
      setTgHistory(res.data.data);
      setTgMeta(res.data.meta);
    },
    [tgStatusFilter],
  );

  const loadOutbox = useCallback(async (page = 1) => {
    const res = await api.get('/notifications/outbox', { params: { page, limit: 20 } });
    setOutboxRows(res.data.data);
    setOutboxMeta(res.data.meta);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([loadSettings(), loadWaHistory(1), loadTgHistory(1), loadOutbox(1)]);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [loadSettings, loadWaHistory, loadTgHistory, loadOutbox]);

  useEffect(() => {
    refreshAll();
  }, []);

  useEffect(() => {
    loadWaHistory(1).catch(() => {});
  }, [waStatusFilter]);

  useEffect(() => {
    loadTgHistory(1).catch(() => {});
  }, [tgStatusFilter]);

  const handleToggleChannel = async (
    channel: 'whatsappNotificationsEnabled' | 'telegramNotificationsEnabled',
    nextVal: boolean,
  ) => {
    setError(null);
    setSuccessMsg(null);
    try {
      await api.patch('/notifications/settings', { [channel]: nextVal });
      setSuccessMsg('Notification channel setting updated.');
      await loadSettings();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleTestTelegram = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      await api.post('/notifications/telegram/test');
      setSuccessMsg('Telegram test message delivered to staff group.');
      await Promise.all([loadSettings(), loadTgHistory(1)]);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    setError(null);
    setSuccessMsg(null);
    try {
      await api.put(`/notifications/templates/${editingTemplate.templateKey}`, {
        metaTemplateName: editingTemplate.metaTemplateName,
        languageCode: editingTemplate.languageCode,
        isEnabled: editingTemplate.isEnabled,
        isApproved: editingTemplate.isApproved,
        hasHeader: editingTemplate.hasHeader,
        headerParamCount: editingTemplate.headerParamCount,
        bodyParamCount: editingTemplate.bodyParamCount,
        hasButton: editingTemplate.hasButton,
        buttonParamCount: editingTemplate.buttonParamCount,
        paramMapping: editingTemplate.paramMapping,
        description: editingTemplate.description,
      });
      setEditingTemplate(null);
      setSuccessMsg('WhatsApp template configuration saved.');
      await loadSettings();
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleRetryWhatsApp = async (id: string) => {
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.post(`/notifications/whatsapp/${id}/retry`);
      setSuccessMsg(`WhatsApp retry status: ${res.data.data.status}`);
      await Promise.all([loadSettings(), loadWaHistory(waMeta.page)]);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleRetryTelegram = async (id: string) => {
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.post(`/notifications/telegram/${id}/retry`);
      setSuccessMsg(`Telegram retry status: ${res.data.data.status}`);
      await Promise.all([loadSettings(), loadTgHistory(tgMeta.page)]);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const handleReconcile = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await api.post('/notifications/outbox/reconcile');
      const r = res.data.data;
      setSuccessMsg(
        `Reconciled: ${r.missingStayRemindersRecovered} stay reminders recovered, ${r.requeued} queued, ${r.executedDirectly} executed.`,
      );
      await loadOutbox(1);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h5 className="mb-0 fw-bold text-primary-navy">
            <Bell size={18} className="me-1" /> Notifications &amp; Messaging
          </h5>
          <div className="text-muted small">
            Meta WhatsApp Cloud API (Guests), Telegram Bot API (Staff), and BullMQ Outbox Scheduler
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
          onClick={refreshAll}
          disabled={loading}
        >
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {error && <div className="alert alert-danger py-2 small">{error}</div>}
      {successMsg && <div className="alert alert-success py-2 small">{successMsg}</div>}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'overview' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('overview')}
          >
            Channel Settings &amp; Templates
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'whatsapp' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('whatsapp')}
          >
            WhatsApp History ({waMeta.total})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'telegram' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('telegram')}
          >
            Telegram History ({tgMeta.total})
          </button>
        </li>
        <li className="nav-item">
          <button
            type="button"
            className={`nav-link ${tab === 'outbox' ? 'active fw-semibold' : ''}`}
            onClick={() => setTab('outbox')}
          >
            Scheduled Reminders &amp; Outbox ({outboxMeta.total})
          </button>
        </li>
      </ul>

      {loading && !settingsData ? (
        <div className="panel-card p-4 text-center text-muted">Loading notification settings...</div>
      ) : tab === 'overview' && settingsData ? (
        <>
          <div className="row g-3 mb-3">
            {/* WhatsApp Card */}
            <div className="col-lg-6">
              <div className="panel-card p-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <h6 className="fw-bold mb-0">Meta WhatsApp Cloud API (Guest)</h6>
                  <StatusBadge
                    status={settingsData.whatsapp.effectivelyEnabled ? 'ACTIVE' : 'INACTIVE'}
                    label={settingsData.whatsapp.effectivelyEnabled ? 'ENABLED' : 'DISABLED'}
                  />
                </div>
                <div className="small mb-2">
                  <div>
                    <strong>Server Credentials:</strong>{' '}
                    {settingsData.whatsapp.configured ? 'Configured' : 'Missing in backend .env'}
                  </div>
                  <div>
                    <strong>Phone Number ID:</strong>{' '}
                    {settingsData.whatsapp.phoneNumberId || 'Not set'} |{' '}
                    <strong>WABA ID:</strong>{' '}
                    {settingsData.whatsapp.businessAccountId || 'Not set'}
                  </div>
                  <div>
                    <strong>Graph API:</strong> {settingsData.whatsapp.graphApiVersion} |{' '}
                    <strong>App Secret:</strong>{' '}
                    {settingsData.whatsapp.appSecretConfigured ? 'Set (HMAC active)' : 'Not set'}
                  </div>
                  <div>
                    <strong>Webhook Path:</strong>{' '}
                    <code>{settingsData.whatsapp.webhookUrlPath}</code> |{' '}
                    <strong>Last Event:</strong>{' '}
                    {settingsData.whatsapp.lastWebhookReceivedAt
                      ? dayjs(settingsData.whatsapp.lastWebhookReceivedAt).format('DD MMM YY HH:mm')
                      : 'None'}
                  </div>
                </div>

                <div className="d-flex flex-wrap gap-2 small mb-3">
                  <span className="border rounded px-2 py-1 bg-light">
                    Sent: <strong>{settingsData.whatsapp.counts.SENT || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light">
                    Delivered: <strong>{settingsData.whatsapp.counts.DELIVERED || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light">
                    Read: <strong>{settingsData.whatsapp.counts.READ || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light text-danger">
                    Failed: <strong>{settingsData.whatsapp.counts.FAILED || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light">
                    Skipped: <strong>{settingsData.whatsapp.counts.SKIPPED || 0}</strong>
                  </span>
                </div>

                {canWrite && (
                  <div className="form-check form-switch">
                    <input
                      className="form-check-input"
                      type="checkbox"
                      id="waSwitch"
                      checked={settingsData.whatsapp.propertyEnabled}
                      onChange={(e) =>
                        handleToggleChannel('whatsappNotificationsEnabled', e.target.checked)
                      }
                    />
                    <label className="form-check-label small fw-semibold" htmlFor="waSwitch">
                      Enable Guest WhatsApp Notifications
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* Telegram Card */}
            <div className="col-lg-6">
              <div className="panel-card p-3 h-100">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <h6 className="fw-bold mb-0">Telegram Staff Group Alerts</h6>
                  <StatusBadge
                    status={settingsData.telegram.effectivelyEnabled ? 'ACTIVE' : 'INACTIVE'}
                    label={settingsData.telegram.effectivelyEnabled ? 'ENABLED' : 'DISABLED'}
                  />
                </div>
                <div className="small mb-2">
                  <div>
                    <strong>Bot Token:</strong>{' '}
                    {settingsData.telegram.botTokenConfigured ? 'Configured (masked)' : 'Not set'}
                  </div>
                  <div>
                    <strong>Group Chat ID:</strong>{' '}
                    {settingsData.telegram.chatIdMasked || 'Not set'}
                  </div>
                  <div>
                    <strong>BullMQ / Redis:</strong>{' '}
                    {settingsData.queue.redisEnabled
                      ? settingsData.queue.redisConnected
                        ? 'Connected (Workers active)'
                        : 'Enabled (Reconnecting)'
                      : 'Disabled (PostgreSQL outbox mode)'}
                  </div>
                </div>

                <div className="d-flex flex-wrap gap-2 small mb-3">
                  <span className="border rounded px-2 py-1 bg-light">
                    Sent: <strong>{settingsData.telegram.counts.SENT || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light text-danger">
                    Failed: <strong>{settingsData.telegram.counts.FAILED || 0}</strong>
                  </span>
                  <span className="border rounded px-2 py-1 bg-light">
                    Skipped: <strong>{settingsData.telegram.counts.SKIPPED || 0}</strong>
                  </span>
                </div>

                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
                  {canWrite && (
                    <div className="form-check form-switch">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id="tgSwitch"
                        checked={settingsData.telegram.propertyEnabled}
                        onChange={(e) =>
                          handleToggleChannel('telegramNotificationsEnabled', e.target.checked)
                        }
                      />
                      <label className="form-check-label small fw-semibold" htmlFor="tgSwitch">
                        Enable Staff Telegram Alerts
                      </label>
                    </div>
                  )}
                  {canWrite && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
                      onClick={handleTestTelegram}
                    >
                      <Send size={13} />
                      <span>Test Connection</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* WhatsApp Templates Table */}
          <div className="panel-card p-3">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div>
                <h6 className="fw-bold mb-0">Meta WhatsApp Templates</h6>
                <div className="text-muted small">
                  Templates must be created and approved in Meta WhatsApp Manager before marking
                  them Approved here. Unapproved or disabled templates are safely skipped.
                </div>
              </div>
            </div>
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Trigger Key</th>
                    <th>Meta Template Name</th>
                    <th>Language</th>
                    <th>Params</th>
                    <th>Enabled</th>
                    <th>Meta Approved</th>
                    {canWrite && <th className="text-end">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {settingsData.templates.map((tpl) => (
                    <tr key={tpl.id}>
                      <td className="small fw-semibold">
                        <code>{tpl.templateKey}</code>
                      </td>
                      <td className="small">{tpl.metaTemplateName}</td>
                      <td className="small">{tpl.languageCode}</td>
                      <td className="small">{tpl.bodyParamCount} body</td>
                      <td>
                        <StatusBadge status={tpl.isEnabled ? 'ACTIVE' : 'INACTIVE'} />
                      </td>
                      <td>
                        <StatusBadge
                          status={tpl.isApproved ? 'PAID' : 'PENDING'}
                          label={tpl.isApproved ? 'APPROVED' : 'UNAPPROVED'}
                        />
                      </td>
                      {canWrite && (
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => setEditingTemplate(tpl)}
                          >
                            Configure
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : tab === 'whatsapp' ? (
        <div className="panel-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-bold mb-0">WhatsApp Delivery Log</h6>
            <select
              className="form-select form-select-sm"
              style={{ width: '180px' }}
              value={waStatusFilter}
              onChange={(e) => setWaStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="SENT">SENT</option>
              <option value="DELIVERED">DELIVERED</option>
              <option value="READ">READ</option>
              <option value="FAILED">FAILED</option>
              <option value="SKIPPED">SKIPPED</option>
            </select>
          </div>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Template</th>
                  <th>Guest / Booking</th>
                  <th>Recipient</th>
                  <th>Status</th>
                  <th>WAMID / Error</th>
                  {canRetry && <th className="text-end">Retry</th>}
                </tr>
              </thead>
              <tbody>
                {waHistory.map((row) => (
                  <tr key={row.id}>
                    <td className="small">{dayjs(row.createdAt).format('DD MMM YY HH:mm')}</td>
                    <td className="small fw-semibold">{row.templateName}</td>
                    <td className="small">
                      {row.guest?.fullName || '-'} {row.booking ? `(${row.booking.bookingNumber})` : ''}
                    </td>
                    <td className="small">{row.recipientPhone}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="small text-break" style={{ maxWidth: '280px' }}>
                      {row.metaMessageId ? (
                        <code>{row.metaMessageId}</code>
                      ) : (
                        <span className="text-muted">
                          {row.errorCode ? `${row.errorCode}: ` : ''}
                          {row.errorMessage || '-'}
                        </span>
                      )}
                    </td>
                    {canRetry && (
                      <td className="text-end">
                        {!row.metaMessageId && ['FAILED', 'SKIPPED'].includes(row.status) && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary"
                            onClick={() => handleRetryWhatsApp(row.id)}
                          >
                            <RotateCw size={12} className="me-1" />
                            Retry
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {waHistory.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-muted py-4 small">
                      No WhatsApp notifications recorded yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <DataTablePagination meta={waMeta} onPageChange={(p) => loadWaHistory(p)} />
        </div>
      ) : tab === 'telegram' ? (
        <div className="panel-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-bold mb-0">Telegram Staff Alerts Log</h6>
            <select
              className="form-select form-select-sm"
              style={{ width: '180px' }}
              value={tgStatusFilter}
              onChange={(e) => setTgStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="SENT">SENT</option>
              <option value="FAILED">FAILED</option>
              <option value="SKIPPED">SKIPPED</option>
            </select>
          </div>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Event</th>
                  <th>Booking</th>
                  <th>Status</th>
                  <th>Message ID / Error</th>
                  {canRetry && <th className="text-end">Retry</th>}
                </tr>
              </thead>
              <tbody>
                {tgHistory.map((row) => (
                  <tr key={row.id}>
                    <td className="small">{dayjs(row.createdAt).format('DD MMM YY HH:mm')}</td>
                    <td className="small fw-semibold">{row.eventType}</td>
                    <td className="small">{row.booking?.bookingNumber || '-'}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="small">
                      {row.telegramMessageId ? (
                        <code>#{row.telegramMessageId}</code>
                      ) : (
                        <span className="text-muted">
                          {row.errorCode ? `${row.errorCode}: ` : ''}
                          {row.errorMessage || '-'}
                        </span>
                      )}
                    </td>
                    {canRetry && (
                      <td className="text-end">
                        {!row.telegramMessageId && ['FAILED', 'SKIPPED'].includes(row.status) && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary"
                            onClick={() => handleRetryTelegram(row.id)}
                          >
                            <RotateCw size={12} className="me-1" />
                            Retry
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {tgHistory.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted py-4 small">
                      No Telegram notifications recorded yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <DataTablePagination meta={tgMeta} onPageChange={(p) => loadTgHistory(p)} />
        </div>
      ) : (
        <div className="panel-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <h6 className="fw-bold mb-0">Transactional Outbox &amp; Scheduled Reminders</h6>
            {canWrite && (
              <button
                type="button"
                className="btn btn-sm btn-outline-primary"
                onClick={handleReconcile}
              >
                Reconcile &amp; Recover Jobs
              </button>
            )}
          </div>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Entity</th>
                  <th>Scheduled For</th>
                  <th>Status</th>
                  <th>BullMQ Job ID</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {outboxRows.map((row) => (
                  <tr key={row.id}>
                    <td className="small fw-semibold">{row.eventType}</td>
                    <td className="small">{row.aggregateType}</td>
                    <td className="small">{dayjs(row.scheduledFor).format('DD MMM YY HH:mm')}</td>
                    <td>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="small">
                      <code>{row.bullJobId || '-'}</code>
                    </td>
                    <td className="small text-muted">{row.errorMessage || '-'}</td>
                  </tr>
                ))}
                {outboxRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted py-4 small">
                      No outbox events recorded yet
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <DataTablePagination meta={outboxMeta} onPageChange={(p) => loadOutbox(p)} />
        </div>
      )}

      {/* Template Edit Modal */}
      {editingTemplate && (
        <div className="modal d-block" style={{ backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <form onSubmit={handleSaveTemplate}>
                <div className="modal-header py-2">
                  <h6 className="modal-title mb-0">
                    Configure Template: {editingTemplate.templateKey}
                  </h6>
                  <button
                    type="button"
                    className="btn-close"
                    onClick={() => setEditingTemplate(null)}
                  />
                </div>
                <div className="modal-body small">
                  <div className="mb-2">
                    <label className="form-label fw-semibold">Meta Template Name</label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      required
                      value={editingTemplate.metaTemplateName}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, metaTemplateName: e.target.value })
                      }
                    />
                  </div>
                  <div className="mb-2">
                    <label className="form-label fw-semibold">Language Code (e.g. en, en_US)</label>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      required
                      value={editingTemplate.languageCode}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, languageCode: e.target.value })
                      }
                    />
                  </div>
                  <div className="form-check mb-2">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="tplEnabled"
                      checked={editingTemplate.isEnabled}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, isEnabled: e.target.checked })
                      }
                    />
                    <label className="form-check-label fw-semibold" htmlFor="tplEnabled">
                      Template Enabled
                    </label>
                  </div>
                  <div className="form-check mb-2">
                    <input
                      type="checkbox"
                      className="form-check-input"
                      id="tplApproved"
                      checked={editingTemplate.isApproved}
                      onChange={(e) =>
                        setEditingTemplate({ ...editingTemplate, isApproved: e.target.checked })
                      }
                    />
                    <label className="form-check-label fw-semibold" htmlFor="tplApproved">
                      Approved in Meta WhatsApp Manager
                    </label>
                  </div>
                  <div className="text-muted mt-2">{editingTemplate.description}</div>
                </div>
                <div className="modal-footer py-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => setEditingTemplate(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-sm btn-primary">
                    Save Template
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
