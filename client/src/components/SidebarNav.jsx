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
  { id: 'coach', label: 'Quick Ask & Coach', shortLabel: 'Coach', icon: Compass },
  { id: 'wallet', label: 'My Wallet', shortLabel: 'Wallet', icon: CreditCard },
  { id: 'audit', label: 'Behavior & Audit', shortLabel: 'Audit', icon: BarChart3 },
  { id: 'offers', label: 'Offers & Credits', shortLabel: 'Offers', icon: Tag },
  { id: 'vault', label: 'Vault & Bank Sync', shortLabel: 'Vault', icon: Lock },
  { id: 'mcp', label: 'Agent & MCP', shortLabel: 'MCP', icon: PlugZap },
];

export default function SidebarNav({
  activeView,
  onSelectView,
  mobileMenuOpen,
  setMobileMenuOpen,
  user,
  vaultUnlocked,
  vaultExists,
  cardCount,
  actionCount,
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
    if (id === 'coach' && actionCount > 0) return actionCount;
    if (id === 'wallet' && cardCount > 0) return cardCount;
    if (id === 'offers' && offerCount > 0) return offerCount;
    return null;
  };

  const handleNavClick = (id) => {
    onSelectView(id);
    setMobileMenuOpen(false);
  };

  const mobileTabs = NAV_ITEMS;

  return (
    <>
      <header className="mobile-topbar">
        <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
          <div className="brand-monogram" style={{ width: 32, height: 32, fontSize: 18 }}>
            R
          </div>
          <div>
            <div className="brand-title" style={{ fontSize: 20 }}>
              RewardCoach
            </div>
          </div>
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
            className="btn btn-ghost btn-sm"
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
          <div className="brand-monogram" aria-hidden="true">
            R
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">RewardCoach</div>
            <div className="brand-subtitle">Private Card Desk</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm mobile-drawer-close"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <div className="nav-section-label">Workspace</div>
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
                <Icon size={17} strokeWidth={1.85} aria-hidden="true" />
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
            onClick={() => handleNavClick('vault')}
          >
            {vaultUnlocked ? (
              <Unlock size={15} aria-hidden="true" />
            ) : (
              <Lock size={15} aria-hidden="true" />
            )}
            <span>
              {vaultUnlocked
                ? 'Vault unlocked (session)'
                : vaultExists
                  ? 'Vault locked — click to unlock'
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
                <div className="account-name">{user.displayName || 'Private Account'}</div>
                <div className="account-email">{user.email || ''}</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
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
              <span>{authLoading ? 'Opening sign-in...' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </aside>

      <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {mobileTabs.map((item) => {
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
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
