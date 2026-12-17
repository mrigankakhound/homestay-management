import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { LoginPage } from './features/auth/LoginPage';
import { StatusBadge } from './components/StatusBadge';

describe('Frontend Core UI', () => {
  it('renders login form cleanly', () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Homestay Management')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  it('renders StatusBadge with formatted label', () => {
    render(<StatusBadge status="CHECKED_IN" />);
    expect(screen.getByText('CHECKED IN')).toBeInTheDocument();
  });
});
