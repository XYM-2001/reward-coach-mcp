import { useEffect } from 'react';
import {
  Compass,
  CreditCard,
  BarChart3,
  Tag,
  Lock,
  Unlock,
  PlugZap,
  Menu,
  X,
  LogOut,
  LogIn,
} from 'lucide-react';

export const NAV_ITEMS = [
  { id: 'coach', label: 'Home', shortLabel: 'Home', icon: Compass },
  { id: 'wallet', label: 'Cards', shortLabel: 'Cards', icon: CreditCard },
  { id: 'audit', label: 'Spending', shortLabel: 'Spending', icon: BarChart3 },
  { id: 'offers', label: 'Perks', shortLabel: 'Perks', icon: Tag },
  { id: 'connect', label: 'Connect', shortLabel: 'Connect', icon: PlugZap },
];

export default function SidebarNav({
  activeView,
  onSelectView,
  onOpenVault,
  mobileMenuOpen,
  setMobileMenuOpen,
  user,
  vaultUnlocked,
  vaultExists,
  cardCount,
  offerCount,
  onSignIn,
  onSignOut,
  authLoading,
}) {
  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen, setMobileMenuOpen]);

  const getBadge = (id) => {
    if (id === 'wallet' && cardCount > 0) return cardCount;
    if (id === 'offers' && offerCount > 0) return offerCount;
    return null;
  };

  const handleNavClick = (id) => {
    onSelectView(id);
    setMobileMenuOpen(false);
  };

  const handleVaultClick = () => {
    if (onOpenVault) onOpenVault();
    else onSelectView('connect');
    setMobileMenuOpen(false);
  };

  return (
    <>
      <header className="mobile-topbar">
        <div className="row" style={{ gap: 9, flexWrap: 'nowrap' }}>
          <div className="brand-mark" aria-hidden="true">R</div>
          <div className="brand-title">RewardCoach</div>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          {!user && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onSignIn}
              disabled={authLoading}
            >
              Sign in
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      <div
        className={`mobile-drawer-backdrop ${mobileMenuOpen ? 'open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${mobileMenuOpen ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="brand-header">
          <div className="brand-mark" aria-hidden="true">R</div>
          <div className="brand-title">RewardCoach</div>
          <button
            type="button"
            className="btn btn-ghost btn-icon mobile-drawer-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            const badge = getBadge(item.id);
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
                <span>{item.label}</span>
                {badge !== null && <span className="nav-badge">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className={`vault-chip ${vaultUnlocked ? 'unlocked' : ''}`}
            onClick={handleVaultClick}
          >
            {vaultUnlocked ? (
              <Unlock size={14} aria-hidden="true" />
            ) : (
              <Lock size={14} aria-hidden="true" />
            )}
            <span>
              {vaultUnlocked
                ? 'Vault unlocked'
                : vaultExists
                  ? 'Vault locked'
                  : 'Vault not set up'}
            </span>
          </button>

          {user ? (
            <div className="account-box">
              <div className="account-avatar" aria-hidden="true">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="" referrerPolicy="no-referrer" />
                ) : (
                  (user.displayName || user.email || 'U').slice(0, 1).toUpperCase()
                )}
              </div>
              <div className="account-meta">
                <div className="account-name">{user.displayName || 'Account'}</div>
                <div className="account-email">{user.email || ''}</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={onSignOut}
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={onSignIn}
              disabled={authLoading}
            >
              <LogIn size={15} aria-hidden="true" />
              <span>{authLoading ? 'Opening...' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </aside>

      <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-bottom-btn ${isActive ? 'active' : ''}`}
              onClick={() => handleNavClick(item.id)}
              aria-current={isActive ? 'page' : undefined}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
