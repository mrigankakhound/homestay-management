import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, getErrorMessage } from '../../services/api';

export const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await api.post('/auth/forgot-password', { email });
      setMessage('If an active account exists for this email, password reset instructions have been issued.');
      if (res.data?.data?.devResetToken) {
        setDevToken(res.data.data.devResetToken);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center bg-light p-3">
      <div className="panel-card p-4 w-100" style={{ maxWidth: '420px' }}>
        <h5 className="fw-bold text-primary-navy mb-2">Forgot Password</h5>
        <p className="text-muted small mb-3">
          Enter your registered staff email address to request a password reset token.
        </p>

        {error && <div className="alert alert-danger py-2 small">{error}</div>}
        {message && <div className="alert alert-success py-2 small">{message}</div>}
        {devToken && (
          <div className="alert alert-secondary py-2 small">
            <div className="fw-semibold">Development Reset Token:</div>
            <code className="user-select-all">{devToken}</code>
            <div className="mt-1">
              <Link to={`/reset-password?token=${devToken}`}>Proceed to Reset Password</Link>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="mb-3">
            <label className="form-label small fw-semibold">Email Address</label>
            <input
              type="email"
              className="form-control"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary w-100" disabled={submitting}>
            {submitting ? 'Requesting...' : 'Request Reset'}
          </button>
        </form>

        <div className="mt-3 text-center">
          <Link to="/login" className="small text-decoration-none">
            Back to Login
          </Link>
        </div>
      </div>
    </div>
  );
};
