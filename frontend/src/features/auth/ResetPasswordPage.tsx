import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../../services/api';

export const ResetPasswordPage: React.FC = () => {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.post('/auth/reset-password', { token, newPassword });
      setSuccess(true);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center bg-light p-3">
      <div className="panel-card p-4 w-100" style={{ maxWidth: '420px' }}>
        <h5 className="fw-bold text-primary-navy mb-2">Reset Password</h5>
        {error && <div className="alert alert-danger py-2 small">{error}</div>}
        {success ? (
          <div>
            <div className="alert alert-success py-2 small">
              Password reset successfully. You may now sign in with your new password.
            </div>
            <Link to="/login" className="btn btn-primary w-100">
              Go to Login
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="mb-3">
              <label className="form-label small fw-semibold">Reset Token</label>
              <input
                type="text"
                className="form-control"
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>
            <div className="mb-3">
              <label className="form-label small fw-semibold">New Password (min 8 chars)</label>
              <input
                type="password"
                className="form-control"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary w-100" disabled={submitting}>
              {submitting ? 'Resetting...' : 'Reset Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
